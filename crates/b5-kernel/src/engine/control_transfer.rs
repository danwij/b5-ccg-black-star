//! `transferControl`: a card changes controller, for good or until the end of the turn, or a
//! location is captured with its capture bookkeeping.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::{
    CardType, ConquestResponses, ConquestResponsesKind, ContingencyTrigger,
    InfluenceLossResponsesEntries, WarOrEffect, ZoneName,
};
use serde_json::json;

/// The options of `transferControl`. `capture` is `asLocationCapture` with its `captureMethod`.
#[derive(Default)]
pub(crate) struct ControlTransfer<'a> {
    pub(crate) until_end_of_turn: bool,
    pub(crate) capture: Option<WarOrEffect>,
    pub(crate) conflict: Option<&'a str>,
}

impl Engine {
    pub(crate) fn transfer_ordinary_character(&mut self, id: &str, recipient: &str) -> EngineResult<()> {
        self.transfer_control(id, recipient, &ControlTransfer::default())
    }

    // ts: Engine.transferControl
    pub(crate) fn transfer_control(
        &mut self, id: &str, recipient: &str, opts: &ControlTransfer<'_>,
    ) -> EngineResult<()> {
        faction(&self.state, recipient)?;
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance(id)?;
        if !self.round_control_allowed(recipient, card)? {
            return Err(EngineError::Rejected("This faction cannot control that card.".to_owned()));
        }
        if !self.flagship_control_allowed(card, recipient)? {
            let message = if self.behavior(card)?.is_some_and(|behavior| behavior.max_controlled_copies.is_some()) {
                "This player may control only one copy of this card."
            } else {
                "You may only control one Flagship at a time."
            };
            return Err(EngineError::Rejected(message.to_owned()));
        }
        let prior = card.controller_seat.clone();
        let name = self.def(card)?.name.clone();
        let location = self.def(card)?.primary_type == CardType::Location;
        let generation = card.entry_generation;
        if opts.capture.is_some() && prior != recipient {
            let burn = self.leaders_world_burn_sources(recipient)?.first().map(|card| card.id.clone());
            if let Some(burn) = burn {
                let parts = vec![json!(id), json!(generation), json!(prior),
                    json!(opts.conflict.unwrap_or("")), json!(self.state.turn)];
                let options = vec![
                    json!({"id": "capture", "label": format!("Capture {name}")}),
                    json!({"id": "remove", "label": format!("Remove {name} from the game instead")}),
                ];
                let answer = self.continuity_rule_decision(recipient, &burn, "leaders-burn-conquer", parts, options, false)?;
                if answer.as_deref() == Some("remove") {
                    self.queue_conquest_response(ConquestResponsesKind::ConquerLocation, recipient, id, opts.conflict)?;
                    return self.remove_instance(id, ZoneName::Removed);
                }
            }
        }
        let card = self.instance_mut(id)?;
        if location && (prior != recipient || opts.capture.is_some()) {
            card.location_control_revision = Some(card.location_control_revision.unwrap_or(0) + 1);
        }
        if opts.until_end_of_turn {
            if card.control_until_eot_prior_seat.is_none() {
                card.control_until_eot_prior_seat = Some(prior.clone());
            }
        } else {
            card.control_until_eot_prior_seat = None;
        }
        self.remember_character_controllers()?;
        self.instance_mut(id)?.controller_seat = recipient.to_owned();
        let mut carried = Vec::new();
        for donor in &mut self.state.factions {
            if donor.seat_id == recipient {
                continue;
            }
            if let Some(grants) = donor.assistant_discounts.as_mut() {
                grants.retain(|grant| {
                    let carry = grant.any_sponsor == Some(true) && grant.ambassador_id == id && grant.generation == generation;
                    if carry {
                        carried.push(grant.clone());
                    }
                    !carry
                });
            }
        }
        if !carried.is_empty() {
            let index = self.seat_index(recipient)?;
            self.state.factions.get_mut(index)
                .ok_or(EngineError::Invariant("transferControl: the recipient is missing"))?
                .assistant_discounts.get_or_insert_default().extend(carried);
        }
        self.remember_character_controllers()?;
        let Some(method) = opts.capture else {
            if prior != recipient {
                self.log("public", &format!("{} gains control of {name}.", self.name(recipient)), None)?;
            }
            return Ok(());
        };
        let card = self.instance_mut(id)?;
        card.colony_text_permission = None;
        card.captured_from_seat = Some(prior.clone());
        card.capture_method = Some(method);
        let attached: Vec<String> = self.state.instances.values()
            .filter(|entry| entry.attached_to.as_deref() == Some(id))
            .map(|entry| entry.id.clone())
            .collect();
        self.with_discard_batch(|engine| {
            for attached in &attached {
                for child in engine.attached_descendants(attached)? {
                    engine.move_zone(&child, ZoneName::Discard)?;
                }
                engine.move_zone(attached, ZoneName::Discard)?;
                let attached = engine.instance_mut(attached)?;
                attached.face_down = false;
                attached.attached_to = None;
            }
            Ok(())
        })?;
        let printed_race = self.race(self.instance(id)?)?;
        let controller_race = faction(&self.state, recipient)?.race.clone();
        let treat_as_own = self.controller_treats_captured_as_own(recipient)?;
        self.instance_mut(id)?.suppressed =
            printed_race.as_ref().is_some_and(|race| *race != controller_race) && !treat_as_own;
        self.log("public", &format!("{name} is captured from {}.", self.name(&prior)), None)?;
        if let Some(conflict) = opts.conflict {
            let conflict = self.conflict_mut(conflict)?;
            if !conflict.locations_captured_ids.iter().any(|captured| captured == id) {
                conflict.locations_captured_ids.push(id.to_owned());
            }
        }
        self.notify_location_captured(id, &prior, recipient)?;
        if prior != recipient {
            self.queue_conquest_response(ConquestResponsesKind::ConquerLocation, recipient, id, opts.conflict)?;
        }
        self.notify_linked_location_left(id)?;
        if self.behavior(self.instance(id)?)?
            .is_some_and(|b| b.location.as_ref().is_some_and(|l| l.discard_if_captured == Some(true)))
        {
            self.remove_instance(id, ZoneName::Discard)?;
            self.log("public", &format!("{name} is discarded after capture."), None)?;
        }
        Ok(())
    }

