//! What a Babylon 5 or ISA vote with an effect does once its ballots are counted.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal, safe_integer},
    sponsor_costs::tension_key,
};
use crate::model::{
    ActorOrTarget, CardInstance, CardType, ConflictBehaviorResolutionPackage, ConflictStateStatus, ContingencyTrigger, ContinuityCardPolicy,
    CouncilAbstentions, CouncilConflictPenalties, CouncilVoteAction, CouncilVoteActionBabylonPerVote,
    CouncilVoteActionConflictStrengthAmount, CouncilVoteActionMilitaryOppositionAmount, CouncilVoteEffect, EffectOp, MatchState, PendingChoice,
    SupportOrOppose, VoteRoundAfter, VoteRoundKind, VoteRoundPhase, ZoneName,
};
use serde_json::{Map, Value, json};

const OVERFLOW: EngineError = EngineError::Invariant("a Council vote total overflowed");

/// The counted ballots, with the voters who said yes.
struct Outcome<'v> {
    yes: i64,
    no: i64,
    yes_seats: &'v [String],
}

impl Engine {
    // ts: Engine.resolveCouncilVote
    pub(super) fn resolve_council_vote(&mut self, yes: i128, no: i128, yes_seats: &[String]) -> EngineResult<()> {
        let effect = self.state.council_vote_effect.clone()
            .ok_or(EngineError::Invariant("resolveCouncilVote: no vote effect"))?;
        if council_source(&self.state, &effect).is_none() {
            return Err(EngineError::Rejected("The accepted vote source is missing.".to_owned()));
        }
        let outcome = Outcome {
            yes: i64::try_from(yes).map_err(|_| OVERFLOW)?,
            no: i64::try_from(no).map_err(|_| OVERFLOW)?,
            yes_seats,
        };
        let chosen = if yes > no { &effect.spec.pass } else { &effect.spec.fail };
        let start = self.state.operations.len();
        let action = std::mem::replace(&mut self.context.current_source_action_id, effect.action_id.clone());
        let conflict = self.context.conflict_reward_context_id.clone();
        if effect.after_conflict_id.is_some() {
            self.context.conflict_reward_context_id.clone_from(&effect.after_conflict_id);
        }
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let aftermath = std::mem::replace(&mut self.context.aftermath_play_context_id, effect.aftermath_play_id.clone());
        let mut drew = false;
        let mut discard = 0i64;
        let result: EngineResult<()> = (|| {
            for action in effect.spec.always.iter().flatten().chain(chosen) {
                if let CouncilVoteAction::DrawYesVoters(draw) = action {
                    for seat in outcome.yes_seats {
                        let before = self.hand(seat)?.len();
                        self.council_op(seat, &effect, json!({"op": "drawCards", "amount": draw.amount}), &[])?;
                        drew |= self.hand(seat)?.len() > before;
                    }
                } else if let CouncilVoteAction::DiscardActor(cards) = action {
                    discard = discard.checked_add(cards.amount).ok_or(OVERFLOW)?;
                } else {
                    self.apply_council_action(&effect, action, &outcome)?;
                }
            }
            Ok(())
        })();
        self.context.recording_event_effects = recording;
        self.context.aftermath_play_context_id = aftermath;
        self.context.conflict_reward_context_id = conflict;
        self.context.current_source_action_id = action;
        result?;
        self.link_council_vote_operations(&effect, start);
        if drew && let Some(play) = self.state.event_plays.iter_mut()
            .find(|play| Some(play.id.as_str()) == effect.event_play_id.as_deref())
        {
            play.irreversible_reason = Some("Cards drawn after a vote reveal private information (REV03).".to_owned());
        }
        if discard > 0 && self.prompt_council_discard(&effect, discard)? {
            return Ok(());
        }
        self.state.council_vote_effect = None;
        self.complete_vote_round(after(&effect))
    }

    fn council_op(&mut self, seat: &str, effect: &CouncilVoteEffect, op: Value, targets: &[String]) -> EngineResult<()> {
        self.council_ops(seat, effect, &[literal(op)?], targets)
    }

