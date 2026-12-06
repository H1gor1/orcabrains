use crate::DbResult;
use percent_encoding::percent_decode_str;
use url::Url;

pub fn parse(value: &str, schemes: &[&str]) -> DbResult<Url> {
    let url = Url::parse(value)?;
    if !schemes.contains(&url.scheme()) || url.host().is_none() {
        return Err(format!(
            "Expected a {} connection URL with a host",
            schemes.join(" or ")
        )
        .into());
    }
    Ok(url)
}

pub fn decode(value: &str) -> DbResult<String> {
    Ok(percent_decode_str(value).decode_utf8()?.into_owned())
}
