//! The command path: `Engine.apply` (admission, checkpoint, receipt), `executeCommandBody` (the
//! reconciles around `dispatch`) and `dispatch` for the setup commands.
//!
//! `apply`'s four control-flow exceptions (paused, settled, monitored warning, refused payment)
//! arise only in gameplay flows; a TypeScript `throw` (`EngineError::Rejected`) fails the command
//! with its message, as TypeScript's `catch` does. `Unsupported` propagates out of `apply`: the
//! command cannot be answered by the structural engine yet.

use super::{
    Engine, ExecutingCommand,
    error::{EngineError, EngineResult},
    post_dispatch::reconcile_restricted_influence,
    setup::CommandError,
};
use crate::model::{CommandResult, CommandResultError, MatchCommand, PreferencesValue, Status};
use serde_json::Value;

/// How many recent events a receipt carries (`receiptEvents`).
const RECEIPT_EVENTS: usize = 8;

impl Engine {
    fn reconcile_all_restricted_influence(&mut self) {
        for seat in &mut self.state.factions {
            reconcile_restricted_influence(seat);
        }
    }

    // ts: Engine.dispatch
    pub(crate) fn dispatch(
        &mut self,
        actor: &str,
        command: &MatchCommand,
    ) -> EngineResult<Option<CommandError>> {
        let kind = command.kind.as_str();
        self.state.current_args = command.args.clone();
        let args = command
            .args
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        match kind {
            "acknowledge" => return self.acknowledge(actor),
            "submitDeck" => {
                let deck = command.args.get("deck").cloned().unwrap_or(Value::Null);
                return self.submit_deck(actor, &deck);
            }
            "selectOpening" => return self.select_opening(actor, &args),
            "setPreference" => {
                let auto = super::zones::js_truthy(command.args.get("autoDeclineOptional"));
                self.state.preferences.insert(
                    actor.to_owned(),
                    PreferencesValue {
                        auto_decline_optional: auto,
                    },
                )?;
                return Ok(None);
            }
            _ => {}
        }
        if kind == "submitChoice"
            && self.state.status == Status::Setup
            && self.state.pending.as_ref().and_then(|p| p.flow()) == Some("crusade-pile")
        {
            return self.submit_crusade_pile(actor, &command.args);
        }
        if self.state.status == Status::Setup {
            return Ok(Some(CommandError::illegal("The match has not started.")));
        }
        if self.state.status == Status::Finished {
            return Ok(Some(CommandError::illegal("The match is over.")));
        }
        Err(EngineError::Unsupported("dispatch: gameplay commands"))
    }

