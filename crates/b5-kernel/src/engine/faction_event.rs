//! The faction events: delegate, resigned, stinker, all-cards and destiny.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
};
use crate::model::{
    CardType, EffectOp, FactionEventKind, PendingChoice, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.delegateCharacters
    fn delegate_characters(&self, actor: &str) -> EngineResult<Vec<String>> {
        let turn = self.state.turn;
        let mut out = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::Support
                && self.def(card)?.primary_type == CardType::Character
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(turn)
                && (!self.promotion_restriction(card)? || self.promotion_permission(card)?)
                && !self.event_host_protected(actor, Some(&card.id), Some("character"), None)?
            {
                out.push(card.id.clone());
            }
        }
        Ok(out)
    }

    fn faction_event_budget(&self, actor: &str) -> EngineResult<(f64, f64)> {
        let seat = faction(&self.state, actor)?;
        let ambassador = self
            .ambassador_card(seat)
            .ok_or(EngineError::Invariant("a faction event without an ambassador"))?;
        Ok((
            self.payment_spendable(seat)?,
            self.unrest_play_surcharge(actor)? + self.host_rotate_influence_cost(ambassador)?,
        ))
    }

    // ts: Engine.prepareFactionEvent
    /// `true` when a choice was raised and the play waits for it.
    pub(super) fn prepare_faction_event(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: FactionEventKind,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let (partial, resume) = match kind {
            FactionEventKind::Delegate => {
                let candidates = self.delegate_characters(actor)?;
                let mut entries = Vec::new();
                for id in &candidates {
                    entries.push((id.clone(), self.instance(id)?.entry_generation));
                }
                if let Some(choice) = &source.faction_event_choice {
                    if choice.generation.0 != generation as f64
                        || choice.entries.iter().any(|entry| {
                            !entries.iter().any(|(id, current)| {
                                *id == entry.id && *current == entry.generation
                            })
                        })
                    {
                        return rejected("That promotion selection changed.");
                    }
                    return Ok(false);
                }
                let (spendable, overhead) = self.faction_event_budget(actor)?;
                let max = (candidates.len() as f64).min(spendable - overhead);
                if max < 0.0 {
                    return rejected("No affordable promotions.");
                }
                if max == 0.0 {
                    self.instance_mut(source_id)?.faction_event_choice =
                        Some(literal(json!({"generation": generation, "entries": []}))?);
                    return Ok(false);
                }
                let mut options = Vec::new();
                for id in &candidates {
                    options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
                }
                let offered: Vec<_> = entries
                    .iter()
                    .map(|(id, generation)| json!({"id": id, "generation": generation}))
                    .collect();
                (
                    json!({
                        "questionSourceId": source_id, "chooserSeat": actor, "kind": "target",
                        "optional": false, "visibility": "public",
                        "prompt": "Choose ready supporting characters to promote for this turn (1 influence each).",
                        "publicPrompt": format!("{} is choosing temporary promotions.", self.name(actor)),
                        "options": options, "min": 0, "max": crate::model::JsNumber(max),
                    }),
                    json!({
                        "flow": "faction-event-selection", "sourceId": source_id,
                        "generation": generation, "entries": offered,
                    }),
                )
            }
            FactionEventKind::Resigned if source.resigned_turns.is_none() => {
                let (spendable, overhead) = self.faction_event_budget(actor)?;
                let max = ((spendable - 1.0 - overhead) / 5.0).floor().max(0.0);
                let options: Vec<_> = (0_u32..)
                    .take_while(|n| f64::from(*n) <= max)
                    .map(|n| {
                        json!({"id": n.to_string(), "label": format!("{n} extra turns ({} extra influence)", 5 * n)})
                    })
                    .collect();
                let mut resume = Map::from_iter([
                    ("flow".to_owned(), json!("resigned-turns")),
                    ("sourceId".to_owned(), json!(source_id)),
                    ("generation".to_owned(), json!(generation)),
                    ("targetId".to_owned(), json!(target_id)),
                ]);
                if let Some(target) = target_id.and_then(|id| self.state.instances.get(id)) {
                    resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
                }
                (
                    json!({
                        "questionSourceId": source_id, "chooserSeat": actor, "kind": "amount",
                        "optional": false, "visibility": "public",
                        "prompt": "Choose additional turns to keep both ambassadors rotated (5 influence per turn).",
                        "publicPrompt": format!("{} is choosing how long the ambassadors remain rotated.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    Value::Object(resume),
                )
            }
            FactionEventKind::Resigned
            | FactionEventKind::Stinker
            | FactionEventKind::AllCards
            | FactionEventKind::Destiny => return Ok(false),
        };
        let Value::Object(resume) = resume else {
            return Err(EngineError::Invariant("a faction event resume"));
        };
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOption, faction-event-selection and resigned-turns
    pub(super) fn finish_faction_event_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        let source_id = text("sourceId").ok_or(EngineError::Invariant("faction event: source"))?;
        let source = self.state.instances.get(source_id).filter(|source| {
            pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && source.controller_seat == actor
                && source.zone == ZoneName::Hand
        });
        let Some(source) = source else {
            return rejected("That event changed.");
        };
        let generation = source.entry_generation;
        let target_id = text("targetId");
        if text("flow") == Some("resigned-turns") {
            let turns = option_ids
                .first()
                .and_then(|id| id.parse::<f64>().ok())
                .ok_or(EngineError::Invariant("resigned-turns: a number of turns"))?;
            self.instance_mut(source_id)?.resigned_turns = Some(crate::model::JsNumber(turns));
            let current = target_id
                .and_then(|id| self.state.instances.get(id))
                .map(|target| target.entry_generation);
            if current != pending.resume.get("targetGeneration").and_then(Value::as_i64) {
                return rejected("That ambassador entry changed.");
            }
        } else {
            let offered = pending
                .resume
                .get("entries")
                .and_then(Value::as_array)
                .ok_or(EngineError::Invariant("faction-event-selection: entries"))?;
            let mut entries = Vec::new();
            for id in option_ids {
                let entry = offered.iter().find(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(id.as_str())
                        && self.state.instances.get(id).is_some_and(|card| {
                            entry.get("generation").and_then(Value::as_i64)
                                == Some(card.entry_generation)
                        })
                });
                let Some(entry) = entry else {
                    return rejected("That promotion entry changed.");
                };
                entries.push(entry.clone());
            }
            self.instance_mut(source_id)?.faction_event_choice =
                Some(literal(json!({"generation": generation, "entries": entries}))?);
        }
        self.finish_play(actor, source_id, target_id)
    }

    // ts: Engine.applyFactionEvent
    pub(super) fn apply_faction_event(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: FactionEventKind,
        targets: &[String],
    ) -> EngineResult<()> {
        match kind {
            FactionEventKind::AllCards => self.apply_all_cards(actor, source_id),
            FactionEventKind::Stinker => self.apply_stinker(actor, source_id, targets),
            FactionEventKind::Delegate => self.apply_delegate(actor, source_id),
            FactionEventKind::Resigned => self.apply_resigned(actor, source_id, targets),
            FactionEventKind::Destiny => self.apply_destiny(actor, source_id),
        }
    }

    fn apply_all_cards(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let amount = (10.0 - self.reader().effective_influence_rating(seat)?).max(0.0_f64);
        if amount == 0.0 {
            return Ok(());
        }
        let draws = self.state.draw_history.as_ref().map_or(0, Vec::len);
        let ops: [EffectOp; 2] = [
            literal(json!({"op": "gainInfluence", "amount": amount}))?,
            literal(json!({"op": "drawCards", "amount": amount}))?,
        ];
        self.apply_ops(actor, source_id, &ops, &[])?;
        if self.state.draw_history.as_ref().map_or(0, Vec::len) > draws {
            self.instance_mut(source_id)?.event_irreversible_reason =
                Some("Private cards were drawn (REV03).".to_owned());
        }
        // ts: Engine.enqueueEventReadies
        let entries: Vec<_> = controlled(&self.state.instances, actor)
            .filter(|card| self.in_play(card))
            .map(|card| json!({"id": card.id, "generation": card.entry_generation}))
            .collect();
        if let Some(queue) = &self.state.event_ready_queue {
            let mut queue = serde_json::to_value(queue)
                .map_err(|_| EngineError::Invariant("an event ready queue"))?;
            if let Some(list) = queue.get_mut("entries").and_then(Value::as_array_mut) {
                list.extend(entries);
            }
            self.state.event_ready_queue = Some(literal(queue)?);
        } else {
            let generation = self.instance(source_id)?.entry_generation;
            self.state.event_ready_queue = Some(literal(json!({
                "actor": actor, "sourceId": source_id, "sourceGeneration": generation,
                "turn": self.state.turn, "entries": entries,
            }))?);
        }
        Ok(())
    }

    fn apply_stinker(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let targets: Vec<&str> = targets.iter().map(String::as_str).collect();
        let seat = self.target_seat(&targets, actor);
        let mut rotated = Vec::new();
        for card in controlled(&self.state.instances, &seat) {
            if !self.in_play(card) {
                continue;
            }
            // A converted card is never a character or fleet.
            if card.converted_card_type.is_some()
                || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
            {
                rotated.push(card.id.clone());
            }
        }
        let rotate: EffectOp = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
        for id in rotated {
            self.apply_ops(actor, source_id, std::slice::from_ref(&rotate), &[id])?;
        }
        for kind in [TurnRuleKind::AgendaLock, TurnRuleKind::NoFreeDraws] {
            let id = format!("stinker-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let turn = self.state.turn;
            let rule = literal(json!({
                "id": id, "kind": kind, "sourceId": source_id, "targetSeat": seat,
                "startTurn": turn, "endTurn": turn, "passedSeats": [],
            }))?;
            self.state.turn_rules.get_or_insert_default().push(rule);
            self.record_benefit(json!({"kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": id}))?;
        }
        let ids = self.instance_ids();
        let discard: EffectOp = literal(json!({"op": "discardEnhancementReversibly"}))?;
        for id in ids {
            let card = self.instance(&id)?;
            let hosted = self.in_play(card)
                && self.def(card)?.name == "Egyptian God of Frustration"
                && card
                    .attached_to
                    .as_ref()
                    .and_then(|host| self.state.instances.get(host))
                    .is_some_and(|host| host.controller_seat == seat);
            if hosted {
                self.apply_ops(actor, source_id, std::slice::from_ref(&discard), &[id])?;
            }
        }
        Ok(())
    }

    fn apply_delegate(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let entries: Vec<String> = self
            .instance(source_id)?
            .faction_event_choice
            .as_ref()
            .ok_or(EngineError::Invariant("delegate without a selection"))?
            .entries
            .iter()
            .map(|entry| entry.id.clone())
            .collect();
        let promote: EffectOp = literal(json!({"op": "promoteReversibly"}))?;
        for target in entries {
            self.apply_ops(actor, source_id, std::slice::from_ref(&promote), std::slice::from_ref(&target))?;
            let id = format!("delegate-expiry-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let generation = self.instance(&target)?.entry_generation;
            let turn = self.state.turn;
            let expiry = literal(json!({
                "id": id, "targetId": target, "generation": generation, "turn": turn,
            }))?;
            self.state.promotion_expiries.get_or_insert_default().push(expiry);
            self.record_benefit(json!({
                "kind": "promotionExpiry", "seatId": actor, "amount": 1, "ruleEffectId": id,
                "targetInstanceId": target, "targetEntryGeneration": generation, "effectTurn": turn,
            }))?;
        }
        Ok(())
    }

    fn faction_ambassador_id(&self, actor: &str) -> EngineResult<String> {
        let seat = faction(&self.state, actor)?;
        Ok(self
            .ambassador_card(seat)
            .ok_or(EngineError::Invariant("a faction event without an ambassador"))?
            .id
            .clone())
    }

    fn apply_resigned(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let ambassador = self.faction_ambassador_id(actor)?;
        let target = targets
            .first()
            .ok_or(EngineError::Invariant("resigned without a target"))?
            .clone();
        let rotate: EffectOp = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
        self.apply_ops(actor, source_id, &[rotate], std::slice::from_ref(&target))?;
        let turns = safe_integer(
            self.instance(source_id)?.resigned_turns.map_or(0.0, |turns| turns.0),
            "resignedTurns",
        )?;
        if turns == 0 {
            return Ok(());
        }
        for card_id in [ambassador, target] {
            let id = format!("resigned-lock-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let turn = self.state.turn;
            let until = turn + turns;
            let card = self.instance_mut(&card_id)?;
            let generation = card.entry_generation;
            let seat = card.controller_seat.clone();
            card.event_ready_locks.get_or_insert_default().push(literal(json!({
                "id": id, "generation": generation, "untilTurn": until,
            }))?);
            for n in 1..=turns {
                card.ready_skips.get_or_insert_default().push(literal(json!({
                    "id": id, "turn": turn + n, "generation": generation,
                }))?);
            }
            self.record_benefit(json!({
                "kind": "eventReadyLock", "seatId": seat, "amount": 1, "ruleEffectId": id,
                "targetInstanceId": card_id, "targetEntryGeneration": generation, "effectTurn": until,
            }))?;
        }
        Ok(())
    }

    fn apply_destiny(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let ambassador = self.faction_ambassador_id(actor)?;
        let mode = self
            .behavior(self.instance(source_id)?)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.destiny_mode))
            .map_or(0.0, |mode| mode.0);
        let mut recipients = Vec::new();
        if mode < 10.0 {
            recipients.push(("destiny-ambassador", ambassador.clone()));
        }
        if mode >= 5.0 {
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Character
                    && card.id != ambassador
                {
                    recipients.push(("destiny-character", card.id.clone()));
                }
            }
        }
        for (prefix, target) in recipients {
            let id = format!("{prefix}-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let generation = self.instance(&target)?.entry_generation;
            let effect = literal(json!({
                "id": id, "turn": self.state.turn, "mark": "destiny", "amount": 1,
                "targetId": target, "targetGeneration": generation,
            }))?;
            self.state.mark_ability_effects.get_or_insert_default().push(effect);
            self.record_benefit(json!({"kind": "markAbilityEffect", "seatId": actor, "amount": 1, "ruleEffectId": id}))?;
        }
        if mode == 10.0 {
            self.enter_play_by(source_id, ZoneName::Support, actor, actor, super::entry::EntryMethod::PutIntoPlay)?;
            let source = self.instance_mut(source_id)?;
            source.converted_card_type = Some(literal(Value::String("enhancement".to_owned()))?);
            source.converted_subtypes = Some(vec![literal(Value::String("Character".to_owned()))?]);
            source.attached_to = Some(ambassador);
            let generation = source.entry_generation;
            self.record_benefit(json!({
                "kind": "eventEntry", "entryOrigin": "discard", "seatId": actor, "amount": 1,
                "targetInstanceId": source_id, "targetEntryGeneration": generation,
                "sourceInstanceId": source_id,
            }))?;
        }
        Ok(())
    }
}
