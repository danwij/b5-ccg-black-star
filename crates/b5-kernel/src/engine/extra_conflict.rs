//! John Sheridan's additional conflict (`initiateHandConflictExtra`): the activation, its
//! target check and the immediate declaration it opens.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    opportunity::{Context, PowerRow, control_delta},
    participation::number,
    payments::apply_influence,
    stat_reads::leaders_for_fleet,
};
use crate::model::{
    CardInstance, ConflictState, ConflictStateStatus, ImmediateDeclaration, PendingChoice, PendingChoiceVisibility,
    PhaseName, PremonitionReplaysResumeStackType, SupportOrOppose, ZoneName,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.immediateDeclarationOptions, with a reserve and a rotating card
    /// The payment and the rotation are made on a copy; the payer is a copy of the faction, so
    /// TypeScript's `payInfluence` is a plain `applyInfluence`.
    pub(crate) fn immediate_declaration_entries_reserved(
        &self,
        actor: &str,
        reserve: f64,
        rotating_id: Option<&str>,
        card_only: bool,
        candidates: Option<&BTreeSet<String>>,
    ) -> EngineResult<Vec<(String, String)>> {
        let mut declared = Engine::new(self.state.clone(), self.content.clone());
        if let Some(card) = rotating_id.and_then(|id| declared.state.instances.get_mut(id)) {
            card.rotated = true;
        }
        if apply_influence(declared.faction_mut(actor)?, reserve)?.is_some() {
            return Ok(Vec::new());
        }
        declared.immediate_declaration_entries(actor, card_only, candidates)
    }

    /// The reserve TypeScript holds back for Sheridan's activation: 3 per earlier action chance
    /// plus his rotation cost.
    fn extra_hand_conflict_reserve(&self, actor: &str, source: &CardInstance) -> EngineResult<(f64, f64)> {
        let cost = (3 * self.action_chance_ordinal(actor)) as f64;
        Ok((cost, cost + self.host_rotate_influence_cost(source)?))
    }

    // ts: Engine.actionOptions, the label of an `activate:` option
    pub(crate) fn activation_label(
        &self,
        actor: &str,
        card: &CardInstance,
        behavior: &crate::model::Behavior,
    ) -> EngineResult<String> {
        let name = &self.def(card)?.name;
        if !behavior.character.as_ref().is_some_and(|c| c.initiate_hand_conflict_extra == Some(true)) {
            return Ok(format!("Use ability on {name}."));
        }
        let (_, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
        Ok(format!(
            "Rotate {name}: apply {} extra influence and initiate a conflict card.",
            crate::model::js::number_to_string(reserve)
        ))
    }

    // ts: Engine.activatedTargetLegal, the initiateHandConflictExtra clause
    pub(crate) fn extra_hand_conflict_target_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        let mut conflict = false;
        for card in self.agenda_round_conflict_cards(actor)? {
            if self.behavior(card)?.is_some_and(|b| b.conflict.is_some()) {
                conflict = true;
                break;
            }
        }
        if !conflict {
            return Ok(false);
        }
        let (_, reserve) = self.extra_hand_conflict_reserve(actor, source)?;
        Ok(!self.immediate_declaration_entries_reserved(actor, reserve, Some(&source.id), true, None)?.is_empty())
    }

    // ts: Engine.beginActivate, the initiateHandConflictExtra branch
    pub(crate) fn begin_extra_hand_conflict(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let card = self.instance(instance_id)?;
        if self.host_text_blanked(card)?
            || !self.in_play(card)
            || card.neutralized_at_turn == Some(self.state.turn)
            || !self.can_rotate_for_activation(card, actor)?
        {
            return rejected("That additional conflict ability is unavailable.");
        }
        let required = match self.feint_duty(actor) {
            Some(duty) if self.feint_sheridans(actor)?.contains(&format!("activate:{instance_id}")) => {
                Some(duty.card_id.clone())
            }
            _ => None,
        };
        let candidates = required.as_ref().map(|id| BTreeSet::from([format!("declare:{id}")]));
        let (cost, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
        if self
            .immediate_declaration_entries_reserved(actor, reserve, Some(instance_id), true, candidates.as_ref())?
            .is_empty()
        {
            return rejected("No legal conflict card can be initiated.");
        }
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(&error);
        }
        self.begin_card_action(instance_id, "activate:default")?;
        self.rotate_for_activation(instance_id, actor)?;
        self.begin_immediate_declaration(actor, instance_id, true, required)?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
    }

    // ts: Engine.feintSheridans
    /// The Sheridan activations that can initiate the conflict a Feint duty requires.
    pub(crate) fn feint_sheridans(&self, actor: &str) -> EngineResult<Vec<String>> {
        let Some(duty) = self.feint_duty(actor) else { return Ok(Vec::new()) };
        if self.state.phase != PhaseName::Action || self.state.substep == "mercenary" {
            return Ok(Vec::new());
        }
        let required = BTreeSet::from([format!("declare:{}", duty.card_id)]);
        let mut out = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || self.host_text_blanked(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.action_banned(card, "activate")?
                || !self.behavior(card)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| c.initiate_hand_conflict_extra == Some(true))
                })
                || !self.can_rotate_for_activation(card, actor)?
            {
                continue;
            }
            let (_, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
            if !self
                .immediate_declaration_entries_reserved(actor, reserve, Some(&card.id), true, Some(&required))?
                .is_empty()
            {
                out.push(format!("activate:{}", card.id));
            }
        }
        Ok(out)
    }

    // ts: Engine.resolveActionNative, its Feint duty
    pub(crate) fn feint_option_allowed(&self, actor: &str, option: &str) -> EngineResult<()> {
        let feint = self.feint_sheridans(actor)?;
        if !feint.is_empty() && !feint.iter().any(|id| id == option) {
            return rejected("Feint requires the revealed conflict at your next legal opportunity.");
        }
        Ok(())
    }

    // ts: Engine.beginImmediateDeclaration
    pub(crate) fn begin_immediate_declaration(
        &mut self,
        actor: &str,
        event_id: &str,
        card_only: bool,
        required: Option<String>,
    ) -> EngineResult<()> {
        let generation = self.instance(event_id)?.entry_generation;
        let candidates = required.as_ref().map(|id| BTreeSet::from([format!("declare:{id}")]));
        self.state.immediate_declaration = Some(ImmediateDeclaration {
            required_card_id: required,
            actor: actor.to_owned(),
            event_id: event_id.to_owned(),
            generation,
            before_ids: self.state.conflicts.iter().map(|conflict| conflict.id.clone()).collect(),
            cursor: self.state.cursor,
            ordinal: self.action_chance_ordinal(actor),
            choosing: true,
            normal_slot: None,
            additional_action: None,
            card_only: Some(card_only),
        });
        let options = self.immediate_declaration_entries(actor, card_only, candidates.as_ref())?;
        if options.is_empty() {
            self.state.immediate_declaration = None;
            return Ok(());
        }
        let options: Vec<Value> = options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
        let partial = json!({
            "questionSourceId": event_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose a legal conflict source to initiate immediately.",
            "publicPrompt": format!("{} is choosing a conflict source.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("immediate-declaration-source")),
            ("eventId".to_owned(), json!(event_id)),
            ("generation".to_owned(), json!(generation)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the immediate-declaration-source answer
    pub(crate) fn finish_immediate_declaration_source(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let legal = match self.state.immediate_declaration.as_ref() {
            Some(frame)
                if frame.actor == actor
                    && pending.resume.get("eventId").and_then(Value::as_str) == Some(frame.event_id.as_str())
                    && pending.resume.get("generation").and_then(Value::as_i64) == Some(frame.generation) =>
            {
                let card_only = frame.card_only.unwrap_or(false);
                self.immediate_declaration_options(actor, card_only, None)?.iter().any(|id| id == option)
            }
            _ => false,
        };
        if !legal {
            return rejected("That conflict source is no longer legal.");
        }
        if let Some(frame) = self.state.immediate_declaration.as_mut() {
            frame.choosing = false;
        }
        self.faction_mut(actor)?.conflict_declared = false;
        self.resolve_declare(actor, option)
    }
}

// ts: Engine.extraConflictOpportunityPreview and its helpers
const SIMPLE_RULE_KEYS: [&str; 15] = [
    "conflictType", "resolveFirst", "rewardMargin", "multiSide", "war", "automaticOpposition", "onWin", "onLose",
    "winMarginOps", "forbidSustainIfWon", "targetFaction", "validateTargetEntries", "discardUnlessConverted",
    "racialTreaty", "doubleRacialDiplomacyAtResolution",
];
const SIMPLE_OPS: [&str; 8] = [
    "gainInfluence", "loseInfluence", "powerBonus", "transferInfluence", "transferInfluenceFromTarget",
    "gainBabylonInfluence", "loseBabylonInfluence", "adjustAllTensions",
];
const BOUNDARY_FRAME_KEYS: [&str; 8] =
    ["actor", "eventId", "generation", "beforeIds", "cursor", "ordinal", "choosing", "cardOnly"];
const BOUNDARY_PARTIAL_KEYS: [&str; 19] = [
    "agendaRoundSeparateReveal", "additionalDeclaration", "origin", "initiatorSeat", "type", "cardInstanceId",
    "behaviorId", "faceDown", "resolveFirst", "resolveLast", "rewardMargin", "multiSide", "war",
    "automaticOpposition", "initiationOperations", "alternateParticipationAbilities", "locationsCapturedIds",
    "locationsNeutralizedIds", "revealedCardId",
];

/// JavaScript truthiness of a JSON field.
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

fn number_of(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

/// What one Sheridan quote walk carries between its worlds.
struct ExtraWalk<'a> {
    actor: &'a str,
    source_id: &'a str,
    source_generation: i64,
    context: &'a Context,
    old_ids: BTreeSet<String>,
    covered: BTreeSet<String>,
    base_random: (i64, usize),
    nodes: usize,
    plans: Vec<Value>,
}

impl ExtraWalk<'_> {
    // ts: extraConflictOpportunityPreview's `walk`
    fn step(&mut self, mut world: Engine, depth: usize) -> EngineResult<bool> {
        self.nodes += 1;
        if self.nodes > 48 || depth > 4 {
            return Ok(false);
        }
        let actor = self.actor;
        if let Some(pending) = world.state.pending.clone() {
            if pending.chooser_seat != actor || pending.min != 1 || pending.max != 1 {
                return Ok(false);
            }
            let flow = pending.flow().unwrap_or("");
            let frame_ok = world.state.immediate_declaration.as_ref().is_some_and(|frame| {
                frame.actor == actor && frame.event_id == self.source_id && frame.generation == self.source_generation
            });
            if !frame_ok {
                return Ok(false);
            }
            if flow == "immediate-declaration-source" {
                if pending.visibility != PendingChoiceVisibility::Chooser {
                    return Ok(false);
                }
                for option in &pending.options {
                    let Some(id) = option.id.strip_prefix("declare:") else { return Ok(false) };
                    if !world.simple_extra_conflict(id)? {
                        return Ok(false);
                    }
                }
            } else if flow != "faction-conflict-target" || pending.visibility != PendingChoiceVisibility::Public {
                return Ok(false);
            }
            for option in &pending.options {
                let mut q = world.what_if_world(actor);
                q.planned(|q| q.resolve_option(actor, pending.clone(), std::slice::from_ref(&option.id)))?;
                if !self.step(q, depth + 1)? {
                    return Ok(false);
                }
            }
            return Ok(!pending.options.is_empty());
        }
        // Complete only the action's own deferred bookkeeping, never a choice.
        if let [next] = world.state.resume_stack.as_slice() {
            let next = next.clone();
            if next.r#type != PremonitionReplaysResumeStackType::AfterAction || next.actor != actor {
                return Ok(false);
            }
            world.state.resume_stack.pop();
            world.planned(|w| w.after_action(actor, next.substantive))?;
            if world.state.pending.is_some() {
                return Ok(false);
            }
        }
        if !world.state.resume_stack.is_empty()
            || world.state.immediate_declaration.is_some()
            || world.state.random_state != self.base_random.0
            || world.state.random_log.len() != self.base_random.1
            || self.plans.len() >= 16
        {
            return Ok(false);
        }
        let created: Vec<&ConflictState> =
            world.state.conflicts.iter().filter(|c| !self.old_ids.contains(&c.id)).collect();
        let [conflict] = created.as_slice() else { return Ok(false) };
        let Some(card_id) = conflict.card_instance_id.as_deref().filter(|id| !id.is_empty()) else {
            return Ok(false);
        };
        if !world.simple_extra_conflict(card_id)? {
            return Ok(false);
        }
        let conflict = (*conflict).clone();
        let opportunities = world.known_transfers_with_war_agenda(actor)?;
        let Some(strength) = world.public_conflict_strength(&conflict)? else { return Ok(false) };
        let required_margin = number_of(&strength, "requiredMargin");
        let mut reserve = BTreeSet::new();
        for old in world.state.conflicts.iter()
            .filter(|c| self.old_ids.contains(&c.id) && c.status == ConflictStateStatus::Initiated)
        {
            for (option, _) in world.participation_options(actor, old)? {
                let id = option.get("id").and_then(Value::as_str).unwrap_or("");
                if id.starts_with("support:") || id.starts_with("oppose:") {
                    reserve.extend(resources(&world, actor, id.split(':').nth(1).unwrap_or("")));
                }
            }
        }
        let mut future = world.what_if_world(actor);
        future.state.phase = PhaseName::Resolution;
        let prior = future.opportunity_power()?;
        let assets: Vec<(String, i64, bool)> = controlled(&world.state.instances, actor)
            .filter(|card| world.in_play(card))
            .map(|card| (card.id.clone(), card.normal_damage + card.severe_damage, card.neutralized))
            .collect();
        let mut reward = world.what_if_world(actor);
        let paid = |engine: &Engine| -> EngineResult<i64> {
            let payer = faction(&engine.state, actor)?;
            Ok(payer.applied_influence - payer.temporary_influence)
        };
        let paid_before = paid(&reward)?;
        if !commit(&mut reward, actor, &conflict.id, SupportOrOppose::Support, &reserve)? {
            return Ok(false);
        }
        let participation_cost = (paid(&reward)? - paid_before).max(0);
        reward.state.phase = PhaseName::Resolution;
        let (support, opposition) = reward.conflict_strength(reward_conflict(&reward, &conflict.id)?)?;
        let mut extra = 0.0_f64;
        for rival in active_factions(&world.state).filter(|f| f.seat_id != actor) {
            let mut rival_world = reward.what_if_world(actor);
            rival_world.state.phase = PhaseName::Action;
            if !commit(&mut rival_world, &rival.seat_id, &conflict.id, SupportOrOppose::Oppose, &BTreeSet::new())? {
                return Ok(false);
            }
            rival_world.state.phase = PhaseName::Resolution;
            let (_, against) = rival_world.conflict_strength(reward_conflict(&rival_world, &conflict.id)?)?;
            extra = extra.max(against - opposition);
        }
        let half = (extra * 0.5).ceil();
        let margin = support - opposition - half;
        {
            let c = reward.state.conflicts.iter_mut().find(|c| c.id == conflict.id)
                .ok_or(EngineError::Invariant("extraConflictOpportunityPreview: the forecast conflict"))?;
            c.support = super::helpers::safe_integer(support, "a forecast support")?;
            c.opposition = super::helpers::safe_integer(opposition + half, "a forecast opposition")?;
            c.won = Some(margin > 0.0);
            c.reward_threshold_met = Some(margin > 0.0 && margin >= required_margin);
        }
        reward.context.conflict_reward_context_id = Some(conflict.id.clone());
        reward.planned(|r| r.apply_conflict_card_rewards(&conflict.id))?;
        let additional = json!({
            "id": conflict.id, "seatId": actor, "influenceCost": participation_cost, "margin": number(margin)?,
            "requiredMargin": number(required_margin)?,
            "power": reward.opportunity_power_delta(&prior)?, "rating": reward.opportunity_rating_delta(&prior)?,
        });
        let mut losses = Vec::new();
        for (id, damage, neutralized) in &assets {
            let card = reward.state.instances.get(id);
            let removed = card.is_none_or(|card| !reward.in_play(card));
            let now = card.map_or(*damage, |card| card.normal_damage + card.severe_damage);
            let gained = (now - damage).max(0);
            let newly = !neutralized && card.is_some_and(|card| card.neutralized);
            if removed || gained != 0 || newly {
                losses.push(json!({"ref": id, "damage": gained, "neutralized": newly, "removed": removed}));
            }
        }
        let council = if reward.state.pending.is_some() { reward.extra_conflict_council_tree(actor)? } else { None };
        if reward.state.pending.is_some() && council.is_none()
            || reward.state.random_state != world.state.random_state
            || reward.state.random_log.len() != world.state.random_log.len()
        {
            return Ok(false);
        }
        let after = world.opportunity_control(actor, &self.covered)?;
        let impact = control_delta(&self.context.control, &after, self.source_id)?;
        let seat = faction(&world.state, actor)?;
        let mut plan = Map::new();
        if let Some(target) = &conflict.target_faction_seat {
            plan.insert("targetRef".to_owned(), json!(target));
        }
        plan.insert("additional".to_owned(), additional);
        if let Some(council) = council {
            plan.insert("additionalCouncil".to_owned(), council);
        }
        plan.insert("additionalLosses".to_owned(), Value::Array(losses));
        plan.insert("outcome".to_owned(), json!({
            "influenceCost": (seat.applied_influence - seat.temporary_influence - self.context.paid).max(0),
            "power": world.opportunity_power_delta(&self.context.power)?,
            "rating": world.opportunity_rating_delta(&self.context.power)?,
            "after": opportunities.into_iter()
                .filter(|row| row.get("id").and_then(Value::as_str) != Some(conflict.id.as_str()))
                .collect::<Vec<_>>(),
            "impact": impact,
        }));
        plan.insert("recruits".to_owned(), json!([]));
        self.plans.push(Value::Object(plan));
        Ok(true)
    }
}

fn reward_conflict<'e>(engine: &'e Engine, id: &str) -> EngineResult<&'e ConflictState> {
    engine.state.conflicts.iter().find(|c| c.id == id)
        .ok_or(EngineError::Invariant("extraConflictOpportunityPreview: the forecast conflict"))
}

