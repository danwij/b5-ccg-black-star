//! The isolated card placement sandbox (stage F). It never touches a live match: the caller passes
//! a fresh two-seat state and discards the engine afterwards.

use super::{Engine, error::EngineError, error::EngineResult};
use crate::model::{CardType, CoverageState, PhaseName, Status, ZoneName};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlacementRequest {
    pub source_id: String,
    pub cards: Vec<PlacementCard>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlacementCard {
    pub id: String,
    pub definition_id: String,
    pub seat: String,
    pub zone: String,
    #[serde(default)]
    pub ambassador: bool,
    pub attached_to: Option<String>,
}

fn unavailable(reason: &str) -> Value {
    json!({"targets": [], "reason": reason})
}

fn area(id: &str, label: &str) -> Value {
    json!({
        "targets": [{"id": id, "kind": "area", "label": label, "seat": "player"}],
        "reason": format!("Play in the highlighted {}.", label.to_lowercase()),
    })
}

impl Engine {
    // ts: Engine.previewVisualPlacement, from the fresh sandbox engine on
    pub fn preview_visual_placement(mut self, input: &PlacementRequest) -> EngineResult<Value> {
        self.state.phase = PhaseName::Action;
        "action".clone_into(&mut self.state.substep);
        self.state.status = Status::Playing;
        self.state.active_seat = Some("player".to_owned());
        // The visual demo has no payment model; this allowance is private to the probe.
        for seat in &mut self.state.factions {
            seat.temporary_influence = 1_000_000;
        }
        let mut refs = HashMap::new();
        let mut instances = HashMap::new();
        for entry in &input.cards {
            let Some(definition) = self.content.definition(&entry.definition_id) else {
                continue;
            };
            let zone = if entry.zone == "hand" {
                ZoneName::Hand
            } else {
                match definition.primary_type {
                    CardType::Agenda => ZoneName::Agenda,
                    CardType::Character => ZoneName::InnerCircle,
                    CardType::Aftermath
                    | CardType::Conflict
                    | CardType::Contingency
                    | CardType::Enhancement
                    | CardType::Event
                    | CardType::Fleet
                    | CardType::Group
                    | CardType::Location => ZoneName::Support,
                }
            };
            let marks = definition.printed_marks.clone();
            let id = self.make_instance(&entry.seat, &entry.definition_id, zone)?;
            let instance = self.instance_mut(&id)?;
            instance.face_down = false;
            instance.marks = serde_json::from_value(
                serde_json::to_value(marks).map_err(|error| EngineError::InvalidContent(error.to_string()))?,
            )
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            if entry.ambassador {
                self.faction_mut(&entry.seat)?.ambassador_instance_id = Some(id.clone());
            }
            instances.insert(entry.id.as_str(), id.clone());
            refs.insert(id, entry.id.as_str());
        }
        for entry in &input.cards {
            let host = entry.attached_to.as_deref().and_then(|host| instances.get(host));
            if let (Some(id), Some(host)) = (instances.get(entry.id.as_str()), host) {
                self.instance_mut(id)?.attached_to = Some(host.clone());
            }
        }
        let Some(source_id) = instances.get(input.source_id.as_str()).cloned() else {
            return Ok(unavailable("Select a card in your hand."));
        };
        let source = self.instance(&source_id)?;
        if self.zone_seat(source) != "player" || source.zone != ZoneName::Hand {
            return Ok(unavailable("Select a card in your hand."));
        }
        let definition = self.def(source)?;
        let behavior = self.behavior(source)?;
        if definition.coverage_by_ruleset.get(&self.state.manifest.ruleset_id) != Some(&CoverageState::Enabled) {
            return Ok(unavailable("Placement rules for this card are not implemented yet."));
        }
        let card_targets = |engine: &Self, ids: &[String]| -> EngineResult<Value> {
            let mut targets = Vec::new();
            for id in ids {
                if let Some(reference) = refs.get(id) {
                    let name = engine.def(engine.instance(id)?)?.name.clone();
                    targets.push(json!({"id": reference, "kind": "card", "label": name}));
                }
            }
            let reason = if ids.is_empty() { "No eligible target on this table." } else { "Choose a highlighted target." };
            Ok(json!({"targets": targets, "reason": reason}))
        };
        let kind = definition.primary_type;
        if let Some(effect) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()).filter(|_| kind == CardType::Enhancement) {
            let fields = serde_json::to_value(effect).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            // JavaScript truthiness of the optional rule fields.
            let truthy = |name: &str| match fields.get(name) {
                None | Some(Value::Null) => false,
                Some(Value::Bool(value)) => *value,
                Some(Value::Number(value)) => value.as_f64() != Some(0.0),
                Some(Value::String(value)) => !value.is_empty(),
                Some(Value::Array(_) | Value::Object(_)) => true,
            };
            if truthy("global") {
                return Ok(area("global", "Global area"));
            }
            if truthy("attachTo") || truthy("requireHostType") || truthy("namedHostSponsorDiscount") {
                let mut hosts = Vec::new();
                for host in self.state.instances.values() {
                    if self.enhancement_attachment_legal(source, host)? {
                        hosts.push(host.id.clone());
                    }
                }
                return card_targets(&self, &hosts);
            }
            let chooses_faction = truthy("targetFaction")
                || fields.pointer("/factionCost/scope").and_then(Value::as_str) == Some("target")
                || fields.get("factionBuildLimit").is_some()
                || fields.get("blocksStandardVictoryAtUnrest").is_some()
                || fields.get("paidDrawCost").and_then(Value::as_str) == Some("hand-groups-of-four")
                || truthy("requiresConflictWinToCheckVictory")
                || truthy("blockFleetRepair");
            let mut factions = self.legal_faction_enhancement_targets(source, false)?;
            factions.retain(|seat| chooses_faction || seat == "player");
            let reason = if factions.is_empty() { "No eligible faction on this table." } else { "Choose a highlighted faction area." };
            let targets: Vec<Value> = factions
                .iter()
                .map(|seat| {
                    let label = if seat == "player" { "Your faction" } else { "Opponent faction" };
                    json!({"id": format!("faction:{seat}"), "kind": "area", "label": label, "seat": seat})
                })
                .collect();
            return Ok(json!({"targets": targets, "reason": reason}));
        }
        if let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()).filter(|_| kind == CardType::Contingency) {
            let hosts: Vec<String> = self
                .contingency_hosts("player", source, contingency)?
                .into_iter()
                .map(|host| host.id.clone())
                .collect();
            return card_targets(&self, &hosts);
        }
        if kind == CardType::Event && behavior.as_ref().is_some_and(|b| b.event.is_some()) {
            drop((definition, behavior));
            self.context.spatial_preview = Some(None);
            let played = self.begin_play("player", &source_id);
            if let Some(Some(target)) = self.context.spatial_preview.take() {
                return match target {
                    Some(id) => card_targets(&self, &[id]),
                    None => Ok(area("event", "Event area")),
                };
            }
            match played {
                Ok(()) | Err(EngineError::Paused) => {}
                Err(EngineError::Rejected(reason)) => return Ok(unavailable(&reason)),
                Err(error @ EngineError::Refused(_)) => return Ok(unavailable(&error.to_string())),
                Err(error) => return Err(error),
            }
            if let Some(pending) = self.state.pending.as_ref() {
                let field = |name: &str| pending.resume.get(name).and_then(Value::as_str);
                if field("flow") == Some("target")
                    && field("mode") == Some("event")
                    && pending.min == 1
                    && pending.max == 1
                    && pending.options.iter().all(|option| refs.contains_key(&option.id))
                {
                    let ids: Vec<String> = pending.options.iter().map(|option| option.id.clone()).collect();
                    return card_targets(&self, &ids);
                }
            }
            return Ok(unavailable("This card needs additional choices or match context before choosing a destination."));
        }
        Ok(match kind {
            CardType::Character | CardType::Fleet | CardType::Group | CardType::Location => {
                if definition.starting_ambassador && definition.printed_race.as_deref() != Some("Non-Aligned") {
                    unavailable("Starting ambassadors are placed during setup.")
                } else {
                    area("support", "Supporting area")
                }
            }
            CardType::Agenda => area("agenda", "Agenda area"),
            CardType::Conflict => area("conflict", "Conflict area"),
            CardType::Aftermath | CardType::Contingency | CardType::Enhancement | CardType::Event => {
                unavailable("This card needs a live match window to determine its targets.")
            }
        })
    }
}
