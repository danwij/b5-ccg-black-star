//! Stage F: `Engine.installLab`, the mechanic lab's board setup. A failed install leaves nothing:
//! the caller keeps its state and discards this engine.

use super::entry::EntryMethod;
use super::{Engine, content::get_behavior, error::EngineError, error::EngineResult};
use crate::model::{CardDefinition, CardType, CoverageState, PhaseName, Status, ZoneName};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LabInstallRequest {
    extra_influence: f64,
    note: String,
    placements: Vec<LabPlacement>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LabPlacement {
    key: String,
    definition_id: String,
    seat_id: String,
    zone: String,
    host_key: Option<String>,
}

const HOSTLESS: &str = "Enhancements require a host that is already in play on that seat.";

fn reject<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn ambassadors(race: &str) -> EngineResult<&'static [&'static str]> {
    Ok(match race {
        "Human" => &["fixture.human.ambassador"],
        "Narn" => &["fixture.narn.ambassador"],
        "Minbari" => &["fixture.minbari.ambassador"],
        "Centauri" => &["fixture.centauri.ambassador"],
        "Vorlon" => &["fixture.vorlon.ambassador"],
        "Non-Aligned" => &["fixture.na.drazi", "fixture.na.vree"],
        _ => return reject(format!("No starting ambassador is registered for {race}.")),
    })
}

fn enter_play_zone(definition: &CardDefinition) -> Option<ZoneName> {
    match definition.primary_type {
        CardType::Character | CardType::Fleet | CardType::Group | CardType::Location | CardType::Enhancement => {
            Some(ZoneName::Support)
        }
        CardType::Agenda => Some(ZoneName::Agenda),
        CardType::Aftermath | CardType::Conflict | CardType::Contingency | CardType::Event => None,
    }
}

/// The identities already claimed by cards this install puts into play.
#[derive(Default)]
struct Identities {
    taken: HashSet<String>,
    zathras: usize,
}

impl Engine {
    fn lab_definition(&self, id: &str) -> EngineResult<CardDefinition> {
        let Some(definition) = self.content.definition(id) else {
            return reject(format!("Unknown card {id}."));
        };
        let ruleset = &self.state.manifest.ruleset_id;
        let coverage = definition.coverage_by_ruleset.get(ruleset);
        if coverage != Some(&CoverageState::Enabled) {
            let word = coverage
                .and_then(|state| serde_json::to_value(state).ok())
                .and_then(|value| value.as_str().map(str::to_owned))
                .unwrap_or_else(|| "not enabled".to_owned());
            return reject(format!("{} is {word} and cannot be placed.", definition.name));
        }
        if let Some(behavior) = definition.behavior_refs_by_ruleset.get(ruleset).filter(|id| !id.is_empty())
            && get_behavior(Some(behavior.as_str()))?.is_none()
        {
            return reject(format!("{} behavior {behavior} does not resolve.", definition.name));
        }
        Ok(definition.clone())
    }

    fn claim(&self, claimed: &mut Identities, definition: &CardDefinition) -> EngineResult<()> {
        if self.is_zathras(definition) {
            claimed.zathras += 1;
            if claimed.zathras > 12 {
                return reject("At most twelve Zathras may be in play.");
            }
            return Ok(());
        }
        let class = serde_json::to_value(definition.identity_class)
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        if matches!(class.as_str(), Some("limited" | "unique")) && !claimed.taken.insert(definition.identity_key.clone())
        {
            return reject(format!("{} is already in play.", definition.name));
        }
        Ok(())
    }