/// A participant and the actor's leaders of it.
fn resources(engine: &Engine, actor: &str, reference: &str) -> Vec<String> {
    let mut out = vec![reference.to_owned()];
    out.extend(leaders_for_fleet(&engine.state, reference).into_iter()
        .filter(|card| card.controller_seat == actor).map(|card| card.id.clone()));
    out
}

/// One feasible greedy allocation of `seat`'s `role` participants; none is reused across conflicts.
fn commit(
    query: &mut Engine,
    seat: &str,
    conflict_id: &str,
    role: SupportOrOppose,
    reserved: &BTreeSet<String>,
) -> EngineResult<bool> {
    let prefix = if role == SupportOrOppose::Support { "support:" } else { "oppose:" };
    let random = (query.state.random_state, query.state.random_log.len());
    let conflict = reward_conflict(query, conflict_id)?.clone();
    let mut options: Vec<(String, f64)> = Vec::new();
    for (option, _) in query.participation_options(seat, &conflict)? {
        let id = option.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
        if !id.starts_with(prefix) {
            continue;
        }
        if resources(query, seat, id.split(':').nth(1).unwrap_or("")).iter().any(|r| reserved.contains(r)) {
            continue;
        }
        options.push((id, option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0)));
    }
    let mut collation = Ok(());
    options.sort_by(|a, b| {
        b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then_with(|| {
            crate::model::js::locale_compare(&a.0, &b.0).unwrap_or_else(|| {
                collation = Err(EngineError::Invariant("extraConflictOpportunityPreview: option IDs are built from generated instance IDs, which are ASCII"));
                std::cmp::Ordering::Equal
            })
        })
    });
    collation?;
    if options.len() > 24 {
        return Ok(false);
    }
    for (id, _) in options {
        let current = reward_conflict(query, conflict_id)?.clone();
        if !query.participation_options(seat, &current)?.iter()
            .any(|(option, _)| option.get("id").and_then(Value::as_str) == Some(id.as_str()))
        {
            continue;
        }
        query.planned(|q| q.participate(seat, &id))?;
        if query.state.pending.is_some()
            || !query.state.resume_stack.is_empty()
            || query.state.random_state != random.0
            || query.state.random_log.len() != random.1
        {
            return Ok(false);
        }
    }
    Ok(true)
}

