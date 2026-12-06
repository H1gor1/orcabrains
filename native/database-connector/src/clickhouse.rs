use crate::{connection_url, DbResult, Table};
use futures_util::TryStreamExt;
use serde_json::Value;
use std::{io, time::Duration};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio_util::io::StreamReader;

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let mut url = connection_url::parse(url, &["clickhouse", "http", "https"])?;
    if url.scheme() == "clickhouse" {
        let port = url.port().unwrap_or(8123);
        // URL disallows switching between non-special and special schemes in place.
        url = connection_url::parse(
            &format!("http:{}", &url.as_str()["clickhouse:".len()..]),
            &["http"],
        )?;
        url.set_port(Some(port))
            .map_err(|_| "Invalid ClickHouse port")?;
    }
    let user = connection_url::decode(url.username())?;
    let password = connection_url::decode(url.password().unwrap_or_default())?;
    url.set_username("")
        .map_err(|_| "Invalid ClickHouse user")?;
    url.set_password(None)
        .map_err(|_| "Invalid ClickHouse password")?;
    if url.path() != "/" && !url.path().is_empty() {
        let database = connection_url::decode(url.path().trim_start_matches('/'))?;
        url.set_path("/");
        url.query_pairs_mut().append_pair("database", &database);
    }
    let options: Vec<_> = url
        .query_pairs()
        .into_owned()
        .filter(|(key, _)| key != "default_format" && key != "output_format_json_quote_denormals")
        .collect();
    url.query_pairs_mut()
        .clear()
        .extend_pairs(options)
        .append_pair("default_format", "JSONCompactEachRowWithNamesAndTypes")
        .append_pair("output_format_json_quote_denormals", "1");

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()?;
    let mut request = client.post(url).body(query.to_owned());
    if !user.is_empty() {
        request = request.basic_auth(user, Some(password));
    }
    let response = request.send().await.map_err(reqwest::Error::without_url)?;
    if !response.status().is_success() {
        let status = response.status();
        let message = response.text().await.map_err(reqwest::Error::without_url)?;
        return Err(format!("ClickHouse HTTP {status}: {message}").into());
    }
    let body = response
        .bytes_stream()
        .map_err(|error| io::Error::other(error.without_url()));
    let mut lines = BufReader::new(StreamReader::new(body)).lines();
    let Some(names) = lines.next_line().await? else {
        return Ok(Table::default());
    };
    let columns: Vec<String> = serde_json::from_str(&names).map_err(|_| {
        "ClickHouse must return JSONCompactEachRowWithNamesAndTypes; omit the SQL FORMAT clause"
    })?;
    let types: Vec<String> = serde_json::from_str(
        &lines
            .next_line()
            .await?
            .ok_or("Missing ClickHouse column types")?,
    )?;
    if types.len() != columns.len() {
        return Err("ClickHouse returned invalid column metadata".into());
    }
    let mut table = Table {
        columns,
        ..Table::default()
    };
    while let Some(line) = lines.next_line().await? {
        let row: Vec<Value> = serde_json::from_str(&line).map_err(|_| {
            format!(
                "Invalid ClickHouse row: {}",
                line.chars().take(200).collect::<String>()
            )
        })?;
        if row.len() != table.columns.len() {
            return Err("ClickHouse returned an unexpected number of columns".into());
        }
        if table.full(limit) {
            break;
        }
        table.rows.push(
            row.into_iter()
                .map(|value| match value {
                    Value::Null => None,
                    Value::String(value) => Some(value),
                    value => Some(value.to_string()),
                })
                .collect(),
        );
    }
    Ok(table)
}
