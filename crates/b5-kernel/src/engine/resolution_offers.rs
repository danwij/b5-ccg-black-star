//! Offers that cards in play make once a conflict has been scored: Incentives, Personal Crusade,
//! Black Rose Killer and the Destiny Mark for a won Babylon 4 conflict. Also the wins an agenda
//! counts, and the war that is lost without two supporting fleets.

use super::{
    Engine,
    abilities::names_babylon4,
    attack_choices::rejected,
    error::EngineResult,
    helpers::{action_active, active_factions, controlled, faction, literal},
};
use crate::model::{
    CardInstance, CardType, CommitmentRole, ConflictState, ConflictStateStatus, MarkName, OngoingCardPolicy,
    PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn counted(card: &CardInstance, key: &str) -> bool {
    card.effect_counters.as_ref().and_then(|counters| counters.get(key)).is_some_and(|count| *count != 0)
}

fn text<'p>(pending: &'p PendingChoice, key: &str) -> &'p str {
    pending.resume.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn number(pending: &PendingChoice, key: &str) -> Option<i64> {
    pending.resume.get(key).and_then(Value::as_i64)
}

/// The entry generation a prompt recorded for one of its cards.
fn offered(pending: &PendingChoice, id: &str) -> Option<i64> {
    pending.resume.get("entries")?.get(id)?.as_i64()
}

impl Engine {
    fn count_effect(&mut self, id: &str, key: String) -> EngineResult<()> {
        self.instance_mut(id)?.effect_counters.get_or_insert_default().insert(key, 1)?;
        Ok(())
    }

    // ts: Engine.incentiveSupporters
    fn incentive_supporters(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let measured;
        let providers = match &conflict.resolved_support_by_seat {
            Some(providers) => providers,
            None => {
                measured = self.support_providers(conflict)?;
                &measured
            }
        };
        Ok(providers.iter()
            .filter(|(id, amount)| {
                **amount > 0 && **id != conflict.initiator_seat
                    && active_factions(&self.state).any(|seat| seat.seat_id == **id)
            })
            .map(|(id, _)| id.clone())
            .collect())
    }

    /// Whether Incentives and Personal Crusade, in that order, answer this conflict.
    fn timing_offer(&self, source: &CardInstance, host: &CardInstance, conflict: &ConflictState) -> EngineResult<(bool, bool)> {
        let behavior = self.behavior(source)?;
        let effect = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        Ok((
            effect.is_some_and(|e| e.incentives == Some(true))
                && !conflict.multi_side
                && conflict.initiator_seat == source.controller_seat,
            effect.is_some_and(|e| e.personal_crusade == Some(true))
                && conflict.won == Some(true)
                && conflict.initiator_seat == host.controller_seat,
        ))
    }

    fn timing_host(&self, source: &CardInstance) -> Option<&CardInstance> {
        self.state.instances.get(source.attached_to.as_deref()?).filter(|host| self.in_play(host))
    }

