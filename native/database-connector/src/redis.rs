use crate::{hex, DbResult, Table};
use ::redis::{aio::MultiplexedConnection, Client, Value};
use serde_json::{json, Value as Json};
use std::collections::HashSet;

async fn connection(url: &str) -> DbResult<(i64, MultiplexedConnection)> {
    let client = Client::open(url)?;
    let db = client.get_connection_info().redis.db;
    Ok((db, client.get_multiplexed_async_connection().await?))
}

pub async fn test_connection(url: &str) -> DbResult<Json> {
    let (_, mut conn) = connection(url).await?;
    let info: Result<String, ::redis::RedisError> = ::redis::cmd("INFO")
        .arg("server")
        .query_async(&mut conn)
        .await;
    let info = match info {
        Ok(info) => info,
        // Redis authenticates the connection before evaluating command permissions.
        Err(error) if error.code() == Some("NOPERM") => return Ok(json!({"version": ""})),
        Err(error) => return Err(error.into()),
    };
    let version = info
        .lines()
        .find_map(|line| line.strip_prefix("redis_version:"))
        .unwrap_or_default();
    Ok(json!({"version": version}))
}

pub async fn inspect_schema(url: &str, limit: usize) -> DbResult<Table> {
    let (db, mut conn) = connection(url).await?;
    let mut table = Table {
        columns: ["table_schema", "table_name", "table_type", "grid_identity"]
            .map(str::to_owned)
            .into(),
        ..Table::default()
    };
    let db = db.to_string();
    let mut seen = HashSet::new();
    let mut cursor = 0u64;
    loop {
        let (next, keys): (u64, Vec<Vec<u8>>) = ::redis::cmd("SCAN")
            .arg(cursor)
            .arg("COUNT")
            .arg((limit + 1).min(100))
            .query_async(&mut conn)
            .await?;
        for key in keys {
            if seen.contains(&key) {
                continue;
            }
            if table.full(limit) {
                return Ok(table);
            }
            table.rows.push(vec![
                Some(db.clone()),
                Some(display_bytes(&key)),
                Some("key".into()),
                Some(hex(&key)),
            ]);
            seen.insert(key);
        }
        cursor = next;
        if cursor == 0 {
            break;
        }
    }
    Ok(table)
}

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let args = if query.trim_start().starts_with('[') {
        serde_json::from_str::<Vec<String>>(query)?
    } else {
        shlex::split(query).ok_or("Invalid Redis command quoting")?
    };
    let (command, args) = args.split_first().ok_or("Enter a Redis command")?;
    let (_, mut conn) = connection(url).await?;
    let value: Value = ::redis::cmd(command)
        .arg(args)
        .query_async(&mut conn)
        .await?;
    let mut table = Table::default();
    match value {
        Value::Array(values) | Value::Set(values) => {
            table.columns = vec!["value".into()];
            table.truncated = values.len() > limit;
            for value in values.into_iter().take(limit) {
                table.rows.push(vec![cell(value)?]);
            }
        }
        Value::Map(entries) => {
            table.columns = vec!["key".into(), "value".into()];
            table.truncated = entries.len() > limit;
            for (key, value) in entries.into_iter().take(limit) {
                table.rows.push(vec![cell(key)?, cell(value)?]);
            }
        }
        value => {
            table.columns = vec!["value".into()];
            table.rows.push(vec![cell(value)?]);
        }
    }
    Ok(table)
}

fn display_bytes(bytes: &[u8]) -> String {
    std::str::from_utf8(bytes)
        .map(str::to_owned)
        .unwrap_or_else(|_| hex(bytes))
}

