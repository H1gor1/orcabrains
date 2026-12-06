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
        columns: ["table_schema", "table_name", "table_type"]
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
