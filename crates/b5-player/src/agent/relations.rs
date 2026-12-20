//! How a computer seat feels about each rival, from what it has publicly seen them do to it.
//!
//! Kept by the seat's own agent between decisions. Zero is neutral; below zero is a grudge.
//! The server saves it with the match and writes the standings into each replay frame.

use super::settings::RelationValues;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Relations {
    turn: f64,
    standing: BTreeMap<String, f64>,
    /// What has been counted this turn, so one act moves a relation once.
    counted: BTreeSet<String>,
}

impl Relations {
    /// Nothing seen yet, so nothing worth saving.
    pub fn is_empty(&self) -> bool {
        self.standing.is_empty() && self.counted.is_empty()
    }

    /// Our standing with a rival seat.
    pub fn with(&self, seat: &str) -> f64 {
        self.standing.get(seat).copied().unwrap_or(0.0)
    }

    /// Reads one view the seat was shown. `treaty` tells whether the conflict behind a card reference pays its target.
    pub fn observe(&mut self, view: &Value, values: &RelationValues, treaty: impl Fn(&str) -> bool) {
        let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let me = text(view, "recipient");
        let turn = view.get("turn").and_then(Value::as_f64).unwrap_or(0.0);
        if turn > self.turn {
            // Old acts fade: every turn each relation moves a little back toward neutral.
            let fade = values.recovery * (turn - self.turn);
            for standing in self.standing.values_mut() {
                *standing -= standing.signum() * fade.min(standing.abs());
            }
            self.turn = turn;
            // An attack stays in the view's history, so its key is kept for good.
            self.counted.retain(|key| key.starts_with("attack:"));
        }
        let factions = view.get("factions").and_then(Value::as_array);
        let my_name = factions
            .and_then(|all| all.iter().find(|faction| text(faction, "seatId") == me))
            .map(|faction| text(faction, "displayName"))
            .unwrap_or_default();
        let mut acts: Vec<(String, String, f64)> = Vec::new();
        for conflict in view.get("conflicts").and_then(Value::as_array).into_iter().flatten() {
            let (id, initiator) = (text(conflict, "id"), text(conflict, "initiatorSeat"));
            if initiator == me {
                let by_seat = conflict.pointer("/currentStrength/oppositionBySeat").and_then(Value::as_object);
                for (seat, amount) in by_seat.into_iter().flatten() {
                    if *seat != me && amount.as_f64().unwrap_or(0.0) > 0.0 {
                        acts.push((format!("{id}:opposed:{seat}"), seat.clone(), -values.opposed));
                    }
                }
            } else if !my_name.is_empty() && conflict.pointer("/briefing/targetLabel").and_then(Value::as_str) == Some(my_name.as_str()) {
                let change = if treaty(&text(conflict, "cardViewRef")) { values.treaty } else { -values.attacked };
                acts.push((format!("{id}:aimed"), initiator, change));
            }
        }
        for attack in view.get("attackHistory").and_then(Value::as_array).into_iter().flatten() {
            let attacker = text(attack, "attackerSeat");
            if text(attack, "targetSeat") == me && attacker != me {
                acts.push((format!("attack:{}", text(attack, "id")), attacker, -values.attacked));
            }
        }
        for (key, seat, change) in acts {
            if !seat.is_empty() && self.counted.insert(key) {
                let standing = self.standing.entry(seat).or_insert(0.0);
                *standing = (*standing + change).clamp(-values.limit, values.limit);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Relations;
    use crate::agent::settings::RelationValues;
    use serde_json::json;

    #[test]
    fn an_attack_costs_more_than_opposition_and_both_fade() {
        let values = RelationValues::default();
        let view = |turn: u32| {
            json!({"recipient": "a", "turn": turn, "factions": [{"seatId": "a", "displayName": "A"}],
                "attackHistory": [{"id": "k1", "turn": 1, "attackerSeat": "e", "targetSeat": "a"}, {"id": "k2", "turn": 1, "attackerSeat": "e", "targetSeat": "b"}],
                "conflicts": [
                {"id": "c1", "initiatorSeat": "a", "currentStrength": {"oppositionBySeat": {"b": 3, "c": 0}}},
                {"id": "c2", "initiatorSeat": "c", "cardViewRef": "hostile", "briefing": {"targetLabel": "A"}},
                {"id": "c3", "initiatorSeat": "d", "cardViewRef": "pact", "briefing": {"targetLabel": "A"}},
                {"id": "c4", "initiatorSeat": "c", "cardViewRef": "hostile", "briefing": {"targetLabel": "B"}},
            ]})
        };
        let mut relations = Relations::default();
        for _ in 0..3 {
            relations.observe(&view(1), &values, |card| card == "pact");
        }
        assert_eq!(relations.with("b"), -values.opposed, "seen three times, counted once");
        assert_eq!(relations.with("c"), -values.attacked);
        assert!(values.attacked >= 3.0 * values.opposed, "an attack is much worse than opposing");
        assert_eq!(relations.with("d"), values.treaty);
        assert_eq!(relations.with("e"), -values.attacked, "a military attack on us, not the one on b");
        relations.observe(&view(2), &values, |card| card == "pact");
        assert_eq!(relations.with("e"), -values.attacked + values.recovery, "the same attack is not counted again next turn");
        let saved = serde_json::to_value(&relations).and_then(serde_json::from_value::<Relations>);
        assert_eq!(saved.ok(), Some(relations), "a save gives the same standings back");
        let mut relations = { let mut fresh = Relations::default(); fresh.observe(&view(1), &values, |card| card == "pact"); fresh };
        relations.observe(&json!({"recipient": "a", "turn": 3, "factions": [], "conflicts": []}), &values, |_| false);
        assert_eq!(relations.with("c"), -values.attacked + 2.0 * values.recovery);
        relations.observe(&json!({"recipient": "a", "turn": 60, "factions": [], "conflicts": []}), &values, |_| false);
        assert_eq!((relations.with("b"), relations.with("c"), relations.with("d")), (0.0, 0.0, 0.0), "neutral again, never past it");
    }
}
