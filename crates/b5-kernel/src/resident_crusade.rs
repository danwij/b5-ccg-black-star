use crate::ResidentMatch;
use crate::deck_validation::builtin_rules;
use crate::resident_opening::Opening;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(crate) struct CrusadeHistory<'a> {
    pub(crate) drawn: HashSet<&'a str>,
    pub(crate) hosts: HashMap<&'a str, CrusadeRotations>,
}

pub(crate) struct CrusadeRotations {
    pub(crate) draws: usize,
    pub(crate) turn: u64,
    pub(crate) rotation: u64,
}

pub(crate) fn basic_crusade_host(definition: &Value, ruleset: &str) -> Option<String> {
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if definition["primaryType"] != "enhancement"
        || !definition["printedMarks"].as_object()?.is_empty()
        || rule.as_object()?.len() != 2
        || rule["crusade"].as_object()?.len() != 1
    {
        return None;
    }
    rule["crusade"]["pileTrait"].as_str().map(str::to_owned)
}

pub(crate) fn crusade_draw_record(
    actor: &str,
    host: &str,
    card: &str,
    turn: u64,
    sequence: u64,
) -> Value {
    json!({
        "kind":"card-effect","sourceId":host,"sourceGeneration":1,"seatId":actor,
        "instanceId":card,"generation":1,"turn":turn,"phase":"action","sequence":sequence,
        "pile":"crusade",
    })
}

impl ResidentMatch {
    pub(crate) fn validate_crusade_history(
        &self,
        turn: u64,
        action_started: bool,
        next: u64,
    ) -> Option<CrusadeHistory<'_>> {
        let mut history = CrusadeHistory::default();
        let mut last_event = 0;
        let events = self.snapshot["events"].as_array()?;
        for record in self.snapshot["drawHistory"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if record["pile"] != "crusade" {
                if turn == 1
                    && self.snapshot["phase"] == "action"
                    && record["kind"] != "card-effect"
                {
                    return None;
                }
                continue;
            }
            let actor = record["seatId"].as_str()?;
            let host = self.snapshot["crusadeHostId"][actor].as_str()?;
            let host_card = self.snapshot["instances"].get(host)?;
            let card_id = record["instanceId"].as_str()?;
            let card = self.snapshot["instances"].get(card_id)?;
            let sequence = record["sequence"].as_u64()?;
            let event_sequence = sequence.checked_add(1)?;
            let draw_turn = record["turn"].as_u64()?;
            let hand_serial = card["secretKey"]
                .as_str()?
                .strip_prefix(&format!("hand-{card_id}-"))?
                .parse::<u64>()
                .ok()?;
            let rotation = hand_serial.checked_add(1)?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            let name = seat["displayName"].as_str()?;
            let summary = format!("{name} draws from the Crusade pile.");
            let catalog = self.event_catalog.as_deref()?;
            let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
            let keyword =
                basic_crusade_host(catalog.get(host_card["definitionId"].as_str()?)?, ruleset)?;
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            if *record != crusade_draw_record(actor, host, card_id, draw_turn, sequence)
                || !(1..=turn).contains(&draw_turn)
                || (draw_turn == turn && !action_started)
                || event_sequence <= last_event
                || event_sequence > self.snapshot["sequence"].as_u64()?
                || rotation >= next
                || card["ownerSeat"] != actor
                || !matches!(card["zone"].as_str(), Some("hand" | "discard" | "support"))
                || !crate::resident_opening::has_crusade_trait(definition, ruleset, &keyword)
                || !history.drawn.insert(card_id)
                || !events.iter().any(|event| {
                    event["sequence"] == event_sequence
                        && event["summary"] == summary
                        && event["type"] == "public"
                })
            {
                return None;
            }
            let prior = history.hosts.get(host);
            if prior.is_some_and(|prior| prior.turn >= draw_turn || prior.rotation >= rotation) {
                return None;
            }
            let draws = prior.map_or(1, |prior| prior.draws + 1);
            history.hosts.insert(
                host,
                CrusadeRotations {
                    draws,
                    turn: draw_turn,
                    rotation,
                },
            );
            last_event = event_sequence;
        }
        Some(history)
    }

    pub(crate) fn is_crusade_host(&self, id: &str, card: &Value) -> bool {
        card["ownerSeat"]
            .as_str()
            .is_some_and(|owner| self.snapshot["crusadeHostId"][owner] == id)
    }

    pub(crate) fn quote_crusade_draw(
        &self,
        actor: &str,
        opening: Option<&Opening<'_>>,
    ) -> Option<Value> {
        let fresh_host = opening.and_then(Opening::crusade_host);
        let id = if let Some(id) = fresh_host {
            id
        } else {
            let pile = self.snapshot["crusadeOrder"][actor].as_array()?;
            if pile.is_empty() {
                return None;
            }
            self.snapshot["crusadeHostId"][actor].as_str()?
        };
        let host = self.snapshot["instances"].get(id)?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(host["definitionId"].as_str()?)?;
        basic_crusade_host(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        if host["controllerSeat"] != actor
            || host["rotated"] != false
            || host["neutralized"] != false
            || (fresh_host.is_none() && (host["zone"] != "support" || host["faceDown"] != false))
        {
            return None;
        }
        let generation = host["entryGeneration"].as_u64()?;
        Some(json!({
            "id":format!("crusade-draw:{id}:{generation}"),
            "label":"Rotate A Crusade to draw from the Crusade pile.",
        }))
    }
}
