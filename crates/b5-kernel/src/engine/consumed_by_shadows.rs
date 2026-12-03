//! Consumed by Shadows: a recorded fleet/location loss followed by public character and mark choices.

use super::{Engine, error::{EngineError, EngineResult}, helpers::{controlled, faction, literal}};
use crate::model::{CardType, ConsumedChoices, ConsumedChoicesStage, EffectOp, MarkName, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

impl Engine {
    pub(super) fn apply_consumed_by_shadows(
        &mut self,
        actor: &str,
        source: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let conflict = self.current_resolving()?.ok_or_else(|| {
            EngineError::Rejected("A resolving conflict is required.".to_owned())
        })?;
        let target_seat = self.target_seat(
            &targets.iter().map(String::as_str).collect::<Vec<_>>(), &conflict.initiator_seat,
        );
        let mut removed = Vec::new();
        for card in controlled(&self.state.instances, &target_seat) {
            if self.in_play(card) && matches!(self.def(card)?.primary_type, CardType::Fleet | CardType::Location) {
                removed.push(card.id.clone());
            }
        }
        self.with_discard_batch(|engine| {
            for id in &removed {
                if engine.effect_source_applies(engine.instance(source)?, engine.instance(id)?, Some(actor), &[])? {
                    engine.remove_instance(id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })?;
        let loss: EffectOp = literal(json!({"op":"loseInfluence", "amount":3}))?;
        let gain: EffectOp = literal(json!({"op":"gainShadowInfluence", "amount":1}))?;
        self.apply_ops(actor, source, &[loss], &[format!("seat:{target_seat}")])?;
        self.apply_ops(actor, source, &[gain], &[])?;
        self.state.consumed_choices.get_or_insert_default().push(ConsumedChoices {
            actor: actor.to_owned(), source_id: source.to_owned(), target_seat,
            stage: ConsumedChoicesStage::Character,
        });
        Ok(())
    }

    fn consumed_characters(&self, actor: &str) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let mut best = 0.0;
        let mut chosen = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character
                || ambassador == Some(card.id.as_str())
            {
                continue;
            }
            let shadow = self.mark_total(card, MarkName::Shadow)?;
            if shadow > best {
                best = shadow;
                chosen.clear();
            }
            if shadow == best {
                chosen.push(card);
            }
        }
        Ok(chosen)
    }

    // ts: Engine.promptConsumed
    pub(super) fn prompt_consumed_by_shadows(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("consumed-choice") {
            return Ok(false);
        }
        let Some(mut item) = self.state.consumed_choices.as_ref().and_then(|queue| queue.first()).cloned()
        else {
            return Ok(false);
        };
        let cards = self.consumed_characters(&item.target_seat)?;
        if item.stage == ConsumedChoicesStage::Character && cards.is_empty() {
            item.stage = ConsumedChoicesStage::Purge;
        }
        let entries = cards.iter().map(|card| (card.id.clone(), json!(card.entry_generation)))
            .collect::<Map<_, _>>();
        let (prompt, options) = match item.stage {
            ConsumedChoicesStage::Character => {
                let options = cards.iter().map(|card| {
                    Ok(json!({"id":card.id,"label":self.def(card)?.name}))
                }).collect::<EngineResult<Vec<_>>>()?;
                ("Discard a non-Ambassador character with the most Shadow Marks.", options)
            }
            ConsumedChoicesStage::Purge => ("Purge all your Shadow Marks?", vec![
                json!({"id":"keep","label":"Keep marks"}),
                json!({"id":"purge","label":"Purge all Shadow Marks"}),
            ]),
        };
        let queue = self.state.consumed_choices.as_mut().and_then(|queue| queue.first_mut())
            .ok_or(EngineError::Invariant("a Consumed by Shadows entry"))?;
        queue.stage = item.stage;
        let resume = literal(json!({
            "flow":"consumed-choice", "stage":item.stage, "priorPending":self.state.pending, "entries":entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": item.source_id, "chooserSeat": item.target_seat,
            "kind":"list", "optional":false, "visibility":"public", "prompt":prompt,
            "publicPrompt":format!("{} is resolving Consumed by Shadows.", self.name(&item.target_seat)),
            "options":options, "min":1, "max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishConsumed
    pub(super) fn answer_consumed_by_shadows(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let stage: ConsumedChoicesStage = literal(resume.get("stage").cloned().unwrap_or(Value::Null))?;
        let changed = || EngineError::Rejected("That aftermath settlement changed.".to_owned());
        let item = self.state.consumed_choices.as_ref().and_then(|queue| queue.first())
            .filter(|item| item.target_seat == actor && item.stage == stage)
            .cloned().ok_or_else(changed)?;
        self.state.instances.get(&item.source_id).ok_or_else(changed)?;
        let prior = self.context.recording_event_effects;
        self.context.recording_event_effects = true;
        let result: EngineResult<()> = (|| {
            if stage == ConsumedChoicesStage::Character {
                let generation = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
                if !self.consumed_characters(actor)?.iter().any(|card| {
                    card.id == option && Some(card.entry_generation) == generation
                }) {
                    return Err(EngineError::Rejected("Choose a current character with the most possible Shadow Marks.".to_owned()));
                }
                let discard: EffectOp = literal(json!({"op":"discardTarget"}))?;
                self.apply_ops(&item.actor, &item.source_id, &[discard], &[option.to_owned()])?;
                self.state.consumed_choices.get_or_insert_default().first_mut()
                    .ok_or(EngineError::Invariant("a Consumed by Shadows entry"))?
                    .stage = ConsumedChoicesStage::Purge;
            } else {
                if option == "purge" {
                    let cards: Vec<_> = controlled(&self.state.instances, actor)
                        .map(|card| card.id.clone()).collect();
                    for id in cards {
                        let card = self.instance(&id)?;
                        if self.in_play(card) {
                            let amount = self.mark_total(card, MarkName::Shadow)?;
                            if amount <= 0.0 {
                                continue;
                            }
                            let purge: EffectOp = literal(json!({"op":"purgeMark", "mark":"shadow", "amount":amount, "upTo":true}))?;
                            self.apply_ops(&item.actor, &item.source_id, &[purge], std::slice::from_ref(&id))?;
                        }
                    }
                } else if option != "keep" {
                    return Err(EngineError::Rejected("Choose whether to purge.".to_owned()));
                }
                self.state.consumed_choices.get_or_insert_default().remove(0);
            }
            Ok(())
        })();
        self.context.recording_event_effects = prior;
        result?;
        self.state.pending = literal(resume.get("priorPending").cloned().unwrap_or(Value::Null))?;
        Ok(())
    }
}
