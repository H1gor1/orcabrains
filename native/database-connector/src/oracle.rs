use crate::{connection_url, DbResult, Table};
use ::oracle::Connection;

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let url = connection_url::parse(url, &["oracle", "oracle+tcps"])?;
    let host = url.host_str().ok_or("Missing Oracle host")?;
    let service = url.path().strip_prefix('/').unwrap_or_default();
    if service.is_empty() {
        return Err("The Oracle URL must include a service name".into());
    }
    let protocol = if url.scheme() == "oracle+tcps" {
        "tcps:"
    } else {
        ""
    };
    let port = url.port().unwrap_or(1521);
    let mut address = format!("{protocol}//{host}:{port}/{service}");
    if let Some(options) = url.query() {
        address.push('?');
        address.push_str(options);
    }
    let user = connection_url::decode(url.username())?;
    let password = connection_url::decode(url.password().unwrap_or_default())?;
    let query = query.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut conn = Connection::connect(user, password, address)?;
        conn.set_autocommit(true);
        let batch_size = (limit + 1).min(100) as u32;
        let mut statement = conn
            .statement(&query)
            .fetch_array_size(batch_size)
            .prefetch_rows(batch_size)
            .build()?;
        if !statement.is_query() {
            statement.execute(&[])?;
            return Ok(Table::default());
        }

        let mut results = statement.query(&[])?;
        let mut table = Table {
            columns: results
                .column_info()
                .iter()
                .map(|column| column.name().to_owned())
                .collect(),
            ..Table::default()
        };
        for row in &mut results {
            let row = row?;
            if table.full(limit) {
                break;
            }
            table.rows.push(
                row.sql_values()
                    .iter()
                    .map(|value| value.get::<Option<String>>())
                    .collect::<Result<_, _>>()?,
            );
        }
        Ok(table)
    })
    .await?
}
