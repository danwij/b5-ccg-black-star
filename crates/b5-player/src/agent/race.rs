//! Race against race (docs/same-race-team-play-plan.md, step 4): the heuristic player plays for
//! its race. Everything here comes from the seat's own observation: the engine's public
//! `raceTeams` totals, never the partner's hand.

use serde_json::Value;

use super::AgentInput;

fn seats(race: &Value) -> impl Iterator<Item = &str> {
    race.get("seatIds").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
}

fn race_of<'a>(view: &'a Value, seat: &str) -> Option<&'a Value> {
    view.get("raceTeams")?.as_array()?.iter().find(|race| seats(race).any(|id| id == seat))
}

/// The recipient's partner, or `None` outside race against race.
pub fn partner(view: &Value) -> Option<&str> {
    partner_of(view, view.get("recipient")?.as_str()?)
}

/// Any seat's partner, or `None` outside race against race.
pub fn partner_of<'a>(view: &'a Value, seat: &str) -> Option<&'a str> {
    seats(race_of(view, seat)?).find(|id| *id != seat)
}

/// A seat's race total, or `None` outside race against race.
pub fn power(view: &Value, seat: &str) -> Option<f64> {
    race_of(view, seat)?.get("power")?.as_f64()
}

/// The observation as one side of a race sees it, for option ranking:
/// - the target and Major Victory lead are the race's;
/// - every faction's power is its race's total, so "close to winning" and "the leader" compare races;
/// - the partner is marked `partner` and left out of the rivals;
/// - the partner's conflicts count as the recipient's own, so it supports them and values their rewards.
///
/// `None` outside race against race. Applying it twice changes nothing.
pub(crate) fn race_input(input: &AgentInput) -> Option<AgentInput> {
    let view = &input.observation;
    let me = view.get("recipient")?.as_str()?;
    let own = race_of(view, me)?;
    let partner = partner(view);
    let mut out = view.clone();
    if let Some(manifest) = out.get_mut("manifest").and_then(Value::as_object_mut) {
        for (key, from) in [("victoryPower", "target"), ("majorMargin", "lead")] {
            if let Some(value) = own.get(from) {
                manifest.insert(key.to_owned(), value.clone());
            }
        }
    }
    for faction in out.get_mut("factions").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(seat) = faction.get("seatId").and_then(Value::as_str).map(str::to_owned) else { continue };
        let Some(entry) = faction.as_object_mut() else { continue };
        if let Some(power) = race_of(view, &seat).and_then(|race| race.get("power")) {
            entry.insert("power".to_owned(), power.clone());
        }
        if partner == Some(seat.as_str()) {
            entry.insert("partner".to_owned(), Value::Bool(true));
        }
    }
    // shortcut: previews still list the partner's committed support under the partner's seat, so
    // the player counts its partner's conflict a little weaker than it is and may over-support it.
    // shortcut: a partner's conflict with several sides gets no `currentStrength` (read_own_sides
    // reads the recipient's side), so the player sees it as it saw it before; add it if they matter.
    for conflict in out.get_mut("conflicts").and_then(Value::as_array_mut).into_iter().flatten() {
        if partner.is_some()
            && conflict.get("initiatorSeat").and_then(Value::as_str) == partner
            && let Some(entry) = conflict.as_object_mut()
        {
            entry.insert("initiatorSeat".to_owned(), Value::String(me.to_owned()));
        }
    }
    Some(AgentInput { observation: out, decision: input.decision.clone(), remembered_events: input.remembered_events.clone() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn view() -> Value {
        json!({
            "recipient": "a",
            "manifest": {"victoryPower": 40, "majorMargin": 20},
            "factions": [{"seatId": "a", "power": 9}, {"seatId": "b", "power": 12}, {"seatId": "m", "power": 7}, {"seatId": "n", "power": 6}],
            "conflicts": [{"id": "c1", "initiatorSeat": "b"}, {"id": "c2", "initiatorSeat": "m"}, {"id": "c3", "initiatorSeat": "a"}],
            "raceTeams": [
                {"race": "Human", "seatIds": ["a", "b"], "power": 21, "target": 36, "lead": 15},
                {"race": "Minbari", "seatIds": ["m", "n"], "power": 13, "target": 36, "lead": 15},
            ],
        })
    }

    #[test]
    fn the_race_is_one_side() -> Result<(), String> {
        let input = AgentInput::new(view());
        let raced = race_input(&input).ok_or("race view")?;
        let out = &raced.observation;
        assert_eq!(partner(out), Some("b"));
        assert_eq!(partner_of(out, "m"), Some("n"));
        assert_eq!(out.pointer("/manifest/victoryPower"), Some(&json!(36)));
        assert_eq!(out.pointer("/manifest/majorMargin"), Some(&json!(15)));
        let powers: Vec<_> = out.get("factions").and_then(Value::as_array).ok_or("factions")?.iter().map(|f| f.get("power").cloned()).collect();
        assert_eq!(powers, [21, 21, 13, 13].map(|p| Some(json!(p))));
        assert_eq!(out.pointer("/factions/1/partner"), Some(&json!(true)));
        assert_eq!(out.pointer("/factions/2/partner"), None);
        let initiators: Vec<_> = out.get("conflicts").and_then(Value::as_array).ok_or("conflicts")?.iter().map(|c| c.get("initiatorSeat").cloned()).collect();
        assert_eq!(initiators, ["a", "m", "a"].map(|s| Some(json!(s))));
        let again = race_input(&raced).ok_or("race view again")?;
        assert_eq!(&again.observation, out);
        Ok(())
    }

    #[test]
    fn a_normal_game_is_unchanged() {
        let mut plain = view();
        if let Some(entry) = plain.as_object_mut() {
            entry.remove("raceTeams");
        }
        assert!(race_input(&AgentInput::new(plain.clone())).is_none());
        assert_eq!(partner(&plain), None);
    }
}
