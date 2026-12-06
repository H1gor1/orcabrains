#[cfg(any(feature = "mysql", feature = "sqlite"))]
use crate::hex;
use crate::{DbResult, Table};
use futures_util::TryStreamExt;
#[cfg(any(feature = "mysql", feature = "sqlite"))]
use sqlx::TypeInfo;
use sqlx::{Column, Connection, Executor, Row, Statement, ValueRef};

macro_rules! collect_rows {
    ($conn:expr, $query:expr, $limit:expr, $cell:expr) => {{
        let statement = $conn.prepare($query).await?;
        let mut table = Table {
            columns: statement
                .columns()
                .iter()
                .map(|column| column.name().to_owned())
                .collect(),
            ..Table::default()
        };
        let mut rows = sqlx::raw_sql($query).fetch(&mut $conn);
        while let Some(row) = rows.try_next().await? {
            if table.full($limit) {
                break;
            }
            let columns = row.columns();
            if table.rows.is_empty() {
                table.columns = columns
                    .iter()
                    .map(|column| column.name().to_owned())
                    .collect();
            }
            if columns
                .iter()
                .map(|column| column.name())
                .ne(table.columns.iter().map(String::as_str))
            {
                return Err("The query returned multiple incompatible result sets".into());
            }
            table.rows.push(
                (0..row.len())
                    .map(|index| $cell(&row, index))
                    .collect::<DbResult<_>>()?,
            );
        }
        Ok(table)
    }};
}

#[cfg(feature = "postgres")]
pub async fn postgres(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let mut conn = sqlx::PgConnection::connect(url).await?;
    collect_rows!(conn, query, limit, postgres_cell)
}

#[cfg(feature = "postgres")]
fn postgres_cell(row: &sqlx::postgres::PgRow, index: usize) -> DbResult<Option<String>> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(None);
    }
    // PostgreSQL's simple-query protocol sends the server's text representation of every type.
    Ok(Some(raw.as_str()?.to_owned()))
}

#[cfg(feature = "mysql")]
pub async fn mysql(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let mut conn = sqlx::MySqlConnection::connect(url).await?;
    collect_rows!(conn, query, limit, mysql_cell)
}

#[cfg(feature = "mysql")]
fn mysql_cell(row: &sqlx::mysql::MySqlRow, index: usize) -> DbResult<Option<String>> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(None);
    }
    let kind = raw.type_info();
    let bytes = row.try_get_unchecked::<Vec<u8>, _>(index)?;
    Ok(Some(match kind.name() {
        "BINARY" | "VARBINARY" | "TINYBLOB" | "BLOB" | "MEDIUMBLOB" | "LONGBLOB" | "GEOMETRY" => {
            hex(&bytes)
        }
        "BIT" => bytes
            .into_iter()
            .fold(0u64, |value, byte| (value << 8) | u64::from(byte))
            .to_string(),
        _ => String::from_utf8(bytes)?,
    }))
}

#[cfg(feature = "sqlite")]
pub async fn sqlite(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let options = url
        .parse::<sqlx::sqlite::SqliteConnectOptions>()?
        .row_buffer_size(1);
    let mut conn = sqlx::SqliteConnection::connect_with(&options).await?;
    collect_rows!(conn, query, limit, sqlite_cell)
}

#[cfg(feature = "sqlite")]
fn sqlite_cell(row: &sqlx::sqlite::SqliteRow, index: usize) -> DbResult<Option<String>> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(None);
    }
    Ok(Some(match raw.type_info().name() {
        "BLOB" => hex(&row.try_get_unchecked::<Vec<u8>, _>(index)?),
        "INTEGER" => row.try_get_unchecked::<i64, _>(index)?.to_string(),
        "REAL" => row.try_get_unchecked::<f64, _>(index)?.to_string(),
        _ => row.try_get_unchecked::<String, _>(index)?,
    }))
}

#[cfg(any(feature = "postgres", feature = "sqlite"))]
macro_rules! apply_transaction {
    ($conn:expr, $statements:expr) => {{
        let mut transaction = $conn.begin().await?;
        for statement in $statements {
            if sqlx::raw_sql(&statement)
                .execute(&mut *transaction)
                .await?
                .rows_affected()
                != 1
            {
                return Err(crate::table_grid::CONFLICT.into());
            }
        }
        transaction.commit().await?;
        Ok(())
    }};
}

#[cfg(feature = "postgres")]
pub async fn edit_postgres(url: &str, statements: Vec<String>) -> DbResult<()> {
    let mut conn = sqlx::PgConnection::connect(url).await?;
    apply_transaction!(conn, statements)
}

#[cfg(feature = "sqlite")]
pub async fn edit_sqlite(url: &str, statements: Vec<String>) -> DbResult<()> {
    let mut conn = sqlx::SqliteConnection::connect(url).await?;
    apply_transaction!(conn, statements)
}
