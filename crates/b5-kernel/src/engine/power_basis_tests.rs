//! Ports of `packages/rules-fixtures/src/phase4-power-basis-foundation.test.ts` ("power composition —
//! R1 Victory / C47 / R2:p137:e4"). Rust has no standalone `composePower`: each part is driven
//! through `Engine::power_of` on the action base. Influence rating is the faction's rating, banked
//! power its power bonus, agenda power Power Supreme's Power Tokens, the penalty Guerillas (unrest
//! minus 1), and the influence-only restriction an influence-only agenda binding on that agenda.
//! The base's own cards are removed, so nothing else contributes power.

use crate::engine::{Engine, content::Content};
use crate::model::MatchState;
use serde_json::{Map, Value, json};
use std::sync::Arc;

type Res<T = ()> = Result<T, Box<dyn std::error::Error>>;

const SEAT: &str = "seat-human";

struct Parts {
    influence_rating: i64,
    banked_power: i64,
    agenda_power: i64,
    power_penalty: i64,
}

fn definition(id: &str, name: &str, kind: &str, behavior: &str) -> Value {
    json!({"id": id, "printingIds": [id], "name": name, "primaryType": kind, "subtypes": [], "printedRace": null,
        "species": [], "personalityKey": null, "identityKey": id, "printedCost": null, "printedAbilities": {},
        "printedMarks": {}, "boldTraits": [], "identityClass": "multiple", "printedText": "",
        "effectiveTextByRuleset": {}, "behaviorRefsByRuleset": {"published-original-v1": behavior},
        "clarificationIds": [], "imageRefs": [], "provenance": [], "coverageByRuleset": {"published-original-v1": "enabled"}, "coverageNote": "",
        "startingAmbassador": false, "raceRestricted": false, "damageResistance": false, "marksGranted": {},
        "grantOngoing": false, "picturedMarksOnly": false})
}

fn content() -> Res<Arc<Content>> {
    let mut catalog = Map::new();
    catalog.insert("owner:1120".into(), definition("owner:1120", "Power Supreme", "agenda", "agenda.power-supreme"));
    catalog.insert("owner:610".into(), definition("owner:610", "Guerillas", "enhancement", "enhancement.guerillas"));
    Ok(Arc::new(Content::from_catalog(&catalog)?))
}

/// The action base with `parts` on the human seat and, when `influence_only`, the agenda bound to
/// influence-only power.
fn state(parts: &Parts, influence_only: bool) -> Res<MatchState> {
    let base: Value = serde_json::from_str(include_str!(
        "../../../../packages/rules-fixtures/cases/bases/action/human-narn.json"
    ))?;
    let mut state = base.get("state").cloned().ok_or("base has no state")?;
    let card = state.pointer("/instances/inst-1").cloned().ok_or("base has no ambassador")?;
    let instance = |id: &str, definition: &str, zone: &str, counters: Value| -> Value {
        let mut card = card.clone();
        if let Some(object) = card.as_object_mut() {
            object.extend([("id".into(), json!(id)), ("definitionId".into(), json!(definition)),
                ("zone".into(), json!(zone)), ("effectCounters".into(), counters)]);
        }
        card
    };
    let instances = state.get_mut("instances").and_then(Value::as_object_mut).ok_or("base has no instances")?;
    // Only the two catalogued cards stay: the base's fixture cards have no definition here.
    instances.clear();
    instances.insert("agenda".into(), instance("agenda", "owner:1120", "agenda", json!({"power": parts.agenda_power})));
    instances.insert("guerillas".into(), instance("guerillas", "owner:610", "support", json!({})));
    let mut state = MatchState::from_value(state)?;
    let faction = state.factions.iter_mut().find(|seat| seat.seat_id == SEAT).ok_or("no human seat")?;
    faction.influence_rating = parts.influence_rating;
    faction.power_bonus = parts.banked_power;
    faction.unrest = parts.power_penalty + 1;
    if influence_only {
        state.influence_only_agenda_bindings =
            Some(serde_json::from_value(json!([{"seatId": SEAT, "agendaId": "agenda", "generation": 1}]))?);
    }
    Ok(state)
}

fn power(engine: &Engine) -> Res<f64> {
    let seat = engine.state.factions.iter().find(|seat| seat.seat_id == SEAT).ok_or("no human seat")?;
    Ok(engine.power_of(seat)?)
}

fn compose(parts: &Parts, influence_only: bool) -> Res<f64> {
    power(&Engine::new(state(parts, influence_only)?, content()?))
}

const ORDINARY: Parts = Parts { influence_rating: 13, banked_power: 4, agenda_power: 7, power_penalty: 2 };
const NEGATIVE: Parts = Parts { influence_rating: 4, banked_power: -6, agenda_power: 0, power_penalty: 3 };

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > retains all ordinary power components
fn retains_all_ordinary_power_components() -> Res {
    assert_eq!(compose(&ORDINARY, false)?, 22.0);
    Ok(())
}

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > ignores banked, agenda and negative non-influence contributions together
fn influence_only_ignores_banked_agenda_and_penalty() -> Res {
    assert_eq!(compose(&ORDINARY, true)?, 13.0);
    Ok(())
}

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > retains effective influence bonuses, rather than the printed/base rating
fn influence_only_retains_the_effective_rating() -> Res {
    // The faction's rating already holds its permanent bonuses; 17 stands for the effective rating.
    let parts = Parts { influence_rating: 17, banked_power: 0, agenda_power: 0, power_penalty: 0 };
    assert_eq!(compose(&parts, true)?, 17.0);
    Ok(())
}

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > does not clamp ordinary negative power
fn does_not_clamp_ordinary_negative_power() -> Res {
    assert_eq!(compose(&NEGATIVE, false)?, -5.0);
    Ok(())
}

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > suppresses negative banked power as well as positive power
fn influence_only_suppresses_negative_banked_power() -> Res {
    assert_eq!(compose(&NEGATIVE, true)?, 4.0);
    Ok(())
}

#[test]
// ts: power composition — R1 Victory / C47 / R2:p137:e4 > does not mutate persistent power: ending a restriction restores every component
fn ending_the_restriction_restores_every_component() -> Res {
    let parts = Parts { influence_rating: 10, banked_power: 9, agenda_power: 6, power_penalty: 1 };
    let mut engine = Engine::new(state(&parts, false)?, content()?);
    assert_eq!(power(&engine)?, 24.0);
    let binding = state(&parts, true)?.influence_only_agenda_bindings;
    engine.state.influence_only_agenda_bindings.clone_from(&binding);
    assert_eq!(power(&engine)?, 10.0);
    engine.state.influence_only_agenda_bindings = None;
    assert_eq!(power(&engine)?, 24.0);
    Ok(())
}
