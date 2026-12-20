//! Who else is signed in, what each is doing, and invitations to a private table.
//! Ephemeral, like chat: never saved.

use b5_kernel::model::Status;
use serde_json::{Value, json};
use std::collections::HashMap;

/// A menu counts as active this long after its last poll (the client polls every 10 s).
pub const SEEN_MS: u64 = 30_000;
/// An unanswered invitation lapses after two minutes.
pub const INVITE_MS: u64 = 120_000;
const MAX_INVITES: usize = 10;

struct Invite {
    from: String,
    code: String,
    at: u64,
}

#[derive(Default)]
pub struct Presence {
    /// Game token to its last poll.
    seen: HashMap<String, u64>,
    /// Invitee's game token to the invitations waiting for it, oldest first.
    invites: HashMap<String, Vec<Invite>>,
}

impl Presence {
    pub fn seen(&mut self, token: &str, now: u64) {
        self.seen.insert(token.to_owned(), now);
    }

    pub fn active(&self, token: &str, connected: bool, now: u64) -> bool {
        connected || self.seen.get(token).is_some_and(|last| now.saturating_sub(*last) < SEEN_MS)
    }

    /// A newer invitation to the same table replaces the older one.
    pub fn invite(&mut self, to: &str, from: &str, code: &str, now: u64) {
        let waiting = self.invites.entry(to.to_owned()).or_default();
        waiting.retain(|invite| invite.code != code && now.saturating_sub(invite.at) < INVITE_MS);
        waiting.push(Invite { from: from.to_owned(), code: code.to_owned(), at: now });
        let excess = waiting.len().saturating_sub(MAX_INVITES);
        waiting.drain(..excess);
    }

    /// The fresh invitations to tables `open` still accepts the invitee at, as `[{from, code}]`.
    pub fn invites_for(&mut self, token: &str, now: u64, open: &dyn Fn(&str) -> bool) -> Value {
        let Some(waiting) = self.invites.get_mut(token) else { return json!([]) };
        waiting.retain(|invite| now.saturating_sub(invite.at) < INVITE_MS && open(&invite.code));
        let list = waiting.iter().map(|invite| json!({"from": invite.from, "code": invite.code})).collect();
        if waiting.is_empty() {
            self.invites.remove(token);
        }
        Value::Array(list)
    }
}

/// What a signed-in player is doing: `menu`, `setup` (at a private table not yet started),
/// `computer` (playing only computers: practice, tutorial, lab) or `human` (playing another person).
pub fn activity(table: Option<(Option<Status>, usize, bool)>) -> &'static str {
    match table {
        None => "menu",
        Some((Some(Status::Playing | Status::Finished), humans, _)) => if humans >= 2 { "human" } else { "computer" },
        Some((_, _, true)) => "setup",
        Some(_) => "computer",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn polls_and_sockets_keep_a_player_active() {
        let mut presence = Presence::default();
        assert!(!presence.active("a", false, 1_000));
        assert!(presence.active("a", true, 1_000));
        presence.seen("a", 1_000);
        assert!(presence.active("a", false, 1_000 + SEEN_MS - 1));
        assert!(!presence.active("a", false, 1_000 + SEEN_MS));
    }

    #[test]
    fn invitations_replace_lapse_and_close() {
        let mut presence = Presence::default();
        presence.invite("b", "Alice", "ABC123", 0);
        presence.invite("b", "Alice", "ABC123", 10);
        presence.invite("b", "Carol", "XYZ789", 20);
        let all = |_: &str| true;
        assert_eq!(presence.invites_for("b", 30, &all), json!([{"from": "Alice", "code": "ABC123"}, {"from": "Carol", "code": "XYZ789"}]));
        assert_eq!(presence.invites_for("b", 30, &|code| code != "ABC123"), json!([{"from": "Carol", "code": "XYZ789"}]));
        assert_eq!(presence.invites_for("b", 20 + INVITE_MS, &all), json!([]));
        assert_eq!(presence.invites_for("nobody", 0, &all), json!([]));
        for index in 0..15 {
            presence.invite("c", "Dan", &format!("CODE{index}"), 0);
        }
        assert_eq!(presence.invites_for("c", 0, &all).as_array().map(Vec::len), Some(MAX_INVITES));
    }

    #[test]
    fn activity_names_menu_setup_computer_and_human_games() {
        assert_eq!(activity(None), "menu");
        assert_eq!(activity(Some((None, 1, true))), "setup");
        assert_eq!(activity(Some((Some(Status::Setup), 2, true))), "setup");
        assert_eq!(activity(Some((Some(Status::Playing), 2, true))), "human");
        assert_eq!(activity(Some((Some(Status::Playing), 1, true))), "computer");
        assert_eq!(activity(Some((Some(Status::Setup), 1, false))), "computer");
        assert_eq!(activity(Some((Some(Status::Finished), 3, true))), "human");
    }
}