fn cell(value: Value) -> DbResult<Option<String>> {
    Ok(match value {
        Value::Nil => None,
        Value::Int(value) => Some(value.to_string()),
        Value::BulkString(value) => Some(display_bytes(&value)),
        Value::SimpleString(value) | Value::VerbatimString { text: value, .. } => Some(value),
        Value::Okay => Some("OK".into()),
        Value::Array(values) | Value::Set(values) | Value::Push { data: values, .. } => Some(
            serde_json::to_string(&values.into_iter().map(cell).collect::<DbResult<Vec<_>>>()?)?,
        ),
        Value::Map(entries) => {
            let entries = entries
                .into_iter()
                .map(|(key, value)| Ok([cell(key)?, cell(value)?]))
                .collect::<DbResult<Vec<_>>>()?;
            Some(serde_json::to_string(&entries)?)
        }
        Value::Attribute { data, .. } => cell(*data)?,
        Value::Double(value) => Some(value.to_string()),
        Value::Boolean(value) => Some(value.to_string()),
        Value::BigNumber(value) => Some(value.to_string()),
        Value::ServerError(error) => return Err(::redis::RedisError::from(error).into()),
    })
}

async fn grid_connection(
    url: &str,
    relation: &crate::table_grid::Relation,
) -> DbResult<MultiplexedConnection> {
    let (db, conn) = connection(url).await?;
    if db.to_string() != relation.schema {
        return Err("The key belongs to a different Redis database".into());
    }
    Ok(conn)
}

fn grid_key(relation: &crate::table_grid::Relation) -> DbResult<Vec<u8>> {
    match &relation.identity {
        Some(identity) => {
            let hex = identity
                .strip_prefix("0x")
                .ok_or("Invalid Redis key identifier")?;
            if hex.len() % 2 != 0 || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("Invalid Redis key identifier".into());
            }
            Ok((0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
                .collect::<Result<_, _>>()?)
        }
        None if !relation.name.starts_with("0x") => Ok(relation.name.as_bytes().to_vec()),
        None => Err("Refresh the connection objects before opening this Redis key".into()),
    }
}

pub async fn read_grid(
    url: &str,
    relation: crate::table_grid::Relation,
) -> DbResult<crate::table_grid::Page> {
    let mut conn = grid_connection(url, &relation).await?;
    let key = grid_key(&relation)?;
    let kind: String = ::redis::cmd("TYPE")
        .arg(&key)
        .query_async(&mut conn)
        .await?;
    let bytes: Option<Vec<u8>> =
        match kind.as_str() {
            "string" => ::redis::cmd("GET").arg(&key).query_async(&mut conn).await?,
            "none" => None,
            _ => return Err(
                "The Redis grid supports string values. Use the query console for other key types."
                    .into(),
            ),
        };
    let value = bytes.as_deref().map(std::str::from_utf8);
    let writable = value.as_ref().is_some_and(|value| value.is_ok());
    let rows = bytes
        .as_deref()
        .map(|bytes| vec![vec![Some(display_bytes(bytes))]])
        .unwrap_or_default();
    Ok(crate::table_grid::Page {
        result: Table {
            columns: vec!["Value".into()],
            rows,
            truncated: false,
        },
        key_columns: vec!["Value".into()],
        writable,
        insertable: false,
        max_changes: 1,
    })
}

pub async fn apply_grid(
    url: &str,
    relation: crate::table_grid::Relation,
    changes: Vec<crate::table_grid::Change>,
) -> DbResult<usize> {
    use crate::table_grid::{Cell, Change, CONFLICT};
    fn value(cells: &[Cell]) -> DbResult<&str> {
        match cells {
            [Cell {
                column,
                value: Some(value),
            }] if column == "Value" => Ok(value),
            _ => Err("Enter a string value for the Redis key".into()),
        }
    }
    let (original, operation, replacement) = match changes.as_slice() {
        [Change::Update { key, values }] => (value(key)?, "set", value(values)?),
        [Change::Delete { key }] => (value(key)?, "delete", ""),
        _ => return Err("Select an existing Redis string to edit or delete".into()),
    };
    let mut conn = grid_connection(url, &relation).await?;
    let changed: i32 = ::redis::cmd("EVAL")
        .arg(
            "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
         if ARGV[2] == 'delete' then return redis.call('DEL', KEYS[1]) end
         redis.call('SET', KEYS[1], ARGV[3], 'XX', 'KEEPTTL')
         return 1",
        )
        .arg(1)
        .arg(grid_key(&relation)?)
        .arg(original)
        .arg(operation)
        .arg(replacement)
        .query_async(&mut conn)
        .await?;
    if changed != 1 {
        return Err(CONFLICT.into());
    }
    Ok(1)
}
