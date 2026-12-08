//! The Assembly events: their entry choices, effects and per-player queues.

use serde_json::{Map, Value, json};

use super::{Engine, error::{EngineError, EngineResult}, helpers::literal};
use crate::model::{CardInstance, CardType, PendingChoice, TurnRuleKind, ZoneName};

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
    // ts: Engine.assemblyTargets
    pub(super) fn assembly_targets(&self, actor: &str, kind: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if kind == "return" {
                if self.assembly_return_legal(actor, card)? {
                    targets.push(card);
                }
                continue;
            }
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            let legal = if kind == "desperate" {
                let seat = super::helpers::faction(&self.state, actor)?;
                card.controller_seat == actor
                    && definition.primary_type == CardType::Location
                    && self.loyal_to(card, Some(&seat.race))?
            } else if kind == "council" {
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
            } else if kind == "rebirth" {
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
            } else {
                false
            };
            if legal {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    // ts: Engine.assemblyReturnLegal
    pub(crate) fn assembly_return_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if card.owner_seat != actor
            || card.zone != ZoneName::Discard
            || card.discarded_from_play != Some(true)
            || definition.primary_type != CardType::Character
        {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let Some(rule) = behavior.as_ref().and_then(|rule| rule.character.as_ref()) else {
            return Ok(false);
        };
        if !(rule.must_replace_named.as_ref().is_some_and(|names| !names.is_empty())
            || rule.replace_entry_only == Some(true))
        {
            return Ok(false);
        }
        let race = serde_json::to_value(&super::helpers::faction(&self.state, actor)?.race).ok();
        Ok(self.identity_allows(&definition, Some(actor))?
            && !self.entry_mark_gain_prohibited(&definition, actor)?
            && self.flagship_control_allowed(card, actor)?
            && self.ranger_one_available(&definition)?
            && (rule.entilzha_entry_gate != Some(true) || self.sheridan_history_satisfied()?)
            && rule.required_controller_race.as_ref().is_none_or(|wanted| serde_json::to_value(wanted).ok() == race)
            && !self.state.instances.values().any(|other| {
                other.id != card.id
                    && self.in_play(other)
                    && self.def(other).is_ok_and(|found| found.identity_key == definition.identity_key)
            }))
    }

    // ts: Engine.assemblyPlayable
    pub(super) fn assembly_playable(&self, actor: &str, kind: &str) -> EngineResult<bool> {
        Ok(match kind {
            "desperate" => {
                let seat = super::helpers::faction(&self.state, actor)?;
                self.reader().effective_influence_rating(seat)? >= 12.0
                    && !self.assembly_targets(actor, kind)?.is_empty()
            }
            "return" => !self.assembly_targets(actor, kind)?.is_empty(),
            _ => true,
        })
    }

    // ts: Engine.prepareAssembly
    /// `true` when a choice was raised and the play waits for it.
    pub(super) fn prepare_assembly(&mut self, actor: &str, source_id: &str, kind: &str) -> EngineResult<bool> {
        if !self.assembly_playable(actor, kind)? {
            return changed("That event's entry requirements are not met.");
        }
        if !matches!(kind, "desperate" | "return") {
            return Ok(false);
        }
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let selected = source.assembly_choice.as_ref().map(serde_json::to_value).transpose()
            .map_err(|_| EngineError::Invariant("an assembly selection"))?;
        let mut resume = json!({
            "flow": "assembly-choice", "kind": kind, "actor": actor, "sourceId": source_id,
            "generation": generation, "turn": self.state.turn,
        });
        let (stage, prompt, public_prompt, options, entries) = if let Some(selected) = selected {
            let current = self.assembly_targets(actor, kind)?.iter().any(|card| {
                selected.get("targetId").and_then(Value::as_str) == Some(card.id.as_str())
                    && selected.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
            });
            if selected.get("kind").and_then(Value::as_str) != Some(kind) || !current {
                return changed("That selected entry changed.");
            }
            if kind != "desperate" || selected.get("elder").is_some_and(|elder| !elder.is_null()) {
                return Ok(false);
            }
            ("elder", "Choose which elder race loses influence.",
                format!("{} is choosing an elder race.", self.name(actor)),
                vec![json!({"id": "shadow", "label": "Shadows"}), json!({"id": "vorlon", "label": "Vorlons"})],
                None)
        } else {
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.assembly_targets(actor, kind)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            ("target",
                if kind == "return" {
                    "Choose a previously played replacement-only character to return."
                } else {
                    "Choose a loyal location you control to neutralize and remove."
                },
                format!("{} is choosing an event target.", self.name(actor)),
                options, Some(Value::Object(entries)))
        };
        if let Some(fields) = resume.as_object_mut() {
            fields.insert("stage".to_owned(), json!(stage));
            if let Some(entries) = entries {
                fields.insert("entries".to_owned(), entries);
            }
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": prompt, "publicPrompt": public_prompt,
            "options": options, "min": 1, "max": 1,
        }), literal::<Map<String, Value>>(resume)?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishAssembly, the entry choices before the play
    fn finish_assembly_entry(&mut self, actor: &str, ids: &[String], data: &Map<String, Value>) -> EngineResult<()> {
        let source_id = text(data, "sourceId")?.to_owned();
        let kind = text(data, "kind")?.to_owned();
        let source = self.instance(&source_id)?;
        if source.zone != ZoneName::Hand
            || source.controller_seat != actor
            || source.entry_generation != number(data, "generation")?
            || text(data, "actor")? != actor
        {
            return changed("That event source changed.");
        }
        let Some(id) = ids.first() else {
            return changed("Choose a current legal target.");
        };
        let choice = if text(data, "stage")? == "target" {
            let offered = data.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let Some(generation) = self.assembly_targets(actor, &kind)?.iter()
                .find(|card| card.id == *id && Some(card.entry_generation) == offered)
                .map(|card| card.entry_generation)
            else {
                return changed("Choose a current legal target.");
            };
            json!({"kind": kind, "targetId": id, "generation": generation})
        } else {
            if !matches!(id.as_str(), "shadow" | "vorlon") {
                return changed("Choose an elder race.");
            }
            let mut choice = serde_json::to_value(&source.assembly_choice)
                .map_err(|_| EngineError::Invariant("an assembly selection"))?;
            let fields = choice.as_object_mut().ok_or(EngineError::Invariant("an assembly selection"))?;
            fields.insert("elder".to_owned(), json!(id));
            choice
        };
        self.instance_mut(&source_id)?.assembly_choice = literal(choice)?;
        self.finish_play(actor, &source_id, None)
    }

    // ts: Engine.settleLiquidationGains
    pub(super) fn settle_liquidation_gains(&mut self) -> EngineResult<()> {
        let rules: Vec<(String, String, Option<String>)> = self
            .active_turn_rules(TurnRuleKind::LiquidationResolution)
            .iter()
            .map(|rule| (rule.id.clone(), rule.source_id.clone(), rule.actor_seat.clone()))
            .collect();
        for (rule_id, source_id, owner) in rules {
            if !self.state.instances.contains_key(&source_id) {
                continue;
            }
            let seats: Vec<String> = super::helpers::active_factions(&self.state)
                .map(|seat| seat.seat_id.clone())
                .collect();
            for seat in seats {
                let Some(rule) = self.state.turn_rules.iter_mut().flatten().find(|rule| rule.id == rule_id) else {
                    continue;
                };
                let passed = &mut rule.passed_seats;
                if owner.as_deref() == Some(seat.as_str()) || passed.contains(&seat) {
                    continue;
                }
                passed.push(seat.clone());
                let play_id = self.state.event_plays.iter()
                    .find(|play| play.operation_ids.iter().any(|id| {
                        self.state.operations.iter().any(|operation| {
                            operation.id == *id && operation.rule_effect_id.as_deref() == Some(rule_id.as_str())
                        })
                    }))
                    .map(|play| play.id.clone());
                self.assembly_receipt(play_id.as_deref(), |engine| {
                    let gain = literal(json!({"op": "gainInfluence", "amount": 1}))?;
                    engine.apply_ops(&seat, &source_id, &[gain], &[])
                })?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyAssembly
    pub(super) fn apply_assembly(&mut self, actor: &str, source_id: &str, kind: &str) -> EngineResult<()> {
        if matches!(kind, "desperate" | "return") {
            let selected = serde_json::to_value(&self.instance(source_id)?.assembly_choice)
                .map_err(|_| EngineError::Invariant("an assembly selection"))?;
            let target_id = selected.get("targetId").and_then(Value::as_str)
                .ok_or(EngineError::Invariant("an assembly target"))?.to_owned();
            let target = self.instance(&target_id)?;
            if kind == "return" {
                let retrieval = literal(json!({
                    "assemblyReturn": true, "cardId": target_id, "seatId": actor,
                    "generation": target.entry_generation, "ownerSeat": target.owner_seat,
                }))?;
                self.state.pending_discard_retrieval = Some(retrieval);
                return Ok(());
            }
            let military = self.def(target)?.printed_abilities.military.unwrap_or(0).max(0);
            let amount = (military + 4).div_euclid(5);
            self.with_discard_batch(|engine| {
                let neutralize = literal(json!({"op": "neutralizeTarget"}))?;
                engine.apply_ops(actor, source_id, &[neutralize], std::slice::from_ref(&target_id))?;
                if engine.instance(&target_id)?.zone != ZoneName::Removed {
                    engine.remove_instance(&target_id, ZoneName::Removed)?;
                }
                Ok(())
            })?;
            let op = if selected.get("elder").and_then(Value::as_str) == Some("shadow") {
                "loseShadowInfluence"
            } else {
                "loseVorlonInfluence"
            };
            let loss = literal(json!({"op": op, "amount": amount}))?;
            return self.apply_ops(actor, source_id, &[loss], &[]);
        }
        let data = Map::from_iter([
            ("kind".to_owned(), json!(kind)),
            ("actor".to_owned(), json!(actor)),
            ("queue".to_owned(), json!(self.turn_order().into_iter().filter(|seat| kind != "assets" || seat != actor).collect::<Vec<_>>())),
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
            let assets = kind == "assets";
            if entries.is_empty() && !assets {
                continue;
            }
            if assets {
                options = vec![json!({"id": "agree", "label": "Agree"}), json!({"id": "decline", "label": "Decline"})];
            }
            let council = kind == "council";
            let name = self.def(self.instance(source_id)?)?.name.clone();
            let partial = json!({
                "questionSourceId": source_id, "chooserSeat": chooser, "kind": "list", "optional": false,
                "visibility": "public",
                "prompt": if assets {
                    "Agree to Liquidating Assets?"
                } else if council {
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
    pub(super) fn assembly_receipt(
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
        if text(&data, "stage")? != "queue" {
            return self.finish_assembly_entry(actor, ids, &data);
        }
        let play_id = text(&data, "eventPlayId")?.to_owned();
        if !self.state.event_plays.iter().any(|play| {
            play.id == play_id && !play.reversed && play.source_instance_id.as_deref() == Some(source_id.as_str())
        }) {
            return changed("That event play changed.");
        }
        if kind == "assets" {
            let [answer] = ids else {
                return changed("Choose agreement or refusal.");
            };
            if !matches!(answer.as_str(), "agree" | "decline") {
                return changed("Choose agreement or refusal.");
            }
            let agreed = data.get("agreed").and_then(Value::as_bool) == Some(true) && answer == "agree";
            data.insert("agreed".to_owned(), json!(agreed));
            return self.prompt_assembly_queue(&source_id, data);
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

    // ts: Engine.finishAssemblyQueue
    fn finish_assembly_queue(&mut self, source_id: &str, data: &Map<String, Value>) -> EngineResult<()> {
        let kind = text(data, "kind")?.to_owned();
        let discarded = number(data, "discarded")?;
        let rotated = number(data, "rotated")?;
        let play_id = data.get("eventPlayId").and_then(Value::as_str).map(str::to_owned);
        let agreed = data.get("agreed").and_then(Value::as_bool) == Some(true);
        let actor = text(data, "actor")?.to_owned();
        self.assembly_receipt(play_id.as_deref(), |engine| {
            if kind == "assets" {
                if !agreed {
                    return Ok(());
                }
                let turn = engine.state.turn;
                let grant_id = format!("liquidation-{}", engine.state.next_serial);
                engine.state.next_serial += 1;
                let grant = literal(json!({
                    "id": grant_id, "turn": turn, "amount": 5, "remaining": 5, "activated": true,
                    "countsForInitiative": false,
                }))?;
                let seat = engine.faction_mut(&actor)?;
                seat.scheduled_influence.get_or_insert_default().push(grant);
                seat.temporary_influence += 5;
                engine.record_benefit(json!({"kind": "scheduledInfluence", "seatId": actor, "amount": 5, "ruleEffectId": grant_id}))?;
                let rule_id = format!("liquidation-gain-{}", engine.state.next_serial);
                engine.state.next_serial += 1;
                let rule = literal(json!({
                    "id": rule_id, "kind": "liquidation-resolution", "actorSeat": actor, "sourceId": source_id,
                    "startTurn": turn, "endTurn": turn, "passedSeats": [],
                }))?;
                engine.state.turn_rules.get_or_insert_default().push(rule);
                return engine.record_benefit(json!({"kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": rule_id}));
            }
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