    // ts: Engine.promptTimingResolution
    pub(super) fn prompt_timing_resolution(&mut self, id: &str) -> EngineResult<bool> {
        if self.conflict(id)?.status != ConflictStateStatus::Resolved {
            return Ok(false);
        }
        let (eligible, offered) = (format!("timing-eligible:{id}"), format!("timing:{id}"));
        if self.conflict(id)?.timing_enhancement_offers_captured != Some(true) {
            let conflict = self.conflict(id)?;
            let mut captured = Vec::new();
            for source in self.timing_enhancements()? {
                let Some(host) = self.timing_host(source) else { continue };
                let (incentives, personal) = self.timing_offer(source, host, conflict)?;
                if personal || incentives && !self.incentive_supporters(conflict)?.is_empty() {
                    captured.push(source.id.clone());
                }
            }
            self.conflict_mut(id)?.timing_enhancement_offers_captured = Some(true);
            for source in captured {
                self.count_effect(&source, eligible.clone())?;
            }
        }
        let conflict = self.conflict(id)?;
        for source in self.timing_enhancements()? {
            let Some(host) = self.timing_host(source) else { continue };
            if !counted(source, &eligible) || counted(source, &offered) {
                continue;
            }
            let (incentives, personal) = self.timing_offer(source, host, conflict)?;
            let targets = if incentives { self.incentive_supporters(conflict)? } else { Vec::new() };
            if !personal && targets.is_empty() {
                continue;
            }
            let actor = if personal { &host.controller_seat } else { &source.controller_seat };
            let mut options = if personal {
                vec![json!({"id": "discard", "label": "Discard Personal Crusade"})]
            } else {
                targets.iter()
                    .map(|id| json!({"id": id, "label": format!("{} gains 1 influence", self.name(id))}))
                    .collect()
            };
            options.push(json!({"id": "decline", "label": "Decline"}));
            let partial = json!({
                "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": true,
                "visibility": "public",
                "prompt": if personal { "Discard Personal Crusade?" }
                    else { "Discard Incentives to reward another supporter?" },
                "publicPrompt": format!("{} may discard {}.", self.name(actor), self.def(source)?.name),
                "options": options, "min": 1, "max": 1,
            });
            let resume = literal(json!({
                "flow": "timing-resolution", "sourceId": source.id, "generation": source.entry_generation,
                "hostId": host.id, "hostGeneration": host.entry_generation, "conflictId": id, "personal": personal,
            }))?;
            let source_id = source.id.clone();
            self.count_effect(&source_id, offered)?;
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishTimingEnhancement, for `timing-resolution`
    pub(super) fn finish_timing_resolution(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = text(pending, "sourceId").to_owned();
        let timing = self.timing_enhancements()?;
        let Some(source) = timing.into_iter()
            .find(|card| card.id == source_id && Some(card.entry_generation) == number(pending, "generation"))
        else {
            return rejected("That enhancement changed.");
        };
        let changed = "That conflict or host changed.";
        let id = text(pending, "conflictId").to_owned();
        let Some(conflict) = self.state.conflicts.iter()
            .find(|conflict| conflict.id == id && conflict.status == ConflictStateStatus::Resolved)
        else {
            return rejected(changed);
        };
        let Some(host) = self.timing_host(source).filter(|host| {
            host.id == text(pending, "hostId") && Some(host.entry_generation) == number(pending, "hostGeneration")
        }) else {
            return rejected(changed);
        };
        let personal = pending.resume.get("personal").and_then(Value::as_bool) == Some(true);
        let legal = if personal {
            actor == host.controller_seat && conflict.won == Some(true) && conflict.initiator_seat == actor
        } else {
            actor == source.controller_seat && !conflict.multi_side && conflict.initiator_seat == actor
        };
        if !legal {
            return rejected("That resolution opportunity changed.");
        }
        if option != "decline" {
            if !personal && !self.incentive_supporters(conflict)?.iter().any(|seat| seat == option) {
                return rejected("That player did not provide support.");
            }
            self.remove_instance(&source_id, ZoneName::Discard)?;
            if !personal && self.instance(&source_id)?.zone == ZoneName::Discard {
                self.with_conflict_benefit(&id, |engine| engine.gain_from_source(&source_id, option, 1.0))?;
            }
        }
        self.continue_resolved_conflict(&id)
    }

    // ts: Engine.roseTargets
    fn rose_targets(&self, conflict: &ConflictState) -> EngineResult<Vec<&CardInstance>> {
        let mut targets: Vec<&CardInstance> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let card = self.instance(&entry.instance_id)?;
            if self.in_play(card)
                && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                && !targets.iter().any(|seen| seen.id == card.id)
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    /// Offer the targets of a card's optional effect after a conflict.
    fn prompt_resolution_targets(
        &mut self,
        source_id: &str,
        conflict_id: &str,
        flow: &str,
        prompt: &str,
        target_ids: &[String],
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let mut options = vec![json!({"id": "decline", "label": "Decline"})];
        let mut entries = Map::new();
        for id in target_ids {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let public = if flow == "rose-killer" { "Black Rose Killer".to_owned() } else { self.def(source)?.name.clone() };
        let partial = json!({
            "questionSourceId": source_id, "chooserSeat": source.controller_seat, "kind": "list", "optional": true,
            "visibility": "public", "prompt": prompt,
            "publicPrompt": format!("{} may use {public}.", self.name(&source.controller_seat)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = literal(json!({
            "flow": flow, "sourceId": source_id, "generation": source.entry_generation,
            "conflictId": conflict_id, "entries": entries,
        }))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.promptRoseKillers
    pub(super) fn prompt_rose_killers(&mut self, id: &str) -> EngineResult<bool> {
        let key = format!("rose:{id}");
        loop {
            let conflict = self.conflict(id)?;
            if conflict.won != Some(true) || conflict.status != ConflictStateStatus::Resolved {
                return Ok(false);
            }
            let mut found = None;
            for card in controlled(&self.state.instances, &conflict.initiator_seat) {
                if self.in_play(card)
                    && !self.host_text_blanked(card)?
                    && self.behavior(card)?
                        .is_some_and(|b| b.aftermath.as_ref().is_some_and(|a| a.rose_killer == Some(true)))
                    && card.attached_to.as_deref().is_some_and(|host| !host.is_empty())
                    && card.aftermath_origin.as_ref().is_none_or(|origin| origin.conflict.id != id)
                    && !counted(card, &key)
                {
                    found = Some(card.id.clone());
                    break;
                }
            }
            let Some(source_id) = found else { return Ok(false) };
            let targets: Vec<String> = self.rose_targets(conflict)?.into_iter().map(|card| card.id.clone()).collect();
            self.count_effect(&source_id, key.clone())?;
            if !targets.is_empty() {
                let prompt = "Discard Black Rose Killer to inflict 5 damage on a participant, or decline.";
                self.prompt_resolution_targets(&source_id, id, "rose-killer", prompt, &targets)?;
                return Ok(true);
            }
        }
    }

    // ts: the rose-killer answer of Engine.resolveOptionNative
    pub(super) fn finish_rose_killer(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let changed = "That Black Rose Killer opportunity changed.";
        let (source_id, id) = (text(pending, "sourceId"), text(pending, "conflictId"));
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id && conflict.won == Some(true));
        let source = self.state.instances.get(source_id).filter(|source| {
            source.controller_seat == actor && Some(source.entry_generation) == number(pending, "generation")
                && self.in_play(source)
        });
        let (Some(conflict), Some(source)) = (conflict, source) else { return rejected(changed) };
        if self.host_text_blanked(source)? {
            return rejected(changed);
        }
        if option != "decline" {
            if !self.rose_targets(conflict)?.iter()
                .any(|card| card.id == option && Some(card.entry_generation) == offered(pending, option))
            {
                return rejected("That participant entry changed.");
            }
            self.remove_instance(source_id, ZoneName::Discard)?;
            self.rule_damage(option, 5.0, Some(source_id), false)?;
        }
        self.continue_resolved_conflict(id)
    }

    // ts: Engine.nugMarkTargets
    fn nug_mark_targets(&self, conflict: &ConflictState, actor: &str) -> EngineResult<Vec<String>> {
        let participants = self.resolution_participant_entries(conflict);
        let mut targets = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == CardType::Character
                && self.mark_total(card, MarkName::Destiny)? == 0.0
                && self.mark_gain_allowed(card, MarkName::Destiny)?
                && self.mark_compatible(faction(&self.state, actor)?, MarkName::Destiny)?
                && participants.iter().any(|entry| entry.instance_id == card.id)
            {
                targets.push(card.id.clone());
            }
        }
        Ok(targets)
    }

    // ts: Engine.promptNugMark, with Engine.conflictTraits
    pub(super) fn prompt_nug_mark(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.status == ConflictStateStatus::Canceled {
            return Ok(false);
        }
        let babylon4 = match &conflict.initiating_card_traits {
            Some(traits) => traits.iter().any(|name| names_babylon4(name)),
            None => match conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                Some(card) => self.def(card)?.bold_traits.iter().any(|name| names_babylon4(name)),
                None => false,
            },
        };
        if !babylon4 {
            return Ok(false);
        }
        let seat = conflict.initiator_seat.clone();
        let sources: Vec<String> = controlled(&self.state.instances, &seat).map(|card| card.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let key = format!("{source_id}@{}", source.entry_generation);
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.behavior(source)?
                    .is_some_and(|b| b.character.as_ref().is_some_and(|c| c.destiny_on_babylon4_win == Some(true)))
                || self.conflict(id)?.specialist_mark_offers.iter().flatten().any(|offer| *offer == key)
            {
                continue;
            }
            self.conflict_mut(id)?.specialist_mark_offers.get_or_insert_default().push(key);
            let targets = self.nug_mark_targets(self.conflict(id)?, &seat)?;
            if targets.is_empty() {
                continue;
            }
            let prompt = "Give a Destiny Mark to an unmarked participant in your Inner Circle, or decline.";
            self.prompt_resolution_targets(&source_id, id, "nug-destiny", prompt, &targets)?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishNugMark
    pub(super) fn finish_nug_mark(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let (source_id, id) = (text(pending, "sourceId"), text(pending, "conflictId"));
        let Some(conflict) = self.state.conflicts.iter()
            .find(|conflict| conflict.id == id && conflict.initiator_seat == actor)
        else {
            return rejected("That Babylon 4 reward changed.");
        };
        if option != "decline" {
            let live = match self.state.instances.get(source_id) {
                Some(source) => {
                    self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && Some(source.entry_generation) == number(pending, "generation")
                }
                None => false,
            };
            if !live
                || self.state.instances.get(option).is_none_or(|target| Some(target.entry_generation) != offered(pending, option))
                || !self.nug_mark_targets(conflict, actor)?.iter().any(|target| target == option)
            {
                return rejected("Choose a current unmarked Inner Circle participant.");
            }
            let start = self.state.operations.len();
            let op = literal(json!({"op": "addMark", "mark": "destiny", "amount": 1}))?;
            self.with_conflict_benefit(id, |engine| engine.apply_ops(actor, source_id, &[op], &[option.to_owned()]))?;
            for receipt in self.state.operations.iter_mut().skip(start) {
                receipt.causal_rule_id = Some(source_id.to_owned());
            }
        }
        self.continue_resolved_conflict(id)
    }

    // ts: Engine.recordOngoingMasterWin
    pub(super) fn record_ongoing_master_win(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.recurring_kind == Some(crate::model::ConflictStateRecurringKind::Thirdspace)
            || conflict.won != Some(true)
            || !self.conflict_participation_unrestricted(conflict)?
                && super::content::get_behavior(Some(&conflict.behavior_id))?
                    .is_none_or(|behavior| behavior.id != "conflict.show-the-colors")
        {
            return Ok(());
        }
        let key = format!("master:{}", conflict.r#type);
        let mut agendas = Vec::new();
        for source in self.state.instances.values() {
            if source.zone == ZoneName::Agenda
                && source.controller_seat == conflict.initiator_seat
                && self.in_play(source)
                && !source.face_down
                && self.ongoing_kind(source)? == Some(OngoingCardPolicy::MasterAll)
            {
                agendas.push(source.id.clone());
            }
        }
        for source in agendas {
            self.count_effect(&source, key.clone())?;
        }
        Ok(())
    }

    // ts: Engine.forcedCommitmentLoss
    pub(super) fn forced_commitment_loss(&self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if !conflict.war || !self.war_needs_two_fleets(conflict)? {
            return Ok(false);
        }
        let mut fleets: Vec<&str> = Vec::new();
        for entry in conflict.commitments.iter().chain(conflict.supplied_strength.iter().flatten()) {
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
            if entry.role == CommitmentRole::Support
                && entry.side_seat == conflict.initiator_seat
                && self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
                && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
                && !fleets.contains(&card.id.as_str())
            {
                fleets.push(&card.id);
            }
        }
        Ok(fleets.len() < 2)
    }

    fn war_needs_two_fleets(&self, conflict: &ConflictState) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| e.war_needs_two_supporting_fleets == Some(true))
                })
            {
                continue;
            }
            for seat in self.faction_enhancement_targets(source)? {
                if self.conflict_targets_controller(conflict, &seat)? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }
}
