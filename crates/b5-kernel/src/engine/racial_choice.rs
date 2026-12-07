//! An event's racial choice (`racialChoice`): Power Play's unrest increase or Reputation's
//! fleets to rotate, chosen before the play is paid.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    play_command::PlayChoices,
};
use crate::model::{
    CardInstance, CardInstanceRacialEventChoice, CardType, EventBehaviorRacialChoice, IdGeneration, JsNumber, MarkName,
    PendingChoice,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.reputationFleets
    fn reputation_fleets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut fleets = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.can_rotate_card_for_effect(card)?
            {
                fleets.push(card);
            }
        }
        Ok(fleets)
    }

    /// Whether the target may take the Shadow marks Power Play's unrest buys.
    fn power_play_marks_allowed(&self, target: Option<&CardInstance>) -> EngineResult<bool> {
        let Some(target) = target else { return Ok(false) };
        Ok(self.mark_gain_allowed(target, MarkName::Shadow)?
            && self.mark_compatible(faction(&self.state, &target.controller_seat)?, MarkName::Shadow)?)
    }

    // ts: Engine.finishPlay, the racialChoice prompt and check
    /// False once it has prompted for the choice.
    pub(super) fn racial_choice_stage(
        &mut self,
        actor: &str,
        card_id: &str,
        kind: EventBehaviorRacialChoice,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let unrest = faction(&self.state, actor)?.unrest;
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let target_ref = target.map(|target| (target.id.clone(), target.entry_generation));
        if card.racial_event_choice.is_none() {
            if kind == EventBehaviorRacialChoice::PowerPlay {
                let marks = self.power_play_marks_allowed(target)?;
                let options: Vec<Value> = (0..(6 - unrest).max(0))
                    .filter(|amount| *amount == 0 || marks)
                    .map(|amount| json!({"id": amount.to_string(), "label": format!("Increase unrest by {amount}")}))
                    .collect();
                let partial = json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose how much to increase your unrest.",
                    "publicPrompt": format!("{} is choosing an unrest increase.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                });
                let mut resume = Map::from_iter([
                    ("flow".to_owned(), json!("racial-event-options")),
                    ("sourceId".to_owned(), json!(card_id)),
                    ("generation".to_owned(), json!(generation)),
                ]);
                if let Some((id, target_generation)) = &target_ref {
                    resume.insert("targetId".to_owned(), json!(id));
                    resume.insert("targetGeneration".to_owned(), json!(target_generation));
                }
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
            } else {
                let fleets = self.reputation_fleets(actor)?;
                if fleets.is_empty() {
                    let turn = self.state.turn;
                    self.instance_mut(card_id)?.racial_event_choice = Some(Box::new(CardInstanceRacialEventChoice {
                        turn: JsNumber(turn as f64),
                        source_generation: JsNumber(generation as f64),
                        target_id: None,
                        target_generation: None,
                        unrest: None,
                        fleets: Some(Vec::new()),
                    }));
                } else {
                    let mut options = Vec::new();
                    let mut entries = Map::new();
                    for fleet in &fleets {
                        options.push(json!({"id": fleet.id, "label": self.def(fleet)?.name}));
                        entries.insert(fleet.id.clone(), json!(fleet.entry_generation));
                    }
                    let partial = json!({
                        "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                        "prompt": "Choose any fleets to rotate for additional Diplomacy.",
                        "publicPrompt": format!("{} is choosing fleets.", self.name(actor)),
                        "options": options, "min": 0, "max": fleets.len(),
                    });
                    let resume = Map::from_iter([
                        ("flow".to_owned(), json!("racial-event-options")),
                        ("sourceId".to_owned(), json!(card_id)),
                        ("generation".to_owned(), json!(generation)),
                        ("entries".to_owned(), Value::Object(entries)),
                    ]);
                    let choice = self.choice(partial, resume)?;
                    self.prompt(choice);
                }
            }
            let prompted = self.state.pending.as_ref()
                .is_some_and(|pending| pending.resume.get("flow").and_then(Value::as_str) == Some("racial-event-options"));
            if prompted {
                return Ok(false);
            }
        }
        let card = self.instance(card_id)?;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let selected = card.racial_event_choice.as_deref()
            .ok_or(EngineError::Invariant("a racial event without its choice"))?;
        if selected.turn.0 != self.state.turn as f64
            || selected.source_generation.0 != generation as f64
            || selected.target_id.as_deref() != target_ref.as_ref().map(|(id, _)| id.as_str())
            || selected.target_generation.map(|value| value.0) != target_ref.as_ref().map(|(_, value)| *value as f64)
        {
            return rejected("That event choice changed.");
        }
        if kind == EventBehaviorRacialChoice::PowerPlay {
            let amount = selected.unrest.map_or(f64::NAN, |value| value.0);
            if amount.fract() != 0.0
                || amount < 0.0
                || amount > (5 - unrest) as f64
                || amount > 0.0 && !self.power_play_marks_allowed(target)?
            {
                return rejected("That unrest increase is no longer legal.");
            }
        } else {
            let chosen = selected.fleets.clone().unwrap_or_default();
            let fleets = self.reputation_fleets(actor)?;
            if chosen.iter().any(|entry| {
                !fleets.iter().any(|fleet| fleet.id == entry.id && fleet.entry_generation == entry.generation)
            }) {
                return rejected("That fleet can no longer rotate.");
            }
            let mut cost = self.event_influence_cost(actor, card, target_id)?;
            for entry in &chosen {
                cost += self.host_rotate_influence_cost(self.instance(&entry.id)?)?;
            }
            if self.payment_spendable(faction(&self.state, actor)?)? < cost {
                return rejected("Those rotation costs are not affordable.");
            }
        }
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the racial-event-options answer
    pub(crate) fn answer_racial_event_options(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let field = |name: &str| pending.resume.get(name).filter(|value| !value.is_null());
        let text = |value: &Value| match value {
            Value::String(text) => text.clone(),
            other => other.to_string(),
        };
        let source_id = field("sourceId").map(text).unwrap_or_default();
        let target_id = field("targetId").map(text);
        let source = self.state.instances.get(&source_id);
        let target = target_id.as_deref().and_then(|id| self.state.instances.get(id));
        let source_current = source.is_some_and(|source| {
            field("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        });
        let target_current = target_id.as_deref().is_none_or(str::is_empty)
            || target.is_some_and(|target| field("targetGeneration").and_then(Value::as_i64) == Some(target.entry_generation));
        let (Some(source), true, true) = (source, source_current, target_current) else {
            return rejected("That event entry changed.");
        };
        let Some(kind) = self.behavior(source)?.and_then(|behavior| behavior.event.as_ref()?.racial_choice) else {
            return rejected("That event choice is no longer available.");
        };
        let target_ref = target.map(|target| (target.id.clone(), target.entry_generation));
        let entries = field("entries").and_then(Value::as_object);
        let (unrest, fleets) = if kind == EventBehaviorRacialChoice::PowerPlay {
            let amount = option_ids.first().map_or(f64::NAN, |id| id.trim().parse().unwrap_or(f64::NAN));
            (Some(JsNumber(amount)), None)
        } else {
            let mut fleets = Vec::new();
            for id in option_ids {
                let generation = entries.and_then(|entries| entries.get(id)).and_then(Value::as_i64)
                    .ok_or_else(|| EngineError::Rejected("That fleet can no longer rotate.".to_owned()))?;
                fleets.push(IdGeneration { id: id.clone(), generation });
            }
            (None, Some(fleets))
        };
        let turn = self.state.turn;
        let source = self.instance_mut(&source_id)?;
        source.racial_event_choice = Some(Box::new(CardInstanceRacialEventChoice {
            turn: JsNumber(turn as f64),
            source_generation: JsNumber(source.entry_generation as f64),
            target_id: target_ref.as_ref().map(|(id, _)| id.clone()),
            target_generation: target_ref.as_ref().map(|(_, generation)| JsNumber(*generation as f64)),
            unrest,
            fleets,
        }));
        let target = target_ref.map(|(id, _)| id);
        self.finish_play_with(actor, &source_id, target.as_deref(), &PlayChoices::default())
    }
}
