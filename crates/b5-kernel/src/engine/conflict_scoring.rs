//! Plain conflict scoring (gameplay spine, milestone 5): `resolveNextConflict` for the queued
//! conflicts, two-sided conflict scoring and ordinary war outcomes, the checks of
//! `continueResolvedConflict` and the first prompt of the aftermath round. Card mechanisms,
//! special conflicts and playable aftermaths are sound guards.

use super::{
    Engine,
    content::get_behavior,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction, literal, safe_integer},
    sponsor_costs::tension_key,
};
use crate::model::{
    AbilityName, ActorOrTarget, AgendaBehaviorFactionService, BehaviorIsaAftermathPolicy,
    CardInstance, CardType, Commitment,
    CommitmentRole,
    ConflictBehaviorRankedResolution, ConflictBehaviorResolutionPackage, ConflictBehaviorSearchOutcome,
    ConflictModifierKind, ConflictState, ConflictStateSelectedFilter, ConflictStateStatus, ContinuityCardPolicy,
    DiscardOrderBatchOwnersCards,
    DrawRecordKind, EffectOp, EffectOpObject70Kind, JsRecord, MarkName, OngoingCardPolicy, OperationKind,
    PendingChoice, PhaseName,
    ProlongedTalksStage, ResponseCardPolicy, ZoneName,
};
use serde_json::{Value, json};

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

/// Add `amount` to a seat's total, keeping the order in which seats first appear.
fn add_total(totals: &mut Vec<(String, f64)>, seat: &str, amount: f64) {
    match totals.iter_mut().find(|(name, _)| name == seat) {
        Some((_, total)) => *total += amount,
        None => totals.push((seat.to_owned(), amount)),
    }
}

fn seat_record(totals: Vec<(String, f64)>) -> EngineResult<JsRecord<i64>> {
    let mut record = JsRecord::new();
    for (seat, total) in totals {
        record.insert(seat, safe_integer(total, "a seat's contribution")?)?;
    }
    Ok(record)
}

#[expect(clippy::wildcard_enum_match_arm, reason = "only the listed ops among hundreds carry the field")]
fn positive_conflict_influence_amount(op: &EffectOp) -> bool {
    let amount = match op {
        EffectOp::Object129(value) => Some(value.amount.0),
        EffectOp::Object130(value) => Some(value.amount.0),
        EffectOp::Object131(value) => Some(value.amount.0),
        EffectOp::Object139(value) => Some(value.amount.0),
        EffectOp::Object155(value) => Some(value.amount.0),
        EffectOp::Object156(value) => Some(value.amount.0),
        _ => None,
    };
    amount.is_some_and(|amount| amount > 0.0)
}

#[expect(clippy::wildcard_enum_match_arm, reason = "only the listed ops among hundreds carry the field")]
fn conflict_op_influence_subject(op: &EffectOp) -> Option<ActorOrTarget> {
    match op {
        EffectOp::Object47(value) => value.who,
        EffectOp::Object129(value) => value.who,
        EffectOp::Object312(value) => value.who,
        _ => None,
    }
}


/// ts: the value of Engine.borderRaidTarget.
pub(super) struct BorderRaidTarget {
    pub(super) target_seat: String,
    pub(super) defending_seats: Vec<String>,
    pub(super) loss_seats: Vec<String>,
}
impl Engine {
    // ts: Engine.universalPolicemanOpposition
    /// Current Military opposition from active Universal Policeman aftermaths.
    pub(crate) fn universal_policeman_opposition(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<f64> {
        let sources = self
            .reader()
            .active_isa_aftermaths(BehaviorIsaAftermathPolicy::UniversalPoliceman)?;
        let members = self.active_isa_members();
        if sources.is_empty()
            || members.is_empty()
            || conflict.declaration_blanked_at_reveal == Some(true)
            || !self.conflict_permits_military(conflict)?
            || !self.conflict_can_lose_influence(conflict, &members)?
        {
            return Ok(0.0);
        }
        let mut fleets = 0usize;
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.neutralized
                && members.iter().any(|member| member == &card.controller_seat)
                && self.def(card)?.primary_type == CardType::Fleet
            {
                fleets += 1;
            }
        }
        Ok((sources.len() as f64) * (fleets as f64))
    }

    // ts: Engine.conflictCanLoseInfluence (packages/engine-kernel/src/engine.ts)
    /// Whether this conflict can make any member lose influence through its supported outcome
    /// rules. The member list is supplied by the caller so the same predicate serves both the
    /// Universal Policeman rule and its direct fixture probe.
    pub(crate) fn conflict_can_lose_influence(
        &self,
        conflict: &ConflictState,
        members: &[String],
    ) -> EngineResult<bool> {
        let target_card_id = conflict
            .target_card_id
            .as_deref()
            .or(conflict.target_location_id.as_deref());
        let target_card = target_card_id.and_then(|id| self.state.instances.get(id));
        let target = conflict.target_faction_seat.as_deref().or_else(|| {
            target_card
                .filter(|card| card.uncontrolled_global != Some(true))
                .map(|card| card.controller_seat.as_str())
        });
        let actor = conflict.initiator_seat.as_str();
        let behavior = get_behavior(Some(conflict.behavior_id.as_str()))?;
        let rule = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let contains = |seat: &str| members.iter().any(|member| member == seat);

        let mut possible = conflict.war
            && conflict.target_location_id.as_deref().is_none_or(str::is_empty)
            && conflict
                .target_faction_seat
                .as_deref()
                .is_some_and(contains);

        if conflict.declaration_blanked_at_reveal != Some(true)
            && rule.is_some_and(|rule| {
                (rule.verdict == Some(crate::model::ConflictBehaviorVerdict::Blackmail)
                    && target.is_some_and(contains))
                    || (rule.verdict == Some(crate::model::ConflictBehaviorVerdict::Disinformation)
                        && contains(actor))
            })
        {
            possible = true;
        }

        if conflict.declaration_blanked_at_reveal != Some(true)
            && rule.is_some_and(|rule| {
                (truthy(rule.limited_strike)
                    || truthy(rule.gunboat_diplomacy)
                    || truthy(rule.knowledge_power_choice))
                    && target.is_some_and(contains)
            })
        {
            possible = true;
        }

        if conflict.declaration_blanked_at_reveal != Some(true)
            && rule.is_some_and(|rule| truthy(rule.racial_fleet_skirmish))
            && let Some(target) = target
            && self.border_raid_target(actor, target)?.loss_seats.iter().any(|seat| contains(seat))
        {
            possible = true;
        }

        if rule.is_some_and(|rule| {
            rule.reward_non_leading_sides_lose_influence
                .is_some_and(|amount| crate::model::js::truthy_number(amount.0))
                || rule.reward_support_extremes.is_some()
        }) {
            possible = true;
        }

        if let Some(rule) = rule.filter(|rule| {
            truthy(rule.gunboat_diplomacy) || truthy(rule.limited_strike)
        }) {
            let actor_is_member = truthy(rule.gunboat_diplomacy) && contains(actor);
            let race_match = if let Some(target) = target.filter(|seat| !seat.is_empty()) {
                let target_race = match conflict.target_race.as_deref() {
                    Some(race) => race.to_owned(),
                    None => faction(&self.state, target)?.race.clone(),
                };
                active_factions(&self.state).any(|seat| {
                    seat.race == target_race
                        && (!self.state.civil_war_races.contains(&seat.race)
                            || seat.seat_id == target)
                        && contains(&seat.seat_id)
                })
            } else {
                false
            };
            possible |= actor_is_member || race_match;
        }

        if rule.is_some_and(|rule| truthy(rule.exchange_outcome_influence))
            && (contains(actor) || target.is_some_and(contains))
        {
            possible = true;
        }

        if let (Some((first, second)), Some(rule)) = (&conflict.pair_targets, rule)
            && rule.on_win.as_ref().is_some_and(|ops| {
                ops.iter().any(|op| {
                    matches!(op, EffectOp::Object79(value)
                        if value.kind == crate::model::EffectOpObject79Kind::PeaceWin)
                })
            })
            && (contains(first) || contains(second))
        {
            possible = true;
        }

        if let Some(rule) = rule {
            let outcome_ops = rule
                .on_win
                .iter()
                .chain(rule.on_lose.iter())
                .flat_map(|ops| ops.iter())
                .chain(
                    rule.win_margin_ops
                        .iter()
                        .flat_map(|margin| margin.ops.iter()),
                );
            for op in outcome_ops {
                let op_name = op.op();
                let loses = match op_name {
                    "loseInfluence" => {
                        positive_conflict_influence_amount(op)
                            && target.or(Some(actor)).is_some_and(contains)
                    }
                    "transferInfluence" => {
                        positive_conflict_influence_amount(op) && contains(actor)
                    }
                    "transferInfluenceFromTarget" => {
                        positive_conflict_influence_amount(op) && target.is_some_and(contains)
                    }
                    "loseInfluenceExceptActor" => {
                        positive_conflict_influence_amount(op)
                            && members.iter().any(|member| member != actor)
                    }
                    "initiatorLoseInfluence" | "initiatorLoseInfluenceIfSupportZero" => {
                        positive_conflict_influence_amount(op) && contains(actor)
                    }
                    "loseInfluencePerFactionMarks" | "loseInfluencePerFactionDoomMarks" => {
                        match conflict_op_influence_subject(op) {
                            Some(ActorOrTarget::Actor) => contains(actor),
                            Some(ActorOrTarget::Target) | None => {
                                let subject = target
                                    .map(str::to_owned)
                                    .or_else(|| {
                                        self.turn_order()
                                            .into_iter()
                                            .find(|seat| seat != actor)
                                    })
                                    .unwrap_or_else(|| actor.to_owned());
                                contains(&subject)
                            }
                        }
                    }
                    _ => false,
                };
                if loses {
                    possible = true;
                    break;
                }
            }
        }

        Ok(possible)
    }

    // ts: Engine.mobilizationStartResolution
    /// Defuse cancels its target conflict, and Maintain cancels both, when its support beats
    /// the target's.
    pub(crate) fn mobilization_start_resolution(&mut self) -> EngineResult<()> {
        let mut canceled: Vec<String> = Vec::new();
        for conflict in &self.state.conflicts {
            let kind = get_behavior(Some(&conflict.behavior_id))?
                .as_ref().and_then(|b| b.conflict.as_ref()).and_then(|c| c.continuity_policy);
            let Some(target) = conflict.target_conflict_id.as_deref()
                .and_then(|id| self.state.conflicts.iter().find(|t| t.id == id)) else { continue };
            if conflict.status != ConflictStateStatus::Initiated || target.status != ConflictStateStatus::Initiated
                || truthy(conflict.declaration_blanked_at_reveal)
            {
                continue;
            }
            let (support, opposition) = self.conflict_strength(conflict)?;
            let other = if target.multi_side {
                self.live_multi_side_totals(target)?.into_iter().fold(0.0, |best, (_, total)| crate::model::js::max(best, total))
            } else {
                self.conflict_strength(target)?.0
            };
            let mut cancel = |id: &str| if !canceled.iter().any(|c| c == id) { canceled.push(id.to_owned()); };
            if kind == Some(ContinuityCardPolicy::Defuse) && support > opposition && support > other {
                cancel(&target.id);
            }
            if kind == Some(ContinuityCardPolicy::Maintain) && support > other {
                cancel(&conflict.id);
                cancel(&target.id);
            }
        }
        for id in canceled {
            self.cancel_chosen_conflict(&id)?;
        }
        Ok(())
    }

