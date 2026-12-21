//! The Babylon 5 CCG game server in Rust (docs/rust-server-plan.md), replacing `apps/server`.
//! M1: public routes. M2: accounts, the login gate and the card data routes. M3: tables on `/ws`.

#![forbid(unsafe_code)]
#![expect(clippy::print_stderr, reason = "a server reports start-up and failures on standard error")]

mod auth;
mod auth_api;
mod decks;
mod files;
mod gateway;
mod lab;
mod presence;
mod replay;
mod social;
mod socket;
mod store;
mod tables;
mod tutorial;

use auth::AuthStore;
use auth_api::{cookie_token, json};
use axum::{
    Router,
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{HeaderValue, Method, StatusCode, header, request::Parts},
    response::Response,
};
use serde_json::{Value, json, value::RawValue};
use std::{collections::HashMap, net::SocketAddr, path::PathBuf, sync::Arc};

struct Server {
    root: PathBuf,
    client_dist: PathBuf,
    accounts: Arc<AuthStore>,
    limits: auth_api::Limits,
    data: CardData,
    table: Arc<gateway::Shared>,
    /// `B5_MEASURE_GAMES`: when set, `/measure/game` and `/measure/stop` exist for this token.
    measure_token: Option<String>,
}

/// Response bodies the TypeScript catalog code writes at build time (`tools/server-data/export.ts`).
struct CardData {
    catalog: String,
    catalog_admin: String,
    ranges: String,
    mechanics: HashMap<String, Box<RawValue>>,
}

impl CardData {
    fn load(folder: &std::path::Path) -> Result<Self, Box<dyn std::error::Error>> {
        let read = |name: &str| std::fs::read_to_string(folder.join(name)).map_err(|error| format!("{}: {error}", folder.join(name).display()));
        Ok(Self {
            catalog: read("catalog.json")?,
            catalog_admin: read("catalog-admin.json")?,
            ranges: read("catalog-ranges.json")?,
            mechanics: serde_json::from_str(&read("mechanics.json")?)?,
        })
    }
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

/// `clientAddress`: behind the proxy (`B5_TRUST_PROXY=1`) the last X-Forwarded-For entry.
fn client_address(request: &Parts, peer: SocketAddr) -> String {
    let forwarded = (std::env::var("B5_TRUST_PROXY").as_deref() == Ok("1"))
        .then(|| request.headers.get("x-forwarded-for").and_then(|value| value.to_str().ok()))
        .flatten()
        .and_then(|value| value.rsplit(',').next())
        .map(str::trim)
        .unwrap_or_default();
    if forwarded.is_empty() { peer.ip().to_string() } else { forwarded.to_owned() }
}

fn raw_json(status: StatusCode, body: String, cache: Option<&'static str>) -> Response {
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    if let Some(cache) = cache {
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    }
    response
}

fn empty(status: StatusCode) -> Response {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = status;
    response
}

/// `summarizeMechanic` for an id no catalog card matches.
fn empty_summary(id: &str) -> Value {
    let note = "No catalog card matches that id.";
    json!({
        "requestedId": id, "found": false, "playableDefinitionId": null, "name": "", "primaryType": "",
        "printedText": "", "effectiveText": "", "coverage": "missing", "coverageNote": note, "behaviorId": null,
        "placeable": false, "placeableReason": note, "canEnterPlay": false, "fields": [],
    })
}

/// `Number(value ?? fallback)` when it is a safe integer: blank text is 0, anything else unparsable is refused.
fn js_safe_integer(value: Option<&str>) -> Option<i64> {
    let trimmed = value?.trim();
    let number = if trimmed.is_empty() { 0.0 } else { trimmed.parse::<f64>().ok()? };
    (number.is_finite() && number.fract() == 0.0 && number.abs() <= 9_007_199_254_740_991.0).then_some(number as i64)
}

/// `URLSearchParams.get(name)`: the first value, `+` as a space, percent-escapes decoded.
fn query_value(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let decode = |text: &str| files::decode_lossy(&text.replace('+', " "));
        (decode(key) == name).then(|| decode(value))
    })
}

