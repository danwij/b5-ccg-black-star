//! The previews of an event's play that read what its effect would change. Code is added here per
//! preview, in its own file, apart from `action_previews.rs`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    content::get_behavior,
    action_options::activated_of,
    activation_options::supported as supported_ability,
    helpers::{active_factions, controlled, faction, literal},
    opportunity::PowerRow,
    participation::number,
    sponsor_costs::Price,
};
use crate::model::{
    AbilityName, AgendaBehaviorAgendaRoundPolicy, CardInstance, ConflictState, EffectOp, ConflictStateStatus, JsNumber,
    ParticipationPolicies, ParticipationPolicyKind, PendingChoiceVisibility, PhaseName,
    PremonitionReplaysResumeStackType, SupportOrOppose, TurnRuleKind, ZoneName, JsRecord,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

impl Engine {
    // ts: Engine.bestPublicParticipation
    pub(super) fn best_public_participation(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<f64> {
        if !self.calculate_participation(card, conflict, role, &card.controller_seat, None)? {
            return Ok(0.0);
        }
        self.eligible_public_participation_strength(card, conflict, role)
    }

    // ts: Engine.highestParticipationPreviews
    /// For Level the Playing Field: what each own target could gain in each initiated conflict if
    /// it used its highest ability there. `None` when the event is another or a hidden card is in
    /// play; otherwise one quote per gain.
    pub(crate) fn highest_participation_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected_target: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        if self.behavior(source)?.is_none_or(|b| b.id != "event.level-the-playing-field")
            || source.zone != ZoneName::Hand
            || source.controller_seat != actor
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let Some(event) = self.behavior(source)?.and_then(|b| b.event.clone()) else {
            return Ok(None);
        };
        let mut targets = Vec::new();
        for target in self.ordinary_event_targets(actor, source, &event)? {
            if target.controller_seat == actor
                && !target.rotated
                && !target.neutralized
                && selected_target.is_none_or(|id| id == target.id)
            {
                targets.push(target);
            }
        }
        if targets.is_empty() {
            return Ok(Some(Vec::new()));
        }
        // Participation queries are read-only; only this copy's policy list changes.
        let mut preview = self.clone();
        let mut quotes = Vec::new();
        let conflicts: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|c| !c.face_down && !c.multi_side && c.status == ConflictStateStatus::Initiated)
            .collect();
        for target in targets {
            for conflict in &conflicts {
                let read = |engine: &Engine| -> EngineResult<(f64, f64)> {
                    let card = engine.instance(&target.id)?;
                    Ok((
                        engine.best_public_participation(card, conflict, SupportOrOppose::Support)?,
                        engine.best_public_participation(card, conflict, SupportOrOppose::Oppose)?,
                    ))
                };
                let before = read(&preview)?;
                preview
                    .state
                    .participation_policies
                    .get_or_insert_default()
                    .push(ParticipationPolicies {
                        id: "policy-preview".to_owned(),
                        kind: ParticipationPolicyKind::Highest,
                        one_conflict: None,
                        card_action_id: None,
                        actor_seat: actor.to_owned(),
                        turn: preview.state.turn,
                        source_id: source.id.clone(),
                        target_id: Some(target.id.clone()),
                        generation: Some(target.entry_generation),
                        conflict_id: Some(conflict.id.clone()),
                        settled: None,
                        allowed_initiated_conflict_ids: None,
                    });
                let after = read(&preview);
                if let Some(policies) = preview.state.participation_policies.as_mut() {
                    policies.pop();
                }
                let after = after?;
                for (role, before, after) in [("support", before.0, after.0), ("oppose", before.1, after.1)] {
                    if after > before {
                        quotes.push(json!({
                            "sourceRef": source.id,
                            "rotatesSource": false,
                            "consumesSource": true,
                            "influenceCost": JsNumber(self.event_influence_cost(actor, source, Some(&target.id))?),
                            "targets": [{
                                "targetRef": target.id,
                                "ability": conflict.r#type,
                                "amount": JsNumber(after - before),
                                "conflicts": [{
                                    "conflictId": conflict.id,
                                    "role": role,
                                    "committed": false,
                                    "currentAbility": JsNumber(before),
                                    "sourceContribution": JsNumber(0.0),
                                }],
                            }],
                        }));
                    }
                }
            }
        }
        Ok(Some(quotes))
    }
}

impl Engine {
    // ts: Engine.supportAssetPreviews, for a group whose sustained boost targets half Psi
    /// What using the group would add, with every way to sponsor it. `None` when the card is
    /// another, or a hidden card is in play. An enhancement that snapshots an initiative ability
    /// is not translated.
    pub(crate) fn support_asset_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        host_id: Option<&str>,
        paid: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        let half = behavior
            .group
            .as_ref()
            .and_then(|group| group.activated.as_ref())
            .is_some_and(|activated| {
                activated.sustained_boost.as_ref().is_some_and(|boost| boost.target_half_psi.is_some())
            });
        let snapshot = behavior
            .enhancement
            .as_ref()
            .is_some_and(|enhancement| enhancement.initiative_ability_snapshot.is_some());
        if (!half && !snapshot) || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if !half {
            return self.snapshot_support_previews(actor, source, host_id, paid).map(Some);
        }
        let Some(activated) = behavior.group.as_ref().and_then(|group| group.activated.as_ref()) else {
            return Ok(None);
        };
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let mobilization = !self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .is_empty();
        let rotation_fee = |sponsor: &CardInstance| -> EngineResult<f64> {
            if self.named_sponsor_discount(sponsor, &definition)? != 0.0 || mobilization {
                Ok(0.0)
            } else {
                self.host_rotate_influence_cost(sponsor)
            }
        };
        // The group as it would stand in play, readied and face up.
        let mut probe = self.clone();
        {
            let virtual_card = probe.instance_mut(&source.id)?;
            virtual_card.zone = ZoneName::Support;
            virtual_card.face_down = false;
            virtual_card.rotated = false;
        }
        let virtual_card = probe.instance(&source.id)?;
        if !probe.shared_activation_available(actor, virtual_card, activated)? {
            return Ok(Some(Vec::new()));
        }
        let Some(development) = probe.ability_development_preview(actor, virtual_card, None)? else {
            return Ok(Some(Vec::new()));
        };
        // (price, sponsorRef, rotationRef)
        let mut prices: Vec<(f64, String, Option<String>)> = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, source)? {
            if !self.enhancement_sponsor_legal(source, sponsor)? {
                continue;
            }
            if let Price::Cost(price) =
                self.sponsor_instance_cost(seat, source, None, Some(&sponsor.id), 0.0)?
                && self.sponsor_affordable(seat, source, sponsor, Some(Price::Cost(price)))?
            {
                let named = self.named_sponsor_discount(sponsor, &definition)? != 0.0;
                prices.push((
                    self.sponsor_payable(seat, &definition, price)? + rotation_fee(sponsor)?,
                    sponsor.id.clone(),
                    (!named).then(|| sponsor.id.clone()),
                ));
            }
        }
        if let Price::Cost(price) = self.sponsor_instance_cost(seat, source, None, Some("faction"), 0.0)?
            && self.faction_may_sponsor(seat, source)?
            && self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)?
        {
            prices.push((self.sponsor_payable(seat, &definition, price)?, "faction".to_owned(), None));
        }
        let mut result = Vec::new();
        for target in development.get("targets").and_then(Value::as_array).into_iter().flatten() {
            for (price, sponsor_ref, rotation_ref) in &prices {
                let target_ref = target.get("targetRef").and_then(Value::as_str);
                let conflicts: Vec<Value> = target
                    .get("conflicts")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter(|c| {
                        c.get("committed").and_then(Value::as_bool) == Some(true)
                            || rotation_ref.as_deref() != target_ref
                    })
                    .cloned()
                    .collect();
                let mut narrowed = target.as_object().cloned().unwrap_or_default();
                narrowed.insert("conflicts".to_owned(), Value::Array(conflicts));
                let mut shown = development.as_object().cloned().unwrap_or_default();
                shown.insert("targets".to_owned(), json!([Value::Object(narrowed)]));
                let mut entry = Map::new();
                entry.insert("targetRef".to_owned(), target.get("targetRef").cloned().unwrap_or(Value::Null));
                entry.insert("influenceCost".to_owned(), json!(JsNumber(*price)));
                entry.insert("sponsorRef".to_owned(), json!(sponsor_ref));
                entry.insert("recurring".to_owned(), json!(true));
                entry.insert("development".to_owned(), Value::Object(shown));
                if let Some(rotation) = rotation_ref {
                    entry.insert("rotationRef".to_owned(), json!(rotation));
                }
                let entry = Value::Object(entry);
                result.push(entry);
            }
        }
        Ok(Some(result))
    }
}