    /// `instances[sourceId] ?? sourceSnapshot`: a vote that outlived its source acts through the saved
    /// copy, held in the table only while the ops apply.
    fn council_ops(&mut self, seat: &str, effect: &CouncilVoteEffect, ops: &[EffectOp], targets: &[String]) -> EngineResult<()> {
        if self.state.instances.contains_key(&effect.source_id) {
            return self.apply_ops(seat, &effect.source_id, ops, targets);
        }
        let saved = effect.source_snapshot.clone()
            .ok_or(EngineError::Invariant("The accepted vote source is missing."))?;
        self.state.instances.insert(effect.source_id.clone(), saved)?;
        let result = self.apply_ops(seat, &effect.source_id, ops, targets);
        self.state.instances.remove(&effect.source_id);
        result
    }

    /// The source is still the card that called the vote, and still in play.
    fn council_source_live(&self, effect: &CouncilVoteEffect) -> EngineResult<bool> {
        let Some(source) = self.state.instances.get(&effect.source_id) else {
            // TypeScript reads and marks the saved copy (its generation always matches itself).
            return Ok(effect.source_snapshot.as_ref().is_some_and(|saved| self.in_play(saved)));
        };
        Ok(self.in_play(source)
            && effect.source_snapshot.as_ref().is_some_and(|saved| saved.entry_generation == source.entry_generation))
    }

    fn mark_council_source(&mut self, effect: &CouncilVoteEffect, counter: &str) -> EngineResult<()> {
        if self.council_source_live(effect)? {
            let card = match self.state.instances.get_mut(&effect.source_id) {
                Some(card) => card,
                // The saved copy is marked in the vote effect itself.
                None => match self.state.council_vote_effect.as_mut().and_then(|saved| saved.source_snapshot.as_mut()) {
                    Some(saved) => saved,
                    None => return Ok(()),
                },
            };
            card.effect_counters.get_or_insert_default().insert(counter.to_owned(), 1)?;
        }
        Ok(())
    }

