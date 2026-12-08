//! Time Jump: the next-turn forecast of a discarded conflict, the target prompt of the
//! declaration and its answer.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::{
    CardType, ConflictStateStatus, DeferredPoliticalRulesKind, FactionStateScheduledInfluence,
    PendingChoice, PhaseName, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

const CHANGED: &str = "That Time Jump target changed.";

/// `(grant.endTurn ?? grant.turn)`
fn grant_end(grant: &FactionStateScheduledInfluence) -> f64 {
    grant.end_turn.map_or(grant.turn as f64, |end| end.0)
}

impl Engine {
    // ts: Engine.timeJumpCandidates
    pub(crate) fn time_jump_candidates(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut candidates = Vec::new();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Discard
                && self.def(card)?.primary_type == CardType::Conflict
                && self.time_jump_forecast(actor, &card.id)?
            {
                candidates.push(card.id.clone());
            }
        }
        Ok(candidates)
    }

    // ts: Engine.timeJumpForecastReadyCard
    fn time_jump_forecast_ready_card(&mut self, card_id: &str) -> EngineResult<bool> {
        let turn = self.state.turn;
        let Some(card) = self.state.instances.get(card_id) else {
            return Ok(false);
        };
        if !card.rotated
            || !self.in_play(card)
            || self.reaction_card_ready_skip(card)
            || card
                .ready_skips
                .iter()
                .flatten()
                .any(|skip| skip.generation == card.entry_generation && skip.turn == turn)
            || self.host_readying_blocked(card)?
        {
            return Ok(false);
        }
        let generation = card.entry_generation;
        let sustained = card.sustained_ability.is_some();
        let controller = card.controller_seat.clone();
        let cost = self.host_ready_influence_cost(card)?;
        if !cost.is_finite()
            || cost > self.payment_spendable(faction(&self.state, &controller)?)?
            || cost > 0.0 && self.pay_influence(&controller, cost)?.is_some()
        {
            return Ok(false);
        }
        self.instance_mut(card_id)?.rotated = false;
        self.discard_paid_ready_aftermaths(card_id)?;
        let card = self.instance_mut(card_id)?;
        card.leader_of = None;
        card.additional_leader_of = None;
        card.sustain_leadership = false;
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.source_id == card_id
                && action.generation == generation
                && (action.boost.is_some()
                    || js::truthy_str(action.leading_fleet_id.as_deref()))
            {
                action.stopped = Some(true);
            }
        }
        if sustained {
            self.stop_sustained_ability(card_id)?;
        }
        Ok(true)
    }

    // ts: Engine.timeJumpForecastFreeReadies
    fn time_jump_forecast_free_readies(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for _ in 0..ids.len() {
            let mut changed = false;
            for id in &ids {
                if self.host_ready_influence_cost(self.instance(id)?)? == 0.0 && self.time_jump_forecast_ready_card(id)? {
                    changed = true;
                }
            }
            if !changed {
                return Ok(());
            }
        }
        Ok(())
    }

    // ts: Engine.timeJumpForecast
    /// Whether a copy of the match, advanced to the next turn's Conflict round, would accept the
    /// discarded conflict from the actor's hand.
    pub(crate) fn time_jump_forecast(&self, actor: &str, card_id: &str) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        if self.def(card)?.primary_type != CardType::Conflict
            || card.zone != ZoneName::Discard
            || self.context.time_jump_forecast_path.contains(card_id)
        {
            return Ok(false);
        }
        let generation = card.entry_generation;
        let mut world = Engine::new(self.state.clone(), self.content.clone());
        world.context.time_jump_forecast_path = self.context.time_jump_forecast_path.clone();
        world
            .context
            .time_jump_forecast_path
            .insert(card_id.to_owned());
        world.context.time_jump_forecast_stop = true;
        world.advance_forecast_turn()?;
        let turn = world.state.turn;
        let skipped = world
            .state
            .deferred_political_rules
            .iter()
            .flatten()
            .any(|rule| {
                rule.kind == DeferredPoliticalRulesKind::SkipReady
                    && rule.settled != Some(true)
                    && rule.turn == turn
            });
        if !skipped {
            let readying: Vec<String> = world
                .state
                .factions
                .iter()
                .filter(|seat| !world.reaction_ready_skip(&seat.seat_id))
                .map(|seat| seat.seat_id.clone())
                .collect();
            for seat in world
                .state
                .factions
                .iter_mut()
                .filter(|seat| readying.contains(&seat.seat_id))
            {
                seat.applied_influence = 0;
                seat.restricted_restorations = Some(Vec::new());
            }
            world.time_jump_forecast_free_readies()?;
        }
        // One rotated initiator or sponsor can need a paid ready, so each is tried separately.
        let mut branches = vec![None];
        if !skipped {
            for card in world.state.instances.values() {
                if card.controller_seat == actor
                    && card.rotated
                    && world.in_play(card)
                    && !card.neutralized
                    && !world.reaction_card_ready_skip(card)
                    && !card
                        .ready_skips
                        .iter()
                        .flatten()
                        .any(|skip| skip.generation == card.entry_generation && skip.turn == turn)
                    && !world.host_readying_blocked(card)?
                    && world.host_ready_influence_cost(card)? > 0.0
                {
                    branches.push(Some(card.id.clone()));
                }
            }
        }
        let last = branches.len() - 1;
        let mut ready = Some(world);
        for (index, paid) in branches.into_iter().enumerate() {
            let world = if index == last { ready.take() } else { ready.clone() };
            let mut world = world.ok_or(EngineError::Invariant("the forecast's ready state"))?;
            if let Some(paid) = paid {
                if !world.time_jump_forecast_ready_card(&paid)? {
                    continue;
                }
                world.time_jump_forecast_free_readies()?;
            }
            if world.time_jump_forecast_branch(actor, card_id, generation)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// One readiness branch of the forecast, on its own copy of the match.
    fn time_jump_forecast_branch(mut self, actor: &str, card_id: &str, generation: i64) -> EngineResult<bool> {
        let world = &mut self;
        world.state.phase = PhaseName::Conflict;
        let seat = world
            .state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))?;
        seat.conflict_declared = false;
        seat.extra_card_conflict_used = Some(false);
        seat.extra_card_conflicts_used = Some(0);
        let Some(copy) = world.state.instances.get_mut(card_id).filter(|copy| {
            copy.entry_generation == generation && copy.zone == ZoneName::Discard
        }) else {
            return Ok(false);
        };
        copy.owner_seat = actor.to_owned();
        copy.controller_seat = actor.to_owned();
        copy.zone = ZoneName::Hand;
        copy.face_down = true;
        let copy = world.instance(card_id)?;
        let first_action = world
            .behavior(copy)?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|c| c.first_action_only))
            == Some(true);
        if first_action {
            world.state.phase = PhaseName::Action;
            world.set_action_chance(actor)?;
            world.context.agenda_round_immediate_quote = true;
        }
        match world.try_forecast_declaration(actor, card_id) {
            // An unavailable native requirement rejects this readiness branch.
            Err(EngineError::Rejected(_)) => Ok(false),
            result => result,
        }
    }

    /// The forecast's turn change: scheduled influence expires, refills and activates.
    fn advance_forecast_turn(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        for seat in &mut self.state.factions {
            let ending: i64 = seat
                .scheduled_influence
                .iter()
                .flatten()
                .filter(|grant| {
                    grant_end(grant) == turn as f64
                        && grant.activated == Some(true)
                        && grant.suspended != Some(true)
                        && grant.purpose.is_none()
                })
                .map(|grant| grant.remaining.unwrap_or(grant.amount))
                .sum();
            seat.temporary_influence = (seat.temporary_influence - ending).max(0);
            let mut grants = seat.scheduled_influence.take().unwrap_or_default();
            grants.retain(|grant| grant_end(grant) > turn as f64);
            seat.scheduled_influence = Some(grants);
        }
        self.state.turn += 1;
        let turn = self.state.turn;
        self.state.phase = PhaseName::Ready;
        self.state.pending = None;
        self.state
            .conflicts
            .retain(|conflict| conflict.status == ConflictStateStatus::Resolved);
        let mut rules = self.state.turn_rules.take().unwrap_or_default();
        rules.retain(|rule| rule.end_turn >= turn);
        self.state.turn_rules = Some(rules);
        for seat in &mut self.state.factions {
            let mut temporary = seat.temporary_influence;
            for grant in seat.scheduled_influence.iter_mut().flatten() {
                if grant.activated == Some(true)
                    && !js::truthy_str(grant.source_id.as_deref())
                    && grant.turn < turn
                    && grant_end(grant) >= turn as f64
                {
                    if grant.purpose.is_none() {
                        temporary += grant.amount - grant.remaining.unwrap_or(grant.amount);
                    }
                    grant.remaining = Some(grant.amount);
                }
            }
            seat.temporary_influence = temporary;
        }
        for index in 0..self.state.factions.len() {
            let due: Vec<usize> = self
                .state
                .factions
                .get(index)
                .and_then(|seat| seat.scheduled_influence.as_ref())
                .into_iter()
                .flatten()
                .enumerate()
                .filter(|(_, grant)| grant.turn == turn && grant.activated != Some(true))
                .map(|(position, _)| position)
                .collect();
            for position in due {
                let seat = self
                    .state
                    .factions
                    .get(index)
                    .ok_or(EngineError::Invariant("a seat is missing"))?;
                let mark = seat
                    .scheduled_influence
                    .as_ref()
                    .and_then(|grants| grants.get(position))
                    .and_then(|grant| grant.mark_at_activation);
                let marked = match mark {
                    Some(mark) => Some(self.faction_mark_total(seat, mark)?),
                    None => None,
                };
                let seat = self
                    .state
                    .factions
                    .get_mut(index)
                    .ok_or(EngineError::Invariant("a seat is missing"))?;
                let grant = seat
                    .scheduled_influence
                    .as_mut()
                    .and_then(|grants| grants.get_mut(position))
                    .ok_or(EngineError::Invariant("a scheduled grant is missing"))?;
                if let Some(marked) = marked {
                    grant.amount = crate::engine::helpers::safe_integer(marked, "scheduled grant")?;
                }
                let amount = grant.amount;
                let spendable = grant.purpose.is_none();
                grant.remaining = Some(amount);
                grant.activated = Some(true);
                if spendable {
                    seat.temporary_influence += amount;
                }
            }
        }
        Ok(())
    }

    /// `(q.state.actionChances ??= {})[actor] = { turn, count: 0 }`
    fn set_action_chance(&mut self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        let chance = serde_json::from_value(json!({ "turn": turn, "count": 0 })).map_err(|error| {
            EngineError::Unrepresentable(format!("an action chance: {error}"))
        })?;
        self.state
            .action_chances
            .get_or_insert_default()
            .insert(actor.to_owned(), chance)?;
        Ok(())
    }

    /// The forecast's declaration: accepted when the conflict is added or a further choice with
    /// enough options is asked.
    fn try_forecast_declaration(&mut self, actor: &str, card_id: &str) -> EngineResult<bool> {
        let copy = self.instance(card_id)?;
        if !self.card_conflict_offer_legal(actor, copy, false, false)? {
            return Ok(false);
        }
        let prior: Vec<String> = self.state.conflicts.iter().map(|c| c.id.clone()).collect();
        self.resolve_declare(actor, &format!("declare:{card_id}"))?;
        Ok(self.state.conflicts.iter().any(|conflict| {
            !prior.contains(&conflict.id) && conflict.card_instance_id.as_deref() == Some(card_id)
        }) || self
            .state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.options.len() as f64 >= pending.min as f64))
    }

    // ts: Engine.timeJumpPrompt
    pub(crate) fn time_jump_prompt(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
    ) -> EngineResult<()> {
        let candidates = self.time_jump_candidates(actor)?;
        if candidates.is_empty() {
            return rejected("No discarded conflict can be initiated next turn.");
        }
        let source_id = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a Time Jump without a source"))?;
        let source_generation = self.instance(source_id)?.entry_generation;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &candidates {
            let card = self.instance(id)?;
            options.push(json!({ "id": id, "label": self.def(card)?.name }));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("time-jump-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        resume.insert("sourceGeneration".to_owned(), json!(source_generation));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Choose the discarded conflict for Time Jump.",
            "publicPrompt": format!("{} is choosing a future conflict.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.timeJumpFinish
    pub(crate) fn time_jump_finish(
        &mut self,
        actor: &str,
        id: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let partial = match pending
            .resume
            .get("partial")
            .map(serde_json::to_value)
            .transpose()
            .map_err(|error| {
                EngineError::Unrepresentable(format!("a Time Jump declaration: {error}"))
            })? {
            // TypeScript reads `partial.cardInstanceId`: a TypeError.
            None | Some(Value::Null) => {
                return Err(EngineError::Invariant("timeJumpFinish: no declaration"));
            }
            // Any other value has no source, which the check below rejects.
            Some(Value::Object(partial)) => partial,
            Some(_) => Map::new(),
        };
        let source = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .and_then(|source| self.state.instances.get(source));
        let source_live = source.is_some_and(|source| {
            source.controller_seat == actor
                && source.zone == ZoneName::Support
                && pending
                    .resume
                    .get("sourceGeneration")
                    .and_then(Value::as_i64)
                    == Some(source.entry_generation)
        });
        let target = self.state.instances.get(id).filter(|target| {
            pending
                .resume
                .get("entries")
                .and_then(|entries| entries.get(id))
                .and_then(Value::as_i64)
                == Some(target.entry_generation)
        });
        let Some(generation) = target.map(|target| target.entry_generation) else {
            return rejected(CHANGED);
        };
        if !source_live || !self.time_jump_forecast(actor, id)? {
            return rejected(CHANGED);
        }
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("a Time Jump conflict is missing"))?;
        conflict.target_card_id = Some(id.to_owned());
        conflict.target_card_generation = Some(generation);
        self.state.cursor += 1;
        self.prompt_conflict()
    }
}