impl Engine {
    // ts: Engine.supportAssetPreviews, the initiative ability snapshot branch
    fn snapshot_support_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        host_id: Option<&str>,
        paid: bool,
    ) -> EngineResult<Vec<Value>> {
        let spec = self
            .behavior(source)?
            .and_then(|behavior| behavior.enhancement.as_ref().and_then(|e| e.initiative_ability_snapshot.clone()))
            .ok_or(EngineError::Invariant("supportAssetPreviews: the snapshot"))?;
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let mobilization = !self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .is_empty();
        let rotation_fee = |sponsor: &CardInstance| -> EngineResult<f64> {
            if self.named_sponsor_discount(sponsor, &definition)? != 0.0 || mobilization {
                Ok(0.0)
            } else {
                self.host_rotate_influence_cost(sponsor)
            }
        };
        let mut hosts = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && !card.face_down
                && !card.neutralized
                && host_id.is_none_or(|id| card.id == id)
                && self.enhancement_attachment_legal(source, card)?
            {
                hosts.push(card);
            }
        }
        let mut result = Vec::new();
        for host in hosts {
            let mut probe = self.clone();
            {
                let copy = probe.instance_mut(&source.id)?;
                copy.zone = ZoneName::Support;
                copy.face_down = false;
                copy.attached_to = Some(host.id.clone());
            }
            probe.refresh_ability_snapshot(&source.id)?;
            let host_definition = self.def(host)?;
            let after = probe.reader().current_ability(probe.instance(&host.id)?, host_definition.as_ref(), spec.ability)?;
            let before = self.reader().current_ability(host, host_definition.as_ref(), spec.ability)?;
            let target = self.development_target_with(source, host, spec.ability, (after - before).max(0.0), false)?;
            let development = json!({"sourceRef": source.id, "rotatesSource": false, "consumesSource": true,
                "influenceCost": 0, "targets": [target]});
            if paid {
                result.push(json!({"targetRef": host.id, "influenceCost": 0, "recurring": false,
                    "development": development}));
                continue;
            }
            let mut candidate = source.clone();
            candidate.sponsorship_host_id = Some(host.id.clone());
            for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                if !self.enhancement_sponsor_legal(&candidate, sponsor)? {
                    continue;
                }
                let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some(&sponsor.id), 0.0)?;
                let Price::Cost(cost) = price else { continue };
                if !self.sponsor_affordable(seat, &candidate, sponsor, Some(price))? {
                    continue;
                }
                let named = self.named_sponsor_discount(sponsor, &definition)? != 0.0;
                let mut shown = development.clone();
                if let Some(targets) = shown.get_mut("targets").and_then(Value::as_array_mut) {
                    for target in targets {
                        if let Some(conflicts) = target.get_mut("conflicts").and_then(Value::as_array_mut) {
                            conflicts.retain(|c| {
                                c.get("committed").and_then(Value::as_bool) == Some(true) || sponsor.id != host.id || named
                            });
                        }
                    }
                }
                let mut entry = Map::new();
                entry.insert("targetRef".to_owned(), json!(host.id));
                entry.insert("influenceCost".to_owned(), number(self.sponsor_payable(seat, &definition, cost)? + rotation_fee(sponsor)?)?);
                entry.insert("sponsorRef".to_owned(), json!(sponsor.id));
                if !named {
                    entry.insert("rotationRef".to_owned(), json!(sponsor.id));
                }
                entry.insert("recurring".to_owned(), json!(false));
                entry.insert("development".to_owned(), shown);
                result.push(Value::Object(entry));
            }
            let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some("faction"), 0.0)?;
            if self.faction_may_sponsor(seat, &candidate)?
                && let Price::Cost(cost) = price
                && self.sponsor_payable(seat, &definition, cost)? <= self.payment_spendable(seat)?
            {
                result.push(json!({"targetRef": host.id,
                    "influenceCost": number(self.sponsor_payable(seat, &definition, cost)?)?,
                    "sponsorRef": "faction", "recurring": false, "development": development}));
            }
        }
        Ok(result)
    }
}

/// What `replacementFollowupBranches` hands its callback for each settled world.
pub(crate) type FollowupEmit<'a> = dyn FnMut(&mut Engine, &[Value]) -> EngineResult<()> + 'a;

const PLANNING_BOUNDARY: &str = "replacement-planning-boundary";

impl Engine {
    // ts: `new Engine(..., cloneMatchData(state))` with `replacementPlanningActor = actor` and no pending
    /// A nested what-if world over a copy of this match.
    pub(crate) fn what_if_world(&self, actor: &str) -> Engine {
        let mut world = Engine::new(self.state.clone(), self.content.clone());
        world.context.planning_actor = Some(actor.to_owned());
        world.state.pending = None;
        world
    }

    // ts: Engine.opportunityNextTurn
    pub(crate) fn opportunity_next_turn(&self, actor: &str) -> EngineResult<Engine> {
        let mut next = self.what_if_world(actor);
        next.planned(|next| next.expire_end_of_turn())?;
        if next.state.pending.is_some() {
            return Err(EngineError::Rejected("Unknown end-turn continuation".to_owned()));
        }
        next.state.turn += 1;
        next.state.phase = PhaseName::Conflict;
        next.state.pending = None;
        for seat in &mut next.state.factions {
            seat.applied_influence = 0;
            seat.temporary_influence = 0;
            seat.conflict_declared = false;
            seat.extra_card_conflict_used = Some(false);
            seat.extra_card_conflicts_used = Some(0);
        }
        Ok(next)
    }

    // ts: Engine.opportunityPowerDelta
    pub(super) fn opportunity_power_delta(&self, before: &[PowerRow]) -> EngineResult<Vec<Value>> {
        let _reads = self.share_reads();
        let after = self.opportunity_power()?;
        before
            .iter()
            .map(|row| {
                let now = after
                    .iter()
                    .find(|entry| entry.seat_id == row.seat_id)
                    .ok_or(EngineError::Invariant("opportunityPowerDelta: a seat left the match"))?;
                Ok(json!({
                    "seatId": row.seat_id,
                    "before": number(row.power)?,
                    "after": number(now.power)?,
                    "blockedBefore": row.blocked,
                    "blockedAfter": now.blocked,
                }))
            })
            .collect()
    }

    // ts: Engine.opportunityRatingDelta
    pub(super) fn opportunity_rating_delta(&self, before: &[PowerRow]) -> EngineResult<Vec<Value>> {
        before
            .iter()
            .map(|row| {
                Ok(json!({
                    "seatId": row.seat_id,
                    "before": row.rating,
                    "after": faction(&self.state, &row.seat_id)?.influence_rating,
                }))
            })
            .collect()
    }

    /// `applied - temporary` influence: what `actor` has paid this turn.
    pub(crate) fn paid_influence(&self, actor: &str) -> EngineResult<i64> {
        let seat = faction(&self.state, actor)?;
        Ok(seat.applied_influence - seat.temporary_influence)
    }

    // ts: Engine.replacementFollowupBranches
    /// Settles this world's native follow-ups for `actor`: `emit` sees each world that reaches the
    /// planning boundary. A rejected branch has no positive quote and is dropped, as TypeScript's
    /// `catch`; an untranslated path still fails the read.
    pub(crate) fn replacement_followup_branches(
        &mut self,
        actor: &str,
        limit: i64,
        emit: &mut FollowupEmit<'_>,
    ) -> EngineResult<()> {
        let mut visited = 0;
        self.followup_walk(actor, limit, Vec::new(), &mut visited, emit)
    }

