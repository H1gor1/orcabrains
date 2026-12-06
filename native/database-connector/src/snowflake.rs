use crate::{connection_url, DbResult, Table};
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::time::Duration;
use tokio::time::{sleep, timeout};
use url::Url;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Statement {
    statement_handle: Option<String>,
    result_set_meta_data: Option<Metadata>,
    #[serde(default)]
    data: Vec<Vec<Option<String>>>,
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Metadata {
    num_rows: usize,
    row_type: Vec<Column>,
    partition_info: Vec<Value>,
}

#[derive(Deserialize)]
struct Column {
    name: String,
}

#[derive(Deserialize)]
struct Partition {
    data: Vec<Vec<Option<String>>>,
}

fn authorize(request: RequestBuilder, token: &str, token_type: &str) -> RequestBuilder {
    request
        .bearer_auth(token)
        .header(reqwest::header::ACCEPT, "application/json")
        .header("X-Snowflake-Authorization-Token-Type", token_type)
}

fn statement_url(base: &Url, handle: &str) -> DbResult<Url> {
    if handle.is_empty()
        || !handle
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
    {
        return Err("Snowflake returned an invalid statement handle".into());
    }
    let mut url = base.clone();
    url.path_segments_mut()
        .map_err(|_| "Invalid Snowflake API URL")?
        .push(handle);
    Ok(url)
}

async fn send(request: RequestBuilder) -> DbResult<Response> {
    let response = request.send().await.map_err(reqwest::Error::without_url)?;
    if !response.status().is_success() {
        let status = response.status();
        let message = response
            .json::<Value>()
            .await
            .ok()
            .and_then(|value| value.get("message")?.as_str().map(str::to_owned));
        return Err(format!(
            "Snowflake HTTP {status}: {}",
            message.as_deref().unwrap_or("The SQL API request failed")
        )
        .into());
    }
    Ok(response)
}

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    timeout(Duration::from_secs(58), execute_inner(url, query, limit)).await?
}

async fn execute_inner(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let url = connection_url::parse(url, &["snowflake", "https"])?;
    let mut endpoint = Url::parse("https://localhost/api/v2/statements")?;
    endpoint
        .set_host(url.host_str())
        .map_err(|_| "Invalid Snowflake account host")?;
    endpoint
        .set_port(url.port())
        .map_err(|_| "Invalid Snowflake account port")?;
    let mut token = url.password().map(connection_url::decode).transpose()?;
    let mut token_type = "PROGRAMMATIC_ACCESS_TOKEN".to_owned();
    let mut payload = Map::new();
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "database" | "schema" | "warehouse" | "role" => {
                payload.insert(key.into_owned(), json!(value));
            }
            "token" => token = Some(value.into_owned()),
            "tokenType" => token_type = value.into_owned(),
            _ => return Err(format!("Unsupported Snowflake URL option {key}").into()),
        }
    }
    if !matches!(
        token_type.as_str(),
        "PROGRAMMATIC_ACCESS_TOKEN" | "OAUTH" | "KEYPAIR_JWT"
    ) {
        return Err("Unsupported Snowflake tokenType".into());
    }
    let token = token
        .filter(|token| !token.is_empty())
        .ok_or("The Snowflake SQL API requires a bearer token")?;
    payload.insert("statement".into(), json!(query));
    payload.insert("timeout".into(), json!(55));
    payload.insert(
        "parameters".into(),
        json!({
            "MULTI_STATEMENT_COUNT": "1",
            "AUTOCOMMIT": "TRUE",
            "ROWS_PER_RESULTSET": limit + 1,
            "DATE_OUTPUT_FORMAT": "YYYY-MM-DD",
            "TIME_OUTPUT_FORMAT": "HH24:MI:SS.FF9",
            "TIMESTAMP_NTZ_OUTPUT_FORMAT": "YYYY-MM-DD HH24:MI:SS.FF9",
            "TIMESTAMP_LTZ_OUTPUT_FORMAT": "YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM",
            "TIMESTAMP_TZ_OUTPUT_FORMAT": "YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM"
        }),
    );

    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!(
            "OrcaBrainsDatabaseConnector/",
            env!("CARGO_PKG_VERSION")
        ))
        .build()?;
    let request = client.post(endpoint.clone()).json(&payload);
    let mut response = send(authorize(request, &token, &token_type)).await?;
    let result = loop {
        let status = response.status();
        let result: Statement = response.json().await.map_err(reqwest::Error::without_url)?;
        if status != StatusCode::ACCEPTED {
            break result;
        }
        let handle = result
            .statement_handle
            .ok_or("Snowflake response is missing the statement handle")?;
        sleep(Duration::from_millis(500)).await;
        let url = statement_url(&endpoint, &handle)?;
        let request = client.get(url);
        response = send(authorize(request, &token, &token_type)).await?;
    };
    let metadata = result.result_set_meta_data.ok_or_else(|| {
        result
            .message
            .unwrap_or_else(|| "Snowflake response is missing result metadata".into())
    })?;
    let mut table = Table {
        columns: metadata
            .row_type
            .into_iter()
            .map(|column| column.name)
            .collect(),
        ..Table::default()
    };
    table.rows.extend(result.data.into_iter().take(limit));
    for partition in 1..metadata.partition_info.len() {
        if table.rows.len() >= limit {
            break;
        }
        let handle = result
            .statement_handle
            .as_deref()
            .ok_or("Snowflake response is missing the statement handle")?;
        let url = statement_url(&endpoint, handle)?;
        let request = client.get(url).query(&[("partition", partition)]);
        let result: Partition = send(authorize(request, &token, &token_type))
            .await?
            .json()
            .await
            .map_err(reqwest::Error::without_url)?;
        table
            .rows
            .extend(result.data.into_iter().take(limit - table.rows.len()));
    }
    if table.rows.len() != metadata.num_rows.min(limit)
        || table
            .rows
            .iter()
            .any(|row| row.len() != table.columns.len())
    {
        return Err("Snowflake returned inconsistent result metadata".into());
    }
    if metadata.num_rows > limit {
        table.full(limit);
    }
    Ok(table)
}
