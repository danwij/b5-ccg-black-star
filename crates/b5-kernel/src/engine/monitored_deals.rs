//! Monitored deals on the engine (gameplay spine, milestone 16): the public facts, the native
//! observation every command ends with, the penalties it applies, the structured negotiation
//! commands and the fulfillment menu, with the support evaluation, declaration preflight and
//! declared-target and round-closing checks of milestone 17. The contract logic is in [`super::monitored_contracts`].
//!
//! Guarded, by name: an open vote round (its ballot facts), a voluntary action that would breach
//! (the staged warning), confirming or cancelling a warning, and reversing a penalty.

use super::{
    Engine,
    declare_admission::DeclaredKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    monitored_contracts::{
        self as contracts, Action, ConflictFact, Contribution, Effect, EntryFact, Event, EventKind, Facts,
        Reduction, wire,
    },
};
use crate::model::{
    CardInstance, Commitment, CommitmentRole, ConflictState, ConflictStateStatus, IdGeneration,
    MonitoredClause, MonitoredClock, MonitoredContext, MonitoredContextStatus, MonitoredContractStatus, MonitoredDealState, MonitoredSource, MonitoredFulfillment, MonitoredPenaltyEffects, MonitoredSeen, MonitoredSeenCommitments,
    MonitoredSeenConflicts, PendingChoice, Status, VoluntaryOrMandatoryOrReversal, VoteRoundPhase,
    js::JsRecord,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

/// `monitoredCommitmentKey`: JavaScript `join` writes a missing part as nothing.
fn commitment_key(conflict: &ConflictState, commitment: &Commitment) -> EngineResult<String> {
    Ok([
        conflict.id.clone(),
        commitment.instance_id.clone(),
        commitment
            .entry_generation
            .map_or_else(String::new, |generation| generation.to_string()),
        commitment.card_action_id.clone().unwrap_or_default(),
        wire(&commitment.role)?,
        commitment.side_seat.clone(),
        commitment
            .participation_change_id
            .clone()
            .unwrap_or_default(),
    ]
    .join("|"))
}

impl Engine {
    // ts: Engine.monitoredClock
    fn monitored_clock(&self) -> EngineResult<MonitoredClock> {
        Ok(MonitoredClock {
            turn: self.state.turn,
            sequence: self.state.sequence,
            phase: wire(&self.state.phase)?,
        })
    }

    // ts: Engine.monitoredResponsibleActor
    pub(crate) fn monitored_responsible_actor(&self, actor: &str, card: Option<&CardInstance>) -> String {
        self.foreign_character_frames()
            .into_iter()
            .find(|frame| {
                frame.action_faction == actor
                    && card.is_none_or(|card| {
                        frame.target_id == card.id
                            && frame.target_generation == card.entry_generation
                    })
            })
            .map(|frame| frame.director.clone())
            .or_else(|| self.participation_grant().map(|grant| grant.director))
            .unwrap_or_else(|| actor.to_owned())
    }

    // ts: Engine.monitoredTargetSeats
    pub(crate) fn monitored_target_seats(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<String>> {
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            let civic = |name: &str| {
                conflict
                    .civic_targets
                    .as_ref()
                    .is_some_and(|targets| targets.iter().any(|target| target == name))
            };
            if self.conflict_targets_controller(conflict, &seat.seat_id)?
                || civic(&seat.seat_id)
                || civic(&self.political_race(seat))
                || conflict.war_defender_seat.as_deref() == Some(seat.seat_id.as_str())
            {
                seats.push(seat.seat_id.clone());
            }
        }
        seats.sort_by(|a, b| crate::model::js::compare_utf16(a, b));
        Ok(seats)
    }

    /// The public entries of `monitoredDealFacts`.
    fn monitored_entry_facts(&self) -> EngineResult<Vec<EntryFact>> {
        let mut entries = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || card.face_down && !card.neutralized {
                continue;
            }
            let r#type = match card.converted_card_type {
                Some(converted) => wire(&converted)?,
                None => wire(&self.def(card)?.primary_type)?,
            };
            entries.push(EntryFact {
                id: card.id.clone(),
                generation: card.entry_generation,
                controller_seat: card.controller_seat.clone(),
                r#type,
                in_play: true,
                public: true,
            });
        }
        Ok(entries)
    }

    // ts: Engine.monitoredDealFacts
    /// Without the ballots, which only validation, acceptance and fulfillment read: see
    /// [`Self::monitored_ballot_guard`].
    pub(crate) fn monitored_deal_facts(&self) -> EngineResult<Facts> {
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Declared || conflict.face_down {
                continue;
            }
            let initiated_sequence = self
                .state
                .monitored_seen
                .as_ref()
                .and_then(|seen| seen.conflicts.iter().find(|entry| entry.id == conflict.id))
                .map_or(0, |entry| entry.sequence);
            conflicts.push(ConflictFact {
                id: conflict.id.clone(),
                initiator_seat: conflict.initiator_seat.clone(),
                r#type: conflict.r#type.clone(),
                target_seats: self.monitored_target_seats(conflict)?,
                status: conflict.status,
                initiated_turn: conflict
                    .initiated_turn
                    .or(conflict.declared_turn)
                    .unwrap_or(self.state.turn),
                initiated_sequence,
            });
        }
        Ok(Facts {
            clock: self.monitored_clock()?,
            active_seats: active_factions(&self.state)
                .map(|seat| seat.seat_id.clone())
                .collect(),
            entries: self.monitored_entry_facts()?,
            conflicts,
        })
    }

    /// `monitoredBallotFacts` is empty without an open vote round and not translated with one.
    fn monitored_ballot_guard(&self) -> EngineResult<()> {
        if self.state.vote_round.as_ref().is_some_and(|round| {
            !matches!(round.phase, VoteRoundPhase::Done | VoteRoundPhase::Passed)
        }) {
            return unsupported("monitoredBallotFacts");
        }
        Ok(())
    }

    /// The public authoring facts, including the empty ballot list outside an open vote.
    pub(crate) fn monitored_authoring_facts(&self) -> EngineResult<Value> {
        self.monitored_ballot_guard()?;
        let mut facts = serde_json::to_value(self.monitored_deal_facts()?)
            .map_err(|error| EngineError::Unrepresentable(format!("facts: {error}")))?;
        facts
            .as_object_mut()
            .ok_or(EngineError::Invariant("facts did not serialize as an object"))?
            .insert("ballots".to_owned(), Value::Array(Vec::new()));
        Ok(facts)
    }

    // ts: Engine.monitoredAcceptanceOpen
    pub(crate) fn monitored_acceptance_open(&self) -> EngineResult<bool> {
        let state = &self.state;
        let Some(pending) = state.pending.as_ref() else {
            return Ok(false);
        };
        if wire(&state.phase)? != "action"
            || state.status != Status::Playing
            || wire(&pending.visibility)? != "public"
        {
            return Ok(false);
        }
        if state.monitored_breach.is_some()
            || state.continuity_rule_choice.is_some()
            || state.damage_command_continuation.is_some()
            || state.discard_command_continuation.is_some()
            || state.guarded_discard_continuation.is_some()
            || state.card_play_window.is_some()
            || state.foreign_character_action.is_some()
            || state
                .premonition_replays
                .as_ref()
                .is_some_and(|frames| !frames.is_empty())
        {
            return Ok(false);
        }
        let kind = wire(&pending.kind)?;
        let flow = pending.flow();
        Ok(kind == "action" && flow == Some("action")
            || kind == "vote" && flow == Some("vote")
            || matches!(flow, Some("leaders-kosh-vote" | "vorlon-proxy-vote")))
    }

    // ts: Engine.monitoredApply
    fn monitored_apply(&mut self, result: Reduction) -> EngineResult<()> {
        let Reduction { state, effects } = result;
        self.state.monitored_deals = Some(state);
        for effect in effects {
            match effect {
                Effect::InfluenceLoss {
                    id,
                    seat,
                    contract_id,
                    source_play_id,
                    reason,
                } => {
                    if self
                        .state
                        .monitored_penalty_effects
                        .iter()
                        .flatten()
                        .any(|entry| entry.id == id)
                    {
                        continue;
                    }
                    let source_id = self
                        .state
                        .monitored_deals
                        .as_ref()
                        .and_then(|deals| {
                            deals.contracts.iter().find(|entry| entry.id == contract_id)
                        })
                        .map(|contract| contract.source.source_id.clone());
                    let play = self
                        .state
                        .event_plays
                        .iter()
                        .position(|play| play.id == source_play_id);
                    let (Some(source_id), Some(play)) = (source_id, play) else {
                        return Err(rejected(
                            "The monitored penalty has no validated source event.",
                        ));
                    };
                    let before = faction(&self.state, &seat)?.applied_influence;
                    let actual = self.lose_rating(&seat, 2.0, 3.0)?;
                    let ordinary = before - faction(&self.state, &seat)?.applied_influence;
                    let operation_id = format!("op-{}", self.state.next_serial);
                    self.state.next_serial += 1;
                    let operation = literal(json!({
                        "id": operation_id,
                        "kind": "loseInfluence",
                        "seatId": seat,
                        "amount": actual,
                        "ordinaryApplied": ordinary,
                        "sourceInstanceId": source_id,
                        "effectTurn": self.state.turn,
                        "reversible": true,
                        "reversed": false,
                        "causalRuleId": id,
                        "monitoredPenalty": {
                            "id": id,
                            "contractId": contract_id,
                            "sourcePlayId": source_play_id,
                            "reason": wire(&reason)?,
                        },
                    }))?;
                    self.state.operations.push(operation);
                    self.state
                        .event_plays
                        .get_mut(play)
                        .ok_or(EngineError::Invariant("the penalty's event play is gone"))?
                        .operation_ids
                        .push(operation_id.clone());
                    self.state
                        .monitored_penalty_effects
                        .get_or_insert_default()
                        .push(MonitoredPenaltyEffects {
                            id,
                            operation_id,
                            contract_id,
                            source_play_id,
                        });
                    let summary = format!(
                        "{} loses {actual} influence under the monitored agreement.",
                        self.name(&seat)
                    );
                    self.log("public", &summary, None)?;
                }
                Effect::ContractEnded {
                    contract_id,
                    reason,
                } => {
                    let summary = format!("Monitored agreement {contract_id} ends: {reason}.");
                    self.log("public", &summary, None)?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.monitoredObserve
    fn monitored_observe(&mut self, event: Event) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let facts = self.monitored_deal_facts()?;
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Ok(());
        };
        let result = contracts::observe(deals, &event, &facts)?;
        self.monitored_apply(result)
    }

    /// `monitoredAssert`: a voluntary action that needs no confirmation passes; the staged
    /// warning is not translated.
    pub(crate) fn monitored_assert(&self, actor: &str, action: &Action) -> EngineResult<()> {
        if self.context.command_checkpoint.is_none() || self.context.executing_command.is_none() {
            return Ok(());
        }
        let Some(deals) = self.state.monitored_deals.as_ref().filter(|deals| {
            deals.contracts.iter().any(|contract| {
                contract.status == MonitoredContractStatus::Active && !contract.reversed
            })
        }) else {
            return Ok(());
        };
        if contracts::assess(deals, actor, action, &self.monitored_deal_facts()?)?.is_empty() {
            return Ok(());
        }
        unsupported("stageMonitoredWarning")
    }

    // ts: Engine.monitoredCheck
    /// `intent` holds the native action's fields apart from `actor` and `origin`, which the
    /// fingerprinted intent ID of a mandatory action also covers.
    fn monitored_check(
        &mut self,
        actor: &str,
        origin: VoluntaryOrMandatoryOrReversal,
        action: &Action,
        mut intent: Map<String, Value>,
    ) -> EngineResult<()> {
        match origin {
            VoluntaryOrMandatoryOrReversal::Voluntary => {
                return self.monitored_assert(actor, action);
            }
            VoluntaryOrMandatoryOrReversal::Reversal => return Ok(()),
            VoluntaryOrMandatoryOrReversal::Mandatory => {}
        }
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Ok(());
        };
        let matches = contracts::assess(deals, actor, action, &self.monitored_deal_facts()?)?;
        if matches.is_empty() {
            return Ok(());
        }
        intent.insert("actor".to_owned(), Value::from(actor));
        intent.insert("origin".to_owned(), Value::from("mandatory"));
        let intent_id = contracts::fingerprint(&Value::Object(intent));
        for (contract_id, clause_ids) in matches {
            let event = Event {
                id: format!("mandatory:{intent_id}:{contract_id}"),
                at: self.monitored_clock()?,
                kind: EventKind::ObjectiveInability {
                    contract_id,
                    seat: actor.to_owned(),
                    clause_ids,
                    reason: "A mandatory native effect made this occurrence impossible."
                        .to_owned(),
                },
            };
            self.monitored_observe(event)?;
        }
        Ok(())
    }

    // ts: Engine.primeMonitoredPublicState
    /// Without the commitment timing a public reconstruction supplies.
    /// The face-up conflicts' commitments by cards still publicly in play: (key, actor).
    pub(crate) fn public_commitments(&self) -> EngineResult<Vec<(String, String)>> {
        let mut found = Vec::new();
        for conflict in self.state.conflicts.iter().filter(|conflict| !conflict.face_down) {
            for commitment in &conflict.commitments {
                let shown = self.state.instances.get(&commitment.instance_id)
                    .is_some_and(|card| self.in_play(card) && (!card.face_down || card.neutralized));
                if shown {
                    found.push((commitment_key(conflict, commitment)?, commitment.seat_id.clone()));
                }
            }
        }
        Ok(found)
    }

    // ts: Engine.monitoredPublicCommitmentSequences
    pub(crate) fn monitored_public_commitment_sequences(&self) -> EngineResult<Vec<MonitoredSeenCommitments>> {
        let keys: Vec<String> = self.public_commitments()?.into_iter().map(|(key, _)| key).collect();
        Ok(self.state.monitored_seen.iter()
            .flat_map(|seen| &seen.commitments)
            .filter(|entry| keys.contains(&entry.key))
            .cloned()
            .collect())
    }

    pub(crate) fn prime_monitored_public_state(&mut self) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let prior = self.state.monitored_seen.take();
        let entries = self
            .monitored_entry_facts()?
            .into_iter()
            .map(|entry| IdGeneration {
                id: entry.id,
                generation: entry.generation,
            })
            .collect();
        let mut conflicts = Vec::new();
        let mut commitments = Vec::new();
        for conflict in &self.state.conflicts {
            conflicts.push(MonitoredSeenConflicts {
                id: conflict.id.clone(),
                status: wire(&conflict.status)?,
                initiated: conflict.initiated_turn.is_some()
                    || !matches!(
                        conflict.status,
                        ConflictStateStatus::Declared | ConflictStateStatus::Canceled
                    ),
                sequence: prior
                    .as_ref()
                    .and_then(|seen| seen.conflicts.iter().find(|entry| entry.id == conflict.id))
                    .map_or(0, |entry| entry.sequence),
            });
            for commitment in &conflict.commitments {
                let key = commitment_key(conflict, commitment)?;
                let sequence = prior
                    .as_ref()
                    .and_then(|seen| {
                        seen.commitments
                            .iter()
                            .find(|entry| entry.key == key && entry.actor == commitment.seat_id)
                    })
                    .map_or(0, |entry| entry.sequence);
                commitments.push(MonitoredSeenCommitments {
                    key,
                    actor: commitment.seat_id.clone(),
                    sequence,
                });
            }
        }
        self.state.monitored_seen = Some(MonitoredSeen {
            turn: self.state.turn,
            phase: wire(&self.state.phase)?,
            entries,
            conflicts,
            commitments,
            wars: self
                .state
                .relations
                .iter()
                .filter(|relation| relation.kind == "war")
                .map(|relation| relation.id.clone())
                .collect(),
            eliminated: self
                .state
                .factions
                .iter()
                .filter(|seat| seat.eliminated)
                .map(|seat| seat.seat_id.clone())
                .collect(),
        });
        self.state.monitored_penalty_effects = Some(
            self.state
                .operations
                .iter()
                .filter_map(|operation| {
                    operation
                        .monitored_penalty
                        .as_ref()
                        .map(|penalty| MonitoredPenaltyEffects {
                            id: penalty.id.clone(),
                            operation_id: operation.id.clone(),
                            contract_id: penalty.contract_id.clone(),
                            source_play_id: penalty.source_play_id.clone(),
                        })
                })
                .collect(),
        );
        Ok(())
    }

    /// The observations of conflicts and their commitments in `monitoredObserveNative`.
    fn monitored_observe_conflicts(
        &mut self,
        seen: &MonitoredSeen,
        facts: &Facts,
        at: &MonitoredClock,
    ) -> EngineResult<()> {
        let native = |key: String, kind: EventKind| Event {
            id: format!("native:{}:{key}", at.turn),
            at: at.clone(),
            kind,
        };
        for conflict in self.state.conflicts.clone() {
            if conflict.face_down {
                continue;
            }
            let old = seen.conflicts.iter().find(|entry| entry.id == conflict.id);
            let initiated = conflict.initiated_turn.is_some()
                || !matches!(
                    conflict.status,
                    ConflictStateStatus::Declared | ConflictStateStatus::Canceled
                );
            if initiated
                && !old.is_some_and(|entry| entry.initiated)
                && let Some(current) = facts.conflicts.iter().find(|entry| entry.id == conflict.id)
            {
                let mut current = current.clone();
                current.initiated_sequence = at.sequence;
                let director = match &conflict.monitored_initiator {
                    Some(cause) => cause.actor.clone(),
                    None => self.monitored_responsible_actor(&conflict.initiator_seat, None),
                };
                let origin = conflict
                    .monitored_initiator
                    .as_ref()
                    .map_or(VoluntaryOrMandatoryOrReversal::Mandatory, |cause| {
                        cause.origin
                    });
                let mut intent = Map::new();
                intent.insert("kind".to_owned(), Value::from("initiate-conflict"));
                intent.insert(
                    "actionFaction".to_owned(),
                    Value::from(conflict.initiator_seat.as_str()),
                );
                intent.insert("type".to_owned(), Value::from(current.r#type.as_str()));
                intent.insert(
                    "targetSeats".to_owned(),
                    Value::from(current.target_seats.clone()),
                );
                let action = Action::InitiateConflict {
                    r#type: current.r#type.clone(),
                    target_seats: current.target_seats.clone(),
                };
                self.monitored_check(&director, origin, &action, intent)?;
                self.monitored_observe(native(
                    format!("initiated:{}", conflict.id),
                    EventKind::ConflictInitiated(current),
                ))?;
            }
            if conflict.status == ConflictStateStatus::Canceled
                && old.map(|entry| entry.status.as_str()) != Some("canceled")
            {
                self.monitored_observe(native(
                    format!("canceled:{}", conflict.id),
                    EventKind::ConflictCanceled(conflict.id.clone()),
                ))?;
            }
            for commitment in &conflict.commitments {
                let key = commitment_key(&conflict, commitment)?;
                let support = match commitment.role {
                    CommitmentRole::Support => true,
                    CommitmentRole::Oppose => false,
                    CommitmentRole::Attack
                    | CommitmentRole::Leader
                    | CommitmentRole::Participant => continue,
                };
                if seen.commitments.iter().any(|entry| entry.key == key) {
                    continue;
                }
                let Some(card) = self.state.instances.get(&commitment.instance_id) else {
                    continue;
                };
                let actor = match &commitment.monitored_cause {
                    Some(cause) => cause.actor.clone(),
                    None => self.monitored_responsible_actor(&commitment.seat_id, Some(card)),
                };
                let controller = card.controller_seat.clone();
                let entry = IdGeneration {
                    id: card.id.clone(),
                    generation: commitment.entry_generation.unwrap_or(card.entry_generation),
                };
                if !support {
                    let origin = commitment
                        .monitored_cause
                        .as_ref()
                        .map_or(VoluntaryOrMandatoryOrReversal::Mandatory, |cause| {
                            cause.origin
                        });
                    let mut intent = Map::new();
                    intent.insert("kind".to_owned(), Value::from("oppose"));
                    intent.insert(
                        "actionFaction".to_owned(),
                        Value::from(commitment.seat_id.as_str()),
                    );
                    intent.insert("physicalController".to_owned(), Value::from(controller));
                    intent.insert("conflictId".to_owned(), Value::from(conflict.id.as_str()));
                    intent.insert(
                        "initiatorSeat".to_owned(),
                        Value::from(conflict.initiator_seat.as_str()),
                    );
                    let action = Action::Oppose {
                        initiator_seat: conflict.initiator_seat.clone(),
                    };
                    self.monitored_check(&actor, origin, &action, intent)?;
                }
                self.monitored_observe(native(
                    format!("commit:{key}"),
                    EventKind::Committed {
                        actor,
                        entry,
                        conflict_id: conflict.id.clone(),
                        support,
                    },
                ))?;
            }
        }
        Ok(())
    }

    // ts: Engine.monitoredObserveNative
    /// Compare the public state with the last one seen and report each change to the contracts.
    pub(crate) fn monitored_observe_native(&mut self) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        let Some(seen) = self.state.monitored_seen.clone() else {
            return self.prime_monitored_public_state();
        };
        let at = self.monitored_clock()?;
        let facts = self.monitored_deal_facts()?;
        let native = |key: String, kind: EventKind| Event {
            id: format!("native:{}:{key}", at.turn),
            at: at.clone(),
            kind,
        };
        let previous = MonitoredClock {
            turn: seen.turn,
            sequence: at.sequence,
            phase: seen.phase.clone(),
        };
        if seen.phase == "action" && wire(&self.state.phase)? != "action" {
            self.monitored_observe(Event {
                id: format!("native:{}:action-close", seen.turn),
                at: previous.clone(),
                kind: EventKind::ActionRoundClosed,
            })?;
        }
        if seen.turn != self.state.turn {
            self.monitored_observe(Event {
                id: format!("native:{}:end", seen.turn),
                at: previous,
                kind: EventKind::TurnEnded,
            })?;
            self.monitored_observe(native("start".to_owned(), EventKind::TurnStarted))?;
        }
        for entry in &seen.entries {
            if !facts
                .entries
                .iter()
                .any(|current| current.id == entry.id && current.generation == entry.generation)
            {
                self.monitored_observe(native(
                    format!("left:{}:{}", entry.id, entry.generation),
                    EventKind::EntryLeft(entry.clone()),
                ))?;
            }
        }
        self.monitored_observe_conflicts(&seen, &facts, &at)?;
        let wars: Vec<(String, Vec<String>)> = self
            .state
            .relations
            .iter()
            .filter(|relation| relation.kind == "war" && !seen.wars.contains(&relation.id))
            .map(|relation| (relation.id.clone(), relation.parties.clone()))
            .collect();
        for (id, parties) in wars {
            self.monitored_observe(native(format!("war:{id}"), EventKind::WarStarted(parties)))?;
        }
        let eliminated: Vec<String> = self
            .state
            .factions
            .iter()
            .filter(|seat| seat.eliminated && !seen.eliminated.contains(&seat.seat_id))
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat in eliminated {
            self.monitored_observe(native(
                format!("eliminated:{seat}"),
                EventKind::Eliminated(seat),
            ))?;
        }
        if self.state.status == Status::Finished {
            self.monitored_observe(native("finished".to_owned(), EventKind::MatchEnded))?;
        }
        self.prime_monitored_public_state()?;
        if let Some(current) = self.state.monitored_seen.as_mut() {
            for conflict in &mut current.conflicts {
                if conflict.initiated
                    && !seen
                        .conflicts
                        .iter()
                        .any(|entry| entry.id == conflict.id && entry.initiated)
                {
                    conflict.sequence = at.sequence;
                }
            }
            for commitment in &mut current.commitments {
                if !seen.commitments.iter().any(|entry| entry.key == commitment.key) {
                    commitment.sequence = at.sequence;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.monitoredSupportCheckpoint
    pub(crate) fn monitored_support_checkpoint(&mut self, conflict_id: &str) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        self.monitored_observe_native()?;
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("the evaluated conflict is gone"))?;
        let mut contributions = Vec::new();
        for commitment in &conflict.commitments {
            if commitment.role != CommitmentRole::Support
                || commitment.side_seat != conflict.initiator_seat
            {
                continue;
            }
            let amount = self.contribution(commitment, conflict)?.max(0.0);
            let key = commitment_key(conflict, commitment)?;
            let committed_at_sequence = self
                .state
                .monitored_seen
                .as_ref()
                .and_then(|seen| seen.commitments.iter().find(|entry| entry.key == key))
                .map_or(0, |entry| entry.sequence);
            contributions.push(Contribution {
                seat: commitment.seat_id.clone(),
                amount,
                committed_at_sequence,
            });
        }
        let event = Event {
            id: format!("support:{conflict_id}"),
            at: self.monitored_clock()?,
            kind: EventKind::SupportEvaluated {
                conflict_id: conflict_id.to_owned(),
                contributions,
            },
        };
        self.monitored_observe(event)
    }

    // ts: Engine.monitoredDeclaredTargets
    /// Every declared conflict states whom it targets before the declarations are revealed.
    pub(crate) fn monitored_declared_targets(&mut self) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        for conflict in self.state.conflicts.clone() {
            if conflict.status != ConflictStateStatus::Declared {
                continue;
            }
            let targets = self.monitored_target_seats(&conflict)?;
            if targets.is_empty() {
                continue;
            }
            let cause = conflict.monitored_initiator.as_ref();
            let director =
                cause.map_or_else(|| conflict.initiator_seat.clone(), |cause| cause.actor.clone());
            let origin = cause.map_or(VoluntaryOrMandatoryOrReversal::Mandatory, |cause| {
                cause.origin
            });
            let mut intent = Map::new();
            intent.insert("kind".to_owned(), Value::from("initiate-conflict"));
            intent.insert(
                "actionFaction".to_owned(),
                Value::from(conflict.initiator_seat.as_str()),
            );
            intent.insert("type".to_owned(), Value::from(conflict.r#type.as_str()));
            intent.insert("targetSeats".to_owned(), Value::from(targets.clone()));
            let action = Action::InitiateConflict {
                r#type: conflict.r#type.clone(),
                target_seats: targets,
            };
            self.monitored_check(&director, origin, &action, intent)?;
        }
        Ok(())
    }

    // ts: Engine.monitoredDeclarationPreflight
    /// A card conflict with one public faction target states its intent before any declaration
    /// payment.
    pub(crate) fn monitored_declaration_preflight(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<()> {
        let active = self.state.monitored_deals.as_ref().is_some_and(|deals| {
            deals.contracts.iter().any(|contract| {
                contract.status == MonitoredContractStatus::Active && !contract.reversed
            })
        });
        if !active {
            return Ok(());
        }
        let behavior = self.behavior(source)?;
        let Some((behavior_id, spec)) = behavior
            .as_ref()
            .and_then(|b| b.conflict.as_ref().map(|c| (b.id.as_str(), c)))
        else {
            return Ok(());
        };
        let Some(gate) = spec.target_faction.as_ref() else {
            return Ok(());
        };
        if !self.card_conflict_offer_legal(actor, source, false, self.open_conflict_declarations())? {
            return Ok(());
        }
        let partial = DeclaredKind {
            conflict_type: &spec.conflict_type,
            behavior_id,
        };
        let mut targets = Vec::new();
        for target in active_factions(&self.state) {
            if self.faction_conflict_target_legal(actor, target, gate, &partial)? {
                targets.push(target.seat_id.clone());
            }
        }
        // Several endpoints stay separate intents.
        if targets.len() != 1 {
            return Ok(());
        }
        let responsible = self.monitored_responsible_actor(actor, None);
        self.monitored_assert(
            &responsible,
            &Action::InitiateConflict {
                r#type: spec.conflict_type.clone(),
                target_seats: targets,
            },
        )
    }

    // ts: Engine.monitoredNativeCommand
    /// The structured negotiation and fulfillment commands. `args` is the command's argument
    /// record, which TypeScript reads as a `MonitoredDealIntent`.
    pub(crate) fn monitored_native_command(
        &mut self,
        actor: &str,
        args: &JsRecord<Value>,
    ) -> EngineResult<()> {
        let text = |key: &str| args.get(key).and_then(Value::as_str);
        let op = text("op");
        match op {
            Some("confirm-breach" | "cancel-breach") => {
                return unsupported("finishMonitoredWarning");
            }
            Some("fulfill") => {
                return self.perform_monitored_fulfillment(
                    actor,
                    text("contractId"),
                    text("clauseId"),
                    text("actionId"),
                );
            }
            Some(_) | None => {}
        }
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Err(rejected("No Monitored Deal authorizes this negotiation."));
        };
        if !active_factions(&self.state).any(|seat| seat.seat_id == actor) {
            return Err(rejected("Only an active monitored party may negotiate."));
        }
        self.monitored_ballot_guard()?;
        let facts = self.monitored_deal_facts()?;
        let before = deals.contracts.len();
        let context_id = text("contextId");
        let result = match op {
            Some(op @ ("propose" | "counter")) => {
                let existing = deals
                    .drafts
                    .iter()
                    .any(|draft| Some(draft.context_id.as_str()) == context_id);
                if op == "counter" && !existing || op == "propose" && existing {
                    return Err(rejected(
                        "Choose the current proposal or counteroffer operation.",
                    ));
                }
                contracts::revise(
                    deals,
                    actor,
                    context_id,
                    args.get("terms"),
                    &facts,
                    args.get("expectedRevision"),
                )?
            }
            Some("accept") => {
                if !self.monitored_acceptance_open()? {
                    return Err(rejected(
                        "Finish the current required choice before accepting a monitored agreement.",
                    ));
                }
                contracts::accept(
                    deals,
                    actor,
                    context_id,
                    args.get("revision"),
                    args.get("fingerprint"),
                    &facts,
                )?
            }
            Some(op @ ("reject" | "abandon")) => {
                let revision = deals
                    .drafts
                    .iter()
                    .find(|draft| Some(draft.context_id.as_str()) == context_id)
                    .map_or(0, |draft| draft.revision);
                if args
                    .get("expectedRevision")
                    .is_some_and(|expected| expected.as_f64() != Some(revision as f64))
                {
                    return Err(rejected("That monitored draft revision changed."));
                }
                contracts::close(deals, actor, context_id, op)?
            }
            Some(_) | None => return Err(rejected("Unsupported Monitored Deal operation.")),
        };
        let accepted = (result.state.contracts.len() > before)
            .then(|| result.state.contracts.last())
            .flatten()
            .map(|contract| (contract.id.clone(), contract.terms.parties.clone()));
        self.monitored_apply(result)?;
        self.state.monitored_negotiation_revision =
            Some(self.state.monitored_negotiation_revision.unwrap_or(0) + 1);
        if let Some((id, (first, second))) = accepted {
            let summary = format!(
                "{} and {} accept monitored agreement {id}.",
                self.name(&first),
                self.name(&second)
            );
            self.log("public", &summary, None)?;
        }
        Ok(())
    }

    // ts: Engine.monitoredFulfillmentChoices
    /// The native actions that would fulfill each of the chooser's due duties, as TypeScript's
    /// `{ contractId, clauseId, actions }` rows. A vote duty offers none without an open ballot.
    pub(crate) fn monitored_fulfillment_choices(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let Some(pending) = self
            .state
            .pending
            .as_ref()
            .filter(|pending| pending.chooser_seat == actor)
        else {
            return Ok(Vec::new());
        };
        let Some(deals) = self.state.monitored_deals.as_ref() else {
            return Ok(Vec::new());
        };
        if self.state.monitored_breach.is_some() {
            return Ok(Vec::new());
        }
        self.monitored_ballot_guard()?;
        let facts = self.monitored_deal_facts()?;
        let mut rows = Vec::new();
        for (contract, clause, progress) in contracts::active_clauses(deals, actor, &facts)? {
            let actions = self.fulfilling_options(pending, clause, progress);
            if !actions.is_empty() {
                rows.push(json!({
                    "contractId": contract.id,
                    "clauseId": contracts::parts(clause).id,
                    "actions": actions,
                }));
            }
        }
        Ok(rows)
    }

    fn fulfilling_options(
        &self,
        pending: &PendingChoice,
        clause: &MonitoredClause,
        progress: &crate::model::MonitoredClauseProgress,
    ) -> Vec<Value> {
        if !matches!(
            clause,
            MonitoredClause::Support(_) | MonitoredClause::Commit(_)
        ) {
            return Vec::new();
        }
        let selected = contracts::selected_conflict(clause, progress);
        pending
            .options
            .iter()
            .filter(|option| {
                if !option.id.starts_with("support:") {
                    return false;
                }
                let mut pieces = option.id.split(':').skip(1);
                let (entry_id, conflict_id) = (pieces.next().unwrap_or(""), pieces.next());
                let Some(entry) = self.state.instances.get(entry_id) else {
                    return false;
                };
                conflict_id == selected
                    && contracts::commit_entry(clause).is_none_or(|promised| {
                        entry_id == promised.id && entry.entry_generation == promised.generation
                    })
            })
            .map(|option| json!({"id": option.id, "label": option.label}))
            .collect()
    }

    // ts: Engine.performMonitoredFulfillment
    fn perform_monitored_fulfillment(
        &mut self,
        actor: &str,
        contract_id: Option<&str>,
        clause_id: Option<&str>,
        action_id: Option<&str>,
    ) -> EngineResult<()> {
        let choices = self.monitored_fulfillment_choices(actor)?;
        let choice = choices.iter().find(|row| {
            row.get("contractId").and_then(Value::as_str) == contract_id
                && row.get("clauseId").and_then(Value::as_str) == clause_id
        });
        let offered = choice
            .and_then(|row| row.get("actions"))
            .and_then(Value::as_array)
            .is_some_and(|actions| {
                actions
                    .iter()
                    .any(|action| action.get("id").and_then(Value::as_str) == action_id)
            });
        let (true, Some(pending), Some(contract_id), Some(clause_id), Some(action_id)) = (
            offered,
            self.state.pending.as_ref(),
            contract_id,
            clause_id,
            action_id,
        ) else {
            return Err(rejected("Choose a current native fulfillment action."));
        };
        let decision_id = pending.decision_id.clone();
        // Only `support:` actions are offered while no ballot is open.
        let entry = action_id
            .strip_prefix("support:")
            .and_then(|rest| rest.split(':').next())
            .and_then(|id| self.state.instances.get(id))
            .map(|entry| IdGeneration {
                id: entry.id.clone(),
                generation: entry.entry_generation,
            });
        self.state.monitored_fulfillment = Some(MonitoredFulfillment {
            actor: actor.to_owned(),
            contract_id: contract_id.to_owned(),
            clause_id: clause_id.to_owned(),
            action_id: action_id.to_owned(),
            entry,
        });
        let mut args = JsRecord::new();
        args.insert("decisionId".to_owned(), Value::from(decision_id))?;
        args.insert("optionIds".to_owned(), Value::from(vec![action_id]))?;
        match self.submit_choice(actor, &args)? {
            Some(error) => Err(EngineError::Rejected(error.message)),
            None => Ok(()),
        }
    }

    // ts: Engine.monitoredClosingAction
    /// Closing the round breaches a due commitment the actor could still make. Offering it needs a
    /// ready participant; the breach itself would stage a warning, which is not translated.
    pub(crate) fn monitored_closing_action(&self) -> EngineResult<()> {
        let (Some(command), Some(deals)) = (
            self.context.executing_command.as_ref(),
            self.state.monitored_deals.as_ref(),
        ) else {
            return Ok(());
        };
        if wire(&self.state.phase)? != "action" {
            return Ok(());
        }
        let actor = command.actor.as_str();
        let facts = self.monitored_deal_facts()?;
        let mut due = Vec::new();
        for (contract, clause, progress) in contracts::active_clauses(deals, actor, &facts)? {
            let MonitoredClause::Commit(commit) = clause else {
                continue;
            };
            let selected = contracts::selected_conflict(clause, progress);
            let Some(conflict) = self.state.conflicts.iter().find(|conflict| {
                Some(conflict.id.as_str()) == selected
                    && conflict.status == ConflictStateStatus::Initiated
            }) else {
                continue;
            };
            let offered = format!("support:{}:{}", commit.entry.id, conflict.id);
            if self
                .participation_options(actor, conflict)?
                .iter()
                .any(|(option, _)| {
                    option.get("id").and_then(Value::as_str) == Some(offered.as_str())
                })
            {
                due.push((contract.id.clone(), commit.id.clone()));
            }
        }
        if due.is_empty() {
            return Ok(());
        }
        self.monitored_assert(
            actor,
            &Action::CloseActionRound {
                unfulfilled_duties: due,
            },
        )
    }
}

/// The monitored-deal probes: a deal state the harness supplies is installed first, so the
/// observation, negotiation and fulfillment paths run from any probed state.
impl Engine {
    /// Prime the supplied deals, age what was seen as `edit` says, and observe.
    pub(crate) fn probe_monitored_observe(
        &mut self,
        deals: MonitoredDealState,
        edit: &str,
        play: crate::model::EventPlayRecord,
    ) -> EngineResult<()> {
        if self.state.event_plays.is_empty() {
            self.state.event_plays.push(play);
        }
        self.state.monitored_deals = Some(deals);
        self.state.monitored_seen = None;
        if edit != "unprimed" {
            self.prime_monitored_public_state()?;
        }
        if let Some(seen) = self.state.monitored_seen.as_mut() {
            if edit == "turn" {
                seen.phase = "action".to_owned();
                self.state.turn += 1;
            }
            if edit == "fresh" || edit == "finished" {
                seen.conflicts.clear();
                seen.commitments.clear();
                seen.wars.clear();
                seen.eliminated.clear();
            }
            if edit == "left" {
                seen.entries.push(IdGeneration {
                    id: "probe-gone".to_owned(),
                    generation: 1,
                });
            }
        }
        if edit == "closed" {
            if let Some(seen) = self.state.monitored_seen.as_mut() {
                seen.phase = "action".to_owned();
            }
            self.state.phase = crate::model::PhaseName::Resolution;
        }
        if edit == "finished" {
            self.state.status = Status::Finished;
        }
        self.monitored_observe_native()
    }

    /// A command in progress, so a voluntary action is assessed as it would be inside `apply`.
    fn probe_command_context(&mut self, actor: &str) {
        self.context.command_checkpoint = Some(self.state.clone());
        self.context.executing_command = Some(super::ExecutingCommand {
            actor: actor.to_owned(),
            command: crate::model::MatchCommand {
                match_id: String::new(),
                command_id: String::new(),
                expected_version: 0,
                kind: String::new(),
                args: JsRecord::new(),
            },
        });
    }

    pub(crate) fn probe_support_checkpoint(
        &mut self,
        deals: MonitoredDealState,
        conflict_id: &str,
        play: crate::model::EventPlayRecord,
    ) -> EngineResult<()> {
        if self.state.event_plays.is_empty() {
            self.state.event_plays.push(play);
        }
        self.state.monitored_deals = Some(deals);
        self.state.monitored_seen = None;
        self.prime_monitored_public_state()?;
        self.monitored_support_checkpoint(conflict_id)
    }

    /// The conflict is declared again, with the contract's other party as a target and no
    /// recorded initiator, so the declaration is a mandatory one.
    pub(crate) fn probe_declared_targets(
        &mut self,
        deals: MonitoredDealState,
        conflict_id: &str,
        target: &str,
        play: crate::model::EventPlayRecord,
    ) -> EngineResult<()> {
        if self.state.event_plays.is_empty() {
            self.state.event_plays.push(play);
        }
        self.state.monitored_deals = Some(deals);
        let conflict = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("the declared-targets probe's conflict"))?;
        conflict.status = ConflictStateStatus::Declared;
        conflict.civic_targets = Some(vec![target.to_owned()]);
        conflict.monitored_initiator = None;
        self.monitored_declared_targets()
    }

    pub(crate) fn probe_declaration_preflight(
        &mut self,
        deals: MonitoredDealState,
        actor: &str,
        card_id: &str,
    ) -> EngineResult<()> {
        if let Some(card) = self.state.instances.get_mut(card_id) {
            card.zone = crate::model::ZoneName::Hand;
        }
        if let Some(seat) = self
            .state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
        {
            seat.conflict_declared = false;
        }
        self.state.monitored_deals = Some(deals);
        self.probe_command_context(actor);
        let source = self
            .state
            .instances
            .get(card_id)
            .ok_or(EngineError::Invariant("the preflight probe's card"))?;
        self.monitored_declaration_preflight(actor, source)
    }

    pub(crate) fn probe_closing_action(
        &mut self,
        deals: MonitoredDealState,
        actor: &str,
    ) -> EngineResult<()> {
        self.state.monitored_deals = Some(deals);
        self.probe_command_context(actor);
        self.monitored_closing_action()
    }

    pub(crate) fn probe_monitored_attack(
        &mut self,
        deals: MonitoredDealState,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        self.state.monitored_deals = Some(deals);
        self.probe_command_context(actor);
        self.probe_attack(actor, option)
    }

    /// A join from the Action round, with a fulfillment recorded for the joining card when the
    /// probe supplies deals, followed by the Psi Arbitrators prompt.
    pub(crate) fn probe_participate(
        &mut self,
        actor: &str,
        option: &str,
        deals: Option<MonitoredDealState>,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if let Some(deals) = deals {
            self.state.monitored_deals = Some(deals);
            let entry = option
                .split(':')
                .nth(1)
                .and_then(|id| self.state.instances.get(id))
                .map(|card| IdGeneration {
                    id: card.id.clone(),
                    generation: card.entry_generation,
                });
            self.state.monitored_fulfillment = Some(MonitoredFulfillment {
                actor: actor.to_owned(),
                contract_id: "probe-0:contract".to_owned(),
                clause_id: "promise".to_owned(),
                action_id: option.to_owned(),
                entry,
            });
        }
        self.participate(actor, option)?;
        self.prompt_monitored_psi()
    }

    pub(crate) fn probe_monitored_command(
        &mut self,
        deals: MonitoredDealState,
        actor: &str,
        intent: &JsRecord<Value>,
    ) -> EngineResult<()> {
        self.state.monitored_deals = Some(deals);
        self.monitored_native_command(actor, intent)
    }

    pub(crate) fn probe_monitored_choices(
        &mut self,
        deals: MonitoredDealState,
        actor: &str,
    ) -> EngineResult<Vec<Value>> {
        self.state.monitored_deals = Some(deals);
        self.monitored_fulfillment_choices(actor)
    }
    // ts: Engine.finishMonitoredOpening
    pub(crate) fn finish_monitored_opening(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let opening = self
            .state
            .monitored_opening
            .clone()
            .filter(|opening| opening.actor == actor && matches!(option, "yes" | "no"))
            .filter(|_| pending.flow() == Some("monitored-deal-start"))
            .ok_or_else(|| rejected("That monitored opening changed."))?;
        let play_id = pending.resume.get("playId").and_then(Value::as_str);
        let play = self
            .state
            .event_plays
            .iter()
            .find(|play| Some(play.id.as_str()) == play_id)
            .filter(|play| !play.reversed)
            .ok_or_else(|| rejected("That Monitored Deal was reversed."))?;
        let play_id = play.id.clone();
        if option == "yes" {
            let deals = self.state.monitored_deals.clone().unwrap_or_else(|| MonitoredDealState {
                contexts: Vec::new(),
                drafts: Vec::new(),
                contracts: Vec::new(),
                processed_event_ids: Vec::new(),
            });
            let created_at = self.monitored_clock()?;
            let context = MonitoredContext {
                id: format!("monitored:{play_id}"),
                proposer_seat: actor.to_owned(),
                source: MonitoredSource {
                    source_id: opening.source_id.clone(),
                    source_generation: opening.source_generation,
                    source_play_id: play_id,
                    monitor: opening.monitor.clone(),
                    rotation_sequence: opening.rotation_sequence,
                    rotation_effect_id: opening.operation_ids.first().cloned(),
                },
                expires_turn: self.state.turn,
                created_at,
                status: MonitoredContextStatus::Available,
                close_reason: None,
                reversed_from: None,
            };
            self.state.monitored_deals = Some(deals);
            let reduction = contracts::create_context(
                self.state.monitored_deals.as_ref().ok_or(EngineError::Invariant("monitored deals"))?,
                context,
            )?;
            self.monitored_apply(reduction)?;
            if self.state.monitored_seen.is_none() {
                self.prime_monitored_public_state()?;
            }
        }
        self.state.monitored_opening = None;
        self.state.pending = None;
        // `finishCopiedEventChoice`: only a stored event replay of this seat does anything.
        self.copied_event_choice_guard(actor)
    }
}
