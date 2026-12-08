//! Overwhelmed: the `conflictInitiated` response window (`promptOverwhelmed`, its reveal and its
//! `finishResponseWindow` step) and the `overwhelmed-target` / `overwhelmed-negate` answers.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    CardInstance, CardType, ConflictState, ConflictStateStatus, ContingencyTrigger, ContinuityCardPolicy,
    MobilizationInitiation, Pending, PendingChoice, SupportOrOppose, ZoneName,
};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.overwhelmedTargets
    pub(super) fn overwhelmed_targets(&self, conflict: &ConflictState) -> EngineResult<Vec<&CardInstance>> {
        let Some(seat) = conflict.target_faction_seat.as_deref().filter(|seat| !seat.is_empty()) else {
            return Ok(Vec::new());
        };
        if conflict.target_card_id.as_deref().is_some_and(|id| !id.is_empty())
            || conflict.target_location_id.as_deref().is_some_and(|id| !id.is_empty())
        {
            return Ok(Vec::new());
        }
        let mut targets = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            if self.in_play(card)
                && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                && !card.rotated
                && !card.neutralized
                && !self.effect_untargetable(card)?
                && (self.can_participate(card, conflict, SupportOrOppose::Support, &card.controller_seat)?
                    || self.can_participate(card, conflict, SupportOrOppose::Oppose, &card.controller_seat)?)
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    // ts: Engine.overwhelmedPayers
    fn overwhelmed_payers(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let mut payers = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.can_rotate_card(card, actor, RotationPurpose::Cost)?
                && self.payment_spendable(seat)? >= self.host_rotate_influence_cost(card)?
                && (seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()) || self.assistant_for(seat, card)?)
            {
                payers.push(card);
            }
        }
        Ok(payers)
    }

    fn live_host(&self, card: &CardInstance) -> bool {
        self.contingency_host_live(card).is_some()
    }

    // ts: Engine.promptOverwhelmed
    pub(super) fn prompt_overwhelmed(&mut self) -> EngineResult<bool> {
        if self.state.mobilization_initiation.is_some()
            || self.state.continuity_anytime_resume.is_some()
            || self.state.continuity_rule_choice.is_some()
        {
            return Ok(false);
        }
        let conflicts: Vec<String> = self.state.conflicts.iter()
            .filter(|c| c.status == ConflictStateStatus::Initiated && !c.face_down)
            .map(|c| c.id.clone())
            .collect();
        for conflict_id in conflicts {
            let key = format!("overwhelmed:{conflict_id}");
            let mut sources = Vec::new();
            for source in self.state.instances.values() {
                if source.face_down
                    && self.in_play(source)
                    && self.continuity_kind(source)? == Some(ContinuityCardPolicy::Overwhelmed)
                {
                    sources.push(source.id.clone());
                }
            }
            let mut eligible = false;
            for id in sources {
                let source = self.instance(&id)?;
                if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|n| *n != 0) {
                    continue;
                }
                self.instance_mut(&id)?.effect_counters.get_or_insert_default().insert(key.clone(), 1)?;
                let source = self.instance(&id)?;
                let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id)
                    .ok_or(EngineError::Invariant("promptOverwhelmed: the conflict vanished"))?;
                if source.controller_seat == conflict.initiator_seat
                    && conflict.target_faction_seat.as_deref()
                        .is_some_and(|target| !target.is_empty() && target != conflict.initiator_seat)
                    && !self.host_text_blanked(source)?
                    && self.live_host(source)
                    && !self.overwhelmed_targets(conflict)?.is_empty()
                {
                    eligible = true;
                }
            }
            if !eligible {
                continue;
            }
            let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id)
                .ok_or(EngineError::Invariant("promptOverwhelmed: the conflict vanished"))?;
            let initiation = MobilizationInitiation {
                conflict_id: conflict.id.clone(),
                actor: conflict.initiator_seat.clone(),
                target: conflict.target_faction_seat.clone().unwrap_or_default(),
                active_seat: self.state.active_seat.clone(),
                response_queue: self.state.response_queue.clone(),
                response_index: self.state.response_index,
                revealed_this_trigger: self.state.revealed_this_trigger.clone(),
                trigger_serial: self.state.trigger_serial,
            };
            self.state.continuity_anytime_resume = Some(Pending { pending: self.state.pending.clone() });
            self.state.mobilization_initiation = Some(initiation);
            // ts: Engine.openResponses
            self.state.trigger_serial += 1;
            self.state.revealed_this_trigger = Vec::new();
            self.state.response_queue = self.turn_order();
            self.state.response_index = 0;
            self.prompt_board_response(ContingencyTrigger::ConflictInitiated)?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.contingencyMatchesTrigger, for Overwhelmed
    pub(super) fn overwhelmed_reveal_eligible(&self, card: &CardInstance, trigger: ContingencyTrigger) -> EngineResult<bool> {
        let Some(initiation) = self.state.mobilization_initiation.as_ref() else { return Ok(false) };
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == initiation.conflict_id) else {
            return Ok(false);
        };
        Ok(trigger == ContingencyTrigger::ConflictInitiated
            && conflict.status == ConflictStateStatus::Initiated
            && card.controller_seat == initiation.actor
            && card.face_down
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && self.live_host(card)
            && !self.overwhelmed_targets(conflict)?.is_empty())
    }

    // ts: Engine.finishResponseWindow, for `conflictInitiated`
    pub(super) fn finish_conflict_initiated_responses(&mut self) -> EngineResult<()> {
        let initiation = self.state.mobilization_initiation.take();
        let previous = self.state.continuity_anytime_resume.take().and_then(|resume| resume.pending);
        if let Some(initiation) = initiation {
            self.state.active_seat = initiation.active_seat;
            self.state.response_queue = initiation.response_queue;
            self.state.response_index = initiation.response_index;
            self.state.revealed_this_trigger = initiation.revealed_this_trigger;
            self.state.trigger_serial = initiation.trigger_serial;
        }
        self.state.pending = None;
        let Some(previous) = previous else { return Ok(()) };
        match previous.flow() {
            Some("action") => self.prompt_action(false),
            Some("declare") => self.prompt_conflict(),
            _ => {
                self.prompt(previous);
                Ok(())
            }
        }
    }

    // ts: Engine.resolveResponse, the plain reveal of a `conflictInitiated` contingency
    pub(super) fn reveal_conflict_initiated(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let card = self.state.instances.get(id).filter(|card| {
            card.controller_seat == actor
                && pending.resume.get("entries").filter(|entries| !entries.is_null()).is_none_or(|entries| {
                    entries.get(id).and_then(Value::as_i64) == Some(card.entry_generation)
                })
        }).ok_or_else(|| EngineError::Rejected("That contingency cannot be revealed.".to_owned()))?;
        if !self.matches_board_trigger(card, ContingencyTrigger::ConflictInitiated)? {
            return Err(EngineError::Rejected("That contingency cannot be revealed now.".to_owned()));
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return Err(EngineError::Rejected("That contingency already answered this occurrence.".to_owned()));
        }
        let behavior = self.behavior(card)?;
        let contingency = behavior.as_ref().and_then(|behavior| behavior.contingency.as_ref());
        if contingency.is_some_and(|c| c.continuity_policy != Some(ContinuityCardPolicy::Overwhelmed)) {
            return Err(EngineError::Unsupported("resolveResponse: another conflictInitiated reveal"));
        }
        let ops = contingency.map(|c| c.ops.clone()).unwrap_or_default();
        let definition_id = card.definition_id.clone();
        let host = card.attached_to.clone().filter(|host| !host.is_empty());
        self.state.revealed_this_trigger.push(definition_id);
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        self.move_zone(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        // ts: Engine.contingencyRevealTargets
        let targets: Vec<String> = if contingency.is_some() { host.into_iter().collect() } else { Vec::new() };
        self.apply_ops(actor, id, &ops, &targets)?;
        if self.pending_flow() == Some("continuity-card") {
            return Ok(());
        }
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        self.prompt_board_response(ContingencyTrigger::ConflictInitiated)
    }

    // ts: Engine.applyContinuityCard, overwhelmed
    pub(super) fn continuity_overwhelmed(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let expired = || EngineError::Rejected("That initiation response expired.".to_owned());
        let initiation = self.state.mobilization_initiation.as_ref().ok_or_else(expired)?;
        let conflict = self.state.conflicts.iter().find(|c| c.id == initiation.conflict_id).ok_or_else(expired)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for target in self.overwhelmed_targets(conflict)? {
            options.push(json!({"id": target.id, "label": self.def(target)?.name}));
            entries.insert(target.id.clone(), json!(target.entry_generation));
        }
        let mut data = Map::new();
        data.insert("conflictId".to_owned(), json!(conflict.id));
        data.insert("targetSeat".to_owned(), json!(initiation.target));
        data.insert("entries".to_owned(), Value::Object(entries));
        self.continuity_prompt_with(actor, source_id, "overwhelmed-target", options, data, false)
    }

    // ts: Engine.finishContinuityCard, overwhelmed-target and overwhelmed-negate
    pub(super) fn answer_overwhelmed(&mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_id = text("sourceId");
        let source = self.state.instances.get(&source_id)
            .filter(|source| resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn))
            .ok_or_else(|| EngineError::Rejected("That effect entry expired.".to_owned()))?;
        let source_id = source.id.clone();
        let conflict_id = text("conflictId");
        let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id);
        if kind == "overwhelmed-target" {
            let target = self.state.instances.get(option)
                .filter(|card| resume.get("entries").and_then(|entries| entries.get(option))
                    .and_then(Value::as_i64) == Some(card.entry_generation))
                .ok_or_else(|| EngineError::Rejected("That selected entry changed.".to_owned()))?;
            let Some(conflict) = conflict else {
                return Err(EngineError::Rejected("That rotation target can no longer participate.".to_owned()));
            };
            if !self.overwhelmed_targets(conflict)?.iter().any(|t| t.id == target.id) {
                return Err(EngineError::Rejected("That rotation target can no longer participate.".to_owned()));
            }
            let target_seat = text("targetSeat");
            let mut options = vec![json!({"id": "allow", "label": "Allow the selected card to rotate"})];
            for payer in self.overwhelmed_payers(&target_seat)? {
                options.push(json!({"id": payer.id, "label": format!("Rotate {} to negate Overwhelmed", self.def(payer)?.name)}));
            }
            let mut data = Map::new();
            data.insert("effectActor".to_owned(), json!(actor));
            data.insert("targetId".to_owned(), json!(target.id));
            data.insert("targetGeneration".to_owned(), json!(target.entry_generation));
            data.insert("conflictId".to_owned(), json!(conflict.id));
            return self.continuity_prompt_with(&target_seat, &source_id, "overwhelmed-negate", options, data, false);
        }
        let changed = || EngineError::Rejected("That response target changed.".to_owned());
        let target_id = text("targetId");
        let target = self.state.instances.get(&target_id)
            .filter(|target| resume.get("targetGeneration").and_then(Value::as_i64) == Some(target.entry_generation))
            .ok_or_else(changed)?;
        let conflict = conflict.ok_or_else(changed)?;
        if !self.overwhelmed_targets(conflict)?.iter().any(|t| t.id == target.id) {
            return Err(changed());
        }
        if option == "allow" {
            let op = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
            self.apply_ops(&text("effectActor"), &source_id, &[op], &[target_id])?;
        } else {
            if !self.overwhelmed_payers(actor)?.iter().any(|payer| payer.id == option) {
                return Err(EngineError::Rejected("That Ambassador or Assistant cannot rotate.".to_owned()));
            }
            self.rotate_by_controller(option, actor, RotationPurpose::Cost)?;
            self.begin_card_action(option, "overwhelmed-negation")?;
        }
        self.prompt_board_response(ContingencyTrigger::ConflictInitiated)
    }
}
