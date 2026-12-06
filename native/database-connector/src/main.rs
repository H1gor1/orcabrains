use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

#[cfg(feature = "clickhouse")]
mod clickhouse;
#[cfg(any(
    feature = "sqlserver",
    feature = "oracle",
    feature = "clickhouse",
    feature = "snowflake"
))]
mod connection_url;
#[cfg(feature = "mongodb")]
mod mongodb;
#[cfg(feature = "oracle")]
mod oracle;
#[cfg(feature = "redis")]
mod redis;
#[cfg(feature = "snowflake")]
mod snowflake;
#[cfg(feature = "sqlserver")]
mod sqlserver;
#[cfg(any(feature = "postgres", feature = "mysql", feature = "sqlite"))]
mod sqlx_driver;

mod table_grid;

type DbResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Debug, Deserialize)]
struct Envelope {
    id: Option<String>,
    #[serde(flatten)]
    request: Request,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "command",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Request {
    ListDrivers,
    TestConnection {
        driver: String,
        url: String,
    },
    InspectSchema {
        driver: String,
        url: String,
    },
    ExecuteQuery {
        driver: String,
        url: String,
        query: String,
        max_rows: Option<usize>,
    },
    ReadTableGrid {
        driver: String,
        url: String,
        relation: table_grid::Relation,
        offset: u32,
        limit: usize,
    },
    ApplyTableGrid {
        driver: String,
        url: String,
        relation: table_grid::Relation,
        changes: Vec<table_grid::Change>,
    },
    QuoteIdentifier {
        driver: String,
        identifier: String,
    },
}

#[derive(Debug, Serialize)]
struct Response {
    id: Option<String>,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DriverInfo {
    id: &'static str,
    name: &'static str,
    default_port: Option<u16>,
    status: &'static str,
}

const DRIVERS: &[DriverInfo] = &[
    #[cfg(feature = "postgres")]
    DriverInfo {
        id: "postgres",
        name: "PostgreSQL",
        default_port: Some(5432),
        status: "supported",
    },
    #[cfg(feature = "mysql")]
    DriverInfo {
        id: "mysql",
        name: "MySQL / MariaDB",
        default_port: Some(3306),
        status: "supported",
    },
    #[cfg(feature = "sqlite")]
    DriverInfo {
        id: "sqlite",
        name: "SQLite",
        default_port: None,
        status: "supported",
    },
    #[cfg(feature = "sqlserver")]
    DriverInfo {
        id: "sqlserver",
        name: "Microsoft SQL Server",
        default_port: Some(1433),
        status: "supported",
    },
    #[cfg(feature = "oracle")]
    DriverInfo {
        id: "oracle",
        name: "Oracle Database",
        default_port: Some(1521),
        status: "supported",
    },
    #[cfg(feature = "clickhouse")]
    DriverInfo {
        id: "clickhouse",
        name: "ClickHouse",
        default_port: Some(8123),
        status: "supported",
    },
    #[cfg(feature = "snowflake")]
    DriverInfo {
        id: "snowflake",
        name: "Snowflake",
        default_port: Some(443),
        status: "supported",
    },
    #[cfg(feature = "mongodb")]
    DriverInfo {
        id: "mongodb",
        name: "MongoDB",
        default_port: Some(27017),
        status: "supported",
    },
    #[cfg(feature = "redis")]
    DriverInfo {
        id: "redis",
        name: "Redis",
        default_port: Some(6379),
        status: "supported",
    },
];

#[derive(Default, Serialize)]
struct Table {
    columns: Vec<String>,
    rows: Vec<Vec<Option<String>>>,
    truncated: bool,
}

impl Table {
    fn full(&mut self, limit: usize) -> bool {
        if self.rows.len() < limit {
            return false;
        }
        self.truncated = true;
        true
    }

    fn version(self) -> DbResult<Value> {
        let value = self
            .rows
            .into_iter()
            .next()
            .and_then(|row| row.into_iter().next())
            .flatten()
            .ok_or("The server returned no version")?;
        Ok(json!({"version": value}))
    }
}

#[cfg(any(
    feature = "mysql",
    feature = "sqlite",
    feature = "sqlserver",
    feature = "redis"
))]
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut value = String::from("0x");
    for byte in bytes {
        let _ = write!(value, "{byte:02x}");
    }
    value
}

fn quote_identifier(driver: &str, identifier: &str) -> DbResult<String> {
    if identifier.contains('\0') {
        return Err("Identifier cannot contain NUL".into());
    }
    Ok(match driver {
        "mysql" => format!("`{}`", identifier.replace('`', "``")),
        "clickhouse" => format!("`{}`", identifier.replace('\\', "\\\\").replace('`', "\\`")),
        "sqlserver" => format!("[{}]", identifier.replace(']', "]]")),
        "postgres" | "sqlite" | "oracle" | "snowflake" => {
            format!("\"{}\"", identifier.replace('"', "\"\""))
        }
        _ => return Err(format!("Identifier quoting is not supported for {driver}").into()),
    })
}

