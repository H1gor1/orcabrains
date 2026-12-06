use crate::{execute, quote_identifier, DbResult, Table};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    pub schema: String,
    pub name: String,
    #[allow(dead_code)]
    pub identity: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub result: Table,
    pub key_columns: Vec<String>,
    pub writable: bool,
    pub insertable: bool,
    pub max_changes: usize,
}

#[derive(Debug, Deserialize)]
pub struct Cell {
    pub column: String,
    pub value: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    Insert { values: Vec<Cell> },
    Update { key: Vec<Cell>, values: Vec<Cell> },
    Delete { key: Vec<Cell> },
}

pub const CONFLICT: &str =
    "A row was missing or the change matched more than one row. Reload the data.";
const MAX_CHANGES: usize = 100;

fn supported(driver: &str) -> bool {
    matches!(driver, "postgres" | "sqlite" | "sqlserver" | "oracle")
}

fn literal(driver: &str, value: &str) -> DbResult<String> {
    if value.contains('\0') {
        return Err("SQL grid values cannot contain NUL".into());
    }
    let escaped = value.replace('\'', "''");
    Ok(match driver {
        "postgres" => format!("E'{}'", escaped.replace('\\', "\\\\")),
        "sqlserver" => format!("N'{escaped}'"),
        _ => format!("'{escaped}'"),
    })
}

fn qualified(driver: &str, relation: &Relation) -> DbResult<String> {
    Ok(format!(
        "{}.{}",
        quote_identifier(driver, &relation.schema)?,
        quote_identifier(driver, &relation.name)?
    ))
}

async fn key_columns(driver: &str, url: &str, relation: &Relation) -> DbResult<Vec<String>> {
    if !supported(driver) {
        return Ok(Vec::new());
    }
    let schema = literal(driver, &relation.schema)?;
    let name = literal(driver, &relation.name)?;
    let query = match driver {
        "postgres" => format!(
            "SELECT a.attname FROM pg_catalog.pg_constraint p
             JOIN pg_catalog.pg_class c ON c.oid = p.conrelid
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY AS k(num, position)
             JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.num
             WHERE p.contype = 'p' AND p.convalidated AND c.relkind IN ('r', 'p')
             AND n.nspname = {schema} AND c.relname = {name} ORDER BY k.position"
        ),
        "sqlite" => format!(
            "SELECT p.name FROM pragma_table_info({name}, {schema}) p
             JOIN pragma_table_list l ON l.schema = {schema} AND l.name = {name}
             WHERE l.type = 'table' AND p.pk > 0 ORDER BY p.pk"
        ),
        "sqlserver" => format!(
            "SELECT c.name FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
             JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1 AND i.is_disabled = 0
             JOIN sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id
             JOIN sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id
             WHERE s.name = {schema} AND t.name = {name} AND k.key_ordinal > 0
             AND NOT EXISTS (
                SELECT 1 FROM sys.index_columns kc JOIN sys.columns cc
                ON cc.object_id = kc.object_id AND cc.column_id = kc.column_id
                WHERE kc.object_id = i.object_id AND kc.index_id = i.index_id AND kc.key_ordinal > 0
                AND TYPE_NAME(cc.system_type_id) IN ('binary', 'varbinary', 'timestamp', 'sql_variant')
             ) ORDER BY k.key_ordinal"
        ),
        "oracle" => format!(
            "SELECT k.column_name FROM all_constraints p JOIN all_cons_columns k
             ON k.owner = p.owner AND k.constraint_name = p.constraint_name AND k.table_name = p.table_name
             WHERE p.constraint_type = 'P' AND p.status = 'ENABLED' AND p.validated = 'VALIDATED'
             AND p.owner = {schema} AND p.table_name = {name}
             AND NOT EXISTS (
                SELECT 1 FROM all_cons_columns kc JOIN all_tab_columns cc
                ON cc.owner = kc.owner AND cc.table_name = kc.table_name AND cc.column_name = kc.column_name
                WHERE kc.owner = p.owner AND kc.constraint_name = p.constraint_name AND kc.table_name = p.table_name
                AND cc.data_type NOT IN ('NUMBER', 'FLOAT', 'CHAR', 'NCHAR', 'VARCHAR2', 'NVARCHAR2')
             ) ORDER BY k.position"
        ),
        _ => unreachable!(),
    };
    let keys = execute(driver, url, &query, 100).await?;
    if keys.truncated {
        return Err("The primary key has too many columns".into());
    }
    Ok(keys
        .rows
        .into_iter()
        .filter_map(|row| row.into_iter().next().flatten())
        .collect())
}

