use crate::{connection_url, hex, DbResult, Table};
use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime, NaiveTime};
use futures_util::TryStreamExt;
use tiberius::{
    numeric::Numeric, AuthMethod, Client, ColumnData, Config, EncryptionLevel, QueryItem,
};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

fn config(url: &str) -> DbResult<Config> {
    let url = connection_url::parse(url, &["sqlserver", "mssql"])?;
    let mut config = Config::new();
    config.host(
        url.host_str()
            .ok_or("Missing SQL Server host")?
            .trim_matches(['[', ']']),
    );
    config.port(url.port().unwrap_or(1433));
    config.encryption(EncryptionLevel::Required);
    config.authentication(AuthMethod::sql_server(
        connection_url::decode(url.username())?,
        connection_url::decode(url.password().unwrap_or_default())?,
    ));
    let database = url.path().trim_start_matches('/');
    if !database.is_empty() {
        config.database(connection_url::decode(database)?);
    }
    let mut trust_certificate = false;
    let mut certificate_authority = None;
    for (key, value) in url.query_pairs() {
        match key.to_ascii_lowercase().as_str() {
            "trustservercertificate" => trust_certificate = value.to_ascii_lowercase().parse()?,
            "trustservercertificateca" => certificate_authority = Some(value.into_owned()),
            "encrypt" => {
                let encrypt = value.to_ascii_lowercase().parse::<bool>()?;
                config.encryption(if encrypt {
                    EncryptionLevel::Required
                } else {
                    EncryptionLevel::Off
                });
            }
            "database" => config.database(value),
            _ => return Err(format!("Unsupported SQL Server connection option {key}").into()),
        }
    }
    match (trust_certificate, certificate_authority) {
        (true, Some(_)) => return Err("Choose one SQL Server certificate trust option".into()),
        (true, None) => config.trust_cert(),
        (false, Some(path)) => config.trust_cert_ca(path),
        (false, None) => {}
    }
    Ok(config)
}

async fn connect(url: &str) -> DbResult<Client<Compat<TcpStream>>> {
    let config = config(url)?;
    let address = config.get_addr();
    let (host, port) = address.rsplit_once(':').ok_or("Missing SQL Server port")?;
    let tcp = TcpStream::connect((host.trim_matches(['[', ']']), port.parse::<u16>()?)).await?;
    tcp.set_nodelay(true)?;
    Ok(Client::connect(config, tcp.compat_write()).await?)
}

pub async fn execute(url: &str, query: &str, limit: usize) -> DbResult<Table> {
    let mut client = connect(url).await?;
    let mut stream = client.simple_query(query).await?;
    let mut table = Table::default();
    let mut seen_result = false;
    while let Some(item) = stream.try_next().await? {
        match item {
            QueryItem::Metadata(_) if seen_result => break,
            QueryItem::Metadata(metadata) => {
                table.columns = metadata
                    .columns()
                    .iter()
                    .map(|column| column.name().into())
                    .collect();
                seen_result = true;
            }
            QueryItem::Row(_) if table.full(limit) => break,
            QueryItem::Row(row) => {
                let mut values = Vec::with_capacity(row.len());
                for (index, (_, data)) in row.cells().enumerate() {
                    let value = match data {
                        ColumnData::U8(value) => stringify(value.as_ref()),
                        ColumnData::I16(value) => stringify(value.as_ref()),
                        ColumnData::I32(value) => stringify(value.as_ref()),
                        ColumnData::I64(value) => stringify(value.as_ref()),
                        ColumnData::F32(value) => stringify(value.as_ref()),
                        ColumnData::F64(value) => stringify(value.as_ref()),
                        ColumnData::Bit(value) => stringify(value.as_ref()),
                        ColumnData::String(value) => stringify(value.as_ref()),
                        ColumnData::Guid(value) => stringify(value.as_ref()),
                        ColumnData::Binary(value) => value.as_ref().map(|value| hex(value)),
                        ColumnData::Numeric(value) => value.map(decimal),
                        ColumnData::Xml(value) => stringify(value.as_ref()),
                        ColumnData::DateTime(_)
                        | ColumnData::SmallDateTime(_)
                        | ColumnData::DateTime2(_) => {
                            stringify(row.try_get::<NaiveDateTime, _>(index)?)
                        }
                        ColumnData::Time(_) => stringify(row.try_get::<NaiveTime, _>(index)?),
                        ColumnData::Date(_) => stringify(row.try_get::<NaiveDate, _>(index)?),
                        ColumnData::DateTimeOffset(_) => {
                            stringify(row.try_get::<DateTime<FixedOffset>, _>(index)?)
                        }
                    };
                    values.push(value);
                }
                table.rows.push(values);
            }
        }
    }
    Ok(table)
}

pub async fn edit(url: &str, statements: Vec<String>) -> DbResult<()> {
    let mut client = connect(url).await?;
    client
        .simple_query("SET XACT_ABORT ON; BEGIN TRANSACTION")
        .await?
        .into_results()
        .await?;
    for statement in statements {
        let query = format!(
            "{statement}; IF @@ROWCOUNT <> 1 THROW 50001, '{}', 1",
            crate::table_grid::CONFLICT
        );
        client.simple_query(query).await?.into_results().await?;
    }
    client
        .simple_query("COMMIT TRANSACTION")
        .await?
        .into_results()
        .await?;
    Ok(())
}

fn stringify<T: ToString>(value: Option<T>) -> Option<String> {
    value.map(|value| value.to_string())
}

fn decimal(value: Numeric) -> String {
    let scale = usize::from(value.scale());
    if scale == 0 {
        return value.value().to_string();
    }
    let sign = if value.value().is_negative() { "-" } else { "" };
    let integer = value.int_part().unsigned_abs();
    let fraction = value.dec_part().unsigned_abs();
    format!("{sign}{integer}.{fraction:0scale$}")
}

#[cfg(test)]
mod tests {
    use super::{decimal, Numeric};

    #[test]
    fn keeps_all_38_fractional_digits() {
        assert_eq!(
            decimal(Numeric::new_with_scale(-12, 38)),
            "-0.00000000000000000000000000000000000012"
        );
    }
}