    fn followup_walk(
        &mut self,
        actor: &str,
        quota: i64,
        steps: Vec<Value>,
        visited: &mut usize,
        emit: &mut FollowupEmit<'_>,
    ) -> EngineResult<()> {
        *visited += 1;
        if quota < 1 || *visited > 64 || steps.len() > 8 {
            return Ok(());
        }
        self.context.planning_actor = Some(actor.to_owned());
        // A sponsored entry may have a deferred native action after its response window.
        if self.state.pending.is_none()
            && let Some(next) = self.state.resume_stack.last().cloned()
        {
            if next.r#type != PremonitionReplaysResumeStackType::AfterAction || next.actor != actor {
                return Ok(());
            }
            self.state.resume_stack.pop();
            self.after_action(actor, next.substantive)?;
        }
        if self.state.pending.is_none() {
            self.state.pending = Some(serde_json::from_value(json!({
                "decisionId": "replacement-planning", "chooserSeat": actor, "kind": "list",
                "optional": false, "visibility": "chooser", "prompt": "Planning boundary",
                "publicPrompt": "Planning boundary", "options": [], "min": 1, "max": 1,
                "resume": { "flow": PLANNING_BOUNDARY },
            })).map_err(|error| EngineError::Unrepresentable(format!("a planning boundary: {error}")))?);
        }
        self.pump()?;
        let Some(pending) = self.state.pending.clone() else {
            return Ok(());
        };
        let flow = pending.flow().unwrap_or("");
        if flow == PLANNING_BOUNDARY {
            self.state.pending = None;
            if self.context.crossed_deck.get() {
                return Err(EngineError::Rejected("Replacement planning cannot cross an unknown deck boundary.".to_owned()));
            }
            return emit(self, &steps);
        }
        // A redacted public world can traverse a response with only its native decline.
        if flow == "response"
            && pending.visibility == PendingChoiceVisibility::Public
            && pending.options.len() == 1
            && pending.options.first().is_some_and(|option| option.id == "decline")
        {
            self.state.pending = None;
            let seat = pending.chooser_seat.clone();
            let walked = self.resolve_option(&seat, pending, &["decline".to_owned()]).and_then(|()| {
                let mut next = steps.clone();
                next.push(json!({"flow": "response", "optionId": "decline", "influenceCost": 0}));
                self.followup_walk(actor, quota, next, visited, emit)
            });
            return dropped(walked);
        }
        if pending.chooser_seat != actor
            || !matches!(flow, "entry-mark-purge" | "zathras-replacement-return" | "zathras-entry-transfer" | "chaos")
        {
            return Ok(());
        }
        let taken = usize::try_from(quota).unwrap_or(usize::MAX).min(pending.options.len());
        let share = quota.checked_div(i64::try_from(taken).unwrap_or(1)).unwrap_or(1).max(1);
        for (index, option) in pending.options.iter().take(taken).enumerate() {
            let mut copy;
            let child: &mut Engine = if index + 1 == taken {
                self
            } else {
                copy = self.what_if_world(actor);
                &mut copy
            };
            child.context.planning_actor = Some(actor.to_owned());
            let choice = pending.clone();
            let before = child.paid_influence(actor)?;
            child.state.pending = None;
            let walked = child.planned(|child| child.resolve_option(actor, choice, std::slice::from_ref(&option.id))).and_then(|()| {
                let cost = (child.paid_influence(actor)? - before).max(0);
                let mut next = steps.clone();
                next.push(json!({"flow": flow, "optionId": option.id, "influenceCost": cost}));
                child.followup_walk(actor, share, next, visited, emit)
            });
            dropped(walked)?;
        }
        Ok(())
    }
}

/// A TypeScript `catch {}` around one branch: a rejection ends the branch, anything else fails.
fn dropped(result: EngineResult<()>) -> EngineResult<()> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(()),
        other => other,
    }
}

fn caught_row(result: EngineResult<Option<Value>>) -> EngineResult<Option<Value>> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(None),
        other => other,
    }
}

fn reward_op_known(op: &str, simple: bool) -> bool {
    if simple {
        matches!(op, "gainInfluence" | "powerBonus" | "transferInfluence" | "transferInfluenceFromTarget")
    } else {
        matches!(
            op,
            "transferInfluence" | "transferInfluenceFromTarget" | "gainInfluence" | "powerBonus"
                | "purgeFactionMark" | "turnRule"
        )
    }
}

fn strength_of(strength: &Value, key: &str) -> f64 {
    strength.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn option_strength(options: &[(Value, String)], prefix: &str) -> f64 {
    options
        .iter()
        .filter(|(option, _)| option.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with(prefix)))
        .map(|(option, _)| option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0))
        .sum()
}

impl Engine {
    // ts: Engine.knownTransferOpportunities, without a war agenda (that is a named stop at the callers)
    pub(crate) fn known_transfer_opportunities(
        &self,
        observer: &str,
        transfers_only: bool,
        public_actions: bool,
    ) -> EngineResult<Vec<Value>> {
        self.known_transfer_opportunities_with(observer, TransferQuery {
            transfers_only,
            public_actions,
            war_agenda: false,
            potential_contest: true,
            committed_only: false,
        })
    }