    fn apply_council_action(
        &mut self, effect: &CouncilVoteEffect, action: &CouncilVoteAction, outcome: &Outcome<'_>,
    ) -> EngineResult<()> {
        let actor = effect.actor_seat.as_str();
        match action {
            CouncilVoteAction::IsaAdmission(admission) => {
                if self.state.isa.exists && !self.isa_membership_blocked(&admission.seat)?
                    && !faction(&self.state, &admission.seat)?.drakh && !self.state.isa.members.contains(&admission.seat)
                {
                    self.state.isa.members.push(admission.seat.clone());
                }
                Ok(())
            }
            CouncilVoteAction::WarCrimes(trial) => {
                let turn = self.state.turn;
                if let Some(vote) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == trial.conflict_id)
                    .and_then(|conflict| conflict.agenda_victory_war_vote.as_mut())
                    .filter(|vote| vote.turn == turn)
                {
                    vote.passed = true;
                }
                Ok(())
            }
            CouncilVoteAction::ActivateLastHope(_) => self.mark_council_source(effect, "hopeActive"),
            CouncilVoteAction::ActivateHeavyResistance(_) => self.mark_council_source(effect, "heavyActive"),
            CouncilVoteAction::ContinuityCompensation(vote) => self.compensation_passed(&vote.conflict_id),
            CouncilVoteAction::EndTargetWarUnderBabylon(_) => self.end_war_under_babylon(effect),
            CouncilVoteAction::MilitaryOpposition(opposition) => {
                let base = match &opposition.amount {
                    CouncilVoteActionMilitaryOppositionAmount::Number(amount) => *amount as f64,
                    CouncilVoteActionMilitaryOppositionAmount::Literal(_) => self.effective_babylon_influence()?.0,
                };
                let factor = if opposition.per_yes == Some(true) { outcome.yes as f64 } else { 1.0 };
                let amount = safe_integer(base * factor, "Council opposition")?;
                self.council_opposition(effect, amount, opposition.station_loss_on_success == Some(true))
            }
            CouncilVoteAction::RecognizeLocation(_) => self.recognize_council_location(effect),
            CouncilVoteAction::YesVoterAllowance(allowance) => {
                let amount = outcome.yes.checked_mul(allowance.per_yes).ok_or(OVERFLOW)?;
                for seat in outcome.yes_seats {
                    self.council_op(seat, effect, json!({"op": "scheduleTemporaryInfluence", "amount": amount}), &[])?;
                }
                Ok(())
            }
            CouncilVoteAction::StopNewParticipants(_) => {
                let id = self.council_rule_id("council-participation");
                self.state.participation_effects.get_or_insert_default().push(literal(json!({
                    "id": id, "kind": "global-entry-ban", "turn": self.state.turn, "sourceSeat": actor,
                }))?);
                self.record_benefit(json!({"kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": id}))
            }
            CouncilVoteAction::DiscardVoteSource(_) => {
                if self.council_source_live(effect)? {
                    let source = std::slice::from_ref(&effect.source_id);
                    self.council_op(actor, effect, json!({"op": "discardEnhancementReversibly"}), source)?;
                }
                Ok(())
            }
            CouncilVoteAction::ActivateHostPenalty(_) => self.activate_host_penalty(effect),
            CouncilVoteAction::AbstainNoAmbassadors(_) => self.abstain_no_ambassadors(),
            CouncilVoteAction::ForceInfluence(force) => {
                let factor = if force.per_yes == Some(true) { outcome.yes } else { 1 };
                let amount = force.amount.checked_mul(factor).ok_or(OVERFLOW)?;
                let change = if amount < 0 { "lose" } else { "gain" };
                let ops: Vec<_> = literal(json!([
                    {"op": format!("{change}ShadowInfluence"), "amount": amount.abs()},
                    {"op": format!("{change}VorlonInfluence"), "amount": amount.abs()},
                ]))?;
                self.council_ops(actor, effect, &ops, &[])
            }
            CouncilVoteAction::ReadyPayment(payment) => {
                let seat = match payment.who {
                    ActorOrTarget::Actor => actor,
                    ActorOrTarget::Target => effect.target_seat.as_str(),
                };
                let op = json!({"op": "scheduleReadyPayment", "amount": payment.amount, "timing": payment.timing});
                self.council_op(actor, effect, op, &[format!("seat:{seat}")])
            }
            CouncilVoteAction::Babylon(change) => {
                let factor = match change.per_vote {
                    Some(CouncilVoteActionBabylonPerVote::Yes) => outcome.yes,
                    Some(CouncilVoteActionBabylonPerVote::No) => outcome.no,
                    None => 1,
                };
                let amount = change.amount.checked_mul(factor).ok_or(OVERFLOW)?;
                let op = if amount >= 0 { "gainBabylonInfluence" } else { "loseBabylonInfluence" };
                self.council_op(actor, effect, json!({"op": op, "amount": amount.abs()}), &[])
            }
            CouncilVoteAction::ConflictStrength(strength) => {
                let Some(conflict) = self.state.conflicts.iter().find(|conflict| {
                    Some(conflict.id.as_str()) == effect.target_id.as_deref()
                        && conflict.status == ConflictStateStatus::Initiated && !conflict.multi_side
                }) else { return Ok(()) };
                let amount = match strength.amount {
                    CouncilVoteActionConflictStrengthAmount::Babylon => self.state.babylon5_influence,
                    CouncilVoteActionConflictStrengthAmount::No => outcome.no,
                };
                let mut op = json!({"op": "conflictStrength", "role": strength.role, "amount": amount});
                if strength.role == SupportOrOppose::Support && let Some(fields) = op.as_object_mut() {
                    fields.insert("sideSeat".to_owned(), json!(conflict.initiator_seat));
                }
                let target = [conflict.id.clone()];
                self.council_op(actor, effect, op, &target)
            }
            CouncilVoteAction::Tensions(change) => self.council_tensions(effect, change.amount, change.minimum),
            CouncilVoteAction::AmbassadorMark(mark) => {
                if let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) {
                    let target = [ambassador.id.clone()];
                    let op = json!({"op": "addMark", "mark": mark.mark, "amount": mark.amount});
                    self.council_op(actor, effect, op, &target)?;
                }
                Ok(())
            }
            CouncilVoteAction::ActorInfluence(change) => self.council_influence(actor, effect, change.amount),
            CouncilVoteAction::TargetInfluence(change) => self.council_influence(&effect.target_seat, effect, change.amount),
            CouncilVoteAction::DrawYesVoters(_) | CouncilVoteAction::DiscardActor(_) => {
                Err(EngineError::Invariant("a Council action its caller settles"))
            }
        }
    }

    fn council_influence(&mut self, seat: &str, effect: &CouncilVoteEffect, amount: i64) -> EngineResult<()> {
        let op = if amount >= 0 { "gainInfluence" } else { "loseInfluence" };
        self.council_op(seat, effect, json!({"op": op, "amount": amount.abs()}), &[])
    }

    fn council_rule_id(&mut self, name: &str) -> String {
        let id = format!("{name}-{}", self.state.next_serial);
        self.state.next_serial += 1;
        id
    }

    fn council_opposition(&mut self, effect: &CouncilVoteEffect, amount: i64, station_loss: bool) -> EngineResult<()> {
        let conflicts: Vec<_> = self.opposable_military_conflicts().map(|conflict| conflict.id.clone()).collect();
        for conflict in conflicts {
            let op = json!({"op": "conflictStrength", "role": "oppose", "amount": amount});
            self.council_op(&effect.actor_seat, effect, op, std::slice::from_ref(&conflict))?;
            if station_loss {
                let id = self.council_rule_id("council-success");
                self.record_benefit(json!({
                    "kind": "councilSuccessPenalty", "seatId": effect.actor_seat, "amount": 1, "ruleEffectId": id,
                }))?;
                let operation_id = self.state.operations.last().map(|op| op.id.clone());
                self.state.council_conflict_penalties.get_or_insert_default().push(CouncilConflictPenalties {
                    id, conflict_id: conflict, turn: self.state.turn, source_id: effect.source_id.clone(),
                    operation_id, settled: None,
                });
            }
        }
        Ok(())
    }

    fn end_war_under_babylon(&mut self, effect: &CouncilVoteEffect) -> EngineResult<()> {
        let pair = self.state.conflicts.iter()
            .find(|conflict| Some(conflict.id.as_str()) == effect.after_conflict_id.as_deref())
            .and_then(|conflict| conflict.pair_targets.clone());
        let Some((first, second)) = pair else { return Ok(()) };
        let babylon = self.effective_babylon_influence()?.0;
        for seat in [&first, &second] {
            if self.reader().effective_influence_rating(faction(&self.state, seat)?)? >= babylon {
                return Ok(());
            }
        }
        if self.war_end_target_allowed(&effect.actor_seat, [&first, &second])? {
            self.end_diplomatic_war(&effect.actor_seat, [&first, &second])?;
        }
        Ok(())
    }

    fn recognize_council_location(&mut self, effect: &CouncilVoteEffect) -> EngineResult<()> {
        let Some(location) = effect.target_id.as_deref().and_then(|id| self.state.instances.get(id)) else { return Ok(()) };
        if !self.in_play(location) || Some(location.entry_generation) != effect.target_generation
            || self.def(location)?.primary_type != CardType::Location
        {
            return Ok(());
        }
        let race = faction(&self.state, &location.controller_seat)?.race.clone();
        let id = location.id.clone();
        let location = self.instance_mut(&id)?;
        location.loyalty_race = Some(race);
        if location.captured_from_seat.is_some() && location.suppressed_until_turn.is_none() {
            location.suppressed = false;
        }
        self.council_op(&effect.actor_seat, effect, json!({"op": "gainBabylonInfluence", "amount": 1}), &[])
    }

    fn activate_host_penalty(&mut self, effect: &CouncilVoteEffect) -> EngineResult<()> {
        if !self.council_source_live(effect)? {
            return Ok(());
        }
        let source = self.instance(&effect.source_id)?;
        let mut hosts = Vec::new();
        if source.valarius_faction.as_ref().is_some_and(|grant| grant.generation == source.entry_generation) {
            for host in self.state.instances.values() {
                if self.shared_enhancement_host_listed(source, host)? {
                    hosts.push(host.id.clone());
                }
            }
        } else {
            let host = effect.target_id.as_deref().and_then(|id| self.state.instances.get(id)).filter(|host| {
                source.attached_to.as_deref() == Some(host.id.as_str())
                    && Some(host.entry_generation) == effect.target_generation && self.in_play(host)
            });
            let Some(host) = host else { return Ok(()) };
            hosts.push(host.id.clone());
        }
        self.instance_mut(&effect.source_id)?.council_penalty_active = Some(true);
        for host in hosts {
            self.check_neutralization(&host)?;
        }
        Ok(())
    }

    fn abstain_no_ambassadors(&mut self) -> EngineResult<()> {
        let Some(round) = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council) else {
            return Ok(());
        };
        let round_id = round.id.clone();
        for ambassador in round.no_ambassadors.clone().unwrap_or_default() {
            let id = self.council_rule_id("council-abstention");
            self.state.council_abstentions.get_or_insert_default().push(CouncilAbstentions {
                id: id.clone(), ambassador_id: ambassador.id.clone(), generation: ambassador.generation,
                seat_id: ambassador.seat_id.clone(), source_vote_id: round_id.clone(),
            });
            self.record_benefit(json!({
                "kind": "councilAbstention", "seatId": ambassador.seat_id, "amount": 1, "ruleEffectId": id,
                "targetInstanceId": ambassador.id, "targetEntryGeneration": ambassador.generation,
            }))?;
        }
        Ok(())
    }

    fn council_tensions(&mut self, effect: &CouncilVoteEffect, amount: i64, minimum: i64) -> EngineResult<()> {
        let controller = council_source(&self.state, effect)
            .ok_or_else(|| EngineError::Rejected("The accepted vote source is missing.".to_owned()))?
            .controller_seat.clone();
        let start = self.state.change_log.len();
        let tensions: Vec<_> = self.state.tensions.iter().map(|(key, before)| (key.clone(), *before)).collect();
        for (key, before) in tensions {
            if amount < 0 && before <= minimum {
                continue;
            }
            let next = if amount < 0 { before.min(minimum.max(before + amount)) } else { before + amount };
            let after = self.set_tension(&key, next as f64, Some(&controller))?;
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        self.record_directed_changes(&effect.actor_seat, start)
    }

    pub(super) fn record_directed_changes(&mut self, seat: &str, start: usize) -> EngineResult<()> {
        let changes: Vec<_> = self.state.change_log.iter().skip(start).map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({"kind": "directedChange", "seatId": seat, "amount": amount, "ruleEffectId": id}))?;
        }
        Ok(())
    }

    // ts: Engine.linkCouncilVoteOperations
    fn link_council_vote_operations(&mut self, effect: &CouncilVoteEffect, start: usize) {
        if let Some(play) = effect.aftermath_play_id.as_ref() {
            for operation in self.state.operations.iter_mut().skip(start) {
                operation.aftermath_play_id.get_or_insert_with(|| play.clone());
            }
        }
        let ids = match effect.aftermath_play_id.as_deref() {
            Some(id) => self.state.aftermath_plays.iter_mut().find(|play| play.id == id).map(|play| &mut play.operation_ids),
            None => self.state.event_plays.iter_mut().find(|play| Some(play.id.as_str()) == effect.event_play_id.as_deref())
                .map(|play| &mut play.operation_ids),
        };
        if let Some(ids) = ids {
            for operation in self.state.operations.iter().skip(start) {
                if !ids.contains(&operation.id) {
                    ids.push(operation.id.clone());
                }
            }
        }
    }

    /// True when the actor has cards to discard.
    fn prompt_council_discard(&mut self, effect: &CouncilVoteEffect, discard: i64) -> EngineResult<bool> {
        let mut rows = Vec::new();
        let mut entries = Map::new();
        for card in self.hand(&effect.actor_seat)? {
            if card.id != effect.source_id {
                rows.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        let count = rows.len().min(usize::try_from(discard).map_err(|_| OVERFLOW)?);
        if count == 0 {
            return Ok(false);
        }
        let choice = self.choice(json!({
            "questionSourceId": effect.source_id, "chooserSeat": effect.actor_seat,
            "kind": "hand-discard", "optional": false, "visibility": "chooser",
            "prompt": format!("Choose {count} cards to discard."),
            "publicPrompt": format!("{} is choosing cards to discard.", self.name(&effect.actor_seat)),
            "options": rows, "min": count, "max": count,
        }), literal(json!({"flow": "council-discard", "entries": entries}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: the council-discard answer of Engine.resolveOption
    pub(super) fn answer_council_discard(
        &mut self, actor: &str, pending: &PendingChoice, options: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("Those hand entries changed.".to_owned());
        let effect = self.state.council_vote_effect.clone().filter(|effect| effect.actor_seat == actor).ok_or_else(changed)?;
        if options.iter().any(|id| {
            self.state.instances.get(id).is_none_or(|card| {
                card.zone != ZoneName::Hand || card.owner_seat != actor
                    || pending.resume.get("entries").and_then(|entries| entries.get(id))
                        .and_then(Value::as_i64) != Some(card.entry_generation)
            })
        }) {
            return Err(changed());
        }
        let start = self.state.operations.len();
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let discarded = self.with_discard_batch(|engine| {
            for id in options {
                engine.move_zone(id, ZoneName::Discard)?;
                let card = engine.instance_mut(id)?;
                card.face_down = false;
                let generation = card.entry_generation;
                engine.record_benefit(json!({
                    "kind": "handDiscard", "seatId": actor, "amount": 1,
                    "targetInstanceId": id, "targetEntryGeneration": generation,
                }))?;
            }
            Ok(())
        });
        self.context.recording_event_effects = recording;
        discarded?;
        self.link_council_vote_operations(&effect, start);
        self.state.council_vote_effect = None;
        self.complete_vote_round(after(&effect))
    }

    // ts: Engine.completeVoteRound
    pub(super) fn complete_vote_round(&mut self, after: VoteRoundAfter) -> EngineResult<()> {
        let passed = self.state.vote_round.as_ref()
            .is_some_and(|round| round.kind == VoteRoundKind::Council && round.passed == Some(true));
        if passed && self.has_hidden_council_contingencies()? {
            let round = self.state.vote_round.as_mut().ok_or(EngineError::Invariant("Council pass: missing vote round"))?;
            round.phase = VoteRoundPhase::Passed;
            round.ballot = None;
            round.after = Some(after);
            return self.open_council_responses(ContingencyTrigger::CouncilVotePassed);
        }
        self.finish_native_vote(&after)
    }

    // ts: Engine.agendaVictoryWarCrimesNo
    /// Voting against a War Crimes Trial costs the voter all spendable influence.
    pub(super) fn war_crimes_no_vote(&mut self, ballot_seat: &str) -> EngineResult<()> {
        let Some(effect) = self.state.council_vote_effect.as_ref() else { return Ok(()) };
        let Some(source) = self.state.instances.get(&effect.source_id).or(effect.source_snapshot.as_ref()) else {
            return Ok(());
        };
        if self.continuity_kind(source)? != Some(ContinuityCardPolicy::WarCrimes) {
            return Ok(());
        }
        let source_id = effect.source_id.clone();
        let amount = self.payment_spendable(faction(&self.state, ballot_seat)?)?;
        if let Some(error) = self.pay_influence(ballot_seat, amount)? {
            return Err(EngineError::Rejected(error));
        }
        let id = self.council_rule_id("op");
        self.state.operations.push(literal(json!({
            "id": id, "kind": "effectTextApplication", "seatId": ballot_seat,
            "amount": safe_integer(amount, "War Crimes Trial")?,
            "sourceInstanceId": source_id, "reversible": false, "reversed": false,
        }))?);
        Ok(())
    }

    // ts: Engine.agendaVictoryWarCrimesAction
    pub(super) fn call_war_crimes_vote(&mut self, actor: &str, conflict_id: &str) -> EngineResult<()> {
        let due = self.war_crimes_due(actor).filter(|conflict| conflict.id == conflict_id)
            .ok_or_else(|| EngineError::Rejected("That next-action vote is no longer due.".to_owned()))?;
        let source = due.card_instance_id.clone().filter(|id| self.state.instances.get(id).is_some())
            .ok_or_else(|| EngineError::Rejected("The War Crimes Trial source is missing.".to_owned()))?;
        if let Some(vote) = self.conflict_mut(conflict_id)?.agenda_victory_war_vote.as_mut() {
            vote.called = true;
        }
        let spec = json!({"pass": [{"kind": "warCrimes", "conflictId": conflict_id}], "fail": []});
        self.open_named_council_vote(actor, &source, &spec, &[])?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.continuityCompensationVote
    pub(super) fn call_compensation_vote(&mut self, source_id: &str) -> EngineResult<()> {
        let conflict = self.current_resolving()?
            .ok_or_else(|| EngineError::Rejected("Compensation needs resolution.".to_owned()))?;
        let (actor, id) = (conflict.initiator_seat.clone(), conflict.id.clone());
        let spec = json!({"pass": [{"kind": "continuityCompensation", "conflictId": id}], "fail": []});
        self.open_named_council_vote(&actor, source_id, &spec, &[])
    }

    // ts: Engine.continuityCompensationPassed
    fn compensation_passed(&mut self, conflict_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else {
            return Ok(());
        };
        let saved = conflict.continuity_compensation_target.clone()
            .ok_or_else(|| EngineError::Rejected("Compensation's original agenda is missing.".to_owned()))?;
        if self.state.instances.get(&saved.id)
            .is_some_and(|target| target.entry_generation == saved.generation && target.zone == ZoneName::Agenda)
        {
            self.remove_instance_forcing(&saved.id, ZoneName::Discard, true)?;
        }
        let conflict = self.conflict(conflict_id)?;
        let banned = conflict.support - conflict.opposition >= 15;
        // Read after the discard, which can remove a participant.
        let mut seats: Vec<String> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role == crate::model::CommitmentRole::Support && !seats.contains(&entry.seat_id) {
                seats.push(entry.seat_id.clone());
            }
        }
        for (seat, total) in conflict.resolved_support_by_seat.iter().flat_map(|totals| totals.iter()) {
            if *total > 0 && !seats.contains(seat) {
                seats.push(seat.clone());
            }
        }
        let source = conflict.card_instance_id.clone().filter(|id| self.state.instances.contains_key(id));
        if banned {
            self.state.continuity_agenda_bans.get_or_insert_default().push(crate::model::ContinuityAgendaBans {
                actor: saved.seat.clone(), identity_key: saved.identity_key,
            });
        }
        if let Some(source) = source && !seats.is_empty() {
            let gain = literal(json!({"op": "gainInfluence", "amount": seats.len()}))?;
            self.with_conflict_benefit(conflict_id, |engine| engine.apply_ops(&saved.seat, &source, &[gain], &[]))?;
        }
        Ok(())
    }

    // ts: Engine.applyResponseCard, hope
    pub(super) fn call_last_hope_vote(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let first = source.effect_counters.as_ref().and_then(|counters| counters.get("hopeOpened")) != Some(&generation);
        if !first {
            let missing = || EngineError::Rejected("A ready ambassador must call the vote.".to_owned());
            let ambassador = self.ambassador_card(faction(&self.state, actor)?).ok_or_else(missing)?;
            if !self.character_service_ready(actor, ambassador, "hope-vote")? {
                return Err(missing());
            }
            let ambassador = ambassador.id.clone();
            self.rotate_for_cost(&ambassador, actor)?;
            self.begin_card_action(&ambassador, "hope-vote")?;
        }
        self.instance_mut(source_id)?.effect_counters.get_or_insert_default().insert("hopeOpened".to_owned(), generation)?;
        let spec = if first {
            json!({
                "pass": [{"kind": "babylon", "amount": 2}, {"kind": "activateLastHope"}],
                "fail": [{"kind": "discardVoteSource"}, {"kind": "actorInfluence", "amount": -1}],
            })
        } else {
            json!({
                "pass": [{"kind": "babylon", "amount": -2}, {"kind": "discardVoteSource"}],
                "fail": [{"kind": "actorInfluence", "amount": -1}],
            })
        };
        self.open_named_council_vote(actor, source_id, &spec, &[])
    }

    // ts: Engine.setResolutionTension
    pub(super) fn set_resolution_tension(&mut self, conflict_id: &str, key: &str, value: i64) -> EngineResult<()> {
        let initiator = self.conflict(conflict_id)?.initiator_seat.clone();
        self.with_conflict_benefit(conflict_id, |engine| {
            let start = engine.state.change_log.len();
            let before = engine.state.tensions.get(key).copied().unwrap_or(2);
            let after = engine.set_tension(key, value as f64, Some(&initiator))?;
            engine.record_tension_change(key, (after - before) as f64)?;
            engine.record_directed_changes(&initiator, start)
        })
    }

    // ts: Engine.finishStopHostilities
    pub(super) fn finish_stop_hostilities(&mut self, conflict_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else { return Ok(()) };
        let package = get_behavior(Some(&conflict.behavior_id))?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.resolution_package));
        if conflict.stop_hostilities_tensions_done == Some(true) || conflict.won != Some(true)
            || package != Some(ConflictBehaviorResolutionPackage::StopHostilities)
        {
            return Ok(());
        }
        let pair = conflict.pair_targets.clone().filter(|_| conflict.support - conflict.opposition >= 10);
        self.conflict_mut(conflict_id)?.stop_hostilities_tensions_done = Some(true);
        if let Some((first, second)) = pair {
            for (from, to) in [(&first, &second), (&second, &first)] {
                let from = self.political_race(faction(&self.state, from)?);
                let to = self.political_race(faction(&self.state, to)?);
                let key = tension_key(&from, &to);
                let current = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_resolution_tension(conflict_id, &key, current - 1)?;
            }
        }
        Ok(())
    }

    // ts: Engine.resolutionPackageOptions, make-angry
    fn make_angry_options(&self, conflict_id: &str) -> EngineResult<Vec<Value>> {
        let target = self.conflict(conflict_id)?.target_race.as_deref();
        let mut options = Vec::new();
        let mut races = Vec::new();
        for seat in active_factions(&self.state).filter(|seat| Some(seat.race.as_str()) == target) {
            let label = format!("Increase {}'s unrest by 1", self.name(&seat.seat_id));
            options.push(json!({"id": format!("unrest:{}", seat.seat_id), "label": label}));
            races.push(format!("{}->", self.political_race(seat)));
        }
        for key in self.state.tensions.keys().filter(|key| races.iter().any(|race| key.starts_with(race.as_str()))) {
            options.push(json!({"id": format!("tension:{key}"), "label": format!("Increase {key} by 1")}));
        }
        Ok(options)
    }

    pub(super) fn begin_make_angry_reward(&mut self, conflict_id: &str, source: &str) -> EngineResult<()> {
        let options = self.make_angry_options(conflict_id)?;
        if options.is_empty() {
            return Ok(());
        }
        let actor = &self.conflict(conflict_id)?.initiator_seat;
        let card = self.instance(source)?;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
            "prompt": "Choose any faction unrest and directed tensions to increase, or select none.",
            "publicPrompt": format!("{} is choosing {} rewards.", self.name(actor), self.def(card)?.name),
            "min": 0, "max": options.len(), "options": options,
        }), literal(json!({
            "flow": "resolution-package", "kind": "make-angry", "sourceId": source, "generation": card.entry_generation,
            "conflictId": conflict_id, "count": 0, "entries": {},
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishResolutionPackage, make-angry
    pub(super) fn finish_make_angry_reward(
        &mut self, actor: &str, answers: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That conflict reward entry changed.".to_owned());
        let text = |key| pending.resume.get(key).and_then(Value::as_str).ok_or_else(changed);
        let (id, source) = (text("conflictId")?, text("sourceId")?);
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.initiator_seat != actor
            || !self.state.instances.get(source).is_some_and(|card| {
                self.in_play(card) && Some(card.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
            })
        {
            return Err(changed());
        }
        let options = self.make_angry_options(id)?;
        if answers.iter().collect::<std::collections::BTreeSet<_>>().len() != answers.len()
            || answers.iter().any(|answer| !options.iter().any(|option| option.get("id").and_then(Value::as_str) == Some(answer)))
        {
            return Err(EngineError::Rejected("Choose current conflict reward options.".to_owned()));
        }
        for answer in answers {
            if let Some(seat) = answer.strip_prefix("unrest:") {
                let op = literal(json!({"op": "adjustUnrest", "amount": 1, "who": "target", "record": true}))?;
                self.with_conflict_benefit(id, |engine| engine.apply_ops(actor, source, &[op], &[format!("seat:{seat}")]))?;
            } else if let Some(key) = answer.strip_prefix("tension:") {
                let current = self.state.tensions.get(key).copied().ok_or_else(changed)?;
                self.set_resolution_tension(id, key, current + 1)?;
            }
        }
        self.continue_resolved_conflict(id)
    }
}

/// The card that called the vote, or its saved copy once it left the game.
fn council_source<'s>(state: &'s MatchState, effect: &'s CouncilVoteEffect) -> Option<&'s CardInstance> {
    state.instances.get(&effect.source_id).or(effect.source_snapshot.as_ref())
}

fn after(effect: &CouncilVoteEffect) -> VoteRoundAfter {
    VoteRoundAfter {
        aftermath_play_id: effect.aftermath_play_id.clone(),
        after_conflict_id: effect.after_conflict_id.clone(),
    }
}