impl Engine {
    // ts: extraConflictOpportunityPreview's `simple`
    /// A conflict card whose rule and results the forecast can settle natively.
    fn simple_extra_conflict(&self, id: &str) -> EngineResult<bool> {
        let Some(card) = self.state.instances.get(id) else { return Ok(false) };
        let behavior = self.behavior(card)?;
        let Some(rule) = behavior.as_ref().and_then(|b| b.conflict.as_ref()) else { return Ok(false) };
        let rule = serde_json::to_value(rule).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        let Some(fields) = rule.as_object() else { return Ok(false) };
        if truthy(fields.get("war")) || truthy(fields.get("multiSide")) {
            return Ok(false);
        }
        let on_win = fields.get("onWin").and_then(Value::as_array);
        if !truthy(fields.get("racialTreaty")) && on_win.is_none_or(Vec::is_empty) {
            return Ok(false);
        }
        let mut ops: Vec<&Value> = Vec::new();
        for key in ["onWin", "onLose"] {
            ops.extend(fields.get(key).and_then(Value::as_array).into_iter().flatten());
        }
        ops.extend(fields.get("winMarginOps").and_then(|m| m.get("ops")).and_then(Value::as_array).into_iter().flatten());
        for op in ops {
            let name = op.get("op").and_then(Value::as_str).unwrap_or("");
            if SIMPLE_OPS.contains(&name) {
                continue;
            }
            if name != "councilVote" {
                return Ok(false);
            }
            let spec = op.get("spec");
            let mut outcomes: Vec<&Value> = spec.and_then(|s| s.get("always")).and_then(Value::as_array).into_iter().flatten().collect();
            for key in ["pass", "fail"] {
                // TypeScript spreads both; a missing one throws, which the quote's catch drops.
                let list = spec.and_then(|s| s.get(key)).and_then(Value::as_array)
                    .ok_or_else(|| EngineError::Rejected(format!("A council vote without {key} outcomes.")))?;
                outcomes.extend(list);
            }
            if !outcomes.iter().all(|o| matches!(o.get("kind").and_then(Value::as_str), Some("actorInfluence" | "babylon"))) {
                return Ok(false);
            }
        }
        Ok(fields.keys().all(|key| SIMPLE_RULE_KEYS.contains(&key.as_str())))
    }

