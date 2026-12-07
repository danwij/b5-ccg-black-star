//! The contextual control previews: what an action would change in the conflicts, threats and
//! recruitment costs, measured on a public what-if copy.

use super::{
    Engine,
    action_options::activated_of,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::faction,
    protection_previews::{integral, measured_control_delta},
};
use crate::model::{CardInstance, CardType};
use serde_json::{Map, Value, json};

/// The `readyActionMeasures` reading of one world.
struct ReadyMeasures {
    before: Value,
    recruits: Vec<(Value, Option<f64>)>,
    income: Vec<Value>,
    paid: i64,
}

impl Engine {
    // ts: Engine.readyActionMeasures
    fn ready_action_measures(&mut self, actor: &str) -> EngineResult<ReadyMeasures> {
        let before = self.control_measure(actor, true)?;
        // planningRecruitments(actor, ["character"])
        let characters: Vec<String> = self.hand(actor)?.into_iter()
            .map(|card| Ok((card.id.clone(), self.def(card)?.primary_type == CardType::Character)))
            .collect::<EngineResult<Vec<_>>>()?
            .into_iter().filter(|(_, character)| *character).map(|(id, _)| id).collect();
        let recruits = self.planning_recruitments(actor)?.into_iter()
            .filter(|recruit| recruit.card.get("viewRef").and_then(Value::as_str)
                .is_some_and(|id| characters.iter().any(|kept| kept == id)))
            .map(|recruit| (recruit.card, recruit.cost))
            .collect();
        let income = self.known_transfers_with_war_agenda(actor)?;
        let seat = faction(&self.state, actor)?;
        Ok(ReadyMeasures { before, recruits, income, paid: seat.applied_influence - seat.temporary_influence })
    }

    // ts: Engine.readyActionControlPreviews (Hour of the Wolf and Shal Mayan)
    /// `None` is `undefined`. A rejected branch drops its target; an untranslated path fails.
    pub(crate) fn ready_action_control_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let event = id.as_deref() == Some("event.hour-of-the-wolf");
        let active = id.as_deref() == Some("character.shal-mayan");
        if (!event && !active)
            || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
            || if event { source.zone != crate::model::ZoneName::Hand } else { !self.in_play(source) }
        {
            return Ok(None);
        }
        match self.measure_ready_action(actor, source, target_id, event, active) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    fn measure_ready_action(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
        event: bool,
        active: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let mut initial = self.planning_world(actor)?;
        let card = initial.instance(&source.id)?.clone();
        let behavior = initial.behavior(&card)?;
        let ability = behavior.as_deref().and_then(|b| activated_of(b)).cloned();
        let mut targets = Vec::new();
        if event {
            let Some(rule) = behavior.as_ref().and_then(|b| b.event.clone()) else { return Ok(None) };
            if !initial.event_play_legal(actor, &card)? {
                return Ok(None);
            }
            for target in initial.ordinary_event_targets(actor, &card, &rule)? {
                targets.push(target.id.clone());
            }
        } else {
            let Some(ability) = ability.as_ref() else { return Ok(None) };
            if !initial.shared_activation_available(actor, &card, ability)? {
                return Ok(None);
            }
            for target in initial.targets_for(actor, "character")? {
                if initial.activation_target_legal(actor, &card, supported(ability)?, Some(target), Some(&target.id))? {
                    targets.push(target.id.clone());
                }
            }
        }
        let mut kept = Vec::new();
        for id in targets {
            if target_id.is_none_or(|wanted| wanted == id) && initial.host_ready_influence_cost(initial.instance(&id)?)? == 0.0 {
                kept.push(id);
            }
        }
        if kept.is_empty() {
            return Ok(None);
        }
        let measured = initial.ready_action_measures(actor)?;
        let mut out = Vec::new();
        for target in kept.into_iter().take(8) {
            let mut q = initial.what_if_world(actor);
            let played = if event {
                q.planned(|q| q.finish_play(actor, &source.id, Some(&target)))
            } else {
                let ability = ability.as_ref().ok_or(EngineError::Invariant("readyActionControlPreviews: the ability"))?;
                q.planned(|q| q.finish_activate(actor, &source.id, Some(&target), ability, None))
            };
            let walked = played.and_then(|()| q.replacement_followup_branches(actor, 1, &mut |done, _| {
                if done.state.instances.get(&target).is_some_and(|card| card.rotated) {
                    return Ok(());
                }
                let after = done.ready_action_measures(actor)?;
                let mut entry = Map::new();
                entry.insert("kind".to_owned(), json!("ready"));
                entry.insert("sourceRef".to_owned(), json!(source.id));
                entry.insert("targetRef".to_owned(), json!(target));
                entry.insert("rotationRefs".to_owned(), if active { json!([source.id]) } else { json!([]) });
                entry.insert("influenceCost".to_owned(), json!((after.paid - measured.paid).max(0)));
                entry.insert("chaosCost".to_owned(), json!(0));
                entry.insert("recurring".to_owned(), json!(false));
                entry.insert("incomePlans".to_owned(), json!({"before": measured.income, "after": after.income}));
                let features = |value: &Value| value.get("features").and_then(Value::as_array).cloned().unwrap_or_default();
                let next = features(&after.before);
                let power: Vec<Value> = features(&measured.before).iter().map(|row| {
                    let seat = row.get("seatId");
                    let now = next.iter().find(|entry| entry.get("seatId") == seat);
                    json!({"seatId": seat, "before": row.get("power"), "after": now.and_then(|n| n.get("power")),
                        "blockedBefore": row.get("blocked"), "blockedAfter": now.and_then(|n| n.get("blocked"))})
                }).collect();
                entry.insert("outcome".to_owned(), json!({"power": power}));
                for (key, value) in measured_control_delta(&measured.before, &after.before, &target) {
                    entry.insert(key, value);
                }
                let recruits: Vec<Value> = measured.recruits.iter().map(|(card, cost)| {
                    let view = card.get("viewRef");
                    let mut row = Map::new();
                    row.insert("cardRef".to_owned(), view.cloned().unwrap_or(Value::Null));
                    if let Some(cost) = cost {
                        row.insert("beforeCost".to_owned(), json!(cost));
                    }
                    if let Some((_, next)) = after.recruits.iter().find(|(next, _)| next.get("viewRef") == view)
                        && let Some(next) = next
                    {
                        row.insert("afterCost".to_owned(), json!(next));
                    }
                    Value::Object(row)
                }).collect();
                entry.insert("recruits".to_owned(), json!(recruits));
                out.push(integral(Value::Object(entry)));
                Ok(())
            }));
            match walked {
                Err(EngineError::Rejected(_)) | Ok(()) => {}
                Err(other) => return Err(other),
            }
        }
        Ok((!out.is_empty()).then_some(out))
    }
}
