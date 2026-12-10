//! Monitored agreements at the command boundary: the open ballot's public facts, the votes the
//! contracts observe, and the warning a voluntary breach stages. The warned command is undone, its
//! player confirms or cancels, and a confirmed command runs again from the same checkpoint.

use super::{
    Engine, NativeOffers,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    monitored_contracts::{self as contracts, BallotFact, EntitlementFact, Event, EventKind},
};
use crate::model::{
    CardInstance, CommandDecisionFrame, DiscardCommandContinuation, DiscardOrderBatch,
    IdGeneration, JsRecord, MonitoredAction, MonitoredBreach, MonitoredContext, MonitoredContextReversedFrom,
    MonitoredContextStatus, MonitoredContractStatus, MonitoredDraft, PendingChoice, PhaseName,
    VoluntaryOrMandatoryOrReversal, VoteRoundKind, VoteRoundPhase,
};
use serde_json::{Value, json};

const CHOICES: [&str; 3] = ["yes", "no", "abstain"];

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `monitoredNegotiationTransport`: the negotiation, which survives a replayed command.
pub(super) struct Negotiation {
    revision: i64,
    contexts: Vec<MonitoredContext>,
    drafts: Vec<MonitoredDraft>,
}

/// The actor and intent ID of a native action.
fn action_parts(action: &MonitoredAction) -> (&str, &str) {
    let (actor, intent_id) = match action {
        MonitoredAction::Attack(a) => (&a.actor, &a.intent_id),
        MonitoredAction::Oppose(a) => (&a.actor, &a.intent_id),
        MonitoredAction::War(a) => (&a.actor, &a.intent_id),
        MonitoredAction::InitiateConflict(a) => (&a.actor, &a.intent_id),
        MonitoredAction::AbandonEntryDuty(a) => (&a.actor, &a.intent_id),
        MonitoredAction::CastVote(a) => (&a.actor, &a.intent_id),
        MonitoredAction::CloseActionRound(a) => (&a.actor, &a.intent_id),
    };
    (actor, intent_id)
}

// ts: Engine.monitoredAction
fn monitored_action(mut action: Value) -> EngineResult<MonitoredAction> {
    let intent = contracts::fingerprint(&action);
    action
        .as_object_mut()
        .ok_or(EngineError::Invariant("a monitored action is not an object"))?
        .insert("intentId".to_owned(), Value::from(intent));
    literal(action)
}

impl Engine {
    fn has_active_contract(&self) -> bool {
        self.state.monitored_deals.as_ref().is_some_and(|deals| {
            deals.contracts.iter().any(|contract| {
                contract.status == MonitoredContractStatus::Active && !contract.reversed
            })
        })
    }

