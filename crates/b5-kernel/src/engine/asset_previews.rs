//! `assetOpportunityPreviews`: what sponsoring War Footing, Total War or the Saboteurs would change,
//! measured on a redacted what-if world through the shared layer in `what_if.rs`.

use super::{
    Engine,
    action_options::{activated_of, activation_choices},
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    opportunity::{PowerRow, control_delta},
    participation::number,
    sponsor_costs::Price,
    what_if::Recruit,
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictStateStatus, EffectOp, MarkName, PendingChoiceVisibility, PhaseName, ZoneName, js,
};
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap, hash_map::Entry};

/// Incumbent agenda mechanisms whose future value is outside this quote.
const PASSIVE: [&str; 18] = [
    "hidden", "major", "blocksStandardVictory", "warWinMarginInfluence", "limitedFleetCopies",
    "controlledFleetMilitary", "fleetMilitaryWhenControllerTargeted", "powerPerReadyFleetUnmodifiedAbove",
    "powerPerReadyCharacterAbilityTotal", "powerFromHighestOwnTension", "homeAmbassadorSponsorOnly",
    "vacantCouncilVote", "sponsorOwnRaceFactionCount", "homeCouncil", "ambassadorAbilityBonus",
    "ambassadorMarks", "totalWar", "activated",
];

/// One way to pay for the sponsorship: a sponsor (or the faction) and the card it rotates.
struct Payment {
    sponsor: Option<String>,
    rotation: Option<String>,
}

fn rejected_none<T>(result: EngineResult<Option<T>>) -> EngineResult<Option<T>> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(None),
        other => other,
    }
}

