use crate::{DbResult, Table};
use ::mongodb::{
    bson::{doc, Bson, Document},
    Client, Database,
};
use futures_util::TryStreamExt;

async fn database(url: &str) -> DbResult<Database> {
    let client = Client::with_uri_str(url).await?;
    client
        .default_database()
        .ok_or_else(|| "The MongoDB URL must include a database name".into())
}

pub async fn test_connection(url: &str) -> DbResult<serde_json::Value> {
    let info = database(url)
        .await?
        .run_command(doc! {"buildInfo": 1})
        .await?;
    Ok(serde_json::json!({"version": info.get_str("version")?}))
}

pub async fn inspect_schema(url: &str, limit: usize) -> DbResult<Table> {
    let db = database(url).await?;
    let batch_size = (limit + 1).min(100) as u32;
    let mut cursor = db
        .run_cursor_command(doc! {
            "listCollections": 1, "authorizedCollections": true, "nameOnly": true,
            "cursor": {"batchSize": batch_size}
        })
        .batch_size(batch_size)
        .await?;
    let mut table = Table {
        columns: ["table_schema", "table_name", "table_type"]
            .map(str::to_owned)
            .into(),
        ..Table::default()
    };
    while let Some(collection) = cursor.try_next().await? {
        if table.full(limit) {
            break;
        }
        table.rows.push(vec![
            Some(db.name().to_owned()),
            Some(collection.get_str("name")?.to_owned()),
            Some(collection.get_str("type")?.to_owned()),
        ]);
    }
    Ok(table)
}

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let command = serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(query)?;
    let mut command = Document::try_from(command)?;
    let name = command
        .keys()
        .next()
        .ok_or("Enter a MongoDB command as a JSON object")?;
    let batch_size = (limit + 1) as u32;
    let cursor_command = matches!(
        name.as_str(),
        "find" | "aggregate" | "listCollections" | "listIndexes"
    ) || command.contains_key("cursor");
    if cursor_command {
        if name == "find" {
            bound_batch_size(&mut command, batch_size as i32);
        } else {
            let cursor = command
                .entry("cursor".to_owned())
                .or_insert(Bson::Document(doc! {}));
            if let Bson::Document(cursor) = cursor {
                bound_batch_size(cursor, batch_size as i32);
            }
        }
    }

    let db = database(url).await?;
    let mut table = Table {
        columns: vec!["document".into()],
        ..Table::default()
    };
    if cursor_command {
        let mut cursor = db
            .run_cursor_command(command)
            .batch_size(batch_size)
            .await?;
        while let Some(row) = cursor.try_next().await? {
            if table.full(limit) {
                break;
            }
            table.rows.push(vec![Some(document_json(row))]);
        }
    } else {
        let row = db.run_command(command).await?;
        table.rows.push(vec![Some(document_json(row))]);
    }
    Ok(table)
}

fn document_json(document: Document) -> String {
    Bson::Document(document).into_relaxed_extjson().to_string()
}

fn bound_batch_size(command: &mut Document, maximum: i32) {
    let should_set = match command.get("batchSize") {
        None => true,
        Some(Bson::Int32(size)) => *size > maximum,
        Some(Bson::Int64(size)) => *size > i64::from(maximum),
        _ => false,
    };
    if should_set {
        command.insert("batchSize", maximum);
    }
}
