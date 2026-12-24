//! `/ws` (apps/server/src/index.ts, `websocket-connection.ts`, `access-control.ts`): one task per
//! socket reads and writes, a second handles its messages strictly in order, and every message
//! out re-checks the account behind the socket.

use crate::auth::{Account, AuthStore};
use crate::gateway::{self, Shared, Thrown};
use axum::extract::ws::{CloseFrame, Message, WebSocket};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tokio::sync::mpsc;

const MAX_PLAYERS: f64 = 10.0;

enum Outgoing {
    Text(String),
    Close(u16, &'static str),
}

struct Client {
    id: u64,
    cookie: String,
    out: mpsc::UnboundedSender<Outgoing>,
}

/// The open sockets of each table token.
pub struct Hub {
    accounts: Arc<AuthStore>,
    sockets: Mutex<HashMap<String, Vec<Client>>>,
    next: AtomicU64,
    budget: Mutex<HashMap<String, (u32, u64)>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn error(code: &str, message: &str) -> Value {
    json!({"type": "error", "code": code, "message": message})
}

impl Hub {
    pub fn new(accounts: Arc<AuthStore>) -> Self {
        Self { accounts, sockets: Mutex::default(), next: AtomicU64::new(1), budget: Mutex::default() }
    }

    pub fn connected(&self, token: &str) -> bool {
        lock(&self.sockets).get(token).is_some_and(|clients| !clients.is_empty())
    }

    /// `messageBudget`: 1,200 table messages a minute per account, and 30 new tables or join
    /// attempts in 10 minutes (which also keeps six-character private codes from being guessed).
    fn allow(&self, account: &str, kind: &str) -> bool {
        let now = u64::try_from(crate::auth::now_ms()).unwrap_or(0);
        let mut windows = lock(&self.budget);
        let mut take = |key: String, max: u32, ms: u64| {
            let window = windows.entry(key).or_insert((0, now + ms));
            if window.1 <= now {
                *window = (0, now + ms);
            }
            window.0 += 1;
            window.0 <= max
        };
        take(format!("m:{account}"), 1200, 60_000)
            && (!["createTutorial", "createPractice", "createLobby", "createLab", "joinLobby"].contains(&kind) || take(format!("t:{account}"), 30, 600_000))
    }
}

impl Shared {
    /// `sendAuthorized` for each `(token, message)`: to every socket of the token whose account
    /// may still see it; others are closed.
    pub fn publish(&self, messages: &[(String, Value)]) {
        if messages.is_empty() {
            return;
        }
        let targets: Vec<(String, mpsc::UnboundedSender<Outgoing>, String)> = {
            let sockets = lock(&self.hub.sockets);
            messages
                .iter()
                .flat_map(|(token, message)| {
                    let text = message.to_string();
                    sockets.get(token).into_iter().flatten().map(move |client| (client.cookie.clone(), client.out.clone(), text.clone()))
                })
                .collect()
        };
        for (cookie, out, text) in targets {
            self.send_authorized(&cookie, &out, text);
        }
    }