    // ts: Engine.beginResolution, from the resolution order on
    /// Queue the initiated conflicts in resolution order and resolve the first.
    pub(crate) fn queue_conflicts(&mut self) -> EngineResult<()> {
        let canceled: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Canceled)
            .map(|conflict| conflict.id.clone())
            .collect();
        let queue = self.resolution_order()?;
        for id in canceled {
            self.cleanup_conflict(&id)?;
        }
        self.state.resolution_queue = queue;
        self.state.cursor = 0;
        self.resolve_next_conflict()
    }

    pub(super) fn resolution_order(&self) -> EngineResult<Vec<String>> {
        self.resolution_order_for(&self.turn_order())
    }

    // ts: conflictResolutionOrder (conflict-order.ts)
    pub(super) fn resolution_order_for(&self, initiative: &[String]) -> EngineResult<Vec<String>> {
        let mut ordinary: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated)
            .collect();
        ordinary.sort_by_key(|conflict| {
            let rank = initiative
                .iter()
                .position(|seat| *seat == conflict.initiator_seat)
                .unwrap_or(initiative.len());
            (rank, conflict.declaration_order)
        });
        let group = |conflict: &ConflictState| {
            if conflict.resolve_first {
                0
            } else if truthy(conflict.resolve_last) {
                2
            } else {
                1
            }
        };
        ordinary.sort_by_key(|conflict| group(conflict));
        // The latest ordering effect of this turn places its movable conflicts first, in its
        // sequence; R2 Secret Strike: later declarations follow the whole designated sequence.
        let turn = self.state.turn;
        let effect = self
            .state
            .conflict_order_effects
            .iter()
            .flatten()
            .rev()
            .find(|effect| effect.turn == turn);
        let mut ids: Vec<String> = ordinary.iter().map(|conflict| conflict.id.clone()).collect();
        if let Some(effect) = effect {
            let movable: Vec<String> =
                ordinary.iter().filter(|c| group(c) == 1).map(|c| c.id.clone()).collect();
            let mut selected: Vec<String> = Vec::new();
            for id in &effect.conflict_ids {
                if movable.contains(id) && !selected.contains(id) {
                    selected.push(id.clone());
                }
            }
            let first = ordinary.iter().filter(|c| group(c) == 0).map(|c| c.id.clone());
            let rest = movable.iter().filter(|id| !selected.contains(id)).cloned();
            let last = ordinary.iter().filter(|c| group(c) == 2).map(|c| c.id.clone());
            ids = first.chain(selected.clone()).chain(rest).chain(last).collect();
        }
        Ok(ids)
    }

    // ts: Engine.resolveNextConflict
    pub(crate) fn resolve_next_conflict(&mut self) -> EngineResult<()> {
        if self.context.outcome_boundary {
            return Ok(());
        }
        if self.prompt_queued_holo(&json!({"kind": "resolution"}))? {
            return Ok(());
        }
        if self.prompt_retained_valens_war()? {
            return Ok(());
        }
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let Some(id) = self.state.resolution_queue.get(cursor).cloned() else {
            return self.finish_resolution_round();
        };
        let live =
            self.state.conflicts.iter().any(|conflict| {
                conflict.id == id && conflict.status != ConflictStateStatus::Canceled
            });
        if !live {
            self.state.cursor += 1;
            return self.resolve_next_conflict();
        }
        self.set_resolution_context(Some(&id))?;
        if self.pre_score_checks(&id)? {
            return Ok(());
        }
        self.score_conflict(&id)?;
        let conflict = self.conflict(&id)?;
        let untyped = conflict.r#type == "untyped";
        let physical = conflict
            .card_instance_id
            .as_deref()
            .and_then(|card| self.state.instances.get(card));
        // Only an untyped conflict's subject names its card.
        let name = match physical {
            Some(card) if !card.face_down => self.def(card)?.name.clone(),
            _ if untyped => self.generated_conflict_card(self.conflict(&id)?, None, false)?
                .and_then(|card| card.get("name").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_default(),
            _ => String::new(),
        };
        let turn = self.state.turn;
        let conflict = self.conflict_mut(&id)?;
        conflict.status = ConflictStateStatus::Resolved;
        conflict.resolved_turn = Some(turn);
        let subject = if untyped {
            if name.is_empty() {
                "Conflict".to_owned()
            } else {
                format!("Conflict {name}")
            }
        } else {
            format!("{} conflict", conflict.r#type)
        };
        let verdict = if truthy(conflict.won) {
            "succeeds"
        } else {
            "fails"
        };
        self.log("public", &format!("{subject} {verdict}."), None)?;
        if self.state.pending.is_some()
            || self
                .state
                .free_character_entries
                .iter()
                .flatten()
                .any(|entry| entry.after_conflict_id.as_deref() == Some(id.as_str()))
        {
            return Ok(());
        }
        self.continue_resolved_conflict(&id)
    }

    // ts: Engine.setResolutionContext
    fn set_resolution_context(&mut self, id: Option<&str>) -> EngineResult<()> {
        let mut check_all = false;
        for reference in [self.state.resolving_conflict_id.as_deref(), id].into_iter().flatten() {
            if self.state.conflicts.iter().any(|conflict| conflict.id == reference)
                && self.printed_conflict_is(reference, |rule| {
                    rule.resolution_package == Some(ConflictBehaviorResolutionPackage::CompleteSupport)
                })?
            {
                check_all = true;
            }
        }
        self.state.resolving_conflict_id = id.map(str::to_owned);
        if check_all {
            self.with_discard_batch(|engine| {
                for id in engine.instance_ids() {
                    if engine.in_play(engine.instance(&id)?) {
                        engine.check_neutralization(&id)?;
                    }
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    // ts: Engine.promptIncomeVeto
    pub(super) fn prompt_income_veto(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let Some(source) = self.income_veto_sources(conflict)?.first().map(|card| (card.id.clone(), card.entry_generation, card.controller_seat.clone())) else {
            return Ok(false);
        };
        if !self.conflict_may_pay_winner(id)? {
            return Ok(false);
        }
        let (source_id, generation, chooser) = source;
        let conflict = self.conflict(id)?;
        let name = match self.generated_conflict_card(conflict, None, false)?
            .and_then(|card| card.get("name").and_then(Value::as_str).map(str::to_owned))
        {
            Some(name) => name,
            // ts: conflictShortName(conflict, null): no seat is the initiator.
            None => self.conflict_short_name(conflict, "")?,
        };
        let target = self.public_conflict_target_label_for_viewer(conflict, None)?;
        let title = format!(
            "{name} started by {}{}",
            self.name(&conflict.initiator_seat),
            target.filter(|label| !label.is_empty()).map(|label| format!(" against {label}")).unwrap_or_default(),
        );
        let card_name = self.def(self.instance(&source_id)?)?.name.clone();
        let choice = self.choice(
            json!({
                "questionSourceId":source_id,"chooserSeat":chooser,"kind":"list","optional":true,"visibility":"public",
                "prompt":format!("Discard {card_name} to prevent the winner's influence from {title}?"),
                "publicPrompt":format!("{} may prevent the winner's influence from {title}.", self.name(&chooser)),
                "options":[{"id":"use","label":"Discard and prevent influence"},{"id":"decline","label":"Allow influence"}],
                "min":1,"max":1
            }),
            literal(json!({"flow":"income-veto","conflictId":id,"sourceId":source_id,"generation":generation}))?,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.conflictMayPayWinner
    fn conflict_may_pay_winner(&self, id: &str) -> EngineResult<bool> {
        match self.scored_conflict_pays_winner(id) {
            // The scratch copy stopped at a question about the reward, which only it holds.
            Err(EngineError::Paused) => Ok(true),
            result => result,
        }
    }

    fn scored_conflict_pays_winner(&self, id: &str) -> EngineResult<bool> {
        let mut preview = self.clone();
        // Answers replayed by the running command would give the same question another verdict.
        preview.context.replaying_command = None;
        let first = preview.state.operations.len();
        preview.state.pending = None;
        preview.score_conflict(id)?;
        let scored = preview.conflict(id)?;
        if !truthy(scored.won) {
            return Ok(false);
        }
        // The deck inspection only changes deck order; its private choice cannot change the winner's influence.
        let after = preview.state.pending.as_ref()
            .and_then(|pending| pending.resume.get("inspectionNext"))
            .and_then(|next| next.get("afterConflictId"))
            .and_then(Value::as_str) == Some(id);
        if scored.deck_inspection_reward.is_some() && after {
            preview.state.pending = None;
        }
        if preview.state.pending.is_none() && preview.state.status != crate::model::Status::Finished {
            let turn = preview.state.turn;
            let scored = preview.conflict_mut(id)?;
            scored.status = ConflictStateStatus::Resolved;
            scored.resolved_turn = Some(turn);
            preview.continue_resolved_conflict_rewards(id)?;
        }
        let initiator = preview.conflict(id)?.initiator_seat.clone();
        // Leave the response available when a reward decision is still unresolved.
        Ok(preview.state.pending.is_some() || preview.state.operations.iter().skip(first).any(|operation| {
            operation.kind == OperationKind::GainInfluence
                && operation.conflict_id.as_deref() == Some(id)
                && operation.seat_id == initiator && operation.amount > 0 && !operation.reversed
        }))
    }

    // ts: Engine.resolveOptionNative, flow "income-veto"
    pub(super) fn answer_income_veto(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let changed = || EngineError::Rejected("That conflict-income response changed.".to_owned());
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(changed)?;
        let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
        if Some(source.entry_generation) != generation || source.controller_seat != actor
            || !self.income_veto_sources(conflict)?.iter().any(|card| card.id == source_id)
        {
            return Err(changed());
        }
        if option == "use" {
            if !self.conflict_may_pay_winner(&id)? {
                return Err(EngineError::Rejected("The winner has no conflict influence to prevent.".to_owned()));
            }
            self.remove_instance(&source_id, ZoneName::Discard)?;
            self.conflict_mut(&id)?.income_veto = Some(true);
        }
        self.conflict_mut(&id)?.income_veto_declined.get_or_insert_with(Vec::new)
            .push(format!("{source_id}:{}", generation.unwrap_or_default()));
        self.resolve_next_conflict()
    }

    // ts: Engine.offerFleetResolutionSupport
    pub(crate) fn offer_fleet_resolution_support(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        for entry in &conflict.commitments {
            let Some(fleet) = self.state.instances.get(&entry.instance_id) else { continue };
            let Some(spec) = self.fleet_resolution_support_spec(fleet)? else { continue };
            let key = format!("fleet-support:{}:{}", fleet.id, fleet.entry_generation);
            if spec.optional != Some(true)
                || entry.role != CommitmentRole::Support
                || entry.entry_generation.is_some_and(|generation| generation != fleet.entry_generation)
                || !action_active(&self.state, entry.card_action_id.as_deref())
                || conflict.resolution_opposition_offers.iter().flatten().any(|offer| offer == &key)
            {
                continue;
            }
            let matches = |name: &String| spec.traits.iter().any(|trait_name| {
                name.to_lowercase().contains(&trait_name.to_lowercase())
            });
            let has_trait = if let Some(traits) = &conflict.initiating_card_traits {
                traits.iter().any(matches)
            } else if let Some(source) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                self.def(source)?.bold_traits.iter().any(matches)
            } else {
                false
            };
            if !has_trait {
                continue;
            }
            let amount = crate::model::js::number_to_string(spec.amount.0);
            let choice = self.choice(
                json!({
                    "chooserSeat":fleet.controller_seat,"kind":"list","optional":true,"visibility":"public",
                    "prompt":format!("Apply {amount} additional support; discard this fleet at end of turn and raise other races' tension toward you?"),
                    "publicPrompt":format!("{} may provide additional support.",self.def(fleet)?.name),
                    "options":[{"id":"accept","label":format!("Apply +{amount} support and accept its consequences")},
                        {"id":"decline","label":"Do not use the additional support"}],"min":1,"max":1,
                }),
                literal(json!({
                    "flow":"fleet-resolution-support","conflictId":id,"sourceId":fleet.id,
                    "generation":fleet.entry_generation,"sideSeat":entry.side_seat,"turn":self.state.turn,
                }))?,
            )?;
            self.conflict_mut(id)?.resolution_opposition_offers.get_or_insert_default().push(key);
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    fn fleet_resolution_support_spec(
        &self, fleet: &CardInstance,
    ) -> EngineResult<Option<crate::model::FleetBehaviorResolutionSupport>> {
        if !self.in_play(fleet) || fleet.neutralized || self.host_text_blanked(fleet)? {
            return Ok(None);
        }
        Ok(self.behavior(fleet)?.as_ref().and_then(|b| b.fleet.as_ref())
            .and_then(|rule| rule.resolution_support.clone()))
    }

    pub(super) fn finish_fleet_resolution_support(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That fleet support offer changed.".to_owned());
        let id = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(changed)?;
        let fleet = self.state.instances.get(source).ok_or_else(changed)?;
        let generation = fleet.entry_generation;
        let spec = self.fleet_resolution_support_spec(fleet)?.ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || fleet.controller_seat != actor
            || !conflict.commitments.iter().any(|entry| {
                entry.instance_id == source && entry.role == CommitmentRole::Support
                    && entry.entry_generation.is_none_or(|value| value == generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            })
        {
            return Err(changed());
        }
        if choice == "accept" {
            let checkpoint = self.clone();
            let result: EngineResult<()> = (|| {
                let amount = safe_integer(spec.amount.0, "fleet support amount")?;
                let bonus = literal(json!({"id":source,"generation":generation,"amount":amount}))?;
                self.conflict_mut(id)?.fleet_resolution_bonuses.get_or_insert_default().push(bonus);
                if spec.discard_at_end == Some(true) {
                    self.instance_mut(source)?.temporary_until_end_of_turn = true;
                }
                if let Some(delta) = spec.tension_toward_controller.filter(|amount| amount.0 != 0.0) {
                    let race = self.political_race(faction(&self.state, actor)?);
                    let others: Vec<_> = active_factions(&self.state).filter(|seat| seat.seat_id != actor)
                        .map(|seat| (seat.seat_id.clone(), self.political_race(seat))).collect();
                    let mut seen = std::collections::BTreeSet::new();
                    for (seat, other) in others {
                        let key = tension_key(&other, &race);
                        if seen.insert(key.clone()) {
                            let before = self.tension_toward_seat(&seat, actor)?;
                            let after = self.set_tension(&key, before + delta.0, Some(actor))?;
                            self.record_tension_change(&key, after as f64 - before)?;
                        }
                    }
                }
                self.resolve_next_conflict()
            })();
            if result.as_ref().is_err_and(|error| {
                !matches!(error, EngineError::Paused | EngineError::Settled)
            }) {
                *self = checkpoint;
            }
            return result;
        }
        if choice != "decline" {
            return Err(EngineError::Rejected("Choose an offered fleet benefit.".to_owned()));
        }
        self.resolve_next_conflict()
    }

    fn location_opposition_source(&self, source: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        let actor = &source.controller_seat;
        let targeted = conflict.target_faction_seat.as_ref() == Some(actor)
            || self.live_conflict_card_target(conflict)
                .or_else(|| conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id)))
                .is_some_and(|target| self.in_play(target) && target.uncontrolled_global != Some(true)
                    && &target.controller_seat == actor);
        Ok(targeted && self.in_play(source) && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|rule| truthy(rule.resolution_opposition_per_location))
            }))
    }

    fn location_opposition_key(&self, conflict: &ConflictState) -> String {
        let target_generation = conflict.target_card_id.as_deref().or(conflict.target_location_id.as_deref())
            .and_then(|id| self.state.instances.get(id)).map(|target| target.entry_generation);
        json!([
            conflict.target_faction_seat, conflict.target_card_id, conflict.target_card_generation,
            conflict.target_location_id, conflict.target_race, target_generation,
        ]).to_string()
    }

    fn location_opposition_amount(&self, actor: &str, military: bool) -> EngineResult<i64> {
        let mut count = 0;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Location {
                count += 1;
            }
        }
        Ok(count * if military { 2 } else { 1 })
    }

    fn prompt_resolution_location_opposition(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let target_key = self.location_opposition_key(conflict);
        let military = conflict.r#type == "military";
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.location_opposition_source(source, conflict)? {
                let key = format!("locations:{}:{}", source.id, source.entry_generation);
                if !conflict.resolution_opposition_offers.iter().flatten().any(|offer| offer == &key) {
                    sources.push((source.id.clone(), key));
                }
            }
        }
        for (source, key) in sources {
            self.conflict_mut(id)?.resolution_opposition_offers.get_or_insert_default().push(key);
            let card = self.instance(&source)?;
            let actor = &card.controller_seat;
            let amount = self.location_opposition_amount(actor, military)?;
            if amount == 0 {
                continue;
            }
            let choice = self.choice(
                json!({
                    "chooserSeat":actor,"kind":"list","optional":true,"visibility":"public",
                    "prompt":format!("Apply {amount} location opposition?"),
                    "publicPrompt":format!("{} may supply location opposition.",self.def(card)?.name),
                    "options":[{"id":"accept","label":format!("Apply {amount} opposition")},
                        {"id":"decline","label":"Do not apply opposition"}],"min":1,"max":1,
                }),
                literal(json!({
                    "flow":"resolution-location-opposition","conflictId":id,"sourceId":source,
                    "generation":card.entry_generation,"targetKey":target_key,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    pub(super) fn finish_resolution_location_opposition(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That location opposition offer changed.".to_owned());
        let data = &pending.resume;
        let id = data.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = data.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let conflict = self.conflict(id)?;
        let card = self.instance(source)?;
        let target_key = self.location_opposition_key(conflict);
        if conflict.status != ConflictStateStatus::Initiated
            || self.state.phase != PhaseName::Resolution
            || self.state.resolving_conflict_id.as_deref() != Some(id)
            || data.get("targetKey").and_then(Value::as_str) != Some(target_key.as_str())
            || Some(card.entry_generation) != data.get("generation").and_then(Value::as_i64)
            || card.controller_seat != actor || !self.location_opposition_source(card, conflict)?
        {
            return Err(changed());
        }
        if choice == "accept" {
            let amount = self.location_opposition_amount(actor, conflict.r#type == "military")?;
            let op = literal(json!({"op":"conflictStrength","role":"oppose","amount":amount}))?;
            self.apply_ops(actor, source, &[op], &[id.to_owned()])?;
        } else if choice != "decline" {
            return Err(EngineError::Rejected("Choose whether to apply opposition.".to_owned()));
        }
        self.resolve_next_conflict()
    }

    // ts: Engine.promptResolutionCharacterOpposition, character branch
    pub(crate) fn prompt_resolution_character_opposition(&mut self, id: &str) -> EngineResult<bool> {
        if self.prompt_resolution_location_opposition(id)? {
            return Ok(true);
        }
        let conflict = self.conflict(id)?;
        let Some(target) = self.live_conflict_card_target(conflict) else { return Ok(false) };
        if self.def(target)?.primary_type != CardType::Character {
            return Ok(false);
        }
        let mut sources = Vec::new();
        for source in controlled(&self.state.instances, &target.controller_seat) {
            let key = format!("{}:{}", source.id, source.entry_generation);
            if self.resolution_character_opposition_source(source)?
                && !conflict.resolution_opposition_offers.iter().flatten().any(|offer| offer == &key)
            {
                if crate::model::js::locale_compare(&source.id, &source.id).is_none() {
                    // Instance IDs are the engine's own `inst-<serial>`; only a hand-written state has others.
                    return Err(EngineError::Invariant("promptResolutionCharacterOpposition: a non-ASCII instance ID"));
                }
                sources.push((source, key));
            }
        }
        sources.sort_by(|(left, _), (right, _)| {
            crate::model::js::locale_compare(&left.id, &right.id).unwrap_or(std::cmp::Ordering::Equal)
        });
        let Some((source, key)) = sources.into_iter().next() else { return Ok(false) };
        let babylon = self.effective_babylon_influence()?.0;
        let choice = self.choice(
            json!({
                "chooserSeat":source.controller_seat,"kind":"list","optional":true,"visibility":"public",
                "prompt":format!("Apply opposition equal to Babylon 5's current influence ({}) before resolving this conflict?",
                    crate::model::js::number_to_string(babylon)),
                "publicPrompt":format!("{} may supply additional opposition.",self.def(source)?.name),
                "options":[{"id":"accept","label":"Apply Babylon 5 influence as opposition"},
                    {"id":"decline","label":"Do not apply opposition"}],"min":1,"max":1,
            }),
            literal(json!({
                "flow":"resolution-character-opposition","conflictId":id,"sourceId":source.id,
                "generation":source.entry_generation,"targetId":target.id,"targetGeneration":target.entry_generation,
            }))?,
        )?;
        self.conflict_mut(id)?.resolution_opposition_offers.get_or_insert_default().push(key);
        self.prompt(choice);
        Ok(true)
    }

    fn resolution_character_opposition_source(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source) && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|rule| {
                    truthy(rule.resolution_opposition_for_own_character)
                })
            }))
    }

    pub(super) fn finish_resolution_character_opposition(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let expired = || EngineError::Rejected("This conflict is no longer resolving.".to_owned());
        let Some(conflict) = self.current_resolving()?.filter(|entry| {
            entry.id == id && self.state.resolving_conflict_id.as_deref() == Some(id)
                && entry.status == ConflictStateStatus::Initiated
                && self.state.phase == PhaseName::Resolution
        }) else { return Err(expired()) };
        if choice == "accept" {
            let illegal = || EngineError::Rejected("This resolution opposition is no longer legal.".to_owned());
            let source = pending.resume.get("sourceId").and_then(Value::as_str)
                .and_then(|id| self.state.instances.get(id)).ok_or_else(illegal)?;
            let target = self.live_conflict_card_target(conflict).ok_or_else(illegal)?;
            if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
                || source.controller_seat != actor || !self.resolution_character_opposition_source(source)?
                || Some(target.id.as_str()) != pending.resume.get("targetId").and_then(Value::as_str)
                || Some(target.entry_generation) != pending.resume.get("targetGeneration").and_then(Value::as_i64)
                || target.controller_seat != actor || self.def(target)?.primary_type != CardType::Character
            {
                return Err(illegal());
            }
            let source = source.id.clone();
            let amount = self.effective_babylon_influence()?.0;
            let op = literal(json!({"op":"conflictStrength","role":"oppose","amount":amount}))?;
            self.apply_ops(actor, &source, &[op], &[id.to_owned()])?;
        } else if choice != "decline" {
            return Err(EngineError::Rejected("Choose whether to supply opposition.".to_owned()));
        }
        self.resolve_next_conflict()
    }

    /// The prompts and effects `resolveNextConflict` runs before it scores a conflict.
    fn pre_score_checks(&mut self, id: &str) -> EngineResult<bool> {
        self.apply_homunculus_support(id)?;
        if self.offer_fleet_resolution_support(id)? {
            return Ok(true);
        }
        if self.prompt_eye_resolution(id)? {
            return Ok(true);
        }
        if self.prompt_resolution_character_opposition(id)? {
            return Ok(true);
        }
        if !truthy(self.conflict(id)?.pre_score_contingencies_done) {
            let conflict = self.conflict(id)?;
            let mut eligible = false;
            for card in self.state.instances.values() {
                if !card.face_down || !self.in_play(card) {
                    continue;
                }
                let behavior = self.behavior(card)?;
                let reaction = behavior.as_ref().and_then(|behavior| behavior.contingency.as_ref())
                    .filter(|contingency| contingency.trigger == crate::model::ContingencyTrigger::HostConflictResolving)
                    .and_then(|contingency| contingency.resolution_reaction);
                if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::LastDitch) {
                    eligible |= self.last_ditch_eligible(card, conflict)?;
                    continue;
                }
                if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::Treachery) {
                    eligible |= self.treachery_reveal_eligible(card, conflict)?;
                    continue;
                }
                if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::JoinConflict) {
                    eligible |= self.reaction_join_eligible(card, conflict)?;
                    continue;
                }
                // Dire Consequences, the only other reaction, answers a resolved conflict.
                if self.resolution_reveal_eligible(card, conflict, crate::model::ContingencyBehaviorResolutionEffect::UsePsi)? {
                    eligible = true;
                }
            }
            self.conflict_mut(id)?.pre_score_contingencies_done = Some(true);
            if eligible {
                self.open_council_responses(crate::model::ContingencyTrigger::HostConflictResolving)?;
                return Ok(true);
            }
        }
        if self.postpone_prolonged_conflict(id)? {
            return Ok(true);
        }
        if self.prompt_galen_boost(Some(id))? {
            return Ok(true);
        }
        self.politics_subtle_before_score(id)?;
        self.prompt_income_veto(id)
    }

    // ts: Engine.eyeAgenda
    fn eye_agenda(&self, actor: &str) -> EngineResult<Option<&CardInstance>> {
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::Agenda
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.agenda.as_ref().is_some_and(|a| a.faction_service == Some(AgendaBehaviorFactionService::Eye))
                })
            {
                return Ok(Some(card));
            }
        }
        Ok(None)
    }

    // ts: Engine.promptEyeResolution
    fn prompt_eye_resolution(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let key = format!("eye:{id}");
        let mut offer = None;
        for seat in active_factions(&self.state) {
            let Some(source) = self.eye_agenda(&seat.seat_id)? else { continue };
            if seat.unrest != 1
                || !self.conflict_targets_controller(conflict, &seat.seat_id)?
                || source.effect_counters.as_ref().and_then(|c| c.get(&key)).is_some_and(|used| *used != 0)
            {
                continue;
            }
            let mut options = vec![json!({"id": "decline", "label": "Decline"})];
            if conflict.multi_side {
                for (side, _) in self.live_multi_side_totals(conflict)? {
                    options.push(json!({"id": format!("side:{side}"), "label": format!("Support {}", self.name(&side))}));
                }
            } else {
                let rating = crate::model::js::number_to_string(self.reader().effective_influence_rating(seat)?);
                options.push(json!({"id": "oppose", "label": format!("Apply {rating} opposition")}));
            }
            let partial = json!({
                "questionSourceId": source.id, "chooserSeat": seat.seat_id, "kind": "list", "optional": true,
                "visibility": "public", "prompt": "Apply Eye of the Storm's automatic strength?",
                "publicPrompt": format!("{} may use Eye of the Storm.", self.name(&seat.seat_id)),
                "options": options, "min": 1, "max": 1,
            });
            let resume = json!({
                "flow": "eye-resolution", "sourceId": source.id, "generation": source.entry_generation, "conflictId": id,
            });
            offer = Some((partial, resume));
            break;
        }
        let Some((partial, resume)) = offer else { return Ok(false) };
        self.ask(partial, resume)?;
        Ok(true)
    }

    // ts: Engine.finishEyeResolution
    pub(super) fn finish_eye_resolution(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let field = |name: &str| pending.resume.get(name).and_then(Value::as_str).unwrap_or_default();
        let (source_id, id) = (field("sourceId"), field("conflictId"));
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let seat = faction(&self.state, actor)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id)
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated);
        let current = self.eye_agenda(actor)?.is_some_and(|source| {
            source.id == source_id && Some(source.entry_generation) == generation
        });
        let Some(conflict) = conflict.filter(|_| current && seat.unrest == 1) else {
            return Err(EngineError::Rejected("That Eye of the Storm opportunity changed.".to_owned()));
        };
        if !self.conflict_targets_controller(conflict, actor)? {
            return Err(EngineError::Rejected("That Eye of the Storm opportunity changed.".to_owned()));
        }
        let mut adjustment = None;
        if option != "decline" {
            let side = option.strip_prefix("side:").filter(|side| conflict.multi_side && !side.is_empty());
            let legal = if conflict.multi_side {
                match side {
                    Some(side) => self.live_multi_side_totals(conflict)?.iter().any(|(seat, _)| seat == side),
                    None => false,
                }
            } else {
                option == "oppose"
            };
            if !legal {
                return Err(EngineError::Rejected("Choose the offered opposition or side.".to_owned()));
            }
            let amount = safe_integer(self.reader().effective_influence_rating(seat)?, "Eye of the Storm")?;
            let mut entry = json!({
                "id": format!("eye-{}", self.state.next_serial), "role": if conflict.multi_side { "support" } else { "oppose" },
                "amount": amount, "sourceInstanceId": source_id,
            });
            if let (Some(side), Some(fields)) = (side, entry.as_object_mut()) {
                fields.insert("sideSeat".to_owned(), json!(side));
            }
            adjustment = Some(literal(entry)?);
        }
        self.instance_mut(source_id)?.effect_counters.get_or_insert_default().insert(format!("eye:{id}"), 1)?;
        if let Some(adjustment) = adjustment {
            self.state.next_serial += 1;
            self.conflict_mut(id)?.strength_adjustments.get_or_insert_default().push(adjustment);
        }
        self.resolve_next_conflict()
    }

    // ts: Engine.postponeProlongedConflict
    fn postpone_prolonged_conflict(&mut self, id: &str) -> EngineResult<bool> {
        let waiting = |record: &crate::model::ProlongedTalks| {
            record.conflict_id == id && !truthy(record.revoked) && record.stage == ProlongedTalksStage::Waiting
        };
        if !self.state.prolonged_talks.iter().flatten().any(waiting) {
            return Ok(false);
        }
        self.reconcile_eyes_opposition(id)?;
        let conflict = self.conflict(id)?;
        let (support, opposition) = self.conflict_strength(conflict)?;
        let sides = if conflict.multi_side { self.live_multi_side_totals(conflict)? } else { Vec::new() };
        let support = safe_integer(support, "a postponed support total")?;
        let opposition = safe_integer(opposition, "a postponed opposition total")?;
        let side_support = sides.iter().find(|(seat, _)| *seat == conflict.initiator_seat).map_or(0.0, |(_, total)| *total);
        let generation = conflict.card_instance_id.as_deref()
            .and_then(|card| self.state.instances.get(card)).map(|card| card.entry_generation);
        let mut retained = JsRecord::new();
        for (seat, total) in &sides {
            retained.insert(seat.clone(), crate::model::JsNumber(*total))?;
        }
        for record in self.state.prolonged_talks.iter_mut().flatten().filter(|record| waiting(record)) {
            record.stage = ProlongedTalksStage::Postponed;
            record.totals = Some(crate::model::ProlongedTalksTotals { support, opposition, sides: retained.clone() });
            record.physical_generation = generation;
        }
        let sides = seat_record(sides)?;
        let conflict = self.conflict_mut(id)?;
        conflict.status = ConflictStateStatus::Postponed;
        conflict.support = if conflict.multi_side { safe_integer(side_support, "a postponed side total")? } else { support };
        conflict.opposition = opposition;
        conflict.sides = sides;
        conflict.won = None;
        conflict.reward_threshold_met = None;
        conflict.contested = None;
        self.log("public", "A Diplomacy conflict is postponed; its resolution totals are retained.", None)?;
        self.state.cursor += 1;
        self.resolve_next_conflict()?;
        Ok(true)
    }

    // ts: Engine.politicsSubtleBeforeScore
    fn politics_subtle_before_score(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.politics_subtle_chosen)
            || truthy(conflict.declaration_blanked_at_reveal)
            || !self.printed_conflict_is(id, |c| c.continuity_policy == Some(ContinuityCardPolicy::Subtle))?
        {
            return Ok(());
        }
        let Some(source) = conflict.card_instance_id.clone().filter(|card| self.state.instances.contains_key(card)) else {
            return Ok(());
        };
        let mut actors = vec![conflict.initiator_seat.clone()];
        if let Some(target) = conflict.target_faction_seat.clone().filter(|seat| !actors.contains(seat)) {
            actors.push(target);
        }
        let mut options = vec![json!({"id": "decline", "label": "Do not double a character"})];
        for card in self.state.instances.values() {
            if self.in_play(card) && !card.face_down && self.def(card)?.primary_type == CardType::Character {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            }
        }
        let mut selected: Vec<crate::model::IdGeneration> = Vec::new();
        for actor in actors.iter().filter(|actor| !actor.is_empty()) {
            let parts = vec![json!(id), json!(actor)];
            let chosen = self.continuity_rule_decision(actor, &source, "subtle-double", parts, options.clone(), false)?;
            if let Some(target) = chosen.and_then(|chosen| self.state.instances.get(&chosen))
                && !selected.iter().any(|entry| entry.id == target.id)
            {
                selected.push(crate::model::IdGeneration { id: target.id.clone(), generation: target.entry_generation });
            }
        }
        let conflict = self.conflict_mut(id)?;
        conflict.politics_double = Some(selected);
        conflict.politics_subtle_chosen = Some(true);
        Ok(())
    }

    // ts: Engine.scoreConflict
    /// A two-sided conflict that is not a war.
    // ts: resolutionPreview. A new engine owns all forecast state and effect receipts.
    pub(super) fn resolution_preview(&self, id: &str) -> EngineResult<Value> {
        let mut preview = Self::new(self.state.clone(), self.content.clone());
        preview.state.pending = None;
        preview.score_conflict(id)?;
        let conflict = preview.conflict(id)?;
        Ok(json!({
            "won":conflict.won, "support":conflict.support,
            "opposition":conflict.opposition, "sides":conflict.sides,
        }))
    }

    pub fn score_conflict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let has_extreme_rewards = conflict.multi_side
            && !truthy(conflict.declaration_blanked_at_reveal)
            && get_behavior(Some(&conflict.behavior_id))?
                .is_some_and(|behavior| behavior.conflict.as_ref()
                    .is_some_and(|rule| rule.reward_support_extremes.is_some()));
        let checkpoint = if has_extreme_rewards || conflict.behavior_id == "conflict.peacekeeping"
            || conflict.war && self.has_war_margin_agenda(&conflict.initiator_seat)?
        {
            Some(self.clone())
        } else {
            None
        };
        let result = self.score_conflict_inner(id);
        if let Some(checkpoint) = checkpoint
            && !matches!(&result, Ok(()) | Err(EngineError::Paused | EngineError::Settled | EngineError::Rejected(_)))
        {
            *self = checkpoint;
        }
        result
    }

    fn has_war_margin_agenda(&self, actor: &str) -> EngineResult<bool> {
        for agenda in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Agenda) {
            if !agenda.face_down && !self.host_text_blanked(agenda)?
                && self.behavior(agenda)?.is_some_and(|behavior| {
                    behavior.agenda.as_ref().is_some_and(|rule| rule.war_win_margin_influence.is_some())
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn score_conflict_inner(&mut self, id: &str) -> EngineResult<()> {
        self.score_entry_guards(id)?;
        self.record_own_psi_use(id)?;
        self.monitored_support_checkpoint(id)?;
        let supporters = self.conflict_supporter_count(self.conflict(id)?)?;
        let support_by_seat = self.support_providers(self.conflict(id)?)?;
        let opposition_by_seat = self.opposition_providers(self.conflict(id)?)?;
        let marked = self.marked_participants(self.conflict(id)?)?;
        {
            let conflict = self.conflict_mut(id)?;
            conflict.supporting_participant_count = Some(supporters);
            conflict.resolved_support_by_seat = Some(support_by_seat);
            conflict.resolved_opposition_by_seat = Some(opposition_by_seat);
            conflict.marked_participants_at_resolution = Some(marked);
        }
        if self.conflict(id)?.multi_side {
            return self.score_multi_side(id);
        }
        let conflict = self.conflict(id)?;
        let (support, opposition) = self.conflict_strength(conflict)?;
        let opposing = self.conflict_opposing_participants(conflict)?;
        let whole_support = safe_integer(support, "conflict support")?;
        let whole_opposition = safe_integer(opposition, "conflict opposition")?;
        {
            let conflict = self.conflict_mut(id)?;
            conflict.support = whole_support;
            conflict.opposition = whole_opposition;
        }
        // TypeScript measures the providers again after storing the totals.
        let opposition_by_seat = self.opposition_providers(self.conflict(id)?)?;
        let support_by_seat = self.support_providers(self.conflict(id)?)?;
        self.conflict_mut(id)?.resolved_opposition_by_seat = Some(opposition_by_seat);
        self.conflict_mut(id)?.resolved_support_by_seat = Some(support_by_seat);
        let contested = self.conflict_is_contested(self.conflict(id)?, opposing)?;
        let conflict = self.conflict_mut(id)?;
        conflict.contested = Some(contested);
        // R1 p. 38 Won: a war conflict also needs more support than opposition (R2:p21:e3).
        let won = support > opposition;
        let threshold_met =
            won && conflict.reward_margin.is_none_or(|needed| support - opposition >= needed as f64);
        conflict.won = Some(won);
        conflict.reward_threshold_met = Some(threshold_met);
        self.score_outcome_rules(id)?;
        self.record_agenda_conflict_outcomes(id)?;
        self.settle_won_war(id)?;
        self.settle_pre_reward_obligations(id)?;
        self.apply_conflict_card_rewards(id)?;
        self.after_reward_guards(id)?;
        let conflict = self.conflict(id)?.clone();
        self.discard_aftermaths_on_host_faction_win(&conflict)?;
        self.discard_enhancements_on_conflict_loss(id)?;
        self.apply_outcome_unrest(id)
    }

    fn score_multi_side(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let printed = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let blanked = truthy(conflict.declaration_blanked_at_reveal);
        let mut sides = self.live_multi_side_totals(conflict)?;
        let extremes = printed
            .and_then(|rule| rule.reward_support_extremes.as_ref())
            .filter(|_| !blanked);
        if extremes.is_some() {
            for seat in active_factions(&self.state) {
                add_total(&mut sides, &seat.seat_id, 0.0);
            }
        }
        let initiator = conflict.initiator_seat.clone();
        let card_behavior = match conflict
            .card_instance_id
            .as_ref()
            .and_then(|id| self.state.instances.get(id))
        {
            Some(card) => self.behavior(card)?,
            None => None,
        };
        let card_rule = card_behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let leading_reward = card_rule
            .or(printed)
            .and_then(|rule| rule.reward_unique_leading_side_influence)
            .filter(|value| value.0 > 0.0 && !blanked);
        let leading_inspection = printed.is_some_and(|rule| truthy(rule.unique_leading_hand_discard));
        let demonstrative = printed.is_some_and(|rule| rule.continuity_policy == Some(ContinuityCardPolicy::Demonstrative));
        let micro_helper = !blanked
            && printed.is_some_and(|rule| rule.resolution_package == Some(ConflictBehaviorResolutionPackage::MicroHelper));
        let non_leader_penalty = card_rule
            .and_then(|rule| rule.reward_non_leading_sides_lose_influence)
            .filter(|value| value.0 > 0.0);

        let support = sides.iter().find(|(seat, _)| seat == &initiator).map_or(0.0, |(_, amount)| *amount);
        let best = sides.iter().fold(0.0_f64, |best, (_, amount)| best.max(*amount));
        let leaders: Vec<String> = sides.iter()
            .filter(|(_, amount)| best > 0.0 && *amount == best)
            .map(|(seat, _)| seat.clone())
            .collect();
        let leader = match leaders.as_slice() {
            [only] => Some(only.clone()),
            _ => None,
        };
        let won = support > 0.0 && support >= best && leader.as_ref() == Some(&initiator);

        let contested = self.multi_side_contested(conflict, &sides)?;
        let extremes = extremes.map(|reward| {
            let high = sides.iter().map(|(_, amount)| *amount).fold(f64::NEG_INFINITY, f64::max);
            let low = sides.iter().map(|(_, amount)| *amount).fold(f64::INFINITY, f64::min);
            let mut winners = Vec::new();
            let mut losers = Vec::new();
            for seat in active_factions(&self.state) {
                if let Some((_, amount)) = sides.iter().find(|(side, _)| side == &seat.seat_id) {
                    if *amount == high {
                        winners.push(seat.seat_id.clone());
                    }
                    if *amount == low {
                        losers.push(seat.seat_id.clone());
                    }
                }
            }
            (reward.gain.0, reward.loss.0, winners, losers)
        });
        let sides = seat_record(sides)?;
        let support = safe_integer(support, "conflict support")?;
        let opposition = self.intrigue_policy_opposition(conflict) + self.unrest_opposition(conflict)?
            + self.universal_policeman_opposition(conflict)?;
        let opposition = safe_integer(opposition, "conflict opposition")?;
        let conflict = self.conflict_mut(id)?;
        conflict.sides = sides;
        conflict.support = support;
        conflict.opposition = opposition;
        conflict.won = Some(won);
        conflict.contested = Some(contested);
        conflict.reward_threshold_met = Some(won);

        if micro_helper && let Some(recipient) = leader.as_ref() {
            let rating = self.reader().effective_influence_rating(faction(&self.state, recipient)?)?;
            let grant_id = format!("micro-helper-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let grant = literal(json!({
                "id": grant_id, "turn": self.state.turn + 1,
                "amount": safe_integer(rating, "a micro-helper grant")?, "ratingAtEndTurn": self.state.turn,
            }))?;
            let index = self.seat_index(recipient)?;
            self.state.factions.get_mut(index)
                .ok_or(EngineError::Invariant("Micro-helper recipient is missing"))?
                .scheduled_influence.get_or_insert_default().push(grant);
            self.record_benefit(json!({
                "kind": "scheduledInfluence", "seatId": recipient, "amount": 0,
                "ruleEffectId": grant_id, "conflictId": id,
            }))?;
        }
        if let Some(leader) = leader.clone()
            && let Some(reward) = leading_reward
        {
            if leading_inspection {
                self.conflict_mut(id)?.leading_inspection_seat = Some(leader.clone());
            }
            self.gain_under_policies(&leader, reward.0, Some(id), None)?;
            let name = self.name(&leader);
            self.log("public", &format!("{name} gains {} influence (leading side).", reward.0), None)?;
            self.conflict_mut(id)?.reward_threshold_met = Some(false);
        }
        // R2:p105:e5: with no single leader, everyone loses the influence.
        if let Some(penalty) = non_leader_penalty {
            let seats: Vec<_> = active_factions(&self.state)
                .filter(|seat| leader.as_deref() != Some(seat.seat_id.as_str()))
                .map(|seat| seat.seat_id.clone())
                .collect();
            for seat in seats {
                self.lose_rating_from(&seat, penalty.0, 3.0, Some(Some(id.to_owned())))?;
                let name = self.name(&seat);
                self.log("public", &format!("{name} loses {} influence (Seeds of Anarchy).", penalty.0), None)?;
            }
            self.conflict_mut(id)?.reward_threshold_met = Some(false);
        }

        if let Some((gain, loss, winners, losers)) = extremes {
            let first_receipt = self.state.operations.len();
            for seat in winners {
                self.gain_under_policies(&seat, gain, Some(id), None)?;
            }
            let mut initiator_lost = false;
            for seat in losers {
                let lost = self.lose_rating_from(&seat, loss, 3.0, Some(Some(id.to_owned())))?;
                initiator_lost |= seat == initiator && lost > 0;
            }
            let gained = self.state.operations.iter().skip(first_receipt).any(|receipt| {
                receipt.kind == OperationKind::GainInfluence
                    && receipt.seat_id == initiator
                    && receipt.amount > 0
            });
            let conflict = self.conflict_mut(id)?;
            conflict.won = Some(gained && !initiator_lost);
            conflict.reward_threshold_met = Some(false);
        }
        self.late_conflict_rewards(id)?;
        self.resolve_multilateral(id)?;
        self.record_agenda_conflict_outcomes(id)?;
        self.apply_outcome_unrest(id)?;
        if leading_inspection || demonstrative {
            self.apply_conflict_card_rewards(id)?;
        }
        self.after_reward_guards(id)
    }

    /// `omenZogResolution` and `reconcileEyesOpposition`.
    fn score_entry_guards(&mut self, id: &str) -> EngineResult<()> {
        self.omen_zog_resolution(id)?;
        self.reconcile_eyes_opposition(id)
    }

    // ts: Engine.reconcileEyesOpposition
    fn reconcile_eyes_opposition(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.declaration_blanked_at_reveal)
            || !self.printed_conflict_is(id, |c| {
                serde_json::to_value(c.condition_conflict).is_ok_and(|v| v == "eyes")
            })?
        {
            return Ok(());
        }
        let mut marked = std::collections::BTreeSet::new();
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role == CommitmentRole::Oppose
                && let Some(card) = self.state.instances.get(&entry.instance_id)
                && !card.neutralized
                && self.mark_total(card, MarkName::Shadow)? > 0.0
            {
                marked.insert(entry.instance_id.as_str());
            }
        }
        let amount = 2 * super::helpers::length_i64(marked.len(), "marked opponents")?;
        let source = conflict.generated_source.as_ref()
            .and_then(|source| source.entry.as_ref()).map(|entry| entry.id.clone())
            .or_else(|| conflict.card_instance_id.clone())
            .unwrap_or_default();
        let key = format!("eyes:{id}");
        let adjustments = self.conflict_mut(id)?.strength_adjustments.get_or_insert_default();
        if let Some(entry) = adjustments.iter_mut().find(|entry| entry.id == key) {
            entry.amount = amount;
        } else {
            adjustments.push(literal(json!({"id": key, "sourceInstanceId": source, "role": "oppose", "amount": amount}))?);
        }
        Ok(())
    }

    /// Record on each commitment whether its participant used its own Psi.
    fn record_own_psi_use(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let mut used = Vec::new();
        for (index, entry) in conflict.commitments.iter().enumerate() {
            if let Some(card) = self.state.instances.get(&entry.instance_id) {
                used.push((index, self.participated_using_psi(card, entry, conflict)?));
            }
        }
        let conflict = self.conflict_mut(id)?;
        for (index, value) in used {
            if let Some(entry) = conflict.commitments.get_mut(index) {
                entry.used_own_psi = Some(value);
            }
        }
        Ok(())
    }

    // ts: conflictSupporterCount (stats.ts)
    pub(super) fn conflict_supporter_count(&self, conflict: &ConflictState) -> EngineResult<i64> {
        let live = |entry: &Commitment| {
            self.state
                .instances
                .get(&entry.instance_id)
                .is_some_and(|card| {
                    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == card.entry_generation)
                })
        };
        let mut supporters: Vec<&str> = Vec::new();
        for entry in &conflict.commitments {
            if !live(entry) || !action_active(&self.state, entry.card_action_id.as_deref()) {
                continue;
            }
            let leads = entry.role == CommitmentRole::Leader
                && conflict.commitments.iter().any(|fleet| {
                    let led = entry.leading_fleet_id.as_deref().or_else(|| {
                        self.state
                            .instances
                            .get(&entry.instance_id)
                            .and_then(|card| card.leader_of.as_deref())
                    });
                    fleet.role == CommitmentRole::Support
                        && live(fleet)
                        && led == Some(fleet.instance_id.as_str())
                });
            if (entry.role == CommitmentRole::Support || leads)
                && !supporters.contains(&entry.instance_id.as_str())
            {
                supporters.push(&entry.instance_id);
            }
        }
        super::helpers::length_i64(supporters.len(), "the supporting participants")
    }

    // ts: Engine.supportProviders, for support
    pub(super) fn support_providers(&self, conflict: &ConflictState) -> EngineResult<JsRecord<i64>> {
        let mut totals = Vec::new();
        for entry in conflict
            .commitments
            .iter()
            .chain(conflict.supplied_strength.iter().flatten())
        {
            if entry.role == CommitmentRole::Support {
                let amount = self.contribution(entry, conflict)?;
                add_total(&mut totals, &entry.seat_id, amount);
            }
        }
        self.add_adjustment_providers(
            conflict,
            crate::model::SupportOrOppose::Support,
            &mut totals,
        )?;
        if let Some(amount) = conflict
            .initiation_automatic_support
            .filter(|amount| *amount != 0)
        {
            add_total(&mut totals, &conflict.initiator_seat, amount as f64);
        }
        seat_record(totals)
    }

    // ts: Engine.oppositionProviders
    pub(crate) fn opposition_providers(&self, conflict: &ConflictState) -> EngineResult<JsRecord<i64>> {
        let mut totals = Vec::new();
        for entry in conflict
            .commitments
            .iter()
            .chain(conflict.supplied_strength.iter().flatten())
        {
            let foreign = matches!(entry.role, CommitmentRole::Support | CommitmentRole::Attack)
                && entry.seat_id != conflict.initiator_seat
                && entry.side_seat != conflict.initiator_seat;
            if entry.role == CommitmentRole::Oppose || foreign {
                let amount = self.contribution(entry, conflict)?;
                add_total(&mut totals, &entry.seat_id, amount);
            }
        }
        self.add_adjustment_providers(
            conflict,
            crate::model::SupportOrOppose::Oppose,
            &mut totals,
        )?;
        seat_record(totals)
    }

    /// The live strength adjustments of one side, credited to the seat that made each.
    fn add_adjustment_providers(
        &self,
        conflict: &ConflictState,
        role: crate::model::SupportOrOppose,
        totals: &mut Vec<(String, f64)>,
    ) -> EngineResult<()> {
        for (effect, amount) in self.active_strength_adjustments(conflict)? {
            if effect.role != role {
                continue;
            }
            let seat = self
                .state
                .operations
                .iter()
                .find(|operation| {
                    operation.rule_effect_id.as_deref() == Some(effect.id.as_str())
                        && !operation.reversed
                })
                .map(|operation| operation.seat_id.as_str())
                .or_else(|| {
                    self.state
                        .instances
                        .get(&effect.source_instance_id)
                        .map(|source| source.controller_seat.as_str())
                });
            if let Some(seat) = seat.filter(|seat| !seat.is_empty()) {
                add_total(totals, seat, amount);
            }
        }
        Ok(())
    }

    // ts: Engine.resolutionParticipantEntries
    pub(super) fn last_ditch_targets(
        &self, actor: &str, conflict: &ConflictState,
    ) -> EngineResult<Vec<&CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let mut ids = std::collections::HashSet::new();
        let mut targets = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            if !ids.insert(entry.instance_id.as_str()) {
                continue;
            }
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
            if card.controller_seat == actor && card.zone == ZoneName::InnerCircle
                && !card.neutralized && seat.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                && self.def(card)?.primary_type == CardType::Character
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    pub(crate) fn resolution_participant_entries<'c>(
        &self,
        conflict: &'c ConflictState,
    ) -> Vec<&'c Commitment> {
        conflict
            .commitments
            .iter()
            .filter(|entry| {
                let Some(card) = self.state.instances.get(&entry.instance_id) else {
                    return false;
                };
                if !self.in_play(card)
                    || entry
                        .entry_generation
                        .is_some_and(|generation| generation != card.entry_generation)
                    || !action_active(&self.state, entry.card_action_id.as_deref())
                {
                    return false;
                }
                if entry.role != CommitmentRole::Leader {
                    return true;
                }
                let led = super::stat_reads::led_fleet_ids(&self.state, card);
                match entry
                    .leading_fleet_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                {
                    Some(fleet) => led.contains(&fleet),
                    None => led.iter().any(|fleet| {
                        conflict.commitments.iter().any(|other| {
                            other.instance_id == *fleet && other.role != CommitmentRole::Leader
                        })
                    }),
                }
            })
            .collect()
    }

    /// The `markedParticipantsAtResolution` record of `scoreConflict`.
    fn marked_participants(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<crate::model::ConflictStateMarkedParticipantsAtResolution>> {
        let mut marked = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let role = match entry.role {
                CommitmentRole::Support => "support",
                CommitmentRole::Oppose => "oppose",
                CommitmentRole::Attack | CommitmentRole::Leader | CommitmentRole::Participant => {
                    continue;
                }
            };
            let card = self
                .state
                .instances
                .get(&entry.instance_id)
                .ok_or(EngineError::Invariant("a participant is missing"))?;
            if self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            let reader = self.reader();
            let destiny = reader.character_mark_count(card, MarkName::Destiny)?;
            let doom = reader.character_mark_count(card, MarkName::Doom)?;
            marked.push(literal(json!({
                "seatId": entry.seat_id,
                "role": role,
                "destiny": safe_integer(destiny, "destiny marks")?,
                "doom": safe_integer(doom, "doom marks")?,
            }))?);
        }
        Ok(marked)
    }

    // ts: Engine.multiSideContested
    /// More than one side of a multi-side conflict has a contesting participant, a strength
    /// adjustment, or (the initiator) automatic support.
    pub(super) fn multi_side_contested(&self, conflict: &ConflictState, sides: &[(String, f64)]) -> EngineResult<bool> {
        let adjustments = self.active_strength_adjustments(conflict)?;
        let automatic = conflict.initiation_automatic_support.unwrap_or(0);
        let mut contested_sides = 0;
        for (seat, _) in sides {
            let mut active = false;
            for entry in conflict.commitments.iter().filter(|entry| &entry.side_seat == seat) {
                if self.commitment_contests(entry)? {
                    active = true;
                    break;
                }
            }
            active = active
                || adjustments.iter().any(|(effect, _)| effect.side_seat.as_ref() == Some(seat))
                || (seat == &conflict.initiator_seat && automatic != 0);
            contested_sides += usize::from(active);
        }
        Ok(contested_sides > 1)
    }

    // ts: Engine.conflictIsContested
    pub(super) fn conflict_is_contested(
        &self,
        conflict: &ConflictState,
        opposing_participants: usize,
    ) -> EngineResult<bool> {
        if self.state.phase == PhaseName::Resolution
            && conflict.support > conflict.opposition && self.has_current_duel(conflict)
        {
            let mut opposed_by_fleet = false;
            for entry in &conflict.commitments {
                if entry.role == CommitmentRole::Oppose
                    && let Some(card) = self.state.instances.get(&entry.instance_id)
                    && self.def(card)?.primary_type == CardType::Fleet
                    && self.contribution(entry, conflict)? + self.participant_fleet_opposition_bonus(entry, conflict)? > 0.0
                {
                    opposed_by_fleet = true;
                    break;
                }
            }
            if !opposed_by_fleet {
                return Ok(false);
            }
        }
        if conflict.strength_adjustments.iter().flatten().any(|entry| {
            truthy(entry.contests) && action_active(&self.state, entry.card_action_id.as_deref())
        }) || opposing_participants > 0
        {
            return Ok(true);
        }
        for commitment in &conflict.commitments {
            // R2:p136:e7: any faction's attack contests a war conflict.
            let attacking = truthy(commitment.attacked_during_conflict)
                || (commitment.role == CommitmentRole::Attack
                    && (conflict.war || commitment.seat_id != conflict.initiator_seat));
            if attacking && self.commitment_contests(commitment)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The council, Psi-support and search rules that can overturn a plain outcome.
    fn score_outcome_rules(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let blanked = truthy(conflict.declaration_blanked_at_reveal);
        if !blanked
            && self.printed_conflict_is(id, |c| c.council_policy == Some(EffectOpObject70Kind::Expelled))?
        {
            let members = self.active_isa_members();
            let has_support = conflict.commitments.iter().any(|entry| {
                entry.role == CommitmentRole::Support
                    && entry.seat_id != conflict.initiator_seat
                    && members.contains(&entry.seat_id)
                    && entry.card_action_id.as_ref().is_some_and(|action| {
                        !action.is_empty()
                            && conflict.action_round_support_actions.iter().flatten().any(|id| id == action)
                            && action_active(&self.state, Some(action.as_str()))
                    })
                    && self.state.instances.get(&entry.instance_id).map(|card| card.entry_generation)
                        == entry.entry_generation
            });
            if !has_support {
                let conflict = self.conflict_mut(id)?;
                conflict.won = Some(false);
                conflict.reward_threshold_met = Some(false);
            }
        }

        if self.forced_commitment_loss(id)? {
            let conflict = self.conflict_mut(id)?;
            conflict.won = Some(false);
            conflict.reward_threshold_met = Some(false);
        }
        self.score_psi_support(id)?;

        if !blanked
            && self.printed_conflict_is(id, |c| c.search_outcome == Some(ConflictBehaviorSearchOutcome::Raid))?
        {
            let conflict = self.conflict(id)?;
            for entry in self.resolution_participant_entries(conflict) {
                if entry.role == CommitmentRole::Support
                    && entry.seat_id == conflict.initiator_seat
                    && entry.source_ability == AbilityName::Military
                    && let Some(card) = self.state.instances.get(&entry.instance_id)
                    && self.def(card)?.primary_type == CardType::Fleet
                {
                    return Ok(());
                }
            }
            let conflict = self.conflict_mut(id)?;
            conflict.won = Some(false);
            conflict.reward_threshold_met = Some(false);
        }
        Ok(())
    }

    fn score_psi_support(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let card = conflict
            .card_instance_id
            .as_deref()
            .and_then(|card| self.state.instances.get(card));
        let needs_psi = match card {
            Some(card) => self.behavior(card)?.is_some_and(|b| {
                b.conflict
                    .as_ref()
                    .is_some_and(|c| truthy(c.fail_unless_initiator_supported_with_psi))
            }),
            None => false,
        };
        let Some(card) = card.filter(|_| needs_psi) else {
            return Ok(());
        };
        let name = self.def(card)?.name.clone();
        for commitment in &conflict.commitments {
            if commitment.role != CommitmentRole::Support
                || (commitment.seat_id != conflict.initiator_seat
                    && commitment.side_seat != conflict.initiator_seat)
            {
                continue;
            }
            let Some(supporter) = self.state.instances.get(&commitment.instance_id) else {
                continue;
            };
            let definition = self.def(supporter)?;
            if definition.primary_type == CardType::Character
                && self
                    .reader()
                    .current_ability(supporter, &definition, AbilityName::Psi)?
                    > 0.0
            {
                return Ok(());
            }
        }
        let conflict = self.conflict_mut(id)?;
        conflict.won = Some(false);
        conflict.reward_threshold_met = Some(false);
        self.log("public", &format!("{name} fails (no Psi support)."), None)
    }

    /// Set a once-per-conflict counter; `false` when it was already set.
    fn count_once(&mut self, source: &str, key: String) -> EngineResult<bool> {
        let counters = self.instance_mut(source)?.effect_counters.get_or_insert_default();
        if counters.get(&key).is_some_and(|used| *used != 0) {
            return Ok(false);
        }
        counters.insert(key, 1)?;
        Ok(true)
    }

    // ts: Engine.responseCharacterRewards
    fn response_character_rewards(&mut self, id: &str) -> EngineResult<()> {
        let sources: Vec<(String, String)> = self.response_sources(ResponseCardPolicy::Ivanova)?
            .into_iter().map(|source| (source.id.clone(), source.controller_seat.clone())).collect();
        for (source, actor) in sources {
            if !self.count_once(&source, format!("ivanova:{id}"))? {
                continue;
            }
            let conflict = self.conflict(id)?;
            let own = conflict.initiator_seat == actor;
            if truthy(conflict.won) && conflict.war && own
                || conflict.won == Some(false) && !own && self.conflict_targets_controller(conflict, &actor)?
            {
                let ops = [
                    literal(json!({"op": "gainInfluence", "amount": 1}))?,
                    literal(json!({"op": "adjustUnrest", "amount": -1, "who": "actor"}))?,
                ];
                self.with_conflict_benefit(id, |engine| engine.apply_ops(&actor, &source, &ops, &[]))?;
            }
        }
        Ok(())
    }

    // ts: Engine.responseAgendaRewards
    fn response_agenda_rewards(&mut self, id: &str) -> EngineResult<()> {
        let initiator = self.conflict(id)?.initiator_seat.clone();
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            if !self.in_play(source)
                || source.face_down
                || source.controller_seat != initiator
                || self.response_kind(Some(source))? != Some(ResponseCardPolicy::PowerSupreme)
                || !self.count_once(&source_id, format!("supreme:{id}"))?
            {
                continue;
            }
            let conflict = self.conflict(id)?;
            if self.host_text_blanked(self.instance(&source_id)?)?
                || !truthy(conflict.won)
                || !self.conflict_participation_unrestricted(conflict)?
            {
                continue;
            }
            let counters = self.instance_mut(&source_id)?.effect_counters.get_or_insert_default();
            let power = counters.get("power").copied().unwrap_or(0) + 1;
            counters.insert("power".to_owned(), power)?;
            let mut ambassadors = Vec::new();
            for card in controlled(&self.state.instances, &initiator) {
                if self.in_play(card)
                    && self.behavior(card)?.is_some_and(|b| b.character.as_ref().is_some_and(|c| truthy(c.drakh_ambassador)))
                {
                    ambassadors.push(card.id.clone());
                }
            }
            for ambassador in ambassadors {
                self.instance_mut(&ambassador)?.chaos += 1;
            }
        }
        Ok(())
    }

    // ts: Engine.applyHyachThreshold
    /// Without their leaders, foreign fleets in the conflict may be neutralized by the damage they have.
    fn apply_hyach_threshold(&mut self, id: &str) -> EngineResult<()> {
        if truthy(self.conflict(id)?.hyach_checked) {
            return Ok(());
        }
        self.conflict_mut(id)?.hyach_checked = Some(true);
        let conflict = self.conflict(id)?;
        let live = |card: &CardInstance| {
            self.in_play(card) && conflict.commitments.iter().any(|entry| {
                entry.instance_id == card.id
                    && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            })
        };
        let mut hyach = false;
        for source in self.state.instances.values() {
            if live(source)
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|b| b.character.as_ref().is_some_and(|c| {
                    serde_json::to_value(c.character_policy).is_ok_and(|v| v == "hyach")
                }))
                && !self.host_text_blanked(source)?
            {
                hyach = true;
                break;
            }
        }
        if !hyach {
            return Ok(());
        }
        let mut fleets = Vec::new();
        for fleet in self.participant_fleet_cards(conflict)? {
            if live(fleet) && !fleet.neutralized && !self.loyal_to(fleet, Some("Non-Aligned"))? {
                fleets.push(fleet.id.clone());
            }
        }
        for fleet in fleets {
            let mut query = Self::new(self.state.clone(), self.content.clone());
            for leader in query.state.instances.values_mut() {
                if leader.leader_of.as_deref() == Some(fleet.as_str()) {
                    leader.leader_of = None;
                }
                if let Some(additional) = leader.additional_leader_of.as_mut() {
                    additional.retain(|led| *led != fleet);
                }
            }
            let target = query.instance(&fleet)?;
            if !truthy(target.ignore_normal_damage_until_eot)
                && query.reader().action_grant_amount(target, crate::model::ActionGrantKind::IgnoreDamage, None)? <= 0
                && target.normal_damage > 0
                && target.normal_damage as f64 >= query.neutralization_threshold(target)?
            {
                self.mark_neutralized(&fleet)?;
                self.neutralize_fleet_leaders(&fleet)?;
            }
        }
        Ok(())
    }

    // ts: Engine.recordAgendaConflictOutcomes
    pub(crate) fn record_agenda_conflict_outcomes(&mut self, id: &str) -> EngineResult<()> {
        self.response_character_rewards(id)?;
        self.response_agenda_rewards(id)?;
        let conflict = self.conflict(id)?.clone();
        let mut buyouts = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source)
                || !self.behavior(source)?.is_some_and(|b| b.aftermath.as_ref().is_some_and(|a| truthy(a.promotion_buyout)))
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = source.attached_to.as_deref().and_then(|host| self.state.instances.get(host)) else {
                continue;
            };
            if conflict.commitments.iter().any(|c| {
                c.instance_id == host.id
                    && c.entry_generation.is_none_or(|generation| generation == host.entry_generation)
                    && action_active(&self.state, c.card_action_id.as_deref())
                    && ((c.role == CommitmentRole::Support && conflict.won == Some(false))
                        || (c.role == CommitmentRole::Oppose && conflict.won == Some(true)))
            }) {
                buyouts.push(source.id.clone());
            }
        }
        for source in buyouts {
            self.remove_instance(&source, ZoneName::Discard)?;
        }
        let key = format!("outcome:{id}");
        let agendas: Vec<String> = self.state.instances.values()
            .filter(|card| card.zone == ZoneName::Agenda && !card.face_down)
            .map(|card| card.id.clone())
            .collect();
        for agenda_id in agendas {
            let agenda = self.instance(&agenda_id)?;
            if self.host_text_blanked(agenda)? {
                continue;
            }
            let Some(policy) = self.behavior(agenda)?.and_then(|b| b.agenda.clone()) else {
                continue;
            };
            let counter = policy.psi_win_counter.clone().filter(|name| !name.is_empty());
            let permanent = truthy(policy.opposition_loss_permanent_power);
            let discord = truthy(policy.foment_discord);
            if counter.is_none() && !permanent && !discord {
                continue;
            }
            if agenda.effect_counters.as_ref().and_then(|c| c.get(&key)).is_some_and(|count| *count != 0) {
                continue;
            }
            let controller = agenda.controller_seat.clone();
            let lost = conflict.won == Some(false) && conflict.initiator_seat != controller;
            let psi_win = truthy(conflict.won) && conflict.r#type == "psi" && conflict.initiator_seat == controller;
            let counters = self.instance_mut(&agenda_id)?.effect_counters.get_or_insert_default();
            counters.insert(key.clone(), 1)?;
            if discord && lost {
                let next = counters.get("discord").copied().unwrap_or(0) + 1;
                counters.insert("discord".to_owned(), next)?;
            }
            if let Some(counter) = counter.filter(|_| psi_win) {
                let next = counters.get(&counter).copied().unwrap_or(0) + 1;
                counters.insert(counter, next)?;
            }
            let supplied = conflict.resolved_opposition_by_seat.as_ref()
                .and_then(|by_seat| by_seat.get(&controller)).copied().unwrap_or(0);
            if permanent && !conflict.multi_side && lost && supplied > 0 && supplied * 2 >= conflict.opposition {
                let agenda = self.instance(&agenda_id)?;
                let definition = self.def(agenda)?;
                let receipt = crate::model::FactionStatePermanentAgendaPower {
                    definition_id: agenda.definition_id.clone(),
                    amount: crate::model::JsNumber(1.0),
                    source_id: Some(agenda.id.clone()),
                    source_generation: Some(crate::model::JsNumber(agenda.entry_generation as f64)),
                    printed_race: Some(definition.printed_race.clone()),
                };
                let name = definition.name.clone();
                let seat = self.faction_mut(&controller)?;
                seat.power_bonus += 1;
                seat.permanent_agenda_power.get_or_insert_default().push(receipt);
                let message = format!("{} gains 1 permanent power from {name} after {} fails.",
                    self.name(&controller), self.conflict_short_name(&conflict, "")?);
                self.log("public", &message, None)?;
            }
        }
        Ok(())
    }

    /// Settle pre-reward obligations and remove the live source of a won challenge.
    // ts: the war agenda reward and territorial outcome before council penalties.
    fn settle_won_war(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?.clone();
        if !conflict.war || !truthy(conflict.won) {
            return Ok(());
        }
        let actor = conflict.initiator_seat.clone();
        let contested = truthy(conflict.contested);
        let margin = conflict.support - conflict.opposition;
        let agenda_ids: Vec<_> = controlled(&self.state.instances, &actor)
            .filter(|card| card.zone == ZoneName::Agenda)
            .map(|card| card.id.clone())
            .collect();
        // ts: Engine.applyWarAgendaRewards, Total War
        if contested {
            let mut total_war = None;
            for agenda_id in &agenda_ids {
                let agenda = self.instance(agenda_id)?;
                if !agenda.face_down && !self.host_text_blanked(agenda)?
                    && self.behavior(agenda)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| truthy(a.total_war)))
                {
                    total_war = Some(agenda_id.clone());
                    break;
                }
            }
            if let Some(agenda) = total_war {
                let target = conflict.target_faction_seat.clone().or_else(|| {
                    conflict.target_location_id.as_ref().or(conflict.target_card_id.as_ref())
                        .and_then(|id| self.state.instances.get(id)).map(|card| card.controller_seat.clone())
                });
                let targets: Vec<String> = match target {
                    Some(target) => vec![target],
                    None => active_factions(&self.state)
                        .filter(|seat| conflict.target_race.as_deref() == Some(seat.race.as_str()))
                        .map(|seat| seat.seat_id.clone())
                        .collect(),
                };
                let context = self.context.conflict_reward_context_id.take();
                let result = (|| -> EngineResult<()> {
                    let gain = literal(json!({"op":"gainInfluence","amount":1}))?;
                    self.apply_ops(&actor, &agenda, &[gain], &[])?;
                    for seat in &targets {
                        let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                        self.apply_ops(seat, &agenda, &[loss], &[])?;
                    }
                    Ok(())
                })();
                self.context.conflict_reward_context_id = context;
                result?;
            }
        }
        for agenda_id in agenda_ids {
            let amount = {
                let Some(agenda) = self.state.instances.get(&agenda_id) else {
                    continue;
                };
                if agenda.face_down || self.host_text_blanked(agenda)? {
                    continue;
                }
                let behavior = self.behavior(agenda)?;
                let Some(policy) = behavior.as_ref().and_then(|behavior| behavior.agenda.as_ref()) else {
                    continue;
                };
                let Some(reward) = policy.war_win_margin_influence.as_ref()
                    .filter(|reward| margin as f64 >= reward.minimum.0)
                else {
                    continue;
                };
                reward.amount.0
            };
            let context = self.context.conflict_reward_context_id.take();
            let result = self.gain_from_source(&agenda_id, &actor, amount);
            self.context.conflict_reward_context_id = context;
            result?;
        }
        let target = conflict.target_faction_seat.clone();
        let defender = conflict.war_defender_seat.clone().or_else(|| {
            target.clone().or_else(|| {
                conflict.target_location_id.as_deref().or(conflict.target_card_id.as_deref())
                    .and_then(|card_id| self.state.instances.get(card_id))
                    .map(|card| card.controller_seat.clone())
            })
        });
        let race = conflict.target_race.clone();
        self.conflict_mut(id)?.war_defender_seat = defender.clone();
        let seats: Vec<_> = active_factions(&self.state)
            .filter(|seat| match defender.as_deref().filter(|seat| !seat.is_empty()) {
                Some(defender) => defender == seat.seat_id,
                None => race.as_deref().is_some_and(|race| {
                    !race.is_empty() && (race == seat.race || race == self.political_race(seat))
                }),
            })
            .map(|seat| seat.seat_id.clone())
            .collect();
        let turn = self.state.turn;
        for seat in seats {
            self.faction_mut(&seat)?.last_target_of_won_war_turn = Some(turn);
        }

        if let Some(location) = conflict.target_location_id.as_deref().filter(|location| !location.is_empty()) {
            // ts: Engine.capture
            if !self.state.instances.contains_key(location) {
                return Ok(());
            }
            return self.transfer_control(location, &actor, &super::control_transfer::ControlTransfer {
                until_end_of_turn: false,
                capture: Some(crate::model::WarOrEffect::War),
                conflict: Some(id),
            });
        }
        if !contested {
            self.apply_war_faction_reward(id)?;
        }
        Ok(())
    }

    // ts: Engine.applyWarFactionReward
    pub(crate) fn apply_war_faction_reward(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(target) = conflict.target_faction_seat.as_ref()
            .filter(|seat| truthy(conflict.won) && !seat.is_empty()).cloned()
        else {
            return Ok(());
        };
        let actor = conflict.initiator_seat.clone();
        // R1 p. 29 Joint Effects: outside Civil War the loss falls on every faction of the target race; the winner gains 1 (R1 p. 24).
        let race = self.political_race(faction(&self.state, &target)?);
        let mut losers: Vec<String> = self.civic_members(&race).into_iter().filter(|seat| *seat != actor).collect();
        if !losers.contains(&target) {
            losers.insert(0, target.clone());
        }
        for loser in &losers {
            let amount = (faction(&self.state, loser)?.influence_rating - 3).clamp(0, 1);
            if amount > 0 {
                self.lose_rating_from(loser, amount as f64, 3.0, Some(Some(id.to_owned())))?;
            }
        }
        // Owner ruling 2026-12-12 (D12): the loss and the gain are separate, so the winner gains even when no loser can drop below 3.
        self.gain_under_policies(&actor, 1.0, Some(id), None)?;
        self.log(
            "public",
            &format!("{} gains 1 influence from the uncontested war.", self.name(&actor)),
            None,
        )?;
        Ok(())
    }

    // ts: Engine.bumpWarTension
    pub(super) fn bump_war_tension(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if let Some(target) = conflict.target_faction_seat.as_deref()
            .filter(|target| !target.is_empty())
        {
            let from = self.political_race(faction(&self.state, target)?);
            let to = self.political_race(faction(&self.state, &conflict.initiator_seat)?);
            let key = tension_key(&from, &to);
            let before = self.state.tensions.get(&key).copied().unwrap_or(2);
            self.set_tension(&key, before as f64 + 1.0, None)?;
            let after = self.state.tensions.get(&key).copied().unwrap_or(2);
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        Ok(())
    }

    pub(crate) fn settle_council_conflict_penalties(&mut self, id: &str) -> EngineResult<()> {
        let won = self.conflict(id)?.won == Some(true);
        let turn = self.state.turn;
        let mut due = Vec::new();
        for penalty in self.state.council_conflict_penalties.iter_mut().flatten().filter(|penalty| {
            penalty.conflict_id == id && penalty.turn == turn && !truthy(penalty.settled)
        }) {
            penalty.settled = Some(true);
            due.push((penalty.source_id.clone(), penalty.operation_id.clone()));
        }
        for (source, parent) in due {
            let Some(parent) = parent.filter(|parent| {
                self.state.operations.iter().any(|op| op.id == *parent && !op.reversed)
            }) else { continue };
            if !won {
                continue;
            }
            let Some(actor) = self.state.instances.get(&source).map(|card| card.controller_seat.clone()) else { continue };
            let op = literal(json!({"op":"loseBabylonInfluence","amount":1}))?;
            let start = self.state.operations.len();
            let record = std::mem::replace(&mut self.context.recording_event_effects, true);
            let result = self.apply_ops(&actor, &source, &[op], &[]);
            self.context.recording_event_effects = record;
            result?;
            if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.operation_ids.contains(&parent)) {
                play.operation_ids.extend(self.state.operations.iter().skip(start).map(|op| op.id.clone()));
            }
        }
        Ok(())
    }

    fn settle_pre_reward_obligations(&mut self, id: &str) -> EngineResult<()> {
        self.settle_council_conflict_penalties(id)?;
        self.settle_leadership_risk(id)?;
        self.settle_sacrifice_plays(id)?;
        if self.conflict(id)?.war {
            self.bump_war_tension(id)?;
        }
        let conflict = self.conflict(id)?;
        let won = truthy(conflict.won);
        let initiator = conflict.initiator_seat.clone();
        if won {
            self.apply_initiated_win_agenda_marks(&initiator, id)?;
        }
        let conflict = self.conflict(id)?;
        if won
            && let Some(reference) = conflict.discard_source_on_win.as_ref()
            && let Some(source) = self.state.instances.get(&reference.id)
            && source.entry_generation == reference.generation
            && self.in_play(source)
        {
            let source_id = source.id.clone();
            self.remove_instance(&source_id, ZoneName::Discard)?;
        }
        self.resolve_fleet_skirmish_outcome(id)
    }

    // ts: Engine.recordConflictTurnObligations, initiatedWinAmbassadorMark.
    fn apply_initiated_win_agenda_marks(&mut self, actor: &str, conflict_id: &str) -> EngineResult<()> {
        let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) else {
            return Ok(());
        };
        let ambassador_id = ambassador.id.clone();
        let mut grants = Vec::new();
        for agenda in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Agenda) {
            if let Some(mark) = self.behavior(agenda)?.and_then(|b| {
                b.agenda.as_ref().and_then(|agenda| agenda.initiated_win_ambassador_mark)
            }) && !agenda.face_down && !self.host_text_blanked(agenda)? {
                let key = format!("{}:{conflict_id}:{}:{}", self.state.turn, agenda.id, agenda.entry_generation);
                if !self.state.agenda_win_mark_triggers.iter().flatten().any(|saved| saved == &key) {
                    grants.push((agenda.id.clone(), mark, key));
                }
            }
        }
        for (agenda_id, mark, key) in grants {
            self.state.agenda_win_mark_triggers.get_or_insert_default().push(key);
            if self.effect_source_applies(self.instance(&agenda_id)?, self.instance(&ambassador_id)?, Some(actor), &[])? {
                let operation = literal(json!({"op":"addMark","mark":mark,"amount":1}))?;
                self.apply_ops(actor, &agenda_id, &[operation], std::slice::from_ref(&ambassador_id))?;
            }
        }
        Ok(())
    }

    // ts: Engine.borderRaidTarget
    /// Who a Border Raid against `target` defends and who loses influence when it is not
    /// contested: the target's political race's civic members (R1 p29 joint military losses), or
    /// the target alone when the raider shares its race (R2 p14).
    pub(super) fn border_raid_target(&self, actor: &str, target: &str) -> EngineResult<BorderRaidTarget> {
        let target_faction = faction(&self.state, target)?;
        let members = self.civic_members(&self.political_race(target_faction));
        let same_race = faction(&self.state, actor)?.race == target_faction.race;
        Ok(BorderRaidTarget {
            target_seat: target_faction.seat_id.clone(),
            loss_seats: if same_race { vec![target_faction.seat_id.clone()] } else { members.clone() },
            defending_seats: members,
        })
    }

    fn resolve_fleet_skirmish_outcome(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.declaration_blanked_at_reveal)
            || !self.printed_conflict_is(id, |rule| truthy(rule.racial_fleet_skirmish))?
        {
            return Ok(());
        }
        let Some(target) = conflict.target_faction_seat.clone() else {
            return Ok(());
        };
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("A fleet skirmish has no conflict card."))?;
        let actor = conflict.initiator_seat.clone();
        let loss_seats = self.border_raid_target(&actor, &target)?.loss_seats;
        let uncontested = !truthy(conflict.contested);
        let reward = conflict.won == Some(true)
            && conflict.support.saturating_sub(conflict.opposition) >= 5;
        let first = faction(&self.state, &actor)?;
        let second = faction(&self.state, &target)?;
        let (first_key, second_key) = if first.race == second.race {
            (first.faction_id.clone(), second.faction_id.clone())
        } else {
            (self.political_race(first), self.political_race(second))
        };
        self.with_conflict_benefit(id, |engine| {
            if uncontested {
                for seat in &loss_seats {
                    let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                    engine.apply_ops(&actor, &source, &[loss], &[format!("seat:{seat}")])?;
                }
            }
            if reward {
                let gain = literal(json!({"op":"gainInfluence","amount":1}))?;
                engine.apply_ops(&actor, &source, &[gain], &[])?;
            }
            for (from, to) in [(&first_key, &second_key), (&second_key, &first_key)] {
                let key = tension_key(from, to);
                let before = engine.state.tensions.get(&key).copied().unwrap_or(2);
                let after = engine.set_tension(&key, before as f64 + 1.0, Some(&actor))?;
                engine.record_tension_change(&key, after as f64 - before as f64)?;
            }
            Ok(())
        })
    }

    /// Apply the host-faction conflict outcome discard rule to attached aftermaths.
    pub(crate) fn discard_aftermaths_on_host_faction_win(
        &mut self,
        conflict: &ConflictState,
    ) -> EngineResult<()> {
        let mut candidate = self.clone();
        candidate.discard_aftermaths_on_host_faction_win_inner(conflict)?;
        *self = candidate;
        Ok(())
    }

    fn discard_aftermaths_on_host_faction_win_inner(
        &mut self,
        conflict: &ConflictState,
    ) -> EngineResult<()> {
        let Some(won) = conflict.won else { return Ok(()); };
        if conflict.r#type.is_empty() { return Ok(()); }
        let opposing = if conflict.multi_side {
            conflict.sides.iter()
                .filter(|(seat, _)| seat.as_str() != conflict.initiator_seat)
                .map(|(_, amount)| *amount as f64)
                .fold(0.0, f64::max)
        } else {
            conflict.opposition as f64
        };
        let margin = conflict.support as f64 - opposing;
        let candidates: Vec<String> = self.state.instances.values()
            .filter(|card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
            .map(|card| card.id.clone())
            .collect();
        for id in candidates {
            let (discard_type, discard_on_win_margin, attached_to) = {
                let card = self.instance(&id)?;
                let Some(aftermath) = self.behavior(card)?
                    .and_then(|behavior| behavior.aftermath.clone())
                else { continue; };
                let discard_type = if won {
                    aftermath.discard_when_host_faction_wins_conflict_type.clone()
                } else if !self.host_text_blanked(card)? {
                    aftermath.discard_when_host_faction_loses_conflict_type.clone()
                } else {
                    None
                };
                (discard_type, aftermath.discard_on_win_margin, card.attached_to.clone())
            };
            let Some(discard_type) = discard_type else { continue; };
            if (discard_type != "any" && discard_type != conflict.r#type)
                || (discard_type == "any" && self.host_text_blanked(self.instance(&id)?)?)
            {
                continue;
            }
            if discard_on_win_margin.is_some()
                && (self.host_text_blanked(self.instance(&id)?)?
                    || margin < discard_on_win_margin.map_or(0.0, |value| value.0))
            {
                continue;
            }
            let Some(host) = attached_to.as_deref().and_then(|host_id| self.state.instances.get(host_id)) else {
                continue;
            };
            if host.controller_seat != conflict.initiator_seat {
                continue;
            }
            self.remove_instance(&id, ZoneName::Discard)?;
            self.instance_mut(&id)?.face_down = false;
            let name = self.def(self.instance(&id)?)?.name.clone();
            let outcome = if won { "won" } else { "lost" };
            self.log(
                "public",
                &format!("{name} is discarded ({} {outcome} {}).", self.name(&conflict.initiator_seat), conflict.r#type),
                None,
            )?;
        }
        Ok(())
    }

    // ts: Engine.recordEnhancementConflictWin
    pub(super) fn after_reward_guards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.status == ConflictStateStatus::Canceled {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        let key = format!("won:{id}");
        let mut counted = Vec::new();
        for source in self.state.instances.values() {
            let Some(definition) = self.reader().effective_catalog_definition(source)? else {
                continue;
            };
            let reference = definition.behavior_refs_by_ruleset.get(&self.state.manifest.ruleset_id).map(String::as_str);
            let counter = get_behavior(reference)?
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_ref())
                .and_then(|enhancement| enhancement.conflict_win_counter.clone());
            let Some(counter) = counter else {
                continue;
            };
            if !self.in_play(source) || !self.faction_enhancement_targets(source)?.contains(&initiator) {
                continue;
            }
            if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|count| *count != 0) {
                continue;
            }
            let active = !source.face_down && !source.neutralized && !self.host_text_blanked(source)?;
            counted.push((source.id.clone(), active.then_some(counter)));
        }
        for (source, counter) in counted {
            let counters = self.instance_mut(&source)?.effect_counters.get_or_insert_default();
            counters.insert(key.clone(), 1)?;
            if let Some(counter) = counter {
                let next = counters.get(&counter).copied().unwrap_or(0) + 1;
                counters.insert(counter, next)?;
            }
        }
        Ok(())
    }

    // ts: Engine.discardEnhancementsOnConflictLoss
    pub(crate) fn discard_enhancements_on_conflict_loss(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.won != Some(false) || conflict.status == ConflictStateStatus::Canceled {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        let sources: Vec<String> = self.state.instances.values().map(|card| card.id.clone()).collect();
        for source_id in sources {
            let Some(card) = self.state.instances.get(&source_id) else {
                continue;
            };
            if self.in_play(card)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|e| truthy(e.discard_when_target_loses_conflict))
                })
                && self.faction_enhancement_targets(card)?.contains(&initiator)
            {
                self.remove_instance(&source_id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyOutcomeUnrest
    pub(super) fn apply_outcome_unrest(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.unrest_outcome_applied)
            || conflict.status == ConflictStateStatus::Canceled
            || conflict.won.is_none()
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        self.conflict_mut(id)?.unrest_outcome_applied = Some(true);
        let Some(won) = self.conflict(id)?.won else {
            return Ok(());
        };
        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let Some((win, loss)) = self.behavior(source)?.and_then(|behavior| {
                let effect = behavior.enhancement.as_ref()?.unrest_on_target_conflict_outcome.as_ref()?;
                Some((effect.win.0, effect.loss.0))
            }) else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.faction_enhancement_targets(source)?.contains(&initiator)
            {
                continue;
            }
            let before = faction(&self.state, &initiator)?.unrest;
            let change = if won { win } else { loss };
            self.set_unrest(&initiator, before as f64 + change, &source_id, &initiator)?;
            let delta = faction(&self.state, &initiator)?.unrest - before;
            self.record_unrest_change(&initiator, delta)?;
        }
        Ok(())
    }

    // ts: Engine.continueResolvedConflict, rewardsOnly: the steps through promptConflictVerdict.
    /// True when a prompt stopped it.
    fn continue_resolved_conflict_rewards(&mut self, id: &str) -> EngineResult<bool> {
        if self.post_score_prompt_guards(id)? {
            return Ok(true);
        }
        if self.prompt_timing_resolution(id)? || self.prompt_rose_killers(id)? {
            return Ok(true);
        }
        self.post_score_outcomes(id)
    }

    // ts: Engine.continueResolvedConflict
    pub(crate) fn continue_resolved_conflict(&mut self, id: &str) -> EngineResult<()> {
        if self.continue_resolved_conflict_rewards(id)? || self.pending_flow() == Some("conflict-verdict") {
            return Ok(());
        }
        if self.prompt_participant_tensions(id, None)? || self.context.outcome_boundary {
            return Ok(());
        }
        self.record_ongoing_master_win(id)?;
        self.apply_scheduled_conflict_marks(id)?;
        if !truthy(self.conflict(id)?.contingency_responses_done) {
            let card = self.conflict(id)?.card_instance_id.clone();
            let mut opens = false;
            let conflict = self.conflict(id)?;
            for source in self.state.instances.values() {
                if !source.face_down || !self.in_play(source) {
                    continue;
                }
                if card.is_some() && source.attached_to == card {
                    opens = true;
                    break;
                }
                let Some(rule) = self.behavior(source)?.and_then(|b| b.contingency.clone()) else {
                    continue;
                };
                if rule.trigger != crate::model::ContingencyTrigger::HostConflictResolved {
                    continue;
                }
                // Every other reaction needs an initiated conflict (`resolutionReactionEligible`),
                // and this one has just been resolved.
                if rule.resolution_reaction
                    == Some(crate::model::ContingencyBehaviorResolutionReaction::DireConsequences)
                {
                    opens |= self.dire_consequences_eligible(source, conflict)?;
                }
            }
            self.conflict_mut(id)?.contingency_responses_done = Some(true);
            if opens {
                return self.open_council_responses(crate::model::ContingencyTrigger::HostConflictResolved);
            }
        }
        if self.conflict(id)?.selected_filter.is_none()
            && self.state.instances.values().any(|card| {
                card.definition_id == "fixture.aftermath.destined" && card.zone == ZoneName::Hand
            })
        {
            let chooser = self.conflict(id)?.initiator_seat.clone();
            let options: Vec<_> = ["diplomacy", "intrigue", "psi", "military", "leadership"]
                .into_iter()
                .flat_map(|kind| {
                    [
                        json!({"id":format!("filter:{kind}:won"),"label":format!("Won {kind}")}),
                        json!({"id":format!("filter:{kind}:lost"),"label":format!("Lost {kind}")}),
                    ]
                })
                .collect();
            let choice = self.choice(
                json!({
                    "chooserSeat":chooser,"kind":"filter","optional":false,"visibility":"public",
                    "prompt":"Select the aftermath type and result.",
                    "publicPrompt":"An aftermath filter is being selected.","options":options,"min":1,"max":1
                }),
                literal(json!({"flow":"filter","conflictId":id}))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        if self.leaders_world_prompt_roam(id)? {
            return Ok(());
        }
        self.open_aftermath(id)
    }

    // ts: Engine.resolveOptionNative, kind "filter". The printed destined-filter is separate.
    pub(super) fn answer_aftermath_filter(
        &mut self,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let current = self.current_resolving()?
            .ok_or(EngineError::Invariant("An aftermath filter has no resolving conflict."))?
            .id.clone();
        if let Some(id) = pending.resume.get("conflictId").and_then(Value::as_str)
            && let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == id)
            && let Some(suffix) = option.strip_prefix("filter:")
        {
            let mut parts = suffix.split(':');
            conflict.selected_filter = Some(ConflictStateSelectedFilter {
                r#type: parts.next().unwrap_or_default().to_owned(),
                won: parts.next() == Some("won"),
            });
        }
        self.open_aftermath(&current)
    }

    /// The prompts between scoring and `promptTimingResolution`.
    fn post_score_prompt_guards(&mut self, id: &str) -> EngineResult<bool> {
        if self.prompt_favor_reward(id)? {
            return Ok(true);
        }
        let conflict = self.conflict(id)?;
        let won = truthy(conflict.won);
        let blanked = truthy(conflict.declaration_blanked_at_reveal);
        if self.prompt_homunculus_return(id)? {
            return Ok(true);
        }
        self.apply_hyach_threshold(id)?;
        let conflict = self.conflict(id)?;
        let has_card = conflict
            .card_instance_id
            .as_deref()
            .is_some_and(|card| self.state.instances.contains_key(card));
        if self.begin_conference_outcome(id)? {
            return Ok(true);
        }
        let conflict = self.conflict(id)?;
        if has_card
            && won
            && !blanked
            && !truthy(conflict.search_outcome_done)
            && self.printed_conflict_is(id, |c| c.search_outcome.is_some())?
            && self.begin_search_outcome(id)?
        {
            return Ok(true);
        }
        if self.prompt_civic_counterpart(id)? {
            return Ok(true);
        }
        let conflict = self.conflict(id)?;
        if won && !blanked && !truthy(conflict.settlement_done)
            && conflict.status == ConflictStateStatus::Resolved
            && self.printed_conflict_is(id, |rule| rule.settlement.is_some())?
        {
            use crate::model::ConflictBehaviorSettlement::Delay;
            if !self.printed_conflict_is(id, |rule| rule.settlement == Some(Delay))? {
                return self.begin_settlement_resolution(id);
            }
            self.settle_delay_the_war(id)?;
        }
        Ok(false)
    }

    // ts: Engine.beginSettlementResolution, Delay the War
    fn settle_delay_the_war(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone()
            .filter(|source| self.state.instances.contains_key(source));
        let margin = (conflict.support - conflict.opposition).max(0);
        self.conflict_mut(id)?.settlement_done = Some(true);
        let Some(source) = source else { return Ok(()) };
        let turn = self.state.turn + 1;
        let key = format!("delay-war-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let rule = literal(json!({
            "id":key,"kind":"elder-gain-limit","sourceId":source,"actorSeat":actor,
            "startTurn":turn,"endTurn":turn+margin.wrapping_div(5),"passedSeats":[],
        }))?;
        self.state.turn_rules.get_or_insert_default().push(rule);
        self.with_conflict_benefit(id, |engine| engine.record_benefit(json!({
            "kind":"turnRule","seatId":actor,"amount":1,"ruleEffectId":key,
        })))
    }

    // ts: Engine.beginSettlementResolution, all but Delay the War
    fn begin_settlement_resolution(&mut self, id: &str) -> EngineResult<bool> {
        use crate::model::ConflictBehaviorSettlement::{Carve, Destiny, Partnership, Trust};
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let partner = conflict.settlement_partner.clone();
        let target_seat = conflict.target_faction_seat.clone();
        let source = conflict.card_instance_id.clone()
            .filter(|card| self.state.instances.contains_key(card));
        let kind = get_behavior(Some(&conflict.behavior_id))?
            .and_then(|b| b.conflict.as_ref().and_then(|c| c.settlement));
        self.conflict_mut(id)?.settlement_done = Some(true);
        let Some(source) = source else { return Ok(false) };
        match kind {
            Some(Carve) => {
                self.gain_printed_settlement_reward(&actor, id)?;
                self.prompt_settlement_reward(id, "carve", Vec::new())
            }
            Some(Trust) => self.prompt_settlement_reward(id, "trust", Vec::new()),
            Some(Partnership) => {
                let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                let target = format!("seat:{}", target_seat.as_deref().unwrap_or("undefined"));
                self.with_conflict_benefit(id, |engine| engine.apply_ops(&actor, &source, &[loss], &[target]))?;
                let partner = partner.ok_or(EngineError::Invariant("Partnership without a settlement partner"))?;
                self.prompt_settlement_reward(id, "allowance", vec![actor.clone(), partner])
            }
            Some(Destiny) => self.prompt_settlement_reward(id, "destiny", Vec::new()),
            _ => Err(EngineError::Invariant("beginSettlementResolution: unknown settlement")),
        }
    }

    // ts: Engine.settlementCharacters
    fn settlement_characters(&self, conflict: &ConflictState) -> EngineResult<Vec<(String, i64, String)>> {
        let mut cards: Vec<(String, i64, String)> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
            if card.controller_seat == conflict.initiator_seat && self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && !cards.iter().any(|(id, _, _)| *id == card.id)
            {
                cards.push((card.id.clone(), card.entry_generation, self.def(card)?.name.clone()));
            }
        }
        Ok(cards)
    }

    // ts: Engine.promptSettlementReward
    fn prompt_settlement_reward(&mut self, id: &str, stage: &str, queue: Vec<String>) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone();
        let chooser = match stage {
            "trust" => conflict.settlement_partner.clone().unwrap_or_default(),
            "allowance" => queue.first().cloned().unwrap_or_default(),
            _ => actor.clone(),
        };
        if !active_factions(&self.state).any(|seat| seat.seat_id == chooser) {
            if stage == "allowance" && queue.len() > 1 {
                return self.prompt_settlement_reward(id, stage, queue.get(1..).unwrap_or_default().to_vec());
            }
            return Ok(false);
        }
        let cards = if stage == "destiny" { self.settlement_characters(self.conflict(id)?)? } else { Vec::new() };
        let options: Vec<Value> = match stage {
            "carve" => active_factions(&self.state)
                .filter(|seat| seat.seat_id != actor)
                .map(|seat| json!({"id":seat.seat_id,"label":self.name(&seat.seat_id)}))
                .collect(),
            "trust" => vec![
                json!({"id":"share","label":"Both players gain 1 influence"}),
                json!({"id":"lose","label":"Initiator loses 1 influence"}),
            ],
            "allowance" => vec![
                json!({"id":"accept","label":"Accept next-turn spending allowance"}),
                json!({"id":"decline","label":"Decline"}),
            ],
            _ => [json!({"id":"decline","label":"Decline"}), json!({"id":"ambassador","label":"Ambassador gains Destiny and Vorlon Marks"})]
                .into_iter()
                .chain(cards.iter().map(|(card, _, name)| json!({"id":card,"label":format!("Vorlon Mark on {name}; return conflict to hand")})))
                .collect(),
        };
        if options.is_empty() {
            return Ok(false);
        }
        let prompt = match stage {
            "carve" => "Choose another player to gain one influence.",
            "trust" => "Choose the conflict's influence result.",
            "allowance" => "Accept the spending allowance for next turn?",
            _ => "Choose a Final Destiny reward, or decline.",
        };
        let entries: serde_json::Map<String, Value> = cards.iter().map(|(card, generation, _)| (card.clone(), json!(generation))).collect();
        let mut data = json!({
            "chooserSeat":chooser,"kind":"list","optional":false,
            "visibility":"public","prompt":prompt,
            "publicPrompt":format!("{} is choosing a conflict reward.",self.name(&chooser)),
            "options":options,"min":1,"max":1,
        });
        if let (Some(source), Some(fields)) = (source, data.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(
            data,
            literal(json!({
                "flow":"settlement-reward","conflictId":id,"stage":stage,
                "queue":queue,"turn":self.state.turn,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishSettlementReward
    pub(super) fn finish_settlement_reward(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let expired = || EngineError::Rejected("That conflict reward changed.".to_owned());
        let id = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(expired)?.to_owned();
        let stage = pending.resume.get("stage").and_then(Value::as_str).unwrap_or("undefined").to_owned();
        let queue: Vec<String> = pending.resume.get("queue").and_then(Value::as_array)
            .map(|q| q.iter().filter_map(Value::as_str).map(str::to_owned).collect()).unwrap_or_default();
        let conflict = self.current_resolving()?.filter(|entry| {
            let chooser = match stage.as_str() {
                "trust" => entry.settlement_partner.as_deref(),
                "allowance" => queue.first().map(String::as_str),
                _ => Some(entry.initiator_seat.as_str()),
            };
            entry.id == id && self.state.resolving_conflict_id.as_deref() == Some(id.as_str())
                && entry.status == ConflictStateStatus::Resolved
                && entry.won == Some(true) && chooser == Some(actor)
                && self.state.phase == PhaseName::Resolution
                && pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
        }).ok_or_else(expired)?;
        let initiator = conflict.initiator_seat.clone();
        let partner = conflict.settlement_partner.clone();
        let source = conflict.card_instance_id.clone().filter(|id| self.state.instances.contains_key(id))
            .ok_or_else(|| EngineError::Rejected("The conflict source is missing.".to_owned()))?;
        let entries = pending.resume.get("entries").cloned().unwrap_or(Value::Null);
        let option = option.to_owned();
        let actor = actor.to_owned();
        self.with_conflict_benefit(&id, |engine| {
            let active = |engine: &Engine, seat: &str| active_factions(&engine.state).any(|f| f.seat_id == seat);
            match stage.as_str() {
                "carve" => {
                    if option == actor || !active(engine, &option) {
                        return Err(EngineError::Rejected("Choose another player.".to_owned()));
                    }
                    engine.gain_printed_settlement_reward(&option, &id)
                }
                "trust" => match option.as_str() {
                    "share" => {
                        for seat in [Some(initiator.clone()), partner.clone()].into_iter().flatten() {
                            if active(engine, &seat) {
                                engine.gain_printed_settlement_reward(&seat, &id)?;
                            }
                        }
                        Ok(())
                    }
                    "lose" => {
                        let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                        engine.apply_ops(&initiator, &source, &[loss], &[format!("seat:{initiator}")])
                    }
                    _ => Err(EngineError::Rejected("Choose an influence result.".to_owned())),
                },
                "allowance" => match option.as_str() {
                    "accept" => {
                        let other = if actor == initiator { partner.clone().unwrap_or_default() } else { initiator.clone() };
                        if !active(engine, &other) {
                            return Ok(());
                        }
                        let key = format!("partnership-{}", engine.state.next_serial);
                        engine.state.next_serial += 1;
                        let entry = literal(json!({
                            "id":key,"turn":engine.state.turn + 1,"amount":0,
                            "ratingAtEndTurn":engine.state.turn,"ratingFromSeat":other,"ratingDivisor":2,
                        }))?;
                        engine.faction_mut(&actor)?.scheduled_influence.get_or_insert_default().push(entry);
                        engine.record_benefit(json!({"kind":"scheduledInfluence","seatId":actor,"amount":0,"ruleEffectId":key}))
                    }
                    "decline" => Ok(()),
                    _ => Err(EngineError::Rejected("Accept or decline the allowance.".to_owned())),
                },
                "destiny" if option != "decline" => {
                    if option == "ambassador" {
                        let host = engine.ambassador_card(faction(&engine.state, &actor)?).map(|card| card.id.clone());
                        if let Some(host) = host {
                            let ops = [
                                literal(json!({"op":"addMark","mark":"destiny","amount":1}))?,
                                literal(json!({"op":"addMark","mark":"vorlon","amount":1}))?,
                            ];
                            engine.apply_ops(&actor, &source, &ops, &[host])?;
                        }
                        return Ok(());
                    }
                    let conflict = engine.conflict(&id)?;
                    let live = engine.settlement_characters(conflict)?.into_iter().any(|(card, generation, _)| {
                        card == option && entries.get(&card).and_then(Value::as_i64) == Some(generation)
                    });
                    if !live {
                        return Err(EngineError::Rejected("That participant entry changed.".to_owned()));
                    }
                    let mark = literal(json!({"op":"addMark","mark":"vorlon","amount":1}))?;
                    engine.apply_ops(&actor, &source, &[mark], std::slice::from_ref(&option))?;
                    engine.move_zone(&source, ZoneName::Hand)?;
                    engine.instance_mut(&source)?.face_down = true;
                    Ok(())
                }
                _ => Ok(()),
            }
        })?;
        if stage == "allowance" && queue.len() > 1 && self.prompt_settlement_reward(&id, &stage, queue.get(1..).unwrap_or_default().to_vec())? {
            return Ok(());
        }
        self.continue_resolved_conflict(&id)
    }

    // ts: Engine.beginConferenceOutcome
    pub(super) fn begin_conference_outcome(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if !conflict.card_instance_id.as_deref().is_some_and(|card| self.state.instances.contains_key(card))
            || truthy(conflict.conference_done)
            || truthy(conflict.declaration_blanked_at_reveal)
            || conflict.status != ConflictStateStatus::Resolved
            || !self.printed_conflict_is(id, |rule| rule.conference.is_some())?
        {
            return Ok(false);
        }
        self.conflict_mut(id)?.conference_done = Some(true);
        if self.printed_conflict_is(id, |rule| {
            rule.conference == Some(crate::model::ConflictBehaviorConference::Bluff)
        })? {
            self.settle_bluff_conference(id)?;
            return Ok(false);
        }
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) {
            return Ok(false);
        }
        let grassroots = self.printed_conflict_is(id, |rule| {
            rule.conference == Some(crate::model::ConflictBehaviorConference::Grassroots)
        })?;
        if !grassroots {
            let members = self.active_isa_members();
            let queue: Vec<String> = self.turn_order().into_iter().filter(|seat| members.contains(seat)).collect();
            return self.prompt_mars(id, "aftermath", queue);
        }
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let Some(target) = conflict.target_location_id.as_deref().and_then(|t| self.state.instances.get(t))
            .filter(|t| self.in_play(t) && Some(t.entry_generation) == conflict.target_location_generation)
            .map(|t| t.id.clone())
        else {
            return Ok(false);
        };
        self.with_conflict_benefit(id, |engine| engine.return_ranked_character(&actor, &target, ""))?;
        let cards = self.grassroot_copies(id)?;
        if cards.is_empty() {
            return Ok(false);
        }
        let mut options = vec![json!({"id":"decline","label":"Decline"})];
        let mut entries = serde_json::Map::new();
        for card in &cards {
            let card = self.instance(card)?;
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let source = self.conflict(id)?.card_instance_id.clone();
        let choice = self.choice(
            json!({
                "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"chooser","prompt":"Immediately sponsor a copy for free, or decline.",
                "publicPrompt":format!("{} may sponsor a location for free.",self.name(&actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({
                "flow":"conference-outcome","kind":"grassroots","conflictId":id,
                "turn":self.state.turn,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.grassrootCopies
    fn grassroot_copies(&self, id: &str) -> EngineResult<Vec<String>> {
        let conflict = self.conflict(id)?;
        let Some(target) = conflict.target_location_id.as_deref().and_then(|t| self.state.instances.get(t)) else {
            return Ok(Vec::new());
        };
        let key = self.def(target)?.identity_key.clone();
        let seat = faction(&self.state, &conflict.initiator_seat)?;
        let mut cards = Vec::new();
        for card in controlled(&self.state.instances, &conflict.initiator_seat) {
            if card.zone != ZoneName::Hand {
                continue;
            }
            let definition = self.def(card)?;
            if definition.identity_key == key && self.can_sponsor(seat, card, false, true)?
                && self.payment_spendable(seat)? >= self.unrest_play_surcharge(&conflict.initiator_seat)?
                    + self.shadow_card_surcharge(seat, &definition)? + self.sponsor_text_application(&definition)?
            {
                cards.push(card.id.clone());
            }
        }
        Ok(cards)
    }

    // ts: Engine.conferenceCards
    pub(crate) fn conference_cards(&self, actor: &str, stage: &str) -> EngineResult<Vec<(String, i64, String)>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || card.face_down {
                continue;
            }
            let definition = self.def(card)?;
            use crate::model::EnhancementOrContingencyOrAftermath as Converted;
            let kind = match card.converted_card_type {
                Some(Converted::Aftermath) => CardType::Aftermath,
                Some(Converted::Enhancement) => CardType::Enhancement,
                Some(Converted::Contingency) => CardType::Contingency,
                None => definition.primary_type,
            };
            let wanted = if stage == "aftermath" { CardType::Aftermath } else { CardType::Enhancement };
            if kind != wanted || self.crusade_protected(card)? || self.effect_untargetable(card)? {
                continue;
            }
            let owned = match (&card.attached_to, &card.enhanced_faction_seat) {
                (Some(host), _) => self.state.instances.get(host).is_some_and(|host| host.controller_seat == actor),
                (None, Some(seat)) => seat == actor,
                (None, None) => card.controller_seat == actor && card.uncontrolled_global != Some(true),
            };
            if owned {
                cards.push((card.id.clone(), card.entry_generation, definition.name.clone()));
            }
        }
        Ok(cards)
    }

    // ts: Engine.promptMars
    fn prompt_mars(&mut self, id: &str, stage: &str, queue: Vec<String>) -> EngineResult<bool> {
        let members = self.active_isa_members();
        let queue: Vec<String> = queue.into_iter().filter(|seat| members.contains(seat)).collect();
        let Some(actor) = queue.first().cloned() else { return Ok(false) };
        let cards = if matches!(stage, "aftermath" | "enhancement") { self.conference_cards(&actor, stage)? } else { Vec::new() };
        let mut options = vec![json!({"id":"decline","label":"Decline"})];
        options.extend(cards.iter().map(|(card, _, name)| json!({"id":card,"label":name})));
        match stage {
            "heal" => options.push(json!({"id":"accept","label":"Fully heal all Inner Circle characters"})),
            "draw" => options.push(json!({"id":"accept","label":"Draw up to three Crusade cards"})),
            _ => {}
        }
        let prompt = match stage {
            "heal" => "Fully heal all of your Inner Circle characters?".to_owned(),
            "draw" => "Draw the top three cards from your Crusade pile?".to_owned(),
            _ => format!("Discard one {stage} targeting your faction or one of its cards?"),
        };
        let entries: serde_json::Map<String, Value> = cards.iter().map(|(card, generation, _)| (card.clone(), json!(generation))).collect();
        let mut data = json!({
            "chooserSeat":actor,"kind":"list","optional":false,
            "visibility":if stage == "draw" { "chooser" } else { "public" },"prompt":prompt,
            "publicPrompt":format!("{} may claim a Mars Conference benefit.",self.name(&actor)),
            "options":options,"min":1,"max":1,
        });
        if let (Some(source), Some(fields)) = (self.conflict(id)?.card_instance_id.clone(), data.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(
            data,
            literal(json!({
                "queue":queue,"stage":stage,"flow":"conference-outcome","kind":"mars","conflictId":id,
                "turn":self.state.turn,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishConferenceOutcome
    pub(super) fn finish_conference_outcome(
        &mut self, actor: &str, ids: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let expired = || EngineError::Rejected("That conflict opportunity changed.".to_owned());
        let r = &pending.resume;
        let id = r.get("conflictId").and_then(Value::as_str).ok_or_else(expired)?.to_owned();
        let conflict = self.current_resolving()?.filter(|c| {
            c.id == id && self.state.resolving_conflict_id.as_deref() == Some(id.as_str())
                && c.won == Some(true) && c.status == ConflictStateStatus::Resolved
                && r.get("turn").and_then(Value::as_i64) == Some(self.state.turn) && ids.len() == 1
        }).ok_or_else(expired)?;
        let source = conflict.card_instance_id.clone().filter(|s| self.state.instances.contains_key(s)).ok_or_else(expired)?;
        let initiator = conflict.initiator_seat.clone();
        let option = ids.first().cloned().ok_or_else(expired)?;
        let entry_live = |card: &str, generation: i64| r.get("entries").and_then(|e| e.get(card)).and_then(Value::as_i64) == Some(generation);
        if r.get("kind").and_then(Value::as_str) == Some("grassroots") {
            if actor != initiator {
                return Err(EngineError::Rejected("That free entry belongs to the initiator.".to_owned()));
            }
            if option == "decline" {
                return self.continue_resolved_conflict(&id);
            }
            let live = self.grassroot_copies(&id)?.into_iter()
                .any(|card| card == option && self.state.instances.get(&card).is_some_and(|c| entry_live(&card, c.entry_generation)));
            if !live {
                return Err(EngineError::Rejected("That copy cannot currently be sponsored.".to_owned()));
            }
            let frame = crate::model::FreeCharacterEntries {
                combat_search_valen: None,
                after_conflict_id: Some(id.clone()),
                card_id: option.clone(),
                pending: None,
                active_seat: self.state.active_seat.clone(),
                response_queue: self.state.response_queue.clone(),
                response_index: self.state.response_index,
                revealed_this_trigger: self.state.revealed_this_trigger.clone(),
                trigger_serial: self.state.trigger_serial,
                acolyte_uses: self.state.acolyte_uses.clone(),
            };
            self.state.free_character_entries.get_or_insert_with(Vec::new).push(frame);
            self.state.pending = None;
            self.state.acolyte_uses = None;
            self.state.resume_stack.push(crate::model::PremonitionReplaysResumeStack {
                r#type: crate::model::PremonitionReplaysResumeStackType::AfterFreeEntry,
                actor: actor.to_owned(),
                substantive: false,
            });
            return self.with_conflict_benefit(&id, |engine| {
                engine.conference_irreversible("A location was sponsored immediately from a private hand.");
                engine.finish_sponsor(actor, &option, "faction", actor)
            });
        }
        let queue: Vec<String> = r.get("queue").and_then(Value::as_array)
            .map(|q| q.iter().filter_map(Value::as_str).map(str::to_owned).collect()).unwrap_or_default();
        if queue.first().map(String::as_str) != Some(actor) || !self.active_isa_members().iter().any(|seat| seat == actor) {
            return Err(EngineError::Rejected("That ISA membership changed.".to_owned()));
        }
        let stage = r.get("stage").and_then(Value::as_str).unwrap_or("undefined").to_owned();
        if option != "decline" {
            self.with_conflict_benefit(&id, |engine| match stage.as_str() {
                "heal" => {
                    if option != "accept" {
                        return Err(EngineError::Rejected("Choose healing or decline.".to_owned()));
                    }
                    let mut targets = Vec::new();
                    for card in controlled(&engine.state.instances, actor) {
                        if card.zone == ZoneName::InnerCircle && engine.def(card)?.primary_type == CardType::Character {
                            targets.push(card.id.clone());
                        }
                    }
                    for target in targets {
                        let op = literal(json!({"op":"fullyHealCharacter"}))?;
                        engine.apply_ops(actor, &source, &[op], &[target])?;
                    }
                    Ok(())
                }
                "draw" => {
                    if option != "accept" {
                        return Err(EngineError::Rejected("Choose drawing or decline.".to_owned()));
                    }
                    if !engine.draws_forbidden(actor)? && engine.state.crusade_order.get(actor).is_some_and(|pile| !pile.is_empty()) {
                        engine.conference_irreversible("Cards were drawn from a private Crusade pile.");
                    }
                    let op = literal(json!({"op":"drawCrusadeCards","amount":3}))?;
                    engine.apply_ops(actor, &source, &[op], &[])
                }
                _ => {
                    let live = engine.conference_cards(actor, &stage)?.into_iter()
                        .any(|(card, generation, _)| card == option && entry_live(&card, generation));
                    if !live {
                        return Err(EngineError::Rejected("That attached entry changed.".to_owned()));
                    }
                    let op = literal(json!({"op":"discardEnhancementReversibly"}))?;
                    engine.apply_ops(actor, &source, &[op], std::slice::from_ref(&option))
                }
            })?;
        }
        let next = match stage.as_str() {
            "aftermath" => "enhancement",
            "enhancement" => "heal",
            "heal" => "draw",
            _ => "aftermath",
        };
        let queue = if stage == "draw" { queue.get(1..).unwrap_or_default().to_vec() } else { queue };
        if !self.prompt_mars(&id, next, queue)? {
            self.continue_resolved_conflict(&id)?;
        }
        Ok(())
    }

    // ts: Engine.markConflictIrreversible
    pub(super) fn conference_irreversible(&mut self, reason: &str) {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(id) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(&id, reason);
        }
    }

    // ts: Engine.beginConferenceOutcome, Bluff
    fn settle_bluff_conference(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("Bluff resolution without its conflict card"))?;
        let actor = conflict.initiator_seat.clone();
        let target = conflict.target_card_id.as_deref().and_then(|id| self.state.instances.get(id))
            .filter(|card| conflict.won == Some(true)
                && Some(card.entry_generation) == conflict.target_card_generation);
        let target = target.filter(|card| self.in_play(card) || card.zone == ZoneName::Outside
            && card.stored_on_instance_id.as_deref().is_some_and(|id| !id.is_empty())).map(|card| card.id.clone());
        let target_seat = conflict.target_faction_seat.clone();
        let support = conflict.resolved_support_by_seat.as_ref()
            .and_then(|totals| totals.get(&actor)).copied().unwrap_or_default();
        let opposing = target_seat.as_ref().and_then(|seat| {
            conflict.resolved_opposition_by_seat.as_ref().and_then(|totals| totals.get(seat))
        }).copied().unwrap_or_default();
        self.with_conflict_benefit(id, |engine| {
            if let Some(target) = target {
                let discard = literal(json!({"op":"discardEnhancementReversibly"}))?;
                engine.apply_ops(&actor, &source, &[discard], &[target])?;
            }
            if support > opposing {
                let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                let targets = target_seat.into_iter().map(|seat| format!("seat:{seat}"))
                    .collect::<Vec<_>>();
                engine.apply_ops(&actor, &source, &[loss], &targets)?;
            }
            Ok(())
        })
    }

    /// The steps of `continueResolvedConflict` from the targeted resolution to the verdict.
    fn post_score_outcomes(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let won = truthy(conflict.won);
        let blanked = truthy(conflict.declaration_blanked_at_reveal);
        if self.prompt_targeted_resolution(id)? || self.prompt_nug_mark(id)? {
            return Ok(true);
        }
        if self.begin_ranked_resolution(id)? {
            return Ok(true);
        }
        let conflict = self.conflict(id)?;
        if !truthy(conflict.complete_support_finished)
            && self.printed_conflict_is(id, |rule| {
                rule.resolution_package == Some(ConflictBehaviorResolutionPackage::CompleteSupport)
            })?
        {
            self.conflict_mut(id)?.complete_support_finished = Some(true);
            let current = self.state.resolving_conflict_id.clone();
            self.set_resolution_context(current.as_deref())?;
        }
        let conflict = self.conflict(id)?;
        if !blanked
            && conflict.status == ConflictStateStatus::Resolved
            && !truthy(conflict.verdict_done)
            && let Some(source) = conflict.card_instance_id.as_deref()
                .filter(|source| self.state.instances.contains_key(*source))
            && self.printed_conflict_is(id, |rule| {
                rule.verdict == Some(crate::model::ConflictBehaviorVerdict::Blackmail)
            })?
        {
            let source = source.to_owned();
            let opposed = if conflict.multi_side {
                conflict.sides.iter().filter(|(seat, _)| *seat != &conflict.initiator_seat)
                    .fold(conflict.opposition, |highest, (_, amount)| highest.max(*amount))
            } else {
                conflict.opposition
            };
            let eligible = won && conflict.support as f64 - opposed as f64 >= 5.0;
            if self.offer_blackmail_verdict(id, &source, eligible)? {
                return Ok(false);
            }
        }
        let conflict = self.conflict(id)?;
        if !blanked
            && conflict.status == ConflictStateStatus::Resolved
            && !truthy(conflict.verdict_done)
            && let Some(source) = conflict.card_instance_id.as_deref()
                .filter(|source| self.state.instances.contains_key(*source))
            && let Some(verdict) = get_behavior(Some(&conflict.behavior_id))?
                .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.verdict))
        {
            if verdict == crate::model::ConflictBehaviorVerdict::Disinformation {
                self.settle_disinformation_verdict(id)?;
            } else if verdict == crate::model::ConflictBehaviorVerdict::SaberRattling {
                self.settle_saber_rattling_verdict(id)?;
            } else if verdict == crate::model::ConflictBehaviorVerdict::Rally {
                let opposition = if conflict.multi_side {
                    conflict.sides.iter().filter(|(seat, _)| *seat != &conflict.initiator_seat)
                        .fold(conflict.opposition, |highest, (_, amount)| highest.max(*amount))
                } else {
                    conflict.opposition
                };
                let amount = ((conflict.support as f64 - opposition as f64) / 15.0).floor();
                let source = source.to_owned();
                let initiator = conflict.initiator_seat.clone();
                self.conflict_mut(id)?.verdict_done = Some(true);
                if won && amount != 0.0 {
                    let op = literal(json!({
                        "op": "gainInfluence", "amount": amount,
                    }))?;
                    let previous = self.context.conflict_reward_context_id.replace(id.to_owned());
                    let result = self.apply_ops(&initiator, &source, &[op], &[]);
                    self.context.conflict_reward_context_id = previous;
                    result?;
                }
            }
        }
        let _ = blanked;
        Ok(false)
    }

    // ts: Engine.promptParticipantTensions
    fn prompt_participant_tensions(&mut self, id: &str, remaining: Option<Vec<String>>) -> EngineResult<bool> {
        let remaining = match remaining {
            Some(remaining) => remaining,
            None => {
                let conflict = self.conflict(id)?;
                if truthy(conflict.participant_tension_offered) || conflict.won.is_none()
                    || conflict.status == ConflictStateStatus::Canceled
                    || truthy(conflict.declaration_blanked_at_reveal)
                    || !self.printed_conflict_is(id, |c| truthy(c.participant_tension_offer))?
                {
                    return Ok(false);
                }
                let initiator = self.political_race(faction(&self.state, &conflict.initiator_seat)?);
                let mut seats = Vec::new();
                for seat in self.turn_order() {
                    if self.resolution_participant_entries(conflict).iter().any(|entry| entry.seat_id == seat)
                        && self.political_race(faction(&self.state, &seat)?) != initiator
                    {
                        seats.push(seat);
                    }
                }
                self.conflict_mut(id)?.participant_tension_offered = Some(true);
                seats
            }
        };
        let Some((actor, queue)) = remaining.split_first() else { return Ok(false) };
        let source = self.conflict(id)?.card_instance_id.clone();
        let mut data = json!({
            "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Increase your tension toward the initiator by one?",
            "publicPrompt": format!("{} may increase tension toward the initiator.", self.name(actor)),
            "options": [{"id": "decline", "label": "Keep current tension"}, {"id": "raise", "label": "Increase tension by one"}],
            "min": 1, "max": 1,
        });
        if let (Some(source), Some(fields)) = (source, data.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(data, literal(json!({"flow": "participant-tension-benefit", "conflictId": id, "queue": queue}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOption, the participant-tension-benefit flow
    pub(crate) fn finish_participant_tension(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let live = self.state.conflicts.iter().find(|c| c.id == id).is_some_and(|conflict| {
            conflict.won.is_some() && self.resolution_participant_entries(conflict).iter().any(|entry| entry.seat_id == actor)
        });
        if !live {
            return Err(EngineError::Rejected("That participant tension opportunity changed.".to_owned()));
        }
        match option {
            "raise" => {
                let initiator = self.conflict(&id)?.initiator_seat.clone();
                let key = tension_key(
                    &self.political_race(faction(&self.state, actor)?),
                    &self.political_race(faction(&self.state, &initiator)?),
                );
                let before = self.tension_toward_seat(actor, &initiator)?;
                self.with_conflict_benefit(&id, |engine| {
                    let start = engine.state.change_log.len();
                    let after = engine.set_tension(&key, before + 1.0, Some(&initiator))?;
                    engine.record_tension_change(&key, after as f64 - before)?;
                    let changes: Vec<_> = engine.state.change_log.iter().skip(start).map(|c| (c.id.clone(), c.amount)).collect();
                    for (change, amount) in changes {
                        engine.record_benefit(json!({"kind":"directedChange","seatId":actor,"amount":amount,"ruleEffectId":change}))?;
                    }
                    Ok(())
                })?;
            }
            "decline" => {}
            _ => return Err(EngineError::Rejected("Choose an offered tension option.".to_owned())),
        }
        let queue: Vec<String> = pending.resume.get("queue").and_then(Value::as_array)
            .map(|q| q.iter().filter_map(Value::as_str).map(str::to_owned).collect()).unwrap_or_default();
        if !self.prompt_participant_tensions(&id, Some(queue))? {
            self.continue_resolved_conflict(&id)?;
        }
        Ok(())
    }

    pub(super) fn blackmail_options(&self, conflict: &ConflictState) -> EngineResult<Vec<Value>> {
        let Some(target) = self.live_conflict_card_target(conflict) else { return Ok(Vec::new()) };
        let seat = faction(&self.state, &target.controller_seat)?;
        let definition = self.def(target)?;
        let name = &definition.name;
        let mut options = Vec::new();
        if seat.influence_rating > 3 && self.active_turn_rules(crate::model::TurnRuleKind::BlockTransfers).is_empty() {
            options.push(json!({"id":"transfer","label":"Transfer 1 influence to the initiator"}));
        }
        if !self.reader().card_irrevocable(target)? {
            options.push(json!({"id":"discard","label":format!("Discard {name}")}));
        }
        if target.zone == ZoneName::InnerCircle
            && seat.ambassador_instance_id.as_deref() != Some(target.id.as_str())
        {
            options.push(json!({"id":"demote","label":format!("Demote {name}")}));
        }
        Ok(options)
    }

    fn offer_blackmail_verdict(&mut self, id: &str, source: &str, eligible: bool) -> EngineResult<bool> {
        self.conflict_mut(id)?.verdict_done = Some(true);
        if !eligible {
            return Ok(false);
        }
        let conflict = self.conflict(id)?;
        let Some(target) = self.live_conflict_card_target(conflict) else { return Ok(false) };
        let options = self.blackmail_options(conflict)?;
        if options.is_empty() {
            return Ok(false);
        }
        let actor = &target.controller_seat;
        let pending = self.choice(
            json!({
                "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":"Choose the consequence of Blackmail.",
                "publicPrompt":format!("{} must resolve Blackmail.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({
                "flow":"conflict-verdict","conflictId":id,"targetId":target.id,
                "generation":target.entry_generation,"controller":actor,
            }))?,
        )?;
        self.prompt(pending);
        Ok(true)
    }

    pub(super) fn finish_blackmail_verdict(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let missing = || EngineError::Rejected("That conflict is missing.".to_owned());
        let stale = || EngineError::Rejected("That Blackmail consequence is no longer legal.".to_owned());
        let id = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(missing)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(missing)?;
        let source = conflict.card_instance_id.as_deref()
            .filter(|source| self.state.instances.contains_key(*source)).ok_or_else(missing)?.to_owned();
        let target = self.live_conflict_card_target(conflict).ok_or_else(stale)?;
        if conflict.behavior_id != "conflict.blackmail" || conflict.status != ConflictStateStatus::Resolved
            || pending.resume.get("targetId").and_then(Value::as_str) != Some(target.id.as_str())
            || pending.resume.get("generation").and_then(Value::as_i64) != Some(target.entry_generation)
            || target.controller_seat != actor
            || pending.resume.get("controller").and_then(Value::as_str) != Some(actor)
            || !self.blackmail_options(conflict)?.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(choice))
        {
            return Err(stale());
        }
        let initiator = conflict.initiator_seat.clone();
        let target = target.id.clone();
        let checkpoint = self.clone();
        let previous = self.context.conflict_reward_context_id.replace(id.to_owned());
        let result: EngineResult<()> = (|| {
            if choice == "demote" {
                self.demote_reversibly(&initiator, &source, &target)
            } else {
                let op = if choice == "transfer" {
                    literal(json!({"op":"transferInfluenceFromTarget","amount":1}))?
                } else {
                    literal(json!({"op":"discardTarget"}))?
                };
                self.apply_ops(&initiator, &source, &[op], &[target])
            }
        })();
        self.context.conflict_reward_context_id = previous;
        let result = result.and_then(|()| self.continue_resolved_conflict(id));
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    fn settle_saber_rattling_verdict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let won = conflict.won == Some(true);
        let initiator = conflict.initiator_seat.clone();
        let target = conflict.target_faction_seat.clone();
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a Saber Rattling verdict without a source"))?;
        let checkpoint = self.clone();
        self.conflict_mut(id)?.verdict_done = Some(true);
        let Some(target) = target else { return Ok(()) };
        let previous = self.context.conflict_reward_context_id.replace(id.to_owned());
        let result: EngineResult<()> = (|| {
            let gain = literal(json!({"op":"gainInfluence","amount":1}))?;
            if !won {
                return self.apply_ops(&target, &source, &[gain], &[]);
            }
            self.apply_ops(&initiator, &source, &[gain], &[])?;
            let target_race = faction(&self.state, &target)?.race.clone();
            let mut supporting_races = Vec::new();
            for entry in self.resolution_participant_entries(self.conflict(id)?) {
                if entry.role == CommitmentRole::Support {
                    let race = &faction(&self.state, &entry.seat_id)?.race;
                    if !supporting_races.contains(race) {
                        supporting_races.push(race.clone());
                    }
                }
            }
            for race in supporting_races {
                let key = tension_key(&target_race, &race);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_tension(&key, before as f64 + 1.0, None)?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.record_tension_change(&key, (after - before) as f64)?;
                self.check_shadow_war_threshold()?;
                self.record_babylon_milestone()?;
            }
            Ok(())
        })();
        self.context.conflict_reward_context_id = previous;
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    fn settle_disinformation_verdict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let won = conflict.won == Some(true);
        let actor = conflict.initiator_seat.clone();
        let target = conflict.target_faction_seat.clone();
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a Disinformation verdict without a source"))?;
        let checkpoint = self.clone();
        self.conflict_mut(id)?.verdict_done = Some(true);
        let Some(target) = target else { return Ok(()) };
        let previous = self.context.conflict_reward_context_id.replace(id.to_owned());
        let result: EngineResult<()> = (|| {
            if won {
                let ops = [
                    literal(json!({"op":"gainInfluence","amount":1}))?,
                    literal(json!({"op":"adjustUnrest","who":"target","amount":1,"record":true}))?,
                ];
                self.apply_ops(&actor, &source, &ops, &[format!("seat:{target}")])
            } else {
                let ops = [
                    literal(json!({"op":"loseInfluence","amount":1}))?,
                    literal(json!({"op":"adjustUnrest","who":"actor","amount":1,"record":true}))?,
                ];
                self.apply_ops(&actor, &source, &ops, &[])
            }
        })();
        self.context.conflict_reward_context_id = previous;
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    // ts: Engine.continuityResolutionOpportunity
    fn continuity_resolution_opportunity(&mut self, id: &str) -> EngineResult<bool> {
        let sources: Vec<String> = self.continuity_sources(ContinuityCardPolicy::RangerLennier, false)?
            .iter().map(|card| card.id.clone()).collect();
        for source_id in sources {
            if !self.count_once(&source_id, format!("lennier:{id}"))? {
                continue;
            }
            let (conflict, source) = (self.conflict(id)?, self.instance(&source_id)?);
            let actor = source.controller_seat.clone();
            if conflict.initiator_seat != actor
                || !truthy(conflict.won)
                || conflict.r#type != "intrigue"
                || !self.conflict_participation_unrestricted(conflict)?
                || source.neutralized
                || !self.resolution_participant_entries(conflict).iter().any(|entry| entry.instance_id == source_id)
                || conflict.card_instance_id.as_deref().is_none_or(str::is_empty)
                || self.payment_spendable(faction(&self.state, &actor)?)? < 6.0
            {
                continue;
            }
            let options = vec![
                json!({"id": "decline", "label": "Leave the conflict"}),
                json!({"id": "pay", "label": "Apply 6 influence to return the conflict"}),
            ];
            let mut data = serde_json::Map::new();
            data.insert("conflictId".to_owned(), json!(id));
            self.continuity_prompt_with(&actor, &source_id, "lennier-return", options, data, false)?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.continuityChoice, lennier-return
    pub(super) fn answer_lennier_return(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let field = |name: &str| pending.resume.get(name).and_then(Value::as_str).unwrap_or_default();
        let source_id = field("sourceId");
        self.continuity_entry_current(pending)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == field("conflictId"));
        if !self.state.instances.get(source_id).zip(conflict).is_some_and(|(source, conflict)| {
            source.controller_seat == actor
                && !source.neutralized
                && self.in_play(source)
                && self.resolution_participant_entries(conflict).iter().any(|entry| entry.instance_id == source_id)
        }) {
            return Err(EngineError::Rejected("That Lennier opportunity changed.".to_owned()));
        }
        match option {
            "pay" => {
                if let Some(error) = self.pay_influence(actor, 6.0)? {
                    return Err(EngineError::Rejected(error));
                }
                self.apply_ops(actor, source_id, &[literal(json!({"op": "returnConflictToHand"}))?], &[])?;
            }
            "decline" => {}
            _ => return Err(EngineError::Rejected("Choose payment or decline.".to_owned())),
        }
        self.open_current_aftermath()
    }

    // ts: Engine.openAftermath
    fn open_aftermath(&mut self, id: &str) -> EngineResult<()> {
        if self.context.outcome_boundary {
            return Ok(());
        }
        if self.continuity_resolution_opportunity(id)? {
            return Ok(());
        }
        if self.prompt_queued_holo(&json!({"kind": "aftermath"}))? || self.prompt_altruism_reward()? {
            return Ok(());
        }
        if self.homeworld_bonus_offers(id)? {
            return Ok(());
        }
        if self.prompt_accommodation_reward(id)? {
            return Ok(());
        }
        if self.prompt_allow_tension()? || self.prompt_duel_return(id)? {
            return Ok(());
        }
        self.begin_aftermath_round()
    }

    /// The end of `openAftermath`, once no reward prompt is open.
    fn begin_aftermath_round(&mut self) -> EngineResult<()> {
        // ts: Engine.discardAftermathsFlaggedForNextRound
        self.with_discard_batch(|engine| {
            for id in engine.instance_ids() {
                let card = engine.instance(&id)?;
                if !truthy(card.discard_at_next_aftermath_open) {
                    continue;
                }
                let in_play = matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle);
                if in_play {
                    engine.remove_instance(&id, ZoneName::Discard)?;
                    engine.instance_mut(&id)?.face_down = false;
                }
                engine.instance_mut(&id)?.discard_at_next_aftermath_open = Some(false);
                if in_play {
                    let summary = format!("{} is discarded (next aftermath round).", engine.def(engine.instance(&id)?)?.name);
                    engine.log("public", &summary, None)?;
                }
            }
            Ok(())
        })?;
        "aftermath".clone_into(&mut self.state.substep);
        self.state.aftermath_marks = Vec::new();
        self.state.cursor = 0;
        self.prompt_aftermath()
    }

    pub(super) fn has_current_duel(&self, conflict: &ConflictState) -> bool {
        conflict.modifiers.iter().flatten().any(|modifier| modifier.kind == ConflictModifierKind::Duel
            && modifier.turn == self.state.turn && modifier.canceled != Some(true))
    }

    fn prompt_duel_return(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if self.state.resolving_conflict_id.as_deref() != Some(id)
            || !truthy(conflict.won) || conflict.support - conflict.opposition < 10
        {
            return Ok(false);
        }
        let turn = self.state.turn;
        let offers: Vec<_> = conflict.modifiers.iter().flatten().filter(|modifier| {
            modifier.kind == ConflictModifierKind::Duel && modifier.turn == turn
                && modifier.canceled != Some(true) && modifier.reward_offered != Some(true)
        }).cloned().collect();
        for modifier in offers {
            let current = self.conflict_mut(id)?.modifiers.iter_mut().flatten()
                .find(|current| current.id == modifier.id)
                .ok_or(EngineError::Invariant("Duel to the Death: modifier"))?;
            current.reward_offered = Some(true);
            let Some(source) = self.state.instances.get(&modifier.source_id).filter(|source| {
                source.zone == ZoneName::Discard && Some(source.entry_generation) == modifier.source_generation
            }) else { continue; };
            if self.actor_spendable(&modifier.actor)? < 3.0 {
                continue;
            }
            let choice = self.choice(json!({
                "questionSourceId":source.id,"chooserSeat":modifier.actor,"kind":"list","optional":true,
                "visibility":"public","prompt":"Apply 3 influence to return Duel to the Death to your hand?",
                "publicPrompt":format!("{} may recover Duel to the Death.",self.name(&modifier.actor)),
                "options":[{"id":"decline","label":"Decline"},{"id":"return","label":"Apply 3 influence and return to hand"}],
                "min":1,"max":1,
            }), literal(json!({
                "flow":"duel-return","conflictId":id,"modifierId":modifier.id,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    pub(super) fn answer_duel_return(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That Duel recovery changed.".to_owned());
        let id = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let modifier = self.conflict(id)?.modifiers.iter().flatten().find(|modifier| {
            Some(modifier.id.as_str()) == pending.resume.get("modifierId").and_then(Value::as_str)
                && modifier.actor == actor && modifier.kind == ConflictModifierKind::Duel
                && modifier.turn == self.state.turn && modifier.canceled != Some(true)
        }).ok_or_else(changed)?;
        let source = self.state.instances.get(&modifier.source_id).filter(|source| {
            source.zone == ZoneName::Discard && Some(source.entry_generation) == modifier.source_generation
        }).ok_or_else(changed)?;
        if option != "return" {
            return self.open_aftermath(id);
        }
        let source_id = source.id.clone();
        let owner = source.owner_seat.clone();
        let name = self.def(source)?.name.clone();
        let generation = source.entry_generation;
        let turn = modifier.turn;
        if owner != actor {
            return Err(EngineError::Rejected("Choose a card in your discard pile.".to_owned()));
        }
        let mut settled = self.clone();
        let seat = faction(&settled.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
        if let Some(error) = settled.pay_influence(actor, 3.0)? {
            return Err(EngineError::Rejected(error));
        }
        let seat = faction(&settled.state, actor)?;
        let ordinary_paid = seat.applied_influence - ordinary;
        let temporary_paid = temporary - seat.temporary_influence;
        let start = settled.state.operations.len();
        let recording = std::mem::replace(&mut settled.context.recording_event_effects, true);
        let receipt = settled.record_benefit(json!({
            "kind":"effectTextApplication","seatId":actor,"amount":3,"ordinaryApplied":ordinary_paid,
            "temporaryApplied":temporary_paid,"effectTurn":settled.state.turn,
        }));
        settled.context.recording_event_effects = recording;
        receipt?;
        settled.log("public", &format!("{} reveals {name} from discard.",settled.name(actor)), None)?;
        let serial = settled.state.next_serial;
        settled.state.next_serial += 1;
        let operation_id = format!("op-{serial}");
        settled.state.operations.push(literal(json!({
            "id":operation_id,"kind":"discardRetrieval","seatId":actor,"amount":1,"reversible":true,
            "reversed":false,"targetInstanceId":source_id,"sourceInstanceId":source_id,
            "targetEntryGeneration":generation,
        }))?);
        let ids = settled.state.operations.iter().skip(start)
            .filter(|op| op.causal_rule_id.as_ref().is_none_or(String::is_empty))
            .map(|op| op.id.clone()).collect::<Vec<_>>();
        if let Some(play) = settled.state.event_plays.iter_mut().find(|play| {
            play.source_instance_id.as_deref() == Some(source_id.as_str()) && play.turn == Some(turn)
        }) {
            play.operation_ids.extend(ids);
        }
        settled.state.pending_discard_retrieval = Some(literal(json!({
            "cardId":source_id,"seatId":actor,"generation":generation,"ownerSeat":owner,
            "afterDuel":{"conflictId":id,"operationId":operation_id},
        }))?);
        settled.open_discard_retrieve_responses()?;
        *self = settled;
        Ok(())
    }

    pub(super) fn resume_after_duel(&mut self, conflict_id: &str) -> EngineResult<()> {
        self.open_aftermath(conflict_id)
    }

    // ts: Engine.openAftermath, for the current resolving conflict
    pub(super) fn open_current_aftermath(&mut self) -> EngineResult<()> {
        if let Some(id) = self.current_resolving()?.map(|conflict| conflict.id.clone()) {
            return self.open_aftermath(&id);
        }
        // With no conflict every reward prompt declines.
        if self.prompt_queued_holo(&json!({"kind": "aftermath"}))? {
            return Ok(());
        }
        self.begin_aftermath_round()
    }

    // ts: Engine.promptAccommodationReward
    fn prompt_accommodation_reward(&mut self, id: &str) -> EngineResult<bool> {
        if self.state.resolving_conflict_id.as_deref() != Some(id) {
            return Ok(false);
        }
        let turn = self.state.turn;
        let conflict = self.conflict(id)?;
        let modifiers: Vec<_> = conflict.modifiers.iter().flatten().enumerate()
            .filter(|(_, modifier)| modifier.kind == ConflictModifierKind::Accommodations
                && modifier.turn == turn && modifier.canceled != Some(true)
                && modifier.reward_offered != Some(true))
            .map(|(index, modifier)| (index, modifier.id.clone(), modifier.actor.clone(), modifier.source_id.clone()))
            .collect();
        if modifiers.is_empty() {
            return Ok(false);
        }
        let providers = match &conflict.resolved_support_by_seat {
            Some(providers) => providers.clone(),
            None => self.support_providers(conflict)?,
        };
        let initiator = conflict.initiator_seat.clone();
        for (index, modifier_id, actor, source_id) in modifiers {
            let modifier = self.conflict_mut(id)?.modifiers.as_mut()
                .and_then(|modifiers| modifiers.get_mut(index))
                .ok_or(EngineError::Invariant("Accommodations: missing modifier"))?;
            modifier.reward_offered = Some(true);
            let support = providers.get(&actor).copied().unwrap_or_default();
            if support <= 0 || providers.iter().any(|(seat, other)| seat != &actor && *other >= support) {
                continue;
            }
            modifier.draw_ban = Some(true);
            let gained = self.state.operations.iter().filter(|op| {
                op.kind == OperationKind::GainInfluence && op.conflict_id.as_deref() == Some(id)
                    && op.seat_id == initiator && !op.reversed
            }).map(|op| op.amount).sum::<i64>();
            let amount = gained.checked_mul(3).ok_or(EngineError::Invariant("Accommodations: draw amount"))?;
            if amount == 0 {
                continue;
            }
            let choice = self.choice(json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
                "optional": true, "visibility": "public",
                "prompt": format!("Draw {amount} cards for Accommodations?"),
                "publicPrompt": format!("{} may draw for Accommodations.", self.name(&actor)),
                "options": [
                    {"id": "decline", "label": "Decline"},
                    {"id": "draw", "label": format!("Draw {amount} cards")},
                ],
                "min": 1, "max": 1,
            }), literal(json!({
                "flow": "accommodation-reward", "conflictId": id, "modifierId": modifier_id, "amount": amount,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    pub(super) fn finish_accommodation_reward(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let conflict_id = pending.resume.get("conflictId").and_then(Value::as_str);
        let modifier_id = pending.resume.get("modifierId").and_then(Value::as_str);
        let modifier = self.state.conflicts.iter().find(|conflict| Some(conflict.id.as_str()) == conflict_id)
            .and_then(|conflict| conflict.modifiers.iter().flatten().find(|modifier| {
                Some(modifier.id.as_str()) == modifier_id && modifier.actor == actor
                    && modifier.kind == ConflictModifierKind::Accommodations
                    && modifier.canceled != Some(true) && modifier.turn == self.state.turn
            }));
        let Some(modifier) = modifier else {
            return Err(EngineError::Rejected("That reward changed.".to_owned()));
        };
        if option == "draw" {
            let source_id = modifier.source_id.clone();
            let turn = modifier.turn;
            let amount = pending.resume.get("amount").and_then(Value::as_i64)
                .ok_or(EngineError::Invariant("Accommodations: pending draw amount"))?;
            let context = DrawKind { kind: DrawRecordKind::CardEffect, influence_paid: None };
            let before = self.state.draw_history.as_ref().map_or(0, Vec::len);
            for _ in 0..amount {
                self.draw_one(actor, &self.deck(actor), context)?;
            }
            if self.state.draw_history.as_ref().map_or(0, Vec::len) > before
                && let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                    play.source_instance_id.as_deref() == Some(source_id.as_str()) && play.turn == Some(turn)
                })
            {
                play.irreversible_reason = Some("Private cards were drawn for Accommodations (REV03).".to_owned());
            }
        }
        let current = self.state.resolving_conflict_id.clone()
            .ok_or(EngineError::Invariant("Accommodations: current resolution"))?;
        self.open_aftermath(&current)
    }

    // ts: Engine.conflictIncomeBonus and Engine.homeworldBonusLegal
    pub(super) fn homeworld_bonus_amount(
        &self,
        card: &CardInstance,
        seat: &str,
        conflict_id: &str,
    ) -> EngineResult<f64> {
        if !self.in_play(card) || card.controller_seat != seat || card.rotated || card.neutralized {
            return Ok(0.0);
        }
        let behavior = self.behavior(card)?;
        let captured = behavior.as_ref().is_some_and(|b| {
            b.enhancement
                .as_ref()
                .is_some_and(|enhancement| truthy(enhancement.captured_homeworld_income))
        });
        let amount = if captured {
            1.0
        } else {
            behavior
                .as_ref()
                .and_then(|b| b.location.as_ref())
                .and_then(|location| location.rotate_for_conflict_influence_bonus)
                .map_or(0.0, |bonus| bonus.0)
        };
        if amount <= 0.0 || amount.is_nan()
            || !self.ongoing_sources(OngoingCardPolicy::Worth)?.is_empty()
            || self.state.favor_obligations.iter().flatten().any(|grant| {
                grant.recipient == seat && grant.conflict_id.as_deref() == Some(conflict_id)
            })
            || !self.can_rotate_card_for_cost(card)?
            || self.host_text_blanked(card)?
            || captured && !self.has_power_block_homeworld(seat)?
        {
            return Ok(0.0);
        }
        Ok(amount)
    }

    // ts: Engine.promptHomeworldBonus
    pub(super) fn homeworld_bonus_offers(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if conflict.status != ConflictStateStatus::Resolved
            || !truthy(conflict.declaration_blanked_at_reveal)
                && self.printed_conflict_is(id, |c| truthy(c.printed_influence_only))?
        {
            return Ok(false);
        }
        let campaign = self.printed_conflict_is(id, |c| {
            c.ranked_resolution == Some(ConflictBehaviorRankedResolution::Campaign)
        })?;
        for seat in self.turn_order() {
            for index in 0..self.state.operations.len() {
                let gain = self.state.operations.get(index).ok_or(EngineError::Invariant("homeworld bonus operation"))?;
                if !(gain.kind == OperationKind::GainInfluence
                    || campaign && gain.kind == OperationKind::ScheduledInfluence)
                    || gain.conflict_id.as_deref() != Some(id)
                    || gain.seat_id != seat
                    || gain.amount <= 0
                    || gain.reversed
                    || truthy(gain.homeworld_bonus)
                    || gain.aftermath_play_id.is_some()
                {
                    continue;
                }
                if gain.homeworld_candidates.is_none() {
                    let mut candidates = Vec::new();
                    for card in self.state.instances.values() {
                        if self.homeworld_bonus_amount(card, &seat, id)? > 0.0 {
                            candidates.push(DiscardOrderBatchOwnersCards {
                                instance_id: card.id.clone(),
                                generation: card.entry_generation,
                            });
                        }
                    }
                    self.state.operations.get_mut(index).ok_or(EngineError::Invariant("homeworld bonus operation"))?.homeworld_candidates = Some(candidates);
                }
                let gain = self.state.operations.get(index).ok_or(EngineError::Invariant("homeworld bonus operation"))?;
                for candidate in gain.homeworld_candidates.iter().flatten() {
                    let key = format!("{}@{}", candidate.instance_id, candidate.generation);
                    let Some(card) = self.state.instances.get(&candidate.instance_id) else {
                        continue;
                    };
                    if card.entry_generation != candidate.generation
                        || gain.homeworld_offers.iter().flatten().any(|offer| offer == &key)
                    {
                        continue;
                    }
                    let amount = self.homeworld_bonus_amount(card, &seat, id)?;
                    if amount <= 0.0 {
                        continue;
                    }
                    let name = &self.def(card)?.name;
                    let partial = json!({
                        "chooserSeat": seat,
                        "kind": "homeworld-bonus",
                        "optional": true,
                        "visibility": "public",
                        "prompt": format!("Rotate {name} to gain additional influence?"),
                        "publicPrompt": format!("{} may rotate {name}.", self.name(&seat)),
                        "options": [
                            {"id": "decline", "label": "Decline"},
                            {"id": card.id, "label": format!("Rotate {name}: gain {amount} influence")},
                        ],
                        "min": 1,
                        "max": 1,
                    });
                    let resume = literal(json!({
                        "flow": "homeworld-bonus",
                        "operationId": gain.id,
                        "instanceId": card.id,
                        "generation": card.entry_generation,
                        "conflictId": id,
                    }))?;
                    let choice = self.choice(partial, resume)?;
                    self.prompt(choice);
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.finishHomeworldBonus
    pub(super) fn finish_homeworld_bonus(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let field = |key: &str| {
            pending
                .resume
                .get(key)
                .and_then(Value::as_str)
                .ok_or(EngineError::Invariant("homeworld bonus resume"))
        };
        let conflict_id = field("conflictId")?;
        let source_id = field("instanceId")?;
        let operation_id = field("operationId")?;
        let generation = pending
            .resume
            .get("generation")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Invariant("homeworld bonus generation"))?;
        let key = format!("{source_id}@{generation}");
        let gain_index = self
            .state
            .operations
            .iter()
            .position(|gain| {
                gain.id == operation_id
                    && !gain.reversed
                    && gain.seat_id == actor
                    && gain.conflict_id.as_deref() == Some(conflict_id)
                    && !gain.homeworld_offers.iter().flatten().any(|offer| offer == &key)
            })
            .ok_or_else(|| {
                EngineError::Rejected("That conflict gain is no longer available.".to_owned())
            })?;
        if option != "decline" {
            let conflict = self.conflict(conflict_id)?;
            if !truthy(conflict.declaration_blanked_at_reveal)
                && self.printed_conflict_is(conflict_id, |c| truthy(c.printed_influence_only))?
            {
                return Err(EngineError::Rejected(
                    "This conflict forbids additional influence.".to_owned(),
                ));
            }
            let mut amount = 0.0;
            if let Some(card) = self.state.instances.get(source_id)
                && option == card.id
                && card.entry_generation == generation
            {
                amount = self.homeworld_bonus_amount(card, actor, conflict_id)?;
            }
            if amount <= 0.0 {
                return Err(EngineError::Rejected("That homeworld cannot rotate.".to_owned()));
            }
            let campaign = self.printed_conflict_is(conflict_id, |c| {
                c.ranked_resolution == Some(ConflictBehaviorRankedResolution::Campaign)
            })?;
            self.rotate_for_cost(source_id, actor)?;
            if campaign {
                self.add_campaign_allowance(conflict_id, actor, super::draw::whole(amount)?)?;
            } else {
                self.gain_from_source(source_id, actor, amount)?;
            }
            let bonus = self
                .state
                .operations
                .last_mut()
                .ok_or(EngineError::Invariant("homeworld bonus operation"))?;
            bonus.homeworld_bonus = Some(true);
            bonus.source_instance_id = Some(source_id.to_owned());
            let gained = bonus.amount;
            let name = &self.def(self.instance(source_id)?)?.name;
            self.log(
                "public",
                &format!("{} gains {gained} additional influence ({name}).", self.name(actor)),
                None,
            )?;
        }
        self.state.operations.get_mut(gain_index).ok_or(EngineError::Invariant("homeworld bonus operation"))?
            .homeworld_offers
            .get_or_insert_with(Vec::new)
            .push(key);
        self.open_aftermath(conflict_id)
    }

    /// The end of the Resolution round, after the last queued conflict.
    fn finish_resolution_round(&mut self) -> EngineResult<()> {
        self.set_resolution_context(None)?;
        // The end damage and the resolution discards each settle as one discard batch.
        self.with_discard_batch(|engine| {
            let turn = engine.state.turn;
            for id in engine.instance_ids() {
                let source = engine.instance(&id)?;
                let Some(amount) = engine.behavior(source)?.as_ref()
                    .and_then(|b| b.aftermath.as_ref()).and_then(|rule| rule.resolution_end_damage)
                    .filter(|amount| amount.0 != 0.0)
                else {
                    continue;
                };
                if source.converted_card_type != Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                    || !engine.in_play(source) || engine.host_text_blanked(source)?
                    || source.resolution_damage_turn.and_then(|turn| turn.to_safe_integer()) == Some(turn)
                {
                    continue;
                }
                let actor = source.controller_seat.clone();
                let target = source.attached_to.as_deref().and_then(|id| engine.state.instances.get(id))
                    .filter(|card| engine.in_play(card)).map(|card| card.id.clone());
                if let Some(target) = target {
                    let damage = literal(json!({"op":"dealDamage","amount":amount.0,"attack":false}))?;
                    engine.apply_ops(&actor, &id, &[damage], &[target])?;
                }
                engine.instance_mut(&id)?.resolution_damage_turn = Some(literal(json!(turn))?);
            }
            Ok(())
        })?;
        let turn = self.state.turn;
        self.with_discard_batch(|engine| {
            let entries = engine.state.resolution_discards.clone().unwrap_or_default();
            let discard: EffectOp = literal(json!({"op":"discardTarget"}))?;
            for (index, entry) in entries.into_iter().enumerate() {
                if truthy(entry.done) || entry.turn.0 != turn as f64 {
                    continue;
                }
                let live = engine.state.resolution_discards.as_mut()
                    .and_then(|entries| entries.get_mut(index))
                    .ok_or(EngineError::Invariant("a resolution discard disappeared"))?;
                live.done = Some(true);
                if engine.state.instances.contains_key(&entry.source_id)
                    && engine.state.instances.get(&entry.target_id).is_some_and(|target| {
                        engine.in_play(target) && target.entry_generation as f64 == entry.generation.0
                    })
                {
                    engine.apply_ops(&entry.seat_id, &entry.source_id, std::slice::from_ref(&discard), &[entry.target_id])?;
                }
            }
            Ok(())
        })?;
        let edgars = self.state.edgars_consequences.clone().unwrap_or_default();
        let neutralize: EffectOp = literal(json!({"op":"neutralizeTarget"}))?;
        for (index, entry) in edgars.into_iter().enumerate() {
            if truthy(entry.done) || entry.turn != turn {
                continue;
            }
            if let Some(live) = self.state.edgars_consequences.as_mut().and_then(|entries| entries.get_mut(index)) {
                live.done = Some(true);
            }
            if !self.state.instances.contains_key(&entry.source_id) {
                continue;
            }
            let mut teeps = Vec::new();
            for teep in controlled(&self.state.instances, &entry.seat) {
                let definition = self.def(teep)?;
                if self.in_play(teep)
                    && definition.primary_type == CardType::Character
                    && self.reader().pre_damage_ability(teep, &definition, AbilityName::Psi, &[])? > 0.0
                {
                    teeps.push(teep.id.clone());
                }
            }
            for teep in teeps {
                self.apply_ops(&entry.seat, &entry.source_id, std::slice::from_ref(&neutralize), &[teep])?;
            }
        }
        if self.reaction_resolution_end()? {
            return Ok(());
        }
        self.apply_exposed_deadlines()?;
        self.return_deployed_consultants()?;
        self.begin_draw()
    }

    // ts: Engine.reactionResolutionEnd
    pub(super) fn reaction_resolution_end(&mut self) -> EngineResult<bool> {
        if self.reaction_thomas_end()? {
            return Ok(true);
        }
        let turn = self.state.turn;
        let predictions = self.state.reaction_predictions.clone().unwrap_or_default();
        for (index, prediction) in predictions.into_iter().enumerate() {
            if truthy(prediction.settled) || prediction.turn.0 != turn as f64 {
                continue;
            }
            if let Some(live) = self.state.reaction_predictions.as_mut().and_then(|entries| entries.get_mut(index)) {
                live.settled = Some(true);
            }
            let (mut correct, mut wrong) = (0, 0);
            for answer in &prediction.answers {
                let Some(won) = self.state.conflicts.iter().find(|conflict| conflict.id == answer.id)
                    .filter(|conflict| conflict.status == ConflictStateStatus::Resolved)
                    .and_then(|conflict| conflict.won)
                else {
                    continue;
                };
                if won == answer.success {
                    correct += 1;
                } else {
                    wrong += 1;
                }
            }
            if correct > 0 {
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let grant = literal(json!({"id": format!("prediction-{serial}"), "turn": turn + 1, "amount": 3 * correct}))?;
                self.faction_mut(&prediction.actor)?.scheduled_influence.get_or_insert_default().push(grant);
            }
            if wrong > 0 {
                let due = literal(json!({"actor": prediction.actor, "turn": turn + 1, "amount": 3 * wrong}))?;
                self.state.reaction_dues.get_or_insert_default().push(due);
            }
        }
        Ok(false)
    }

    // ts: Engine.reactionThomasEnd
    pub(super) fn reaction_thomas_end(&mut self) -> EngineResult<bool> {
        let turn = self.state.turn;
        let mut unrestricted = false;
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Resolved
                && conflict.resolved_turn == Some(turn)
                && self.conflict_participation_unrestricted(conflict)?
            {
                unrestricted = true;
                break;
            }
        }
        if !unrestricted {
            return Ok(false);
        }
        let sources: Vec<String> = self.continuity_sources(ContinuityCardPolicy::Thomas, false)?
            .iter().map(|card| card.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let actor = source.controller_seat.clone();
            if self.state.attack_history.iter().flatten().any(|attack| attack.turn == turn && attack.attacker_seat.as_deref() == Some(actor.as_str())) {
                continue;
            }
            let count = self.mark_total(source, MarkName::Strife)?;
            let mut targets = Vec::new();
            for card in controlled(&self.state.instances, &actor) {
                if card.zone == ZoneName::InnerCircle && !card.neutralized && self.def(card)?.primary_type == CardType::Character {
                    targets.push(card.id.clone());
                }
            }
            self.remove_instance(&source_id, ZoneName::Discard)?;
            let mut remaining = Vec::new();
            for id in targets {
                if self.in_play(self.instance(&id)?) {
                    remaining.push(id);
                }
            }
            if count == 0.0 || remaining.is_empty() {
                continue;
            }
            if remaining.len() as f64 <= count {
                for target in remaining {
                    self.set_direct_neutralization(&actor, &source_id, &target, true)?;
                }
                continue;
            }
            let mut options = Vec::new();
            let mut entries = serde_json::Map::new();
            for id in remaining {
                let card = self.instance(&id)?;
                options.push(json!({"id": id, "label": self.def(card)?.name}));
                entries.insert(id.clone(), json!(card.entry_generation));
            }
            let count = safe_integer(count, "reactionThomasEnd")?;
            let mut data = serde_json::Map::new();
            data.insert("entries".to_owned(), Value::Object(entries));
            data.insert("count".to_owned(), json!(count));
            self.continuity_prompt_with(&actor, &source_id, "react-thomas", options, data, false)?;
            let pending = self.state.pending.as_mut().ok_or(EngineError::Invariant("reactionThomasEnd: no prompt"))?;
            pending.min = count;
            pending.max = count;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.reactionLaterChoice, react-thomas
    pub(super) fn answer_thomas_end(&mut self, actor: &str, ids: &[String], pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        self.continuity_entry_current(pending)?;
        let unique: std::collections::HashSet<&String> = ids.iter().collect();
        if resume.get("count").and_then(Value::as_u64) != Some(ids.len() as u64) || unique.len() != ids.len() {
            return Err(EngineError::Rejected("Choose the required Inner Circle characters.".to_owned()));
        }
        for id in ids {
            let generation = resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            if !self.state.instances.get(id).is_some_and(|target| {
                generation == Some(target.entry_generation)
                    && target.controller_seat == actor
                    && target.zone == ZoneName::InnerCircle
                    && !target.neutralized
            }) {
                return Err(EngineError::Rejected("That Thomas target changed.".to_owned()));
            }
            self.set_direct_neutralization(actor, source_id, id, true)?;
        }
        self.state.pending = None;
        if self.state.phase == PhaseName::Resolution {
            self.resolve_next_conflict()?;
        }
        Ok(())
    }

    // ts: Engine.applyExposedDeadlines
    pub(super) fn apply_exposed_deadlines(&mut self) -> EngineResult<()> {
        let deadlines = self.state.exposed_deadlines.clone().unwrap_or_default();
        for (index, due) in deadlines.into_iter().enumerate() {
            if truthy(due.done) || due.due_turn > self.state.turn {
                continue;
            }
            if let Some(live) = self.state.exposed_deadlines.as_mut().and_then(|entries| entries.get_mut(index)) {
                live.done = Some(true);
            }
            if self.state.conflict_victories.iter().flatten().any(|win| {
                win.seat_id == due.seat_id && win.turn as f64 > due.start_turn.0 && win.turn as f64 <= due.due_turn.0
            }) {
                continue;
            }
            let agendas: Vec<String> = controlled(&self.state.instances, &due.seat_id)
                .filter(|card| card.zone == ZoneName::Agenda).map(|card| card.id.clone()).collect();
            for agenda in agendas {
                self.force_agenda_discard(&agenda)?;
            }
        }
        Ok(())
    }

    // ts: Engine.returnDeployedConsultants
    pub(super) fn return_deployed_consultants(&mut self) -> EngineResult<()> {
        self.with_discard_batch(|engine| {
            for id in engine.instance_ids() {
                let card = engine.instance(&id)?;
                let Some(deployment) = card.consultant_deployment.clone() else {
                    continue;
                };
                if !engine.in_play(card) {
                    engine.instance_mut(&id)?.consultant_deployment = None;
                    continue;
                }
                if card.neutralized || !engine.state.instances.get(&deployment.group_id).is_some_and(|group| {
                    group.entry_generation == deployment.generation && engine.in_play(group)
                }) {
                    continue;
                }
                engine.instance_mut(&id)?.consultant_deployment = None;
                engine.move_zone(&id, ZoneName::Outside)?;
                for attached in engine.attached_descendants(&id)? {
                    engine.move_zone(&attached, ZoneName::Discard)?;
                }
                let card = engine.instance_mut(&id)?;
                card.face_down = true;
                card.stored_on_instance_id = Some(deployment.group_id.clone());
                card.attached_to = None;
                engine.instance_mut(&deployment.group_id)?.stored_instance_ids.push(id);
            }
            Ok(())
        })
    }
}

#[cfg(test)]
#[path = "conflict_order_tests.rs"]
mod conflict_order_tests;
