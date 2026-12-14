//! Client files and card art as `apps/server/src/index.ts` and `static-encoding.ts` serve them.

use axum::{
    body::Body,
    http::{HeaderValue, StatusCode, header},
    response::Response,
};
use std::path::{Component, Path, PathBuf};

/// Owner card art and chrome: file names are stable content keys.
pub const IMAGE_CACHE_CONTROL: &str = "public, max-age=31536000, immutable";
pub const CLIENT_CACHE_CONTROL: &str = "public, max-age=300";

pub struct Found {
    pub file: PathBuf,
    pub content_type: &'static str,
}

fn static_type(extension: &str) -> &'static str {
    match extension {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ogg" => "audio/ogg",
        "ico" => "image/x-icon",
        "json" => "application/json",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// `new URL(url, "http://localhost").pathname`: backslashes are separators and dot segments
/// (also percent-encoded ones) are resolved; percent-escapes are otherwise kept.
pub fn url_path(raw: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    let replaced = raw.replace('\\', "/");
    let parts: Vec<&str> = replaced.split('/').skip(1).collect();
    let last = parts.len().saturating_sub(1);
    for (index, part) in parts.iter().enumerate() {
        let lower = part.to_ascii_lowercase();
        let single = lower == "." || lower == "%2e";
        let double = matches!(lower.as_str(), ".." | ".%2e" | "%2e." | "%2e%2e");
        if double {
            segments.pop();
        }
        if single || double {
            // A trailing dot segment leaves the path ending in a slash.
            if index == last {
                segments.push("");
            }
            continue;
        }
        segments.push(part);
    }
    format!("/{}", segments.join("/"))
}

/// `decodeURIComponent`: percent-escapes as UTF-8; a malformed one fails.
fn decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while let Some(&byte) = bytes.get(index) {
        if byte == b'%' {
            let hex = std::str::from_utf8(bytes.get(index + 1..index + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(byte);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `URLSearchParams` decoding: a malformed escape stays as written, bad UTF-8 becomes U+FFFD.
pub fn decode_lossy(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while let Some(&byte) = bytes.get(index) {
        let escaped = (byte == b'%')
            .then(|| bytes.get(index + 1..index + 3))
            .flatten()
            .and_then(|hex| std::str::from_utf8(hex).ok())
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match escaped {
            Some(value) => {
                out.push(value);
                index += 3;
            }
            None => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `assetFile`: `/assets/cards/<name>` or `/assets/graphics/<name>`, one plain file name.
pub fn asset_file(path: &str, cards: &Path, graphics: &Path) -> Option<Found> {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let [assets, kind, name] = parts.as_slice() else { return None };
    let folder = match (*assets, *kind) {
        ("assets", "cards") => cards,
        ("assets", "graphics") => graphics,
        _ => return None,
    };
    let name = decode(name)?;
    // Dots inside a file name (title ellipses) are valid; separators, drive and stream syntax are not.
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
        return None;
    }
    let file = folder.join(&name);
    if !file.is_file() {
        return None;
    }
    let content_type = if name.ends_with(".png") {
        "image/png"
    } else if name.ends_with(".webp") {
        "image/webp"
    } else {
        "image/jpeg"
    };
    Some(Found { file, content_type })
}

/// `clientFile`: a file of the client build, or its `index.html` for an extensionless app route.
pub fn client_file(raw_path: &str, dist: &Path) -> Option<Found> {
    if !dist.exists() {
        return None;
    }
    let pathname = decode(&url_path(raw_path))?;
    // An encoded separator ("/assets/..%2f") must not turn a public path into another folder.
    if pathname.split(['/', '\\']).any(|part| part == "..") {
        return None;
    }
    let relative = if pathname == "/" { "index.html" } else { pathname.trim_start_matches('/') };
    let file = dist.join(relative);
    if file.components().any(|part| matches!(part, Component::ParentDir | Component::Prefix(_) | Component::RootDir))
        && !file.starts_with(dist)
    {
        return None;
    }
    if !file.is_file() {
        let fallback = dist.join("index.html");
        if pathname.contains('.') || !fallback.exists() {
            return None;
        }
        return Some(Found { file: fallback, content_type: static_type("html") });
    }
    let extension = file.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    Some(Found { file, content_type: static_type(&extension) })
}

/// The client build names content-hashed chunks `<name>-<8 character hash>.<js|css>`.
pub fn hashed_client_asset(path: &str) -> bool {
    let Some(name) = path.strip_prefix("/assets/") else { return false };
    if name.contains('/') {
        return false;
    }
    let Some((stem, extension)) = name.rsplit_once('.') else { return false };
    // `[^/]+-[A-Za-z0-9_-]{8}`: the hash may itself hold dashes, so the dash is the one 9 bytes from the end.
    let bytes = stem.as_bytes();
    let Some(split) = bytes.len().checked_sub(9).filter(|split| *split > 0) else { return false };
    matches!(extension, "js" | "css")
        && bytes.get(split) == Some(&b'-')
        && bytes.iter().skip(split + 1).all(|byte| byte.is_ascii_alphanumeric() || *byte == b'_' || *byte == b'-')
}

/// `acceptedEncodings`: `br` before `gzip`; `q=0` refuses one.
fn accepted(header: &str) -> Vec<&'static str> {
    let mut names = Vec::new();
    for part in header.split(',') {
        let mut pieces = part.trim().split(';').map(str::trim);
        let name = pieces.next().unwrap_or_default().to_ascii_lowercase();
        let refused = pieces
            .find_map(|piece| piece.to_ascii_lowercase().strip_prefix("q=").map(|q| q.parse::<f64>().map_or(true, |q| q <= 0.0)))
            .unwrap_or(false);
        if !name.is_empty() && !refused {
            names.push(name);
        }
    }
    ["br", "gzip"].into_iter().filter(|encoding| names.iter().any(|name| name == encoding)).collect()
}

/// `precompressedVariant`: the build's `.br`/`.gz` sibling the request accepts, unless it is
/// empty or older than its source.
pub fn precompressed_variant(file: &Path, header: &str) -> Option<(PathBuf, &'static str)> {
    let source = std::fs::metadata(file).ok().filter(std::fs::Metadata::is_file)?.modified().ok()?;
    accepted(header).into_iter().find_map(|encoding| {
        let suffix = if encoding == "br" { ".br" } else { ".gz" };
        let mut name = file.as_os_str().to_owned();
        name.push(suffix);
        let variant = PathBuf::from(name);
        let stamp = std::fs::metadata(&variant).ok().filter(std::fs::Metadata::is_file)?;
        (stamp.len() > 0 && stamp.modified().ok()? >= source).then_some((variant, encoding))
    })
}

/// A file that vanished or cannot be read ends its own response with 404, never the process.
pub async fn send(file: &Path, content_type: &'static str, cache: &'static str, encoding: Option<&'static str>) -> Response {
    let Ok(bytes) = tokio::fs::read(file).await else {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::NOT_FOUND;
        return response;
    };
    let mut response = Response::new(Body::from(bytes));
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    if let Some(encoding) = encoding {
        headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static(encoding));
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_paths_resolve_like_the_url_parser() {
        assert_eq!(url_path("/a/../b"), "/b");
        assert_eq!(url_path("/a/%2e%2E/b"), "/b");
        assert_eq!(url_path("/../.."), "/");
        assert_eq!(url_path("/a\\b"), "/a/b");
        assert_eq!(url_path("/a/."), "/a/");
    }

    #[test]
    fn hashed_assets_and_encodings() {
        assert!(hashed_client_asset("/assets/index-AbC_1-9z.js"));
        assert!(!hashed_client_asset("/assets/index-short.js"));
        assert!(!hashed_client_asset("/assets/x/index-AbC_1-9z.js"));
        assert_eq!(accepted("gzip, br;q=0"), vec!["gzip"]);
        assert_eq!(accepted("GZIP, BR"), vec!["br", "gzip"]);
        assert_eq!(decode("%E2%80%A6"), Some("…".to_owned()));
        assert_eq!(decode("%zz"), None);
    }

    #[test]
    fn client_files_stay_in_the_build() {
        let dist = std::env::temp_dir().join(format!("b5-server-files-{}", std::process::id()));
        std::fs::create_dir_all(dist.join("assets")).ok();
        std::fs::write(dist.join("index.html"), "<html>").ok();
        std::fs::write(dist.join("assets/app.js"), "x").ok();
        assert_eq!(client_file("/", &dist).map(|found| found.content_type), Some("text/html; charset=utf-8"));
        assert_eq!(client_file("/assets/app.js", &dist).map(|found| found.content_type), Some("text/javascript; charset=utf-8"));
        assert_eq!(client_file("/lobby", &dist).map(|found| found.file), Some(dist.join("index.html")));
        assert!(client_file("/missing.js", &dist).is_none());
        assert!(client_file("/assets/..%2f..%2fsecret", &dist).is_none());
        std::fs::remove_dir_all(&dist).ok();
    }
}
