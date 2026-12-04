//! The Aid and Put on the Squeeze conflict benefits.

use serde_json::{Map, Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{EffectOp, PendingChoice, ZoneName};

impl Engine {
    // ts: Engine.applyApplicableOps, the conflictBenefit op, the aid kind
    pub(super) fn apply_aid_benefit(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let conflict = self.benefit_conflict()?;
        let race = match (&conflict.target_race, &conflict.target_faction_seat) {
            (Some(race), _) => Some(race.clone()),
            (None, Some(seat)) => Some(faction(&self.state, seat)?.race.clone()),
            (None, None) => None,
        };
        let babylon: EffectOp = literal(json!({"op": "gainBabylonInfluence", "amount": 2}))?;
        self.apply_ops(actor, source_id, &[babylon], &[])?;
        let gain: EffectOp = literal(json!({"op": "gainInfluence", "amount": 1}))?;
        let seats: Vec<String> = active_factions(&self.state)
            .filter(|seat| Some(&seat.race) == race.as_ref())
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat in seats {
            self.apply_ops(&seat, source_id, std::slice::from_ref(&gain), &[])?;
        }
        Ok(())
    }

    fn benefit_conflict(&self) -> EngineResult<&crate::model::ConflictState> {
        self.context
            .conflict_reward_context_id
            .as_deref()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
            .ok_or_else(|| EngineError::Rejected("Conflict benefit context is missing.".to_owned()))
    }

    // ts: Engine.promptConflictBenefit, the squeeze kind
    pub(super) fn prompt_squeeze_benefit(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let conflict = self.benefit_conflict()?;
        let conflict_id = conflict.id.clone();
        let Some(target) = self.live_conflict_card_target(conflict) else {
            return Ok(());
        };
        let (target_id, generation, owner) =
            (target.id.clone(), target.entry_generation, target.owner_seat.clone());
        let name = self.def(target)?.name.clone();
        let mut options = vec![json!({"id": "target", "label": format!("Discard {name}")})];
        if self.hand(&owner)?.len() >= 4 {
            options.push(json!({"id": "hand", "label": "Discard four chosen cards from hand"}));
        }
        let Value::Object(resume) = json!({
            "flow": "conflict-benefit", "kind": "squeeze", "stage": "payment", "actor": actor,
            "sourceId": source_id, "generation": self.instance(source_id)?.entry_generation,
            "conflictId": conflict_id, "targetId": target_id, "targetGeneration": generation,
        }) else {
            return Err(EngineError::Invariant("a squeeze resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "chooserSeat": owner, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Discard the target, or discard four cards from your hand.",
                "publicPrompt": format!("{} is choosing how to satisfy Put on the Squeeze.", self.name(&owner)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, conflict-benefit (Put on the Squeeze)
    pub(super) fn finish_squeeze_benefit(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let changed = || EngineError::Rejected("That conflict reward changed.".to_owned());
        let text = |name: &str| data.get(name).and_then(Value::as_str).ok_or_else(changed);
        let source = self.state.instances.get(text("sourceId")?).ok_or_else(changed)?;
        let conflict_id = text("conflictId")?.to_owned();
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or_else(changed)?;
        if Some(source.entry_generation) != data.get("generation").and_then(Value::as_i64)
            || conflict.won != Some(true)
            || conflict.reward_threshold_met != Some(true)
        {
            return Err(changed());
        }
        let target_id = text("targetId")?.to_owned();
        let selected = option_ids.first().map_or("", String::as_str);
        let stage = text("stage")?;
        if stage == "payment" {
            let current = self.state.instances.get(&target_id).is_some_and(|card| {
                Some(card.entry_generation) == data.get("targetGeneration").and_then(Value::as_i64)
                    && self.in_play(card)
            });
            if !current {
                return Err(changed());
            }
        }
        if stage == "payment" && selected == "hand" {
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.hand(actor)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(
                    card.id.clone(),
                    json!({"generation": card.entry_generation, "key": card.secret_key}),
                );
            }
            if options.len() < 4 {
                return Err(EngineError::Rejected("Four hand cards are required.".to_owned()));
            }
            let mut resume: Map<String, Value> =
                data.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            resume.insert("stage".to_owned(), json!("hand"));
            resume.insert("entries".to_owned(), Value::Object(entries));
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                    "prompt": "Choose exactly four hand cards to discard.",
                    "publicPrompt": format!("{} is selecting four hand cards.", self.name(actor)),
                    "options": options, "min": 4, "max": 4,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        if stage == "hand" {
            let held = |id: &String| {
                let entry = data.get("entries").and_then(|entries| entries.get(id));
                self.state.instances.get(id).is_some_and(|card| {
                    card.zone == ZoneName::Hand
                        && self.zone_seat(card) == actor
                        && entry.and_then(|e| e.get("generation")).and_then(Value::as_i64)
                            == Some(card.entry_generation)
                        && entry.and_then(|e| e.get("key")).and_then(Value::as_str)
                            == Some(card.secret_key.as_str())
                })
            };
            if option_ids.len() != 4 || !option_ids.iter().all(held) {
                return Err(EngineError::Rejected("Choose four current hand entries.".to_owned()));
            }
            self.with_conflict_benefit(&conflict_id, |engine| {
                engine.with_discard_batch(|engine| {
                    for id in option_ids {
                        engine.remove_instance(id, ZoneName::Discard)?;
                    }
                    Ok(())
                })
            })?;
        } else if selected == "target" {
            self.with_conflict_benefit(&conflict_id, |engine| {
                engine.remove_instance(&target_id, ZoneName::Discard)
            })?;
        } else {
            return Err(EngineError::Rejected("Choose an offered payment.".to_owned()));
        }
        self.continue_resolved_conflict(&conflict_id)
    }
}
