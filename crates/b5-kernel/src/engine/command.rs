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

fn schism_choice(command: &MatchCommand, state: &crate::model::MatchState) -> bool {
    if command.kind != "submitChoice" {
        return false;
    }
    let Some(choice) = state.pending.as_ref() else { return false };
    match choice.flow() {
        Some("condition-choice") => choice.resume.get("kind").and_then(Value::as_str) == Some("schism"),
        Some("card-play-negation") => state.card_play_window.as_ref().is_some_and(|frame| {
            state.instances.get(&frame.source_id).is_some_and(|source| {
                source.entry_generation == frame.generation && source.definition_id == "owner:1280"
            })
        }),
        _ => false,
    }
}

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
            "freeCharacterEntry" => {
                let action = command.args.get("actionId").and_then(Value::as_str).unwrap_or_default().to_owned();
                self.free_character_entry(actor, &action)?;
                return Ok(None);
            }
            "discardPowerRestriction" => {
                // A non-integer or missing generation matches no listed id, so it is rejected as illegal.
                let source = command.args.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
                let generation = command.args.get("generation").and_then(|g| {
                    g.as_f64().or_else(|| g.as_str().and_then(|s| s.trim().parse().ok()))
                });
                let Some(generation) = generation.filter(|g| g.fract() == 0.0 && g.abs() < 9.0e15) else {
                    return Err(EngineError::Rejected("That removal is not currently legal.".to_owned()));
                };
                let generation = super::helpers::safe_integer(generation, "discardPowerRestriction.generation")?;
                self.discard_power_restriction(actor, &source, generation)?;
                return Ok(None);
            }
            "submitChoice" => return self.submit_choice(actor, &command.args),
            "undoDiscard" => {
                self.undo_discard(actor)?;
                return Ok(None);
            }
            "takeBack" => {
                self.take_back(actor)?;
                return Ok(None);
            }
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
        // `(args.optionIds as string[] | undefined) ?? []`, unchecked: `None` when some ID is not a
        // string, which no option ID equals.
        let (length, option_ids): (usize, Option<Vec<String>>) = match args.get("optionIds") {
            None | Some(Value::Null) => (0, Some(Vec::new())),
            Some(Value::Array(items)) => (
                items.len(),
                items.iter().map(|item| item.as_str().map(str::to_owned)).collect(),
            ),
            // A string has a `.length`, then `.some` throws a TypeError.
            Some(Value::String(text)) => (text.encode_utf16().count(), None),
            // No `.length`: both count tests are false and `.some` throws a TypeError.
            Some(_) => return Err(EngineError::Invariant("submitChoice: optionIds is not a list")),
        };
        let count = super::helpers::length_i64(length, "submitChoice option count")?;
        if count < pending.min || count > pending.max {
            return Ok(Some(CommandError::illegal(
                "Choose a legal number of options.",
            )));
        }
        if matches!(args.get("optionIds"), Some(Value::String(_))) {
            return Err(EngineError::Invariant("submitChoice: optionIds is not a list"));
        }
        let Some(option_ids) = option_ids.filter(|ids| {
            ids.iter().all(|id| pending.options.iter().any(|option| &option.id == id))
        }) else {
            return Ok(Some(CommandError {
                code: "hidden-reject".to_owned(),
                message: "That is not a legal choice.".to_owned(),
            }));
        };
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
        self.check_last_race()?;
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
        let revealed = self.reveal_hidden_refs(command)?;
        let command = revealed.as_ref().unwrap_or(command);
        #[cfg(feature = "repeat-probe")]
        {
            self.probe.applies += 1;
        }
        if let Some(prior) = self.state.receipts.get(&command.command_id) {
            return Ok(prior.clone());
        }
        let backup = std::rc::Rc::new((*self.state).clone());
        if self.state.version != command.expected_version {
            return self.fail(
                backup,
                command,
                "stale-version",
                "The match has moved on. Refresh and try again.",
            );
        }
        self.context.command_checkpoint = Some(std::rc::Rc::clone(&backup));
        self.context.executing_command = Some(ExecutingCommand {
            actor: actor.to_owned(),
            command: command.clone(),
        });
        self.context.replaying_command = None;
        self.context.discard_answer_cursor = 0;
        self.context.guard_answer_cursor = 0;
        self.context.damage_answer_cursor = 0;
        self.context.damage_packet_serial = 0;
        self.context.discard_batch_serial = 0;
        let outcome = self.run_command(actor, command);
        let foreign_sponsor_unrest_started =
            std::mem::take(&mut self.context.foreign_sponsor_unrest_started);
        let result = match outcome {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(error)) => self.fail(backup, command, &error.code, &error.message),
            Err(EngineError::Rejected(message)) => self.fail(backup, command, "illegal", &message),
            // The control-flow exceptions: the scopes the throw left unwind, and `success()` runs.
            Err(error @ (EngineError::Paused | EngineError::Settled | EngineError::Warned(_)
                | EngineError::Refused(_))) => {
                let context = std::mem::take(&mut self.context);
                self.context = super::CommandContext {
                    executing_command: context.executing_command,
                    command_checkpoint: context.command_checkpoint,
                    aid_quoted_fees: context.aid_quoted_fees,
                    planning_actor: context.planning_actor,
                    sandbox: context.sandbox,
                    crossed_deck: context.crossed_deck,
                    outcome_boundary: context.outcome_boundary,
                    priority_draws: context.priority_draws,
                    ..super::CommandContext::default()
                };
                self.context.replaying_command = context.replaying_command;
                let staged = if let EngineError::Warned(warning) = &error {
                    self.stage_monitored_warning(warning)
                } else if let EngineError::Refused(refusal) = &error {
                    self.offer_corporation_refusal(refusal)
                } else {
                    Ok(())
                };
                self.context.replaying_command = None;
                staged.and_then(|()| self.succeed(command))
            }
            Err(error) if foreign_sponsor_unrest_started => {
                self.context.command_checkpoint = None;
                *self.state = std::rc::Rc::unwrap_or_clone(backup);
                self.offers = super::NativeOffers::default();
                Err(error)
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
        self.context.directed_completion = None;
        self.context.participation_grant.replace(None);
        result
    }

    /// The `try` block of `apply`: a rejection the command reports, or its receipt.
    fn run_command(
        &mut self,
        actor: &str,
        command: &MatchCommand,
    ) -> EngineResult<Result<CommandResult, CommandError>> {
        let schism_checkpoint = (schism_choice(command, &self.state)
            || (command.kind == "submitChoice"
                && self.state.pending.as_ref().and_then(|pending| pending.flow()) == Some("discard-command-order")
                && self.state.discard_command_continuation.as_ref().is_some_and(|frame| {
                    schism_choice(&frame.command, &frame.checkpoint)
                }))).then(|| self.clone());
        let resolution_checkpoint = (resolution_reward_choice(command, &self.state)
            || (command.kind == "submitChoice"
                && self.state.pending.as_ref().and_then(|pending| pending.flow()) == Some("discard-command-order")
                && self.state.discard_command_continuation.as_ref().is_some_and(|frame| {
                    resolution_reward_choice(&frame.command, &frame.checkpoint)
                })))
            .then(|| self.clone());
        let continuing = self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
            || self.state.guarded_discard_continuation.is_some();
        if continuing && command.kind == "setPreference" {
            return Ok(Err(CommandError::illegal(
                "Finish the pending rule decision before changing preferences.",
            )));
        }
        let nightwatch_answer = command.kind == "submitChoice"
            && self.state.pending.as_ref().is_some_and(|pending| {
                pending.flow() == Some("signed-delta")
                    && self.nightwatch_tension_pending(pending).is_ok_and(|matches| matches)
            });
        // An untranslated continuation may fail after taking the choice or applying
        // part of its cost. Keep the current decision intact for a retry.
        let recovery_checkpoint = (recovery_checkpoint_command(command, &self.state)
            || self.minefield_participation_checkpoint(command, &self.state)
            || self.state.instances.values().any(|source| {
                self.in_play(source) && self.behavior(source).is_ok_and(|behavior| {
                    behavior.is_some_and(|behavior| behavior.id == "enhancement.dwindling-resources")
                })
            })
            || nightwatch_answer
            || (command.kind == "submitChoice" && self.state.pending.as_ref().is_some_and(|pending| {
                pending.flow() == Some("draw-award-exhaustion")
                    || (pending.flow() == Some("buy") && self.active_turn_rules(crate::model::TurnRuleKind::Relaxation)
                        .iter().any(|rule| rule.target_seat.as_deref() == Some(pending.chooser_seat.as_str())))
            }))
            || self.entry_policies(crate::model::ConflictEntryPoliciesKind::Intervention)
                .iter().any(|policy| policy.done != Some(true))
            || !self.entry_policies(crate::model::ConflictEntryPoliciesKind::Gravity).is_empty()
            || (command.kind == "submitChoice" && self.state.pending.as_ref().is_some_and(|pending| {
                pending.flow() == Some("activated-restoration")
                    && pending.resume.get("instanceId").and_then(Value::as_str)
                        .and_then(|id| self.state.instances.get(id))
                        .is_some_and(|source| self.behavior(source).is_ok_and(|behavior|
                            behavior.is_some_and(|behavior| behavior.id == "conflict.watch-your-back")))
            }))
            || (command.kind == "submitChoice" && self.state.pending.as_ref().is_some_and(|pending| {
                pending.flow() == Some("ongoing-choice")
                    && matches!(pending.resume.get("kind").and_then(Value::as_str), Some("mothership-cost" | "galen-boost"))
            }))
            || (command.kind == "submitChoice" && self.state.pending.as_ref().is_some_and(|pending| {
                pending.flow() == Some("ongoing-choice")
                    && pending.resume.get("kind").and_then(Value::as_str) == Some("store")
                    && pending.resume.get("sourceId").and_then(Value::as_str)
                        .and_then(|id| self.state.instances.get(id))
                        .is_some_and(|source| self.ongoing_kind(source)
                            .is_ok_and(|kind| kind == Some(crate::model::OngoingCardPolicy::Galen)))
            }))
            || (command.kind == "submitChoice"
                && matches!(self.state.pending.as_ref().and_then(|pending| pending.flow()),
                    Some("guarded-discard" | "continuity-rule-choice" | "damage-command-protection")))
            || (command.kind == "submitChoice"
                && matches!(
                    self.state.pending.as_ref().and_then(|pending| pending.flow()),
                    Some("enhancement-draw-upkeep" | "sponsorship-race" | "isa-ambassador-repair")
                ))
            || (command.kind == "submitChoice"
                && self.state.pending.as_ref().and_then(|pending| pending.flow())
                    == Some("discard-command-order")
                && self.state.discard_command_continuation.as_ref().is_some_and(|frame| {
                    recovery_checkpoint_command(&frame.command, &frame.checkpoint)
                        || self.minefield_participation_checkpoint(&frame.command, &frame.checkpoint)
                })))
        .then(|| self.clone());
        let outcome = self.execute_command_body(actor, command).and_then(|error| {
            match error {
                Some(error) => Ok(Err(error)),
                None => self.succeed(command).map(Ok),
            }
        });
        if let Some(checkpoint) = recovery_checkpoint.or(schism_checkpoint).or(resolution_checkpoint)
            && outcome.as_ref().is_err_and(|error| {
                !matches!(error, EngineError::Rejected(_) | EngineError::Paused | EngineError::Settled | EngineError::Warned(_)
                    | EngineError::Refused(_))
            })
        {
            *self = checkpoint;
        }
        outcome
    }

    fn minefield_participation_checkpoint(&self, command: &MatchCommand, state: &crate::model::MatchState) -> bool {
        let join = |choice: &str| {
            choice.starts_with("support:") || choice.starts_with("oppose:") || choice.starts_with("attack:")
        };
        let participating = matches!(command.kind.as_str(), "participate" | "attack")
            || command.kind == "submitChoice" && state.pending.as_ref().is_some_and(|pending| {
                match pending.flow() {
                    Some("action") => command.args.get("optionIds").and_then(Value::as_array)
                        .is_some_and(|ids| ids.first().and_then(Value::as_str).is_some_and(join)),
                    Some("participation-ability" | "participation-side") => true,
                    _ => false,
                }
            });
        if !participating || !state.conflicts.iter().any(|conflict| conflict.war) {
            return false;
        }
        let has_mines = |engine: &Engine| engine.state.instances.values().any(|source| {
            engine.in_play(source) && (source.definition_id == "owner:918"
                || engine.behavior(source).is_ok_and(|behavior| {
                    behavior.is_some_and(|behavior| behavior.enhancement.as_ref()
                        .is_some_and(|effect| effect.mines == Some(true)))
                }))
        });
        if std::ptr::eq(state, &*self.state) {
            has_mines(self)
        } else {
            has_mines(&Engine::new(state.clone(), self.content.clone()))
        }
    }

    /// `apply`'s `fail()`: restore the checkpoint and record the failure receipt.
    fn fail(
        &mut self,
        backup: std::rc::Rc<crate::model::MatchState>,
        command: &MatchCommand,
        code: &str,
        message: &str,
    ) -> EngineResult<CommandResult> {
        // `apply` clears the checkpoint right after; dropping it first frees the shared copy.
        self.context.command_checkpoint = None;
        *self.state = std::rc::Rc::unwrap_or_clone(backup);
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

// A Council reveal can reach an unsupported native write after paying or consuming the offer.
fn council_reveal_checkpoint(
    command: &MatchCommand,
    state: &crate::model::MatchState,
    trigger: &str,
    definition_id: &str,
) -> bool {
    let Some(choice) = state.pending.as_ref().filter(|choice| {
        choice.flow() == Some("response")
            && choice.resume.get("trigger").and_then(Value::as_str) == Some(trigger)
    }) else {
        return false;
    };
    let Some([answer]) = command.args.get("optionIds").and_then(Value::as_array).map(Vec::as_slice) else {
        return false;
    };
    let Some(id) = answer.as_str().and_then(|option| option.strip_prefix("reveal:")) else {
        return false;
    };
    command.kind == "submitChoice"
        && choice.options.iter().any(|option| Some(option.id.as_str()) == answer.as_str())
        && state.instances.get(id).is_some_and(|source| {
            source.definition_id == definition_id
                && source.controller_seat == choice.chooser_seat
                && source.face_down
                && choice.resume.get("entries").and_then(|entries| entries.get(id))
                    .and_then(Value::as_i64) == Some(source.entry_generation)
        })
}

fn resolution_reward_choice(command: &MatchCommand, state: &crate::model::MatchState) -> bool {
    command.kind == "submitChoice" && state.pending.as_ref().is_some_and(|pending| {
        match pending.flow() {
            Some("resolution-package") => {
                matches!(pending.resume.get("kind").and_then(Value::as_str),
                    Some("complete-support" | "arrest-dissidents" | "make-angry"))
            }
            Some("resolution-character-opposition" | "settlement-reward" | "conference-outcome" | "resolution-location-opposition" | "fleet-resolution-support") => true,
            Some("continuity-card") => pending.resume.get("kind").and_then(Value::as_str) == Some("mistaken-target"),
            Some("response") => pending.resume.get("trigger").and_then(Value::as_str) == Some("resolutionBegins"),
            Some("civic-targets") => pending.resume.get("partial")
                .and_then(|partial| partial.get("behaviorId")).and_then(Value::as_str)
                == Some("conflict.agitation"),
            _ => false,
        }
    })
}

fn recovery_checkpoint_command(command: &MatchCommand, state: &crate::model::MatchState) -> bool {
    if council_reveal_checkpoint(command, state, "councilVotePassed", "owner:218")
        || council_reveal_checkpoint(command, state, "duringCouncilVote", "owner:368")
    {
        return true;
    }
    if command.kind == "submitChoice"
        && state.pending.as_ref().and_then(|pending| pending.flow()) .is_some_and(|flow| matches!(flow, "sponsor-location-discount" | "corporate-promotion" | "promotion-fleet-discount"))
    {
        return true;
    }
    if command.kind == "submitChoice"
        && state.pending.as_ref().is_some_and(|pending| {
            (pending.flow() == Some("response-card")
                && pending.resume.get("kind").and_then(Value::as_str) == Some("lorien-promotion"))
            || (pending.flow() == Some("ongoing-choice")
                && pending.resume.get("kind").and_then(Value::as_str) == Some("galen-mark"))
            || (pending.flow() == Some("response")
                && state.ongoing_mark_offers.as_ref().is_some_and(|offers| !offers.is_empty()))
        })
    {
        return true;
    }
    if command.kind == "submitChoice" && state.pending.as_ref().is_some_and(|pending| {
        pending.flow() == Some("conflict-declaration-tension")
            && pending.resume.get("conflictId").and_then(Value::as_str).is_some_and(|id| {
                state.conflicts.iter().any(|conflict| {
                    conflict.id == id && conflict.behavior_id == "conflict.test-their-mettle"
                })
            })
    }) {
        return true;
    }
    if discard_recovery_choice(command, state.pending.as_ref()) {
        return true;
    }
    let Some(pending) = state.pending.as_ref() else { return false; };
    let first = command.args.get("optionIds").and_then(Value::as_array)
        .and_then(|ids| ids.first()).and_then(Value::as_str);
    if command.kind == "submitChoice" && pending.flow() == Some("aftermath")
        && first.and_then(|id| id.strip_prefix("fleet-aftermath:"))
            .and_then(|id| state.instances.get(id))
            .is_some_and(|source| source.definition_id == "owner:111")
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("action")
        && first.and_then(|id| id.strip_prefix("heal:")).is_some_and(|target| {
            state.instances.values().any(|source| {
                source.definition_id == "owner:844" && source.attached_to.as_deref() == Some(target)
            })
        })
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("aftermath")
        && first.and_then(|id| id.strip_prefix("aftermath:"))
            .and_then(|id| state.instances.get(id))
            .is_some_and(|card| card.definition_id == "owner:207")
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("action")
        && first.is_some_and(|id| id.starts_with("promote-location:")
            || id.starts_with("entry-promotion:start:")
            || id.starts_with("entry-promotion:finish:")
            || id.starts_with("recovery-service:"))
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("action")
        && first.and_then(|id| id.strip_prefix("replace-free:"))
            .and_then(|parts| parts.split_once(':')).and_then(|(_, id)| state.instances.get(id))
            .is_some_and(|source| source.definition_id == "owner:456")
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("action")
        && first.and_then(|id| id.strip_prefix("replace:"))
            .and_then(|parts| parts.split_once(':')).and_then(|(_, id)| state.instances.get(id))
            .is_some_and(|source| {
                matches!(source.definition_id.as_str(), "owner:235" | "owner:448" | "owner:449")
                    || {
                        first.and_then(|id| id.strip_prefix("replace:"))
                            .and_then(|parts| parts.split_once(':'))
                            .and_then(|(target, _)| state.instances.get(target))
                            .is_some_and(|target| target.definition_id == "owner:198")
                    }
            })
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("continuity-card")
        && matches!(pending.resume.get("kind").and_then(Value::as_str), Some("observer-target" | "observer-agree"))
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("continuity-card")
        && pending.resume.get("kind").and_then(Value::as_str) == Some("carnage")
    {
        return true;
    }
    if command.kind == "submitChoice" && matches!(pending.flow(), Some("air-partner" | "air-restore")) {
        return true;
    }
    let sponsored_source = match (command.kind.as_str(), pending.flow()) {
        ("submitChoice", Some("name-vorlon-order" | "sponsor-investment")) => pending.resume.get("sourceId").and_then(Value::as_str),
        ("sponsor", Some("action")) => command.args.get("instanceId").and_then(Value::as_str),
        ("submitChoice", Some("action")) => first.and_then(|id| id.strip_prefix("sponsor:")),
        ("submitChoice", Some("sponsor-pick" | "sponsor-destination" | "acolyte-use" | "acolyte-discard")) => {
            pending.resume.get("instanceId").and_then(Value::as_str)
        }
        ("submitChoice", _) => state.council_vote_effect.as_ref().map(|effect| effect.source_id.as_str()),
        _ => None,
    };
    if sponsored_source.and_then(|id| state.instances.get(id))
        .is_some_and(|source| matches!(source.definition_id.as_str(), "owner:627" | "owner:749" | "owner:1377" | "owner:1635" | "owner:1603" | "owner:575" | "owner:1732" | "owner:1448" | "owner:439"))
        || (sponsored_source.is_some() && state.instances.values().any(|source| {
            source.definition_id == "owner:1377"
                && source.designated_player.as_ref().is_some_and(|partner| {
                    partner.generation == source.entry_generation
                })
        }))
        || (command.kind == "submitChoice" && state.air_restoration_offers.as_ref()
            .is_some_and(|offers| !offers.is_empty()))
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("aftermath")
        && first.and_then(|id| id.strip_prefix("aftermath:")).and_then(|id| state.instances.get(id))
            .is_some_and(|card| matches!(card.definition_id.as_str(), "owner:686" | "owner:874"))
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("declare")
        && (first.and_then(|id| id.strip_prefix("declare:"))
            .and_then(|id| state.instances.get(id)).is_some_and(|card| card.definition_id == "owner:1366")
            || state.conflicts.iter().any(|conflict| {
                conflict.behavior_id == "conflict.sleeper-personality"
                    && conflict.status == crate::model::ConflictStateStatus::Declared
            }))
    {
        return true;
    }
    if command.kind == "submitChoice" && pending.flow() == Some("character-conflict-target")
        && pending.resume.get("partial").and_then(|partial| partial.get("behaviorId"))
            .and_then(Value::as_str) == Some("conflict.sleeper-personality")
    {
        return true;
    }
    let source = match (command.kind.as_str(), pending.flow()) {
        ("playEvent", Some("action")) => command.args.get("instanceId").and_then(Value::as_str),
        ("submitChoice", Some("action")) => first.and_then(|id| id.strip_prefix("play:")),
        ("submitChoice", Some("aftermath")) => first.and_then(|id| id.strip_prefix("aftermath:")),
        ("submitChoice", Some("event-rotation-cost" | "event-chosen-influence")) => {
            pending.resume.get("instanceId").and_then(Value::as_str)
        }
        ("submitChoice", Some("recovery-plan" | "recovery-recycle" | "recovery-marks" | "recovery-payment" | "aftermath-recovery")) => {
            pending.resume.get("sourceId").and_then(Value::as_str)
        }
        ("submitChoice", Some("end-turn-event-return")) => {
            pending.resume.get("returnId").and_then(Value::as_str).and_then(|id| {
                state.end_turn_event_returns.iter().flatten().find(|item| item.id == id)
                    .map(|item| item.source_id.as_str())
            })
        }
        ("submitChoice", Some("duel-return")) => pending.question_source_id.as_deref(),
        ("submitChoice", Some("political-event-pair" | "political-event-amount" | "entry-policy-selection" | "entry-economy-choice" | "entry-economy-cost" | "assembly-choice")) => {
            pending.resume.get("sourceId").and_then(Value::as_str)
        }
        ("submitChoice", Some("card-play-negation")) => {
            state.card_play_window.as_ref().map(|frame| frame.source_id.as_str())
        }
        ("submitChoice", Some("response"))
            if pending.resume.get("trigger").and_then(Value::as_str) == Some("discardRetrieve") =>
        {
            if first.and_then(|id| id.strip_prefix("reveal:"))
                .and_then(|id| state.instances.get(id))
                .is_some_and(|source| source.definition_id == "owner:833")
            {
                return true;
            }
            if first == Some("decline")
                && state.pending_discard_retrieval.as_ref().is_some_and(|retrieval| {
                    let receipt = state.operations.iter().rev().find(|op| {
                        op.kind == crate::model::OperationKind::DiscardRetrieval
                            && op.seat_id == retrieval.seat_id
                            && op.target_instance_id.as_deref() == Some(retrieval.card_id.as_str())
                    });
                    receipt.is_some_and(|op| {
                        !op.reversed && state.event_plays.iter().any(|play| {
                            play.definition_id == "owner:1211" && !play.reversed
                                && play.turn == Some(state.turn) && play.player_seat == retrieval.seat_id
                                && play.source_instance_id.is_some()
                                && play.source_instance_id == op.source_instance_id
                                && play.operation_ids.contains(&op.id)
                        })
                    })
                })
            {
                return true;
            }
            state.pending_discard_retrieval.as_ref()
                .filter(|retrieval| retrieval.event_operation_id.is_some() || retrieval.after_duel.is_some())
                .map(|retrieval| retrieval.card_id.as_str())
                .or_else(|| state.aftermath_recovery_queue.as_ref().map(|queue| queue.source_id.as_str()))
        }
        _ => None,
    };
    source.and_then(|id| state.instances.get(id))
        .is_some_and(|source| matches!(source.definition_id.as_str(), "owner:1246" | "owner:1015" | "owner:1033" | "owner:1563" | "owner:72" | "owner:425" | "owner:418" | "owner:1566" | "owner:548" | "owner:87" | "owner:1657" | "owner:991" | "owner:1085" | "owner:1" | "owner:229" | "owner:658" | "owner:535" | "owner:682" | "owner:800" | "owner:760" | "owner:1211"))
}

fn discard_recovery_choice(command: &MatchCommand, pending: Option<&crate::model::PendingChoice>) -> bool {
    if command.kind != "submitChoice" {
        return false;
    }
    match pending.and_then(|pending| pending.flow()) {
        Some("discard-recovery-payment") => true,
        Some("action") => command.args.get("optionIds").and_then(Value::as_array)
            .and_then(|ids| ids.first()).and_then(Value::as_str)
            .is_some_and(|id| id.starts_with("recovery:") || id.starts_with("host-boost:")
                || id.starts_with("release-recovery:")),
        _ => false,
    }
}

// ts: semanticOption (engine.ts)
/// The choice option a named command stands for.
fn semantic_option(
    kind: &str,
    args: &crate::model::JsRecord<Value>,
) -> EngineResult<Option<String>> {
    // A template literal of an argument is `String(value)`.
    let text = |name: &str| super::zones::js_string(args.get(name));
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
