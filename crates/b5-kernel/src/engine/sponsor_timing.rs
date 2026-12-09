//! Propaganda and Calling the Shots: the race and faction designations (`promptPropagandaRace`,
//! `promptMissingTimingDesignation`), `promptCallingShots` and the `calling-shots` and
//! `propaganda-race` answers of `finishTimingEnhancement`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, literal},
};
use crate::model::{CardInstance, GenerationSeatId, PendingChoice, PhaseName, js};
use serde_json::{Map, Value, json};
use std::cmp::Ordering;

/// One `propagandaTargets` entry: a race, or one side of a race in civil war.
struct PropagandaTarget {
    id: String,
    race: String,
    seat: Option<String>,
}

fn enhancement_flag(engine: &Engine, card: &CardInstance, flag: fn(&crate::model::EnhancementBehavior) -> Option<bool>) -> EngineResult<bool> {
    Ok(engine.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| flag(e) == Some(true))))
}

impl Engine {
    // ts: Engine.propagandaTargets
    fn propaganda_targets(&self, seat_id: &str) -> EngineResult<Vec<PropagandaTarget>> {
        let enemies = self.war_enemy_seats(seat_id);
        let mut targets: Vec<PropagandaTarget> = Vec::new();
        for enemy in active_factions(&self.state).filter(|seat| enemies.contains(&seat.seat_id.as_str())) {
            let civil = self.state.civil_war_races.contains(&enemy.race);
            let id = if civil { format!("faction:{}", enemy.seat_id) } else { enemy.race.clone() };
            let target = PropagandaTarget { id, race: enemy.race.clone(), seat: civil.then(|| enemy.seat_id.clone()) };
            match targets.iter_mut().find(|existing| existing.id == target.id) {
                Some(existing) => *existing = target,
                None => targets.push(target),
            }
        }
        if targets.iter().any(|target| js::locale_compare(&target.id, &target.id).is_none()) {
            // Ids are card races or `faction:<seat>`, all ASCII.
            return Err(EngineError::Invariant("a non-ASCII propaganda target id"));
        }
        targets.sort_by(|a, b| js::locale_compare(&a.id, &b.id).unwrap_or(Ordering::Equal));
        Ok(targets)
    }

    // ts: Engine.propagandaWarActive
    pub(super) fn propaganda_war_active(&self, source: &CardInstance, seat_id: &str) -> EngineResult<bool> {
        if let Some(designated) = source.designated_player.as_ref() {
            let enemies = self.war_enemy_seats(seat_id);
            return Ok(designated.generation == source.entry_generation
                && active_factions(&self.state).any(|seat| {
                    seat.seat_id == designated.seat_id
                        && Some(&seat.race) == source.designated_race.as_ref()
                        && enemies.contains(&seat.seat_id.as_str())
                }));
        }
        let Some(race) = source.designated_race.as_deref().filter(|race| !race.is_empty()) else {
            return Ok(false);
        };
        // ts: Engine.propagandaRaces
        Ok(self.propaganda_targets(seat_id)?.iter().any(|target| target.race == race))
    }