    fn send_authorized(&self, cookie: &str, out: &mpsc::UnboundedSender<Outgoing>, text: String) {
        let account = self.hub.accounts.authenticate(cookie).ok().flatten();
        let allowed = account.is_some_and(|account| account.role == "admin" || self.gateway().standard_account_can_access(&account.game_token));
        // A closed socket has dropped its receiver; nothing is left to send to.
        let _closed = out.send(if allowed { Outgoing::Text(text) } else { Outgoing::Close(1008, "Account access changed.") });
    }
}

/// Serve one upgraded socket until it closes.
pub async fn serve(shared: Arc<Shared>, mut socket: WebSocket, cookie: String) {
    let (out, mut outgoing) = mpsc::unbounded_channel::<Outgoing>();
    let (inbox, received) = mpsc::unbounded_channel::<String>();
    let id = shared.hub.next.fetch_add(1, Ordering::Relaxed);
    let bound: Arc<Mutex<String>> = Arc::default();
    let handler = tokio::spawn(handle_messages(shared.clone(), received, out.clone(), cookie.clone(), id, bound.clone()));
    loop {
        tokio::select! {
            sent = outgoing.recv() => match sent {
                Some(Outgoing::Text(text)) => if socket.send(Message::Text(text.into())).await.is_err() { break },
                Some(Outgoing::Close(code, reason)) => {
                    let _ignored = socket.send(Message::Close(Some(CloseFrame { code, reason: reason.into() }))).await;
                    break;
                }
                None => break,
            },
            received = socket.recv() => match received {
                Some(Ok(Message::Text(text))) => { let _queued = inbox.send(text.to_string()); }
                Some(Ok(Message::Binary(bytes))) => { let _queued = inbox.send(String::from_utf8_lossy(&bytes).into_owned()); }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Ok(Message::Close(_))) => {
                    // The close reply is queued on receipt; one more read writes it (the client sees 1005, not 1006).
                    while let Some(Ok(_)) = socket.recv().await {}
                    break;
                }
                Some(Err(_)) | None => break,
            },
        }
    }
    handler.abort();
    // `onClosed`: leave the token's sockets; the last one out ends its calls.
    let token = lock(&bound).clone();
    if token.is_empty() {
        return;
    }
    let emptied = {
        let mut sockets = lock(&shared.hub.sockets);
        let emptied = sockets.get_mut(&token).is_some_and(|clients| {
            clients.retain(|client| client.id != id);
            clients.is_empty()
        });
        if emptied {
            sockets.remove(&token);
        }
        emptied
    };
    if emptied {
        let notices = shared.gateway().disconnect_social(&token);
        shared.publish(&notices);
    }
}

async fn handle_messages(
    shared: Arc<Shared>,
    mut received: mpsc::UnboundedReceiver<String>,
    out: mpsc::UnboundedSender<Outgoing>,
    cookie: String,
    id: u64,
    bound: Arc<Mutex<String>>,
) {
    while let Some(raw) = received.recv().await {
        if out.is_closed() {
            return;
        }
        match handle_message(&shared, &raw, &out, &cookie, id, &bound).await {
            Ok(true) => {}
            Ok(false) => return,
            Err(Thrown::Player(message)) => {
                let _sent = out.send(Outgoing::Text(error("server", &message).to_string()));
            }
            Err(Thrown::Internal(message)) => {
                eprintln!("Table request failed: {message}");
                let _sent = out.send(Outgoing::Text(error("server", "Server error.").to_string()));
            }
        }
    }
}

/// One message; `Ok(false)` when the socket was closed.
async fn handle_message(shared: &Arc<Shared>, raw: &str, out: &mpsc::UnboundedSender<Outgoing>, cookie: &str, id: u64, bound: &Mutex<String>) -> Result<bool, Thrown> {
    let close = |reason: &'static str| {
        let _sent = out.send(Outgoing::Close(1008, reason));
        Ok(false)
    };
    let send = |message: Value| {
        let _sent = out.send(Outgoing::Text(message.to_string()));
    };
    let Some(account) = shared.hub.accounts.authenticate(cookie).map_err(|failure| Thrown::Internal(format!("{failure:?}")))? else {
        return close("Please log in.");
    };
    let message: Value = serde_json::from_str(raw).map_err(|failure| Thrown::Internal(failure.to_string()))?;
    if !valid_client_message(&message) {
        send(error("protocol", "Invalid table request."));
        return Ok(true);
    }
    let kind = message.get("type").and_then(Value::as_str).unwrap_or_default();
    let admin = account.role == "admin";
    if !admin && !shared.hub.allow(&account.id, kind) {
        send(error("rate", "Too many requests. Wait a moment and try again."));
        return Ok(true);
    }
    let restricted = !admin
        && !shared.gateway().standard_account_can_access(&account.game_token)
        && !["createTutorial", "createPractice", "createLobby", "joinLobby"].contains(&kind);
    if (restricted && kind != "authenticate") || !can_send(&account, &message) {
        send(error("forbidden", "Admin access required."));
        return Ok(true);
    }
    if kind == "authenticate" {
        if message.get("token").and_then(Value::as_str) != Some(account.game_token.as_str()) {
            return close("Invalid session.");
        }
        shared.gateway().ensure_session(&account.game_token, &account.username);
        *lock(bound) = account.game_token.clone();
        if restricted {
            send(json!({"type": "session", "token": account.game_token, "seatId": account.game_token}));
            return Ok(true);
        }
    }
    let token = lock(bound).clone();
    if !token.is_empty() && token != account.game_token {
        return close("Invalid session.");
    }
    if token.is_empty() {
        send(error("auth", "Send authenticate first."));
        return Ok(true);
    }
    let answer = gateway::handle(shared, &token, &message, admin).await?;
    if !out.is_closed() {
        let mut sockets = lock(&shared.hub.sockets);
        let clients = sockets.entry(token.clone()).or_default();
        if !clients.iter().any(|client| client.id == id) {
            clients.push(Client { id, cookie: cookie.to_owned(), out: out.clone() });
        }
    }
    for message in answer.direct {
        shared.send_authorized(cookie, out, message.to_string());
    }
    shared.publish(&answer.projections);
    Ok(true)
}

