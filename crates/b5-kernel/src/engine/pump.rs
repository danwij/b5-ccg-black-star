//! `Engine.pump`, the rules loop every command ends with, and the prompts and reconciles it runs.
//!
//! Each callee is translated with an exact no-op test: the conditions under which TypeScript
//! provably does nothing. Where the test cannot establish that, the callee returns
//! `Unsupported` instead of acting. Setup states pass every test (the setup effect probe found no
//! callee that changes a setup state), and a test that is too strict only costs coverage, never
//! correctness.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    stat_reads::led_fleet_ids,
    traits::babylon5_fleet,
};
use crate::model::{
    AbilityName, CardInstance, ConflictBehaviorSettlement, ConflictState, ConquestResponses, ConquestResponsesKind, ContingencyTrigger, InfluenceLossResponsesEntries, PendingChoice, ConflictStateStatus, MarkName, SupportOrOppose,
    PhaseName, ZoneName, js,
};

use serde_json::{Value, json};

/// Which ability-aura families exist anywhere on the board (`pumpAbilityPresence`).
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct AbilityPresence {
    pub has_location_defense: bool,
    pub has_targeted_ability: bool,
    pub has_new_aura: bool,
    pub has_ready_aura: bool,
}

impl Engine {
    pub(crate) fn pending_flow(&self) -> Option<&str> {
        self.state
            .pending
            .as_ref()
            .and_then(|pending| pending.flow())
    }

    fn pending_kind_is(&self, kind: &str) -> bool {
        self.state
            .pending
            .as_ref()
            .is_some_and(|pending| serde_json::to_value(&pending.kind).is_ok_and(|v| v == kind))
    }

    // ts: Engine.neutralizationThreshold, with calculateNeutralizationThreshold
    pub(crate) fn neutralization_threshold(&self, card: &CardInstance) -> EngineResult<f64> {
        let _reads = self.share_reads();
        let base = self.def(card)?;
        let reader = self.reader();
        // ts: greatestPreDamage (stats.ts)
        let definition = reader.effective_instance_definition(card, &base)?;
        let mut threshold: f64 = 0.0;
        for ability in [
            AbilityName::Diplomacy,
            AbilityName::Intrigue,
            AbilityName::Psi,
            AbilityName::Military,
            AbilityName::Leadership,
        ] {
            threshold =
                js::max(threshold, reader.pre_damage_ability(card, definition, ability, &[])?);
        }
        for source in reader.attached_cards(&card.id) {
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            threshold -= self
                .behavior(source)?
                .and_then(|behavior| behavior.aftermath.as_ref()?.host_neutralization_reduction)
                .map_or(0.0, |reduction| reduction.0);
            if let Some(development) = &source.aftermath_development
                && development.host_generation.0 == card.entry_generation as f64
            {
                threshold -= development.threshold_reduction.map_or(0.0, |n| n.0);
            }
        }
        Ok(js::max(0.0, threshold))
    }

    // ts: Engine.pumpAbilityPresence
    pub(crate) fn pump_ability_presence(&self) -> EngineResult<AbilityPresence> {
        let mut presence = AbilityPresence::default();
        for source in self.state.instances.values() {
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            let location = behavior.location.as_ref();
            let agenda = behavior.agenda.as_ref();
            let enhancement = behavior.enhancement.as_ref();
            let group = behavior.group.as_ref();
            let character = behavior.character.as_ref();
            let fleet = behavior.fleet.as_ref();
            presence.has_location_defense |= location
                .is_some_and(|l| l.controlled_fleet_military_on_defense.is_some())
                || agenda.is_some_and(|a| a.fleet_military_when_controller_targeted.is_some());
            presence.has_targeted_ability |=
                enhancement.is_some_and(|e| e.host_ability_when_faction_targeted.is_some());
            presence.has_new_aura |= group.is_some_and(|g| {
                g.counted_character_auras.is_some()
                    || g.psi_per_mark_aura.is_some()
                    || g.opposing_character_bonus_against_marked_supporter
                        .is_some()
            }) || enhancement
                .is_some_and(|e| e.character_trait_aura.is_some());
            presence.has_ready_aura |=
                (matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && character.is_some_and(|c| c.ready_character_ability_aura.is_some()))
                    || group.is_some_and(|g| {
                        g.character_ability_auras
                            .as_ref()
                            .is_some_and(|auras| !auras.is_empty())
                            || g.ability_aura.is_some()
                    })
                    || fleet.is_some_and(|f| f.ready_fleet_aura.is_some());
        }
        Ok(presence)
    }

    // ts: Engine.restoreFreeCharacterEntry
    fn restore_free_character_entry(&mut self) -> EngineResult<()> {
        let frame = self
            .state
            .free_character_entries
            .as_mut()
            .and_then(Vec::pop)
            .ok_or(EngineError::Invariant("Missing free entry continuation."))?;
        self.state.pending = frame.pending;
        self.state.active_seat = frame.active_seat;
        self.state.response_queue = frame.response_queue;
        self.state.response_index = frame.response_index;
        self.state.revealed_this_trigger = frame.revealed_this_trigger;
        self.state.acolyte_uses = frame.acolyte_uses;
        if self
            .state
            .free_character_entries
            .as_ref()
            .is_some_and(Vec::is_empty)
        {
            self.state.free_character_entries = None;
        }
        if frame.combat_search_valen == Some(true) {
            return self.advance_aftermath_round();
        }
        if let Some(id) = frame.after_conflict_id.as_deref()
            && self.state.conflicts.iter().any(|conflict| conflict.id == id)
        {
            self.continue_resolved_conflict(id)?;
        }
        Ok(())
    }

    // ts: Engine.withDiscardBatch
    /// Collect the discards `operation` makes and settle them together, then queue the
    /// discard responses their pre-discard origins allow.
    pub(crate) fn with_discard_batch<T>(
        &mut self,
        operation: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        if self.context.discard_batch.is_some() {
            return operation(self);
        }
        if self.context.command_checkpoint.is_none() {
            self.reconcile_discard_ledger()?;
        }
        // Capture pre-discard facts, so simultaneous departures retain their origins.
        let origins = self.discard_batch_origins()?;
        self.context.discard_batch = Some(Vec::new());
        let prior = self.context.discard_origins.replace(origins);
        let result = operation(self);
        let ids = self.context.discard_batch.take().unwrap_or_default();
        let origins = std::mem::replace(&mut self.context.discard_origins, prior);
        let result = result?;
        self.settle_discard_batch_with(&ids, origins.as_ref())?;
        Ok(result)
    }

    // ts: Engine.observeWorldConflicts
    /// Record each initiated conflict's target races while A World Gone Mad is due this turn.
    fn observe_world_conflicts(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        if !self.state.world_gone_mad.iter().flatten()
            .any(|entry| entry.settled != Some(true) && entry.due == turn)
        {
            return Ok(());
        }
        if self.state.pending.is_some() && !self.pending_kind_is("action") {
            return Ok(());
        }
        let mut observed = Vec::new();
        for (index, conflict) in self.state.conflicts.iter().enumerate() {
            if conflict.status != ConflictStateStatus::Initiated || conflict.world_target_races.is_some() {
                continue;
            }
            let mut races: Vec<String> = Vec::new();
            let include = |race: &str, races: &mut Vec<String>| -> EngineResult<()> {
                let mut add = |race: String| if !races.contains(&race) { races.push(race) };
                add(race.to_owned());
                for seat in active_factions(&self.state) {
                    if seat.race == race {
                        add(self.political_race(seat));
                    }
                }
                Ok(())
            };
            if let Some(race) = conflict.target_race.as_deref() {
                include(race, &mut races)?;
            }
            let target_id = conflict.target_card_id.as_deref().or(conflict.target_location_id.as_deref()).unwrap_or("");
            if let Some(target) = self.state.instances.get(target_id) {
                for race in self.reader().effective_loyalties(target, &*self.def(target)?)?.into_iter().flatten() {
                    if !race.is_empty() {
                        include(&race, &mut races)?;
                    }
                }
            } else if let Some(seat) = conflict.target_faction_seat.as_deref() {
                let race = self.political_race(faction(&self.state, seat)?);
                include(&race, &mut races)?;
            }
            observed.push((index, races));
        }
        for (index, races) in observed {
            if let Some(conflict) = self.state.conflicts.get_mut(index) {
                conflict.world_target_races = Some(races);
            }
        }
        Ok(())
    }