async fn handle(State(server): State<Arc<Server>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, request: Request) -> Response {
    let (mut parts, body) = request.into_parts();
    if parts.uri.path() == "/ws" && parts.headers.contains_key(header::UPGRADE) {
        return table_socket(&server, &mut parts).await;
    }
    if let Some(token) = server.measure_token.as_deref()
        && parts.method == Method::POST
        && (parts.uri.path() == "/measure/game"
            || (parts.uri.path() == "/measure/stop" && parts.headers.get("x-b5-measure").and_then(|value| value.to_str().ok()) == Some(token)))
    {
        let mut response = measure(&server, &parts, body, token).await;
        let headers = response.headers_mut();
        headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
        headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
        return response;
    }
    // Bodies here are small JSON; a larger one fails its route's own size check.
    // Deck admin requests may be up to 256 KiB.
    let body = axum::body::to_bytes(body, 256 * 1024).await.unwrap_or_else(|_| vec![0_u8; 256 * 1024 + 1].into());
    let mut response = route(&server, &parts, &body, &client_address(&parts, peer)).await;
    let headers = response.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    response
}

/// Measurement only (tools/measure): `/measure/game` plays a saved match between computer seats.
async fn measure(server: &Server, parts: &Parts, body: Body, token: &str) -> Response {
    let sent = parts.headers.get("x-b5-measure").and_then(|value| value.to_str().ok());
    if parts.uri.path() == "/measure/stop" {
        tokio::spawn(async {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            std::process::exit(0);
        });
        return json(StatusCode::OK, &json!({"stopping": true}));
    }
    if sent != Some(token) {
        return json(StatusCode::FORBIDDEN, &json!({"error": "Measurement token required."}));
    }
    let Ok(body) = axum::body::to_bytes(body, 64 * 1024 * 1024).await else {
        return json(StatusCode::PAYLOAD_TOO_LARGE, &json!({"error": "Saved match is too large."}));
    };
    // `Number(header ?? 1024)` as a loop bound: unparsable means no decisions.
    let decisions = parts.headers.get("x-b5-measure-decisions").map_or(Some(1024.0), |value| value.to_str().ok().and_then(|text| text.trim().parse::<f64>().ok()));
    let decisions = decisions.filter(|count| *count > 0.0).map_or(0, |count| count.ceil().min(1e9) as usize);
    let saved: Value = match serde_json::from_slice(&body) {
        Ok(saved) => saved,
        Err(error) => return json(StatusCode::INTERNAL_SERVER_ERROR, &json!({"error": error.to_string()})),
    };
    match gateway::measure_game(&server.table, saved, decisions).await {
        Ok(answer) => json(StatusCode::OK, &answer),
        Err(error) => json(StatusCode::INTERNAL_SERVER_ERROR, &json!({"error": error})),
    }
}

