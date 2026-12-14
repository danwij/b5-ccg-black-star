//! Table chat and voice signalling (`chat-room.ts`, `private-voice.ts`, `GameGateway.handleSocial`).
//! Ephemeral: never part of the match state, saves or replays.

use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap};

const MAX_HISTORY: usize = 100;
const MAX_TEXT_LENGTH: usize = 280;
const RATE_WINDOW_MS: u64 = 5_000;
const RATE_MAX: usize = 8;

#[derive(Default)]
pub struct ChatRoom {
    messages: Vec<Value>,
    recent_by_seat: HashMap<String, Vec<u64>>,
}

/// `String.prototype.trim`: JavaScript white space and line terminators.
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

impl ChatRoom {
    pub fn push(&mut self, match_id: &str, from: &str, channel: &Value, text: &str, client_msg_id: &str, now: u64) -> Result<Value, String> {
        let trimmed = js_trim(text);
        if trimmed.is_empty() {
            return Err("Message is empty.".to_owned());
        }
        if trimmed.encode_utf16().count() > MAX_TEXT_LENGTH {
            return Err(format!("Message exceeds {MAX_TEXT_LENGTH} characters."));
        }
        let mut recent: Vec<u64> = self.recent_by_seat.get(from).into_iter().flatten().copied().filter(|sent| now.saturating_sub(*sent) < RATE_WINDOW_MS).collect();
        if recent.len() >= RATE_MAX {
            return Err("Sending too quickly. Wait a moment.".to_owned());
        }
        recent.push(now);
        self.recent_by_seat.insert(from.to_owned(), recent);
        let message = json!({
            "messageId": uuid::Uuid::new_v4().to_string(), "matchId": match_id, "fromSeatId": from,
            "channel": channel, "text": trimmed, "sentAt": now, "clientMsgId": client_msg_id,
        });
        self.messages.push(message.clone());
        if self.messages.len() > MAX_HISTORY {
            let excess = self.messages.len() - MAX_HISTORY;
            self.messages.drain(..excess);
        }
        Ok(message)
    }

