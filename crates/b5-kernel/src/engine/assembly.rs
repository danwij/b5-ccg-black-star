//! The Assembly events whose every player chooses in turn: the council and rebirth kinds.

use serde_json::{Map, Value, json};

use super::{Engine, error::{EngineError, EngineResult}, helpers::literal};
use crate::model::{CardInstance, CardType, PendingChoice};

fn text<'a>(data: &'a Map<String, Value>, key: &'static str) -> EngineResult<&'a str> {
    data.get(key).and_then(Value::as_str).ok_or(EngineError::Invariant(key))
}

fn number(data: &Map<String, Value>, key: &'static str) -> EngineResult<i64> {
    data.get(key).and_then(Value::as_i64).ok_or(EngineError::Invariant(key))
}

fn changed<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.assemblyTargets, the council and rebirth kinds
    fn assembly_targets(&self, actor: &str, kind: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            let legal = if kind == "council" {
                let seat = super::helpers::faction(&self.state, actor)?;
                card.controller_seat == actor
                    && definition.primary_type == CardType::Character
                    && !card.rotated
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
                    && self.has_character_trait(Some(card), &definition, "Grey Council Member")?
                    && !self.action_banned(card, "grey-council")?
                    && self.can_rotate_for_activation(card, actor)?
                    && self.host_rotate_influence_cost(card)? <= self.payment_spendable(seat)?
            } else {
                let kind_now = match card.converted_card_type {
                    Some(converted) => serde_json::to_value(converted).is_ok_and(|value| value == "aftermath"),
                    None => definition.primary_type == CardType::Aftermath,
                };
                kind_now
                    && if let Some(host) = card.attached_to.as_deref() {
                        self.state.instances.get(host).is_some_and(|host| host.controller_seat == actor)
                    } else if let Some(seat) = card.enhanced_faction_seat.as_deref() {
                        seat == actor
                    } else {
                        card.controller_seat == actor && card.uncontrolled_global != Some(true)
                    }
            };
            if legal {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    // ts: Engine.applyAssembly, the council and rebirth kinds
    pub(super) fn apply_assembly(&mut self, actor: &str, source_id: &str, kind: &str) -> EngineResult<()> {
        if !matches!(kind, "council" | "rebirth") {
            return Err(EngineError::Unsupported("applyAssembly: assets, desperate or return"));
        }
        let data = Map::from_iter([
            ("kind".to_owned(), json!(kind)),
            ("actor".to_owned(), json!(actor)),
            ("queue".to_owned(), json!(self.turn_order())),
            ("rotated".to_owned(), json!(0)),
            ("discarded".to_owned(), json!(0)),
            ("agreed".to_owned(), json!(true)),
            ("turn".to_owned(), json!(self.state.turn)),
        ]);
        self.prompt_assembly_queue(source_id, data)
    }

    // ts: Engine.promptAssemblyQueue
    fn prompt_assembly_queue(&mut self, source_id: &str, mut data: Map<String, Value>) -> EngineResult<()> {
        let kind = text(&data, "kind")?.to_owned();
        let mut queue: Vec<String> = literal(data.get("queue").cloned().unwrap_or_default())?;
        queue.retain(|id| super::helpers::active_factions(&self.state).any(|seat| seat.seat_id == *id));
        while !queue.is_empty() {
            let chooser = queue.remove(0);
            let mut options = vec![json!({"id": "decline", "label": "Decline"})];
            let mut entries = Map::new();
            for card in self.assembly_targets(&chooser, &kind)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            if entries.is_empty() {
                continue;
            }
            let council = kind == "council";
            let name = self.def(self.instance(source_id)?)?.name.clone();
            let partial = json!({
                "questionSourceId": source_id, "chooserSeat": chooser, "kind": "list", "optional": false,
                "visibility": "public",
                "prompt": if council {
                    "Choose Grey Council Members to rotate, or submit no selections."
                } else {
                    "Choose one aftermath to discard, or decline."
                },
                "publicPrompt": format!("{} is choosing whether to participate in {name}.", self.name(&chooser)),
                "options": options,
                "min": i32::from(!council), "max": if council { entries.len() } else { 1 },
            });
            for (key, value) in [
                ("flow", json!("assembly-choice")),
                ("stage", json!("queue")),
                ("sourceId", json!(source_id)),
                ("generation", json!(self.instance(source_id)?.entry_generation)),
                ("queue", json!(queue)),
                ("entries", Value::Object(entries)),
            ] {
                data.insert(key.to_owned(), value);
            }
            let choice = self.choice(partial, data)?;
            self.prompt(choice);
            return Ok(());
        }
        self.finish_assembly_queue(source_id, &data)
    }

    /// Engine.assemblyReceipt: the effects join the event play's reversible records.
    fn assembly_receipt(
        &mut self,
        play_id: Option<&str>,
        apply: impl FnOnce(&mut Self) -> EngineResult<()>,
    ) -> EngineResult<()> {
        let start = self.state.operations.len();
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let result = apply(self);
        self.context.recording_event_effects = previous;
        result?;
        if let Some(play) = self.state.event_plays.iter_mut().find(|play| Some(play.id.as_str()) == play_id) {
            for operation in self.state.operations.iter().skip(start) {
                if operation.causal_rule_id.as_ref().is_none_or(String::is_empty) {
                    play.operation_ids.push(operation.id.clone());
                }
            }
        }
        Ok(())
    }

    // ts: Engine.finishAssembly, the queue stage
    pub(super) fn finish_assembly(
        &mut self,
        actor: &str,
        ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let mut data: Map<String, Value> = literal(serde_json::to_value(&pending.resume).map_err(|_| EngineError::Invariant("an assembly resume"))?)?;
        let source_id = text(&data, "sourceId")?.to_owned();
        let kind = text(&data, "kind")?.to_owned();
        if !self.state.instances.contains_key(&source_id) || number(&data, "turn")? != self.state.turn {
            return changed("That event opportunity changed.");
        }
        if text(&data, "stage")? != "queue" || !matches!(kind.as_str(), "council" | "rebirth") {
            return Err(EngineError::Unsupported("finishAssembly: another stage or kind"));
        }
        let play_id = text(&data, "eventPlayId")?.to_owned();
        if !self.state.event_plays.iter().any(|play| {
            play.id == play_id && !play.reversed && play.source_instance_id.as_deref() == Some(source_id.as_str())
        }) {
            return changed("That event play changed.");
        }
        if ids.iter().any(|id| id == "decline") && ids.len() != 1 {
            return changed("Decline cannot be combined with cards.");
        }
        let mut selected = Vec::new();
        for id in ids.iter().filter(|id| *id != "decline") {
            let offered = data.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let current = self.assembly_targets(actor, &kind)?.iter()
                .any(|card| card.id == *id && Some(card.entry_generation) == offered);
            if !current {
                return changed("That chosen entry changed.");
            }
            selected.push(id.clone());
        }
        let mut rotated = number(&data, "rotated")?;
        let mut discarded = number(&data, "discarded")?;
        self.assembly_receipt(Some(&play_id), |engine| {
            if kind == "rebirth" {
                if selected.len() > 1 {
                    return changed("Choose at most one aftermath.");
                }
                for id in &selected {
                    let op = literal(json!({"op": "discardEnhancementReversibly"}))?;
                    engine.apply_ops(actor, &source_id, &[op], std::slice::from_ref(id))?;
                    if !engine.in_play(engine.instance(id)?) {
                        discarded += 1;
                    }
                }
                return Ok(());
            }
            let mut cost = 0.0;
            for id in &selected {
                cost += engine.host_rotate_influence_cost(engine.instance(id)?)?;
            }
            if cost > engine.payment_spendable(super::helpers::faction(&engine.state, actor)?)? {
                return changed("Those rotations are unaffordable.");
            }
            for id in &selected {
                engine.rotate_location_for_effect(id, actor)?;
                rotated += 1;
                let card = engine.instance(id)?;
                let mut record = json!({
                    "kind": "forcedRotation", "seatId": actor, "amount": 1, "targetInstanceId": id,
                    "targetEntryGeneration": card.entry_generation, "effectTurn": engine.state.turn,
                });
                if let (Some(sequence), Some(fields)) = (card.rotation_sequence, record.as_object_mut()) {
                    fields.insert("effectSequence".to_owned(), json!(sequence));
                }
                engine.record_benefit(record)?;
            }
            Ok(())
        })?;
        data.insert("rotated".to_owned(), json!(rotated));
        data.insert("discarded".to_owned(), json!(discarded));
        let source_id = text(&data, "sourceId")?.to_owned();
        self.prompt_assembly_queue(&source_id, data)
    }

    // ts: Engine.finishAssemblyQueue, the council and rebirth kinds
    fn finish_assembly_queue(&mut self, source_id: &str, data: &Map<String, Value>) -> EngineResult<()> {
        let kind = text(data, "kind")?.to_owned();
        let discarded = number(data, "discarded")?;
        let rotated = number(data, "rotated")?;
        let play_id = data.get("eventPlayId").and_then(Value::as_str).map(str::to_owned);
        self.assembly_receipt(play_id.as_deref(), |engine| {
            if kind == "rebirth" {
                if discarded == 0 {
                    let key = engine.def(engine.instance(source_id)?)?.identity_key.clone();
                    engine.state.used_unique.retain(|used| *used != key);
                }
                return Ok(());
            }
            let seats: Vec<(String, i64)> = super::helpers::active_factions(&engine.state)
                .filter(|seat| serde_json::to_value(&seat.race).is_ok_and(|race| race == "Minbari"))
                .map(|seat| (seat.seat_id.clone(), seat.unrest))
                .collect();
            let highest = seats.iter().map(|(_, unrest)| *unrest).max().unwrap_or(0).max(0);
            if rotated > highest {
                for (seat, _) in seats {
                    let op = literal(json!({"op": "adjustUnrest", "amount": -1, "who": "actor"}))?;
                    engine.apply_ops(&seat, source_id, &[op], &[])?;
                }
            }
            Ok(())
        })
    }
}
