//! Heroic Aid's paired fleet and leader admission.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, CardInstance, CardInstanceRecoveryEventChoice, CardType, ConflictStateStatus,
    EffectOp, JsNumber, PendingChoice, RecoveryEventKind, RecoveryEventPlan,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.recoveryEventPlans, Heroic Aid only.
    pub(super) fn heroic_aid_plans(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<RecoveryEventPlan>> {
        let controlled = || controlled(&self.state.instances, actor).filter(|card| self.in_play(card));
        let mut plans = Vec::new();
        for fleet in controlled() {
            if self.def(fleet)?.primary_type != CardType::Fleet
                || !fleet.neutralized
                || !leaders_for_fleet(&self.state, &fleet.id).is_empty()
                || self.fleet_damage_removal_blocked(fleet)?
            {
                continue;
            }
            for payer in controlled() {
                let definition = self.def(payer)?;
                if definition.primary_type != CardType::Character
                    || payer.rotated
                    || payer.neutralized
                    || payer.neutralized_at_turn == Some(self.state.turn)
                    || !led_fleet_ids(&self.state, payer).is_empty()
                    || self.action_banned(payer, "lead")?
                    || !self.can_rotate_card_for_cost(payer)?
                    || !self.fleet_leader_admission_allowed(payer, fleet)?
                    || self.reader().current_ability(payer, &definition, AbilityName::Leadership)?
                        <= fleet.severe_damage as f64
                    || self.host_rotate_influence_cost(payer)? + self.event_influence_cost(actor, source, None)?
                        > self.actor_spendable(actor)?
                {
                    continue;
                }
                plans.push(RecoveryEventPlan {
                    kind: RecoveryEventKind::Heroic,
                    mode: "lead".to_owned(),
                    target_id: fleet.id.clone(),
                    target_generation: fleet.entry_generation,
                    payer_id: Some(payer.id.clone()),
                    payer_generation: Some(JsNumber(payer.entry_generation as f64)),
                    conflict_id: None,
                    marks: 0,
                });
            }
        }
        let mut legal = Vec::with_capacity(plans.len());
        for plan in plans {
            if !self.event_host_protected(actor, Some(&plan.target_id), Some("any-in-play"), None)? {
                legal.push(plan);
            }
        }
        Ok(legal)
    }

    pub(super) fn prepare_heroic_aid(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let plans = self.heroic_aid_plans(actor, source)?;
        if plans.is_empty() {
            return rejected("No legal recovery event target remains.");
        }
        if let Some(saved) = source.recovery_event_choice.as_ref() {
            if saved.generation != generation || !plans.contains(&saved.plan) {
                return rejected("That recovery selection changed.");
            }
            if saved.return_paid.is_some() {
                return Err(EngineError::Unsupported("Heroic Aid: return payment"));
            }
            let saved = self.instance_mut(source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("Heroic Aid: recovery plan"))?;
            match &saved.marks {
                None => saved.marks = Some(Vec::new()),
                Some(marks) if !marks.is_empty() => return rejected("The chosen mark payment changed."),
                Some(_) => {}
            }
            return Ok(false);
        }
        let mut options = Vec::with_capacity(plans.len());
        for (index, plan) in plans.iter().enumerate() {
            let fleet = self.instance(&plan.target_id)?;
            let payer = plan.payer_id.as_deref()
                .ok_or(EngineError::Invariant("Heroic Aid: plan payer"))?;
            let payer = self.instance(payer)?;
            options.push(json!({
                "id": index.to_string(),
                "label": format!("lead: {} led by {}", self.def(fleet)?.name, self.def(payer)?.name),
            }));
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Choose the event's target and effect.",
            "publicPrompt": format!("{} is choosing a recovery effect.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "recovery-plan", "sourceId": source_id, "generation": generation, "plans": plans,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn finish_heroic_aid_plan(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| card.owner_seat == actor && pending.resume.get("generation")
                .and_then(Value::as_i64) == Some(card.entry_generation));
        let Some(source) = source else {
            return rejected("That event entry changed.");
        };
        if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "event.heroic-aid") {
            return Err(EngineError::Unsupported("recovery-plan: another source"));
        }
        let plan = option.parse::<usize>().ok()
            .and_then(|index| pending.resume.get("plans").and_then(Value::as_array)
                .and_then(|plans| plans.get(index)));
        let Some(plan) = plan else {
            return rejected("Choose an offered plan.");
        };
        let plan = literal::<RecoveryEventPlan>(plan.clone())?;
        let source_id = source.id.clone();
        let generation = source.entry_generation;
        self.instance_mut(&source_id)?.recovery_event_choice = Some(Box::new(
            CardInstanceRecoveryEventChoice { generation, plan, marks: None, return_paid: None },
        ));
        self.finish_play_with(actor, &source_id, None, &super::play_command::PlayChoices::default())
    }

    pub(super) fn apply_heroic_aid(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation
                && choice.plan.kind == RecoveryEventKind::Heroic && choice.plan.marks == 0
                && choice.return_paid.is_none()
                && choice.marks.as_ref().is_some_and(Vec::is_empty))
            .ok_or(EngineError::Invariant("Heroic Aid: committed recovery plan"))?;
        let plan = saved.plan.clone();
        let leader = plan.payer_id.as_deref()
            .ok_or(EngineError::Invariant("Heroic Aid: committed leader"))?;
        let fleet_id = plan.target_id.as_str();
        let fleet = self.instance(fleet_id)?;
        let severe = fleet.severe_damage;
        let current_leader = self.instance(leader)?;
        if fleet.entry_generation != plan.target_generation
            || plan.payer_generation != Some(JsNumber(current_leader.entry_generation as f64))
        {
            return rejected("That recovery selection changed.");
        }
        let leader_generation = current_leader.entry_generation;
        let seat = faction(&self.state, actor)?;
        let (ordinary_before, temp_before) = (seat.applied_influence, seat.temporary_influence);
        self.rotate_for_cost(leader, actor)?;
        let seat = faction(&self.state, actor)?;
        let ordinary = seat.applied_influence - ordinary_before;
        let temporary = temp_before - seat.temporary_influence;
        let fee = ordinary + temporary;
        if fee > 0 {
            self.record_benefit(json!({
                "kind": "effectTextApplication", "seatId": actor, "amount": fee,
                "ordinaryApplied": ordinary, "temporaryApplied": temporary, "effectTurn": self.state.turn,
            }))?;
            let turn = self.state.turn;
            if let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                play.source_instance_id.as_deref() == Some(source_id) && play.turn == Some(turn)
            }) {
                play.influence_paid += fee;
            }
        }
        let action_id = self.begin_card_action(leader, "lead")?;
        let action = self.state.source_actions.iter_mut().flatten().find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("Heroic Aid: leader action"))?;
        action.leading_fleet_id = Some(fleet_id.to_owned());
        action.leading_fleet_generation = Some(plan.target_generation);
        self.instance_mut(leader)?.leader_of = Some(fleet_id.to_owned());
        self.record_benefit(json!({
            "kind": "heroicLeadership", "seatId": actor, "amount": 1, "targetInstanceId": leader,
            "targetEntryGeneration": leader_generation, "ruleEffectId": fleet_id,
            "effectSequence": plan.target_generation,
        }))?;
        let mut rotation = json!({
            "kind": "eventRotation", "rotationBefore": false, "seatId": actor, "amount": 1,
            "targetInstanceId": leader, "targetEntryGeneration": leader_generation, "effectTurn": self.state.turn,
        });
        if let Some(sequence) = self.instance(leader)?.rotation_sequence {
            rotation["effectSequence"] = json!(sequence);
        }
        self.record_benefit(rotation)?;
        let op = literal::<EffectOp>(json!({
            "op": "removeDamage", "kind": "severe", "amount": crate::MAX_SAFE_INTEGER,
        }))?;
        self.apply_ops(actor, source_id, &[op], &[fleet_id.to_owned()])?;
        self.set_direct_neutralization(actor, source_id, fleet_id, false)?;
        let fleet = self.instance(fleet_id)?;
        let prior = fleet.normal_damage;
        let printed = self.reader().effective_printed_ability(fleet, &*self.def(fleet)?, AbilityName::Military)?;
        let damage = safe_integer(printed + severe as f64, "Heroic Aid: normal damage")?;
        self.instance_mut(fleet_id)?.normal_damage = damage;
        self.record_benefit(json!({
            "kind": "damage", "seatId": actor, "amount": damage - prior,
            "targetInstanceId": fleet_id, "targetEntryGeneration": plan.target_generation,
        }))?;
        for index in 0..self.state.conflicts.len() {
            if self.state.conflicts[index].status == ConflictStateStatus::Initiated
                && self.state.conflicts[index].commitments.iter().any(|entry| entry.instance_id == fleet_id)
            {
                self.join_fleet_leaders(index, fleet_id)?;
            }
        }
        self.check_neutralization(fleet_id)
    }
}