    // ts: Engine.installLab / placeLab
    pub fn install_lab(&mut self, request: &LabInstallRequest) -> EngineResult<()> {
        if self.state.lab != Some(true) {
            return reject("Lab install is only available in a mechanic lab.");
        }
        if self.state.lab_installed == Some(true) {
            return reject("This mechanic lab has already been installed.");
        }
        let extra = request.extra_influence;
        if extra.fract() != 0.0 || !(0.0..=60.0).contains(&extra) {
            return reject("Extra influence must be a whole number from 0 to 60.");
        }
        let extra: i64 =
            format!("{extra:.0}").parse().map_err(|_| EngineError::Invariant("a whole influence amount"))?;
        if request.placements.len() > 24 {
            return reject("A mechanic lab can place at most 24 cards.");
        }
        let mut keys = HashSet::new();
        for placement in &request.placements {
            if placement.key.is_empty() || !keys.insert(placement.key.as_str()) {
                return reject("Each lab placement needs a unique key.");
            }
            if !self.state.factions.iter().any(|seat| seat.seat_id == placement.seat_id) {
                return reject(format!("Unknown lab seat {}.", placement.seat_id));
            }
            if !matches!(placement.zone.as_str(), "play" | "hand" | "discard") {
                return reject(format!("Unknown lab zone {}.", placement.zone));
            }
        }
        let mut resolved = Vec::new();
        for placement in &request.placements {
            resolved.push((placement, self.lab_definition(&placement.definition_id)?));
        }
        for (placement, definition) in &resolved {
            if placement.zone != "play" {
                continue;
            }
            if enter_play_zone(definition).is_none() {
                return reject(format!("{} cannot be put into play. Place it in hand or discard.", definition.name));
            }
            if definition.primary_type == CardType::Enhancement && placement.host_key.as_deref().is_none_or(str::is_empty)
            {
                return reject(HOSTLESS);
            }
        }
        let mut claimed = Identities::default();
        let mut by_key: HashMap<String, String> = HashMap::new();
        let seats: Vec<(String, String)> =
            self.state.factions.iter().map(|seat| (seat.seat_id.clone(), seat.race.clone())).collect();
        for (seat, race) in &seats {
            for (index, id) in ambassadors(race)?.iter().enumerate() {
                let definition = self.lab_definition(id)?;
                self.claim(&mut claimed, &definition)?;
                let card = self.make_instance(seat, &definition.id, ZoneName::InnerCircle)?;
                let instance = self.instance_mut(&card)?;
                instance.face_down = false;
                instance.last_entry_method = None;
                if index == 0 {
                    self.faction_mut(seat)?.ambassador_instance_id = Some(card.clone());
                    by_key.insert(format!("ambassador:{seat}"), card);
                } else {
                    by_key.insert(format!("ambassador:{seat}:secondary"), card);
                }
            }
        }
        let in_play = |definition: &CardDefinition| definition.primary_type != CardType::Enhancement;
        for (placement, definition) in resolved.iter().filter(|(p, d)| p.zone == "play" && in_play(d)) {
            self.claim(&mut claimed, definition)?;
            let Some(zone) = enter_play_zone(definition) else {
                return reject(format!("{} cannot be put into play.", definition.name));
            };
            let seat = placement.seat_id.as_str();
            let card = self.make_instance(seat, &definition.id, zone)?;
            self.enter_play_by(&card, zone, seat, seat, EntryMethod::PutIntoPlay)?;
            by_key.insert(placement.key.clone(), card);
        }
        for (placement, definition) in resolved.iter().filter(|(p, _)| p.zone != "play") {
            let zone = if placement.zone == "discard" { ZoneName::Discard } else { ZoneName::Hand };
            let card = self.make_instance(&placement.seat_id, &definition.id, zone)?;
            let instance = self.instance_mut(&card)?;
            instance.face_down = zone == ZoneName::Hand;
            instance.last_entry_method = None;
            by_key.insert(placement.key.clone(), card);
        }
        for (placement, definition) in resolved.iter().filter(|(p, d)| p.zone == "play" && !in_play(d)) {
            let seat = placement.seat_id.as_str();
            let Some(host) = placement.host_key.as_deref().and_then(|key| by_key.get(key)).cloned() else {
                return reject(HOSTLESS);
            };
            let held = self.instance(&host)?;
            if !matches!(held.zone, ZoneName::Support | ZoneName::InnerCircle) || held.controller_seat != seat {
                return reject(HOSTLESS);
            }
            self.claim(&mut claimed, definition)?;
            let card = self.make_instance(seat, &definition.id, ZoneName::Support)?;
            self.enter_play_by(&card, ZoneName::Support, seat, seat, EntryMethod::PutIntoPlay)?;
            self.apply_attach_enhancement(seat, &card, &host, false)?;
            by_key.insert(placement.key.clone(), card);
        }
        let draw = self.lab_definition("fixture.event.gain-one")?;
        for (seat, _) in &seats {
            let mut order = Vec::new();
            for _ in 0..8 {
                let card = self.make_instance(seat, &draw.id, ZoneName::Deck)?;
                self.instance_mut(&card)?.face_down = true;
                order.push(card);
            }
            self.set_deck_order(seat, order)?;
        }
        for seat in &mut self.state.factions {
            seat.temporary_influence += extra;
        }
        self.state.lab_installed = Some(true);
        self.state.lab_note = Some(request.note.clone());
        self.state.lab_view_seat = Some(seats.first().map(|(seat, _)| seat.clone()));
        self.state.turn = 1;
        self.state.status = Status::Playing;
        self.state.phase = PhaseName::Action;
        "actions".clone_into(&mut self.state.substep);
        self.state.initiative = seats.into_iter().map(|(seat, _)| seat).collect();
        self.state.config_frozen = true;
        self.state.cursor = 0;
        self.state.pass_marks = Vec::new();
        self.log("public", "Mechanic lab is ready.", None)?;
        if self.state.pending.is_none() {
            self.prompt_action(false)?;
            self.state.lab_booted = Some(true);
        }
        Ok(())
    }
}