async fn route(server: &Server, request: &Parts, body: &[u8], client: &str) -> Response {
    let path = files::url_path(request.uri.path());
    let permission = permission(&path, &request.method);
    let token = cookie_token(&request.headers);
    let account = match server.accounts.authenticate(&token) {
        Ok(account) => account,
        Err(error) => {
            eprintln!("Account lookup failed: {error:?}");
            return json(StatusCode::INTERNAL_SERVER_ERROR, &json!({"error": "Server error."}));
        }
    };
    if permission != "public" && account.is_none() {
        return json(StatusCode::UNAUTHORIZED, &json!({"error": "Please log in."}));
    }
    if !same_origin(request) {
        return json(StatusCode::FORBIDDEN, &json!({"error": "Origin is not allowed."}));
    }
    if permission == "admin" && account.as_ref().is_none_or(|account| account.role != "admin") {
        return json(StatusCode::FORBIDDEN, &json!({"error": "Admin access required."}));
    }
    let mut response = logged_in_route(server, request, body, client, &path, account.as_ref()).await;
    // Node sets `no-store` first on every route behind the gate; a route's own header wins.
    if permission != "public" && !response.headers().contains_key(header::CACHE_CONTROL) {
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

async fn logged_in_route(server: &Server, request: &Parts, body: &[u8], client: &str, path: &str, account: Option<&auth::Account>) -> Response {
    if path.starts_with("/auth/") {
        let request = auth_api::Request { path, method: &request.method, headers: &request.headers, body, client, same_origin: true };
        return auth_api::handle(&server.accounts, &server.limits, request).await;
    }
    if (request.method == Method::GET || request.method == Method::POST) && (path == "/replays" || path.starts_with("/replays/")) {
        let tables = server.table.gateway().tables().clone();
        let (method, path, query) = (request.method.as_str().to_owned(), path.to_owned(), request.uri.query().unwrap_or_default().to_owned());
        // Archive reads decompress and decode frames; keep them off the async workers.
        let answer = tokio::task::spawn_blocking(move || -> Result<Response, String> {
            let integer = |name: &str, fallback: i64, min: i64| js_safe_integer(query_value(&query, name).as_deref()).filter(|value| *value >= min).unwrap_or(fallback);
            match replay::respond(&tables.replays, &tables.maintenance, &method, &path, &integer) {
                replay::Reply::Json(status, body) => Ok(raw_json(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), body.to_string(), Some("no-store"))),
                replay::Reply::Export { filename, summary } => {
                    // shortcut: the export is assembled in memory (Node streams it); stream it if exports grow past a few MB.
                    let mut text = String::new();
                    replay::export_chunks(&tables.replays, &summary, decks::iso_now(), &mut |chunk| {
                        text.push_str(&chunk);
                        true
                    })?;
                    let mut response = Response::new(Body::from(text));
                    let headers = response.headers_mut();
                    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
                    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
                    let disposition = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")).map_err(|error| error.to_string())?;
                    headers.insert(header::CONTENT_DISPOSITION, disposition);
                    Ok(response)
                }
            }
        })
        .await;
        return match answer {
            Ok(Ok(response)) => response,
            _ => json(StatusCode::INTERNAL_SERVER_ERROR, &json!({"error": "The recording could not be read."})),
        };
    }
    if path == "/admin/decks" || path.starts_with("/admin/decks/") {
        let tables = server.table.gateway().tables().clone();
        let content_type = request.headers.get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok());
        let editor = account.map(|account| account.id.clone()).unwrap_or_default();
        let method = request.method.as_str().to_owned();
        let path = path.to_owned();
        let body = body.to_vec();
        let content_type = content_type.map(str::to_owned);
        // Validation runs engine setups; keep it off the async workers.
        let answer = tokio::task::spawn_blocking(move || decks::serve(&tables, &method, &path, content_type.as_deref(), &body, &editor)).await;
        let Ok(answer) = answer else { return json(StatusCode::INTERNAL_SERVER_ERROR, &json!({"error": "The deck library could not complete this request. Try again."})) };
        if answer.changed {
            let messages = server.table.gateway().refresh_deck_choices();
            server.table.publish(&messages);
        }
        return json(StatusCode::from_u16(answer.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), &answer.body);
    }
    // Node compares the raw request URL here, query included.
    let url = request.uri.path_and_query().map_or("/", |path| path.as_str());
    if url == "/sources/published-card-errata.pdf" {
        let file = server.root.join("rule_books").join("2. Enginechanges.pdf");
        if !file.is_file() {
            return empty(StatusCode::NOT_FOUND);
        }
        // `no-store`, as every route behind the login gate.
        return files::send(&file, "application/pdf", "no-store", None).await;
    }
    if request.method == Method::POST && url == "/session" {
        let Some(account) = account else { return json(StatusCode::UNAUTHORIZED, &json!({"error": "Please log in."})) };
        server.table.gateway().open_session(&account.username, &account.game_token);
        return json(StatusCode::OK, &json!({"token": account.game_token}));
    }
    if request.method == Method::POST && url == "/lab/placement" {
        let tables = server.table.gateway().tables().clone();
        let parsed = if body.len() > 32_768 { None } else { serde_json::from_slice::<Value>(body).ok() };
        return match parsed.map(|body| lab::visual_placement(&tables, &body)) {
            Some(Ok(preview)) => json(StatusCode::OK, &preview),
            _ => {
                let mut response = json(StatusCode::BAD_REQUEST, &json!({"targets": [], "reason": "Unable to read this visual table."}));
                // Node's 400 here carries no cache header of its own; the gate's `no-store` still applies.
                response.headers_mut().remove(header::CACHE_CONTROL);
                response
            }
        };
    }
    if request.method == Method::GET && url == "/practice/players" {
        return raw_json(StatusCode::OK, server.table.gateway().tables().practice_players().to_string(), Some("no-store"));
    }
    if request.method == Method::GET && url == "/practice/decks" {
        return raw_json(StatusCode::OK, server.table.gateway().practice_decks().to_string(), Some("no-store"));
    }
    if request.method == Method::POST && (url == "/presence" || url == "/presence/invite") {
        let Some(account) = account else { return json(StatusCode::UNAUTHORIZED, &json!({"error": "Please log in."})) };
        let table = &server.table;
        let connected = |token: &str| table.hub.connected(token);
        if url == "/presence" {
            return json(StatusCode::OK, &table.gateway().presence(&account.game_token, &account.username, &connected));
        }
        let parsed = if body.len() > 1024 { None } else { serde_json::from_slice::<Value>(body).ok() };
        let Some(to) = parsed.as_ref().and_then(|body| body.get("to")).and_then(Value::as_str).filter(|to| !to.is_empty()) else {
            return json(StatusCode::BAD_REQUEST, &json!({"error": "Choose a player to invite."}));
        };
        return match table.gateway().invite(&account.game_token, to, &connected) {
            Ok(()) => json(StatusCode::OK, &json!({})),
            Err(error) => json(StatusCode::CONFLICT, &json!({"error": error})),
        };
    }
    if url == "/health" {
        return raw_json(StatusCode::OK, r#"{"ok":true}"#.to_owned(), None);
    }
    if url == "/catalog" {
        let admin = account.is_some_and(|account| account.role == "admin");
        let body = if admin { &server.data.catalog_admin } else { &server.data.catalog };
        return raw_json(StatusCode::OK, body.clone(), Some("no-store"));
    }
    if url == "/catalog/ranges" {
        return raw_json(StatusCode::OK, server.data.ranges.clone(), None);
    }
    if url.starts_with("/lab/mechanic") {
        let id = request.uri.query().and_then(|query| query_value(query, "id")).unwrap_or_default();
        let body = server.data.mechanics.get(&id).map_or_else(|| empty_summary(&id).to_string(), |summary| summary.get().to_owned());
        return raw_json(StatusCode::OK, body, Some("no-store"));
    }
    if let Some(asset) = files::asset_file(path, &server.root.join("card_images"), &server.root.join("graphics")) {
        return files::send(&asset.file, asset.content_type, files::IMAGE_CACHE_CONTROL, None).await;
    }
    if let Some(page) = files::client_file(request.uri.path(), &server.client_dist) {
        let immutable = page.content_type.starts_with("image/") || files::hashed_client_asset(path);
        let accept = request.headers.get(header::ACCEPT_ENCODING).and_then(|value| value.to_str().ok()).unwrap_or_default();
        let variant = files::precompressed_variant(&page.file, accept);
        let cache = if immutable { files::IMAGE_CACHE_CONTROL } else { files::CLIENT_CACHE_CONTROL };
        let file = variant.as_ref().map_or(&page.file, |(file, _)| file);
        let mut response = files::send(file, page.content_type, cache, variant.as_ref().map(|(_, encoding)| *encoding)).await;
        // Caches must not hand a compressed copy to a client that did not ask for one.
        response.headers_mut().insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
        return response;
    }
    empty(StatusCode::NOT_FOUND)
}

/// `/ws`: same origin and a signed-in account, then the table protocol (socket.rs).
async fn table_socket(server: &Arc<Server>, parts: &mut Parts) -> Response {
    use axum::extract::FromRequestParts;
    let cookie = cookie_token(&parts.headers);
    let signed_in = matches!(server.accounts.authenticate(&cookie), Ok(Some(_)));
    if !same_origin(parts) || !signed_in {
        return empty(StatusCode::UNAUTHORIZED);
    }
    match axum::extract::ws::WebSocketUpgrade::from_request_parts(parts, &()).await {
        Ok(upgrade) => {
            let table = server.table.clone();
            upgrade.max_message_size(64 * 1024).on_upgrade(move |socket| socket::serve(table, socket, cookie))
        }
        Err(rejection) => axum::response::IntoResponse::into_response(rejection),
    }
}

fn start() -> Result<Server, Box<dyn std::error::Error>> {
    let root = std::env::current_dir()?;
    let env_path = |name: &str, default: PathBuf| std::env::var_os(name).map_or(default, PathBuf::from);
    let client_dist = env_path("CLIENT_DIST", root.join("apps/client/dist"));
    let auth_path = env_path("AUTH_DB_PATH", root.join(".b5-auth").join("accounts.sqlite"));
    let accounts = AuthStore::open(&auth_path).map_err(|error| format!("{auth_path:?}: {error:?}"))?;
    let initial = std::env::var("AUTH_INITIAL_SIGNUP_CODE").ok();
    if let Some(code) = accounts.bootstrap(initial.as_deref()).map_err(|error| format!("{error:?}"))? {
        let folder = auth_path.parent().map(std::path::Path::to_path_buf).unwrap_or_default();
        std::fs::create_dir_all(&folder)?;
        let file = folder.join("initial-signup-code.txt");
        std::fs::write(&file, format!("{code}\n"))?;
        restrict_to_owner(&file)?;
        eprintln!("Initial signup code saved to {}", file.display());
    }
    let data_folder = env_path("B5_SERVER_DATA", root.join("dist").join("server-data"));
    let data = CardData::load(&data_folder)?;
    let mut tables = tables::Tables::load(
        &data_folder,
        env_path("DECK_DB_PATH", root.join(".b5-decks").join("decks.sqlite")),
        &env_path("B5_COMPUTER_PLAYERS", root.join("data").join("computer-players")),
        &env_path("REPLAY_DB_PATH", root.join("replays.sqlite")),
    )?;
    for (deck, reason) in gateway::check_bundled_decks(&mut tables) {
        eprintln!("Deck {deck} is unavailable: {reason}");
    }
    let match_path = env_path("MATCH_DB_PATH", root.join("matches.sqlite"));
    let matches = store::MatchStore::open(&match_path).map_err(|error| format!("{match_path:?}: {error}"))?;
    let accounts = Arc::new(accounts);
    let table = Arc::new(gateway::Shared::new(
        gateway::Gateway::new(Arc::new(tables), Arc::new(matches)),
        socket::Hub::new(accounts.clone()),
    ));
    Ok(Server { root, client_dist, accounts, limits: auth_api::Limits::default(), data, table, measure_token: std::env::var("B5_MEASURE_GAMES").ok() })
}

/// Node writes the code file with mode 0600; on Windows the folder's permissions apply.
#[cfg(unix)]
fn restrict_to_owner(file: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600))
}