#[allow(unused_variables)]
async fn execute(driver: &str, url: &str, query: &str, limit: usize) -> DbResult<Table> {
    match driver {
        #[cfg(feature = "postgres")]
        "postgres" => sqlx_driver::postgres(url, query, limit).await,
        #[cfg(feature = "mysql")]
        "mysql" => sqlx_driver::mysql(url, query, limit).await,
        #[cfg(feature = "sqlite")]
        "sqlite" => sqlx_driver::sqlite(url, query, limit).await,
        #[cfg(feature = "sqlserver")]
        "sqlserver" => sqlserver::execute(url, query, limit).await,
        #[cfg(feature = "oracle")]
        "oracle" => oracle::execute(url, query, limit).await,
        #[cfg(feature = "clickhouse")]
        "clickhouse" => clickhouse::execute(url, query, limit).await,
        #[cfg(feature = "snowflake")]
        "snowflake" => snowflake::execute(url, query, limit).await,
        #[cfg(feature = "mongodb")]
        "mongodb" => mongodb::execute(url, query, limit).await,
        #[cfg(feature = "redis")]
        "redis" => redis::execute(url, query, limit).await,
        _ => Err(format!("No query driver is available for {driver}").into()),
    }
}

async fn test_connection(driver: &str, url: &str) -> DbResult<Value> {
    let query = match driver {
        "postgres" | "clickhouse" => "SELECT version()",
        "mysql" => "SELECT VERSION()",
        "sqlite" => "SELECT 'SQLite ' || sqlite_version()",
        "sqlserver" => "SELECT @@VERSION",
        "oracle" => "SELECT version FROM product_component_version WHERE product LIKE 'Oracle%'",
        "snowflake" => "SELECT CURRENT_VERSION()",
        #[cfg(feature = "mongodb")]
        "mongodb" => return mongodb::test_connection(url).await,
        #[cfg(feature = "redis")]
        "redis" => return redis::test_connection(url).await,
        _ => return Err(format!("No connection driver is available for {driver}").into()),
    };
    execute(driver, url, query, 1).await?.version()
}

async fn inspect_schema(driver: &str, url: &str) -> DbResult<Table> {
    let query = match driver {
        "postgres" => "SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name",
        "mysql" => "SELECT table_schema, table_name, table_type FROM information_schema.tables ORDER BY table_schema, table_name",
        "sqlite" => "SELECT 'main' AS table_schema, name AS table_name, type AS table_type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT GLOB 'sqlite_*' ORDER BY name",
        "sqlserver" | "snowflake" => "SELECT TABLE_SCHEMA AS \"table_schema\", TABLE_NAME AS \"table_name\", TABLE_TYPE AS \"table_type\" FROM INFORMATION_SCHEMA.TABLES ORDER BY TABLE_SCHEMA, TABLE_NAME",
        "oracle" => "SELECT owner AS \"table_schema\", object_name AS \"table_name\", object_type AS \"table_type\" FROM all_objects WHERE object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW') AND oracle_maintained = 'N' ORDER BY owner, object_name",
        "clickhouse" => "SELECT database AS table_schema, name AS table_name, engine AS table_type FROM system.tables WHERE database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema') ORDER BY database, name",
        #[cfg(feature = "mongodb")]
        "mongodb" => return mongodb::inspect_schema(url, 10_000).await,
        #[cfg(feature = "redis")]
        "redis" => return redis::inspect_schema(url, 10_000).await,
        _ => return Err(format!("No schema introspection driver is available for {driver}").into()),
    };
    execute(driver, url, query, 10_000).await
}

async fn handle(request: Request) -> DbResult<Value> {
    Ok(match request {
        Request::ListDrivers => serde_json::to_value(DRIVERS)?,
        Request::TestConnection { driver, url } => test_connection(&driver, &url).await?,
        Request::InspectSchema { driver, url } => {
            serde_json::to_value(inspect_schema(&driver, &url).await?)?
        }
        Request::ExecuteQuery {
            driver,
            url,
            query,
            max_rows,
        } => {
            let limit = max_rows.unwrap_or(1000).clamp(1, 10_000);
            serde_json::to_value(execute(&driver, &url, &query, limit).await?)?
        }
        Request::ReadTableGrid {
            driver,
            url,
            relation,
            offset,
            limit,
        } => serde_json::to_value(table_grid::read(&driver, &url, relation, offset, limit).await?)?,
        Request::ApplyTableGrid {
            driver,
            url,
            relation,
            changes,
        } => {
            json!({"changed": table_grid::apply(&driver, &url, relation, changes).await?})
        }
        Request::QuoteIdentifier { driver, identifier } => {
            json!({"quoted": quote_identifier(&driver, &identifier)?})
        }
    })
}

#[tokio::main]
async fn main() -> io::Result<()> {
    let stdin = io::stdin();
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    for line in stdin.lock().lines() {
        let line = line?;
        let (id, result) = match serde_json::from_str::<Envelope>(&line) {
            Ok(Envelope { id, request }) => (id, handle(request).await),
            Err(error) => {
                let id = serde_json::from_str::<Value>(&line)
                    .ok()
                    .and_then(|value| value.get("id")?.as_str().map(str::to_owned));
                (id, Err(error.into()))
            }
        };
        let response = match result {
            Ok(data) => Response {
                id,
                ok: true,
                data: Some(data),
                error: None,
            },
            Err(error) => Response {
                id,
                ok: false,
                data: None,
                error: Some(error.to_string()),
            },
        };
        serde_json::to_writer(&mut stdout, &response)?;
        writeln!(stdout)?;
        stdout.flush()?;
    }
    Ok(())
}
