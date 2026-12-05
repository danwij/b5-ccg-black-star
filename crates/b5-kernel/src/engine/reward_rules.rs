//! Reward ops that record a lasting rule or choice.

use serde_json::{Value, json};

use super::{Engine, error::EngineResult, helpers::literal};
use super::error::EngineError;
use super::helpers::active_factions;
use crate::model::{EffectOp, MarkName};
use crate::model::CardType;
use super::helpers::{controlled, faction};

use crate::model::{PendingChoice, PhaseName};
use crate::model::{CardInstance, ZoneName};

impl Engine {
    // ts: the marks kind of the scheduleEconomy op
    fn schedule_mark_economy(&mut self, source_id: &str) -> EngineResult<()> {
        let seats: Vec<String> =
            active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        for recipient in seats {
            let id = format!("marks-allowance-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let grant = literal(json!({
                "id": id, "turn": self.state.turn + 1, "amount": 0,
                "markAtActivation": "destiny", "countsForInitiative": false,
            }))?;
            self.faction_mut(&recipient)?.scheduled_influence.get_or_insert_default().push(grant);
            self.record_benefit(json!({
                "kind": "scheduledInfluence", "seatId": recipient, "amount": 0,
                "ruleEffectId": id,
            }))?;
            let payment: EffectOp = literal(json!({
                "op": "scheduleReadyPayment", "amount": 1, "timing": "endReady",
            }))?;
            let target = format!("seat:{recipient}");
            self.apply_ops(&recipient, source_id, &[payment], &[target])?;
            self.state
                .ready_payments
                .as_mut()
                .and_then(|payments| payments.last_mut())
                .ok_or(EngineError::Invariant("a marked ready payment"))?
                .per_mark = Some(literal(json!("doom"))?);
        }
        Ok(())
    }

    // ts: the scheduleEconomy op of Engine.applyApplicableOps
    pub(super) fn apply_schedule_economy(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op.get("kind").and_then(Value::as_str);
        let rule_kind = match kind {
            Some("locations") => Some("location-sponsorship"),
            Some("second-conflict") => Some("extra-card-conflict"),
            Some("catchup-draw") => Some("catchup-draw"),
            _ => None,
        };
        if let Some(rule_kind) = rule_kind {
            let id = format!("economy-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let named: Vec<&str> = targets.iter().map(String::as_str).collect();
            let turn = self.state.turn + 1;
            let rule = literal(json!({
                "id": id, "kind": rule_kind, "sourceId": source_id, "actorSeat": actor,
                "targetSeat": self.target_seat(&named, actor), "startTurn": turn, "endTurn": turn,
                "passedSeats": [],
            }))?;
            self.state.turn_rules.get_or_insert_default().push(rule);
            self.record_benefit(json!({
                "kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": id,
            }))?;
        }
        if kind == Some("marks") {
            return self.schedule_mark_economy(source_id);
        }
        if kind != Some("strife-sponsors") {
            return match rule_kind {
                Some(_) => Ok(()),
                None => Err(EngineError::Unsupported("applyOps: scheduleEconomy: another kind")),
            };
        }
        let mut ranked = Vec::new();
        for seat in active_factions(&self.state) {
            ranked.push((seat.seat_id.clone(), self.faction_mark_total(seat, MarkName::Strife)?));
        }
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        let Some((recipient, marks)) = ranked.first() else {
            return Ok(());
        };
        if ranked.get(1).is_some_and(|next| next.1 >= *marks) {
            return Ok(());
        }
        let id = format!("sponsor-allowance-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id": id, "turn": self.state.turn + 1, "amount": 4, "purpose": "character-sponsor",
            "countsForInitiative": false,
        }))?;
        self.faction_mut(recipient)?.scheduled_influence.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind": "scheduledInfluence", "seatId": recipient, "amount": 4, "ruleEffectId": id,
        }))
    }

    // ts: the supplyWithoutParticipation op of Engine.applyApplicableOps
    pub(super) fn apply_supply_without_participation(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let changed =
            || EngineError::Rejected("That participation effect target changed.".to_owned());
        let target = targets
            .first()
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(changed)?;
        if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
            return Err(changed());
        }
        let (target, generation) = (target.id.clone(), target.entry_generation);
        let source_generation = self.instance(source_id)?.entry_generation;
        let id = format!("participation-control-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut effect = json!({
            "id": id, "sourceId": source_id, "sourceGeneration": source_generation,
            "kind": "supply-only", "turn": self.state.turn, "sourceSeat": actor,
            "targetId": target, "generation": generation,
        });
        if let (Some(fields), Some(action)) =
            (effect.as_object_mut(), self.ongoing_action_id(source_id)?)
        {
            fields.insert("actionId".to_owned(), json!(action));
        }
        let effect = literal(effect)?;
        self.state.participation_effects.get_or_insert_default().push(effect);
        self.record_benefit(json!({
            "kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": id,
        }))
    }

    // ts: the grantAbilityAction op of Engine.applyApplicableOps
    pub(super) fn apply_grant_ability_action(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let fixed = op.get("fixedTarget").and_then(Value::as_bool) == Some(true);
        let target = if fixed {
            let card = targets
                .first()
                .and_then(|id| self.state.instances.get(id))
                .filter(|card| self.in_play(card))
                .ok_or_else(|| EngineError::Rejected("Choose an in-play target.".to_owned()))?;
            Some(json!({"id": card.id, "generation": card.entry_generation}))
        } else {
            None
        };
        let id = format!("ability-grant-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut grant = json!({
            "id": id, "questionSourceId": source_id, "seatId": actor, "turn": self.state.turn,
            "spec": op.get("spec"),
        });
        if let (Some(fields), Some(target)) = (grant.as_object_mut(), target) {
            fields.insert("target".to_owned(), target);
        }
        let grant = literal(grant)?;
        self.state.granted_ability_actions.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind": "abilityActionGrant", "seatId": actor, "amount": 1, "ruleEffectId": id,
        }))
    }

    // ts: the racialEvent op of Engine.applyApplicableOps
    pub(super) fn apply_racial_event(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let choice = self.instance(source_id)?.racial_event_choice.clone();
        let choice = serde_json::to_value(choice)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        match op.get("kind").and_then(Value::as_str) {
            Some("power-play") => {
                let before = faction(&self.state, actor)?.unrest;
                let amount = choice.get("unrest").cloned().unwrap_or_else(|| json!(0));
                let raise: EffectOp =
                    literal(json!({"op": "adjustUnrest", "amount": amount, "who": "actor"}))?;
                self.apply_ops(actor, source_id, &[raise], &[])?;
                let gained = faction(&self.state, actor)?.unrest - before;
                if gained > 0 {
                    let mark: EffectOp =
                        literal(json!({"op": "addMark", "mark": "shadow", "amount": gained}))?;
                    let target: Vec<String> = targets.iter().take(1).cloned().collect();
                    self.apply_ops(actor, source_id, &[mark], &target)?;
                }
            }
            Some("reputation") => {
                let ambassador = self
                    .ambassador_card(faction(&self.state, actor)?)
                    .ok_or_else(|| EngineError::Rejected("No current ambassador.".to_owned()))?;
                let mut amount = choice
                    .get("fleets")
                    .and_then(Value::as_array)
                    .map_or(0.0, |fleets| fleets.len() as f64);
                for mark in [MarkName::Destiny, MarkName::Shadow, MarkName::Vorlon] {
                    amount += self.mark_total(ambassador, mark)?;
                }
                if amount > 0.0 {
                    let target = ambassador.id.clone();
                    let boost: EffectOp = literal(json!({
                        "op": "continuousAbility", "ability": "diplomacy", "amount": amount,
                        "until": "endOfTurn",
                    }))?;
                    self.apply_ops(actor, source_id, &[boost], &[target])?;
                }
            }
            _ => {
                let mut narns = Vec::new();
                for card in controlled(&self.state.instances, actor) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Character
                        && self.loyal_to(card, Some("Narn"))?
                    {
                        narns.push(card.id.clone());
                    }
                }
                for target in narns {
                    let resist: EffectOp = literal(json!({
                        "op": "grantAttackDamageResist", "amount": 3, "until": "endOfTurn",
                    }))?;
                    self.apply_ops(actor, source_id, &[resist], &[target])?;
                }
                if self.faction_mark_total(faction(&self.state, actor)?, MarkName::Destiny)? >= 5.0 {
                    let id = format!("event-return-{}", self.state.next_serial);
                    self.state.next_serial += 1;
                    let item = literal(json!({
                        "id": id, "actor": actor, "sourceId": source_id,
                        "generation": self.instance(source_id)?.entry_generation,
                        "turn": self.state.turn, "resolved": false,
                    }))?;
                    self.state.end_turn_event_returns.get_or_insert_default().push(item);
                    self.record_benefit(json!({
                        "kind": "eventRecovery", "ruleEffectId": id, "seatId": actor, "amount": 1,
                    }))?;
                }
            }
        }
        self.instance_mut(source_id)?.racial_event_choice = None;
        Ok(())
    }

    // ts: the grantAttackDamageResist op of Engine.applyApplicableOps
    pub(super) fn apply_attack_damage_resist(
        &mut self,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = targets
            .first()
            .filter(|id| self.state.instances.get(id.as_str()).is_some())
            .ok_or_else(|| EngineError::Rejected("Choose a target.".to_owned()))?;
        if op.get("until").and_then(Value::as_str) != Some("endOfTurn") {
            return Ok(());
        }
        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Unsupported("applyOps: a resistance amount"))?;
        let turn = self.state.turn;
        let card = self.instance_mut(id)?;
        let total = card.attack_damage_resist_until_eot.unwrap_or(0) + amount;
        card.attack_damage_resist_until_eot = Some(total);
        let (seat, generation) = (card.controller_seat.clone(), card.entry_generation);
        self.record_benefit(json!({
            "kind": "attackResistance", "amount": amount, "seatId": seat, "targetInstanceId": id,
            "targetEntryGeneration": generation, "effectTurn": turn,
        }))
    }

    // ts: the unexpectedActivity op of Engine.applyApplicableOps
    pub(super) fn apply_unexpected_activity(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let named: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&named, actor);
        if target == actor {
            return Err(EngineError::Rejected(
                "Unexpected Activity targets another player.".to_owned(),
            ));
        }
        let id = format!("unexpected-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id": id, "actor": actor, "target": target, "sourceId": source_id,
            "turn": self.state.turn + 1,
        }))?;
        self.state.unexpected_activities.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind": "unexpectedActivity", "ruleEffectId": id, "seatId": actor, "amount": 1,
        }))
    }

    // ts: the conflictInfluenceChoice op of Engine.applyApplicableOps
    pub(super) fn prompt_conflict_influence_choice(
        &mut self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<()> {
        let id = self.context.conflict_reward_context_id.as_deref();
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == id)
            .ok_or_else(|| {
                EngineError::Rejected("A conflict reward is required.".to_owned())
            })?;
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("conflict-influence-choice"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("conflictId".to_owned(), json!(conflict.id));
        if let Some(seat) = &conflict.target_faction_seat {
            resume.insert("targetSeat".to_owned(), json!(seat));
        }
        resume.insert("actor".to_owned(), json!(actor));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
                "optional": true, "visibility": "public",
                "prompt": "Choose the conflict's influence benefit, or decline.",
                "publicPrompt": format!("{} is choosing a conflict benefit.", self.name(actor)),
                "options": [
                    {"id": "gain", "label": "Gain 1 influence"},
                    {"id": "lose", "label": "Target loses 1 influence"},
                    {"id": "decline", "label": "Decline influence benefit"},
                ],
                "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the conflict-influence-choice flow of Engine.resolveOptionNative
    pub(super) fn finish_conflict_influence_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let rejected = |message: &str| EngineError::Rejected(message.to_owned());
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        let source = text("sourceId").filter(|id| self.state.instances.get(*id).is_some());
        let conflict = text("conflictId")
            .filter(|id| self.state.conflicts.iter().any(|conflict| conflict.id == *id));
        let (Some(source), Some(conflict)) = (source, conflict) else {
            return Err(rejected("That reward choice expired."));
        };
        if pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || text("actor") != Some(actor)
        {
            return Err(rejected("That reward choice expired."));
        }
        let op = match selected {
            "gain" => Some("gainInfluence"),
            "lose" => Some("loseInfluence"),
            "decline" => None,
            _ => return Err(rejected("Choose an offered conflict benefit.")),
        };
        let conflict = conflict.to_owned();
        if let Some(op) = op {
            let op: EffectOp = literal(json!({"op": op, "amount": 1}))?;
            let target = format!("seat:{}", text("targetSeat").unwrap_or("undefined"));
            let source = source.to_owned();
            let previous = self.context.conflict_reward_context_id.replace(conflict.clone());
            let applied = self.apply_ops(actor, &source, &[op], &[target]);
            self.context.conflict_reward_context_id = previous;
            applied?;
        }
        if self.state.phase == PhaseName::Resolution
            && self.state.resolving_conflict_id.as_deref() == Some(conflict.as_str())
        {
            self.continue_resolved_conflict(&conflict)?;
        }
        Ok(())
    }

    // ts: the discardControlledCharacterOnFailure op of Engine.applyApplicableOps
    pub(super) fn prompt_character_penalty(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let margin = op.get("margin").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let id = self.context.conflict_reward_context_id.as_deref();
        let Some(conflict) = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == id) else {
            return Ok(());
        };
        let deficit = (conflict.opposition
            - conflict.support) as f64;
        if conflict.won != Some(false) || deficit < margin {
            return Ok(());
        }
        let conflict_id = conflict.id.clone();
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for card in self.penalty_characters(actor)? {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        if options.is_empty() {
            return Ok(());
        }
        let Value::Object(resume) = json!({
            "flow": "conflict-character-penalty", "conflictId": conflict_id, "entries": entries,
        }) else {
            return Err(EngineError::Invariant("a penalty resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "target",
                "optional": false, "visibility": "public",
                "prompt": "Choose a supporting or non-ambassador Inner Circle character to discard.",
                "publicPrompt": format!("{} is choosing the conflict penalty.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    fn penalty_characters(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let mut result = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && Some(card.id.as_str()) != ambassador
                && self.def(card)?.primary_type == CardType::Character
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: the conflict-character-penalty flow of Engine.resolveOptionNative
    pub(super) fn finish_character_penalty(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let conflict = pending
            .resume
            .get("conflictId")
            .and_then(Value::as_str)
            .filter(|id| self.state.conflicts.iter().any(|conflict| conflict.id == *id));
        let generation = pending
            .resume
            .get("entries")
            .and_then(|entries| entries.get(selected))
            .and_then(Value::as_i64);
        let legal = self
            .penalty_characters(actor)?
            .iter()
            .any(|card| card.id == selected && Some(card.entry_generation) == generation);
        let (Some(conflict), true) = (conflict, legal) else {
            return Err(EngineError::Rejected(
                "That penalty target changed.".to_owned(),
            ));
        };
        let conflict = conflict.to_owned();
        self.remove_instance(selected, ZoneName::Discard)?;
        self.continue_resolved_conflict(&conflict)
    }

    // ts: Engine.applyStateTreatment, the Shadow Strike kind
    pub(super) fn apply_state_treatment(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op.get("kind").and_then(Value::as_str).unwrap_or("unnamed");
        if kind != "shadow-strike" {
            return Err(EngineError::unsupported_named("applyStateTreatment", kind));
        }
        for id in targets {
            let changed =
                || EngineError::Rejected("That treatment target changed.".to_owned());
            let target = self.state.instances.get(id).ok_or_else(changed)?;
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Fleet {
                return Err(changed());
            }
            let military = self.reader().current_ability(
                target,
                &*self.def(target)?,
                crate::model::AbilityName::Military,
            )?;
            if military <= self.play_shadow_influence(self.instance(source_id)?)? {
                self.set_direct_neutralization(actor, source_id, id, true)?;
            }
        }
        Ok(())
    }

}