    // ts: Engine.knownTransferOpportunities
    pub(crate) fn known_transfer_opportunities_with(
        &self,
        observer: &str,
        query: TransferQuery,
    ) -> EngineResult<Vec<Value>> {
        let public_actions = query.public_actions;
        if self.context.planning_actor.is_none() {
            return Err(EngineError::Rejected("Opportunity queries require a redacted planning world.".to_owned()));
        }
        let baseline = self.opportunity_power()?;
        let mut out = Vec::new();
        for conflict in self
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && !c.face_down
                    && !c.multi_side
                    && (c.declaration_blanked_at_reveal != Some(true) || query.war_agenda && c.war)
            })
            .take(8)
        {
            if let Some(row) = caught_row(self.transfer_conflict_row(observer, conflict, query, &baseline))? {
                out.push(row);
            }
        }
        if public_actions {
            for seat in active_factions(&self.state) {
                let mut movable = Vec::new();
                for card in controlled(&self.state.instances, &seat.seat_id) {
                    if self.can_transfer_to_babylon(&seat.seat_id, card)? {
                        movable.push(card.id.clone());
                    }
                }
                for source in movable.into_iter().take(4) {
                    let id = format!("babylon-transfer:{source}");
                    let row = caught_row((|| {
                        let mut q = self.what_if_world(&seat.seat_id);
                        q.planned(|q| q.resolve_action(&seat.seat_id, &id))?;
                        if q.state.pending.is_some() {
                            return Ok(None);
                        }
                        Ok(Some(json!({"id": id, "seatId": seat.seat_id, "influenceCost": 0, "margin": 1,
                            "requiredMargin": 1, "power": q.opportunity_power_delta(&baseline)?,
                            "rating": q.opportunity_rating_delta(&baseline)?})))
                    })())?;
                    out.extend(row);
                }
            }
            for seat in active_factions(&self.state) {
                let mut sources = Vec::new();
                for card in self.state.instances.values() {
                    if self.zone_seat(card) != seat.seat_id || card.zone != ZoneName::Hand {
                        continue;
                    }
                    let transfers = self.behavior(card)?.is_some_and(|behavior| {
                        behavior.event.as_ref().is_some_and(|event| {
                            !event.ops.is_empty()
                                && event.ops.iter().all(|op| matches!(op.op(), "transferInfluence" | "transferInfluenceFromTarget"))
                        })
                    });
                    if transfers {
                        sources.push(card.id.clone());
                    }
                }
                for source in sources.into_iter().take(4) {
                    for target in active_factions(&self.state).filter(|f| f.seat_id != seat.seat_id) {
                        dropped((|| {
                            let mut q = self.what_if_world(&seat.seat_id);
                            q.state.cursor = q
                                .turn_order()
                                .iter()
                                .position(|id| *id == seat.seat_id)
                                .map_or(-1, |index| i64::try_from(index).unwrap_or(-1));
                            let spent = q.paid_influence(&seat.seat_id)?;
                            q.planned(|q| q.finish_play(&seat.seat_id, &source, Some(&target.seat_id)))?;
                            q.replacement_followup_branches(&seat.seat_id, 1, &mut |done, _| {
                                out.push(json!({"id": format!("{source}|{}", target.seat_id), "seatId": seat.seat_id,
                                    "influenceCost": (done.paid_influence(&seat.seat_id)? - spent).max(0),
                                    "margin": 1, "requiredMargin": 1,
                                    "power": done.opportunity_power_delta(&baseline)?,
                                    "rating": done.opportunity_rating_delta(&baseline)?}));
                                Ok(())
                            })
                        })())?;
                    }
                }
            }
        }
        Ok(out)
    }

    /// One initiated conflict's known reward; `None` where TypeScript `continue`s.
    fn transfer_conflict_row(
        &self,
        observer: &str,
        conflict: &ConflictState,
        query: TransferQuery,
        baseline: &[PowerRow],
    ) -> EngineResult<Option<Value>> {
        let initiator = conflict.initiator_seat.as_str();
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let rule = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref());
        let blanked = conflict.declaration_blanked_at_reveal == Some(true);
        let ops: Vec<EffectOp> = if blanked { Vec::new() } else { rule.and_then(|rule| rule.on_win.clone()).unwrap_or_default() };
        let mut war_agenda_held = false;
        for agenda in controlled(&self.state.instances, initiator).filter(|c| c.zone == ZoneName::Agenda) {
            war_agenda_held |= self.behavior(agenda)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|a| a.war_win_margin_influence.is_some() || a.total_war == Some(true))
            });
        }
        if (ops.is_empty() && !(query.war_agenda && conflict.war && war_agenda_held))
            || (query.transfers_only
                && !ops.iter().any(|op| matches!(op.op(), "transferInfluence" | "transferInfluenceFromTarget")))
            || !ops.iter().all(|op| reward_op_known(op.op(), false))
        {
            return Ok(None);
        }
        let mut q = self.what_if_world(observer);
        let source = conflict
            .card_instance_id
            .as_deref()
            .filter(|id| q.state.instances.contains_key(*id))
            .map(str::to_owned);
        if source.is_none() && !ops.is_empty() {
            return Ok(None);
        }
        let Some(mut strength) = q.public_conflict_strength(q.conflict(&conflict.id)?)? else {
            return Ok(None);
        };
        let rule_keys_known = match rule {
            Some(rule) => serde_json::to_value(rule)
                .map_err(|error| EngineError::Unrepresentable(format!("a conflict rule: {error}")))?
                .as_object()
                .is_some_and(|map| {
                    map.iter().filter(|(_, v)| !v.is_null()).all(|(key, _)| {
                        matches!(key.as_str(), "conflictType" | "resolveFirst" | "rewardMargin" | "multiSide" | "war"
                            | "automaticOpposition" | "onWin" | "forbidSustainIfWon")
                    })
                }),
            None => false,
        };
        let simple = !conflict.war
            && rule_keys_known
            && !ops.is_empty()
            && ops.iter().all(|op| reward_op_known(op.op(), true));
        let current_margin = simple
            .then(|| strength_of(&strength, "support") - strength_of(&strength, "opposition"));
        let mut supported = false;
        if query.war_agenda && !query.committed_only {
            let agendas: Vec<String> = controlled(&q.state.instances, initiator)
                .filter(|c| c.zone == ZoneName::Agenda)
                .map(|c| c.id.clone())
                .collect();
            for agenda_id in agendas {
                let agenda = q.instance(&agenda_id)?.clone();
                let behavior = q.behavior(&agenda)?;
                let Some(activation) = behavior.as_ref().and_then(|b| activated_of(b))
                    .filter(|a| a.fixed_reward_support.is_some())
                else {
                    continue;
                };
                if !q.shared_activation_available(initiator, &agenda, activation)?
                    || !q.activation_target_legal(initiator, &agenda, supported_ability(activation)?, None, Some(&conflict.id))?
                {
                    continue;
                }
                q.planned(|q| q.finish_activate(initiator, &agenda_id, Some(&conflict.id), activation, None))?;
                let mut settled: Option<Engine> = None;
                q.replacement_followup_branches(initiator, 1, &mut |done, _| {
                    settled = Some(done.clone());
                    Ok(())
                })?;
                q = settled.ok_or_else(|| EngineError::Rejected("Unsupported agenda support continuation".to_owned()))?;
                supported = true;
            }
        }
        let live = q.conflict(&conflict.id)?.clone();
        if supported {
            let Some(current) = q.public_conflict_strength(&live)? else {
                return Ok(None);
            };
            strength = current;
        }
        let (capacity, rivals) = if query.committed_only {
            (0.0, Vec::new())
        } else {
            let capacity = option_strength(&q.participation_options(initiator, conflict)?, "support:");
            let mut rivals = Vec::new();
            for rival in active_factions(&q.state).filter(|f| f.seat_id != initiator) {
                let options: Vec<(Value, String)> = q
                    .participation_options(&rival.seat_id, conflict)?
                    .into_iter()
                    .filter(|(o, _)| o.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with("oppose:")))
                    .collect();
                rivals.push((rival.seat_id.clone(), options));
            }
            (capacity, rivals)
        };
        let opposition = rivals.iter().map(|(_, options)| option_strength(options, "oppose:")).fold(0.0_f64, f64::max);
        let mut potential = query.war_agenda
            && query.potential_contest
            && conflict.war
            && !q.conflict_is_contested(&live, q.conflict_opposing_participants(&live)?)?;
        if potential {
            let mut total_war = false;
            for agenda in controlled(&q.state.instances, initiator).filter(|c| c.zone == ZoneName::Agenda && !c.face_down) {
                total_war |= !q.host_text_blanked(agenda)?
                    && q.behavior(agenda)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.total_war == Some(true)));
            }
            potential = total_war;
        }
        let opposing = if potential {
            let mut best: Option<(String, Value)> = None;
            for (seat, options) in &rivals {
                for (option, _) in options {
                    let value = option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0);
                    let current = best.as_ref()
                        .map_or(f64::NEG_INFINITY, |(_, o)| o.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0));
                    if best.is_none() || value > current {
                        best = Some((seat.clone(), option.clone()));
                    }
                }
            }
            best
        } else {
            None
        };
        let mut contested: Option<Value> = None;
        if let Some((seat, option)) = &opposing {
            let mut branch = q.what_if_world(observer);
            let id = option.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
            branch.planned(|branch| branch.participate(seat, &id))?;
            branch.replacement_followup_branches(seat, 1, &mut |done, _| {
                let rows = done.known_transfer_opportunities_with(observer, TransferQuery {
                    transfers_only: false,
                    public_actions: false,
                    war_agenda: true,
                    potential_contest: false,
                    committed_only: false,
                })?;
                if let Some(row) = rows.into_iter().find(|row| row.get("id").and_then(Value::as_str) == Some(conflict.id.as_str())) {
                    contested = Some(json!({"probability": 0.5, "margin": row.get("margin"),
                        "requiredMargin": row.get("requiredMargin"), "power": row.get("power"), "rating": row.get("rating")}));
                }
                Ok(())
            })?;
        }
        q.context.conflict_reward_context_id = Some(conflict.id.clone());
        if let Some(source) = &source
            && !ops.is_empty()
        {
            let target = conflict
                .target_card_id
                .clone()
                .or_else(|| conflict.target_faction_seat.clone())
                .unwrap_or_else(|| observer.to_owned());
            q.planned(|q| q.apply_ops(initiator, source, &ops, &[target]))?;
        }
        if q.state.pending.is_some() {
            return Ok(None);
        }
        let (support, opposition_now, required) = (
            strength_of(&strength, "support"),
            strength_of(&strength, "opposition"),
            strength_of(&strength, "requiredMargin"),
        );
        if query.war_agenda {
            let forecast_support = support + capacity;
            let forecast_opposition = opposition_now + (opposition * 0.5).ceil();
            {
                let forecast = q.conflict_mut(&conflict.id)?;
                forecast.support = js_int(forecast_support, "a forecast support")?;
                forecast.opposition = js_int(forecast_opposition, "a forecast opposition")?;
            }
            let snapshot = q.conflict(&conflict.id)?.clone();
            let contested_now = q.conflict_is_contested(&snapshot, q.conflict_opposing_participants(&snapshot)?)?;
            {
                let forecast = q.conflict_mut(&conflict.id)?;
                forecast.contested = Some(contested_now);
                forecast.won = Some(forecast_support > forecast_opposition);
            }
            q.apply_war_agenda_rewards(&conflict.id)?;
            if q.state.pending.is_some() {
                return Ok(None);
            }
        }
        let margin = support - opposition_now + capacity - (opposition * 0.5).ceil();
        let mut row = Map::new();
        row.insert("id".to_owned(), json!(conflict.id));
        row.insert("seatId".to_owned(), json!(conflict.initiator_seat));
        row.insert("influenceCost".to_owned(), json!(0));
        row.insert("margin".to_owned(), number(margin)?);
        row.insert("requiredMargin".to_owned(), number(required)?);
        row.insert("power".to_owned(), json!(q.opportunity_power_delta(baseline)?));
        row.insert("rating".to_owned(), json!(q.opportunity_rating_delta(baseline)?));
        if let Some(contested) = contested {
            row.insert("contested".to_owned(), contested);
        }
        if let Some(current) = current_margin {
            row.insert("currentMargin".to_owned(), number(current)?);
        }
        Ok(Some(Value::Object(row)))
    }

    // ts: Engine.applyWarAgendaRewards and Engine.applyWarFootingRewards, for a forecast conflict
    pub(crate) fn apply_war_agenda_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?.clone();
        let won = conflict.war && conflict.won == Some(true);
        let agendas: Vec<String> = controlled(&self.state.instances, &conflict.initiator_seat)
            .filter(|c| c.zone == ZoneName::Agenda)
            .map(|c| c.id.clone())
            .collect();
        let context = self.context.conflict_reward_context_id.take();
        let result = (|| -> EngineResult<()> {
            if won && conflict.contested == Some(true) {
                let mut total_war = None;
                for agenda_id in &agendas {
                    let agenda = self.instance(agenda_id)?;
                    if !agenda.face_down
                        && !self.host_text_blanked(agenda)?
                        && self.behavior(agenda)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.total_war == Some(true)))
                    {
                        total_war = Some(agenda_id.clone());
                        break;
                    }
                }
                if let Some(agenda) = total_war {
                    self.apply_ops(&conflict.initiator_seat, &agenda, &[literal(json!({"op": "gainInfluence", "amount": 1}))?], &[])?;
                    let target = conflict.target_faction_seat.clone().or_else(|| {
                        conflict.target_location_id.as_ref().or(conflict.target_card_id.as_ref())
                            .and_then(|card| self.state.instances.get(card))
                            .map(|card| card.controller_seat.clone())
                    });
                    let targets: Vec<String> = match target {
                        Some(target) => vec![target],
                        None => active_factions(&self.state)
                            .filter(|seat| conflict.target_race.as_deref() == Some(seat.race.as_str()))
                            .map(|seat| seat.seat_id.clone())
                            .collect(),
                    };
                    for seat in targets {
                        self.apply_ops(&seat, &agenda, &[literal(json!({"op": "loseInfluence", "amount": 1}))?], &[])?;
                    }
                }
            }
            Ok(())
        })();
        self.context.conflict_reward_context_id = context;
        result?;
        if won {
            for agenda_id in &agendas {
                let agenda = self.instance(agenda_id)?;
                if agenda.face_down || self.host_text_blanked(agenda)? {
                    continue;
                }
                let grant = self.behavior(agenda)?.and_then(|b| b.agenda.as_ref().and_then(|a| a.war_win_margin_influence.clone()));
                let current = self.conflict(id)?;
                if let Some(grant) = grant
                    && (current.support - current.opposition) as f64 >= grant.minimum.0
                {
                    let context = self.context.conflict_reward_context_id.take();
                    let result = self.apply_ops(
                        &conflict.initiator_seat, agenda_id,
                        &[literal(json!({"op": "gainInfluence", "amount": number(grant.amount.0)?}))?], &[],
                    );
                    self.context.conflict_reward_context_id = context;
                    result?;
                }
            }
        }
        Ok(())
    }
}