    // ts: Engine.controllerTreatsCapturedAsOwn
    fn controller_treats_captured_as_own(&self, seat: &str) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if card.controller_seat != seat || card.zone != ZoneName::Agenda || self.host_text_blanked(card)? {
                continue;
            }
            if self.behavior(card)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|a| a.treat_captured_locations_as_own == Some(true))
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.queueConquestResponse
    pub(crate) fn queue_conquest_response(
        &mut self, kind: ConquestResponsesKind, actor: &str, location: &str, conflict: Option<&str>,
    ) -> EngineResult<()> {
        let trigger = match kind {
            ConquestResponsesKind::ConquerLocation => ContingencyTrigger::ConquerLocation,
            ConquestResponsesKind::HostConquestThreat => ContingencyTrigger::HostConquestThreat,
        };
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !source.face_down || !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let triggered = self.behavior(source)?
                .is_some_and(|b| b.contingency.as_ref().is_some_and(|c| c.trigger == trigger));
            let related = match kind {
                ConquestResponsesKind::ConquerLocation => source.controller_seat == actor,
                ConquestResponsesKind::HostConquestThreat => source.attached_to.as_deref() == Some(location),
            };
            if !triggered || !related {
                continue;
            }
            if let Some(host) = source.attached_to.as_deref().and_then(|host| self.state.instances.get(host))
                .filter(|host| self.in_play(host))
            {
                sources.push(InfluenceLossResponsesEntries {
                    id: source.id.clone(), generation: source.entry_generation,
                    host_id: host.id.clone(), host_generation: host.entry_generation,
                });
            }
        }
        if sources.is_empty() {
            return Ok(());
        }
        let location_generation = self.instance(location)?.entry_generation;
        let id = format!("conquest-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.conquest_responses.get_or_insert_default().push(ConquestResponses {
            id, kind, actor: actor.to_owned(), location_id: location.to_owned(), location_generation,
            conflict_id: conflict.map(str::to_owned), sources, revealed: Vec::new(),
        });
        Ok(())
    }

    // ts: Engine.notifyLocationCaptured
    fn notify_location_captured(&mut self, location: &str, prior: &str, recipient: &str) -> EngineResult<()> {
        let printed_race = self.race(self.instance(location)?)?;
        let homeworld = self.is_homeworld(self.instance(location)?)?;
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance(&id)?;
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) {
                continue;
            }
            let behavior = self.behavior(card)?;
            let unrest_hook = behavior.as_ref()
                .and_then(|b| b.enhancement.as_ref())
                .and_then(|e| e.location_capture_unrest.clone());
            if let (Some(hook), Some(race)) = (unrest_hook, printed_race.as_ref()) {
                for (seat, amount) in [(prior, hook.on_lose_control.0), (recipient, hook.on_regain_control.0)] {
                    let entry = faction(&self.state, seat)?;
                    if entry.race != *race {
                        continue;
                    }
                    let before = entry.unrest;
                    self.set_unrest(seat, before as f64 + amount, &id, recipient)?;
                    let after = faction(&self.state, seat)?.unrest;
                    self.record_unrest_change(seat, after - before)?;
                }
            }
            let card = self.instance(&id)?;
            let Some(agenda) = behavior.as_ref().and_then(|b| b.agenda.clone()) else {
                continue;
            };
            if self.host_text_blanked(card)? {
                continue;
            }
            let controller = card.controller_seat.clone();
            if !card.face_down && !card.neutralized && prior != recipient && controller == recipient {
                let race_gain = agenda.on_capture_race_gain.as_ref()
                    .filter(|gain| printed_race.as_deref() == Some(gain.race.as_str()))
                    .map_or(0.0, |gain| gain.amount.0);
                let homeworld_gain = agenda.on_capture_homeworld_gain.filter(|_| homeworld).map_or(0.0, |gain| gain.0);
                let amount = race_gain + homeworld_gain;
                if amount != 0.0 {
                    self.gain_from_source(&id, recipient, amount)?;
                }
            }
            if controller == recipient
                && let Some(amount) = agenda.on_capture_gain_influence.map(|amount| amount.0).filter(|amount| *amount != 0.0)
            {
                self.gain_from_source(&id, recipient, amount)?;
            }
            if controller == prior
                && let Some(amount) = agenda.on_lose_capture_lose_influence.map(|amount| amount.0).filter(|amount| *amount != 0.0)
            {
                self.lose_rating(prior, amount, 3.0)?;
            }
        }
        Ok(())
    }
}
