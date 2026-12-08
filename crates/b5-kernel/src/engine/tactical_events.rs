//! The tactical event of a played event: the plan choice, Holo-Dragon's rotations and the op.
//! The tactical attack the attack kinds start, which `continueTacticalAttack` runs after the play.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    CardInstance, CardInstanceSpecialRetaliations, Commitment, CardInstanceTacticalEventChoice, CardType, IdGeneration, JsNumber,
    PendingChoice, TacticalAttack, TacticalAttackPlan, TacticalAttackPlanKind, TacticalAttackShot,
    TacticalEventKind,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.dragonCharacters
    fn dragon_characters(&self, seat: &str) -> EngineResult<Vec<(String, i64, String, bool)>> {
        let mut cards = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            if self.in_play(card) && !card.rotated {
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Character {
                    let support = card.zone == crate::model::ZoneName::Support;
                    cards.push((card.id.clone(), card.entry_generation, definition.name.clone(), support));
                }
            }
        }
        Ok(cards)
    }

    // ts: Engine.dragonCount
    pub(super) fn dragon_count(&self, actor: &str) -> EngineResult<usize> {
        let mut count = 0;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                && self.effective_bold_traits(card)?.iter().any(|t| t.to_lowercase().contains("techno-mage"))
            {
                count += 1;
            }
        }
        Ok(count)
    }

    // ts: Engine.prepareTacticalEvent
    /// True once it has asked for the plan or Holo-Dragon's rotations.
    pub(crate) fn prepare_tactical_event(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: TacticalEventKind,
    ) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let plans = self.tactical_event_plans(actor, source, kind, false)?;
        if plans.is_empty() {
            return rejected("No legal tactical event selection remains.");
        }
        let generation = source.entry_generation;
        let Some(saved) = source.tactical_event_choice.as_deref().cloned() else {
            let mut options = Vec::new();
            for (n, plan) in plans.iter().enumerate() {
                let label = if kind == TacticalEventKind::Dragon {
                    self.name(&plan.target_id)
                } else {
                    format!(
                        "{} attacks {}",
                        self.def(self.instance(&plan.attacker_id)?)?.name,
                        self.def(self.instance(&plan.target_id)?)?.name
                    )
                };
                options.push(json!({"id": n.to_string(), "label": label}));
            }
            let plans = serde_json::to_value(&plans)
                .map_err(|error| EngineError::Unrepresentable(format!("tactical plans: {error}")))?;
            let choice = self.choice(
                json!({
                    "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
                    "visibility": "public", "prompt": "Choose the tactical event's targets.",
                    "publicPrompt": format!("{} is choosing targets.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({"flow": "tactical-plan", "sourceId": source_id, "generation": generation, "plans": plans}))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        };
        if saved.generation != generation || !plans.contains(&saved.plan) {
            return rejected("The tactical event entries changed.");
        }
        if kind == TacticalEventKind::Dragon && saved.rotations.is_none() {
            let cards = self.dragon_characters(&saved.plan.target_id)?;
            let max = cards.len().min(self.dragon_count(actor)?);
            let options: Vec<Value> = cards.iter().map(|(id, _, name, _)| json!({"id": id, "label": name})).collect();
            let entries: Map<String, Value> = cards.iter().map(|(id, generation, _, _)| (id.clone(), json!(generation))).collect();
            let choice = self.choice(
                json!({
                    "questionSourceId": source_id, "chooserSeat": actor, "kind": "target", "optional": false,
                    "visibility": "public",
                    "prompt": "Choose characters to rotate; rotate all supporting characters before any Inner Circle characters.",
                    "publicPrompt": format!("{} is choosing characters to rotate.", self.name(actor)),
                    "options": options, "min": 0, "max": max,
                }),
                literal(json!({"flow": "dragon-rotations", "sourceId": source_id, "generation": generation, "entries": entries}))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishTacticalChoice
    pub(crate) fn finish_tactical_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let source_id = match pending.resume.get("sourceId") {
            Some(Value::String(id)) => id.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let source = self.must_control_hand(actor, &source_id)?;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64) {
            return rejected("The event entry changed.");
        }
        let generation = source.entry_generation;
        if pending.resume.get("flow").and_then(Value::as_str) == Some("tactical-plan") {
            let index = option_ids.first().and_then(|id| id.parse::<usize>().ok().filter(|n| n.to_string() == *id));
            let plan = pending
                .resume
                .get("plans")
                .and_then(Value::as_array)
                .and_then(|plans| plans.get(index?))
                .cloned()
                .ok_or_else(|| EngineError::Rejected("Choose an offered tactical plan.".to_owned()))?;
            let plan: TacticalAttackPlan = literal(plan)?;
            self.instance_mut(&source_id)?.tactical_event_choice =
                Some(Box::new(CardInstanceTacticalEventChoice { generation, plan, rotations: None }));
        } else {
            let entries = pending.resume.get("entries").and_then(Value::as_object);
            let mut rotations = Vec::new();
            for id in option_ids {
                let generation = entries
                    .and_then(|entries| entries.get(id))
                    .and_then(Value::as_i64)
                    .ok_or_else(|| EngineError::Rejected("Choose offered characters.".to_owned()))?;
                rotations.push(IdGeneration { id: id.clone(), generation });
            }
            let choice = self
                .instance_mut(&source_id)?
                .tactical_event_choice
                .as_deref_mut()
                .ok_or(EngineError::Invariant("Holo-Dragon: the saved plan"))?;
            choice.rotations = Some(rotations);
        }
        self.finish_play(actor, &source_id, None)
    }

    // ts: Engine.applyTacticalEvent
    pub(crate) fn apply_tactical_event(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: TacticalEventKind,
    ) -> EngineResult<()> {
        let saved = self.instance(source_id)?.tactical_event_choice.as_deref().cloned();
        let plan_kind = serde_json::to_value(kind).ok();
        let Some(saved) = saved.filter(|saved| serde_json::to_value(saved.plan.kind).ok() == plan_kind) else {
            return rejected("Choose the tactical event's entries.");
        };
        if saved.plan.kind != TacticalAttackPlanKind::Dragon {
            let source = self.instance(source_id)?;
            let shot = if kind == TacticalEventKind::ShotDark {
                let shot = source
                    .combat_search_plan
                    .as_ref()
                    .and_then(|plan| plan.shot.as_ref())
                    .ok_or(EngineError::Invariant("Shot in the Dark: the paid shot"))?;
                let multiplier = if shot.extra_paid == Some(true) { 5.0 } else { 3.0 };
                Some(TacticalAttackShot {
                    multiplier: JsNumber(multiplier),
                    purged: JsNumber(shot.purged as f64),
                    generation: JsNumber(source.entry_generation as f64),
                })
            } else {
                None
            };
            self.state.tactical_attack = Some(TacticalAttack {
                shot,
                actor: actor.to_owned(),
                source_id: source_id.to_owned(),
                play_id: None,
                plan: saved.plan,
                started: false,
                rotated_before: None,
                rotation_sequence: None,
            });
            return Ok(());
        }
        let cards = self.dragon_characters(&saved.plan.target_id)?;
        let selected = saved.rotations.unwrap_or_default();
        let inner_circle = selected.iter().any(|r| {
            self.state.instances.get(&r.id).is_some_and(|card| card.zone == crate::model::ZoneName::InnerCircle)
        });
        if selected.len() > self.dragon_count(actor)?
            || selected.iter().any(|r| !cards.iter().any(|(id, generation, _, _)| *id == r.id && *generation == r.generation))
            || inner_circle
                && cards.iter().any(|(id, _, _, support)| *support && !selected.iter().any(|r| r.id == *id))
        {
            return rejected("Rotate the supporting row before the Inner Circle.");
        }
        for rotation in selected {
            let op = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
            self.apply_ops(actor, source_id, &[op], &[rotation.id])?;
        }
        Ok(())
    }

    // ts: Engine.continueTacticalAttack
    pub(crate) fn continue_tactical_attack(&mut self) -> EngineResult<()> {
        let Some(tactical) = self.state.tactical_attack.clone() else {
            return Ok(());
        };
        if self.state.pending.is_some() || self.state.attack_context.is_some() {
            return Ok(());
        }
        let (attacker_id, target_id) = (tactical.plan.attacker_id.clone(), tactical.plan.target_id.clone());
        if !tactical.started {
            let kind = match tactical.plan.kind {
                TacticalAttackPlanKind::Breach => TacticalEventKind::Breach,
                TacticalAttackPlanKind::Hostile => TacticalEventKind::Hostile,
                TacticalAttackPlanKind::Rampage => TacticalEventKind::Rampage,
                TacticalAttackPlanKind::Lashing => TacticalEventKind::Lashing,
                TacticalAttackPlanKind::Dragon => TacticalEventKind::Dragon,
                TacticalAttackPlanKind::ShotDark => TacticalEventKind::ShotDark,
            };
            let source = self.instance(&tactical.source_id)?;
            if !self.tactical_event_plans(&tactical.actor, source, kind, true)?.contains(&tactical.plan) {
                self.state.tactical_attack = None;
                return self.after_action(&tactical.actor, true);
            }
            let rotated = self.instance(&attacker_id)?.rotated;
            if let Some(attack) = self.state.tactical_attack.as_mut() {
                attack.started = true;
                attack.rotated_before = Some(rotated);
            }
            let conflict = tactical.plan.conflict_id.as_deref().unwrap_or("granted");
            let option = format!("attack:{attacker_id}:{target_id}:{conflict}");
            return self.attack_with(&tactical.actor, &option, super::attack_choices::AttackChoice::default());
        }
        let turn = self.state.turn;
        let history = self
            .state
            .attack_history
            .iter()
            .flatten()
            .rev()
            .find(|h| h.attacker_id == attacker_id && h.target_id == target_id && h.turn == turn)
            .cloned();
        let source_id = tactical.source_id.clone();
        self.assembly_receipt(tactical.play_id.as_deref(), |engine| {
            let attacker = engine.instance(&attacker_id)?;
            if tactical.rotated_before != Some(true) && attacker.rotated {
                let record = json!({
                    "kind": "eventRotation", "rotationBefore": false, "seatId": tactical.actor, "amount": 1,
                    "targetInstanceId": attacker_id, "targetEntryGeneration": tactical.plan.attacker_generation,
                    "effectSequence": attacker.rotation_sequence, "effectTurn": turn, "sourceInstanceId": source_id,
                });
                engine.record_benefit(record)?;
            }
            let Some(history) = history.filter(|h| tactical.plan.kind == TacticalAttackPlanKind::Lashing && h.completed)
            else {
                return Ok(());
            };
            let target = engine.instance(&target_id)?;
            if target.rotated {
                let record = json!({
                    "kind": "eventRotation", "rotationBefore": false, "seatId": target.controller_seat, "amount": 1,
                    "targetInstanceId": target_id, "targetEntryGeneration": tactical.plan.target_generation,
                    "effectSequence": target.rotation_sequence, "effectTurn": turn, "sourceInstanceId": source_id,
                });
                engine.record_benefit(record)?;
            }
            let event_id = format!("lashing-{}", engine.state.next_serial);
            engine.state.next_serial += 1;
            let ability = history.as_ability.ok_or(EngineError::Invariant("Lashing: the attack's ability"))?;
            let attacker = engine.instance_mut(&attacker_id)?;
            let generation = attacker.entry_generation;
            attacker.special_retaliations.get_or_insert_default().push(CardInstanceSpecialRetaliations {
                event_id: Some(event_id.clone()),
                generation,
                ability,
                seat: None,
            });
            let record = json!({
                "kind": "tacticalRetaliation", "seatId": tactical.actor, "amount": 1, "ruleEffectId": event_id,
                "targetInstanceId": attacker_id, "targetEntryGeneration": generation, "sourceInstanceId": source_id,
            });
            engine.record_benefit(record)
        })?;
        self.state.tactical_attack = None;
        self.after_action(&tactical.actor, true)
    }

    // ts: Engine.tacticalAttackPermission
    pub(crate) fn tactical_attack_permission(&self, attacker: &CardInstance, target: &CardInstance) -> EngineResult<bool> {
        let Some(tactical) = self.state.tactical_attack.as_ref().filter(|attack| attack.started) else {
            return Ok(false);
        };
        let plan = &tactical.plan;
        if plan.attacker_id != attacker.id
            || plan.target_id != target.id
            || plan.attacker_generation != attacker.entry_generation
            || plan.target_generation != target.entry_generation
            || !self.in_play(attacker)
            || !self.in_play(target)
            || attacker.neutralized
            || target.neutralized
        {
            return Ok(false);
        }
        let conflict = plan
            .conflict_id
            .as_ref()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == *id));
        Ok(!self.cannot_declare_attack(attacker, conflict)? && !self.cannot_be_attacked(target, Some(attacker), conflict)?)
    }

    /// ts: `Engine.attack`, the tactical attack's receipts: its action and the participation it added.
    pub(crate) fn record_tactical_entry(
        &mut self,
        actor: &str,
        attacker_id: &str,
        action: &str,
        index: Option<usize>,
        prior: &[Commitment],
    ) -> EngineResult<()> {
        let Some(tactical) = self.state.tactical_attack.clone() else {
            return Ok(());
        };
        let hostile = tactical.plan.kind == TacticalAttackPlanKind::Hostile;
        self.assembly_receipt(tactical.play_id.as_deref(), |engine| {
            let generation = engine.instance(attacker_id)?.entry_generation;
            let turn = engine.state.turn;
            engine.record_benefit(json!({
                "kind": "tacticalAction", "seatId": actor, "amount": 1, "ruleEffectId": action,
                "targetInstanceId": attacker_id, "targetEntryGeneration": generation, "effectSequence": 0,
                "effectTurn": turn,
            }))?;
            let Some(index) = index else {
                return Ok(());
            };
            let id = format!("event-attack-entry-{}", engine.state.next_serial);
            engine.state.next_serial += 1;
            let conflict = engine
                .state
                .conflicts
                .get_mut(index)
                .ok_or(EngineError::Invariant("the tactical attack's conflict"))?;
            for (n, entry) in conflict.commitments.iter_mut().enumerate() {
                if n >= prior.len() || hostile && entry.instance_id == attacker_id {
                    entry.participation_change_id = Some(id.clone());
                }
            }
            let conflict_id = conflict.id.clone();
            let mut withdrawn = Vec::new();
            if hostile {
                for entry in prior.iter().filter(|entry| entry.instance_id == attacker_id) {
                    let entry = serde_json::to_value(entry)
                        .map_err(|error| EngineError::Unrepresentable(format!("a commitment: {error}")))?;
                    withdrawn.push(json!({"conflictId": conflict_id, "entry": entry}));
                }
            }
            engine.record_benefit(json!({
                "kind": "participationWithdrawal", "seatId": actor, "amount": 1, "addedParticipationId": id,
                "targetInstanceId": attacker_id, "targetEntryGeneration": generation, "effectTurn": turn,
                "withdrawnCommitments": withdrawn,
            }))
        })
    }
}