/// Which rows `knownTransferOpportunities` reads, as its optional parameters.
#[derive(Debug, Clone, Copy)]
pub(crate) struct TransferQuery {
    pub(crate) transfers_only: bool,
    pub(crate) public_actions: bool,
    pub(crate) war_agenda: bool,
    pub(crate) potential_contest: bool,
    pub(crate) committed_only: bool,
}

/// `knownConflictOpportunities`' optional filters: one source's declarations, a leader's lead
/// action before the reward (`characterRef`, `fleetRef`), and only simple conflict rules.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ConflictFilter<'a> {
    pub(crate) only_source: Option<&'a str>,
    pub(crate) leader: Option<(&'a str, &'a str)>,
    pub(crate) ability_only: bool,
}

/// A war-agenda row quoted from before the lead action: `power` and `rating` take their `before`
/// values from `before`.
fn lead_quote(fields: &mut Map<String, Value>, before: &[PowerRow]) -> EngineResult<()> {
    let row_of = |seat: Option<&str>| {
        before.iter().find(|row| Some(row.seat_id.as_str()) == seat)
            .ok_or(EngineError::Invariant("a lead quote: a seat left the match"))
    };
    for entry in fields.get_mut("power").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(entry) = entry.as_object_mut() else { continue };
        let row = row_of(entry.get("seatId").and_then(Value::as_str))?;
        entry.insert("before".to_owned(), json!(number(row.power)?));
        entry.insert("blockedBefore".to_owned(), json!(row.blocked));
    }
    for entry in fields.get_mut("rating").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(entry) = entry.as_object_mut() else { continue };
        let row = row_of(entry.get("seatId").and_then(Value::as_str))?;
        entry.insert("before".to_owned(), json!(row.rating));
    }
    Ok(())
}

/// A forecast strength stored into the conflict's integer field.
fn js_int(value: f64, what: &str) -> EngineResult<i64> {
    super::helpers::safe_integer(value, what)
}

impl Engine {
    // ts: Engine.knownConflictOpportunities, without a leader, source filter or ability filter;
    // `war_agenda` reads each seat's own rows with itself as the observer
    pub(crate) fn known_conflict_opportunities(
        &self,
        seats: &[String],
        limit: usize,
        war_agenda: bool,
    ) -> EngineResult<Vec<Value>> {
        self.known_conflict_opportunities_with(seats, limit, war_agenda, ConflictFilter::default())
    }

