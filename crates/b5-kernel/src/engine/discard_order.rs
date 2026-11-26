//! The order of simultaneous discards (`discard-order.ts` and its engine callers). Several cards
//! of one owner entering the discard pile during a command pause it: the owner picks the order
//! one card at a time, and the last pick replays the original command from its checkpoint with
//! the chosen order.

use super::{
    Engine, NativeOffers,
    error::{EngineError, EngineResult},
};
use crate::model::{
    BatchKeyChooserOrder, DiscardCommandContinuation, DiscardOrderBatch, DiscardOrderBatchOwners,
    JsRecord, PendingChoice, ZoneName,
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
    /// settle: the answering command does nothing after it. Only discard-order frames replay.
    fn replay_rule_command(&mut self, frame: Box<DiscardCommandContinuation>) -> EngineResult<()> {
        if !frame.answers.is_empty()
            || frame
                .guard_answers
                .as_ref()
                .is_some_and(|answers| !answers.is_empty())
        {
            return Err(EngineError::Unsupported(
                "replayRuleCommand: damage or guard answers",
            ));
        }
        // `monitoredNegotiationTransport` carries nothing without monitored deals.
        if self.state.monitored_deals.is_some() {
            return Err(EngineError::Unsupported(
                "replayRuleCommand: monitored negotiation",
            ));
        }
        let version = self.state.version;
        let receipts = std::mem::take(&mut self.state.receipts);
        self.state = (*frame.checkpoint).clone();
        // A new state object has no performer records.
        self.offers = NativeOffers::default();
        let actor = frame.actor.clone();
        let command = frame.command.clone();
        let answers = frame.discard_answers.as_ref().map_or(0, Vec::len);
        self.context.replaying_command = Some(frame);
        self.context.discard_answer_cursor = 0;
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
        if self.context.discard_answer_cursor != answers {
            return rejected("The rule decision trace no longer matches this command.");
        }
        Err(EngineError::Settled)
    }
}