    /// The pump's guards before its loop: timing enhancements, settlement partners, promotion
    /// discards, sanctuaries and while-rotated actions.
    fn pump_preamble(&mut self) -> EngineResult<bool> {
        self.observe_world_conflicts()?;
        self.reconcile_continuity_cards()?;
        self.reconcile_service_attachments()?;
        self.reconcile_timing_enhancements()?;
        if self.prompt_missing_timing_designation()? {
            return Ok(true);
        }
        if self.prompt_settlement_partner()? {
            return Ok(true);
        }
        // Each card is read live, as TypeScript's loop over Object.values sees earlier removals.
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(source) = self.state.instances.get(&id) else { continue };
            let host_in_inner_circle = self
                .state
                .instances
                .get(source.attached_to.as_deref().unwrap_or_default())
                .is_some_and(|host| host.zone == ZoneName::InnerCircle);
            if host_in_inner_circle
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.discard_on_host_promotion == Some(true))
                })
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        self.reconcile_sanctuaries()?;
        self.reconcile_while_rotated_actions()?;
        if self.state.status != crate::model::Status::Finished {
            self.reconcile_provided_host_marks()?;
            if self.prompt_overwhelmed()? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.reconcileWhileRotatedActions
    /// Stop the lasting actions whose source left, changed entry, readied or was blanked.
    fn reconcile_while_rotated_actions(&mut self) -> EngineResult<()> {
        let mut stopped = Vec::new();
        for (index, action) in self.state.source_actions.iter().flatten().enumerate() {
            let boost = action.boost.as_ref();
            let rotating = boost.is_some_and(|boost| {
                boost.spec.while_rotated == Some(true) && boost.spec.assistant != Some(true)
            });
            if action.canceled
                || action.stopped == Some(true)
                || !(action.faction_attack_ward_race.is_some() || rotating)
            {
                continue;
            }
            let source = self.state.instances.get(&action.source_id);
            let pacification = boost.is_some_and(|boost| boost.spec.pacification.is_some());
            let ends = match source {
                None => true,
                Some(source) => {
                    source.entry_generation != action.generation
                        || !self.in_play(source)
                        || (action.faction_attack_ward_race.is_some()
                            || !action.preserved)
                            && (!source.rotated
                                || source.rotation_sequence != action.rotation_sequence)
                        || self.host_text_blanked(source)? && !pacification
                }
            };
            if ends {
                stopped.push((
                    index,
                    action.source_id.clone(),
                    boost.map(|boost| boost.id.clone()),
                ));
            }
        }
        for (index, source_id, boost_id) in stopped {
            if let Some(action) = self
                .state
                .source_actions
                .as_mut()
                .and_then(|actions| actions.get_mut(index))
            {
                action.stopped = Some(true);
            }
            if let Some(source) = self.state.instances.get_mut(&source_id)
                && source.sustained_ability.as_ref().map(|ability| ability.id.clone()) == boost_id
            {
                source.sustained_ability = None;
            }
        }
        Ok(())
    }

    // ts: Engine.conflictCanConquerLocation
    fn conflict_can_conquer_location(conflict: &ConflictState) -> EngineResult<bool> {
        if conflict.target_location_id.as_deref().is_none_or(str::is_empty) {
            return Ok(false);
        }
        Ok(conflict.war
            || conflict.recapture_source.is_some()
            || get_behavior(Some(&conflict.behavior_id))?
                .as_ref()
                .and_then(|behavior| behavior.conflict.as_ref())
                .and_then(|rule| rule.on_win.as_ref())
                .is_some_and(|ops| ops.iter().any(|op| op.op() == "captureConflictTargetLocation")))
    }

    // ts: Engine.queueConquestResponse
    pub(crate) fn queue_conquest_response(
        &mut self,
        kind: ConquestResponsesKind,
        actor: &str,
        location_id: &str,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let trigger = match kind {
            ConquestResponsesKind::ConquerLocation => ContingencyTrigger::ConquerLocation,
            ConquestResponsesKind::HostConquestThreat => ContingencyTrigger::HostConquestThreat,
        };
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !(source.face_down
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.contingency.as_ref().is_some_and(|contingency| contingency.trigger == trigger)
                })
                && match kind {
                    ConquestResponsesKind::ConquerLocation => source.controller_seat == actor,
                    ConquestResponsesKind::HostConquestThreat => source.attached_to.as_deref() == Some(location_id),
                })
            {
                continue;
            }
            let Some(host) = self.state.instances.get(source.attached_to.as_deref().unwrap_or("")) else {
                continue;
            };
            if self.in_play(host) {
                sources.push(InfluenceLossResponsesEntries {
                    id: source.id.clone(),
                    generation: source.entry_generation,
                    host_id: host.id.clone(),
                    host_generation: host.entry_generation,
                });
            }
        }
        if !sources.is_empty() {
            let location_generation = self.instance(location_id)?.entry_generation;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            self.state.conquest_responses.get_or_insert_with(Vec::new).push(ConquestResponses {
                id: format!("conquest-{serial}"),
                kind,
                actor: actor.to_owned(),
                location_id: location_id.to_owned(),
                location_generation,
                conflict_id: conflict_id.map(str::to_owned),
                sources,
                revealed: Vec::new(),
            });
        }
        Ok(())
    }

    // ts: Engine.conquestResponseLegal
    fn conquest_response_legal(&self, event: &ConquestResponses, entry: &InfluenceLossResponsesEntries) -> EngineResult<bool> {
        let (Some(source), Some(host)) = (self.state.instances.get(&entry.id), self.state.instances.get(&entry.host_id))
        else {
            return Ok(false);
        };
        let trigger = match event.kind {
            ConquestResponsesKind::ConquerLocation => ContingencyTrigger::ConquerLocation,
            ConquestResponsesKind::HostConquestThreat => ContingencyTrigger::HostConquestThreat,
        };
        if !self.reveal_affordable(source)?
            || !source.face_down
            || !self.in_play(source)
            || !self.in_play(host)
            || source.entry_generation != entry.generation
            || host.entry_generation != entry.host_generation
            || source.attached_to.as_deref() != Some(host.id.as_str())
            || self.host_text_blanked(source)?
            || !self.behavior(source)?.is_some_and(|behavior| {
                behavior.contingency.as_ref().is_some_and(|contingency| contingency.trigger == trigger)
            })
            || event.revealed.contains(&source.definition_id)
        {
            return Ok(false);
        }
        if event.kind == ConquestResponsesKind::ConquerLocation {
            return Ok(source.controller_seat == event.actor);
        }
        let conflict = self.state.conflicts.iter().find(|conflict| Some(&conflict.id) == event.conflict_id.as_ref());
        let location = self.state.instances.get(&event.location_id);
        Ok(match (location, conflict) {
            (Some(location), Some(conflict)) => {
                location.entry_generation == event.location_generation
                    && self.in_play(location)
                    && conflict.status == ConflictStateStatus::Initiated
                    && !conflict.face_down
                    && conflict.target_location_id.as_deref() == Some(host.id.as_str())
                    && Self::conflict_can_conquer_location(conflict)?
            }
            _ => false,
        })
    }

    // ts: Engine.promptConquestResponse
    /// Queue each new threat to a targeted location, then offer the queued conquest responses.
    pub(crate) fn prompt_conquest_response(&mut self) -> EngineResult<bool> {
        for index in 0..self.state.conflicts.len() {
            let conflict = super::helpers::at(&self.state.conflicts, index, "conflicts")?;
            let Some(key) = conflict.target_location_id.clone().filter(|id| !id.is_empty()) else {
                continue;
            };
            if conflict.face_down
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.conquest_threat_key.as_ref() == Some(&key)
            {
                continue;
            }
            super::helpers::at_mut(&mut self.state.conflicts, index, "conflicts")?.conquest_threat_key = Some(key.clone());
            let conflict = super::helpers::at(&self.state.conflicts, index, "conflicts")?;
            let conflict_id = conflict.id.clone();
            if let Some(location) = self.state.instances.get(&key)
                && self.in_play(location)
                && Self::conflict_can_conquer_location(conflict)?
            {
                let controller = location.controller_seat.clone();
                self.queue_conquest_response(
                    ConquestResponsesKind::HostConquestThreat,
                    &controller,
                    &key,
                    Some(&conflict_id),
                )?;
            }
        }
        while let Some(event) = self.state.conquest_responses.as_ref().and_then(|queue| queue.first()) {
            let Some(entry) = event.sources.first() else {
                if let Some(queue) = self.state.conquest_responses.as_mut() {
                    queue.remove(0);
                }
                continue;
            };
            if !self.conquest_response_legal(event, entry)? {
                if let Some(event) = self.state.conquest_responses.as_mut().and_then(|queue| queue.first_mut()) {
                    event.sources.remove(0);
                }
                continue;
            }
            if self.pending_flow() == Some("conquest-response") {
                return Ok(true);
            }
            let (event_id, source_id, generation) = (event.id.clone(), entry.id.clone(), entry.generation);
            if self.state.conquest_response_resume.is_none() {
                self.state.conquest_response_resume = Some(crate::model::Pending { pending: self.state.pending.clone() });
            }
            let source = self.instance(&source_id)?;
            let name = self.def(source)?.name.clone();
            let chooser = source.controller_seat.clone();
            let choice = self.choice(json!({
                "chooserSeat": chooser, "kind": "response", "optional": true, "visibility": "chooser",
                "prompt": format!("Reveal {name}?"), "publicPrompt": "A conquest response is available.",
                "options": [{"id":"decline","label":"Keep the contingency hidden"},{"id":"reveal","label":format!("Reveal {name}")}],
                "min": 1, "max": 1,
            }), literal(json!({"flow":"conquest-response","eventId":event_id,"sourceId":source_id,"generation":generation}))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        if let Some(resume) = self.state.conquest_response_resume.take() {
            self.state.pending = resume.pending;
        }
        Ok(false)
    }

    // ts: the `conquest-response` flow of Engine.resolveOption
    pub(crate) fn finish_conquest_response(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let changed = || Err(EngineError::Rejected("That conquest response changed.".to_owned()));
        let Some(event) = self.state.conquest_responses.as_ref().and_then(|queue| queue.first()) else {
            return changed();
        };
        let Some(entry) = event.sources.first() else {
            return changed();
        };
        if pending.resume.get("eventId").and_then(Value::as_str) != Some(event.id.as_str())
            || pending.resume.get("sourceId").and_then(Value::as_str) != Some(entry.id.as_str())
            || !self.conquest_response_legal(event, entry)?
            || self.instance(&entry.id)?.controller_seat != actor
        {
            return changed();
        }
        let source_id = entry.id.clone();
        let source = self.instance(&source_id)?;
        let definition_id = source.definition_id.clone();
        let effect = self
            .behavior(source)?
            .and_then(|behavior| behavior.contingency.clone())
            .ok_or(EngineError::Invariant("a conquest response contingency"))?;
        if option == "reveal" {
            if let Some(event) = self.state.conquest_responses.as_mut().and_then(|queue| queue.first_mut()) {
                event.revealed.push(definition_id);
            }
            self.agenda_round_reveal(&source_id, actor)?;
            self.instance_mut(&source_id)?.face_down = false;
            if effect.convert_to_host_military.is_some_and(|amount| js::truthy_number(amount.0)) {
                let source = self.instance_mut(&source_id)?;
                source.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
                source.converted_subtypes = Some(vec!["Location".to_owned()]);
            } else {
                let reward = effect.conquest_reward.ok_or(EngineError::Invariant("a conquest reward"))?;
                self.remove_instance(&source_id, ZoneName::Discard)?;
                let ops = [
                    literal(json!({"op":"gainInfluence","amount":reward.influence}))?,
                    literal(json!({"op":"drawCards","amount":reward.draw}))?,
                ];
                self.apply_ops(actor, &source_id, &ops, &[])?;
            }
        }
        if let Some(event) = self.state.conquest_responses.as_mut().and_then(|queue| queue.first_mut())
            && !event.sources.is_empty()
        {
            event.sources.remove(0);
        }
        self.prompt_conquest_response()?;
        Ok(())
    }

    /// The pump's "while rotated" check: stop a sustained ability whose source readied (without
    /// a preserved boost), was neutralized or left play.
    fn end_sustained_abilities(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(source) = self.state.instances.get(&id) else {
                continue;
            };
            let Some(ability) = source.sustained_ability.as_ref() else {
                continue;
            };
            if ability.spec.while_rotated != Some(true) {
                continue;
            }
            let preserved = self.state.source_actions.iter().flatten().any(|action| {
                action.boost.as_ref().is_some_and(|boost| boost.id == ability.id)
                    && action.preserved
                    && !action.canceled
            });
            // ts: Engine.leadersWorldTheoSustained
            let theo = source.neutralized && {
                let record = self.state.source_actions.iter().flatten().find(|record| {
                    record.source_id == source.id
                        && record.generation == source.entry_generation
                        && record.boost.as_ref().is_some_and(|boost| boost.id == ability.id)
                });
                self.reader().theo_action_neutralization_allowed(source, record.map(|record| record.id.as_str()))
            };
            if !source.rotated && !preserved || source.neutralized && !theo || !self.in_play(source) {
                self.stop_sustained_ability(&id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.stopSustainedAbility
    pub(crate) fn stop_sustained_ability(&mut self, source_id: &str) -> EngineResult<()> {
        let boost = self
            .state
            .instances
            .get(source_id)
            .and_then(|source| source.sustained_ability.as_ref())
            .map(|ability| ability.id.clone());
        let record = self
            .state
            .source_actions
            .iter_mut()
            .flatten()
            .find(|action| action.boost.as_ref().map(|b| &b.id) == boost.as_ref());
        let mut canceled = false;
        if let Some(record) = record {
            canceled = record.canceled;
            if !record.canceled {
                record.stopped = Some(true);
            }
        }
        if let Some(boost) = boost.filter(|id| !id.is_empty())
            && !canceled
        {
            for target in self.state.instances.values_mut() {
                target
                    .continuous
                    .retain(|modifier| modifier.sustain_action_id.as_ref() != Some(&boost));
            }
        }
        if let Some(source) = self.state.instances.get_mut(source_id) {
            source.sustained_ability = None;
        }
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            self.check_neutralization(&id)?;
        }
        Ok(())
    }

    // ts: Engine.reconcileTimingEnhancements with Engine.timingEnhancements
    pub(super) fn reconcile_timing_enhancements(&mut self) -> EngineResult<()> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|rule| rule.enhancement.is_some())
                && !self.host_text_blanked(source)?
            {
                sources.push(source.id.clone());
            }
        }
        for id in sources {
            let source = self.instance(&id)?;
            let behavior = self.behavior(source)?;
            let Some(effect) = behavior.as_deref().and_then(|rule| rule.enhancement.as_ref()) else {
                continue;
            };
            if effect.underground_resistance == Some(true)
                && let Some(host) = source.attached_to.as_deref().and_then(|host| self.state.instances.get(host))
            {
                let race = faction(&self.state, &host.controller_seat)?.race.clone();
                if self.loyal_to(host, Some(&race))? {
                    self.remove_instance(&id, ZoneName::Discard)?;
                    continue;
                }
            }
            if effect.propaganda == Some(true) {
                let card = self.instance(&id)?;
                let seat = self.faction_enhancement_targets(card)?.into_iter().next();
                if let Some(seat) = seat
                    && js::truthy_str(card.designated_race.as_deref())
                    && !self.propaganda_war_active(card, &seat)?
                {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            if effect.corporations_go_on == Some(true) {
                let seat = self.faction_enhancement_targets(self.instance(&id)?)?.into_iter().next();
                if let Some(seat) = seat {
                    let mut covered = false;
                    for card in self.state.instances.values() {
                        covered |= card.controller_seat == seat
                            && card.zone == ZoneName::Agenda
                            && self.def(card)?.name == "Defense in Depth";
                    }
                    if covered {
                        self.remove_instance(&id, ZoneName::Discard)?;
                    }
                }
            }
            if effect.personal_crusade == Some(true)
                && let Some(host) = self.state.instances.get(&id)
                    .and_then(|source| source.attached_to.as_deref())
                    .and_then(|host| self.state.instances.get(host))
            {
                let host = host.id.clone();
                self.return_personal_crusade(&host)?;
            }
        }
        Ok(())
    }

    // ts: Engine.returnPersonalCrusade
    pub(crate) fn return_personal_crusade(&mut self, host_id: &str) -> EngineResult<bool> {
        let host = self.instance(host_id)?;
        if !host.neutralized || !self.in_play(host) {
            return Ok(false);
        }
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host_id)
                && self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|rule| {
                    rule.enhancement.as_ref().is_some_and(|e| e.personal_crusade == Some(true))
                })
                && !self.host_text_blanked(source)?
            {
                sources.push(source.id.clone());
            }
        }
        if sources.is_empty() {
            return Ok(false);
        }
        for source in sources {
            self.return_timing_card_to_hand(&source)?;
        }
        self.return_timing_card_to_hand(host_id)?;
        Ok(true)
    }

    // ts: Engine.returnTimingCardToHand
    fn return_timing_card_to_hand(&mut self, id: &str) -> EngineResult<()> {
        for attachment in self.attached_descendants(id)? {
            self.remove_instance(&attachment, ZoneName::Discard)?;
        }
        let card = self.instance(id)?;
        let (owner, definition, generation) =
            (card.owner_seat.clone(), card.definition_id.clone(), card.entry_generation + 1);
        let fresh_id = self.make_instance(&owner, &definition, ZoneName::Hand)?;
        let mut fresh = self
            .state
            .instances
            .remove(&fresh_id)
            .ok_or(EngineError::Invariant("returnTimingCardToHand: the fresh card"))?;
        self.move_zone(id, ZoneName::Hand)?;
        fresh.id = id.to_owned();
        fresh.entry_generation = generation;
        fresh.face_down = true;
        *self.instance_mut(id)? = fresh;
        Ok(())
    }

    // ts: Engine.promptSettlementPartner
    /// Only a trust or partnership conflict without its partner prompts.
    pub(crate) fn prompt_settlement_partner(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("settlement-partner") || self.pending_kind_is("response") {
            return Ok(false);
        }
        let mut found = None;
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || conflict.face_down
                || js::truthy_str(conflict.settlement_partner.as_deref())
                || conflict.declaration_blanked_at_reveal == Some(true)
            {
                continue;
            }
            let settlement = get_behavior(Some(conflict.behavior_id.as_str()))?
                .and_then(|behavior| behavior.conflict.as_ref()?.settlement);
            if matches!(
                settlement,
                Some(ConflictBehaviorSettlement::Trust | ConflictBehaviorSettlement::Partnership)
            ) {
                found = Some(conflict.clone());
                break;
            }
        }
        let Some(conflict) = found else {
            return Ok(false);
        };
        let options: Vec<_> = self
            .settlement_partners(&conflict)
            .into_iter()
            .map(|id| serde_json::json!({"label": self.name(&id), "id": id}))
            .collect();
        if options.is_empty() {
            return Err(EngineError::Rejected("A distinct conflict partner is required.".to_owned()));
        }
        let mut partial = serde_json::json!({
            "chooserSeat": conflict.initiator_seat, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Designate another player as your conflict partner.",
            "publicPrompt": format!("{} is designating a conflict partner.", self.name(&conflict.initiator_seat)),
            "options": options, "min": 1, "max": 1,
        });
        if let (Some(source), Some(fields)) = (&conflict.card_instance_id, partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), source.clone().into());
        }
        let mut resume = serde_json::json!({
            "flow": "settlement-partner", "conflictId": conflict.id, "turn": self.state.turn,
        });
        let previous = serde_json::to_value(&self.state.pending)
            .map_err(|error| EngineError::Unrepresentable(format!("a pending choice: {error}")))?;
        if let Some(fields) = resume.as_object_mut() {
            if let Some(target) = &conflict.target_faction_seat {
                fields.insert("target".to_owned(), target.clone().into());
            }
            fields.insert("previous".to_owned(), previous);
        }
        let choice = self.choice(partial, literal(resume)?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.settlementPartners
    fn settlement_partners(&self, conflict: &ConflictState) -> Vec<String> {
        active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .filter(|id| {
                *id != conflict.initiator_seat && Some(id) != conflict.target_faction_seat.as_ref()
            })
            .collect()
    }

    // ts: Engine.finishSettlementPartner
    pub(super) fn finish_settlement_partner(
        &mut self,
        actor: &str,
        id: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let read = |key: &str| pending.resume.get(key);
        let conflict_id = read("conflictId").and_then(Value::as_str);
        let index = self.state.conflicts.iter().position(|c| {
            Some(c.id.as_str()) == conflict_id
                && c.status == ConflictStateStatus::Initiated
                && c.initiator_seat == actor
                && !js::truthy_str(c.settlement_partner.as_deref())
                && c.target_faction_seat.as_deref() == read("target").and_then(Value::as_str)
                && read("turn").and_then(Value::as_i64) == Some(self.state.turn)
                && self.settlement_partners(c).iter().any(|seat| seat == id)
        });
        let Some(conflict) = index.and_then(|index| self.state.conflicts.get_mut(index)) else {
            return Err(EngineError::Rejected("That partner changed.".to_owned()));
        };
        conflict.settlement_partner = Some(id.to_owned());
        let summary = format!("{} designates {} as conflict partner.", self.name(actor), self.name(id));
        self.log("public", &summary, None)?;
        if read("afterReveal").is_some_and(|flag| flag.as_bool() == Some(true)) {
            return self.complete_verdict_reveal();
        }
        self.state.pending = match read("previous") {
            Some(previous) if !previous.is_null() => Some(literal(previous.clone())?),
            _ => None,
        };
        Ok(())
    }

    // ts: Engine.lossResponseCandidates
    fn loss_response_candidates(&self, event: &crate::model::InfluenceLossResponses) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for entry in &event.entries {
            let Some(card) = self.state.instances.get(&entry.id) else { continue };
            let Some(host) = self.contingency_host_live(card) else { continue };
            if self.reveal_affordable(card)?
                && host.uncontrolled_global != Some(true)
                && host.id == entry.host_id
                && host.entry_generation == entry.host_generation
                && card.entry_generation == entry.generation
                && card.face_down
                && card.controller_seat == event.seat_id
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.and_then(|b| b.contingency.as_ref().map(|c| c.trigger))
                    == Some(ContingencyTrigger::LoseInfluenceNotYourAction)
                && !event.revealed.contains(&card.definition_id)
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.promptInfluenceLossResponse
    pub(super) fn prompt_influence_loss_response(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("influence-loss-response") {
            return Ok(true);
        }
        while let Some(event) = self.state.influence_loss_responses.as_ref().and_then(|queue| queue.first()).cloned() {
            let cards: Vec<(String, i64, String)> = self.loss_response_candidates(&event)?.into_iter()
                .map(|card| Ok((card.id.clone(), card.entry_generation, self.def(card)?.name.clone())))
                .collect::<EngineResult<_>>()?;
            if cards.is_empty() {
                if let Some(queue) = self.state.influence_loss_responses.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            if self.state.influence_loss_resume.is_none() {
                self.state.influence_loss_resume = Some(crate::model::InfluenceLossResume {
                    pending: self.state.pending.clone(),
                    active_seat: self.state.active_seat.clone(),
                    refresh_action: None,
                });
            }
            let mut options = vec![json!({"id": "decline", "label": "Decline to reveal"})];
            let mut entries = serde_json::Map::new();
            for (id, generation, name) in &cards {
                options.push(json!({"id": id, "label": format!("Reveal {name}")}));
                entries.insert(id.clone(), json!(generation));
            }
            let mut partial = json!({
                "chooserSeat": event.seat_id, "kind": "response", "optional": true, "visibility": "chooser",
                "prompt": "You lost influence outside your action. Reveal a contingency?",
                "publicPrompt": format!("{} may respond to influence loss.", self.name(&event.seat_id)),
                "options": options, "min": 1, "max": 1,
            });
            // ts: Engine.singleQuestionSource
            if let [(id, _, _)] = cards.as_slice()
                && let Some(fields) = partial.as_object_mut()
            {
                fields.insert("questionSourceId".to_owned(), json!(id));
            }
            let resume = literal(json!({"flow": "influence-loss-response", "eventId": event.id, "entries": entries}))?;
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        if let Some(resume) = self.state.influence_loss_resume.take() {
            self.state.pending = resume.pending;
            self.state.active_seat = resume.active_seat;
            if resume.refresh_action == Some(true) && self.pending_flow() == Some("action") {
                let mercenary = self.state.substep == "mercenary";
                self.prompt_action(mercenary)?;
            }
        }
        Ok(false)
    }

    // ts: Engine.finishInfluenceLossResponse
    pub(super) fn finish_influence_loss_response(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let event = self.state.influence_loss_responses.as_ref().and_then(|queue| queue.first()).cloned()
            .filter(|event| pending.resume.get("eventId").and_then(Value::as_str) == Some(event.id.as_str())
                && event.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected("That influence-loss occurrence changed.".to_owned()))?;
        if option == "decline" {
            if let Some(queue) = self.state.influence_loss_responses.as_mut() {
                queue.remove(0);
            }
        } else {
            let entry = pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            let source = self.loss_response_candidates(&event)?.into_iter()
                .find(|card| card.id == option && Some(card.entry_generation) == entry)
                .ok_or_else(|| EngineError::Rejected("That response source or host changed.".to_owned()))?;
            let definition_id = source.definition_id.clone();
            let ops = self.behavior(source)?.and_then(|b| b.contingency.as_ref().map(|c| c.ops.clone()))
                .ok_or(EngineError::Invariant("finishInfluenceLossResponse: a contingency"))?;
            if let Some(event) = self.state.influence_loss_responses.as_mut().and_then(|queue| queue.first_mut()) {
                event.revealed.push(definition_id);
            }
            if let Some(resume) = self.state.influence_loss_resume.as_mut() {
                resume.refresh_action = Some(true);
            }
            self.agenda_round_reveal(option, actor)?;
            self.instance_mut(option)?.face_down = false;
            self.remove_instance(option, ZoneName::Discard)?;
            self.instance_mut(option)?.attached_to = None;
            self.apply_ops(actor, option, &ops, &[])?;
            let name = self.def(self.instance(option)?)?.name.clone();
            self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        }
        self.prompt_influence_loss_response()?;
        Ok(())
    }

    // ts: Engine.promptResolutionService
    pub(super) fn prompt_resolution_service(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("resolution-service") || self.state.phase != PhaseName::Resolution {
            return Ok(false);
        }
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            let kind = self.behavior(source)?
                .and_then(|behavior| behavior.aftermath.as_ref().map(|aftermath| serde_json::to_value(aftermath.recovery_service)))
                .transpose()
                .map_err(|_| EngineError::Invariant("promptResolutionService: a recovery service"))?;
            let kind = kind.as_ref().and_then(Value::as_str).unwrap_or_default().to_owned();
            if kind != "refusal" && kind != "reparations" || !self.in_play(source) || source.face_down {
                continue;
            }
            if source.recovery_data.is_none() {
                self.instance_mut(&id)?.recovery_data = Some(Box::new(literal(json!({}))?));
            }
            let source = self.instance(&id)?;
            let count = i64::try_from(self.state.operations.len())
                .map_err(|_| EngineError::Invariant("promptResolutionService: the operation count"))?;
            if kind == "reparations" {
                let start = source.recovery_data.as_ref().and_then(|data| data.after_operation_index).unwrap_or(count);
                if self.host_text_blanked(source)? {
                    if let Some(data) = self.instance_mut(&id)?.recovery_data.as_mut() {
                        data.after_operation_index = Some(count);
                    }
                    continue;
                }
                let target = self.faction_enhancement_targets(source)?.into_iter().next();
                let start = usize::try_from(start).unwrap_or(0);
                let found = self.state.operations.iter().enumerate().skip(start).find(|(_, op)| {
                    op.kind == crate::model::OperationKind::GainInfluence
                        && !op.reversed
                        && op.amount >= 2
                        && Some(&op.seat_id) == target.as_ref()
                        && op.effect_turn == Some(self.state.turn)
                        && op.effect_phase == Some(PhaseName::Resolution)
                }).map(|(index, op)| (index, op.id.clone()));
                let after = match found.as_ref() {
                    Some((index, _)) => i64::try_from(index + 1)
                        .map_err(|_| EngineError::Invariant("promptResolutionService: the operation index"))?,
                    None => count,
                };
                if let Some(data) = self.instance_mut(&id)?.recovery_data.as_mut() {
                    data.after_operation_index = Some(after);
                }
                let Some((_, operation)) = found else { continue };
                let mut extra = serde_json::Map::new();
                extra.insert("operationId".to_owned(), json!(operation));
                if let Some(target) = target {
                    extra.insert("targetSeat".to_owned(), json!(target));
                }
                let options = vec![json!({"id": "use", "label": "Discard Reparations and transfer one influence"})];
                self.prompt_resolution_reaction(&id, &kind, options, extra)?;
                return Ok(true);
            }
            if self.host_text_blanked(source)?
                || source.recovery_data.as_ref().is_some_and(|data| data.turn == Some(self.state.turn))
            {
                continue;
            }
            let turn = self.state.turn;
            let conflict = self.state.conflicts.iter().find(|c| {
                c.status == ConflictStateStatus::Resolved
                    && c.resolved_turn.or(c.initiated_turn).or(c.declared_turn).unwrap_or(turn) == turn
                    && c.won == Some(true)
                    && c.initiator_seat == source.controller_seat
                    && c.card_instance_id.as_deref().is_some_and(|card| !card.is_empty())
                    && source.effect_counters.as_ref()
                        .and_then(|counters| counters.get(&format!("refusal:{}", c.id)))
                        .is_none_or(|n| *n == 0)
            }).map(|c| c.id.clone());
            let Some(conflict) = conflict else { continue };
            self.instance_mut(&id)?.effect_counters.get_or_insert_default().insert(format!("refusal:{conflict}"), 1)?;
            let controller = self.instance(&id)?.controller_seat.clone();
            let mut options = Vec::new();
            let mut entries = serde_json::Map::new();
            for card in self.refusal_victims(&controller)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            if options.is_empty() {
                continue;
            }
            let mut extra = serde_json::Map::new();
            extra.insert("conflictId".to_owned(), json!(conflict));
            extra.insert("entries".to_owned(), Value::Object(entries));
            self.prompt_resolution_reaction(&id, &kind, options, extra)?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.refusalVictims
    fn refusal_victims(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let mut victims = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == crate::model::CardType::Character
                && Some(card.id.as_str()) != ambassador
            {
                victims.push(card);
            }
        }
        Ok(victims)
    }

    // ts: Engine.promptResolutionReaction
    fn prompt_resolution_reaction(
        &mut self, source_id: &str, kind: &str, options: Vec<Value>, extra: serde_json::Map<String, Value>,
    ) -> EngineResult<()> {
        let prior = self.state.pending.take();
        let source = self.instance(source_id)?;
        let controller = source.controller_seat.clone();
        let generation = source.entry_generation;
        let name = self.def(source)?.name.clone();
        let mut all = vec![json!({"id": "decline", "label": "Decline"})];
        all.extend(options);
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("resolution-service"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("priorPending".to_owned(), json!(prior));
        resume.extend(extra);
        let prompt = if kind == "refusal" {
            "Discard an Inner Circle character to prevent victory checks this turn?"
        } else {
            "Discard Reparations to transfer one influence?"
        };
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": controller, "kind": "list", "optional": false,
            "visibility": "public", "prompt": prompt,
            "publicPrompt": format!("{} is resolving {name}.", self.name(&controller)),
            "options": all, "min": 1, "max": 1,
        }), literal(Value::Object(resume))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishResolutionService
    pub(super) fn finish_resolution_service(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_id = text("sourceId");
        let live = match self.state.instances.get(&source_id) {
            Some(source) => resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && source.controller_seat == actor && self.in_play(source) && !self.host_text_blanked(source)?,
            None => false,
        };
        if !live {
            return Err(EngineError::Rejected("The aftermath entry changed.".to_owned()));
        }
        if option != "decline" {
            if text("kind") == "reparations" {
                let operation = text("operationId");
                if !self.state.operations.iter().any(|o| {
                    o.id == operation && o.kind == crate::model::OperationKind::GainInfluence && !o.reversed && o.amount >= 2
                }) {
                    return Err(EngineError::Rejected("The influence gain changed.".to_owned()));
                }
                self.remove_instance(&source_id, ZoneName::Discard)?;
                if self.instance(&source_id)?.zone == ZoneName::Discard {
                    let donor = text("targetSeat");
                    // transferInfluence returns its error instead of throwing; the answer ignores it.
                    if faction(&self.state, &donor)?.influence_rating as f64 - 1.0 >= 3.0 {
                        self.transfer_rating(&donor, actor, 1.0, None)?;
                    }
                }
            } else {
                let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
                let found = self.refusal_victims(actor)?.iter()
                    .any(|card| card.id == option && Some(card.entry_generation) == entry);
                let source = self.instance(&source_id)?;
                if !found || source.recovery_data.as_ref().is_some_and(|data| data.turn == Some(self.state.turn)) {
                    return Err(EngineError::Rejected("That sacrifice is unavailable.".to_owned()));
                }
                self.remove_instance(option, ZoneName::Discard)?;
                if !self.in_play(self.instance(option)?) {
                    self.instance_mut(&source_id)?.recovery_data =
                        Some(Box::new(literal(json!({"turn": self.state.turn}))?));
                    let rule = literal(json!({"op": "turnRule", "kind": "no-victory-checks"}))?;
                    self.apply_ops(actor, &source_id, &[rule], &[])?;
                    let next = crate::model::JsNumber((self.state.turn + 1) as f64);
                    self.state.shadow_war_bans.get_or_insert_default().push(next);
                }
            }
        }
        self.state.pending = literal(resume.get("priorPending").cloned().unwrap_or(Value::Null))?;
        Ok(())
    }

    /// One pass of the pump loop up to the pending-choice check. `Ok(true)` stops the pump.
    // ts: Engine.continueGroupReadying
    pub(super) fn continue_group_readying(&mut self) -> EngineResult<()> {
        loop {
            if self.state.pending.is_some() {
                break;
            }
            let Some(queue) = self.state.group_ready_queue.as_mut() else {
                return Ok(());
            };
            if queue.turn != self.state.turn || !self.state.instances.contains_key(&queue.source_id) {
                self.state.group_ready_queue = None;
                return Ok(());
            }
            if queue.entries.is_empty() {
                break;
            }
            let entry = queue.entries.remove(0);
            let (actor, source) = (queue.actor.clone(), queue.source_id.clone());
            let spec: crate::model::ReadyActionSpec =
                literal(serde_json::json!({"preserve": false, "own": true}))?;
            if let Some(target) = self.state.instances.get(&entry.id)
                && target.entry_generation == entry.generation
                && self.ready_target_legal(&actor, &spec, target)?
            {
                self.begin_ready_action(&actor, &source, &entry.id, &spec)?;
            }
        }
        if self.state.group_ready_queue.as_ref().is_some_and(|queue| queue.entries.is_empty()) {
            self.state.group_ready_queue = None;
        }
        Ok(())
    }

    fn pump_pass(&mut self) -> EngineResult<bool> {
        if self.prompt_overwhelmed()? || self.prompt_settlement_partner()? {
            return Ok(true);
        }
        if self.prompt_corps_sponsor_income()? {
            return Ok(true);
        }
        for card in self.state.instances.values_mut() {
            if !card.neutralized && card.location_character_healing_generation.is_some() {
                card.location_character_healing_generation = None;
                card.location_healing_grants = None;
            }
        }
        if self.prompt_consumed_by_shadows()? {
            return Ok(true);
        }
        // ts: promptConditionPayment, promptFleetCopyReturn
        if self.prompt_condition_payment()? {
            return Ok(true);
        }
        if self.prompt_fleet_copy_return()? {
            return Ok(true);
        }
        self.reconcile_diplomatic_ratings()?;
        if self.state.group_ready_queue.is_some() && self.state.pending.is_none() {
            self.continue_group_readying()?;
            if self.state.pending.is_some() {
                return Ok(true);
            }
        }
        let continuing = self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some();
        if !continuing && self.state.attack_damage_batch.is_none() && self.prompt_resolution_service()? {
            return Ok(true);
        }
        if !continuing && self.prompt_influence_loss_response()? {
            return Ok(true);
        }
        self.prompt_verdict_tension()?;
        self.pump_board_reconciles()?;
        // A First One location prompt waits for its seat unless the answer is determined.
        if let Some(pending) = self
            .state
            .pending
            .as_ref()
            .filter(|pending| pending.flow() == Some("elder-location-rotate"))
        {
            let Some(auto) = self.auto_option(pending)? else {
                return Ok(true);
            };
            let Some(pending) = self.state.pending.take() else {
                return Err(EngineError::Invariant("pump: the pending choice vanished"));
            };
            let chooser = pending.chooser_seat.clone();
            self.resolve_option(&chooser, pending, &[auto])?;
            return Ok(false);
        }
        self.prompt_conquest_response()?;
        if let Some(pending) = self
            .state
            .pending
            .as_ref()
            .filter(|pending| pending.flow() == Some("conquest-response"))
        {
            let Some(auto) = self.auto_option(pending)? else {
                return Ok(true);
            };
            let Some(pending) = self.state.pending.take() else {
                return Err(EngineError::Invariant("pump: the pending choice vanished"));
            };
            let chooser = pending.chooser_seat.clone();
            self.resolve_option(&chooser, pending, &[auto])?;
            return Ok(false);
        }
        if self.state.attack_damage_batch.is_none() && !continuing {
            // ts: promptCharacterSearch, promptPromotionReaction, promptCharacterReaction
            if self.state.character_search_resume.is_some()
                || self.state.promotion_reaction_resume.is_some()
                || self.state.character_reaction_resume.is_some()
            {
                return Ok(true);
            }
            if self.prompt_character_search(false)? {
                return Ok(true);
            }
            if self.prompt_corporate_promotion()? {
                return Ok(true);
            }
            if self.prompt_character_reaction()? {
                return Ok(true);
            }
        }
        if self.prompt_zathras_return()? {
            return Ok(true);
        }
        if self.prompt_juphar_draw()? || self.prompt_zathras_entry_transfer()? || self.prompt_entry_mark_purge()? {
            return Ok(true);
        }
        self.record_babylon_milestone()?;
        self.pump_rating_reconciles()?;
        self.pump_discard_reconciles()?;
        Ok(false)
    }

    /// `reconcileFleetAttackMarks`, `reconcileMarkBoundCharacters`, `reconcileSpecialistDemotions`
    /// and `observeMarkedCardPlays`.
    fn pump_board_reconciles(&mut self) -> EngineResult<()> {
        self.reconcile_fleet_attack_marks()?;
        self.reconcile_mark_bound_characters()?;
        // ts: Engine.reconcileSpecialistDemotions; each card is tested when the loop reaches it.
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(source) = self.state.instances.get(&id) else { continue };
            if source.zone == ZoneName::InnerCircle
                && faction(&self.state, &source.controller_seat)?
                    .ambassador_instance_id
                    .as_deref()
                    != Some(source.id.as_str())
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.demote_above_unrest_one == Some(true))
                })
                && faction(&self.state, &source.controller_seat)?.unrest > 1
            {
                self.move_zone(&id, ZoneName::Support)?;
            }
        }
        self.observe_marked_card_plays()
    }

    // ts: Engine.reconcileMarkBoundCharacters
    pub(super) fn reconcile_mark_bound_characters(&mut self) -> EngineResult<()> {
        // Its first batch: Krantz discards his side's
        // Zathras family.
        self.with_discard_batch(|engine| {
            let ids: Vec<String> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let Some(source) = engine.state.instances.get(&id) else {
                    continue;
                };
                if !engine.in_play(source)
                    || !engine.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.condition_character.as_ref())
                            .and_then(|kind| serde_json::to_value(kind).ok())
                            .is_some_and(|kind| kind == "krantz")
                    })
                    || engine.host_text_blanked(source)?
                {
                    continue;
                }
                let mut family = Vec::new();
                for target in controlled(&engine.state.instances, &source.controller_seat) {
                    if engine.in_play(target)
                        && super::event_costs::is_zathras_family_card(&*engine.def(target)?)?
                    {
                        family.push(target.id.clone());
                    }
                }
                for target in family {
                    engine.remove_instance(&target, ZoneName::Discard)?;
                }
            }
            Ok(())
        })?;
        // ts: Engine.reconcileMarkBoundCharacters, its second batch: a character whose controller's
        // faction holds one of its `discardWithFactionMarks` marks is discarded (Techno-mage).
        self.with_discard_batch(|engine| {
            let ids: Vec<String> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let Some(source) = engine.state.instances.get(&id) else {
                    continue;
                };
                if !engine.in_play(source) {
                    continue;
                }
                let Some(marks) = engine.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.discard_with_faction_marks.clone())
                }) else {
                    continue;
                };
                if engine.host_text_blanked(source)? {
                    continue;
                }
                let seat = faction(&engine.state, &source.controller_seat)?;
                let mut marked = false;
                for mark in marks {
                    if engine.faction_mark_total(seat, mark)? > 0.0 {
                        marked = true;
                        break;
                    }
                }
                if marked {
                    engine.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })
    }

    // ts: Engine.reconcileFleetLeaderEligibility
    /// Only a leader its fleet no longer allows is changed.
    // ts: Engine.reconcileFleetLeaderEligibility
    pub(super) fn reconcile_fleet_leader_eligibility(&mut self) -> EngineResult<()> {
        let leaders: Vec<String> = self.state.instances.keys().cloned().collect();
        for leader_id in leaders {
            let led: Vec<String> = led_fleet_ids(&self.state, self.instance(&leader_id)?)
                .into_iter().map(str::to_owned).collect();
            for id in led {
                let Some(fleet) = self.state.instances.get(&id) else { continue };
                let leader = self.instance(&leader_id)?;
                if !self.in_play(fleet) || self.fleet_leader_allowed(leader, fleet)? {
                    continue;
                }
                let generation = leader.entry_generation;
                for action in self.state.source_actions.iter_mut().flatten() {
                    if action.source_id == leader_id && action.generation == generation
                        && action.leading_fleet_id.as_deref() == Some(id.as_str())
                    {
                        action.stopped = Some(true);
                    }
                }
                let leader = self.instance_mut(&leader_id)?;
                if leader.leader_of.as_deref() == Some(id.as_str()) {
                    leader.leader_of = None;
                }
                if let Some(others) = leader.additional_leader_of.as_mut() {
                    others.retain(|other| *other != id);
                }
                self.check_neutralization(&id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.fleetLeaderAllowed
    pub(crate) fn fleet_leader_allowed(
        &self,
        leader: &CardInstance,
        fleet: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.host_text_blanked(leader)?
            && let Some(behavior) = self.behavior(leader)?
            && let Some(character) = behavior.character.as_ref()
        {
            if let Some(race) = character
                .lead_only_fleet_race
                .as_deref()
                .filter(|race| !race.is_empty())
                && !self.loyal_to(fleet, Some(race))?
            {
                return Ok(false);
            }
            let name = self.def(fleet)?.name.to_lowercase();
            if character
                .cannot_lead_fleet_names
                .iter()
                .flatten()
                .any(|barred| barred.to_lowercase() == name)
            {
                return Ok(false);
            }
        }
        if self.host_text_blanked(fleet)? {
            return Ok(true);
        }
        let behavior = self.behavior(fleet)?;
        let Some(spec) = behavior.as_ref().and_then(|b| b.fleet.as_ref()) else {
            return Ok(true);
        };
        if spec.cannot_be_led == Some(true) {
            return Ok(false);
        }
        if let Some(race) = spec.leader_race.as_deref().filter(|race| !race.is_empty())
            && !self.loyal_to(leader, Some(race))?
        {
            return Ok(false);
        }
        if spec.leader_must_be_teep != Some(true) {
            return Ok(true);
        }
        let definition = self.def(leader)?;
        let psi = self
            .reader()
            .pre_damage_ability(leader, &definition, AbilityName::Psi, &[])?;
        Ok(psi > 0.0)
    }

    // ts: Engine.reconcileAmbassadorCharacterRequirements
    pub(crate) fn reconcile_ambassador_character_requirements(&mut self) -> EngineResult<()> {
        self.with_discard_batch(|engine| {
            let ids: Vec<_> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let card = engine.instance(&id)?;
                let behavior = engine.behavior(card)?;
                let race = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.character.as_ref())
                    .and_then(|character| character.require_ambassador_race_in_play.as_deref())
                    .filter(|race| !race.is_empty());
                let Some(race) = race else { continue };
                if !engine.in_play(card) || engine.host_text_blanked(card)? {
                    continue;
                }
                let seat = faction(&engine.state, &card.controller_seat)?;
                if let Some(ambassador) = engine.ambassador_card(seat)
                    && engine.loyal_to(ambassador, Some(race))?
                {
                    continue;
                }
                engine.remove_instance(&id, ZoneName::Discard)?;
            }
            Ok(())
        })
    }

    // ts: Engine.reconcileReplacementTreatments
    pub(crate) fn reconcile_replacement_treatments(&mut self) -> EngineResult<()> {
        use crate::model::CardType;

        const PENDING: &str = "factionMarkTreatmentPending";

        let source_ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for source_id in source_ids {
            let source = self.instance(&source_id)?;
            let mark = self.behavior(source)?.and_then(|behavior| {
                behavior.character.as_ref()?.entry_purge_faction_mark
            });
            let Some(mark) = mark else { continue };
            if source.effect_counters.as_ref().and_then(|counters| counters.get(PENDING))
                != Some(&source.entry_generation)
                || !self.in_play(source)
                || self.host_text_blanked(source)?
            {
                continue;
            }

            let actor = source.controller_seat.clone();
            if let Some(counters) = self.instance_mut(&source_id)?.effect_counters.as_mut() {
                counters.remove(PENDING);
            }
            let mut holders = Vec::new();
            for card in controlled(&self.state.instances, &actor) {
                if self.in_play(card)
                    && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location)
                {
                    holders.push(card.id.clone());
                }
            }

            let mut purged = 0.0;
            let mut physical_purged = 0.0;
            for holder_id in holders {
                let holder = self.instance(&holder_id)?;
                let before = self.mark_total(holder, mark)?;
                let physical_before = self.raw_mark_total(holder, mark)?;
                if !js::truthy_number(before) || self.purge_mark_blocked(mark)? {
                    continue;
                }
                let actor = self.instance(&source_id)?.controller_seat.clone();
                let op = literal(json!({
                    "op": "purgeMark",
                    "mark": mark,
                    "amount": safe_integer(before, "replacement treatment purge")?,
                    "upTo": true,
                }))?;
                self.apply_ops(&actor, &source_id, &[op], std::slice::from_ref(&holder_id))?;
                let holder = self.instance(&holder_id)?;
                purged += js::max(0.0, before - self.mark_total(holder, mark)?);
                physical_purged += js::max(0.0, physical_before - self.raw_mark_total(holder, mark)?);
            }

            if js::truthy_number(purged) {
                let actor = self.instance(&source_id)?.controller_seat.clone();
                let elder = if mark == MarkName::Shadow { "loseShadowInfluence" } else { "loseVorlonInfluence" };
                let ops = [
                    literal(json!({ "op": elder, "amount": purged }))?,
                    literal(json!({
                        "op": "continuousAbility",
                        "ability": "diplomacy",
                        "amount": safe_integer(physical_purged, "replacement treatment Diplomacy")?,
                        "until": "permanent",
                    }))?,
                ];
                self.apply_ops(&actor, &source_id, &ops, std::slice::from_ref(&source_id))?;
            }

            self.with_discard_batch(|engine| {
                let actor = engine.instance(&source_id)?.controller_seat.clone();
                let mut removed = Vec::new();
                for card in controlled(&engine.state.instances, &actor) {
                    if engine.in_play(card)
                        && (engine.def(card)?.printed_marks.get(mark).unwrap_or(0) > 0
                            || engine.definition_played_mark(engine.content.definition(&card.definition_id), mark)?)
                    {
                        removed.push(card.id.clone());
                    }
                }
                for id in removed {
                    engine.remove_instance(&id, ZoneName::Removed)?;
                }
                Ok(())
            })?;
        }

        let source_ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for source_id in source_ids {
            let source = self.instance(&source_id)?;
            if source.replacement_treatment_pending != Some(true)
                || !self.in_play(source)
                || self.host_text_blanked(source)?
            {
                continue;
            }

            let rotate = !source.rotated;
            self.instance_mut(&source_id)?.replacement_treatment_pending = None;
            if rotate {
                self.mark_rotated(&source_id)?;
            }
            let actor = self.instance(&source_id)?.controller_seat.clone();
            let op = literal(json!({ "op": "neutralizeTarget" }))?;
            self.apply_ops(&actor, &source_id, &[op], std::slice::from_ref(&source_id))?;
        }
        Ok(())
    }

    // ts: Engine.reconcileAgendaPolicies
    fn reconcile_agenda_policies(&mut self) -> EngineResult<()> {
        let seats: Vec<String> = active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat_id in seats {
            let seat = faction(&self.state, &seat_id)?;
            if !self
                .active_agenda(seat)?
                .is_some_and(|agenda| agenda.discard_psi_corps == Some(true))
            {
                continue;
            }
            let ambassador = seat.ambassador_instance_id.clone();
            let cards: Vec<String> = controlled(&self.state.instances, &seat_id)
                .map(|card| card.id.clone())
                .collect();
            for id in cards {
                let discard = self.state.instances.get(&id).map_or(Ok(false), |card| {
                    Ok::<_, EngineError>(
                        self.in_play(card)
                            && ambassador.as_deref() != Some(id.as_str())
                            && self.instance_psi_corps(card)?,
                    )
                })?;
                if discard {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
        }
        Ok(())
    }

    /// The rating and policy reconciles in the middle of the pump loop.
    fn pump_rating_reconciles(&mut self) -> EngineResult<()> {
        self.reconcile_drakh_enhancement_custody()?;
        self.reconcile_ambassador_character_requirements()?;
        self.reconcile_replacement_treatments()?;
        self.reconcile_ongoing_promotions()?;
        self.reconcile_resolution_psi_departure()?;
        self.reconcile_fleet_leader_eligibility()?;
        self.reconcile_agenda_policies()?;
        self.reconcile_direct_rating()?;
        // ts: Engine.reconcileParticipantBonuses, unforced and forced
        let policies = self.active_participant_policies().iter().any(|policy| {
            serde_json::to_value(policy.kind).is_ok_and(|kind| {
                matches!(
                    kind.as_str(),
                    Some("leadership-risk" | "racial-fleet-bonus" | "abyss")
                )
            })
        });
        if policies {
            self.check_in_play_neutralization()?;
        }
        let mut force = self.state.zathras_effects.iter().flatten().any(|effect| {
            serde_json::to_value(effect.kind).is_ok_and(|kind| kind == "restore-text")
        });
        if !force {
            for source in self.state.instances.values() {
                if self.behavior(source)?.is_some_and(|b| {
                    b.group
                        .as_ref()
                        .is_some_and(|g| g.family_zathras == Some(true))
                }) {
                    force = true;
                    break;
                }
            }
        }
        if force {
            self.check_in_play_neutralization()?;
        }
        Ok(())
    }

    pub(super) fn check_in_play_neutralization(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| self.in_play(card))
            .map(|card| card.id.clone())
            .collect();
        for id in ids {
            self.check_neutralization(&id)?;
        }
        Ok(())
    }

    fn pump_neutralized_location_removals(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance(&id)?;
            if !self.in_play(card) || !card.neutralized || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|behavior| {
                    behavior.location.as_ref().is_some_and(|effect| effect.remove_when_neutralized == Some(true))
                })
            {
                continue;
            }
            let identity = self.def(card)?.identity_key.clone();
            if !self.state.banned_identity_keys.contains(&identity) {
                self.state.banned_identity_keys.push(identity);
            }
            self.remove_instance(&id, ZoneName::Removed)?;
        }
        Ok(())
    }

    fn pump_target_unrest_discards(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let limit = self.behavior(source)?.and_then(|behavior| {
                behavior.enhancement.as_ref().and_then(|effect| effect.discard_at_target_unrest_at_most)
            });
            if let Some(limit) = limit {
                for seat in self.faction_enhancement_targets(source)? {
                    if faction(&self.state, &seat)?.unrest as f64 <= limit.0 {
                        self.remove_instance(&id, ZoneName::Discard)?;
                        break;
                    }
                }
            }
            let source = self.instance(&id)?;
            let lock = self.behavior(source)?.and_then(|behavior| {
                behavior.enhancement.as_ref().and_then(|effect| effect.block_fleet_repair.as_ref())
                    .map(|lock| lock.discard_at_loyal_locations.0)
            });
            if let Some(threshold) = lock
                && self.in_play(source)
                && self.dwindling_resources_should_discard(source, threshold)?
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: the discardIfFactionMarks loop of Engine.pump
    fn pump_faction_mark_discards(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) {
                continue;
            }
            let Some(marks) = self.behavior(source)?.and_then(|behavior| {
                behavior.enhancement.as_ref().and_then(|effect| effect.discard_if_faction_marks.clone())
            }) else { continue; };
            let seat = match source.attached_to.as_deref() {
                Some(host) => self.state.instances.get(host).map(|host| host.controller_seat.clone()),
                None => Some(source.controller_seat.clone()),
            };
            let Some(seat) = seat.filter(|seat| !seat.is_empty()) else { continue; };
            if source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let entry = faction(&self.state, &seat)?;
            let mut marked = false;
            for mark in marks {
                if self.faction_mark_total(entry, mark)? > 0.0 {
                    marked = true;
                    break;
                }
            }
            if marked {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileEnhancementUpkeep
    fn reconcile_enhancement_upkeep(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) {
                continue;
            }
            let effect = self.behavior(source)?.and_then(|behavior| behavior.enhancement.clone());
            let tech = effect.as_ref().is_some_and(|e| e.mage_policy == Some(crate::model::EnhancementBehaviorMagePolicy::Tech));
            let proxy = effect.as_ref().is_some_and(|e| e.vorlon_proxy == Some(true));
            if !tech && !proxy || self.host_text_blanked(source)? {
                continue;
            }
            let controller = source.controller_seat.clone();
            if tech {
                let mut mage = false;
                for card in controlled(&self.state.instances, &controller) {
                    if self.in_play(card) && self.is_techno_mage(card)? {
                        mage = true;
                        break;
                    }
                }
                if !mage {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            if proxy {
                let own = self.faction_mark_total(faction(&self.state, &controller)?, MarkName::Vorlon)?;
                let mut outmarked = false;
                for seat in active_factions(&self.state) {
                    if seat.seat_id != controller && self.faction_mark_total(seat, MarkName::Vorlon)? > own {
                        outmarked = true;
                        break;
                    }
                }
                if outmarked {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
        }
        Ok(())
    }

    fn pump_conditional_attachment_discards(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(effect) = behavior.as_ref().and_then(|behavior| behavior.enhancement.as_ref()) else {
                continue;
            };
            let promoted = effect.discard_when_host_inner_circle == Some(true)
                && source.attached_to.as_deref().and_then(|host| self.state.instances.get(host))
                    .is_some_and(|host| host.zone == ZoneName::InnerCircle);
            let mut quiet = false;
            if !promoted && let Some(limit) = effect.discard_at_unrest_at_most {
                for seat in self.faction_enhancement_targets(source)? {
                    if faction(&self.state, &seat)?.unrest as f64 <= limit.0 {
                        quiet = true;
                        break;
                    }
                }
            }
            if promoted || quiet {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    fn pump_live_board_discards(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else { continue; };
            let attached = source.attached_to.clone();
            if (source.council_penalty_active == Some(true)
                || behavior.enhancement.as_ref().is_some_and(|e| e.host_diplomacy_per_council_no == Some(true)))
                && let Some(host) = attached.as_deref().and_then(|id| self.state.instances.get(id))
                && self.in_play(host)
            {
                let host = host.id.clone();
                self.check_neutralization(&host)?;
            }
            let source = self.instance(&id)?;
            let Some(behavior) = self.behavior(source)? else { continue; };
            if let Some(required) = behavior.enhancement.as_ref().and_then(|e| e.discard_unless_host_mark)
                && self.in_play(source)
                && let Some(host_id) = attached.as_deref()
            {
                let marked = match self.state.instances.get(host_id) {
                    Some(host) => self.mark_total(host, required)? >= 1.0,
                    None => false,
                };
                if !marked {
                    self.remove_instance(&id, ZoneName::Discard)?;
                    continue;
                }
            }
            if !self.in_play(source) {
                continue;
            }
            if let Some(fleet) = behavior.fleet.as_ref() {
                let absent = fleet.discard_unless_isa_member == Some(true)
                    && !self.active_isa_members().contains(&source.controller_seat);
                let below = if absent {
                    false
                } else if let Some(threshold) = fleet.discard_below_babylon_influence {
                    self.effective_babylon_influence()?.0 < threshold.0
                } else {
                    false
                };
                if absent || below {
                    self.remove_instance(&id, ZoneName::Discard)?;
                    continue;
                }
            }
            if behavior.character.as_ref().is_some_and(|character| {
                character.discard_if_shadow_war_or_controller_marks == Some(true)
            }) {
                let seat = faction(&self.state, &source.controller_seat)?;
                if self.state.shadow_war || self.reader().faction_mark_count(seat, MarkName::Shadow)? > 0.0
                    || self.reader().faction_mark_count(seat, MarkName::Vorlon)? > 0.0
                {
                    self.remove_instance(&id, ZoneName::Discard)?;
                    continue;
                }
            }
            if let Some(trait_name) = behavior.group.as_ref()
                .and_then(|group| group.discard_if_controller_has_character_trait.as_deref())
            {
                let mut present = false;
                for card in controlled(&self.state.instances, &source.controller_seat) {
                    if self.in_play(card) {
                        let definition = self.def(card)?;
                        if definition.primary_type == crate::model::CardType::Character
                            && self.has_character_trait(Some(card), &definition, trait_name)?
                        {
                            present = true;
                            break;
                        }
                    }
                }
                if present {
                    self.remove_instance(&id, ZoneName::Discard)?;
                    continue;
                }
            }
            if let Some(mark) = behavior.group.as_ref().and_then(|group| group.discard_if_controller_has_mark)
                && self.reader().faction_mark_count(faction(&self.state, &source.controller_seat)?, mark)? > 0.0
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    fn pump_aftermath_host_mark_discards(&mut self) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let mark = self.behavior(source)?.and_then(|behavior| {
                behavior.aftermath.as_ref().and_then(|aftermath| aftermath.discard_without_host_mark)
            });
            if let Some(mark) = mark
                && let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                && self.mark_total(host, mark)? == 0.0
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // TS batches all named coexistence discards together.
    fn pump_named_coexistence(&mut self) -> EngineResult<()> {
        let sources: Vec<_> = self.state.instances.keys().cloned().collect();
        let mut matched = false;
        for id in &sources {
            if self.named_coexistence_discards(id)? {
                matched = true;
                break;
            }
        }
        if !matched {
            return Ok(());
        }
        self.with_discard_batch(|engine| {
            for id in sources {
                if engine.named_coexistence_discards(&id)? {
                    engine.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })
    }

    fn named_coexistence_discards(&self, id: &str) -> EngineResult<bool> {
        let source = self.instance(id)?;
        if !self.in_play(source) {
            return Ok(false);
        }
        let behavior = self.behavior(source)?;
        let Some(name) = behavior.as_ref().and_then(|b| b.character.as_ref())
            .and_then(|c| c.discard_while_named_in_play.as_deref()) else { return Ok(false); };
        if self.host_text_blanked(source)? {
            return Ok(false);
        }
        for other in self.state.instances.values() {
            if other.id != id && self.in_play(other) && self.def(other)?.name == name {
                return Ok(true);
            }
        }
        Ok(false)
    }
    /// The board discard checks and allowance reconciles at the end of the pump loop.
    fn pump_discard_reconciles(&mut self) -> EngineResult<()> {
        self.pump_faction_mark_discards()?;
        self.pump_aftermath_host_mark_discards()?;
        self.pump_named_coexistence()?;
        self.reconcile_enhancement_upkeep()?;
        self.reconcile_conditional_enhancements()?;
        let turn = self.state.turn;
        self.reconcile_source_allowances()?;
        self.agenda_victory_home_allowances()?;
        self.reconcile_action_controls()?;
        self.pump_live_board_discards()?;
        self.end_sustained_abilities()?;
        self.pump_neutralized_location_removals()?;
        self.pump_target_unrest_discards()?;
        // Live-count bonuses and ability auras can change after any action.
        let presence = self.pump_ability_presence()?;
        let penalised = self
            .state
            .character_penalties
            .iter()
            .flatten()
            .any(|penalty| penalty.turn == turn);
        let mut live = Vec::new();
        for card in self.state.instances.values() {
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            if penalised
                || presence.has_new_aura
                || presence.has_targeted_ability
                || presence.has_ready_aura
                || self.live_count_rechecks(card, presence.has_location_defense)?
            {
                live.push(card.id.clone());
            }
        }
        for id in live {
            self.check_neutralization(&id)?;
        }
        Ok(())
    }

    // ts: Engine.reconcileConditionalEnhancements
    pub(super) fn reconcile_conditional_enhancements(&mut self) -> EngineResult<()> {
        self.late_conflict_reconcile_tyranny()?;
        self.reconcile_response_recalled()?;
        self.reconcile_response_characters()?;
        self.reconcile_ongoing_characters()?;
        // ts: Engine.pressureSources("capturedHomeworldIncome")
        let mut lost = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.captured_homeworld_income.is_some())
                })
                && !self.host_text_blanked(source)?
            {
                let seat = self
                    .faction_enhancement_targets(source)?
                    .into_iter()
                    .next()
                    .unwrap_or_else(|| source.controller_seat.clone());
                if !self.has_power_block_homeworld(&seat)? {
                    lost.push(source.id.clone());
                }
            }
        }
        for id in lost {
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        self.pump_conditional_attachment_discards()
    }

    /// The per-card half of the pump's live-count condition: a behavior whose ability or
    /// military depends on the board, or a fleet under a location defense aura.
    fn live_count_rechecks(
        &self,
        card: &CardInstance,
        location_defense: bool,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
        let nonempty = |list: Option<usize>| list.is_some_and(|length| length > 0);
        let number = |value: Option<js::JsNumber>| value.is_some_and(|n| js::truthy_number(n.0));
        if location_defense && self.def(card)?.primary_type == crate::model::CardType::Fleet {
            return Ok(true);
        }
        Ok(character.is_some_and(|c| {
            c.double_ability_while.is_some()
                || c.double_abilities_when_target_participant == Some(true)
                || nonempty(c.self_counted_bonuses.as_ref().map(Vec::len))
                || number(c.psi_while_foreign_emperor_targeted)
                || nonempty(c.ambassador_trait_bonuses.as_ref().map(Vec::len))
                || nonempty(c.counted_ability_modifiers.as_ref().map(Vec::len))
                || c.ability_per_babylon_influence.is_some()
                || c.abilities_per_babylon_influence.is_some()
                || c.ability_per_inner_circle.is_some()
                || c.ability_per_marks_in_play.is_some()
        }) || fleet.is_some_and(|f| {
            f.military_if_named_in_play.is_some()
                || f.military_while_led_by_mark.is_some()
                || number(f.military_for_babylon_outcome)
                || number(f.military_per_isa_member)
        }))
    }

    // ts: Engine.promptRangersTransfer
    /// `rangersTransferCandidate`: a fleet outside the ISA that must move, or that active
    /// Rangers can hand to a member, is not translated yet.
    // ts: Engine.mandatoryOppositionConflicts
    pub(super) fn mandatory_opposition_conflicts(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        if !self.in_play(source)
            || !self.behavior(source)?.is_some_and(|b| {
                b.fleet.as_ref().is_some_and(|f| f.must_oppose_military_location == Some(true))
            })
            || self.host_text_blanked(source)?
        {
            return Ok(Vec::new());
        }
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            let location_card = match conflict.target_card_id.as_deref().filter(|id| !id.is_empty()) {
                Some(id) => match self.state.instances.get(id) {
                    Some(card) => self.def(card)?.primary_type == crate::model::CardType::Location,
                    None => false,
                },
                None => false,
            };
            if conflict.r#type == "military"
                && (conflict.target_location_id.as_deref().is_some_and(|id| !id.is_empty()) || location_card)
                && self.can_participate(source, conflict, SupportOrOppose::Oppose, &source.controller_seat)?
                && self.ability_use_allowed(source, AbilityName::Military, SupportOrOppose::Oppose, conflict, AbilityName::Military)?
            {
                conflicts.push(conflict.id.clone());
            }
        }
        Ok(conflicts)
    }

    // ts: Engine.promptMandatoryFleetOpposition
    pub(super) fn prompt_mandatory_fleet_opposition(&mut self) -> EngineResult<bool> {
        if self.state.mandatory_fleet_opposition.is_some()
            || self.state.isa_fleet_transfer.is_some()
            || self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
            || self.state.attack_damage_batch.is_some()
        {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            let conflicts = self.mandatory_opposition_conflicts(source)?;
            if conflicts.is_empty() {
                continue;
            }
            let name = self.def(source)?.name.clone();
            let mut options = Vec::new();
            for id in &conflicts {
                let conflict = self.state.conflicts.iter().find(|c| &c.id == id)
                    .ok_or(EngineError::Invariant("promptMandatoryFleetOpposition: the conflict"))?;
                let label = match conflict.card_instance_id.as_deref().filter(|id| !id.is_empty()) {
                    Some(card) if !conflict.face_down => self.def(self.instance(card)?)?.name.clone(),
                    _ => format!("Military location conflict {id}"),
                };
                options.push(json!({"id": id, "label": label}));
            }
            let frame = crate::model::IsaFleetTransfer {
                fleet_id: source.id.clone(),
                generation: source.entry_generation,
                prior_pending: self.state.pending.clone(),
            };
            let choice = self.choice(json!({
                "questionSourceId": source.id, "chooserSeat": source.controller_seat, "kind": "list", "optional": false,
                "visibility": "public", "prompt": format!("Choose a location conflict for {name} to oppose."),
                "publicPrompt": format!("{name} must oppose a location conflict."),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({"flow": "mandatory-fleet-opposition"}))?)?;
            self.state.mandatory_fleet_opposition = Some(frame);
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.resolveOptionNative, mandatory-fleet-opposition
    pub(super) fn finish_mandatory_fleet_opposition(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let frame = self.state.mandatory_fleet_opposition.clone();
        let source = frame.as_ref().and_then(|frame| {
            self.state.instances.get(&frame.fleet_id)
                .filter(|source| source.entry_generation == frame.generation && source.controller_seat == actor)
        });
        let (Some(frame), Some(source)) = (frame.as_ref(), source) else {
            return Err(EngineError::Rejected("That mandatory fleet entry changed.".to_owned()));
        };
        let eligible = self.mandatory_opposition_conflicts(source)?;
        if !eligible.is_empty() {
            if !eligible.iter().any(|id| id == option) {
                return Err(EngineError::Rejected("That mandatory opposition is no longer legal.".to_owned()));
            }
            let id = frame.fleet_id.clone();
            let controller = source.controller_seat.clone();
            self.rotate_for_cost(&id, &controller)?;
            self.begin_card_action(&id, "oppose")?;
            self.monitored_opposition(actor, option, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
            let source = self.instance(&id)?;
            let commitment: crate::model::Commitment = literal(json!({
                "monitoredCause": {"actor": self.monitored_responsible_actor(actor, None), "origin": "voluntary"},
                "instanceId": id, "entryGeneration": source.entry_generation, "seatId": actor, "sideSeat": actor,
                "role": "oppose", "sourceAbility": "military", "asAbility": "military",
            }))?;
            let index = self.state.conflicts.iter().position(|c| c.id == option)
                .ok_or(EngineError::Invariant("mandatory-fleet-opposition: the conflict"))?;
            self.state.conflicts.get_mut(index)
                .ok_or(EngineError::Invariant("mandatory-fleet-opposition: the conflict"))?
                .commitments.push(commitment);
            self.apply_participation_entry(index, &id, true, Some(crate::model::CommitmentRole::Oppose))?;
            self.join_fleet_leaders(index, &id)?;
        }
        self.state.pending = frame.prior_pending.clone();
        self.state.mandatory_fleet_opposition = None;
        Ok(())
    }

    // ts: Engine.rangersTransferCandidate
    pub(super) fn rangers_transfer_candidate(&self) -> EngineResult<Option<(String, Vec<String>)>> {
        let rangers = self.reader().active_rangers()?;
        let members = self.active_isa_members();
        for fleet in self.state.instances.values() {
            if !self.in_play(fleet)
                || self.def(fleet)?.primary_type != crate::model::CardType::Fleet
                || members.contains(&fleet.controller_seat)
            {
                continue;
            }
            let discard_if_no_recipient = self.behavior(fleet)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.require_isa_controller_or_transfer_discard == Some(true))
            }) && !self.host_text_blanked(fleet)?;
            if !discard_if_no_recipient && !(rangers && babylon5_fleet(&*self.def(fleet)?)) {
                continue;
            }
            let mut targets = Vec::new();
            for member in &members {
                if self.flagship_control_allowed(fleet, member)? {
                    targets.push(member.clone());
                }
            }
            if !targets.is_empty() || discard_if_no_recipient {
                return Ok(Some((fleet.id.clone(), targets)));
            }
        }
        Ok(None)
    }

    // ts: Engine.promptRangersTransfer
    pub(super) fn prompt_rangers_transfer(&mut self) -> EngineResult<bool> {
        if self.state.isa_fleet_transfer.is_some()
            || self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
        {
            return Ok(false);
        }
        let Some((fleet_id, targets)) = self.rangers_transfer_candidate()? else {
            return Ok(false);
        };
        if targets.is_empty() {
            self.remove_instance(&fleet_id, ZoneName::Discard)?;
            return Ok(true);
        }
        let fleet = self.instance(&fleet_id)?;
        let controller = fleet.controller_seat.clone();
        let name = self.def(fleet)?.name.clone();
        self.state.isa_fleet_transfer = Some(crate::model::IsaFleetTransfer {
            fleet_id: fleet_id.clone(),
            generation: fleet.entry_generation,
            prior_pending: self.state.pending.clone(),
        });
        let options: Vec<Value> = targets.iter().map(|id| json!({"id": id, "label": self.name(id)})).collect();
        let choice = self.choice(json!({
            "questionSourceId": fleet_id, "chooserSeat": controller, "kind": "list", "optional": false,
            "visibility": "public", "prompt": format!("Choose an ISA member to receive {name}."),
            "publicPrompt": format!("{} must transfer a Babylon 5 fleet.", self.name(&controller)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "rangers-transfer"}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, rangers-transfer
    pub(super) fn finish_rangers_transfer(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let frame = self.state.isa_fleet_transfer.clone();
        let live = frame.as_ref().and_then(|frame| {
            self.state.instances.get(&frame.fleet_id)
                .filter(|fleet| fleet.entry_generation == frame.generation && fleet.controller_seat == actor)
        });
        let (Some(frame), Some(_)) = (frame.as_ref(), live) else {
            return Err(EngineError::Rejected("That transfer source changed.".to_owned()));
        };
        if let Some((candidate, targets)) = self.rangers_transfer_candidate()?
            && candidate == frame.fleet_id
        {
            if !targets.iter().any(|target| target == option) {
                return Err(EngineError::Rejected("That ISA recipient is no longer legal.".to_owned()));
            }
            self.transfer_control(&frame.fleet_id, option, &super::control_transfer::ControlTransfer::default())?;
            self.move_zone(&frame.fleet_id, ZoneName::Support)?;
        }
        self.state.pending = frame.prior_pending.clone();
        self.state.isa_fleet_transfer = None;
        Ok(())
    }

    /// The tail of a pump pass: Rangers transfers, mandatory opposition, trait benefits, paid
    /// deck offers, retaliation, draw rotation, tension discards and discard responses.
    // ts: Engine.pump, the printed discard threshold for Dwindling Resources.
    fn dwindling_resources_should_discard(
        &self, source: &CardInstance, threshold: f64,
    ) -> EngineResult<bool> {
        for seat_id in self.faction_enhancement_targets(source)? {
            let seat = faction(&self.state, &seat_id)?;
            let mut locations = 0.0;
            for card in controlled(&self.state.instances, &seat_id) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == crate::model::CardType::Location
                    && self.loyal_to(card, Some(&seat.race))?
                {
                    locations += 1.0;
                }
            }
            if locations >= threshold {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn pump_tail(&mut self) -> EngineResult<bool> {
        if self.prompt_rangers_transfer()? && self.state.isa_fleet_transfer.is_none() {
            return Ok(false);
        }
        self.prompt_mandatory_fleet_opposition()?;
        if self
            .state
            .trait_benefits
            .as_ref()
            .is_some_and(|q| !q.is_empty())
            && self.pending_flow() != Some("trait-benefit")
        {
            self.prompt_trait_benefit()?;
        }
        if self.state.pending.is_none() && self.state.inspection_queue.is_some() {
            self.prompt_paid_deck_offer()?;
        }
        // TypeScript goes round again after either prompt, so a determined answer is automatic.
        if self.prompt_entry_retaliation()? {
            return Ok(false);
        }
        // ts: Engine.promptDrawRotationOffer
        let draw_offer = self.state.phase == PhaseName::Draw
            && self.state.draw_rotation_resume.is_none()
            && self
                .state
                .pending
                .as_ref()
                .is_none_or(|pending| matches!(pending.flow(), Some("discard" | "buy")));
        if draw_offer {
            let turn = self.state.turn;
            if let Some(offers) = self.state.draw_rotation_offers.as_mut() {
                offers.retain(|offer| offer.turn == turn);
                if !offers.is_empty() {
                    self.prompt_draw_rotation()?;
                    return Ok(false);
                }
            }
        }
        if self.prompt_tension_discard()? {
            return Ok(false);
        }
        if self.discard_service_process()? {
            return Ok(true);
        }
        if let Some(pending) = self.state.pending.as_ref() {
            // `const auto = this.autoOption(pending); if (!auto) return;`
            let Some(auto) = self.auto_option(pending)? else {
                return Ok(true);
            };
            let Some(pending) = self.state.pending.take() else {
                return Err(EngineError::Invariant("pump: the pending choice vanished"));
            };
            let visibility =
                if pending.visibility == crate::model::PendingChoiceVisibility::Chooser {
                    "chooser"
                } else {
                    "public"
                };
            self.log(
                visibility,
                "A determined choice was resolved automatically.",
                Some(&pending.chooser_seat),
            )?;
            let chooser = pending.chooser_seat.clone();
            self.resolve_option(&chooser, pending, &[auto])?;
            return Ok(false);
        }
        if let Some(next) = self.state.resume_stack.pop() {
            match next.r#type {
                crate::model::PremonitionReplaysResumeStackType::AfterFreeEntry => {
                    self.restore_free_character_entry()?;
                }
                crate::model::PremonitionReplaysResumeStackType::AfterMercenary => {
                    self.after_mercenary()?;
                }
                crate::model::PremonitionReplaysResumeStackType::AfterAction => {
                    self.after_action(&next.actor, next.substantive)?;
                }
            }
            return Ok(false);
        }
        if self.state.lab == Some(true)
            && self.state.lab_installed == Some(true)
            && self.state.lab_booted != Some(true)
            && self.state.status == crate::model::Status::Playing
            && self.state.phase == PhaseName::Action
            && self.state.response_queue.is_empty()
        {
            self.state.lab_booted = Some(true);
            self.prompt_action(false)?;
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.promptTensionDiscard
    fn prompt_tension_discard(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("pressure-hand-discard") {
            return Ok(false);
        }
        loop {
            let Some(item) = self.state.tension_discards.as_ref().and_then(|q| q.first()).cloned() else {
                return Ok(false);
            };
            let hand = self.hand(&item.actor)?;
            if hand.is_empty() {
                if let Some(queue) = self.state.tension_discards.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            let mut options = Vec::new();
            let mut entries = Vec::new();
            for card in hand {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.push(json!({"id": card.id, "generation": card.entry_generation, "key": card.secret_key}));
            }
            self.state.tension_discard_resume = Some(crate::model::Pending { pending: self.state.pending.clone() });
            let choice = self.choice(json!({
                "chooserSeat": item.actor, "kind": "hand-discard", "optional": false, "visibility": "chooser",
                "prompt": "Discard one card for Nowhere to Hide.",
                "publicPrompt": format!("{} must discard a card.", self.name(&item.actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({"flow": "pressure-hand-discard", "sourceId": item.source_id, "entries": entries}))?)?;
            self.prompt(choice);
            return Ok(true);
        }
    }

    // ts: Engine.resolveOptionNative, flow "pressure-hand-discard"
    pub(crate) fn finish_pressure_hand_discard(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let item_actor = self.state.tension_discards.as_ref().and_then(|q| q.first()).map(|item| item.actor.clone());
        let valid = item_actor.as_deref() == Some(actor)
            && self.state.instances.get(option).is_some_and(|card| {
                self.zone_seat(card) == actor
                    && card.zone == ZoneName::Hand
                    && pending.resume.get("entries").and_then(Value::as_array).is_some_and(|entries| {
                        entries.iter().any(|e| {
                            e.get("id").and_then(Value::as_str) == Some(card.id.as_str())
                                && e.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                                && e.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
                        })
                    })
            });
        if !valid {
            return Err(EngineError::Rejected("That hand card changed.".to_owned()));
        }
        self.move_zone(option, ZoneName::Discard)?;
        self.instance_mut(option)?.face_down = false;
        if let Some(queue) = self.state.tension_discards.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        self.state.pending = self.state.tension_discard_resume.take().and_then(|resume| resume.pending);
        Ok(())
    }

    // ts: Engine.autoOption
    /// The option the engine picks for a choice with only one meaningful answer, or `None` when
    /// the seat must answer, and always in a planning world. Outside play both anytime-action
    /// lists are empty.
    pub(crate) fn auto_option(
        &self,
        choice: &PendingChoice,
    ) -> EngineResult<Option<String>> {
        if self.context.planning_actor.is_some() {
            return Ok(None);
        }
        let flow = choice.flow();
        if flow == Some("conflict-influence-choice")
            && self
                .state
                .preferences
                .get(&choice.chooser_seat)
                .is_some_and(|preferences| preferences.prompt_conflict_influence == Some(true))
        {
            return Ok(None);
        }
        let decline_optional = self
            .state
            .preferences
            .get(&choice.chooser_seat)
            .is_some_and(|preferences| preferences.auto_decline_optional);
        if flow == Some("card-play-negation") {
            return Ok(decline_optional.then(|| "decline".to_owned()));
        }
        // An otherwise forced pass/draw must leave a real opportunity to use an anytime payment.
        if self.power_restriction_actions_any(&choice.chooser_seat)?
            || self.free_character_entry_actions_any(&choice.chooser_seat)?
        {
            return Ok(None);
        }
        if matches!(
            flow,
            Some(
                "hand-inspection"
                    | "discard-response"
                    | "venlesh-prevention"
                    | "strength-participation"
                    | "officer-exchange-lead"
            )
        ) {
            return Ok(None);
        }
        if flow == Some("event-target-conflict")
            && choice
                .resume
                .get("instanceId")
                .and_then(Value::as_str)
                .and_then(|id| self.state.instances.get(id))
                .map(|card| self.behavior(card))
                .transpose()?
                .flatten()
                .is_some_and(|behavior| behavior.id == "event.level-the-playing-field")
        {
            return Ok(None);
        }
        if !choice.optional && choice.min == 1 && choice.options.len() == 1 {
            return Ok(choice.options.first().map(|option| option.id.clone()));
        }
        if decline_optional && flow == Some("tualakh-ability") {
            return Ok(choice.options.first().map(|option| option.id.clone()));
        }
        // Carrier Group transfer, damage protection and Babylon 4 rebuilds are meaningful.
        if matches!(
            flow,
            Some("transfer-squadrons" | "damage-protection" | "damage-command-protection")
        ) || flow.is_some_and(|flow| flow.starts_with("babylon4-"))
        {
            return Ok(None);
        }
        if choice.optional && decline_optional {
            let decline = choice.options.iter().find(|option| {
                ["decline", "pass", "none", "keep", "sustain:none"].contains(&option.id.as_str())
            });
            if let Some(decline) = decline
                && !choice
                    .options
                    .iter()
                    .any(|option| option.id.starts_with("reveal:"))
            {
                return Ok(Some(decline.id.clone()));
            }
        }
        Ok(None)
    }

    // ts: Engine.pump
    pub(crate) fn pump(&mut self) -> EngineResult<()> {
        if self.pump_preamble()? {
            return Ok(());
        }
        for _ in 0..5000 {
            if self.state.status == crate::model::Status::Finished {
                return Ok(());
            }
            if self.pump_pass()? || self.pump_tail()? {
                return Ok(());
            }
        }
        Err(EngineError::Rejected(
            "Execution guard stopped an unbounded rules loop.".to_owned(),
        ))
    }

    // ts: Engine.promptFleetCopyReturn
    /// A second copy of a Limited fleet stays only while its agenda allowance does.
    fn prompt_fleet_copy_return(&mut self) -> EngineResult<bool> {
        if self.state.fleet_copy_return.is_some() {
            return Ok(self.pending_flow() == Some("fleet-copy-return"));
        }
        for grant in self.state.fleet_copy_allowances.clone().unwrap_or_default() {
            let mut copies = Vec::new();
            for card in controlled(&self.state.instances, &grant.actor) {
                if self.in_play(card) && self.def(card)?.identity_key == grant.identity_key {
                    copies.push(card);
                }
            }
            if copies.len() < 2 {
                if let Some(allowances) = self.state.fleet_copy_allowances.as_mut() {
                    allowances.retain(|g| g != &grant);
                }
                continue;
            }
            if let Some(source) = self.state.instances.get(&grant.source_id)
                && source.entry_generation == grant.source_generation
                && source.zone == ZoneName::Agenda
                && !source.face_down
                && !self.host_text_blanked(source)?
            {
                continue;
            }
            let mut options = Vec::new();
            let mut entries = Vec::new();
            for card in &copies {
                let state = if card.neutralized {
                    "neutralized".to_owned()
                } else {
                    format!("{} damage", js::number_to_string(card.normal_damage as f64))
                };
                options.push(json!({"id": card.id, "label": format!("{} ({state})", self.def(card)?.name)}));
                entries.push(crate::model::IdGeneration { id: card.id.clone(), generation: card.entry_generation });
            }
            let extra = copies.len() - 1;
            self.state.fleet_copy_return = Some(crate::model::FleetCopyReturn {
                actor: grant.actor.clone(),
                identity_key: grant.identity_key.clone(),
                entries,
                pending: self.state.pending.clone(),
            });
            let mut resume = serde_json::Map::new();
            resume.insert("flow".to_owned(), json!("fleet-copy-return"));
            let choice = self.choice(json!({
                "questionSourceId": grant.source_id, "chooserSeat": grant.actor, "kind": "list", "optional": false,
                "visibility": "public",
                "prompt": format!("Choose {} extra Limited fleet copies to return to hand.", js::number_to_string(extra as f64)),
                "publicPrompt": format!("{} must return extra Limited fleets.", self.name(&grant.actor)),
                "options": options, "min": extra, "max": extra,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishFleetCopyReturn
    /// The chosen copies go to hand as fresh cards: attachments discarded, leadership and commitments dropped.
    pub(crate) fn finish_fleet_copy_return(&mut self, actor: &str, ids: &[String]) -> EngineResult<()> {
        let frame = self.state.fleet_copy_return.clone();
        let frame = match frame {
            Some(frame)
                if frame.actor == actor
                    && ids.len() + 1 == frame.entries.len()
                    && ids.iter().collect::<std::collections::BTreeSet<_>>().len() == ids.len() =>
            {
                frame
            }
            _ => return Err(EngineError::Rejected("Choose the extra fleet copies.".to_owned())),
        };
        for id in ids {
            let fresh = self.state.instances.get(id).is_some_and(|c| {
                self.in_play(c)
                    && c.controller_seat == actor
                    && frame.entries.iter().any(|e| &e.id == id && e.generation == c.entry_generation)
            });
            if !fresh {
                return Err(EngineError::Rejected("That fleet entry changed.".to_owned()));
            }
        }
        for id in ids {
            for attached in self.attached_descendants(id)? {
                self.move_zone(&attached, ZoneName::Discard)?;
            }
            let leaders: Vec<String> = self
                .state
                .instances
                .values()
                .filter(|leader| led_fleet_ids(&self.state, leader).contains(&id.as_str()))
                .map(|leader| leader.id.clone())
                .collect();
            for leader_id in leaders {
                let leader = self.instance_mut(&leader_id)?;
                if leader.leader_of.as_deref() == Some(id.as_str()) {
                    leader.leader_of = None;
                }
                if let Some(additional) = leader.additional_leader_of.as_mut() {
                    additional.retain(|f| f != id);
                }
            }
            for conflict in &mut self.state.conflicts {
                conflict
                    .commitments
                    .retain(|e| &e.instance_id != id && e.leading_fleet_id.as_deref() != Some(id.as_str()));
            }
            self.move_zone(id, ZoneName::Hand)?;
            let card = self.instance(id)?;
            let (owner, definition, generation) = (card.owner_seat.clone(), card.definition_id.clone(), card.entry_generation + 1);
            let fresh_id = self.make_instance(&owner, &definition, ZoneName::Hand)?;
            let mut fresh = self
                .state
                .instances
                .remove(&fresh_id)
                .ok_or_else(|| EngineError::Invariant("finishFleetCopyReturn: the fresh instance"))?;
            fresh.id = id.clone();
            fresh.entry_generation = generation;
            *self.instance_mut(id)? = fresh;
        }
        if let Some(allowances) = self.state.fleet_copy_allowances.as_mut() {
            allowances.retain(|g| g.actor != actor || g.identity_key != frame.identity_key);
        }
        self.state.pending = frame.pending;
        self.state.fleet_copy_return = None;
        Ok(())
    }
}
