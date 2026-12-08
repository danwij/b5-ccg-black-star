//! The order of simultaneous discards (`discard-order.ts` and its engine callers). Several cards
//! of one owner entering the discard pile during a command pause it: the owner picks the order
//! one card at a time, and the last pick replays the original command from its checkpoint with
//! the chosen order.

use super::{
    Engine, NativeOffers,
    error::{EngineError, EngineResult},
};
use crate::model::{
    BatchKeyChooserOrder, CardInstance, ContinuityRuleChoice, DiscardCommandContinuation, DiscardOrderBatch, DiscardOrderBatchOwners,
    GuardedDiscardContinuation, IdGeneration, JsRecord, KeyChooserOptionId, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// The card IDs of one owner's batch.
pub(crate) fn batch_card_ids(owner: &DiscardOrderBatchOwners) -> Vec<String> {
    owner
        .cards
        .iter()
        .map(|card| card.instance_id.clone())
        .collect()
}

impl Engine {
    // ts: Engine.discardGuards
    pub(crate) fn discard_guards(&self, target: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut eligible = Vec::new();
        for seat in &self.state.factions {
            eligible.extend(self.discard_guard_entries(&target.id, &seat.seat_id)?);
        }
        Ok(self.state.instances.values().filter(|card| eligible.iter().any(|entry| {
            entry.id == card.id && entry.generation == card.entry_generation
        })).collect())
    }

    fn discard_guard_entries(&self, target: &str, actor: &str) -> EngineResult<Vec<IdGeneration>> {
        let mut entries = Vec::new();
        for source in self.state.instances.values() {
            if source.controller_seat != actor
                || !source.face_down
                || !self.in_play(source)
                || self.contingency_host_live(source).is_none_or(|host| host.id != target)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(behavior) = self.behavior(source)?.filter(|behavior| {
                behavior.contingency.as_ref().is_some_and(|c| c.prevent_host_discard == Some(true))
            }) else {
                continue;
            };
            if behavior.id != "contingency.guarded-resource" || self.state.card_play_window.is_some() {
                return Err(EngineError::Unsupported("protectEnhancementDiscard: a different guard or reveal window"));
            }
            if self.recurring_free_reveal(source)
                || self.actor_spendable(actor)? >= self.agenda_round_fee(actor)?
            {
                entries.push(IdGeneration { id: source.id.clone(), generation: source.entry_generation });
            }
        }
        Ok(entries)
    }

    pub(super) fn protect_enhancement_discard(&mut self, target: &str) -> EngineResult<bool> {
        let (Some(checkpoint), Some(executing)) = (
            self.context.command_checkpoint.as_ref(),
            self.context.executing_command.as_ref(),
        ) else {
            return Ok(false);
        };
        let target_card = self.instance(target)?;
        let generation = target_card.entry_generation;
        let name = self.def(target_card)?.name.clone();
        for actor in self.turn_order() {
            let entries = self.discard_guard_entries(target, &actor)?;
            if entries.is_empty() {
                continue;
            }
            let refs: Vec<_> = entries.iter().map(|entry| (&entry.id, entry.generation)).collect();
            let key = serde_json::to_string(&(target, generation, &actor, refs))
                .map_err(|error| EngineError::Unrepresentable(format!("guarded discard key: {error}")))?;
            let replay = self.context.replaying_command.as_ref();
            let answer = replay.and_then(|frame| frame.guard_answers.as_ref())
                .and_then(|answers| answers.get(self.context.guard_answer_cursor));
            if let Some(answer) = answer {
                if answer.key != key || answer.chooser != actor {
                    return rejected("The discard protection trace diverged.");
                }
                let option = answer.option_id.clone();
                self.context.guard_answer_cursor += 1;
                if option == "decline" {
                    continue;
                }
                if !entries.iter().any(|entry| entry.id == option) {
                    return rejected("That protection source changed.");
                }
                self.agenda_round_reveal(&option, &actor)?;
                let guard_name = self.def(self.instance(&option)?)?.name.clone();
                self.instance_mut(&option)?.face_down = false;
                self.log("public", &format!("{guard_name} prevents the discard of {name}."), None)?;
                self.remove_instance(&option, ZoneName::Discard)?;
                return Ok(true);
            }
            let mut options = vec![json!({"id":"decline","label":"Do not prevent the discard"})];
            for entry in &entries {
                let name = &self.def(self.instance(&entry.id)?)?.name;
                options.push(json!({"id":entry.id,"label":format!("Reveal {name}")}));
            }
            let question_source = match entries.as_slice() {
                [entry] => Some(entry.id.clone()),
                _ => None,
            };
            let (root_checkpoint, root_actor, root_command, answers, discard_answers, guard_answers) =
                match replay {
                    Some(frame) => (frame.checkpoint.clone(), frame.actor.clone(), frame.command.clone(),
                        frame.answers.clone(), frame.discard_answers.clone(), frame.guard_answers.clone()),
                    None => (checkpoint.clone(), executing.actor.clone(), executing.command.clone(),
                        Vec::new(), None, None),
                };
            self.state.guarded_discard_continuation = Some(Box::new(GuardedDiscardContinuation {
                checkpoint: root_checkpoint, actor: root_actor, command: root_command, answers,
                unsettled_discard_ids: None, discard_answers, guard_answers, key: key.clone(),
                chooser: actor.clone(), target_id: target.to_owned(), target_generation: generation,
                guards: entries, batch: None, batch_key: None, selected: None, pending_ids: None,
                source_id: None, generation: None, kind: None, options: None, packet: None, packet_key: None,
            }));
            let choice = self.choice(json!({
                "questionSourceId":question_source,"chooserSeat":actor,"kind":"list",
                "optional":true,"visibility":"chooser","min":1,"max":1,"options":options,
                "prompt":format!("Reveal a contingency to prevent discarding {name}?"),
                "publicPrompt":format!("{} may protect an enhancement.",self.name(&actor)),
            }), super::helpers::literal(json!({"flow":"guarded-discard","key":key}))?)?;
            self.prompt(choice);
            return Err(EngineError::Paused);
        }
        Ok(false)
    }

    // ts: Engine.continuityRuleDecision
    /// The recorded answer of a replayed rule choice, or prompt for it and pause the command.
    /// `None` outside a command.
    pub(super) fn continuity_rule_decision(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        parts: Vec<Value>,
        mut options: Vec<Value>,
        private: bool,
    ) -> EngineResult<Option<String>> {
        let (Some(checkpoint), Some(executing)) = (
            self.context.command_checkpoint.as_ref(),
            self.context.executing_command.as_ref(),
        ) else {
            return Ok(None);
        };
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let face_down = source.face_down;
        if face_down && !self.recurring_free_reveal(source)
            && self.actor_spendable(actor)? < self.agenda_round_fee(actor)?
        {
            options.retain(|option| option.get("id").and_then(Value::as_str) != Some("reveal"));
        }
        let ids: Vec<String> = options
            .iter()
            .filter_map(|option| option.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
        let mut key_parts = vec![json!(kind), json!(source_id), json!(generation)];
        key_parts.extend(parts);
        let key = serde_json::to_string(&key_parts)
            .map_err(|error| EngineError::Unrepresentable(format!("rule choice key: {error}")))?;
        let replay = self.context.replaying_command.as_ref();
        if let Some(answer) = replay
            .and_then(|frame| frame.guard_answers.as_ref())
            .and_then(|answers| answers.get(self.context.guard_answer_cursor))
        {
            if answer.key != key || answer.chooser != actor || !ids.contains(&answer.option_id) {
                return rejected("That rule response trace changed.");
            }
            let option = answer.option_id.clone();
            self.context.guard_answer_cursor += 1;
            return Ok(Some(option));
        }
        let (root_checkpoint, root_actor, root_command, answers, discard_answers, guard_answers) =
            match replay {
                Some(frame) => (frame.checkpoint.clone(), frame.actor.clone(), frame.command.clone(),
                    frame.answers.clone(), frame.discard_answers.clone(), frame.guard_answers.clone()),
                None => (checkpoint.clone(), executing.actor.clone(), executing.command.clone(),
                    Vec::new(), None, None),
            };
        self.state.continuity_rule_choice = Some(Box::new(ContinuityRuleChoice {
            checkpoint: root_checkpoint, actor: root_actor, command: root_command, answers,
            unsettled_discard_ids: None, discard_answers, guard_answers, key: key.clone(),
            chooser: actor.to_owned(), source_id: source_id.to_owned(), generation,
            kind: kind.to_owned(), options: ids, batch: None, batch_key: None, selected: None,
            pending_ids: None, target_id: None, target_generation: None, guards: None, packet: None,
            packet_key: None,
        }));
        let name = self.def(self.instance(source_id)?)?.name.clone();
        let hidden = private || face_down;
        let public_prompt = if hidden {
            format!("{} has an optional response.", self.name(actor))
        } else {
            format!("{} may use {name}.", self.name(actor))
        };
        let choice = self.choice(json!({
            "questionSourceId":source_id,"chooserSeat":actor,"kind":"list","optional":true,
            "visibility":if hidden {"chooser"} else {"public"},"prompt":format!("Use {name}?"),
            "publicPrompt":public_prompt,"options":options,"min":1,"max":1,
        }), super::helpers::literal(json!({"flow":"continuity-rule-choice","key":key}))?)?;
        self.prompt(choice);
        Err(EngineError::Paused)
    }

    // ts: the `continuity-rule-choice` flow of Engine.resolveChoice
    pub(super) fn finish_continuity_rule_choice(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let Some(mut frame) = self.state.continuity_rule_choice.clone().filter(|frame| {
            pending.resume.get("key").and_then(Value::as_str) == Some(frame.key.as_str())
                && frame.chooser == actor
                && frame.options.iter().any(|id| id == option)
        }) else {
            return rejected("That rule response changed.");
        };
        frame.guard_answers.get_or_insert_with(Vec::new).push(KeyChooserOptionId {
            key: frame.key.clone(), chooser: actor.to_owned(), option_id: option.to_owned(),
        });
        self.replay_rule_command(Box::new(DiscardCommandContinuation {
            batch: frame.batch.unwrap_or(DiscardOrderBatch {owners: Vec::new()}),
            batch_key: frame.batch_key.unwrap_or_default(), selected: frame.selected.unwrap_or_default(),
            pending_ids: frame.pending_ids, checkpoint: frame.checkpoint, actor: frame.actor,
            command: frame.command, answers: frame.answers, unsettled_discard_ids: frame.unsettled_discard_ids,
            discard_answers: frame.discard_answers, guard_answers: frame.guard_answers, key: Some(frame.key),
            chooser: Some(frame.chooser), target_id: None, target_generation: None,
            guards: frame.guards, source_id: Some(frame.source_id), generation: None, kind: None, options: None,
            packet: frame.packet, packet_key: frame.packet_key,
        }))
    }

    pub(super) fn finish_guarded_discard(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let mut frame = self.state.guarded_discard_continuation.clone()
            .ok_or_else(|| EngineError::Rejected("That discard protection changed.".to_owned()))?;
        if frame.chooser != actor || pending.resume.get("key").and_then(Value::as_str) != Some(frame.key.as_str()) {
            return rejected("That discard protection changed.");
        }
        if self.state.instances.get(&frame.target_id)
            .is_none_or(|target| target.entry_generation != frame.target_generation)
        {
            return rejected("The enhancement entry changed.");
        }
        if option != "decline" {
            let current = self.discard_guard_entries(&frame.target_id, actor)?;
            if !frame.guards.iter().any(|guard| guard.id == option && current.contains(guard)) {
                return rejected("That contingency changed.");
            }
        }
        frame.guard_answers.get_or_insert_with(Vec::new).push(KeyChooserOptionId {
            key: frame.key.clone(), chooser: actor.to_owned(), option_id: option.to_owned(),
        });
        self.replay_rule_command(Box::new(DiscardCommandContinuation {
            batch: frame.batch.unwrap_or(DiscardOrderBatch {owners: Vec::new()}),
            batch_key: frame.batch_key.unwrap_or_default(), selected: frame.selected.unwrap_or_default(),
            pending_ids: frame.pending_ids, checkpoint: frame.checkpoint, actor: frame.actor,
            command: frame.command, answers: frame.answers, unsettled_discard_ids: frame.unsettled_discard_ids,
            discard_answers: frame.discard_answers, guard_answers: frame.guard_answers, key: Some(frame.key),
            chooser: Some(frame.chooser), target_id: Some(frame.target_id), target_generation: Some(frame.target_generation),
            guards: Some(frame.guards), source_id: None, generation: None, kind: None, options: None,
            packet: None, packet_key: None,
        }))
    }

    /// `finishDiscardOrder`'s validation of one owner's batch and answer.
    fn check_discard_order(
        &self,
        owner: &DiscardOrderBatchOwners,
        answer: &[String],
    ) -> EngineResult<()> {
        let ids = batch_card_ids(owner);
        if ids.is_empty() || super::zones::repeats(&ids) {
            return rejected("Invalid discard-order batch.");
        }
        for reference in &owner.cards {
            let current = self
                .state
                .instances
                .get(&reference.instance_id)
                .is_some_and(|card| {
                    card.zone == ZoneName::Discard
                        && card.owner_seat == owner.owner_seat
                        && card.entry_generation == reference.generation
                });
            if !current {
                return rejected("That discarded card's entry changed.");
            }
        }
        let previous = self.checked_discard_pile(&owner.owner_seat, &ids)?;
        if previous != owner.previous_top_to_bottom {
            return rejected("That discard pile changed while ordering.");
        }
        if answer.len() != ids.len()
            || super::zones::repeats(answer)
            || answer.iter().any(|id| !ids.contains(id))
        {
            return rejected("Choose the exact order of all simultaneously discarded cards.");
        }
        Ok(())
    }

    // ts: finishDiscardOrder (discard-order.ts), for one owner
    /// Put the batch on top of the owner's pile in the answered order.
    pub(crate) fn finish_discard_order(
        &mut self,
        owner: &DiscardOrderBatchOwners,
        answer: &[String],
    ) -> EngineResult<()> {
        self.check_discard_order(owner, answer)?;
        let mut next = answer.to_vec();
        next.extend(owner.previous_top_to_bottom.iter().cloned());
        self.state
            .discard_order
            .get_or_insert_with(JsRecord::new)
            .insert(owner.owner_seat.clone(), next)?;
        Ok(())
    }

    /// Order the multi-card batch of one owner during a command: take the replayed answer, or
    /// pause the command and ask the owner.
    pub(crate) fn order_discard_batch(
        &mut self,
        owner: DiscardOrderBatchOwners,
        pending_ids: &[String],
    ) -> EngineResult<()> {
        let batch_key = serde_json::to_string(&(self.context.discard_batch_serial, &owner))
            .map_err(|error| EngineError::Unrepresentable(format!("discard batch key: {error}")))?;
        self.context.discard_batch_serial += 1;
        let answer = self
            .context
            .replaying_command
            .as_ref()
            .and_then(|frame| frame.discard_answers.as_ref())
            .and_then(|answers| answers.get(self.context.discard_answer_cursor))
            .cloned();
        if let Some(answer) = answer {
            if answer.batch_key != batch_key || answer.chooser != owner.owner_seat {
                return rejected("The discard-order continuation diverged.");
            }
            self.finish_discard_order(&owner, &answer.order)?;
            self.context.discard_answer_cursor += 1;
            self.state.next_serial += super::helpers::length_i64(
                owner.cards.len().saturating_sub(1),
                "discard order serials",
            )?;
            self.state.active_seat = Some(owner.owner_seat);
            return Ok(());
        }
        // `this.replayingCommand ?? {checkpoint, actor, command, answers: []}`
        let mut frame = match &self.context.replaying_command {
            Some(root) => (**root).clone(),
            None => {
                let (Some(checkpoint), Some(executing)) = (
                    &self.context.command_checkpoint,
                    &self.context.executing_command,
                ) else {
                    return rejected(
                        "Simultaneous discards require an authoritative ordering decision.",
                    );
                };
                DiscardCommandContinuation {
                    batch: DiscardOrderBatch { owners: Vec::new() },
                    batch_key: String::new(),
                    selected: Vec::new(),
                    pending_ids: None,
                    checkpoint: checkpoint.clone(),
                    actor: executing.actor.clone(),
                    command: executing.command.clone(),
                    answers: Vec::new(),
                    unsettled_discard_ids: None,
                    discard_answers: None,
                    guard_answers: None,
                    key: None,
                    chooser: None,
                    target_id: None,
                    target_generation: None,
                    guards: None,
                    source_id: None,
                    generation: None,
                    kind: None,
                    options: None,
                    packet: None,
                    packet_key: None,
                }
            }
        };
        frame.batch = DiscardOrderBatch {
            owners: vec![owner],
        };
        frame.batch_key = batch_key;
        frame.selected = Vec::new();
        frame.pending_ids = Some(pending_ids.to_vec());
        self.state.discard_command_continuation = Some(Box::new(frame));
        self.prompt_discard_order()?;
        Err(EngineError::Paused)
    }

    // ts: Engine.promptDiscardOrder
    fn prompt_discard_order(&mut self) -> EngineResult<()> {
        let frame = self
            .state
            .discard_command_continuation
            .as_ref()
            .ok_or(EngineError::Invariant("no discard-order continuation"))?;
        let owner = frame
            .batch
            .owners
            .first()
            .ok_or(EngineError::Invariant("a discard-order batch has no owner"))?;
        let position = frame.selected.len() + 1;
        let mut options = Vec::new();
        for card in &owner.cards {
            if frame.selected.contains(&card.instance_id) {
                continue;
            }
            let instance = self
                .state
                .instances
                .get(&card.instance_id)
                .ok_or(EngineError::Invariant("a discarded card is missing"))?;
            options.push(json!({ "id": card.instance_id, "label": self.def(instance)?.name }));
        }
        let partial = json!({
            "chooserSeat": owner.owner_seat,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose discard position {position} from the top."),
            "publicPrompt": format!("{} is ordering simultaneous discards.", self.name(&owner.owner_seat)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("discard-command-order"));
        resume.insert("batchKey".to_owned(), Value::from(frame.batch_key.as_str()));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishDiscardCommandOrder
    pub(crate) fn finish_discard_command_order(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let Some(mut frame) = self.state.discard_command_continuation.clone() else {
            return rejected("That discard ordering decision changed.");
        };
        let Some(owner) = frame.batch.owners.first().cloned() else {
            return rejected("That discard ordering decision changed.");
        };
        if pending.resume.get("batchKey").and_then(Value::as_str) != Some(frame.batch_key.as_str())
            || owner.owner_seat != actor
        {
            return rejected("That discard ordering decision changed.");
        }
        let ids = batch_card_ids(&owner);
        // `finishDiscardOrder` on a copy: the entries and pile must still be as prepared.
        self.check_discard_order(&owner, &ids)?;
        if !ids.iter().any(|id| id == option) || frame.selected.iter().any(|id| id == option) {
            return rejected("Choose a remaining discarded card.");
        }
        frame.selected.push(option.to_owned());
        let remaining: Vec<String> = ids
            .iter()
            .filter(|id| !frame.selected.contains(id))
            .cloned()
            .collect();
        if remaining.len() > 1 {
            self.state.discard_command_continuation = Some(frame);
            return self.prompt_discard_order();
        }
        let mut order = frame.selected.clone();
        order.extend(remaining);
        let answer = BatchKeyChooserOrder {
            batch_key: frame.batch_key.clone(),
            chooser: actor.to_owned(),
            order,
        };
        frame
            .discard_answers
            .get_or_insert_with(Vec::new)
            .push(answer);
        self.replay_rule_command(frame)
    }

    // ts: Engine.replayRuleCommand
    /// Run the paused command again from its checkpoint with the answers collected so far, then
    /// settle: the answering command does nothing after it.
    pub(super) fn replay_rule_command(&mut self, frame: Box<DiscardCommandContinuation>) -> EngineResult<()> {
        // `monitoredNegotiationTransport` carries nothing without monitored deals.
        if self.state.monitored_deals.is_some() {
            return Err(EngineError::Unsupported(
                "replayRuleCommand: monitored negotiation",
            ));
        }
        let version = self.state.version;
        let receipts = std::mem::take(&mut self.state.receipts);
        *self.state = (*frame.checkpoint).clone();
        // A new state object has no performer records.
        self.offers = NativeOffers::default();
        let actor = frame.actor.clone();
        let command = frame.command.clone();
        let answers = frame.discard_answers.as_ref().map_or(0, Vec::len);
        let guard_answers = frame.guard_answers.as_ref().map_or(0, Vec::len);
        let damage_answers = frame.answers.len();
        self.context.replaying_command = Some(frame);
        self.context.discard_answer_cursor = 0;
        self.context.guard_answer_cursor = 0;
        self.context.damage_answer_cursor = 0;
        self.context.damage_packet_serial = 0;
        self.context.discard_batch_serial = 0;
        let outcome = self.execute_command_body(&actor, &command);
        // `finally`: the transport fields survive the replay.
        self.state.version = version;
        for (id, receipt) in receipts.into_inner() {
            self.state.receipts.insert(id, receipt)?;
        }
        if let Some(error) = outcome? {
            return Err(EngineError::Rejected(error.message));
        }
        if self.context.discard_answer_cursor != answers || self.context.guard_answer_cursor != guard_answers
            || self.context.damage_answer_cursor != damage_answers
        {
            return rejected("The rule decision trace no longer matches this command.");
        }
        Err(EngineError::Settled)
    }
}
