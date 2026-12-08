//! The public quotes of coordinated fire: every joint attack the event could make, or the one
//! waiting for its return-damage choice, played out on a redacted planning world.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    opportunity::PowerRow,
    protection_previews::measured_control_delta,
};
use crate::model::{
    CardInstance, Commitment, CoordinatedAttack, CoordinatedAttackPhase, CoordinatedAttackStage,
    EventBehaviorSelection, PendingChoice, PendingChoiceVisibility,
};
use serde_json::{Map, Value, json};
use std::cell::Cell;

/// The context fields a return quote can rebuild; any other makes the frame opaque.
const PUBLIC_CONTEXT_FIELDS: [&str; 18] = [
    "priorCommitments",
    "historyId",
    "attackerRace",
    "targetRace",
    "attackerLoyalties",
    "targetLoyalties",
    "targetType",
    "attackerGeneration",
    "targetGeneration",
    "attackerId",
    "targetId",
    "conflictId",
    "actor",
    "attackOption",
    "forceHalfOnTarget",
    "returnSource",
    "halveAttackerDamage",
    "deferredAttackerMark",
];

fn wire<T: serde::Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("a joint attack record: {error}")))
}

/// An outcome that depends on another seat's answer.
fn joint_responses(responses: &Value) -> Value {
    json!({"influenceCost": 0, "rotationRefs": [], "power": [], "rating": [], "losses": [], "responses": responses})
}

/// The return choice a joint attack waits for.
fn return_choice(world: &Engine) -> Option<PendingChoice> {
    world
        .state
        .pending
        .clone()
        .filter(|pending| pending.flow() == Some("coordinated-return"))
}

/// What a card in play looked like before the joint attack.
struct Asset {
    id: String,
    seat: String,
    damage: i64,
    neutralized: bool,
    rotated: bool,
}

/// The readings the joint attacks are compared with.
struct JointQuote {
    actor: String,
    action_actor: String,
    paid: i64,
    power: Vec<PowerRow>,
    control: Value,
    assets: Vec<Asset>,
}