    /// Messages the seat may see: everything to all, and direct messages it sent or received.
    pub fn history_for(&self, seat: &str) -> Value {
        let visible = |message: &&Value| match message.get("channel") {
            Some(Value::String(channel)) => channel == "all",
            Some(channel @ Value::Object(_)) => {
                message.get("fromSeatId").and_then(Value::as_str) == Some(seat) || channel.get("dm").and_then(Value::as_str) == Some(seat)
            }
            _ => false,
        };
        Value::Array(self.messages.iter().filter(visible).cloned().collect())
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct Call {
    pub call_id: String,
    pub from: String,
    pub to: String,
    pub status: &'static str,
}

impl Call {
    /// `{type:"voiceCall", matchId, ...call}`.
    pub fn notice(&self, match_id: &str) -> Value {
        json!({"type": "voiceCall", "matchId": match_id, "callId": self.call_id, "fromSeatId": self.from, "toSeatId": self.to, "status": self.status})
    }
    fn involves(&self, seat: &str) -> bool {
        self.from == seat || self.to == seat
    }
}

const UNAVAILABLE: &str = "That private voice call is not available.";
const PEER_UNAVAILABLE: &str = "That private voice peer is not available.";

/// `PrivateVoiceCalls`, in insertion order.
#[derive(Default)]
pub struct VoiceCalls {
    calls: Vec<Call>,
}

impl VoiceCalls {
    fn current(&self, seat: &str) -> Option<&Call> {
        self.calls.iter().find(|call| call.status != "ended" && call.involves(seat))
    }
    pub fn for_seat(&self, seat: &str) -> Option<Call> {
        self.current(seat).cloned()
    }
    pub fn in_table(&self, seat: &str) -> bool {
        self.current(seat).is_none_or(|call| call.status == "invited" && call.to == seat)
    }
    pub fn peers(&self, seat: &str, call_id: &str) -> Result<Vec<String>, String> {
        match self.calls.iter().find(|call| call.call_id == call_id) {
            Some(call) if call.status == "active" && call.involves(seat) => Ok(vec![call.from.clone(), call.to.clone()]),
            _ => Err(UNAVAILABLE.to_owned()),
        }
    }
    pub fn update(&mut self, actor: &str, op: &str, humans: &[String], to: Option<&str>, call_id: Option<&str>) -> Result<Call, String> {
        if !humans.iter().any(|human| human == actor) {
            return Err(UNAVAILABLE.to_owned());
        }
        if op == "invite" {
            let to = to.filter(|to| *to != actor && humans.iter().any(|human| human == to)).ok_or_else(|| PEER_UNAVAILABLE.to_owned())?;
            let existing = self.current(actor);
            if let Some(existing) = existing.filter(|call| call.status == "invited" && call.from == actor && call.to == to) {
                return Ok(existing.clone());
            }
            if existing.is_some() || self.current(to).is_some() {
                return Err(PEER_UNAVAILABLE.to_owned());
            }
            while self.calls.len() >= 200 {
                let Some(position) = self.calls.iter().position(|call| call.status == "ended") else { break };
                self.calls.remove(position);
            }
            let call = Call { call_id: uuid::Uuid::new_v4().to_string(), from: actor.to_owned(), to: to.to_owned(), status: "invited" };
            self.calls.push(call.clone());
            return Ok(call);
        }
        let call = call_id
            .and_then(|id| self.calls.iter_mut().find(|call| call.call_id == id))
            .filter(|call| call.involves(actor))
            .ok_or_else(|| UNAVAILABLE.to_owned())?;
        match op {
            "accept" => {
                if actor != call.to || call.status == "ended" {
                    return Err(UNAVAILABLE.to_owned());
                }
                call.status = "active";
            }
            "decline" => {
                if actor != call.to || call.status == "active" {
                    return Err(UNAVAILABLE.to_owned());
                }
                call.status = "ended";
            }
            _ => call.status = "ended",
        }
        Ok(call.clone())
    }
    pub fn disconnect(&mut self, seat: &str) -> Vec<Call> {
        let mut changed = Vec::new();
        for call in &mut self.calls {
            if call.status != "ended" && call.involves(seat) {
                call.status = "ended";
                changed.push(call.clone());
            }
        }
        changed
    }
}

/// Per-table social state.
#[derive(Default)]
pub struct Social {
    pub chat: ChatRoom,
    pub voice_muted: HashMap<String, bool>,
    pub calls: VoiceCalls,
    pub table_call: BTreeSet<String>,
}

/// `parseIceServers`.
pub fn ice_servers(raw: Option<&str>) -> Value {
    let fallback = json!([{"urls": "stun:stun.l.google.com:19302"}]);
    match raw.filter(|raw| !js_trim(raw).is_empty()).map(serde_json::from_str::<Value>) {
        Some(Ok(Value::Array(list))) if !list.is_empty() => Value::Array(list),
        _ => fallback,
    }
}

/// A human seat as social code sees it: (seat id, token).
pub type Human<'a> = (&'a str, &'a str);

impl Social {
    /// `voicePeerProjections`: `(token, message)` for each recipient.
    pub fn voice_peers(&self, humans: &[Human<'_>], match_id: &str, ice: &Value, call: Option<(&str, &str)>) -> Result<Vec<(String, Value)>, String> {
        let ids: Vec<String> = match call {
            Some((call_id, scope_seat)) => self.calls.peers(scope_seat, call_id)?,
            None => humans.iter().filter(|(seat, _)| self.calls.in_table(seat)).map(|(seat, _)| (*seat).to_owned()).collect(),
        };
        let recipients: Vec<&Human<'_>> = humans.iter().filter(|(seat, _)| ids.iter().any(|id| id == seat)).collect();
        let peers: Vec<Value> = recipients
            .iter()
            .filter(|(seat, _)| call.is_some() || self.table_call.contains(*seat))
            .map(|(seat, _)| json!({"seatId": seat, "muted": self.voice_muted.get(*seat).copied().unwrap_or(false)}))
            .collect();
        Ok(recipients
            .iter()
            .map(|(seat, token)| {
                let mut message = Map::new();
                message.insert("type".to_owned(), json!("voicePeer"));
                message.insert("matchId".to_owned(), json!(match_id));
                message.insert("peers".to_owned(), Value::Array(peers.clone()));
                message.insert("iceServers".to_owned(), ice.clone());
                message.insert("you".to_owned(), json!(seat));
                if let Some((call_id, _)) = call {
                    message.insert("callId".to_owned(), json!(call_id));
                }
                ((*token).to_owned(), Value::Object(message))
            })
            .collect())
    }

    /// `privateCallNotices`.
    pub fn call_notices(humans: &[Human<'_>], match_id: &str, call: &Call) -> Vec<(String, Value)> {
        humans
            .iter()
            .filter(|(seat, _)| call.involves(seat))
            .map(|(_, token)| ((*token).to_owned(), call.notice(match_id)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_limits_and_history() {
        let mut room = ChatRoom::default();
        let all = json!("all");
        assert_eq!(room.push("m", "seat-1", &all, "  \n ", "c", 0), Err("Message is empty.".to_owned()));
        assert!(room.push("m", "seat-1", &all, &"é".repeat(281), "c", 0).is_err());
        for index in 0..8 {
            assert!(room.push("m", "seat-1", &all, "hi", "c", index).is_ok());
        }
        assert_eq!(room.push("m", "seat-1", &all, "hi", "c", 4_999), Err("Sending too quickly. Wait a moment.".to_owned()));
        assert!(room.push("m", "seat-1", &all, "hi", "c", 5_000).is_ok());
        assert!(room.push("m", "seat-2", &json!({"dm": "seat-3"}), "psst", "c", 0).is_ok());
        assert_eq!(room.history_for("seat-1").as_array().map(Vec::len), Some(9));
        assert_eq!(room.history_for("seat-3").as_array().map(Vec::len), Some(10));
    }

    #[test]
    fn private_calls() {
        let humans = ["a".to_owned(), "b".to_owned(), "c".to_owned()];
        let mut calls = VoiceCalls::default();
        let call = calls.update("a", "invite", &humans, Some("b"), None).map_err(|error| error.to_string());
        let Ok(call) = call else { return assert!(call.is_ok()) };
        assert!(calls.update("c", "invite", &humans, Some("b"), None).is_err());
        assert!(calls.in_table("b") && !calls.in_table("a"));
        assert!(calls.update("a", "accept", &humans, None, Some(&call.call_id)).is_err());
        assert_eq!(calls.update("b", "accept", &humans, None, Some(&call.call_id)).map(|call| call.status), Ok("active"));
        assert_eq!(calls.peers("a", &call.call_id), Ok(vec!["a".to_owned(), "b".to_owned()]));
        assert_eq!(calls.disconnect("b").len(), 1);
        assert!(calls.in_table("a"));
    }
}
