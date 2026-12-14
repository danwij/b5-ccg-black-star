//! The Babylon 5 CCG game server in Rust (docs/rust-server-plan.md), replacing `apps/server`.
//! M1: the public HTTP routes (client files, card art, health) with the Node server's headers.

#![forbid(unsafe_code)]
#![expect(clippy::print_stderr, reason = "a server reports start-up and failures on standard error")]

mod files;

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderValue, Method, StatusCode, header, request::Parts},
    response::Response,
};
use std::{path::PathBuf, sync::Arc};

struct Config {
    client_dist: PathBuf,
    cards: PathBuf,
    graphics: PathBuf,
}

/// `httpPermission` (apps/server/src/access-control.ts).
fn permission(path: &str, method: &Method) -> &'static str {
    if ["/auth/me", "/auth/login", "/auth/signup"].contains(&path) {
        return "public";
    }
    if (method == Method::GET || method == Method::HEAD)
        && (["/", "/login", "/signup", "/index.html", "/health", "/favicon.ico"].contains(&path) || path.starts_with("/assets/"))
    {
        return "public";
    }
    let admin = ["/lab", "/replays", "/auth/users", "/auth/codes", "/admin/decks"]
        .iter()
        .any(|root| path == *root || path.starts_with(&format!("{root}/")));
    if admin { "admin" } else { "user" }
}

/// `sameOrigin` (apps/server/src/auth-api.ts): no Origin header, or one whose host is the Host header.
fn same_origin(request: &Parts) -> bool {
    let Some(origin) = request.headers.get(header::ORIGIN) else {
        return true;
    };
    let host = request.headers.get(header::HOST).and_then(|host| host.to_str().ok()).unwrap_or_default();
    // `new URL(origin).host`: lower case, without the scheme's default port.
    let Some((scheme, rest)) = origin.to_str().ok().and_then(|origin| origin.split_once("://")) else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or_default().to_ascii_lowercase();
    let default = if scheme.eq_ignore_ascii_case("https") { ":443" } else { ":80" };
    let authority = authority.strip_suffix(default).unwrap_or(&authority);
    !authority.is_empty() && authority == host
}

/// `json` (apps/server/src/auth-api.ts).
fn json(status: StatusCode, body: String) -> Response {
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn handle(State(config): State<Arc<Config>>, request: Request) -> Response {
    // Only the head: a borrowed body would keep the handler from moving between threads.
    let (parts, _body) = request.into_parts();
    let mut response = route(&config, &parts).await;
    let headers = response.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    response
}

async fn route(config: &Config, request: &Parts) -> Response {
    let path = files::url_path(request.uri.path());
    // No accounts yet (M2): every route that needs a login answers as to a logged-out visitor.
    if permission(&path, &request.method) != "public" {
        return json(StatusCode::UNAUTHORIZED, r#"{"error":"Please log in."}"#.to_owned());
    }
    if !same_origin(request) {
        return json(StatusCode::FORBIDDEN, r#"{"error":"Origin is not allowed."}"#.to_owned());
    }
    // Node compares the raw request URL here, query included.
    let url = request.uri.path_and_query().map_or("/", |path| path.as_str());
    if url == "/health" {
        let mut response = Response::new(Body::from(r#"{"ok":true}"#));
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
        return response;
    }
    if let Some(asset) = files::asset_file(&path, &config.cards, &config.graphics) {
        return files::send(&asset.file, asset.content_type, files::IMAGE_CACHE_CONTROL, None).await;
    }
    if let Some(page) = files::client_file(request.uri.path(), &config.client_dist) {
        let immutable = page.content_type.starts_with("image/") || files::hashed_client_asset(&path);
        let accept = request.headers.get(header::ACCEPT_ENCODING).and_then(|value| value.to_str().ok()).unwrap_or_default();
        let variant = files::precompressed_variant(&page.file, accept);
        let cache = if immutable { files::IMAGE_CACHE_CONTROL } else { files::CLIENT_CACHE_CONTROL };
        let file = variant.as_ref().map_or(&page.file, |(file, _)| file);
        let mut response = files::send(file, page.content_type, cache, variant.as_ref().map(|(_, encoding)| *encoding)).await;
        // Caches must not hand a compressed copy to a client that did not ask for one.
        response.headers_mut().insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
        return response;
    }
    let mut response = Response::new(Body::empty());
    *response.status_mut() = StatusCode::NOT_FOUND;
    response
}

fn config() -> Result<Config, std::io::Error> {
    let root = std::env::current_dir()?;
    let client_dist = std::env::var_os("CLIENT_DIST").map_or_else(|| root.join("apps/client/dist"), PathBuf::from);
    Ok(Config { client_dist, cards: root.join("card_images"), graphics: root.join("graphics") })
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    let port = std::env::var("PORT").ok().and_then(|port| port.parse::<u16>().ok()).unwrap_or(8787);
    let host = std::env::var("B5_BIND_HOST").unwrap_or_else(|_| "0.0.0.0".to_owned());
    let outcome = async {
        let app = Router::new().fallback(handle).with_state(Arc::new(config()?));
        let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await?;
        eprintln!("B5 match server (Rust) listening on {}", listener.local_addr()?.port());
        axum::serve(listener, app).await
    }
    .await;
    match outcome {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("b5-server: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
