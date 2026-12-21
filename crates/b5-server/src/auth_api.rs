//! The `/auth/*` routes: `AuthApi` in `apps/server/src/auth-api.ts`.

use crate::auth::{Account, AuthError, AuthResult, AuthStore, derive, now_ms};
use axum::{
    body::Body,
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::Response,
};
use serde_json::{Map, Value, json};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
};

/// `json` (auth-api.ts): JSON with `no-store`.
pub fn json(status: StatusCode, value: &Value) -> Response {
    let mut response = Response::new(Body::from(value.to_string()));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// `cookieToken`: the `b5_auth` cookie, or "".
pub fn cookie_token(headers: &HeaderMap) -> String {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .map(str::trim)
        .find_map(|cookie| cookie.strip_prefix("b5_auth="))
        .unwrap_or_default()
        .to_owned()
}

/// JavaScript `String(value)` for the few shapes a request field takes.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items.iter().map(|item| if item.is_null() { String::new() } else { js_string(Some(item)) }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".to_owned(),
        Some(other) => other.to_string(),
    }
}

/// `body`: at most 8 KiB of JSON object; an empty body is `{}`.
fn body(bytes: &[u8]) -> AuthResult<Map<String, Value>> {
    if bytes.len() > 8192 {
        return Err(AuthError::Player("Request too large.".to_owned()));
    }
    let text = if bytes.is_empty() { b"{}".as_slice() } else { bytes };
    // shortcut: malformed JSON answers "Invalid request." where Node echoes JSON.parse's own
    // message; only a hand-made request sees it, so it stays until a client needs the detail.
    match serde_json::from_slice::<Value>(text) {
        Ok(Value::Object(fields)) => Ok(fields),
        Ok(_) | Err(_) => Err(AuthError::Player("Invalid request.".to_owned())),
    }
}

/// Per-address limit on login and signup posts, and how many password hashes run at once.
#[derive(Default)]
pub struct Limits {
    attempts: Mutex<HashMap<String, (u32, i64)>>,
    password_requests: AtomicU32,
}

pub struct Request<'r> {
    pub path: &'r str,
    pub method: &'r Method,
    pub headers: &'r HeaderMap,
    pub body: &'r [u8],
    pub client: &'r str,
    pub same_origin: bool,
}

fn cookie(value: &str, age: u32) -> String {
    let secure = std::env::var("NODE_ENV").as_deref() == Ok("production") || std::env::var("AUTH_COOKIE_SECURE").as_deref() == Ok("true");
    format!("b5_auth={value}; HttpOnly; SameSite=Strict; Path=/; Max-Age={age}{}", if secure { "; Secure" } else { "" })
}

fn with_cookie(mut response: Response, value: &str, age: u32) -> Response {
    if let Ok(header) = HeaderValue::from_str(&cookie(value, age)) {
        response.headers_mut().insert(header::SET_COOKIE, header);
    }
    response
}

/// Runs a password hash on the blocking pool, as Node runs scrypt off its event loop.
async fn derive_off_thread(password: String, salt: String) -> AuthResult<Vec<u8>> {
    tokio::task::spawn_blocking(move || derive(&password, &salt))
        .await
        .map_err(|error| AuthError::Internal(error.to_string()))?
}

struct Busy<'l>(&'l AtomicU32);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

pub async fn handle(store: &Arc<AuthStore>, limits: &Limits, request: Request<'_>) -> Response {
    match route(store, limits, &request).await {
        Ok(response) => response,
        Err(AuthError::Player(message) | AuthError::Internal(message)) => json(StatusCode::BAD_REQUEST, &json!({"error": message})),
    }
}

