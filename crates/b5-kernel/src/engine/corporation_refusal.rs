//! A refused Corporation payment: no willing player covers what the payer cannot. The command is
//! undone, and its player abandons it or proposes the payment again.

use super::{
    Engine, ExecutingCommand, NativeOffers,
    error::{EngineError, EngineResult, PaymentRefusal},
    helpers::literal,
};
use crate::model::{MatchCommand, MatchState, PendingChoice, PhaseName, ZoneName};
use serde_json::{Map, Value, json};

impl Engine {
    /// A checkpoint replaces the state; the version and the receipts of the transport stay.
    fn restore_refused_checkpoint(&mut self, checkpoint: MatchState) -> EngineResult<()> {
        let version = self.state.version;
        let receipts = std::mem::take(&mut self.state.receipts);
        *self.state = checkpoint;
        // A new state object has no performer records.
        self.offers = NativeOffers::default();
        self.state.version = version;
        for (id, receipt) in receipts.into_inner() {
            self.state.receipts.insert(id, receipt)?;
        }
        Ok(())
    }

    // ts: Engine.offerCorporationRefusal
    pub(super) fn offer_corporation_refusal(&mut self, refusal: &PaymentRefusal) -> EngineResult<()> {
        let context = &self.context;
        let (checkpoint, retry_actor, retry_command) =
            match (&context.replaying_command, &context.command_checkpoint, &context.executing_command) {
                (Some(frame), _, _) => (frame.checkpoint.clone(), frame.actor.clone(), frame.command.clone()),
                (None, Some(checkpoint), Some(command)) => {
                    (Box::new((**checkpoint).clone()), command.actor.clone(), command.command.clone())
                }
                _ => {
                    return Err(EngineError::Rejected(
                        "A refused application needs its native command boundary.".to_owned(),
                    ));
                }
            };
        self.restore_refused_checkpoint(*checkpoint)?;
        let unrepresentable = |error: serde_json::Error| EngineError::Unrepresentable(error.to_string());
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("corporation-refusal"));
        resume.insert("actor".to_owned(), json!(refusal.actor));
        if let Some(event) = &refusal.event_id {
            resume.insert("eventId".to_owned(), json!(event));
        }
        resume.insert("checkpoint".to_owned(), self.state.to_value().map_err(unrepresentable)?);
        resume.insert("retryActor".to_owned(), json!(retry_actor));
        resume.insert("retryCommand".to_owned(), serde_json::to_value(&retry_command).map_err(unrepresentable)?);
        let choice = self.choice(json!({
            "questionSourceId": refusal.source_id, "chooserSeat": refusal.actor, "kind": "list", "optional": true,
            "visibility": "public", "prompt": "The proposed foreign application was declined.",
            "publicPrompt": format!("{} is reconsidering an unfunded action.", self.name(&refusal.actor)),
            "options": [
                {"id": "abandon", "label": "Abandon this attempted payment"},
                {"id": "retry", "label": "Propose the action's payment again"},
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.cancelStoredEventReplay
    fn cancel_stored_event_replay(&mut self, actor: &str) -> EngineResult<bool> {
        let Some(event) = self.state.premonition_replays.as_ref().and_then(|frames| frames.last())
            .filter(|frame| frame.actor == actor)
            .map(|frame| frame.event_id.clone())
        else {
            return Ok(false);
        };
        if self.state.instances.get(&event)
            .is_some_and(|source| matches!(source.zone, ZoneName::Hand | ZoneName::Submitted))
        {
            if self.state.card_play_window.as_ref().is_some_and(|window| window.source_id == event) {
                self.state.card_play_window = None;
            }
            self.move_zone(&event, ZoneName::Discard)?;
            self.instance_mut(&event)?.face_down = false;
        }
        self.finish_copied_event_choice(actor)
    }

    // ts: Engine.finishCorporationRefusal
    pub(super) fn finish_corporation_refusal(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        if text("actor") != Some(actor) || !matches!(option, "retry" | "abandon") {
            return Err(EngineError::Rejected(
                "Choose whether to retry or abandon the proposed application.".to_owned(),
            ));
        }
        let part = |key: &str| {
            pending.resume.get(key).cloned().ok_or(EngineError::Invariant("a refused payment lacks a part"))
        };
        let checkpoint = MatchState::from_value(part("checkpoint")?)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        self.restore_refused_checkpoint(checkpoint)?;
        if option == "retry" {
            let retry_actor: String = literal(part("retryActor")?)?;
            let retry_command: MatchCommand = literal(part("retryCommand")?)?;
            let checkpoint = self.context.command_checkpoint.replace(std::rc::Rc::new((*self.state).clone()));
            let command = self.context.executing_command.replace(ExecutingCommand {
                actor: retry_actor.clone(),
                command: retry_command.clone(),
            });
            let replay = self.context.replaying_command.take();
            let outcome = self.execute_command_body(&retry_actor, &retry_command);
            self.context.command_checkpoint = checkpoint;
            self.context.executing_command = command;
            self.context.replaying_command = replay;
            return match outcome? {
                Some(error) => Err(EngineError::Rejected(error.message)),
                None => Ok(()),
            };
        }
        if self.cancel_stored_event_replay(actor)? {
            return Ok(());
        }
        if let Some(event) = text("eventId").and_then(|id| self.state.instances.get_mut(id))
            && matches!(event.zone, ZoneName::Hand | ZoneName::Submitted)
        {
            event.copied_application = None;
            if event.copied_card.as_ref().is_some_and(|copy| copy.scope == crate::model::CardInstanceCopiedCardScope::Event) {
                event.copied_card = None;
            }
            event.event_application_draft = None;
            event.event_application_actual = None;
        }
        if self.cancel_foreign_payment_attempt(actor)? {
            return Ok(());
        }
        if self.state.card_play_window.as_ref()
            .is_some_and(|window| window.actor == actor && window.costs_paid != Some(true))
        {
            self.state.card_play_window = None;
        }
        self.state.pending = None;
        self.pump()?;
        if self.state.pending.is_none() && self.state.phase == PhaseName::Action {
            self.state.cursor = match self.turn_order().iter().position(|seat| seat == actor) {
                Some(seat) => super::helpers::length_i64(seat, "cursor")?,
                None => -1,
            };
            self.state.action_opportunity_seat = Some(actor.to_owned());
            self.prompt_action(false)?;
        }
        Ok(())
    }
}