impl Engine {
    // ts: Engine.assetOpportunityPreviews
    /// `None` is TypeScript's `undefined`: no preview for this card.
    pub(crate) fn asset_opportunity_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|b| b.id.clone());
        let kind = match id.as_deref() {
            Some("agenda.war-footing") => "war-footing",
            Some("agenda.total-war") => "total-war",
            Some("group.saboteurs") => "saboteurs",
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let military = kind != "saboteurs";
        let hand = source.zone == ZoneName::Hand;
        if !hand && military {
            return Ok(None);
        }
        if hand && military {
            for agenda in controlled(&self.state.instances, actor).filter(|c| c.zone == ZoneName::Agenda) {
                let behavior = self.behavior(agenda)?;
                let Some(rule) = behavior.as_ref().and_then(|b| b.agenda.as_ref()) else { return Ok(None) };
                let rule_id = behavior.as_ref().map(|b| b.id.as_str());
                let value = serde_json::to_value(rule)
                    .map_err(|error| EngineError::Unrepresentable(format!("an agenda rule: {error}")))?;
                let fields = value.as_object().cloned().unwrap_or_default();
                let truthy = |key: &str| fields.get(key).is_some_and(|v| !v.is_null() && v != &Value::Bool(false));
                if truthy("hidden")
                    || truthy("major")
                    || fields.iter().any(|(key, v)| !v.is_null() && !PASSIVE.contains(&key.as_str()))
                    || (truthy("activated") && rule_id != Some("agenda.a-rising-power"))
                {
                    return Ok(None);
                }
            }
        }
        rejected_none(self.measure_asset_opportunity(actor, source, target_id, kind, hand))
    }

    /// `opportunities` in TypeScript: the known transfers, and for a military agenda the
    /// next turn's own declarations.
    fn asset_opportunities(world: &Engine, actor: &str, military: bool) -> EngineResult<Vec<Value>> {
        let mut out = world.known_transfers_with_war_agenda(actor)?;
        if military {
            out.extend(world.opportunity_next_turn(actor)?.known_conflict_opportunities(&[actor.to_owned()], 2, true)?);
        }
        Ok(out)
    }

    fn measure_asset_opportunity(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
        kind: &str,
        hand: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let military = kind != "saboteurs";
        let initial = self.planning_world(actor)?;
        let payer = faction(&initial.state, actor)?;
        let card = initial.instance(&source.id)?;
        let power = initial.opportunity_power()?;
        let before = Self::asset_opportunities(&initial, actor, military)?;
        let control = if military { Some(initial.opportunity_control_with(actor, &BTreeSet::new(), true)?) } else { None };
        let mut payments = Vec::new();
        if hand {
            let definition = initial.def(card)?;
            for sponsor in initial.sponsorship_sponsors(payer, card)? {
                let cost = initial.sponsor_cost(payer, &definition, None, Some(&sponsor.id), 0.0)?;
                if initial.sponsor_affordable(payer, card, sponsor, Some(cost))? {
                    let named = js::truthy_number(initial.named_sponsor_discount(sponsor, &definition)?);
                    payments.push(Payment { sponsor: Some(sponsor.id.clone()), rotation: (!named).then(|| sponsor.id.clone()) });
                }
            }
            if let Price::Cost(cost) = initial.sponsor_cost(payer, &definition, None, Some("faction"), 0.0)?
                && initial.faction_may_sponsor(payer, card)?
                && initial.sponsor_payable(payer, &definition, cost)? <= self.payment_spendable(payer)?
            {
                payments.insert(0, Payment { sponsor: Some("faction".to_owned()), rotation: None });
            }
        } else {
            payments.push(Payment { sponsor: None, rotation: None });
        }
        let recruits = if military { initial.planning_recruitments(actor)? } else { Vec::new() };
        let spent = initial.paid_influence(actor)?;
        let mut out = Vec::new();
        let mut council_cache = HashMap::new();
        for payment in payments.iter().take(8) {
            let mut q = initial.what_if_world(actor);
            if hand {
                let sponsor = payment.sponsor.as_deref().unwrap_or("faction");
                q.planned(|q| q.finish_sponsor(actor, &source.id, sponsor, actor))?;
            }
            let mut emit = |done: &mut Engine, target: Option<&str>| -> EngineResult<()> {
                let council = if military { initial.council_vote_comparisons(actor, done, &mut council_cache)? } else { Some(Vec::new()) };
                let Some(council) = council else { return Ok(()) };
                let after_fleet = if military { done.planning_recruitments(actor)? } else { Vec::new() };
                let mut row = Map::new();
                row.insert("councilVotes".to_owned(), json!(council));
                row.insert("kind".to_owned(), json!(kind));
                row.insert("sourceRef".to_owned(), json!(source.id));
                if let Some(sponsor) = &payment.sponsor {
                    row.insert("sponsorRef".to_owned(), json!(sponsor));
                }
                if let Some(rotation) = &payment.rotation {
                    row.insert("rotationRef".to_owned(), json!(rotation));
                }
                if let Some(target) = target {
                    row.insert("targetRef".to_owned(), json!(target));
                }
                row.insert("influenceCost".to_owned(), json!((done.paid_influence(actor)? - spent).max(0)));
                row.insert("recurring".to_owned(), json!(hand));
                row.insert("power".to_owned(), json!(done.opportunity_power_delta(&power)?));
                row.insert("rating".to_owned(), json!(done.opportunity_rating_delta(&power)?));
                row.insert("before".to_owned(), json!(before));
                row.insert("after".to_owned(), json!(Self::asset_opportunities(done, actor, military)?));
                if let Some(control) = &control {
                    let after = done.opportunity_control_with(actor, &BTreeSet::new(), true)?;
                    row.insert("impact".to_owned(), control_delta(control, &after, &source.id)?);
                }
                row.insert("recruits".to_owned(), json!(recruit_rows(&recruits, &after_fleet)?));
                out.push(Value::Object(row));
                Ok(())
            };
            q.replacement_followup_branches(actor, 1, &mut |settled, _| {
                if military {
                    return emit(settled, None);
                }
                let Some(live) = settled.state.instances.get(&source.id).cloned() else { return Ok(()) };
                let behavior = settled.behavior(&live)?;
                let Some(choice) = behavior.as_ref().and_then(|b| activated_of(b)).cloned() else { return Ok(()) };
                if !settled.shared_activation_available(actor, &live, &choice)? {
                    return Ok(());
                }
                let mut targets = Vec::new();
                for conflict in &settled.state.conflicts {
                    if !conflict.face_down
                        && target_id.is_none_or(|id| id == conflict.id)
                        && settled.activation_target_legal(actor, &live, supported(&choice)?, None, Some(&conflict.id))?
                    {
                        targets.push(conflict.id.clone());
                    }
                }
                // No public target means no demonstrated recruitment value; still price entry.
                if hand && targets.is_empty() {
                    return emit(settled, None);
                }
                for conflict in targets.into_iter().take(8) {
                    if !before.iter().any(|row| row.get("id").and_then(Value::as_str) == Some(conflict.as_str())) {
                        continue;
                    }
                    let mut native = settled.what_if_world(actor);
                    native.planned(|native| native.finish_activate(actor, &source.id, Some(&conflict), &choice, None))?;
                    native.replacement_followup_branches(actor, 1, &mut |done, _| emit(done, Some(&conflict)))?;
                }
                Ok(())
            })?;
        }
        Ok(Some(out))
    }

    // ts: Engine.councilVoteComparisons
    /// `None` is TypeScript's `undefined` (no quote); an unchanged council voter compares nothing.
    fn council_vote_comparisons(
        &self,
        actor: &str,
        after: &Engine,
        cache: &mut HashMap<String, SavedOutcomes>,
    ) -> EngineResult<Option<Vec<Value>>> {
        if self.state.isa.exists
            || self.council_voter(faction(&self.state, actor)?)? == after.council_voter(faction(&after.state, actor)?)?
        {
            return Ok(Some(Vec::new()));
        }
        if self.state.council_vote_controls.iter().flatten().any(|c| c.round_id.is_none()) {
            return Ok(None);
        }
        for seat in active_factions(&self.state) {
            if !self.political_pull_sources(&seat.seat_id)?.is_empty() {
                return Ok(None);
            }
        }
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.host_text_blanked(card)? {
                continue;
            }
            if self.behavior(card)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    e.host_diplomacy_per_council_yes == Some(true) || e.host_diplomacy_per_council_no == Some(true)
                })
            }) {
                return Ok(None);
            }
        }
        let Some(sources) = self.known_council_vote_sources(actor)? else { return Ok(None) };
        let mut out = Vec::new();
        for source in &sources {
            let mut budget = Budget::default();
            let saved = match cache.entry(source.reference.clone()) {
                Entry::Occupied(entry) => {
                    budget = entry.get().budget;
                    entry.into_mut()
                }
                Entry::Vacant(entry) => {
                    let Some(rows) = self.council_vote_outcomes(actor, source, &mut budget)? else { return Ok(None) };
                    entry.insert(SavedOutcomes { rows, budget })
                }
            };
            let Some(next) = after.council_vote_outcomes(actor, source, &mut budget)? else { return Ok(None) };
            let mut options: Vec<(String, Vec<String>)> = Vec::new();
            for (other, _) in saved.rows.iter().chain(&next) {
                for (key, value) in other {
                    match options.iter_mut().find(|(name, _)| name == key) {
                        Some((_, values)) if !values.contains(value) => values.push(value.clone()),
                        Some(_) => {}
                        None => options.push((key.clone(), vec![value.clone()])),
                    }
                }
            }
            let mut plans: Vec<Ballots> = vec![Vec::new()];
            for (key, values) in &options {
                plans = plans.iter().flat_map(|plan| values.iter().map(|value| with_ballot(plan, key, value))).collect();
                if plans.len() > 27 {
                    return Ok(None);
                }
            }
            let compatible = |plan: &Ballots, other: &Ballots| {
                other.iter().all(|(key, value)| plan.iter().any(|(name, chosen)| name == key && chosen == value))
            };
            let mut scenarios = Vec::new();
            for plan in &plans {
                let pick = |rows: &[(Ballots, Value)]| -> Vec<Value> {
                    rows.iter().filter(|(other, _)| compatible(plan, other)).map(|(_, outcome)| outcome.clone()).collect()
                };
                let (prior, future) = (pick(&saved.rows), pick(&next));
                if !prior.is_empty() && !future.is_empty() {
                    scenarios.push(json!({"otherBallots": ballots_value(plan), "before": prior, "after": future}));
                }
            }
            if scenarios.is_empty() {
                return Ok(None);
            }
            out.push(json!({"sourceRef": source.reference, "conditional": true, "scenarios": scenarios}));
        }
        Ok(Some(out))
    }
}

