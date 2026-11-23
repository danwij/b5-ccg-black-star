use crate::{ResidentMatch, resident_event::basic_festival_rule};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

pub(crate) struct FestivalReveal<'a> {
    pub source: &'a str,
    pub definition: &'a str,
    pub race: String,
    pub amount: i64,
    pub turn: u64,
    pub sequence: u64,
    pub passed_sequence: u64,
}

pub(crate) struct TensionChange {
    key: String,
    before: i64,
    after: i64,
}

pub(crate) fn reverse_tension_change(
    tensions: &mut Map<String, Value>,
    record: &Value,
) -> Option<()> {
    let key = record["tensionKey"].as_str()?.to_owned();
    let change = TensionChange::directed(tensions, key, record["amount"].as_i64()?.checked_neg()?)?;
    change.apply(tensions);
    Some(())
}

pub(crate) fn tension_record_matches(record: &Value, mut expected: Value) -> bool {
    if !record["reversed"].is_boolean() {
        return false;
    }
    expected["reversed"] = record["reversed"].clone();
    *record == expected
}

impl TensionChange {
    pub(crate) fn directed(
        tensions: &Map<String, Value>,
        key: String,
        amount: i64,
    ) -> Option<Self> {
        let before = tensions.get(&key).map_or(Some(2), Value::as_i64)?;
        let after = before.checked_add(amount)?.clamp(1, 5);
        Some(Self { key, before, after })
    }

    pub fn record(&self, turn: u64, sequence: u64, serial: u64) -> Value {
        json!({"id":format!("chg-{serial}"),"kind":"tension","turn":turn,"before":self.before,
            "tensionKey":self.key,"amount":self.after-self.before,"sequence":sequence,"reversed":false})
    }

    pub fn amount(&self) -> i64 {
        self.after - self.before
    }

    pub fn apply(&self, tensions: &mut Map<String, Value>) {
        tensions.insert(self.key.clone(), self.after.into());
    }
}

pub(crate) fn tension_changes(
    tensions: &Map<String, Value>,
    seats: &[Value],
    toward_race: Option<&str>,
    amount: i64,
) -> Option<Vec<TensionChange>> {
    let mut changes = Vec::new();
    let race_of = |key| {
        seats
            .iter()
            .find(|seat| seat["factionId"] == key)
            .and_then(|seat| seat["race"].as_str())
            .unwrap_or(key)
    };
    for (key, value) in tensions {
        let (from, toward) = key.split_once("->")?;
        if toward_race.is_none_or(|race| race_of(from) != race && race_of(toward) == race) {
            let before = value.as_i64()?;
            let after = before.checked_add(amount)?.clamp(1, 5);
            if before != after {
                changes.push(TensionChange {
                    key: key.clone(),
                    before,
                    after,
                });
            }
        }
    }
    Some(changes)
}

impl ResidentMatch {
    pub(crate) fn basic_festival_reveals(&self) -> Option<Vec<FestivalReveal<'_>>> {
        let Some(plays) = self.snapshot.get("specialCardPlayHistory") else {
            return Some(Vec::new());
        };
        let instances = self.snapshot["instances"].as_object()?;
        let mut discards = Vec::new();
        for record in plays.as_array()? {
            let source = record["instanceId"].as_str()?;
            let card = instances.get(source)?;
            let Some(definition) = self.basic_vote_contingency_definition(card) else {
                continue;
            };
            let id = definition["id"].as_str()?;
            let behavior = self.basic_vote_contingency_behavior(id);
            let Some((race, amount)) = behavior.as_deref().and_then(basic_festival_rule) else {
                continue;
            };
            if card["zone"] != "discard" {
                continue;
            }
            let actor = card["ownerSeat"].as_str()?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            let name = seat["displayName"].as_str()?;
            let title = definition["name"].as_str()?;
            let placed_turn = record["turn"].as_u64()?;
            if !self.snapshot["events"].as_array()?.iter().any(|event| {
                event["type"] == "public"
                    && event["data"]["commandActorSeatId"] == actor
                    && event["summary"].as_str().is_some_and(|summary| {
                        summary.starts_with(&format!("{name} places a contingency under "))
                    })
            }) || *record
                != json!({"definitionId":id,"instanceId":source,"generation":1,"playerSeat":actor,"turn":placed_turn})
                || card["faceDown"] != false
                || !card["attachedTo"].is_null()
                || card["entryGeneration"] != 1
                || card["controllerSeat"] != actor
                || card["discardedFromPlay"] != true
                || card["contingencyHostGeneration"].as_u64().is_none()
            {
                return None;
            }
            let order = self.snapshot["discardOrder"][actor]
                .as_array()?
                .iter()
                .position(|entry| entry == source)?;
            discards.push((
                order,
                actor,
                format!("{name} reveals {title}."),
                source,
                id,
                race.to_owned(),
                amount,
                placed_turn,
            ));
        }
        if discards.is_empty() {
            return Some(Vec::new());
        }
        // Discard order stores newest entries first, while the event log is chronological.
        discards.sort_by_key(|(order, ..)| std::cmp::Reverse(*order));
        let mut turn = 0;
        let mut passed_sequence = None;
        let mut answered = HashSet::new();
        let mut reveals = Vec::new();
        for event in self.snapshot["events"].as_array()? {
            turn = event["data"]["initiative"]["turn"].as_u64().unwrap_or(turn);
            if event["type"] != "public" {
                continue;
            }
            let sequence = event["sequence"].as_u64()?;
            if event["summary"] == "The measure passes." {
                passed_sequence = Some(sequence);
                answered.clear();
            } else if let Some(index) = discards.iter().position(|entry| {
                event["data"]["commandActorSeatId"] == entry.1
                    && event["summary"] == entry.2.as_str()
            }) {
                let (_, _, _, source, definition, race, amount, placed_turn) =
                    discards.remove(index);
                if placed_turn == 0 || placed_turn > turn || !answered.insert(definition) {
                    return None;
                }
                reveals.push(FestivalReveal {
                    source,
                    definition,
                    race,
                    amount,
                    turn,
                    sequence,
                    passed_sequence: passed_sequence?,
                });
            } else {
                passed_sequence = None;
            }
        }
        discards.is_empty().then_some(reveals)
    }
}