#[cfg(not(unix))]
fn restrict_to_owner(_file: &std::path::Path) -> std::io::Result<()> {
    Ok(())
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    let port = std::env::var("PORT").ok().and_then(|port| port.parse::<u16>().ok()).unwrap_or(8787);
    let host = std::env::var("B5_BIND_HOST").unwrap_or_else(|_| "0.0.0.0".to_owned());
    let outcome = async {
        let server = Arc::new(start()?);
        // Idle matches leave memory when B5_IDLE_UNLOAD_MINUTES is a positive number; resume reopens them.
        let idle_minutes = std::env::var("B5_IDLE_UNLOAD_MINUTES").ok().and_then(|value| value.parse::<f64>().ok()).unwrap_or(0.0);
        if idle_minutes > 0.0 {
            let table = server.table.clone();
            tokio::spawn(async move {
                let mut ticks = tokio::time::interval(std::time::Duration::from_secs(60));
                ticks.tick().await;
                loop {
                    ticks.tick().await;
                    let connected = |token: &str| table.hub.connected(token);
                    // Minutes to milliseconds; a fraction of a millisecond does not matter.
                    #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss, reason = "a positive number of minutes")]
                    let idle_ms = (idle_minutes * 60_000.0) as u64;
                    table.gateway().unload_idle(&connected, idle_ms);
                }
            });
        }
        let app = Router::new().fallback(handle).with_state(server);
        let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await?;
        eprintln!("B5 match server (Rust) listening on {}", listener.local_addr()?.port());
        axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await?;
        Ok::<(), Box<dyn std::error::Error>>(())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_values_decode_like_url_search_params() {
        assert_eq!(query_value("id=a%20b&id=c", "id"), Some("a b".to_owned()));
        assert_eq!(query_value("x=1&id=a+b", "id"), Some("a b".to_owned()));
        assert_eq!(query_value("x=1", "id"), None);
        assert_eq!(permission("/auth/codes/revoke", &Method::POST), "admin");
        assert_eq!(permission("/auth/codes/name", &Method::POST), "admin");
        assert_eq!(permission("/auth/users/name", &Method::POST), "admin");
        assert_eq!(permission("/assets/x.js", &Method::GET), "public");
        assert_eq!(permission("/assets/x.js", &Method::POST), "user");
    }
}