    // ts: Engine.submitChoice, for the setup Crusade pile
    /// The one choice setup asks: the Crusade pile, resolved by `resolveOptionNative`'s
    /// `crusade-pile` branch, which reruns `selectOpening` with the chosen pile. The checks
    /// `resolveOptionNative` makes before that branch (`finishCorporationRefusal`,
    /// `finishFinalEventChoice`, `ongoingConsent`) answer `false` for this flow without effects;
    /// a resume naming a character-action or foreign-choice actor is `Unsupported`.
    fn submit_crusade_pile(
        &mut self,
        actor: &str,
        args: &crate::model::JsRecord<Value>,
    ) -> EngineResult<Option<CommandError>> {
        let Some(pending) = self.state.pending.clone() else {
            return Ok(Some(CommandError::illegal(
                "Nothing is waiting for a choice.",
            )));
        };
        if pending.chooser_seat != actor {
            return Ok(Some(CommandError::illegal("It is not your decision.")));
        }
        if args.get("decisionId") != Some(&Value::from(pending.decision_id.as_str())) {
            return Ok(Some(CommandError {
                code: "stale-version".to_owned(),
                message: "That decision is no longer current.".to_owned(),
            }));
        }
        let option_ids: Vec<String> = match args.get("optionIds") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(str::to_owned)
                        .ok_or(EngineError::Unsupported(
                            "submitChoice: a non-string option ID",
                        ))
                })
                .collect::<EngineResult<_>>()?,
            Some(_) => {
                return Err(EngineError::Unsupported(
                    "submitChoice: optionIds not a list",
                ));
            }
        };
        let count = super::helpers::length_i64(option_ids.len(), "submitChoice option count")?;
        if count < pending.min || count > pending.max {
            return Ok(Some(CommandError::illegal(
                "Choose a legal number of options.",
            )));
        }
        if option_ids
            .iter()
            .any(|id| !pending.options.iter().any(|option| &option.id == id))
        {
            return Ok(Some(CommandError {
                code: "hidden-reject".to_owned(),
                message: "That is not a legal choice.".to_owned(),
            }));
        }
        let resume = &pending.resume;
        if super::zones::js_truthy(resume.get("characterActionActor"))
            || super::zones::js_truthy(resume.get("foreignChoiceActor"))
        {
            return Err(EngineError::Unsupported("resolveOption: a delegated actor"));
        }
        self.state.pending = None;
        let mut opening = serde_json::Map::new();
        for key in [
            "ambassadorId",
            "otherIds",
            "crusadeId",
            "secondaryAmbassadorId",
        ] {
            if let Some(value) = resume.get(key) {
                opening.insert(key.to_owned(), value.clone());
            }
        }
        opening.insert("pileIds".to_owned(), Value::from(option_ids));
        // `if(error)throw new Error(error.message)`
        if let Some(error) = self.select_opening(actor, &opening)? {
            return Err(EngineError::Rejected(error.message));
        }
        Ok(None)
    }

    // ts: Engine.executeCommandBody
    pub(crate) fn execute_command_body(
        &mut self,
        actor: &str,
        command: &MatchCommand,
    ) -> EngineResult<Option<CommandError>> {
        if command.kind == "finishGame" {
            return Err(EngineError::Unsupported("finishGame"));
        }
        if command.kind == "monitoredDeal" {
            return Err(EngineError::Unsupported("monitoredNativeCommand"));
        }
        self.reconcile_discard_ledger()?;
        self.omen_prime_direct_providers()?;
        self.reconcile_continuity_cards()?;
        self.reconcile_direct_rating()?;
        self.reconcile_all_restricted_influence();
        if let Some(error) = self.dispatch(actor, command)? {
            return Ok(Some(error));
        }
        self.monitored_observe_native()?;
        self.prompt_monitored_psi()?;
        self.finalize_event_applications()?;
        self.reconcile_root_control()?;
        self.reconcile_all_restricted_influence();
        self.agenda_round_observe()?;
        self.reconcile_recovery_constraints()?;
        self.reconcile_direct_rating()?;
        self.reconcile_attached_mark_purges()?;
        self.reconcile_damage_floors()?;
        self.check_shadow_war_threshold()?;
        self.discard_service_process()?;
        self.pump()?;
        self.reconcile_recovery_constraints()?;
        self.check_shadow_war_threshold()?;
        self.reconcile_attached_mark_purges()?;
        self.reconcile_damage_floors()?;
        self.discard_service_process()?;
        self.reconcile_all_restricted_influence();
        self.monitored_observe_native()?;
        Ok(None)
    }

    /// `apply`'s `success()`: finish the command and record its receipt.
    fn succeed(&mut self, command: &MatchCommand) -> EngineResult<CommandResult> {
        self.finalize_event_applications()?;
        self.monitored_observe_native()?;
        self.prompt_monitored_psi()?;
        self.state.version += 1;
        let start = self.state.events.len().saturating_sub(RECEIPT_EVENTS);
        let result = CommandResult {
            ok: true,
            command_id: command.command_id.clone(),
            version: self.state.version,
            error: None,
            events: self.state.events.get(start..).unwrap_or_default().to_vec(),
        };
        self.state
            .receipts
            .insert(command.command_id.clone(), result.clone())?;
        Ok(result)
    }

    // ts: Engine.apply
    /// Admit, run and record one command. A duplicate returns its receipt; a stale or failed
    /// command restores the checkpoint and records a failure receipt.
    pub fn apply(&mut self, actor: &str, command: &MatchCommand) -> EngineResult<CommandResult> {
        if let Some(prior) = self.state.receipts.get(&command.command_id) {
            return Ok(prior.clone());
        }
        let backup = self.state.clone();
        if self.state.version != command.expected_version {
            return self.fail(
                backup,
                command,
                "stale-version",
                "The match has moved on. Refresh and try again.",
            );
        }
        self.context.command_checkpoint = Some(Box::new(backup.clone()));
        self.context.executing_command = Some(ExecutingCommand {
            actor: actor.to_owned(),
        });
        let outcome = self.run_command(actor, command);
        let result = match outcome {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(error)) => self.fail(backup, command, &error.code, &error.message),
            Err(EngineError::Rejected(message)) => self.fail(backup, command, "illegal", &message),
            Err(error) => Err(error),
        };
        // `finally`: these scoped values never outlive the command.
        for seat in &mut self.state.factions {
            seat.reaction_budget_quote = None;
        }
        self.context.command_checkpoint = None;
        self.context.executing_command = None;
        self.context.discard_batch = None;
        result
    }

    /// The `try` block of `apply`: a rejection the command reports, or its receipt.
    fn run_command(
        &mut self,
        actor: &str,
        command: &MatchCommand,
    ) -> EngineResult<Result<CommandResult, CommandError>> {
        let continuing = self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
            || self.state.guarded_discard_continuation.is_some();
        if continuing && command.kind == "setPreference" {
            return Ok(Err(CommandError::illegal(
                "Finish the pending rule decision before changing preferences.",
            )));
        }
        if let Some(error) = self.execute_command_body(actor, command)? {
            return Ok(Err(error));
        }
        self.succeed(command).map(Ok)
    }

    /// `apply`'s `fail()`: restore the checkpoint and record the failure receipt.
    fn fail(
        &mut self,
        backup: crate::model::MatchState,
        command: &MatchCommand,
        code: &str,
        message: &str,
    ) -> EngineResult<CommandResult> {
        self.state = backup;
        let result = CommandResult {
            ok: false,
            command_id: command.command_id.clone(),
            version: self.state.version,
            error: Some(CommandResultError {
                code: code.to_owned(),
                message: message.to_owned(),
            }),
            events: Vec::new(),
        };
        self.state
            .receipts
            .insert(command.command_id.clone(), result.clone())?;
        Ok(result)
    }
}