const CLIENT_MESSAGE_TYPES: [&str; 24] = [
    "configureLobby", "authenticate", "createTutorial", "advanceTutorial", "createPractice", "createLobby", "createLab", "setLabSeat", "joinLobby",
    "submitDeck", "acknowledge", "selectOpening", "startMatch", "submitCommand", "requestSnapshot", "spectate", "setPreference",
    "sendChat", "voiceReady", "voiceLeave", "voiceSignal", "voiceSpeaking", "voiceMute", "voiceCall",
];

/// `canSend`.
fn can_send(account: &Account, message: &Value) -> bool {
    if account.role == "admin" {
        return true;
    }
    let truthy = |key: &str| message.get(key).is_some_and(|value| !matches!(value, Value::Null | Value::Bool(false)) && value != &json!("") && value != &json!(0));
    match message.get("type").and_then(Value::as_str).unwrap_or_default() {
        "createLab" | "setLabSeat" | "spectate" => false,
        "createLobby" => message.get("privateRoom") == Some(&Value::Bool(true)) && !truthy("practice"),
        "joinLobby" => truthy("privateCode") && !truthy("lobbyId"),
        _ => true,
    }
}

/// `string`: a non-empty string of at most 4,096 UTF-16 units.
fn string(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|text| !text.is_empty() && text.encode_utf16().count() <= 4096)
}

fn strings(value: Option<&Value>) -> bool {
    value.and_then(Value::as_array).is_some_and(|items| items.iter().all(|item| string(Some(item))))
}

fn record(value: Option<&Value>) -> bool {
    value.is_some_and(Value::is_object)
}

/// `Number.isSafeInteger(value) && value >= 0`.
fn natural(value: Option<&Value>) -> bool {
    value.and_then(Value::as_f64).is_some_and(|number| number.fract() == 0.0 && (0.0..=9_007_199_254_740_991.0).contains(&number))
}

fn capacity_ok(message: &Value) -> bool {
    message.get("capacity").is_none_or(|capacity| capacity.as_f64().is_some_and(|number| number.fract() == 0.0 && (2.0..=MAX_PLAYERS).contains(&number)))
}