    // ts: Engine.promptPropagandaRace
    pub(super) fn prompt_propaganda_race(&mut self, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        if !enhancement_flag(self, source, |e| e.propaganda)? {
            return Ok(false);
        }
        let actor = self.faction_enhancement_targets(source)?.into_iter().next();
        let races = match actor.as_deref() {
            Some(actor) => self.propaganda_targets(actor)?,
            None => Vec::new(),
        };
        let Some(actor) = actor.filter(|_| !races.is_empty()) else {
            return Err(EngineError::Rejected("Propaganda requires a race with whom you are at war.".to_owned()));
        };
        let options: Vec<Value> = races.iter().map(|target| json!({
            "id": target.id,
            "label": match target.seat.as_deref() { Some(seat) => self.name(seat), None => target.race.clone() },
        })).collect();
        let generation = source.entry_generation;
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Select a race with whom you are at war.",
            "publicPrompt": format!("{} is choosing a race for Propaganda.", self.name(&actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "propaganda-race", "sourceId": source_id, "generation": generation}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.promptMissingTimingDesignation
    pub(super) fn prompt_missing_timing_designation(&mut self) -> EngineResult<bool> {
        if matches!(self.pending_flow(), Some("propaganda-race" | "enhance-faction"))
            || self.state.pending.as_ref()
                .is_some_and(|pending| serde_json::to_value(&pending.kind).is_ok_and(|kind| kind == "response"))
        {
            return Ok(false);
        }
        let mut calling = None;
        let mut propaganda = None;
        for card in self.timing_enhancements()? {
            if calling.is_none()
                && enhancement_flag(self, card, |e| e.calling_shots)?
                && !js::truthy_str(card.enhanced_faction_seat.as_deref())
                && card.isa_enhancement_relay.is_none()
            {
                calling = Some(card.id.clone());
            }
            if propaganda.is_none()
                && enhancement_flag(self, card, |e| e.propaganda)?
                && !js::truthy_str(card.designated_race.as_deref())
            {
                propaganda = Some(card.id.clone());
            }
        }
        let previous = json!(self.state.pending);
        if let Some(id) = calling {
            let card = self.instance(&id)?;
            let targets = self.legal_faction_enhancement_targets(card, false)?;
            if targets.is_empty() {
                return Err(EngineError::Rejected("There is no legal faction target.".to_owned()));
            }
            let options: Vec<Value> = targets.iter().map(|seat| json!({"id": seat, "label": self.name(seat)})).collect();
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("enhance-faction"));
            resume.insert("instanceId".to_owned(), json!(id));
            resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
            resume.insert("restorePending".to_owned(), json!(true));
            resume.insert("previous".to_owned(), previous);
            let choice = self.choice(json!({
                "questionSourceId": id, "chooserSeat": card.controller_seat, "kind": "list", "optional": false,
                "visibility": "public", "prompt": "Choose a faction to enhance.",
                "publicPrompt": "Choose a faction for Calling the Shots.",
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        let Some(id) = propaganda else { return Ok(false) };
        self.prompt_propaganda_race(&id)?;
        let pending = self.state.pending.as_mut()
            .ok_or(EngineError::Invariant("promptMissingTimingDesignation: the Propaganda prompt"))?;
        pending.resume.insert("restorePending".to_owned(), json!(true))?;
        pending.resume.insert("previous".to_owned(), previous)?;
        Ok(true)
    }

    // ts: Engine.promptCallingShots
    pub(super) fn prompt_calling_shots(&mut self) -> EngineResult<bool> {
        let order: Vec<String> = if self.state.initiative.is_empty() {
            self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect()
        } else {
            self.state.initiative.clone()
        };
        let Some(highest) = order.into_iter()
            .rfind(|id| active_factions(&self.state).any(|seat| &seat.seat_id == id))
        else {
            return Ok(false);
        };
        let turn = self.state.turn;
        let mut found = None;
        for source in self.timing_enhancements()? {
            if enhancement_flag(self, source, |e| e.calling_shots)?
                && self.faction_enhancement_targets(source)?.contains(&highest)
                && source.effect_counters.as_ref().and_then(|counters| counters.get("callingShots")) != Some(&turn)
            {
                found = Some((source.id.clone(), source.entry_generation));
                break;
            }
        }
        let Some((id, generation)) = found else { return Ok(false) };
        self.instance_mut(&id)?.effect_counters.get_or_insert_default().insert("callingShots".to_owned(), turn)?;
        let choice = self.choice(json!({
            "questionSourceId": id, "chooserSeat": highest, "kind": "list", "optional": true,
            "visibility": "public", "prompt": "Act first during this Action Round?",
            "publicPrompt": format!("{} may act first.", self.name(&highest)),
            "options": [{"id": "first", "label": "Act first"}, {"id": "decline", "label": "Keep initiative order"}],
            "min": 1, "max": 1,
        }), literal(json!({"flow": "calling-shots", "sourceId": id, "generation": generation, "turn": turn}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishTimingEnhancement, for `calling-shots` and `propaganda-race`
    pub(super) fn finish_timing_designation(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let live = match self.state.instances.get(&source_id) {
            Some(source) => resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && self.timing_enhancements()?.iter().any(|card| card.id == source_id),
            None => false,
        };
        if !live {
            return Err(EngineError::Rejected("That enhancement changed.".to_owned()));
        }
        let targets = self.faction_enhancement_targets(self.instance(&source_id)?)?;
        if pending.flow() == Some("calling-shots") {
            let last = self.state.initiative.iter()
                .rfind(|id| active_factions(&self.state).any(|seat| &seat.seat_id == *id));
            if self.state.phase != PhaseName::Action
                || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
                || last.map(String::as_str) != Some(actor)
                || !targets.iter().any(|seat| seat == actor)
            {
                return Err(EngineError::Rejected("That initiative opportunity changed.".to_owned()));
            }
            if option == "first" {
                self.state.action_first_seat = Some(actor.to_owned());
            }
            return self.prompt_action_start_payments();
        }
        let target = self.propaganda_targets(actor)?.into_iter().find(|target| target.id == option);
        let (Some(target), true) = (target, targets.iter().any(|seat| seat == actor)) else {
            return Err(EngineError::Rejected("That race or faction is no longer at war.".to_owned()));
        };
        let source = self.instance_mut(&source_id)?;
        source.designated_race = Some(target.race);
        source.designated_player = target.seat.map(|seat_id| Box::new(GenerationSeatId { generation: source.entry_generation, seat_id }));
        if super::zones::js_truthy(resume.get("restorePending")) {
            self.state.pending = literal(resume.get("previous").cloned().unwrap_or(Value::Null))?;
            return Ok(());
        }
        self.open_character_sponsored_responses()
    }
}