impl Engine {
    // ts: Engine.coordinatedFirePreviews
    /// `None` is TypeScript's `undefined`, which a rejected branch also gives.
    pub(crate) fn coordinated_fire_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selection: Option<&[String]>,
        target_key: Option<&str>,
        return_ref: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let coordinated = self.behavior(source)?.is_some_and(|behavior| {
            behavior.event.as_ref().and_then(|event| event.selection)
                == Some(EventBehaviorSelection::CoordinatedFire)
        });
        if !coordinated || self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        match self.measure_coordinated_fire(actor, source, selection, target_key, return_ref) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    /// The joint attack waiting for its return choice, rebuilt from the public world `base`.
    fn public_return_frame(&self, base: &Engine) -> EngineResult<Option<CoordinatedAttack>> {
        let Some(frame) = self.state.coordinated_attack.as_ref() else {
            return Ok(None);
        };
        let Some(conflict) = base
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == frame.conflict_id && !conflict.face_down)
        else {
            return Ok(None);
        };
        let Some(target) = base.state.instances.get(&frame.target_id) else {
            return Ok(None);
        };
        if frame.phase != CoordinatedAttackPhase::Pre
            || frame.stage != CoordinatedAttackStage::Prelude
            || frame.return_id.as_deref().is_some_and(|id| !id.is_empty())
            || frame.contexts.len() != 2
            || !base.state.instances.contains_key(&frame.source_id)
            || frame
                .attackers
                .iter()
                .any(|entry| base.state.instances.get(&entry.id).is_none_or(|card| card.face_down))
        {
            return Ok(None);
        }
        for context in &frame.contexts {
            let opaque = wire(context)?
                .as_object()
                .is_none_or(|fields| fields.keys().any(|key| !PUBLIC_CONTEXT_FIELDS.contains(&key.as_str())));
            if opaque || context.force_half_on_target == Some(true) {
                return Ok(None);
            }
        }
        let mut contexts = Vec::new();
        for (index, (entry, original)) in frame.attackers.iter().zip(&frame.contexts).enumerate() {
            let history = base.state.attack_history.iter().flatten().find(|history| {
                Some(&history.id) == original.history_id.as_ref()
                    && history.attacker_id == entry.id
                    && history.target_id == frame.target_id
            });
            let Some(history) = history else {
                return Ok(None);
            };
            let record = wire(history)?;
            let attacker = base.instance(&entry.id)?;
            if record.get("conflictId").and_then(Value::as_str) != Some(conflict.id.as_str())
                || attacker.entry_generation != entry.generation
                || target.entry_generation != frame.target_generation
            {
                return Ok(None);
            }
            let reader = base.reader();
            let attacker_loyalties = json!(reader.effective_loyalties(attacker, &*base.def(attacker)?)?);
            let target_loyalties = json!(reader.effective_loyalties(target, &*base.def(target)?)?);
            if original.attacker_loyalties.as_ref().is_some_and(|known| json!(known) != attacker_loyalties)
                || original.target_loyalties.as_ref().is_some_and(|known| json!(known) != target_loyalties)
            {
                return Ok(None);
            }
            let later: Vec<&str> = frame.attackers.iter().skip(index).map(|entry| entry.id.as_str()).collect();
            let prior: Vec<&Commitment> = conflict
                .commitments
                .iter()
                .filter(|commitment| {
                    !later.contains(&commitment.instance_id.as_str())
                        && !later.contains(&commitment.leading_fleet_id.as_deref().unwrap_or(""))
                })
                .collect();
            let mut context = json!({
                "priorCommitments": prior, "historyId": history.id, "targetRace": base.race(target)?,
                "attackerLoyalties": attacker_loyalties, "targetLoyalties": target_loyalties,
                "targetType": "fleet", "attackerGeneration": entry.generation,
                "targetGeneration": target.entry_generation, "attackerId": entry.id, "targetId": target.id,
                "conflictId": conflict.id, "actor": frame.actor,
                "attackOption": format!("attack:{}:{}:{}", entry.id, target.id, conflict.id),
                "forceHalfOnTarget": false,
            });
            if let Some(fields) = context.as_object_mut() {
                if let Some(race) = record.get("attackerRace") {
                    fields.insert("attackerRace".to_owned(), race.clone());
                }
                if let Some(ability) = &original.return_source {
                    fields.insert("returnSource".to_owned(), wire(ability)?);
                }
            }
            contexts.push(context);
        }
        literal(json!({
            "actor": frame.actor, "sourceId": frame.source_id, "conflictId": conflict.id,
            "targetId": frame.target_id, "targetGeneration": frame.target_generation,
            "attackers": frame.attackers, "phase": "pre", "index": 2, "stage": "prelude", "contexts": contexts,
        }))
        .map(Some)
    }

    fn measure_coordinated_fire(
        &self,
        actor: &str,
        source: &CardInstance,
        selection: Option<&[String]>,
        target_key: Option<&str>,
        return_ref: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let mut initial = self.planning_world(actor)?;
        // The quiet public world has no joint attack; a return quote puts the rebuilt one back.
        let mut frame = None;
        if return_ref.is_some() {
            let Some(public) = self.public_return_frame(&initial)? else {
                return Ok(None);
            };
            initial.state.coordinated_attack = Some(public.clone());
            frame = Some(public);
        }
        let quote = JointQuote {
            actor: actor.to_owned(),
            action_actor: frame.as_ref().map_or(actor, |joint| joint.actor.as_str()).to_owned(),
            paid: initial.paid_influence(actor)?,
            power: initial.opportunity_power()?,
            control: initial.planned(|initial| initial.control_measure(actor, false))?,
            assets: initial
                .state
                .instances
                .values()
                .filter(|card| initial.in_play(card))
                .map(|card| Asset {
                    id: card.id.clone(),
                    seat: card.controller_seat.clone(),
                    damage: card.normal_damage + card.severe_damage,
                    neutralized: card.neutralized,
                    rotated: card.rotated,
                })
                .collect(),
        };
        let plans: Vec<(Vec<String>, String, String)> = match frame {
            Some(joint) => vec![(
                joint.attackers.into_iter().map(|entry| entry.id).collect(),
                joint.target_id,
                joint.conflict_id,
            )],
            None => initial
                .coordinated_options(actor)?
                .into_iter()
                .filter(|plan| {
                    selection.is_none_or(|ids| plan.ids.iter().all(|id| ids.contains(id)))
                        && target_key.is_none_or(|key| format!("{}|{}", plan.conflict_id, plan.target_id) == key)
                })
                .map(|plan| (plan.ids.to_vec(), plan.target_id, plan.conflict_id))
                .collect(),
        };
        if plans.len() > 16 {
            return Ok(None);
        }
        let mut out = Vec::new();
        for (ids, target_id, conflict_id) in plans {
            let mut q = initial.what_if_world(actor);
            if let Some(chosen) = return_ref {
                if !ids.iter().any(|id| id == chosen) {
                    continue;
                }
                let options: Vec<Value> = ids.iter().map(|id| json!({"id": id, "label": id})).collect();
                let pending: PendingChoice = literal(json!({
                    "decisionId": "coordinated-planning", "chooserSeat": actor, "kind": "target",
                    "optional": false, "visibility": "public", "prompt": "Return damage",
                    "publicPrompt": "Return damage", "options": options, "min": 1, "max": 1,
                    "resume": {"flow": "coordinated-return"},
                }))?;
                q.planned(|q| q.resolve_option(actor, pending, &[chosen.to_owned()]))?;
            } else {
                let mut generations = Map::new();
                for id in &ids {
                    generations.insert(id.clone(), json!(initial.instance(id)?.entry_generation));
                }
                let plan = json!({
                    "sourceGeneration": source.entry_generation, "ids": ids, "generations": generations,
                    "coordinatedTarget": {
                        "id": target_id, "generation": initial.instance(&target_id)?.entry_generation,
                        "conflictId": conflict_id,
                    },
                });
                q.planned(|q| {
                    q.finish_play_with(actor, &source.id, None, &super::play_command::PlayChoices {
                        selection: Some(plan),
                        ..Default::default()
                    })
                })?;
            }
            let nodes = Cell::new(0);
            let Some(outcome) = self.joint_walk(&quote, &target_id, q, 0, &nodes)? else {
                continue;
            };
            let mut row = Map::new();
            row.insert("selectionRefs".to_owned(), json!(ids));
            row.insert("targetRef".to_owned(), json!(target_id));
            row.insert("conflictId".to_owned(), json!(conflict_id));
            if let Some(chosen) = return_ref {
                row.insert("returnRef".to_owned(), json!(chosen));
            }
            row.insert("outcome".to_owned(), outcome);
            out.push(Value::Object(row));
        }
        Ok(Some(out))
    }

    /// ts: `walk` of coordinatedFirePreviews
    fn joint_walk(
        &self,
        quote: &JointQuote,
        target_id: &str,
        mut world: Engine,
        depth: usize,
        nodes: &Cell<usize>,
    ) -> EngineResult<Option<Value>> {
        if depth > 8 || nodes.get() > 64 {
            return Ok(None);
        }
        let response = world.state.pending.clone().filter(|pending| {
            pending.flow() == Some("response")
                && pending.visibility == PendingChoiceVisibility::Public
                && matches!(pending.options.as_slice(), [only] if only.id == "decline")
        });
        if let Some(response) = response {
            nodes.set(nodes.get() + 1);
            world.state.pending = None;
            let chooser = response.chooser_seat.clone();
            world.planned(|world| world.resolve_option(&chooser, response, &["decline".to_owned()]))?;
            return self.joint_walk(quote, target_id, world, depth + 1, nodes);
        }
        let mut measure = |native: &mut Engine| self.joint_outcome(quote, target_id, native, depth, nodes);
        self.public_play_response_walk(&quote.actor, world, nodes, &mut measure, &|responses, _| {
            joint_responses(&responses)
        })
    }

    fn joint_outcome(
        &self,
        quote: &JointQuote,
        target_id: &str,
        native: &mut Engine,
        depth: usize,
        nodes: &Cell<usize>,
    ) -> EngineResult<Option<Value>> {
        if let Some(pending) = return_choice(native) {
            if pending.visibility != PendingChoiceVisibility::Public || pending.options.len() != 2 {
                return Ok(None);
            }
            let mut options = Vec::new();
            for option in &pending.options {
                let mut child = native.what_if_world(&quote.actor);
                child.planned(|child| {
                    child.resolve_option(&pending.chooser_seat, pending.clone(), std::slice::from_ref(&option.id))
                })?;
                let Some(outcome) = self.joint_walk(quote, target_id, child, depth + 1, nodes)? else {
                    return Ok(None);
                };
                options.push(json!({"optionId": option.id, "quote": outcome}));
            }
            return Ok(Some(joint_responses(&json!({"chooserSeat": pending.chooser_seat, "options": options}))));
        }
        let mut settled: Option<Engine> = None;
        native.replacement_followup_branches(&quote.action_actor, 1, &mut |done, steps| {
            if steps.iter().all(|step| {
                step.get("flow").and_then(Value::as_str) == Some("response")
                    && step.get("optionId").and_then(Value::as_str) == Some("decline")
            }) {
                settled = Some(done.clone());
            }
            Ok(())
        })?;
        let Some(mut done) = settled else {
            if return_choice(native).is_some() {
                return self.joint_walk(quote, target_id, native.clone(), depth + 1, nodes);
            }
            return Ok(None);
        };
        if done.state.coordinated_attack.is_some() || done.state.attack_context.is_some() {
            return Ok(None);
        }
        let actor = quote.actor.as_str();
        let seat = faction(&done.state, actor)?;
        let cost = (seat.applied_influence - seat.temporary_influence - quote.paid).max(0);
        let mut rotated = Vec::new();
        let mut losses = Vec::new();
        for asset in &quote.assets {
            let card = done.state.instances.get(&asset.id);
            if asset.seat == actor && !asset.rotated && card.is_some_and(|card| card.rotated) {
                rotated.push(asset.id.clone());
            }
            let removed = card.is_none_or(|card| !done.in_play(card));
            let damage =
                (card.map_or(asset.damage, |card| card.normal_damage + card.severe_damage) - asset.damage).max(0);
            let neutralized = !asset.neutralized && card.is_some_and(|card| card.neutralized);
            if removed || damage != 0 || neutralized {
                losses.push(json!({
                    "ref": asset.id, "seatId": asset.seat, "damage": damage, "neutralized": neutralized,
                    "removed": removed,
                }));
            }
        }
        let power = done.opportunity_power_delta(&quote.power)?;
        let rating = done.opportunity_rating_delta(&quote.power)?;
        let after = done.planned(|done| done.control_measure(actor, false))?;
        let impact: Map<String, Value> =
            measured_control_delta(&quote.control, &after, target_id).into_iter().collect();
        Ok(Some(json!({
            "influenceCost": cost, "rotationRefs": rotated, "power": power, "rating": rating,
            "impact": impact, "losses": losses,
        })))
    }
}
