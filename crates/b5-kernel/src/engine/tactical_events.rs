//! The tactical event of a played event: the plan choice, Holo-Dragon's rotations and the op.
//! The tactical attack the attack kinds start is not translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    CardInstanceTacticalEventChoice, CardType, IdGeneration, PendingChoice, TacticalAttackPlan,
    TacticalAttackPlanKind, TacticalEventKind,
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
    fn dragon_count(&self, actor: &str) -> EngineResult<usize> {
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
            return Err(EngineError::Unsupported("applyTacticalEvent: a tactical attack"));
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
}