/// A council vote a quote can call (ts: an entry of knownCouncilVoteSources).
struct CouncilSource {
    reference: String,
    actor: String,
    conflict_id: Option<String>,
    spec: Value,
}

/// The nodes and leaves the council outcome walks have used (ts: `budget`).
#[derive(Clone, Copy, Default)]
struct Budget {
    nodes: u32,
    leaves: u32,
}

/// Other seats' ballots, keyed `council:<ref>` or `league:<ref>`, in insertion order.
type Ballots = Vec<(String, String)>;

/// One source's outcomes before the quoted play, kept across a preview's branches with the
/// budget they used (ts: the `councilCache` entry).
struct SavedOutcomes {
    rows: Vec<(Ballots, Value)>,
    budget: Budget,
}

/// ts: `{...other, [key]: value}`
fn with_ballot(other: &Ballots, key: &str, value: &str) -> Ballots {
    let mut next = other.clone();
    match next.iter_mut().find(|(name, _)| name == key) {
        Some(entry) => entry.1 = value.to_owned(),
        None => next.push((key.to_owned(), value.to_owned())),
    }
    next
}

fn ballots_value(ballots: &Ballots) -> Value {
    Value::Object(ballots.iter().map(|(key, value)| (key.clone(), json!(value))).collect())
}

