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
    helpers::active_factions,
    post_dispatch::reconcile_restricted_influence,
    setup::CommandError,
};
use crate::model::{
    CommandResult, CommandResultError, MatchCommand, OngoingVictoryCheckpoint, PhaseName, PreferencesValue, Status,
};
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
                        prompt_conflict_influence: command
                            .args
                            .get("promptConflictInfluence")
                            .and_then(Value::as_bool)
                            .filter(|enabled| *enabled),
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
            return self.submit_choice(actor, &command.args);
        }
        if self.state.status == Status::Setup {
            return Ok(Some(CommandError::illegal("The match has not started.")));
        }
        if self.state.status == Status::Finished {
            return Ok(Some(CommandError::illegal("The match is over.")));
        }
        match kind {
            "monitoredDeal" => {
                self.monitored_native_command(actor, &command.args)?;
                return Ok(None);
            }
            "freeCharacterEntry" => return Err(EngineError::Unsupported("freeCharacterEntry")),
            "discardPowerRestriction" => {
                return Err(EngineError::Unsupported("discardPowerRestriction"));
            }
            "submitChoice" => return self.submit_choice(actor, &command.args),
            _ => {}
        }
        let (Some(option), Some(pending)) = (
            semantic_option(kind, &command.args)?,
            self.state.pending.as_ref(),
        ) else {
            return Ok(Some(CommandError::illegal("That command is not available.")));
        };
        if pending.chooser_seat != actor {
            return Ok(Some(CommandError::illegal("It is not your decision.")));
        }
        if !pending.options.iter().any(|entry| entry.id == option) {
            return Ok(Some(CommandError {
                code: "hidden-reject".to_owned(),
                message: "That is not a legal choice.".to_owned(),
            }));
        }
        let mut args = crate::model::JsRecord::new();
        args.insert(
            "decisionId".to_owned(),
            Value::from(pending.decision_id.as_str()),
        )?;
        args.insert("optionIds".to_owned(), Value::from(vec![option]))?;
        self.submit_choice(actor, &args)
    }

    // ts: Engine.submitChoice
    pub(crate) fn submit_choice(
        &mut self,
        actor: &str,
        args: &crate::model::JsRecord<Value>,
    ) -> EngineResult<Option<CommandError>> {
        let Some(pending) = self.state.pending.as_ref() else {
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
        let pending = self
            .state
            .pending
            .take()
            .ok_or(EngineError::Invariant("submitChoice: no pending choice"))?;
        self.resolve_option(actor, pending, &option_ids)?;
        Ok(None)
    }

    // ts: Engine.executeCommandBody
    pub(crate) fn execute_command_body(
        &mut self,
        actor: &str,
        command: &MatchCommand,
    ) -> EngineResult<Option<CommandError>> {
        if command.kind == "finishGame" {
            return self.finish_game(actor);
        }
        // `String(command.args.op)`: only the two operations that submit a native action run the
        // whole command body.
        if command.kind == "monitoredDeal"
            && !matches!(
                command.args.get("op").and_then(Value::as_str),
                Some("fulfill" | "confirm-breach")
            )
        {
            self.monitored_native_command(actor, &command.args)?;
            return Ok(None);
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

    // Administrative concession stops before processing pending rule continuations.
    fn finish_game(&mut self, actor: &str) -> EngineResult<Option<CommandError>> {
        let Some(conceding) = self.state.factions.iter_mut().find(|seat| seat.seat_id == actor) else {
            return Ok(Some(CommandError {
                code: "auth".to_owned(),
                message: "You are not seated.".to_owned(),
            }));
        };
        if self.state.status == Status::Finished {
            return Ok(None);
        }

        self.state.status = Status::Finished;
        self.state.phase = PhaseName::Finished;
        self.state.pending = None;
        conceding.eliminated = true;
        conceding.forfeit_cause = Some("concession".to_owned());
        let winners = {
            let mut remaining = active_factions(&self.state);
            match (remaining.next(), remaining.next()) {
                (Some(seat), None) => vec![OngoingVictoryCheckpoint {
                    seat_id: seat.seat_id.clone(),
                    method: "concession".to_owned(),
                }],
                _ => Vec::new(),
            }
        };
        self.state.winners = winners;
        let summary = format!("{} conceded the game. This counts as a loss.", self.name(actor));
        self.log("public", &summary, None)?;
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
            command: command.clone(),
        });
        self.context.replaying_command = None;
        self.context.discard_answer_cursor = 0;
        self.context.discard_batch_serial = 0;
        let outcome = self.run_command(actor, command);
        let result = match outcome {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(error)) => self.fail(backup, command, &error.code, &error.message),
            Err(EngineError::Rejected(message)) => self.fail(backup, command, "illegal", &message),
            // The control-flow exceptions: the scopes the throw left unwind, and `success()` runs.
            Err(EngineError::Paused | EngineError::Settled) => {
                let context = std::mem::take(&mut self.context);
                self.context = super::CommandContext {
                    executing_command: context.executing_command,
                    command_checkpoint: context.command_checkpoint,
                    aid_quoted_fees: context.aid_quoted_fees,
                    ..super::CommandContext::default()
                };
                self.succeed(command)
            }
            Err(error) => Err(error),
        };
        // `finally`: these scoped values never outlive the command.
        for seat in &mut self.state.factions {
            seat.reaction_budget_quote = None;
        }
        self.context.command_checkpoint = None;
        self.context.executing_command = None;
        self.context.discard_batch = None;
        self.context.replaying_command = None;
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
        // An untranslated recovery operation may fail after taking the choice or applying
        // part of its cost. Keep the current decision intact for a retry.
        let recovery_checkpoint = (discard_recovery_choice(command, self.state.pending.as_ref())
            || (command.kind == "submitChoice"
                && self.state.pending.as_ref().and_then(|pending| pending.flow())
                    == Some("discard-command-order")
                && self.state.discard_command_continuation.as_ref().is_some_and(|frame| {
                    discard_recovery_choice(&frame.command, frame.checkpoint.pending.as_ref())
                })))
        .then(|| self.clone());
        let outcome = self.execute_command_body(actor, command).and_then(|error| {
            match error {
                Some(error) => Ok(Err(error)),
                None => self.succeed(command).map(Ok),
            }
        });
        if let Some(checkpoint) = recovery_checkpoint
            && outcome.as_ref().is_err_and(|error| {
                !matches!(error, EngineError::Rejected(_) | EngineError::Paused | EngineError::Settled)
            })
        {
            *self = checkpoint;
        }
        outcome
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
        // A new state object has no performer records.
        self.offers = super::NativeOffers::default();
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

fn discard_recovery_choice(command: &MatchCommand, pending: Option<&crate::model::PendingChoice>) -> bool {
    if command.kind != "submitChoice" {
        return false;
    }
    match pending.and_then(|pending| pending.flow()) {
        Some("discard-recovery-payment") => true,
        Some("action") => command.args.get("optionIds").and_then(Value::as_array)
            .and_then(|ids| ids.first()).and_then(Value::as_str)
            .is_some_and(|id| id.starts_with("recovery:")),
        _ => false,
    }
}

// ts: semanticOption (engine.ts)
/// The choice option a named command stands for.
fn semantic_option(
    kind: &str,
    args: &crate::model::JsRecord<Value>,
) -> EngineResult<Option<String>> {
    // A template literal of an argument: only strings are translated.
    let text = |name: &str| {
        args.get(name)
            .and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("semanticOption: a non-string argument"))
    };
    Ok(match kind {
        "pass" => Some("pass".to_owned()),
        "declineConflict" => Some("decline".to_owned()),
        "sponsor" | "playEvent" | "placeContingency" | "promote" | "heal" | "repair" | "bid" => {
            let prefix = match kind {
                "playEvent" => "play",
                "placeContingency" => "place",
                other => other,
            };
            Some(format!("{prefix}:{}", text("instanceId")?))
        }
        "build" => Some("build".to_owned()),
        "lead" => Some(format!("lead:{}:{}", text("characterId")?, text("fleetId")?)),
        "participate" => Some(format!(
            "{}:{}:{}",
            text("role")?,
            text("instanceId")?,
            text("conflictId")?
        )),
        "attack" => Some(format!(
            "attack:{}:{}:{}",
            text("attackerId")?,
            text("targetId")?,
            text("conflictId")?
        )),
        _ => None,
    })
}