    // ts: Engine.extraConflictQuoteSafe
    pub(crate) fn extra_conflict_quote_safe(&self, actor: &str) -> EngineResult<bool> {
        let frame = self.state.immediate_declaration.as_ref();
        let reference = match (self.state.pending.as_ref(), frame) {
            (Some(pending), Some(frame))
                if pending.chooser_seat == actor && pending.flow() == Some("faction-conflict-target") && frame.actor == actor =>
            {
                pending.resume.get("partial").and_then(|p| p.get("cardInstanceId")).and_then(Value::as_str)
            }
            _ => None,
        };
        let mut allowed = None;
        if let (Some(id), Some(frame)) = (reference, frame)
            && let Some(card) = self.state.instances.get(id)
            && card.owner_seat == actor && card.controller_seat == actor && card.zone == ZoneName::Support
        {
            let event = self.state.instances.get(&frame.event_id);
            let sheridan = match event {
                Some(event) => self.behavior(event)?.is_some_and(|b| b.id == "character.john-sheridan"),
                None => false,
            };
            if sheridan {
                allowed = Some(id);
            }
        }
        for card in self.state.instances.values() {
            if card.face_down && self.in_play(card) && Some(card.id.as_str()) != allowed {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.extraConflictOpportunityPreview
    pub(super) fn extra_conflict_opportunity_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        context: Option<&Context>,
        boundary: Option<(&PendingChoice, &str)>,
    ) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some()
            || !self.behavior(source)?.is_some_and(|b| b.id == "character.john-sheridan")
            || !self.extra_conflict_quote_safe(actor)?
        {
            return Ok(None);
        }
        let owned;
        let context = match context {
            Some(context) => context,
            None => match caught_rejection(self.character_opportunity_context(actor))? {
                Some(context) => {
                    owned = context;
                    &owned
                }
                None => return Ok(None),
            },
        };
        Ok(caught_rejection(self.measure_extra_conflict(actor, source, context, boundary))?.flatten())
    }

    fn measure_extra_conflict(
        &self,
        actor: &str,
        source: &CardInstance,
        context: &Context,
        boundary: Option<(&PendingChoice, &str)>,
    ) -> EngineResult<Option<Value>> {
        let base = &context.initial.state;
        let old_ids: BTreeSet<String> = base.conflicts.iter().map(|c| c.id.clone()).collect();
        let covered: BTreeSet<String> = context.before.iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned)).collect();
        let mut q = context.initial.what_if_world(actor);
        if let Some((pending, option_id)) = boundary {
            // Rebuild a narrow, reviewed boundary from owned/visible references.
            let Some(frame) = self.state.immediate_declaration.as_ref() else { return Ok(None) };
            let frame_json = serde_json::to_value(frame).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            let flow = pending.flow().unwrap_or("");
            if frame.actor != actor || frame.event_id != source.id || frame.generation != source.entry_generation
                || frame.normal_slot == Some(true)
                || frame_json.as_object().is_some_and(|f| f.keys().any(|k| !BOUNDARY_FRAME_KEYS.contains(&k.as_str())))
                || frame.before_ids.iter().any(|id| !old_ids.contains(id))
                || pending.chooser_seat != actor || pending.min != 1 || pending.max != 1
            {
                return Ok(None);
            }
            q.state.immediate_declaration = Some(ImmediateDeclaration {
                required_card_id: None,
                actor: actor.to_owned(),
                event_id: source.id.clone(),
                generation: source.entry_generation,
                before_ids: frame.before_ids.clone(),
                cursor: frame.cursor,
                ordinal: frame.ordinal,
                choosing: frame.choosing,
                normal_slot: None,
                additional_action: None,
                card_only: Some(true),
            });
            let resume = if flow == "immediate-declaration-source" && pending.visibility == PendingChoiceVisibility::Chooser {
                json!({"flow": flow, "eventId": source.id, "generation": source.entry_generation})
            } else if flow == "faction-conflict-target" && pending.visibility == PendingChoiceVisibility::Public {
                let partial = pending.resume.get("partial").cloned().unwrap_or(Value::Null);
                let card = partial.get("cardInstanceId").and_then(Value::as_str).filter(|id| !id.is_empty())
                    .and_then(|id| base.instances.get(id));
                let Some(card) = card else { return Ok(None) };
                let fields = partial.as_object();
                let reveal = partial.get("agendaRoundSeparateReveal");
                let unsafe_partial = card.controller_seat != actor
                    || card.zone != ZoneName::Support
                    || partial.get("initiatorSeat").and_then(Value::as_str) != Some(actor)
                    || !q.simple_extra_conflict(&card.id)?
                    || reveal.is_some_and(|value| !value.is_boolean())
                    || fields.is_none_or(|f| f.keys().any(|k| !BOUNDARY_PARTIAL_KEYS.contains(&k.as_str())))
                    || partial.get("initiationOperations").and_then(Value::as_array).is_some_and(|ops| !ops.is_empty())
                    || fields.is_some_and(|f| f.values().any(|value| match value {
                        Value::Array(list) => !list.is_empty(),
                        Value::Null | Value::String(_) | Value::Bool(_) | Value::Number(_) => false,
                        Value::Object(_) => true,
                    }));
                if unsafe_partial {
                    return Ok(None);
                }
                json!({"flow": flow, "partial": partial, "sourceGeneration": card.entry_generation, "targetGenerations": {}})
            } else {
                return Ok(None);
            };
            if !pending.options.iter().any(|option| option.id == option_id) {
                return Ok(None);
            }
            let mut choice = serde_json::to_value(pending).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            let options: Vec<Value> = pending.options.iter().map(|o| json!({"id": o.id, "label": o.label})).collect();
            if let Some(fields) = choice.as_object_mut() {
                fields.insert("options".to_owned(), Value::Array(options));
                fields.insert("resume".to_owned(), resume);
            }
            let choice: PendingChoice = serde_json::from_value(choice).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            q.planned(|q| q.resolve_option(actor, choice, &[option_id.to_owned()]))?;
        } else {
            q.planned(|q| q.resolve_action(actor, &format!("activate:{}", source.id)))?;
        }
        let mut walk = ExtraWalk {
            actor,
            source_id: &source.id,
            source_generation: source.entry_generation,
            context,
            old_ids,
            covered,
            base_random: (base.random_state, base.random_log.len()),
            nodes: 0,
            plans: Vec::new(),
        };
        let complete = walk.step(q, 0)?;
        Ok((complete && !walk.plans.is_empty()).then(|| json!({
            "kind": "extra-conflict", "sourceRef": source.id, "before": context.before, "plans": walk.plans,
        })))
    }

    // ts: Engine.extraConflictChoicePreviews
    pub(crate) fn extra_conflict_choice_quotes(
        &self,
        actor: &str,
        source: &CardInstance,
        pending: &PendingChoice,
    ) -> EngineResult<Option<std::collections::BTreeMap<String, Value>>> {
        if !self.extra_conflict_quote_safe(actor)? {
            return Ok(None);
        }
        let Some(context) = caught_rejection(self.character_opportunity_context(actor))? else { return Ok(None) };
        let mut quotes = std::collections::BTreeMap::new();
        for option in &pending.options {
            if let Some(quote) = self.extra_conflict_opportunity_preview(actor, source, Some(&context), Some((pending, &option.id)))? {
                quotes.insert(option.id.clone(), quote);
            }
        }
        Ok(Some(quotes))
    }
}