/// What the council walk compares a leaf against.
struct CouncilBaseline<'a> {
    actor: &'a str,
    babylon: i64,
    power: &'a [PowerRow],
    margins: &'a [(String, f64)],
}

impl Engine {
    // ts: Engine.knownCouncilVoteSources
    fn known_council_vote_sources(&self, actor: &str) -> EngineResult<Option<Vec<CouncilSource>>> {
        let mut out = Vec::new();
        for card in self.state.instances.values() {
            let held = self.zone_seat(card) == actor && card.zone == ZoneName::Hand;
            if !held && (!self.in_play(card) || card.face_down) {
                continue;
            }
            let rule = self.behavior(card)?;
            let text = serde_json::to_string(&rule.as_deref())
                .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            if !text.contains("\"councilVote\"") {
                continue;
            }
            let Some(rule) = rule else { continue };
            let (mut caller, mut conflict_id) = (card.controller_seat.clone(), None);
            let ops = if self.def(card)?.primary_type == CardType::Conflict {
                if held {
                    // Future declarations need their own native conflict context.
                    return Ok(None);
                }
                let conflict = self.state.conflicts.iter().find(|c| c.card_instance_id.as_deref() == Some(card.id.as_str()));
                conflict_id = conflict.map(|c| c.id.clone());
                let Some(conflict) = conflict.filter(|c| {
                    c.status == ConflictStateStatus::Initiated
                        && !c.face_down
                        && !c.declaration_blanked_at_reveal.unwrap_or(false)
                }) else {
                    continue;
                };
                if conflict.multi_side {
                    // The eventual winning faction would own this reward.
                    return Ok(None);
                }
                caller = conflict.initiator_seat.clone();
                rule.conflict.as_ref().and_then(|c| c.on_win.clone())
            } else if held && let Some(event) = &rule.event {
                Some(event.ops.clone())
            } else if !held {
                let choices = activation_choices(&rule);
                let [choice] = choices.as_slice() else { return Ok(None) };
                if choice.any_player == Some(true) || choice.beneficiary_only == Some(true) {
                    return Ok(None);
                }
                Some(choice.ops.clone())
            } else {
                None
            };
            let Some(ops) = ops else { return Ok(None) };
            let votes: Vec<&EffectOp> = ops.iter().filter(|op| op.op() == "councilVote").collect();
            let [vote] = votes.as_slice() else { return Ok(None) };
            let vote = serde_json::to_value(vote).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            let spec = vote.get("spec").cloned().unwrap_or(Value::Null);
            let kinds = ["always", "pass", "fail"]
                .iter()
                .flat_map(|key| spec.get(key).and_then(Value::as_array).into_iter().flatten());
            if kinds.into_iter().any(|outcome| {
                !matches!(outcome.get("kind").and_then(Value::as_str), Some("actorInfluence" | "babylon"))
            }) {
                return Ok(None);
            }
            out.push(CouncilSource { reference: card.id.clone(), actor: caller, conflict_id, spec });
            if out.len() > 3 {
                return Ok(None);
            }
        }
        Ok(Some(out))
    }