/// `validClientMessage` (access-control.ts).
fn valid_client_message(message: &Value) -> bool {
    let Some(kind) = message.as_object().and_then(|_| message.get("type")).and_then(Value::as_str) else { return false };
    if !CLIENT_MESSAGE_TYPES.contains(&kind) {
        return false;
    }
    let required: &[&str] = match kind {
        "configureLobby" | "submitDeck" | "acknowledge" | "startMatch" => &["lobbyId"],
        "authenticate" => &["token"],
        "advanceTutorial" | "requestSnapshot" | "spectate" | "setPreference" | "voiceReady" | "voiceSpeaking" | "voiceMute" | "voiceCall" | "voiceLeave" => &["matchId"],
        "createPractice" => &["playerDeckId", "computerDeckId"],
        "createLobby" => &["race"],
        "setLabSeat" => &["seatId"],
        "selectOpening" => &["lobbyId", "ambassadorId"],
        "sendChat" => &["matchId", "text", "clientMsgId"],
        "voiceSignal" => &["matchId", "toSeatId"],
        _ => &[],
    };
    let get = |key: &str| message.get(key);
    if required.iter().any(|key| !string(get(key))) {
        return false;
    }
    if get("displayName").is_some_and(|name| name.as_str().is_none_or(|name| name.encode_utf16().count() > 100)) {
        return false;
    }
    if get("humanDeckId").is_some() && !string(get("humanDeckId")) {
        return false;
    }
    if get("designations").is_some() && !strings(get("designations")) {
        return false;
    }
    if get("callId").is_some() && !string(get("callId")) {
        return false;
    }
    let optional_strings = |keys: &[&str]| keys.iter().all(|key| get(key).is_none() || string(get(key)));
    let optional_bools = |keys: &[&str]| keys.iter().all(|key| get(key).is_none_or(Value::is_boolean));
    match kind {
        "authenticate" => get("restoreMatch").is_none_or(Value::is_boolean),
        "configureLobby" => {
            capacity_ok(message)
                && get("raceTeams").is_none_or(|settings| settings.is_null() || settings.is_object())
                && optional_bools(&["fillComputers"])
                && optional_strings(&["addComputerRace", "addComputerDeckId", "removeComputerSeat", "updateComputerSeat", "humanDeckId", "computerDeckId", "computerPlayerId"])
        }
        "createLobby" => capacity_ok(message) && optional_bools(&["practice", "privateRoom"]),
        "joinLobby" => (string(get("privateCode")) || string(get("lobbyId"))) && optional_strings(&["privateCode", "lobbyId", "race"]),
        "advanceTutorial" => natural(get("revision")),
        "selectOpening" => strings(get("otherIds")),
        "submitDeck" => get("deck").is_none_or(|deck| deck.is_object()),
        "createLab" => {
            get("races").and_then(Value::as_array).is_some_and(|races| races.len() == 2)
                && strings(get("races"))
                && get("placements").is_some_and(Value::is_array)
                && get("extraInfluence").and_then(Value::as_f64).is_some_and(f64::is_finite)
        }
        "submitCommand" => {
            let command = get("command");
            record(command)
                && ["matchId", "commandId", "kind"].iter().all(|key| string(command.and_then(|command| command.get(*key))))
                && natural(command.and_then(|command| command.get("expectedVersion")))
                && record(command.and_then(|command| command.get("args")))
        }
        "setPreference" => get("autoDeclineOptional").is_some_and(Value::is_boolean),
        "sendChat" => get("channel") == Some(&json!("all")) || (record(get("channel")) && string(get("channel").and_then(|channel| channel.get("dm")))),
        "voiceCall" => {
            let op = get("op").and_then(Value::as_str).unwrap_or_default();
            ["invite", "accept", "decline", "leave"].contains(&op)
                && if op == "invite" {
                    string(get("toSeatId")) && get("callId").is_none()
                } else {
                    string(get("callId")) && get("toSeatId").is_none()
                }
        }
        "voiceSpeaking" => get("speaking").is_some_and(Value::is_boolean),
        "voiceMute" => get("muted").is_some_and(Value::is_boolean),
        "voiceSignal" => record(get("signal")),
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_messages_are_checked_like_node() {
        assert!(valid_client_message(&json!({"type": "authenticate", "token": "t"})));
        assert!(!valid_client_message(&json!({"type": "authenticate", "token": ""})));
        assert!(!valid_client_message(&json!({"type": "nope"})));
        assert!(valid_client_message(&json!({"type": "createLobby", "race": "Narn", "capacity": 4, "privateRoom": true})));
        assert!(!valid_client_message(&json!({"type": "createLobby", "race": "Narn", "capacity": 11})));
        assert!(!valid_client_message(&json!({"type": "joinLobby", "race": "Narn"})));
        assert!(valid_client_message(&json!({"type": "joinLobby", "privateCode": "ABC123"})));
        assert!(valid_client_message(&json!({"type": "configureLobby", "lobbyId": "l", "raceTeams": null})));
        assert!(!valid_client_message(&json!({"type": "configureLobby", "lobbyId": "l", "raceTeams": 40})));
        assert!(valid_client_message(&json!({"type": "joinLobby", "race": "Narn", "privateCode": "ABC123"})));
        let command = json!({"matchId": "m", "commandId": "c-1", "kind": "pass", "expectedVersion": 3, "args": {}});
        assert!(valid_client_message(&json!({"type": "submitCommand", "command": command})));
        assert!(!valid_client_message(&json!({"type": "submitCommand", "command": {"matchId": "m", "commandId": "c-1", "kind": "pass", "expectedVersion": -1, "args": {}}})));
        assert!(valid_client_message(&json!({"type": "voiceCall", "matchId": "m", "op": "invite", "toSeatId": "seat-2"})));
        assert!(!valid_client_message(&json!({"type": "voiceCall", "matchId": "m", "op": "accept", "toSeatId": "seat-2"})));
        assert!(!valid_client_message(&json!({"type": "sendChat", "matchId": "m", "text": "x", "clientMsgId": "c", "channel": "team"})));
        assert!(!valid_client_message(&json!({"type": "createLobby", "race": "Narn", "displayName": "x".repeat(101)})));
    }
}