pub async fn read(
    driver: &str,
    url: &str,
    relation: Relation,
    offset: u32,
    limit: usize,
) -> DbResult<Page> {
    let limit = limit.clamp(1, 100);
    #[cfg(feature = "mongodb")]
    if driver == "mongodb" {
        return crate::mongodb::read_grid(url, relation, offset, limit).await;
    }
    #[cfg(feature = "redis")]
    if driver == "redis" {
        return crate::redis::read_grid(url, relation).await;
    }

    let key_columns = key_columns(driver, url, &relation).await?;
    let target = qualified(driver, &relation)?;
    let mut query = format!("SELECT * FROM {target}");
    if !key_columns.is_empty() {
        let keys = key_columns
            .iter()
            .map(|name| quote_identifier(driver, name))
            .collect::<DbResult<Vec<_>>>()?;
        query.push_str(&format!(" ORDER BY {}", keys.join(", ")));
    } else if driver == "sqlserver" {
        query.push_str(" ORDER BY (SELECT NULL)");
    }
    let fetch = limit + 1;
    let page = match driver {
        "oracle" | "sqlserver" => format!(" OFFSET {offset} ROWS FETCH NEXT {fetch} ROWS ONLY"),
        _ => format!(" LIMIT {fetch} OFFSET {offset}"),
    };
    query.push_str(&page);
    let result = execute(driver, url, &query, limit).await?;
    let writable = !key_columns.is_empty();
    Ok(Page {
        result,
        writable,
        insertable: writable,
        key_columns,
        max_changes: MAX_CHANGES,
    })
}

fn cell_value(driver: &str, cell: &Cell) -> DbResult<String> {
    cell.value
        .as_deref()
        .map_or_else(|| Ok("NULL".into()), |value| literal(driver, value))
}

fn predicate(driver: &str, columns: &[String], key: &[Cell]) -> DbResult<String> {
    let names: HashSet<_> = key.iter().map(|cell| &cell.column).collect();
    if key.len() != columns.len()
        || names.len() != columns.len()
        || columns.iter().any(|name| !names.contains(name))
        || key.iter().any(|cell| cell.value.is_none())
    {
        return Err("The original values of all primary key columns are required".into());
    }
    if driver == "sqlite"
        && key.iter().any(|cell| {
            cell.value
                .as_deref()
                .is_some_and(|value| value.starts_with("0x"))
        })
    {
        return Err(
            "This SQLite key may contain binary data. Edit it in the query console.".into(),
        );
    }
    key.iter()
        .map(|cell| {
            Ok(format!(
                "{} = {}",
                quote_identifier(driver, &cell.column)?,
                cell_value(driver, cell)?
            ))
        })
        .collect::<DbResult<Vec<_>>>()
        .map(|terms| terms.join(" AND "))
}