fn caught_rejection<T>(result: EngineResult<T>) -> EngineResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(EngineError::Rejected(_)) => Ok(None),
        Err(error) => Err(error),
    }
}

/// The counters and baselines of one `extraConflictCouncilTree` walk.
struct CouncilWalk {
    actor: String,
    power: Vec<PowerRow>,
    babylon: i64,
    random: (i64, usize),
    margins: Vec<(String, f64)>,
    nodes: usize,
    leaves: usize,
}

impl CouncilWalk {
    fn step(&mut self, world: &mut Engine, depth: usize) -> EngineResult<Option<Value>> {
        self.nodes += 1;
        if self.nodes > 512 || depth > 24
            || world.state.random_state != self.random.0 || world.state.random_log.len() != self.random.1
        {
            return Ok(None);
        }
        let Some(pending) = world.state.pending.clone() else {
            if world.state.council_vote_effect.is_some() || world.state.vote_round.is_some()
                || !world.state.resume_stack.is_empty()
            {
                return Ok(None);
            }
            self.leaves += 1;
            if self.leaves > 128 {
                return Ok(None);
            }
            let mut margins = Vec::new();
            for (id, before) in &self.margins {
                let Some(conflict) = world.state.conflicts.iter().find(|c| c.id == *id) else { continue };
                let Some(strength) = world.public_conflict_strength(conflict)? else { continue };
                margins.push(json!({"conflictId": id, "before": number(*before)?,
                    "after": number(number_of(&strength, "support") - number_of(&strength, "opposition"))?}));
            }
            return Ok(Some(json!({
                "babylon": {"before": self.babylon, "after": world.state.babylon5_influence},
                "power": world.opportunity_power_delta(&self.power)?,
                "rating": world.opportunity_rating_delta(&self.power)?,
                "margins": margins,
            })));
        };
        if pending.visibility != PendingChoiceVisibility::Public {
            return Ok(None);
        }
        let flow = pending.flow().unwrap_or("");
        if flow == "council-vote-order" {
            // In the checked no-control/no-reactive-text currency subset, ballot order cannot
            // change the minimax pass/fail bound.
            let Some(first) = pending.options.first().map(|o| o.id.clone()) else { return Ok(None) };
            world.state.pending = None;
            let chooser = pending.chooser_seat.clone();
            world.planned(|w| w.resolve_option(&chooser, pending, &[first]))?;
            return self.step(world, depth + 1);
        }
        if flow != "vote" || pending.options.is_empty()
            || pending.options.iter().any(|o| !matches!(o.id.as_str(), "yes" | "no" | "abstain"))
        {
            return Ok(None);
        }
        let mut responses = Vec::new();
        for option in &pending.options {
            let mut child = Engine::new(world.state.clone(), world.content.clone());
            child.context.planning_actor = Some(self.actor.clone());
            child.context.conflict_reward_context_id.clone_from(&world.context.conflict_reward_context_id);
            let choice = child.state.pending.take().ok_or(EngineError::Invariant("a council ballot"))?;
            let chooser = choice.chooser_seat.clone();
            child.planned(|c| c.resolve_option(&chooser, choice, std::slice::from_ref(&option.id)))?;
            let Some(quote) = self.step(&mut child, depth + 1)? else { return Ok(None) };
            responses.push(json!({"optionId": option.id, "quote": quote}));
        }
        Ok(Some(json!({
            "babylon": {"before": self.babylon, "after": self.babylon}, "power": [], "rating": [], "margins": [],
            "responses": {"chooserSeat": pending.chooser_seat, "options": responses},
        })))
    }
}