    // ts: Engine.monitoredAssert
    /// `action` is the native action without its intent ID. A voluntary breach stops the command
    /// with the warning `apply` stages.
    pub(crate) fn monitored_assert(&self, action: Value) -> EngineResult<()> {
        if self.context.command_checkpoint.is_none()
            || self.context.executing_command.is_none()
            || !self.has_active_contract()
        {
            return Ok(());
        }
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Ok(());
        };
        let action = monitored_action(action)?;
        let facts = self.monitored_deal_facts()?;
        let Some(assessment) = contracts::assessment(deals, action_parts(&action).0, &action, &facts)? else {
            return Ok(());
        };
        let entries: Vec<_> = facts.entries.iter()
            .map(|entry| json!({"id": entry.id, "generation": entry.generation}))
            .collect();
        Err(EngineError::Warned(Box::new(json!({
            "action": action, "assessment": assessment, "at": facts.clock, "entries": entries,
        }))))
    }

    // ts: Engine.monitoredCheck
    pub(crate) fn monitored_check(&mut self, action: Value) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        match action.get("origin").and_then(Value::as_str) {
            Some("voluntary") => return self.monitored_assert(action),
            Some("reversal") => return Ok(()),
            _ => {}
        }
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Ok(());
        };
        let action = monitored_action(action)?;
        let (actor, intent_id) = action_parts(&action);
        let Some(assessment) = contracts::assessment(deals, actor, &action, &self.monitored_deal_facts()?)? else {
            return Ok(());
        };
        for found in assessment.matches {
            let event = Event {
                id: format!("mandatory:{intent_id}:{}", found.contract_id),
                at: self.monitored_clock()?,
                kind: EventKind::ObjectiveInability {
                    contract_id: found.contract_id,
                    seat: actor.to_owned(),
                    clause_ids: found.clause_ids,
                    reason: "A mandatory native effect made this occurrence impossible.".to_owned(),
                },
            };
            self.monitored_observe(event)?;
        }
        Ok(())
    }

    // ts: Engine.monitoredOpposition
    pub(crate) fn monitored_opposition(
        &mut self,
        actor: &str,
        conflict_id: &str,
        origin: VoluntaryOrMandatoryOrReversal,
    ) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else {
            return Ok(());
        };
        let action = json!({
            "kind": "oppose", "actor": self.monitored_responsible_actor(actor, None), "actionFaction": actor,
            "origin": origin, "conflictId": conflict.id, "initiatorSeat": conflict.initiator_seat,
        });
        self.monitored_check(action)
    }

    // ts: Engine.monitoredEntryExit
    /// An optional effect takes a card out of play that its actor promised to commit.
    pub(super) fn monitored_entry_exit(&self, card: &CardInstance) -> EngineResult<()> {
        let context = &self.context;
        if self.state.monitored_deals.is_none()
            || !self.in_play(card)
            || context.event_payment_source.is_none()
                && context.current_source_action_id.is_none()
                && context.native_character_actor.is_none()
        {
            return Ok(());
        }
        let Some(actor) = context.conditional_effect_actor.as_deref()
            .or_else(|| context.native_character_actor.as_ref().map(|native| native.actor.as_str()))
            .or_else(|| context.executing_command.as_ref().map(|command| command.actor.as_str()))
            .filter(|actor| !actor.is_empty())
        else {
            return Ok(());
        };
        self.monitored_assert(json!({
            "kind": "abandon-entry-duty", "actor": self.monitored_responsible_actor(actor, Some(card)),
            "actionFaction": actor, "physicalController": card.controller_seat, "origin": "voluntary",
            "entry": {"id": card.id, "generation": card.entry_generation},
        }))
    }

    // ts: Engine.monitoredBallotFacts
    pub(super) fn monitored_ballot_facts(&self, pending: Option<&PendingChoice>) -> EngineResult<Vec<BallotFact>> {
        let Some(round) = self.state.vote_round.as_ref()
            .filter(|round| !matches!(round.phase, VoteRoundPhase::Done | VoteRoundPhase::Passed))
        else {
            return Ok(Vec::new());
        };
        let resume = pending.map(|pending| &pending.resume);
        let field = |key: &str| resume.and_then(|resume| resume.get(key));
        let flow = pending.and_then(PendingChoice::flow);
        let stored = round.ballot.as_ref();
        let asked = |key: &str| field(key).filter(|value| !value.is_null()).cloned();
        let resumed_order = || asked("order").map(literal::<Vec<String>>).transpose();
        let (order, index, votes): (Option<Vec<String>>, i64, JsRecord<String>) = if flow == Some("vote") {
            (
                resumed_order()?,
                field("index").and_then(Value::as_i64).unwrap_or(0),
                asked("votes").map(literal).transpose()?.unwrap_or_default(),
            )
        } else {
            (
                stored.map(|ballot| ballot.order.clone()),
                stored.map_or(0, |ballot| ballot.index),
                stored.map(|ballot| ballot.votes.clone()).unwrap_or_default(),
            )
        };
        let order = match order {
            Some(order) => order,
            None => resumed_order()?.unwrap_or_default(),
        };
        let isa = round.kind == VoteRoundKind::Isa;
        let league = asked("league").map_or_else(
            || stored.is_some_and(|ballot| ballot.league),
            |value| value.as_bool() == Some(true),
        );
        let options = || CHOICES.map(str::to_owned).to_vec();
        let mut entitlements = Vec::new();
        for (position, id) in (0i64..).zip(&order) {
            let seat = self.council_ballot_owner(id).to_owned();
            let weight = if isa {
                self.native_isa_vote_weight(&seat)?
            } else if league || round.kind == VoteRoundKind::Player {
                1
            } else {
                1 + faction(&self.state, &seat)?.vote_weight
            };
            let controller_seat = if isa { self.isa_ballot_chooser(&seat)? } else { self.monitored_vote_controller(&seat) };
            let forced = round.kind == VoteRoundKind::Council && self.council_ambassador_must_abstain(id, &seat)?;
            entitlements.push(EntitlementFact {
                remaining_votes: if position < index || votes.get(id).is_some() { 0 } else { weight },
                votes: weight,
                id: id.clone(),
                seat,
                controller_seat,
                option_ids: if forced { vec!["abstain".to_owned()] } else { options() },
            });
        }
        if let Some(pending) = pending.filter(|_| matches!(flow, Some("leaders-kosh-vote" | "vorlon-proxy-vote"))) {
            entitlements.push(EntitlementFact {
                id: "vorlon".to_owned(),
                seat: pending.chooser_seat.clone(),
                controller_seat: pending.chooser_seat.clone(),
                votes: 1,
                remaining_votes: i64::from(round.proxy_vote.is_none()),
                option_ids: options(),
            });
        }
        Ok(vec![BallotFact { id: round.id.clone(), open: true, option_ids: options(), entitlements }])
    }

    // ts: Engine.monitoredCastVote
    pub(super) fn monitored_cast_vote(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let Some(ballot) = self.monitored_ballot_facts(Some(pending))?.into_iter().next() else {
            return Ok(());
        };
        let index = pending.resume.get("index").and_then(Value::as_u64).unwrap_or(0);
        let id = usize::try_from(index).ok()
            .and_then(|index| pending.resume.get("order").and_then(|order| order.get(index)))
            .and_then(Value::as_str);
        let Some(unit) = ballot.entitlements.into_iter().find(|unit| Some(unit.id.as_str()) == id) else {
            return Ok(());
        };
        let forced = pending.options.len() == 1 && option == "abstain";
        self.monitored_check(json!({
            "kind": "cast-vote", "actor": actor, "origin": if forced { "mandatory" } else { "voluntary" },
            "ballotId": ballot.id, "entitlementId": unit.id, "optionId": option,
            "votes": unit.votes, "remainingVotes": unit.remaining_votes,
        }))?;
        self.observe_vote(actor, ballot.id, unit.id, option, unit.votes)
    }

    // ts: Engine.monitoredProxyVote
    pub(super) fn monitored_proxy_vote(&mut self, actor: &str, vote: &str) -> EngineResult<()> {
        let Some(round) = self.state.vote_round.as_ref().map(|round| round.id.clone()) else {
            return Ok(());
        };
        self.monitored_assert(json!({
            "kind": "cast-vote", "actor": actor, "origin": "voluntary", "ballotId": round,
            "entitlementId": "vorlon", "optionId": vote, "votes": 1, "remainingVotes": 1,
        }))?;
        self.observe_vote(actor, round, "vorlon".to_owned(), vote, 1)
    }

    fn observe_vote(&mut self, actor: &str, ballot_id: String, entitlement_id: String, option: &str, votes: i64) -> EngineResult<()> {
        let event = Event {
            id: format!("vote:{ballot_id}:{entitlement_id}"),
            at: self.monitored_clock()?,
            kind: EventKind::VoteCast {
                actor: actor.to_owned(), ballot_id, entitlement_id, option_id: option.to_owned(), votes,
            },
        };
        self.monitored_observe(event)
    }

    /// The `ballot-closed` observation of `finishVoteTally`.
    pub(super) fn monitored_ballot_closed(&mut self) -> EngineResult<()> {
        let Some(id) = self.state.vote_round.as_ref().map(|round| round.id.clone()) else {
            return Ok(());
        };
        let event = Event {
            id: format!("ballot-close:{id}"),
            at: self.monitored_clock()?,
            kind: EventKind::BallotClosed(id),
        };
        self.monitored_observe(event)
    }

    // ts: Engine.monitoredNegotiationTransport
    pub(super) fn monitored_negotiation_transport(&self) -> Option<Negotiation> {
        self.state.monitored_deals.as_ref().map(|deals| Negotiation {
            revision: self.state.monitored_negotiation_revision.unwrap_or(0),
            contexts: deals.contexts.clone(),
            drafts: deals.drafts.clone(),
        })
    }

    // ts: Engine.restoreMonitoredNegotiation
    /// A replay returns to an older checkpoint; what the parties negotiated since then stays.
    pub(super) fn restore_monitored_negotiation(&mut self, saved: Option<Negotiation>) {
        let state = &mut *self.state;
        let (Some(saved), Some(deals)) = (saved, state.monitored_deals.as_mut()) else {
            return;
        };
        if state.monitored_negotiation_revision.unwrap_or(0) >= saved.revision {
            return;
        }
        for latest in saved.contexts {
            let Some(current) = deals.contexts.iter_mut().find(|context| {
                context.id == latest.id
                    && context.source.source_play_id == latest.source.source_play_id
                    && context.source.source_generation == latest.source.source_generation
            }) else {
                continue;
            };
            if matches!(current.status, MonitoredContextStatus::Accepted | MonitoredContextStatus::Closed)
                || current.expires_turn != state.turn
                || state.phase != PhaseName::Action
            {
                continue;
            }
            let Some(play) = state.event_plays.iter().find(|play| play.id == current.source.source_play_id) else {
                continue;
            };
            if latest.status == MonitoredContextStatus::Closed {
                current.status = MonitoredContextStatus::Closed;
                current.close_reason = latest.close_reason;
                deals.drafts.retain(|draft| draft.context_id != latest.id);
                continue;
            }
            if latest.status == MonitoredContextStatus::Accepted {
                continue;
            }
            let draft = saved.drafts.iter().find(|draft| draft.context_id == latest.id);
            deals.drafts.retain(|entry| entry.context_id != latest.id);
            deals.drafts.extend(draft.cloned());
            if current.status == MonitoredContextStatus::Reversed || play.reversed {
                current.status = MonitoredContextStatus::Reversed;
                current.reversed_from = Some(if draft.is_some() {
                    MonitoredContextReversedFrom::Drafting
                } else {
                    MonitoredContextReversedFrom::Available
                });
            } else {
                current.status = if draft.is_some() {
                    MonitoredContextStatus::Drafting
                } else {
                    MonitoredContextStatus::Available
                };
            }
        }
        state.monitored_negotiation_revision = Some(saved.revision);
    }

    // ts: Engine.stageMonitoredWarning
    /// Undo the warned command and ask its player to confirm or cancel it.
    pub(super) fn stage_monitored_warning(&mut self, warning: &Value) -> EngineResult<()> {
        let part = |key: &str| {
            warning.get(key).cloned().ok_or(EngineError::Invariant("a monitored warning lacks a part"))
        };
        let mut root = match (&self.context.replaying_command, &self.context.command_checkpoint, &self.context.executing_command) {
            (Some(frame), _, _) => CommandDecisionFrame {
                checkpoint: frame.checkpoint.clone(),
                actor: frame.actor.clone(),
                command: frame.command.clone(),
                answers: frame.answers.clone(),
                unsettled_discard_ids: frame.unsettled_discard_ids.clone(),
                discard_answers: frame.discard_answers.clone(),
                guard_answers: frame.guard_answers.clone(),
            },
            (None, Some(checkpoint), Some(command)) => CommandDecisionFrame {
                checkpoint: Box::new((**checkpoint).clone()),
                actor: command.actor.clone(),
                command: command.command.clone(),
                answers: Vec::new(),
                unsettled_discard_ids: None,
                discard_answers: None,
                guard_answers: None,
            },
            _ => return rejected("A monitored warning needs an authorized native command boundary."),
        };
        let negotiation = self.monitored_negotiation_transport();
        let version = self.state.version;
        let receipts = std::mem::take(&mut self.state.receipts);
        let mut entries: Vec<IdGeneration> = literal(part("entries")?)?;
        for entry in &mut entries {
            if let Some(original) = root.checkpoint.instances.get(&entry.id) {
                entry.generation = original.entry_generation;
            }
        }
        *self.state = (*root.checkpoint).clone();
        // A new state object has no performer records.
        self.offers = NativeOffers::default();
        self.state.version = version;
        for (id, receipt) in receipts.into_inner() {
            self.state.receipts.insert(id, receipt)?;
        }
        self.restore_monitored_negotiation(negotiation);
        let checkpoint = Box::new((*self.state).clone());
        root.checkpoint = checkpoint.clone();
        let action: MonitoredAction = literal(part("action")?)?;
        let assessment: crate::model::MonitoredBreachAssessment = literal(part("assessment")?)?;
        let actor = action_parts(&action).0.to_owned();
        let (key, text) = (assessment.key.clone(), assessment.warning.clone());
        self.state.monitored_breach = Some(Box::new(MonitoredBreach {
            actor: actor.clone(),
            key: key.clone(),
            action,
            assessment,
            at: literal(part("at")?)?,
            entries,
            checkpoint,
            root: Box::new(root),
        }));
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser", "prompt": text,
            "publicPrompt": format!("{} is considering a monitored agreement warning.", self.name(&actor)),
            "options": [
                {"id": "cancel", "label": "Cancel this attempted action"},
                {"id": "confirm", "label": "Confirm the breach and continue if normally legal"},
            ],
            "min": 1, "max": 1,
        }), literal(json!({"flow": "monitored-breach", "key": key}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishMonitoredWarning
    /// A confirmed command never returns: its replay settles, pauses or warns again.
    pub(super) fn finish_monitored_warning(
        &mut self,
        actor: &str,
        key: Option<&str>,
        confirm: bool,
        flow: Option<&str>,
    ) -> EngineResult<()> {
        let Some(warning) = self.state.monitored_breach.clone().filter(|warning| {
            warning.actor == actor && Some(warning.key.as_str()) == key && flow == Some("monitored-breach")
        }) else {
            return rejected("That monitored warning is no longer current.");
        };
        if confirm
            && warning.entries.iter().any(|entry| {
                self.state.instances.get(&entry.id)
                    .is_none_or(|card| card.entry_generation != entry.generation)
            })
        {
            return rejected("A source or target entry changed; cancel and choose the action again.");
        }
        let current = (*self.state).clone();
        self.state.pending = warning.checkpoint.pending.clone();
        self.state.active_seat = warning.checkpoint.active_seat.clone();
        self.state.monitored_breach = None;
        if !confirm {
            return Ok(());
        }
        let checkpoint = self.context.command_checkpoint.take();
        let command = self.context.executing_command.take();
        let result = self.replay_confirmed_breach(*warning);
        self.context.command_checkpoint = checkpoint;
        self.context.executing_command = command;
        if !matches!(result, Err(EngineError::Warned(_) | EngineError::Paused | EngineError::Settled)) {
            *self.state = current;
        }
        result
    }

    fn replay_confirmed_breach(&mut self, warning: MonitoredBreach) -> EngineResult<()> {
        // The transaction restored its pre-intent phase; the staged intent owns this one.
        let mut facts = self.monitored_deal_facts()?;
        facts.clock.phase = warning.at.phase;
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return rejected("The monitored agreement no longer exists.");
        };
        let confirmed = contracts::confirm_breach(deals, &warning.actor, &warning.action, &warning.key, &facts)?;
        self.monitored_apply(confirmed)?;
        let root = *warning.root;
        let checkpoint = Box::new((*self.state).clone());
        self.context.command_checkpoint = Some(std::rc::Rc::new((*checkpoint).clone()));
        self.context.executing_command = Some(super::ExecutingCommand {
            actor: root.actor.clone(),
            command: root.command.clone(),
        });
        self.replay_rule_command(Box::new(DiscardCommandContinuation {
            batch: DiscardOrderBatch { owners: Vec::new() },
            batch_key: String::new(),
            selected: Vec::new(),
            pending_ids: None,
            checkpoint,
            actor: root.actor,
            command: root.command,
            answers: root.answers,
            unsettled_discard_ids: root.unsettled_discard_ids,
            discard_answers: root.discard_answers,
            guard_answers: root.guard_answers,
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
        }))
    }

    /// The war part of `addRelation`: who answers for a war that just started.
    pub(super) fn monitored_war(&mut self, from: &str, to: &str) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let context = &self.context;
        let action = match &context.monitored_war {
            Some(war) => json!({
                "kind": "war", "actor": war.actor, "actionFaction": war.declaring_seat,
                "origin": war.origin, "affectedSeats": [from, to],
            }),
            None => {
                let Some(actor) = context.conditional_effect_actor.as_ref()
                    .or_else(|| context.executing_command.as_ref().map(|command| &command.actor))
                else {
                    return Ok(());
                };
                json!({
                    "kind": "war", "actor": actor, "actionFaction": from,
                    "origin": self.effect_origin(), "affectedSeats": [from, to],
                })
            }
        };
        self.monitored_check(action)
    }

    /// An effect of a paid event or card action is voluntary, any other mandatory.
    pub(super) fn effect_origin(&self) -> VoluntaryOrMandatoryOrReversal {
        if self.context.event_payment_source.is_some() || self.context.current_source_action_id.is_some() {
            VoluntaryOrMandatoryOrReversal::Voluntary
        } else {
            VoluntaryOrMandatoryOrReversal::Mandatory
        }
    }
}