    // ts: Engine.councilVoteOutcomes
    /// Every ballot is native. Order is immaterial only under the checked no-control/no-response subset.
    fn council_vote_outcomes(
        &self,
        actor: &str,
        source: &CouncilSource,
        budget: &mut Budget,
    ) -> EngineResult<Option<Vec<(Ballots, Value)>>> {
        let mut q = self.what_if_world(actor);
        q.context.conflict_reward_context_id = source.conflict_id.clone();
        if source.conflict_id.is_some() {
            q.state.phase = PhaseName::Resolution;
        }
        let babylon = q.state.babylon5_influence;
        let power = q.opportunity_power()?;
        let mut margins = Vec::new();
        for conflict in q
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && !c.face_down
                    && !c.multi_side
                    && c.card_instance_id.as_deref() != Some(source.reference.as_str())
            })
            .take(8)
        {
            if let Some(strength) = q.public_conflict_strength(conflict)? {
                margins.push((conflict.id.clone(), conflict_margin(&strength)));
            }
        }
        if !q.state.instances.contains_key(&source.reference) {
            return Ok(None);
        }
        let op: EffectOp = serde_json::from_value(json!({"op": "councilVote", "spec": source.spec}))
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        q.planned(|q| q.apply_ops(&source.actor, &source.reference, &[op], &[]))?;
        let baseline = CouncilBaseline { actor, babylon, power: &power, margins: &margins };
        let mut out = Vec::new();
        Ok(q.walk_council_vote(&baseline, Vec::new(), 0, budget, &mut out)?.then_some(out))
    }

    // ts: walk, in Engine.councilVoteOutcomes
    fn walk_council_vote(
        &mut self,
        baseline: &CouncilBaseline<'_>,
        other: Ballots,
        depth: u32,
        budget: &mut Budget,
        out: &mut Vec<(Ballots, Value)>,
    ) -> EngineResult<bool> {
        budget.nodes += 1;
        if budget.nodes > 512 || depth > 24 {
            return Ok(false);
        }
        let Some(pending) = self.state.pending.clone() else {
            if self.state.council_vote_effect.is_some() || self.state.vote_round.is_some() {
                return Ok(false);
            }
            budget.leaves += 1;
            if budget.leaves > 128 || !self.state.resume_stack.is_empty() {
                return Ok(false);
            }
            let mut margins = Vec::new();
            for (id, before) in baseline.margins {
                let Some(conflict) = self.state.conflicts.iter().find(|c| &c.id == id) else { continue };
                if let Some(strength) = self.public_conflict_strength(conflict)? {
                    margins.push(json!({"conflictId": id, "before": number(*before)?, "after": number(conflict_margin(&strength))?}));
                }
            }
            let outcome = json!({
                "babylon": {"before": baseline.babylon, "after": self.state.babylon5_influence},
                "power": self.opportunity_power_delta(baseline.power)?,
                "rating": self.opportunity_rating_delta(baseline.power)?,
                "margins": margins,
            });
            out.push((other, outcome));
            return Ok(true);
        };
        if pending.visibility != PendingChoiceVisibility::Public {
            return Ok(false);
        }
        let flow = pending.resume.get("flow").and_then(Value::as_str);
        if flow == Some("council-vote-order") {
            let Some(first) = pending.options.first().map(|option| option.id.clone()) else { return Ok(false) };
            self.state.pending = None;
            let chooser = pending.chooser_seat.clone();
            self.planned(|world| world.resolve_option(&chooser, pending, &[first]))?;
            return self.walk_council_vote(baseline, other, depth + 1, budget, out);
        }
        if flow != Some("vote") || pending.options.iter().any(|o| !matches!(o.id.as_str(), "yes" | "no" | "abstain")) {
            return Ok(false);
        }
        let index = pending.resume.get("index").and_then(Value::as_u64).and_then(|index| usize::try_from(index).ok());
        let reference = pending
            .resume
            .get("order")
            .and_then(Value::as_array)
            .zip(index)
            .and_then(|(order, index)| order.get(index))
            .and_then(Value::as_str)
            .filter(|reference| !reference.is_empty());
        let Some(reference) = reference else { return Ok(false) };
        let league = super::zones::js_truthy(pending.resume.get("league"));
        let ballot = format!("{}:{reference}", if league { "league" } else { "council" });
        for option in &pending.options {
            let mut child = Engine::new(self.state.clone(), self.content.clone());
            child.context.planning_actor = Some(baseline.actor.to_owned());
            child.context.conflict_reward_context_id = self.context.conflict_reward_context_id.clone();
            let choice = child.state.pending.take().ok_or(EngineError::Invariant("a council ballot is pending"))?;
            let chooser = choice.chooser_seat.clone();
            let id = option.id.clone();
            child.planned(|child| child.resolve_option(&chooser, choice, &[id]))?;
            let next = if chooser == baseline.actor { other.clone() } else { with_ballot(&other, &ballot, &option.id) };
            if !child.walk_council_vote(baseline, next, depth + 1, budget, out)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

impl Engine {
    // ts: Engine.playShadowInfluence(actor, card, true)
    pub(super) fn preview_shadow_influence(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        let _reads = self.share_reads();
        if let Some(selected) = self.selected_legacy_influence(actor, card, MarkName::Shadow)? {
            return Ok(selected);
        }
        let shadow = self.state.shadow_influence as f64;
        if self.legacy_side_available(actor, card, MarkName::Shadow)? {
            return Ok(shadow.max(self.faction_mark_total(faction(&self.state, actor)?, MarkName::Shadow)?));
        }
        Ok(shadow)
    }

    // ts: Engine.shadowStrikePreviews
    /// For a Shadow Strike in the actor's hand: what striking each affordable target would change.
    pub(crate) fn shadow_strike_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let behavior = self.behavior(source)?;
        let Some(event) = behavior.as_ref().filter(|b| b.id == "event.shadow-strike").and_then(|b| b.event.as_ref()) else {
            return Ok(None);
        };
        if source.zone != ZoneName::Hand || self.zone_seat(source) != actor || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let threshold = self.preview_shadow_influence(actor, source)?;
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut targets = Vec::new();
        for target in self.ordinary_event_targets(actor, source, event)? {
            if target.face_down || target.neutralized || selected.is_some_and(|id| id != target.id) {
                continue;
            }
            let military = self.reader().current_ability(target, &*self.def(target)?, AbilityName::Military)?;
            if military <= threshold && self.event_influence_cost(actor, source, Some(&target.id))? <= spendable {
                targets.push(target.id.clone());
            }
        }
        if targets.is_empty() {
            return Ok(Some(Vec::new()));
        }
        rejected_none(self.measure_shadow_strike(actor, source, &targets, spendable).map(Some))
    }

    fn measure_shadow_strike(
        &self,
        actor: &str,
        source: &CardInstance,
        targets: &[String],
        spendable: f64,
    ) -> EngineResult<Vec<Value>> {
        // All targets start from this same redacted board, before payment or effects.
        let base = self.planning_world(actor)?;
        let before = base.replacement_features()?;
        let cards: Vec<String> =
            base.state.instances.values().filter(|c| base.in_play(c) && !c.neutralized).map(|c| c.id.clone()).collect();
        let mut margins = Vec::new();
        for conflict in base.state.conflicts.iter().filter(|c| {
            !c.face_down && c.status == ConflictStateStatus::Initiated && !c.multi_side
        }) {
            if let Some(strength) = base.public_conflict_strength(conflict)? {
                margins.push((conflict.id.clone(), conflict_margin(&strength)));
            }
        }
        let mut out = Vec::new();
        for target in targets {
            let influence_cost = self.event_influence_cost(actor, source, Some(target))?;
            if influence_cost > spendable {
                continue;
            }
            let mut query = base.what_if_world(actor);
            if query.planned(|query| query.pay_influence(actor, influence_cost))?.is_some() {
                continue;
            }
            query.planned(|query| query.apply_state_treatment(actor, &source.id, &json!({"kind": "shadow-strike"}), std::slice::from_ref(target)))?;
            query.planned(|query| query.move_zone(&source.id, ZoneName::Discard))?;
            query.replacement_followup_branches(actor, 1, &mut |settled, _| {
                let neutralized: Vec<&String> = cards
                    .iter()
                    .filter(|id| settled.state.instances.get(*id).is_some_and(|c| c.neutralized))
                    .collect();
                let mut conflicts = Vec::new();
                for (id, before_margin) in &margins {
                    let Some(conflict) = settled.state.conflicts.iter().find(|c| &c.id == id) else { continue };
                    if let Some(strength) = settled.public_conflict_strength(conflict)? {
                        conflicts.push(json!({"conflictId": id, "beforeMargin": number(*before_margin)?,
                            "afterMargin": number(conflict_margin(&strength))?}));
                    }
                }
                out.push(json!({
                    "targetRef": target, "influenceCost": number(influence_cost)?, "neutralizedRefs": neutralized,
                    "outcome": serde_json::to_value(settled.replacement_outcome(&before, &[], actor, None)?)
                        .map_err(|error| EngineError::Unrepresentable(format!("a replacement outcome: {error}")))?, "conflicts": conflicts,
                }));
                Ok(())
            })?;
        }
        Ok(out)
    }
}

impl Engine {
    // ts: Engine.eyeDevelopmentPreviews and calculateEyeDevelopmentPreviews
    /// For The Eye: what attaching it to each legal host would give that host's controller, with
    /// each way to pay (or none when `paid`).
    pub(crate) fn eye_development_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        host_id: Option<&str>,
        paid: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        if !self.behavior(source)?.is_some_and(|b| b.id == "enhancement.the-eye") || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let mut out = Vec::new();
        for host in self.state.instances.values() {
            if host.face_down || host_id.is_some_and(|id| id != host.id) || !self.enhancement_attachment_legal(source, host)? {
                continue;
            }
            let mut probe = self.clone();
            let copy = probe
                .state
                .instances
                .get_mut(&source.id)
                .ok_or(EngineError::Invariant("eyeDevelopmentPreviews: the Eye left the match"))?;
            copy.zone = ZoneName::Support;
            copy.face_down = false;
            copy.attached_to = Some(host.id.clone());
            probe.reconcile_direct_rating()?;
            let recipient = &host.controller_seat;
            let mut power = Vec::new();
            for seat in active_factions(&self.state) {
                power.push(json!({"seatId": seat.seat_id, "before": number(self.power_of(seat)?)?,
                    "after": number(probe.power_of(faction(&probe.state, &seat.seat_id)?)?)?}));
            }
            let mut gain = Map::new();
            gain.insert("hostRef".to_owned(), json!(host.id));
            gain.insert("recipientSeat".to_owned(), json!(recipient));
            gain.insert("ratingGain".to_owned(), json!(
                faction(&probe.state, recipient)?.influence_rating - faction(&self.state, recipient)?.influence_rating
            ));
            gain.insert("destinyGain".to_owned(), number(
                probe.mark_total(probe.instance(&host.id)?, MarkName::Destiny)? - self.mark_total(host, MarkName::Destiny)?
            )?);
            gain.insert("power".to_owned(), json!(power));
            let quote = |cost: f64, sponsor: Option<&str>, rotation: Option<&str>| -> EngineResult<Value> {
                let mut row = gain.clone();
                row.insert("influenceCost".to_owned(), number(cost)?);
                if let Some(sponsor) = sponsor {
                    row.insert("sponsorRef".to_owned(), json!(sponsor));
                }
                if let Some(rotation) = rotation {
                    row.insert("rotationRef".to_owned(), json!(rotation));
                }
                Ok(Value::Object(row))
            };
            if paid {
                out.push(quote(0.0, None, None)?);
                continue;
            }
            let mut candidate = source.clone();
            candidate.sponsorship_host_id = Some(host.id.clone());
            for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                if !self.enhancement_sponsor_legal(&candidate, sponsor)? {
                    continue;
                }
                let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some(&sponsor.id), 0.0)?;
                if let Price::Cost(cost) = price
                    && self.sponsor_affordable(seat, &candidate, sponsor, Some(price))?
                {
                    let named = js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?);
                    let rotation = (!named).then_some(sponsor.id.as_str());
                    out.push(quote(self.sponsor_payable(seat, &definition, cost)?, Some(&sponsor.id), rotation)?);
                }
            }
            if let Price::Cost(cost) = self.sponsor_instance_cost(seat, source, Some(&host.id), Some("faction"), 0.0)?
                && self.faction_may_sponsor(seat, &candidate)?
            {
                let payable = self.sponsor_payable(seat, &definition, cost)?;
                if payable <= self.payment_spendable(seat)? {
                    out.push(quote(payable, Some("faction"), None)?);
                }
            }
        }
        Ok(Some(out))
    }
}

fn conflict_margin(strength: &Value) -> f64 {
    let read = |key: &str| strength.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    read("support") - read("opposition")
}

/// Each recruit before, with its view and cost after.
fn recruit_rows(before: &[Recruit], after: &[Recruit]) -> EngineResult<Vec<Value>> {
    before
        .iter()
        .map(|recruit| {
            let reference = recruit.card.get("viewRef").cloned().unwrap_or(Value::Null);
            let next = after.iter().find(|a| a.card.get("viewRef") == Some(&reference));
            let mut row = Map::new();
            row.insert("cardRef".to_owned(), reference);
            row.insert("beforeCard".to_owned(), recruit.card.clone());
            if let Some(next) = next {
                row.insert("afterCard".to_owned(), next.card.clone());
            }
            if let Some(cost) = recruit.cost {
                row.insert("beforeCost".to_owned(), number(cost)?);
            }
            if let Some(cost) = next.and_then(|n| n.cost) {
                row.insert("afterCost".to_owned(), number(cost)?);
            }
            Ok(Value::Object(row))
        })
        .collect()
}