async fn route(store: &Arc<AuthStore>, limits: &Limits, request: &Request<'_>) -> AuthResult<Response> {
    let token = cookie_token(request.headers);
    let user = store.authenticate(&token)?;
    if !request.same_origin {
        return Ok(json(StatusCode::FORBIDDEN, &json!({"error": "Origin is not allowed."})));
    }
    let (path, post) = (request.path, request.method == Method::POST);
    if path == "/auth/me" && request.method == Method::GET {
        let user = user.as_ref().map(|user| store.signed_in_user(user)).transpose()?;
        return Ok(json(StatusCode::OK, &json!({"user": user})));
    }
    if (path == "/auth/login" || path == "/auth/signup") && post {
        return sign_in(store, limits, request, &token).await;
    }
    let Some(user) = user else {
        return Ok(json(StatusCode::UNAUTHORIZED, &json!({"error": "Please log in."})));
    };
    let still = |role: Option<&str>| -> AuthResult<bool> {
        Ok(store.authenticate(&token)?.is_some_and(|now| now.id == user.id && role.is_none_or(|role| now.role == role)))
    };
    if path == "/auth/preferences/music" && post {
        let data = body(request.body)?;
        let Some(Value::Bool(music)) = data.get("musicEnabled") else {
            return Err(AuthError::Player("Choose On or Off for match music.".to_owned()));
        };
        if !still(None)? {
            return Ok(json(StatusCode::UNAUTHORIZED, &json!({"error": "Please log in."})));
        }
        store.set_music_enabled(&user.id, *music)?;
        return Ok(json(StatusCode::OK, &json!({"musicEnabled": music})));
    }
    if path == "/auth/logout" && post {
        store.logout(&token)?;
        return Ok(with_cookie(json(StatusCode::OK, &json!({"ok": true})), "", 0));
    }
    let forbidden = || json(StatusCode::FORBIDDEN, &json!({"error": "Admin access required."}));
    if user.role != "admin" {
        return Ok(forbidden());
    }
    match (path, post) {
        ("/auth/users", false) if request.method == Method::GET => Ok(json(StatusCode::OK, &store.users()?)),
        ("/auth/codes", false) if request.method == Method::GET => Ok(json(StatusCode::OK, &store.codes()?)),
        ("/auth/codes", true) => {
            let data = body(request.body)?;
            let name = data.get("name").and_then(Value::as_str).unwrap_or_default();
            Ok(json(StatusCode::OK, &json!({"code": store.invite(None, name)?})))
        }
        ("/auth/codes/name", true) => {
            let data = body(request.body)?;
            if !still(Some("admin"))? {
                return Ok(forbidden());
            }
            store.name_code(&js_string(data.get("id")), data.get("name").and_then(Value::as_str).unwrap_or_default())?;
            Ok(json(StatusCode::OK, &json!({"ok": true})))
        }
        ("/auth/codes/revoke", true) => {
            let data = body(request.body)?;
            if !still(Some("admin"))? {
                return Ok(forbidden());
            }
            store.revoke_code(&js_string(data.get("id")))?;
            Ok(json(StatusCode::OK, &json!({"ok": true})))
        }
        ("/auth/users/name", true) => {
            let data = body(request.body)?;
            if !still(Some("admin"))? {
                return Ok(forbidden());
            }
            store.name_user(&js_string(data.get("id")), data.get("name").and_then(Value::as_str).unwrap_or_default())?;
            Ok(json(StatusCode::OK, &json!({"ok": true})))
        }
        ("/auth/users", true) => {
            let data = body(request.body)?;
            if !still(Some("admin"))? {
                return Ok(forbidden());
            }
            store.update(&js_string(data.get("id")), &js_string(data.get("role")), data.get("disabled").and_then(Value::as_bool))?;
            Ok(json(StatusCode::OK, &json!({"ok": true})))
        }
        _ => Ok(json(StatusCode::NOT_FOUND, &json!({"error": "Unknown account action."}))),
    }
}

async fn sign_in(store: &Arc<AuthStore>, limits: &Limits, request: &Request<'_>, token: &str) -> AuthResult<Response> {
    let now = now_ms();
    {
        let mut attempts = limits.attempts.lock().map_err(|_| AuthError::Internal("the attempt table lock is poisoned".to_owned()))?;
        attempts.retain(|_, (_, until)| *until > now);
        let size = attempts.len();
        let attempt = attempts.entry(request.client.to_owned()).or_insert((0, now + 15 * 60_000));
        attempt.0 += 1;
        if attempt.0 > 20 || size > 10_000 {
            return Ok(json(StatusCode::TOO_MANY_REQUESTS, &json!({"error": "Too many attempts. Try again in 15 minutes."})));
        }
    }
    let data = body(request.body)?;
    let (Some(Value::String(username)), Some(Value::String(password))) = (data.get("username"), data.get("password")) else {
        return Err(AuthError::Player("Enter a username and password.".to_owned()));
    };
    if password.encode_utf16().count() > 128 {
        return Err(AuthError::Player("Enter a username and password.".to_owned()));
    }
    if limits.password_requests.load(Ordering::SeqCst) >= 4 {
        return Ok(json(StatusCode::TOO_MANY_REQUESTS, &json!({"error": "Login is busy. Please try again shortly."})));
    }
    let login = request.path.ends_with("login");
    let reserved = if login { Some(store.reserve_login_attempt(username, now, request.client)?) } else { None };
    if let Some((_, wait)) = reserved.filter(|(_, wait)| *wait > 0) {
        let mut response = json(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({"error": format!("Too many login attempts for this username. Try again in {wait} seconds."), "retryAfter": wait}),
        );
        if let Ok(value) = HeaderValue::from_str(&wait.to_string()) {
            response.headers_mut().insert(header::RETRY_AFTER, value);
        }
        return Ok(response);
    }
    limits.password_requests.fetch_add(1, Ordering::SeqCst);
    let account: Account = {
        let _busy = Busy(&limits.password_requests);
        if login {
            let (row, salt, expected) = store.password_of(username)?;
            let key = derive_off_thread(password.clone(), salt).await?;
            AuthStore::verify(row, &key, &expected)?
        } else {
            let code = js_string(Some(data.get("code").unwrap_or(&Value::String(String::new()))));
            let code = if data.get("code").is_some_and(Value::is_null) { String::new() } else { code };
            store.check_signup(username, password, &code)?;
            let salt = AuthStore::salt();
            let key = derive_off_thread(password.clone(), salt.clone()).await?;
            store.create(username, &salt, &key, &code)?
        }
    };
    if let Some((Some(id), _)) = reserved {
        store.clear_login_attempts(username, id, request.client)?;
    }
    store.logout(token)?;
    let session = store.session(&account)?;
    let user = store.signed_in_user(&account)?;
    Ok(with_cookie(json(StatusCode::OK, &json!({"user": user})), &session, 7 * 86_400))
}