    // ts: Engine.knownConflictOpportunities
    pub(crate) fn known_conflict_opportunities_with(
        &self,
        seats: &[String],
        limit: usize,
        war_agenda: bool,
        filter: ConflictFilter<'_>,
    ) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty() {
            return Ok(out);
        }
        for actor in seats {
            let mut initial = self.what_if_world(actor);
            initial.state.cursor = initial
                .turn_order()
                .iter()
                .position(|id| id == actor)
                .map_or(-1, |index| i64::try_from(index).unwrap_or(-1));
            initial.planned(|initial| initial.prompt_conflict())?;
            let options: Vec<String> = match initial.state.pending.as_ref() {
                Some(offered) if offered.chooser_seat == *actor => offered
                    .options
                    .iter()
                    .filter(|o| o.id.starts_with("declare:") || o.id.starts_with("declare-printed:"))
                    .filter(|o| filter.only_source.is_none_or(|only| {
                        o.id == format!("declare:{only}") || o.id.starts_with(&format!("declare-printed:{only}:"))
                    }))
                    .map(|o| o.id.clone())
                    .collect(),
                _ => Vec::new(),
            };
            for option in options.into_iter().take(limit) {
                if let Some(row) = caught_row(Self::declared_conflict_row(&initial, actor, &option, war_agenda, filter))? {
                    out.push(row);
                }
            }
        }
        Ok(out)
    }

    fn submit_single(q: &mut Engine, actor: &str, option: &str) -> EngineResult<bool> {
        let decision = q
            .state
            .pending
            .as_ref()
            .ok_or(EngineError::Invariant("a declaration preview: no pending choice"))?
            .decision_id
            .clone();
        let mut args = JsRecord::new();
        for (key, value) in [("decisionId", json!(decision)), ("optionIds", json!([option]))] {
            args.insert(key.to_owned(), value)
                .map_err(|_| EngineError::Invariant("a choice argument key"))?;
        }
        Ok(q.planned(|q| q.submit_choice(actor, &args))?.is_some())
    }

    fn declared_conflict_row(
        initial: &Engine, actor: &str, option: &str, war_agenda: bool, filter: ConflictFilter<'_>,
    ) -> EngineResult<Option<Value>> {
        let mut q = initial.what_if_world(actor);
        q.state.pending = initial.state.pending.clone();
        q.context.opportunity_declaration_boundary = Some(actor.to_owned());
        let ids: BTreeSet<String> = q.state.conflicts.iter().map(|c| c.id.clone()).collect();
        let spent = q.paid_influence(actor)?;
        if Self::submit_single(&mut q, actor, option)? {
            return Ok(None);
        }
        for _ in 0..4 {
            if q.state.conflicts.iter().any(|c| !ids.contains(&c.id)) {
                break;
            }
            let Some(pending) = q.state.pending.clone().filter(|p| p.chooser_seat == actor) else {
                break;
            };
            let Some(first) = pending.options.first() else { break };
            if !pending.flow().unwrap_or("").contains("conflict-target") || pending.min != 1 || pending.max != 1 {
                break;
            }
            if Self::submit_single(&mut q, actor, &first.id)? {
                break;
            }
        }
        let Some(found) = q
            .state
            .conflicts
            .iter()
            .find(|c| !ids.contains(&c.id) && c.initiator_seat == actor)
            .cloned()
        else {
            return Ok(None);
        };
        if found.multi_side {
            return Ok(None);
        }
        let behavior = get_behavior(Some(&found.behavior_id))?;
        let rule = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        if filter.ability_only {
            let simple = match rule {
                Some(rule) => serde_json::to_value(rule)
                    .map_err(|error| EngineError::Unrepresentable(format!("a conflict rule: {error}")))?
                    .as_object()
                    .is_some_and(|map| map.iter().filter(|(_, v)| !v.is_null()).all(|(key, _)| {
                        matches!(key.as_str(), "conflictType" | "resolveFirst" | "rewardMargin" | "multiSide" | "war"
                            | "automaticOpposition" | "onWin" | "forbidSustainIfWon" | "discardUnlessConverted"
                            | "targetFaction" | "requireFactionMarks")
                    })),
                None => false,
            };
            if !simple {
                return Ok(None);
            }
        }
        let ops: Vec<EffectOp> = rule.and_then(|rule| rule.on_win.clone()).unwrap_or_default();
        if (ops.is_empty() && !(war_agenda && found.war)) || !ops.iter().all(|op| reward_op_known(op.op(), false)) {
            return Ok(None);
        }
        let turn = q.state.turn;
        let was_declared = found.status == ConflictStateStatus::Declared;
        if let Some(live) = q.state.conflicts.iter_mut().find(|c| c.id == found.id) {
            live.status = ConflictStateStatus::Initiated;
            live.face_down = false;
            live.initiated_turn = Some(turn);
        }
        if was_declared {
            q.determine_declaration_conflict(&found.id)?;
            q.apply_initiation_support(&found.id)?;
        }
        let source_id = match found.card_instance_id.as_deref().filter(|id| !id.is_empty()) {
            Some(id) => id.to_owned(),
            None => option.split(':').nth(1).unwrap_or_default().to_owned(),
        };
        let Some(source) = q.state.instances.get_mut(&source_id) else {
            return Ok(None);
        };
        source.face_down = false;
        let live = q.conflict(&found.id)?.clone();
        if live.declaration_blanked_at_reveal == Some(true) || live.multi_side || q.state.pending.is_some() {
            return Ok(None);
        }
        let influence_cost = (q.paid_influence(actor)? - spent).max(0);
        q.state.phase = PhaseName::Action;
        q.state.pending = None;
        let mut lead_before = None;
        if let Some((character, fleet)) = filter.leader {
            q.state.substep = "actions".to_owned();
            let action = format!("lead:{character}:{fleet}");
            let Some(host) = q.state.instances.get(character) else { return Ok(None) };
            if q.host_rotate_influence_cost(host)? > 0.0
                || !q.action_options(actor)?.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(action.as_str()))
            {
                return Ok(None);
            }
            lead_before = Some(q.opportunity_power()?);
            let assets: Vec<(String, i64, i64, bool)> = controlled(&q.state.instances, actor)
                .filter(|card| q.in_play(card))
                .map(|card| (card.id.clone(), card.normal_damage, card.severe_damage, card.neutralized))
                .collect();
            q.planned(|q| q.resolve_action(actor, &action))?;
            if q.state.pending.is_some()
                || !q.state.resume_stack.is_empty()
                || assets.iter().any(|(id, damage, severe, neutralized)| {
                    q.state.instances.get(id).is_none_or(|card| {
                        !q.in_play(card) || card.normal_damage > *damage || card.severe_damage > *severe
                            || !neutralized && card.neutralized
                    })
                })
            {
                return Ok(None);
            }
        }
        if war_agenda {
            let row = q
                .known_transfers_with_war_agenda(actor)?
                .into_iter()
                .find(|row| row.get("id").and_then(Value::as_str) == Some(found.id.as_str()));
            let Some(mut row) = row else { return Ok(None) };
            if let Some(fields) = row.as_object_mut() {
                fields.insert("id".to_owned(), json!(option));
                fields.insert("influenceCost".to_owned(), json!(influence_cost));
                fields.insert("future".to_owned(), json!(true));
                if let Some(before) = &lead_before {
                    lead_quote(fields, before)?;
                }
            }
            return Ok(Some(row));
        }
        let Some(strength) = q.public_conflict_strength(&live)? else {
            return Ok(None);
        };
        let own = option_strength(&q.participation_options(actor, &live)?, "support:");
        let mut opposition = 0.0_f64;
        for rival in active_factions(&q.state).filter(|f| f.seat_id != actor) {
            opposition = opposition.max(option_strength(&q.participation_options(&rival.seat_id, &live)?, "oppose:"));
        }
        let before = q.opportunity_power()?;
        q.context.conflict_reward_context_id = Some(live.id.clone());
        let target = live
            .target_card_id
            .clone()
            .or_else(|| live.target_faction_seat.clone())
            .unwrap_or_else(|| actor.to_owned());
        q.planned(|q| q.apply_ops(actor, &source_id, &ops, &[target]))?;
        if q.state.pending.is_some() {
            return Ok(None);
        }
        let margin = strength_of(&strength, "support") - strength_of(&strength, "opposition") + own
            - (opposition * 0.5).ceil();
        Ok(Some(json!({
            "id": option, "seatId": actor, "influenceCost": influence_cost,
            "margin": number(margin)?, "requiredMargin": number(strength_of(&strength, "requiredMargin"))?,
            "power": q.opportunity_power_delta(&before)?, "rating": q.opportunity_rating_delta(&before)?,
            "future": true,
        })))
    }

    // ts: Engine.publicEventResponsePreview
    fn public_play_response_preview(
        &self,
        actor: &str,
        world: Engine,
        measure: &mut dyn FnMut(&mut Engine) -> EngineResult<Option<Value>>,
    ) -> EngineResult<Option<Value>> {
        let combine = |responses: Value, options: &[Value]| {
            let kind = options
                .first()
                .and_then(|first| first.get("quote"))
                .and_then(|quote| quote.get("kind"))
                .cloned()
                .unwrap_or(Value::Null);
            json!({"kind": kind, "influenceCost": 0, "before": [], "cases": [], "responses": responses})
        };
        let nodes = std::cell::Cell::new(0);
        self.public_play_response_walk(actor, world, &nodes, measure, &combine)
    }

    // ts: Engine.publicPlayResponsePreview
    /// `combine` gets the `responses` object and its options; `nodes` is the shared budget.
    pub(crate) fn public_play_response_walk(
        &self,
        actor: &str,
        world: Engine,
        nodes: &std::cell::Cell<usize>,
        measure: &mut dyn FnMut(&mut Engine) -> EngineResult<Option<Value>>,
        combine: &dyn Fn(Value, &[Value]) -> Value,
    ) -> EngineResult<Option<Value>> {
        self.response_walk(actor, world, 0, nodes, measure, combine)
    }

    fn response_walk(
        &self,
        actor: &str,
        mut query: Engine,
        depth: usize,
        nodes: &std::cell::Cell<usize>,
        measure: &mut dyn FnMut(&mut Engine) -> EngineResult<Option<Value>>,
        combine: &dyn Fn(Value, &[Value]) -> Value,
    ) -> EngineResult<Option<Value>> {
        nodes.set(nodes.get() + 1);
        if nodes.get() > 64 || depth > 8 {
            return Ok(None);
        }
        let Some(pending) = query.state.pending.clone().filter(|p| p.flow() == Some("card-play-negation")) else {
            return measure(&mut query);
        };
        if pending.resume.get("stage").and_then(Value::as_str) != Some("select")
            || pending.options.is_empty()
            || pending.options.len() > 8
        {
            return Ok(None);
        }
        let Some(offers) = pending.resume.get("offers").and_then(Value::as_array) else {
            return Ok(None);
        };
        for option in &pending.options {
            let live = option.id == "decline"
                || offers.iter().any(|offer| {
                    offer.get("id").and_then(Value::as_str) == Some(option.id.as_str())
                        && offer.get("sourceId").and_then(Value::as_str).and_then(|id| query.state.instances.get(id)).is_some_and(
                            |source| {
                                Some(source.entry_generation) == offer.get("generation").and_then(Value::as_i64)
                                    && query.in_play(source)
                                    && !source.face_down
                            },
                        )
                });
            if !live {
                return Ok(None);
            }
        }
        let mut options = Vec::new();
        for option in &pending.options {
            let mut child = query.what_if_world(actor);
            child.context.public_conscription_deck.clone_from(&query.context.public_conscription_deck);
            child.state.pending = None;
            let resolved = child.planned(|child| child.resolve_option(&pending.chooser_seat, pending.clone(), std::slice::from_ref(&option.id)));
            match resolved {
                Err(EngineError::Rejected(_)) => return Ok(None),
                other => other?,
            }
            let Some(quote) = self.response_walk(actor, child, depth + 1, nodes, measure, combine)? else {
                return Ok(None);
            };
            options.push(json!({"optionId": option.id, "quote": quote}));
        }
        let responses = json!({"chooserSeat": pending.chooser_seat, "options": options});
        Ok(Some(combine(responses, &options)))
    }

    // ts: Engine.eventOpportunityPreview, for Block Progress and News of Galactic Import
    pub(crate) fn event_opportunity_preview(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Value>> {
        if self.context.offers_only {
            return Ok(None);
        }
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let kind = match id.as_deref() {
            Some("event.conscription") => "conscription",
            Some("event.block-progress") => "block-transfers",
            Some("event.news-of-galactic-import") => "no-conflicts",
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        caught_row(self.measure_event_opportunity(actor, source, kind))
    }

    fn opportunity_after(&self, actor: &str, kind: &str) -> EngineResult<Vec<Value>> {
        if kind == "block-transfers" {
            self.known_transfer_opportunities(actor, true, true)
        } else {
            let seats: Vec<String> = active_factions(&self.state).map(|f| f.seat_id.clone()).collect();
            self.opportunity_next_turn(actor)?.known_conflict_opportunities(&seats, 4, false)
        }
    }

    /// The known conscription follow-ups: transfers and the seat's own next-turn conflicts.
    fn conscription_after(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut after = self.known_transfer_opportunities(actor, false, false)?;
        after.extend(self.opportunity_next_turn(actor)?.known_conflict_opportunities(&[actor.to_owned()], 2, false)?);
        Ok(after)
    }

    // ts: conscriptPlacementPreview (packages/engine-kernel/src/engine.ts:17029)
    /// The known follow-ups of placing the disclosed conscript on `target_id`.
    pub(crate) fn conscript_placement_preview(
        &self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        target_id: &str,
    ) -> EngineResult<Option<Value>> {
        if pending.flow() != Some("conscript-entry")
            || pending.chooser_seat != actor
            || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let Some(revealed) = pending.resume.get("cardId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else {
            return Ok(None);
        };
        caught_row(self.measure_conscript_placement(actor, pending, &revealed.definition_id, target_id))
    }

    fn measure_conscript_placement(
        &self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        definition_id: &str,
        target_id: &str,
    ) -> EngineResult<Option<Value>> {
        let mut q = self.planning_world(actor)?;
        q.context.public_conscription_deck = Some(actor.to_owned());
        let power = q.opportunity_power()?;
        let unrest = faction(&q.state, actor)?.unrest;
        let before = q.conscription_after(actor)?;
        // The chooser has seen this identity in the entry prompt; no other card or deck order enters.
        let card = q.make_instance(actor, definition_id, ZoneName::Deck)?;
        q.state
            .deck_order
            .insert(actor.to_owned(), vec![card.clone()])
            .map_err(|_| EngineError::Invariant("a deck order key"))?;
        let made = q.instance(&card)?;
        let mut choice = pending.clone();
        choice.resume.insert("cardId".to_owned(), json!(card))
            .map_err(|_| EngineError::Invariant("a resume key"))?;
        choice.resume.insert("generation".to_owned(), json!(made.entry_generation))
            .map_err(|_| EngineError::Invariant("a resume key"))?;
        choice.resume.insert("key".to_owned(), json!(made.secret_key))
            .map_err(|_| EngineError::Invariant("a resume key"))?;
        q.planned(|q| q.finish_conscript_entry(actor, &choice, target_id))?;
        let mut cases = Vec::new();
        q.replacement_followup_branches(actor, 1, &mut |done, _| {
            cases.push(json!({
                "definitionId": definition_id, "weight": 1, "entered": true, "unrestBefore": unrest,
                "unrestAfter": faction(&done.state, actor)?.unrest,
                "power": done.opportunity_power_delta(&power)?,
                "rating": done.opportunity_rating_delta(&power)?,
                "after": done.conscription_after(actor)?,
            }));
            Ok(())
        })?;
        if cases.is_empty() {
            return Ok(None);
        }
        Ok(Some(json!({"kind": "conscription", "influenceCost": 0, "before": before, "cases": cases})))
    }

    fn measure_event_opportunity(&self, actor: &str, source: &CardInstance, kind: &str) -> EngineResult<Option<Value>> {
        let conscription = kind == "conscription";
        let initial = self.planning_world(actor)?;
        let power = initial.opportunity_power()?;
        let unrest = faction(&initial.state, actor)?.unrest;
        let before = if conscription { initial.conscription_after(actor)? } else { initial.opportunity_after(actor, kind)? };
        let mut prepared = initial.what_if_world(actor);
        let spent = prepared.paid_influence(actor)?;
        if conscription {
            prepared.context.public_conscription_deck = Some(actor.to_owned());
        }
        let previous_plays: BTreeSet<String> = initial.state.event_plays.iter().map(|play| play.id.clone()).collect();
        prepared.planned(|prepared| prepared.finish_play(actor, &source.id, None))?;
        let mut measure = |query: &mut Engine| -> EngineResult<Option<Value>> {
            let mut settled: Option<Engine> = None;
            query.replacement_followup_branches(actor, 1, &mut |q, _| {
                settled = Some(q.clone());
                Ok(())
            })?;
            let Some(mut q) = settled else { return Ok(None) };
            let cost = (q.paid_influence(actor)? - spent).max(0);
            let plain_case = |q: &Engine, after: Vec<Value>| -> EngineResult<Value> {
                Ok(json!({
                    "weight": 1, "entered": false, "unrestBefore": unrest,
                    "unrestAfter": faction(&q.state, actor)?.unrest,
                    "power": q.opportunity_power_delta(&power)?, "rating": q.opportunity_rating_delta(&power)?,
                    "after": after,
                }))
            };
            let played = q.state.event_plays.iter().any(|play| {
                !previous_plays.contains(&play.id) && play.source_instance_id.as_deref() == Some(source.id.as_str())
            });
            if !conscription || !played {
                let after = q.opportunity_after(actor, kind)?;
                return Ok(Some(json!({"kind": kind, "influenceCost": cost, "before": before,
                    "cases": [plain_case(&q, after)?]})));
            }
            if self.state.submitted_deck_lists.as_ref().and_then(|lists| lists.get(actor)).is_none() {
                return Ok(None);
            }
            let knowledge = self.imperial_quote_deck_knowledge(actor, &initial)?;
            let Some(remaining) = knowledge.remaining.as_ref().filter(|_| knowledge.composition_exact) else {
                return Ok(None);
            };
            let race = faction(&q.state, actor)?.race.clone();
            let mut eligible: Vec<(String, i64)> = Vec::new();
            for entry in remaining.iter().filter(|entry| entry.count > 0) {
                let Some(definition) = self.content.definition(&entry.definition_id) else { continue };
                if definition.printed_race.as_deref() != Some(race.as_str()) {
                    continue;
                }
                let id = q.make_instance(actor, &entry.definition_id, ZoneName::Deck)?;
                let legal = q.conscription_eligible(actor, q.instance(&id)?)?;
                q.state.instances.remove(&id);
                if legal {
                    eligible.push((entry.definition_id.clone(), entry.count));
                }
            }
            if eligible.len() > 24 {
                return Ok(None);
            }
            let copies: i64 = eligible.iter().map(|(_, count)| count).sum();
            let mut cases = Vec::new();
            if copies == 0 {
                let after = q.conscription_after(actor)?;
                cases.push(plain_case(&q, after)?);
            }
            let ids: BTreeSet<String> = eligible.iter().map(|(id, _)| id.clone()).collect();
            let Some(probabilities) = first_eligible_probabilities(&knowledge, &ids) else {
                return Ok(None);
            };
            for (definition_id, _) in &eligible {
                let chance = probabilities.get(definition_id).copied().unwrap_or(0.0);
                if chance == 0.0 {
                    continue;
                }
                let mut world = q.what_if_world(actor);
                world.context.public_conscription_deck = Some(actor.to_owned());
                let card = world.make_instance(actor, definition_id, ZoneName::Deck)?;
                world
                    .state
                    .deck_order
                    .insert(actor.to_owned(), vec![card.clone()])
                    .map_err(|_| EngineError::Invariant("a deck order key"))?;
                world.planned(|world| world.begin_conscription(actor, &source.id))?;
                let mut branches: Vec<Value> = Vec::new();
                let mut collect = |native: &mut Engine| -> EngineResult<()> {
                    native.replacement_followup_branches(actor, 1, &mut |done, _| {
                        let entered = done.state.instances.get(&card).is_some_and(|card| done.in_play(card));
                        branches.push(json!({
                            "definitionId": definition_id, "weight": number(chance * copies as f64)?,
                            "entered": entered, "unrestBefore": unrest,
                            "unrestAfter": faction(&done.state, actor)?.unrest,
                            "power": done.opportunity_power_delta(&power)?,
                            "rating": done.opportunity_rating_delta(&power)?,
                            "after": done.conscription_after(actor)?,
                        }));
                        Ok(())
                    })
                };
                let entry = world.state.pending.clone().filter(|p| p.flow() == Some("conscript-entry"));
                if let Some(entry) = entry {
                    for option in entry.options.iter().take(8) {
                        let mut target = world.what_if_world(actor);
                        target.state = world.state.clone();
                        target.context.public_conscription_deck = Some(actor.to_owned());
                        let pending = target.state.pending.take().unwrap_or_else(|| entry.clone());
                        target.planned(|target| target.finish_conscript_entry(actor, &pending, &option.id))?;
                        collect(&mut target)?;
                    }
                } else {
                    collect(&mut world)?;
                }
                if branches.is_empty() {
                    return Ok(None);
                }
                cases.extend(branches);
            }
            Ok(Some(json!({"kind": kind, "influenceCost": cost, "before": before, "cases": cases,
                "remainingCards": knowledge.total_cards, "eligibleCopies": copies})))
        };
        initial.public_play_response_preview(actor, prepared, &mut measure)
    }
}

// ts: firstEligibleProbabilities (deck-knowledge.ts)
/// The chance each eligible definition is the first eligible card of the deck.
pub(super) fn first_eligible_probabilities(
    knowledge: &crate::model::DeckKnowledge,
    eligible: &BTreeSet<String>,
) -> Option<indexmap::IndexMap<String, f64>> {
    if !knowledge.composition_exact {
        return None;
    }
    let remaining = knowledge.remaining.as_ref()?;
    let mut pool: indexmap::IndexMap<String, i64> =
        remaining.iter().map(|entry| (entry.definition_id.clone(), entry.count)).collect();
    let mut fixed: std::collections::BTreeMap<i64, String> = std::collections::BTreeMap::new();
    for known in &knowledge.known_positions {
        if fixed.contains_key(&known.position) {
            return None;
        }
        let count = pool.get(&known.definition_id).copied().unwrap_or(0);
        if count < 1 {
            return None;
        }
        pool.insert(known.definition_id.clone(), count - 1);
        fixed.insert(known.position, known.definition_id.clone());
    }
    let mut unknown: i64 = pool.values().sum();
    let mut survival = 1.0_f64;
    let mut out: indexmap::IndexMap<String, f64> = indexmap::IndexMap::new();
    let mut position = 0;
    while position < knowledge.total_cards && survival > 1e-12 {
        if let Some(known) = fixed.get(&position) {
            if eligible.contains(known) {
                *out.entry(known.clone()).or_insert(0.0) += survival;
                survival = 0.0;
            }
            position += 1;
            continue;
        }
        if unknown <= 0 {
            return None;
        }
        let mut chance = 0.0_f64;
        for (id, count) in &pool {
            if eligible.contains(id) && *count > 0 {
                let share = *count as f64 / unknown as f64;
                chance += share;
                *out.entry(id.clone()).or_insert(0.0) += survival * share;
            }
        }
        survival *= (1.0 - chance).max(0.0);
        unknown -= 1;
        position += 1;
    }
    Some(out)
}

/// One conflict's support and oppose capacity per active seat.
fn seat_capacities(query: &Engine, conflict: &ConflictState) -> EngineResult<Vec<(String, f64, f64)>> {
    let _reads = query.share_reads();
    let mut rows = Vec::new();
    for seat in active_factions(&query.state) {
        let options = query.participation_options(&seat.seat_id, conflict)?;
        rows.push((
            seat.seat_id.clone(),
            option_strength(&options, "support:"),
            option_strength(&options, "oppose:"),
        ));
    }
    Ok(rows)
}

impl Engine {
    // ts: Engine.participationTacticPreviews, for Ability as Int on Dip and Obey
    /// `None` is `undefined`: the card is not one of the two, or not the actor's hand card.
    pub(crate) fn participation_tactic_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
        rotation_id: Option<&str>,
        conflict_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let _reads = self.share_reads();
        let rule = self.behavior(source)?;
        let id = rule.as_ref().map(|rule| rule.id.as_str());
        let (intrigues, obey) = (id == Some("event.ability-as-int-on-dip"), id == Some("event.obey"));
        if (!intrigues && !obey)
            || source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let event = rule
            .as_ref()
            .and_then(|rule| rule.event.as_ref())
            .ok_or(EngineError::Invariant("participationTacticPreviews: the event"))?;
        // (target, conflict, rotation)
        let mut plans: Vec<(String, String, Option<String>)> = Vec::new();
        if intrigues {
            for c in &self.state.conflicts {
                if c.status == ConflictStateStatus::Initiated
                    && !c.face_down
                    && !c.multi_side
                    && c.r#type == "diplomacy"
                    && target_id.is_none_or(|id| c.id == id)
                    && !self.event_host_protected(actor, Some(&c.id), Some("conflict"), None)?
                    && !c.alternate_participation_abilities.contains(&AbilityName::Intrigue)
                {
                    plans.push((c.id.clone(), c.id.clone(), None));
                }
            }
        } else {
            for target in self.ordinary_event_targets(actor, source, event)? {
                if target.face_down || target_id.is_some_and(|id| target.id != id) {
                    continue;
                }
                for c in self.state.conflicts.iter().filter(|c| {
                    c.status == ConflictStateStatus::Initiated
                        && c.target_card_id.as_deref() == Some(target.id.as_str())
                        && c.target_card_generation.is_none_or(|generation| generation == target.entry_generation)
                        && !c.face_down
                        && !c.multi_side
                        && conflict_id.is_none_or(|id| c.id == id)
                }) {
                    for rotation in self.event_rotation_candidates(actor, event)? {
                        if rotation_id.is_none_or(|id| rotation.id == id) {
                            plans.push((target.id.clone(), c.id.clone(), Some(rotation.id.clone())));
                        }
                    }
                }
            }
        }
        if plans.is_empty() {
            return Ok(Some(Vec::new()));
        }
        let base = self.planning_world(actor)?;
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut out = Vec::new();
        for (target, conflict_id, rotation) in plans.into_iter().take(16) {
            let cost = self.event_influence_cost(actor, source, Some(&target))?;
            let payer = rotation.as_deref().map(|id| self.instance(id)).transpose()?;
            let influence_cost = cost
                + match payer {
                    Some(card) => self.host_rotate_influence_cost(card)?,
                    None => 0.0,
                };
            if influence_cost > spendable {
                continue;
            }
            let mut query = base.what_if_world(actor);
            let conflict = query.conflict(&conflict_id)?.clone();
            let Some(before) = query.public_conflict_strength(&conflict)? else {
                continue;
            };
            let before_capacity = seat_capacities(&query, &conflict)?;
            let rotation_before = match rotation.as_deref() {
                Some(id) => Some((
                    query.instance(id)?.normal_damage,
                    query.standard_victory_blocked(faction(&query.state, actor)?)?,
                )),
                None => None,
            };
            if query.planned(|query| query.pay_influence(actor, cost))?.is_some() {
                continue;
            }
            if let Some(id) = rotation.as_deref() {
                query.rotate_for_cost(id, actor)?;
            }
            let mut targets = vec![target.clone()];
            if obey {
                targets.push(conflict_id.clone());
            }
            query.planned(|query| query.apply_ops(actor, &source.id, &event.ops, &targets))?;
            query.planned(|query| query.move_zone(&source.id, ZoneName::Discard))?;
            let margin_before = strength_of(&before, "support") - strength_of(&before, "opposition");
            let attempt = query.replacement_followup_branches(actor, 1, &mut |settled, _| {
                let live = settled.conflict(&conflict_id)?.clone();
                let Some(after) = settled.public_conflict_strength(&live)? else {
                    return Ok(());
                };
                let after_capacity = seat_capacities(settled, &live)?;
                let mut capacities = Vec::new();
                for (seat, support, oppose) in &before_capacity {
                    let (support_after, oppose_after) = after_capacity
                        .iter()
                        .find(|(id, _, _)| id == seat)
                        .map_or((0.0, 0.0), |(_, s, o)| (*s, *o));
                    capacities.push(json!({"seatId": seat, "supportBefore": number(*support)?,
                        "supportAfter": number(support_after)?, "opposeBefore": number(*oppose)?,
                        "opposeAfter": number(oppose_after)?}));
                }
                let mut entry = json!({
                    "targetRef": target, "conflictId": conflict_id, "influenceCost": number(influence_cost)?,
                    "beforeMargin": number(margin_before)?,
                    "afterMargin": number(strength_of(&after, "support") - strength_of(&after, "opposition"))?,
                    "capacities": capacities,
                });
                if let (Some(id), Some((damage, blocked))) = (rotation.as_deref(), rotation_before)
                    && let Some(fields) = entry.as_object_mut()
                {
                    let card = settled.state.instances.get(id);
                    let seat = faction(&settled.state, actor)?;
                    fields.insert("rotationRef".to_owned(), json!(id));
                    fields.insert("rotationConsequences".to_owned(), json!({
                        "damage": (card.map_or(damage, |card| card.normal_damage) - damage).max(0),
                        "neutralized": card.is_none_or(|card| !settled.in_play(card) || card.neutralized),
                        "blocksVictory": !blocked && settled.standard_victory_blocked(seat)?,
                    }));
                }
                out.push(entry);
                Ok(())
            });
            match attempt {
                Err(EngineError::Rejected(_)) => return Ok(None),
                other => other?,
            }
        }
        Ok(Some(out))
    }
}
