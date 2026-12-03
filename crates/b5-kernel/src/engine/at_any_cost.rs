//! The compulsory participant choice and effect of At Any Cost.

use super::{Engine, error::{EngineError, EngineResult}, helpers::literal};
use crate::model::{
    CardInstanceParticipantTacticChoice, CardType, ConflictStateStatus, EffectOp, JsNumber,
    ParticipantTacticKind, PendingChoice, SupportOrOppose, ZoneName,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CostPlan {
    target_id: String,
    target_generation: i64,
    conflict_id: String,
    role: SupportOrOppose,
}

impl Engine {
    pub(super) fn at_any_cost_plans(&self, actor: &str) -> EngineResult<Vec<CostPlan>> {
        let mut plans = Vec::new();
        for conflict in self.state.conflicts.iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated)
        {
            for card in self.state.instances.values() {
                if card.zone != ZoneName::Support || !card.neutralized
                    || self.def(card)?.primary_type != CardType::Character
                    || !conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    })
                    || self.state.attack_history.iter().flatten().any(|attack| {
                        attack.attacker_id == card.id && attack.attacker_generation == card.entry_generation
                            && attack.turn == self.state.turn
                    })
                    || self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
                {
                    continue;
                }
                plans.push(CostPlan {
                    target_id: card.id.clone(),
                    target_generation: card.entry_generation,
                    conflict_id: conflict.id.clone(),
                    role: SupportOrOppose::Support,
                });
            }
        }
        Ok(plans)
    }

    fn selected_cost_plan(&self, actor: &str, source: &str) -> EngineResult<CostPlan> {
        let card = self.instance(source)?;
        let choice = card.participant_tactic_choice.as_ref()
            .ok_or_else(|| EngineError::Rejected("Choose a participant first.".to_owned()))?;
        if choice.generation.0 == card.entry_generation as f64 {
            for plan in self.at_any_cost_plans(actor)? {
                if plan.target_id == choice.target_id
                    && plan.target_generation as f64 == choice.target_generation.0
                    && plan.conflict_id == choice.conflict_id && plan.role == choice.role
                {
                    return Ok(plan);
                }
            }
        }
        Err(EngineError::Rejected("That participant entry changed.".to_owned()))
    }

    pub(super) fn prepare_at_any_cost(&mut self, actor: &str, source: &str) -> EngineResult<bool> {
        let card = self.instance(source)?;
        if card.participant_tactic_choice.is_some() {
            self.selected_cost_plan(actor, source)?;
            return Ok(false);
        }
        let generation = card.entry_generation;
        let plans = self.at_any_cost_plans(actor)?;
        if plans.is_empty() {
            return Err(EngineError::Rejected("No legal participant target.".to_owned()));
        }
        let mut options = Vec::new();
        for (index, plan) in plans.iter().enumerate() {
            let target = self.def(self.instance(&plan.target_id)?)?;
            let title = self.conflict_title(self.conflict(&plan.conflict_id)?, actor)?;
            options.push(json!({"id": index.to_string(), "label": format!("{} — {title} (support)", target.name)}));
        }
        let resume = literal(json!({
            "flow": "participant-tactic-target", "sourceId": source,
            "generation": generation, "plans": plans,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": "target",
            "optional": false, "visibility": "public",
            "prompt": "Choose a participant and conflict.",
            "publicPrompt": format!("{} is choosing a participant and conflict.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_at_any_cost(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That event entry changed.".to_owned());
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.state.instances.get(source).filter(|card| {
            card.zone == ZoneName::Hand
                && resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
        }).ok_or_else(changed)?;
        if self.behavior(card)?.and_then(|b| b.event.as_ref()?.participant_tactic)
            != Some(ParticipantTacticKind::Cost)
        {
            return Err(EngineError::Unsupported("participant-tactic-target: a directed tactic"));
        }
        let payer = card.controller_seat.clone();
        let generation = card.entry_generation;
        if payer != actor {
            return Err(changed());
        }
        let plans: Vec<CostPlan> = literal(resume.get("plans").cloned().unwrap_or(Value::Null))?;
        let plan = option.parse::<usize>().ok().and_then(|index| plans.get(index))
            .ok_or_else(|| EngineError::Rejected("Choose a participant first.".to_owned()))?;
        self.instance_mut(source)?.participant_tactic_choice = Some(Box::new(CardInstanceParticipantTacticChoice {
            generation: JsNumber(generation as f64),
            target_id: plan.target_id.clone(),
            target_generation: JsNumber(plan.target_generation as f64),
            conflict_id: plan.conflict_id.clone(),
            role: plan.role,
            permission: None,
        }));
        self.finish_play(&payer, source, None)
    }

    pub(super) fn apply_at_any_cost(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let plan = self.selected_cost_plan(actor, source)?;
        let target = &plan.target_id;
        if self.effect_source_applies(self.instance(source)?, self.instance(target)?, Some(actor), &[])? {
            let removals: [EffectOp; 2] = [
                literal(json!({"op": "removeDamage", "kind": "normal", "amount": MAX_SAFE_INTEGER}))?,
                literal(json!({"op": "removeDamage", "kind": "severe", "amount": MAX_SAFE_INTEGER}))?,
            ];
            self.apply_ops(actor, source, &removals, std::slice::from_ref(target))?;
            self.set_direct_neutralization(actor, source, target, false)?;
        }
        let conflicts: Vec<_> = self.state.conflicts.iter().filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated && conflict.commitments.iter().any(|entry| {
                entry.instance_id == *target
                    && entry.entry_generation.is_none_or(|generation| generation == plan.target_generation)
            })
        }).map(|conflict| conflict.id.clone()).collect();
        for conflict in conflicts {
            let id = format!("at-cost-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let modifier = literal(json!({
                "id": id, "kind": "cost", "actor": actor, "turn": self.state.turn, "sourceId": source,
                "recipient": {"id": target, "generation": plan.target_generation},
            }))?;
            self.conflict_mut(&conflict)?.modifiers.get_or_insert_default().push(modifier);
            self.record_benefit(json!({
                "kind": "conflictModifier", "seatId": actor, "amount": 1,
                "ruleEffectId": id, "targetConflictId": conflict,
            }))?;
        }
        self.instance_mut(source)?.participant_tactic_choice = None;
        Ok(())
    }
}