fn statement(driver: &str, target: &str, keys: &[String], change: Change) -> DbResult<String> {
    Ok(match change {
        Change::Insert { values } if values.is_empty() && driver != "oracle" => {
            format!("INSERT INTO {target} DEFAULT VALUES")
        }
        Change::Insert { values } => {
            if values.is_empty() {
                return Err("Enter at least one column value to insert into Oracle".into());
            }
            let names = values
                .iter()
                .map(|cell| quote_identifier(driver, &cell.column))
                .collect::<DbResult<Vec<_>>>()?;
            let literals = values
                .iter()
                .map(|cell| cell_value(driver, cell))
                .collect::<DbResult<Vec<_>>>()?;
            format!(
                "INSERT INTO {target} ({}) VALUES ({})",
                names.join(", "),
                literals.join(", ")
            )
        }
        Change::Update { key, values } => {
            if values.is_empty() {
                return Err("Enter at least one value to update".into());
            }
            let assignments = values
                .iter()
                .map(|cell| {
                    Ok(format!(
                        "{} = {}",
                        quote_identifier(driver, &cell.column)?,
                        cell_value(driver, cell)?
                    ))
                })
                .collect::<DbResult<Vec<_>>>()?;
            format!(
                "UPDATE {target} SET {} WHERE {}",
                assignments.join(", "),
                predicate(driver, keys, &key)?
            )
        }
        Change::Delete { key } => format!(
            "DELETE FROM {target} WHERE {}",
            predicate(driver, keys, &key)?
        ),
    })
}

pub async fn apply(
    driver: &str,
    url: &str,
    relation: Relation,
    changes: Vec<Change>,
) -> DbResult<usize> {
    let count = changes.len();
    if count == 0 || count > MAX_CHANGES {
        return Err("Submit between 1 and 100 grid changes".into());
    }
    #[cfg(feature = "mongodb")]
    if driver == "mongodb" {
        return crate::mongodb::apply_grid(url, relation, changes).await;
    }
    #[cfg(feature = "redis")]
    if driver == "redis" {
        return crate::redis::apply_grid(url, relation, changes).await;
    }

    let keys = key_columns(driver, url, &relation).await?;
    if keys.is_empty() {
        return Err("The data grid requires a table with a primary key for editing".into());
    }
    let target = qualified(driver, &relation)?;
    let statements = changes
        .into_iter()
        .map(|change| statement(driver, &target, &keys, change))
        .collect::<DbResult<Vec<_>>>()?;
    execute_changes(driver, url, statements).await?;
    Ok(count)
}

#[allow(unused_variables)]
async fn execute_changes(driver: &str, url: &str, statements: Vec<String>) -> DbResult<()> {
    match driver {
        #[cfg(feature = "postgres")]
        "postgres" => crate::sqlx_driver::edit_postgres(url, statements).await,
        #[cfg(feature = "sqlite")]
        "sqlite" => crate::sqlx_driver::edit_sqlite(url, statements).await,
        #[cfg(feature = "sqlserver")]
        "sqlserver" => crate::sqlserver::edit(url, statements).await,
        #[cfg(feature = "oracle")]
        "oracle" => crate::oracle::edit(url, statements).await,
        _ => Err("The data grid is read-only for this driver".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_data_separately_from_the_primary_key() {
        let target = qualified(
            "postgres",
            &Relation {
                schema: "tenant".into(),
                name: "odd\"table".into(),
                identity: None,
            },
        )
        .unwrap();
        let query = statement(
            "postgres",
            &target,
            &["id".into()],
            Change::Update {
                key: vec![Cell {
                    column: "id".into(),
                    value: Some("1".into()),
                }],
                values: vec![Cell {
                    column: "data".into(),
                    value: Some("\\'; DELETE FROM safe; --".into()),
                }],
            },
        )
        .unwrap();
        assert_eq!(
            query,
            r#"UPDATE "tenant"."odd""table" SET "data" = E'\\''; DELETE FROM safe; --' WHERE "id" = E'1'"#
        );
    }

    #[test]
    fn rejects_an_incomplete_composite_key() {
        let result = predicate(
            "sqlite",
            &["tenant".into(), "id".into()],
            &[Cell {
                column: "id".into(),
                value: Some("1".into()),
            }],
        );
        assert!(result.is_err());
    }
}