impl Engine {
    // ts: Engine.extraConflictCouncilTree
    /// The public ballot tree of the forecast conflict's council vote. TypeScript walks `this`, so
    /// a ballot order is answered on this world itself.
    fn extra_conflict_council_tree(&mut self, actor: &str) -> EngineResult<Option<Value>> {
        let Some(effect) = self.state.council_vote_effect.as_ref() else { return Ok(None) };
        let effect_source = effect.source_id.clone();
        if self.context.planning_actor.is_none()
            || self.state.isa.exists
            || self.state.council_vote_controls.iter().flatten().any(|c| c.round_id.is_none())
        {
            return Ok(None);
        }
        for seat in active_factions(&self.state) {
            if !self.political_pull_sources(&seat.seat_id)?.is_empty() {
                return Ok(None);
            }
        }
        for card in self.state.instances.values() {
            if self.in_play(card) && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| {
                    e.host_diplomacy_per_council_yes == Some(true) || e.host_diplomacy_per_council_no == Some(true)
                }))
            {
                return Ok(None);
            }
        }
        let mut margins = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated || conflict.face_down || conflict.multi_side
                || conflict.card_instance_id.as_deref() == Some(effect_source.as_str())
            {
                continue;
            }
            if let Some(strength) = self.public_conflict_strength(conflict)? {
                margins.push((conflict.id.clone(), number_of(&strength, "support") - number_of(&strength, "opposition")));
            }
        }
        let mut walk = CouncilWalk {
            actor: actor.to_owned(),
            power: self.opportunity_power()?,
            babylon: self.state.babylon5_influence,
            random: (self.state.random_state, self.state.random_log.len()),
            margins,
            nodes: 0,
            leaves: 0,
        };
        walk.step(self, 0)
    }
}
