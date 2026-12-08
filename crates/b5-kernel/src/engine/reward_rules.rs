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
use crate::model::AbilityName;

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

    // ts: the supplyWithoutParticipation and halfNextFleetSupport ops of Engine.applyApplicableOps
    pub(super) fn apply_supply_without_participation(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        half: bool,
    ) -> EngineResult<()> {
        let changed =
            || EngineError::Rejected("That participation effect target changed.".to_owned());
        let first = targets.first().map_or("", String::as_str);
        let target = self.state.instances.get(first);
        if half {
            let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == first)
                .ok_or_else(changed)?;
            if !super::events::eyes_conflict_legal(conflict)? {
                return Err(changed());
            }
        } else if !target.is_some_and(|target| self.in_play(target))
            || target.map(|target| self.def(target)).transpose()?
                .is_none_or(|definition| definition.primary_type != CardType::Character)
        {
            return Err(changed());
        }
        let target = target.map(|target| (target.id.clone(), target.entry_generation));
        let source_generation = self.instance(source_id)?.entry_generation;
        let id = format!("participation-control-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut effect = json!({
            "id": id, "sourceId": source_id, "sourceGeneration": source_generation,
            "kind": if half { "next-fleet-half" } else { "supply-only" },
            "turn": self.state.turn, "sourceSeat": actor,
        });
        if let Some(fields) = effect.as_object_mut() {
            match target {
                Some((target, generation)) => {
                    fields.insert("targetId".to_owned(), json!(target));
                    fields.insert("generation".to_owned(), json!(generation));
                }
                None => {
                    fields.insert("conflictId".to_owned(), json!(first));
                }
            }
            if let Some(action) = self.ongoing_action_id(source_id)? {
                fields.insert("actionId".to_owned(), json!(action));
            }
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

    // ts: Engine.applyDoomedExpedition
    pub(super) fn apply_doomed_expedition(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let named: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target_seat = self.target_seat(&named, actor);
        let observer = faction(&self.state, actor)?;
        let since = observer
            .last_substantive_sequence
            .max(observer.last_pass_sequence.unwrap_or(-1));
        let searches: Vec<_> = self
            .state
            .doomed_searches
            .iter()
            .flatten()
            .filter(|row| {
                row.actor == target_seat && row.turn == self.state.turn && row.sequence > since
            })
            .cloned()
            .collect();
        if searches.is_empty() {
            return Err(EngineError::Rejected(
                "That player has not searched their deck into hand as an action since your last action."
                    .to_owned(),
            ));
        }
        self.with_discard_batch(|engine| {
            let mut discarded: Vec<&str> = Vec::new();
            for found in searches.iter().flat_map(|row| &row.cards) {
                let Some(card) = engine.state.instances.get(&found.id) else {
                    continue;
                };
                if discarded.contains(&found.id.as_str())
                    || card.zone != ZoneName::Hand
                    || engine.zone_seat(card) != target_seat
                    || card.entry_generation != found.generation
                    || card.secret_key != found.key
                {
                    continue;
                }
                discarded.push(&found.id);
                engine.move_zone(&found.id, ZoneName::Discard)?;
                let card = engine.instance_mut(&found.id)?;
                card.face_down = false;
                card.controller_seat = card.owner_seat.clone();
                let generation = card.entry_generation;
                engine.record_benefit(json!({
                    "kind": "handDiscard", "seatId": target_seat, "sourceInstanceId": source_id,
                    "targetInstanceId": found.id, "targetEntryGeneration": generation, "amount": 1,
                }))?;
                let summary = format!(
                    "{} discards {}.",
                    engine.name(&target_seat),
                    engine.def(engine.instance(&found.id)?)?.name
                );
                engine.log("public", &summary, None)?;
            }
            Ok(())
        })?;
        for row in &searches {
            let id = format!("doomed-return-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let pending = literal(json!({
                "id": id, "sourceId": row.source_id, "generation": row.source_generation,
                "eventId": source_id, "actor": actor, "turn": self.state.turn,
            }))?;
            self.state.doomed_returns.get_or_insert_default().push(pending);
            self.record_benefit(json!({
                "kind": "doomedReturn", "ruleEffectId": id, "seatId": target_seat, "amount": 1,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.settleDoomedReturns
    pub(super) fn settle_doomed_returns(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let count = self.state.doomed_returns.as_ref().map_or(0, Vec::len);
        for index in 0..count {
            let Some(row) = self.state.doomed_returns.as_mut().and_then(|rows| rows.get_mut(index))
            else {
                continue;
            };
            if row.done == Some(true) || row.canceled == Some(true) || row.turn.0 != turn as f64 {
                continue;
            }
            row.done = Some(true);
            let (source, generation, event) =
                (row.source_id.clone(), row.generation.0, row.event_id.clone());
            let Some(card) = self.state.instances.get(&source) else {
                continue;
            };
            let ambassador = self
                .state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(source.as_str()));
            if !self.in_play(card) || card.entry_generation as f64 != generation || ambassador {
                continue;
            }
            let owner = card.owner_seat.clone();
            if self.state.instances.get(event.as_str()).is_none() {
                continue;
            }
            let play = self
                .state
                .event_plays
                .iter()
                .rev()
                .find(|play| {
                    play.source_instance_id.as_deref() == Some(event.as_str())
                        && play.turn == Some(turn)
                        && !play.reversed
                })
                .map(|play| play.id.clone());
            let start = self.state.operations.len();
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let returned = self.return_ranked_character(&owner, &source, &event);
            self.context.recording_event_effects = previous;
            let added: Vec<String> = self
                .state
                .operations
                .iter()
                .skip(start)
                .filter(|op| op.causal_rule_id.is_none())
                .map(|op| op.id.clone())
                .collect();
            if let Some(record) = self
                .state
                .event_plays
                .iter_mut()
                .find(|record| Some(&record.id) == play.as_ref())
            {
                record.operation_ids.extend(added);
            }
            returned?;
        }
        Ok(())
    }

    // ts: the selectiveConflictBenefit op of Engine.applyApplicableOps
    pub(super) fn apply_selective_conflict_benefit(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let context = self.context.conflict_reward_context_id.as_deref();
        let Some(conflict) = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == context)
        else {
            return Ok(());
        };
        let Some(target) = self.live_conflict_card_target(conflict) else {
            return Ok(());
        };
        let margin = (conflict.support - conflict.opposition).max(0);
        let target = target.id.clone();
        let targets = [target.clone()];
        match op.get("kind").and_then(Value::as_str) {
            Some("corrupt") => {
                for _ in 0..=margin.checked_div(10).unwrap_or(0) {
                    let card = self.instance(&target)?;
                    if self.mark_total(card, MarkName::Destiny)? == 0.0 {
                        let doom: EffectOp =
                            literal(json!({"op": "addMark", "mark": "doom", "amount": 1}))?;
                        self.apply_ops(actor, source_id, &[doom], &targets)?;
                    } else if !self.purge_mark_blocked(MarkName::Destiny)? {
                        // Fate Awaits would raise the required amount.
                        self.fate_awaits_guard()?;
                        if self.simple_purgeable_total(self.instance(&target)?, MarkName::Destiny)?
                            >= 1.0
                        {
                            let purge: EffectOp = literal(json!({
                                "op": "purgeMark", "mark": "destiny", "amount": 1,
                            }))?;
                            self.apply_ops(actor, source_id, &[purge], &targets)?;
                        }
                    }
                }
                Ok(())
            }
            Some("blind")
                if self.def(self.instance(&target)?)?.primary_type != CardType::Group =>
            {
                let neutralize: EffectOp = literal(json!({"op": "neutralizeReversibly"}))?;
                self.apply_ops(actor, source_id, &[neutralize], &targets)
            }
            Some("blind") => self.remove_instance(&target, ZoneName::Discard),
            _ => {
                self.remove_instance(&target, ZoneName::Discard)?;
                let gain: EffectOp = literal(json!({"op": "gainInfluence", "amount": 1}))?;
                self.apply_ops(actor, source_id, &[gain], &[])?;
                self.move_zone(source_id, ZoneName::Discard)?;
                let owner = self.instance(source_id)?.owner_seat.clone();
                let mut pile = self.checked_discard_pile(&owner, &[])?;
                pile.retain(|id| id != source_id);
                pile.push(source_id.to_owned());
                self.state.discard_order.get_or_insert_default().insert(owner, pile)?;
                self.instance_mut(source_id)?.face_down = false;
                Ok(())
            }
        }
    }

    // ts: the blankText op of Engine.applyApplicableOps
    pub(super) fn apply_blank_text(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(card) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        let protected = self.behavior(card)?.is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|c| c.cannot_be_blanked == Some(true))
                || behavior.enhancement.as_ref().is_some_and(|e| e.cannot_be_blanked == Some(true))
        });
        let id = card.id.clone();
        if protected {
            let summary = format!("{} cannot be blanked.", self.def(card)?.name);
            return self.log("public", &summary, None);
        }
        self.instance_mut(&id)?.suppressed = true;
        self.reconcile_attached_mark_purges()
    }

    // ts: the removeNamedFromPlay op of Engine.applyApplicableOps
    pub(super) fn apply_remove_named(&mut self, op: &Value) -> EngineResult<()> {
        let names: Vec<String> = op
            .get("names")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_lowercase)
            .collect();
        let ban = op.get("banFromReentry").and_then(Value::as_bool) == Some(true);
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance(&id)?;
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) {
                continue;
            }
            let definition = self.def(card)?;
            if !names.contains(&definition.name.to_lowercase()) {
                continue;
            }
            let (name, identity) = (definition.name.clone(), definition.identity_key.clone());
            drop(definition);
            self.remove_instance(&id, ZoneName::Removed)?;
            if ban && !self.state.banned_identity_keys.contains(&identity) {
                self.state.banned_identity_keys.push(identity);
            }
            self.log("public", &format!("{name} is removed from the game."), None)?;
        }
        Ok(())
    }

    // ts: the protectionExchange op of Engine.applyApplicableOps
    /// The Unstuck in Time kind is not translated.
    pub(super) fn apply_protection_exchange(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let unprotected = match targets.first().and_then(|id| self.state.instances.get(id)) {
            Some(card) => self.in_play(card) && !self.effect_untargetable(card)?,
            None => false,
        };
        if !unprotected {
            return Err(EngineError::Rejected(
                "Choose a current unprotected participant.".to_owned(),
            ));
        }
        if op.get("kind").and_then(Value::as_str) != Some("abandoned") {
            return Err(EngineError::Unsupported("applyUnstuckInTime"));
        }
        let source = self.instance(source_id)?;
        let entry = crate::model::IdGeneration {
            id: source.id.clone(),
            generation: source.entry_generation,
        };
        let abandoned = self.state.abandoned_sources.get_or_insert_default();
        if !abandoned.contains(&entry) {
            abandoned.push(entry);
        }
        Ok(())
    }

    // ts: the pushedWar op of Engine.applyApplicableOps
    pub(super) fn apply_pushed_war(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let named: Vec<&str> = targets.iter().map(String::as_str).collect();
        let pair = (actor.to_owned(), self.target_seat(&named, actor));
        let choice = literal(json!({"pair": pair}))?;
        let prior = self.instance_mut(source_id)?.political_event_choice.replace(Box::new(choice));
        let op: EffectOp = literal(json!({"op": "politicalEvent", "kind": "popular-war"}))?;
        let applied = self.apply_ops(actor, source_id, &[op], &[]);
        self.instance_mut(source_id)?.political_event_choice = prior;
        applied
    }

    // ts: the grantChaos op of Engine.applyApplicableOps
    pub(super) fn apply_grant_chaos(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = targets.first().map_or(source_id, String::as_str);
        if self.state.instances.get(id).is_none() || !self.effect_application_allows(id)? {
            return Ok(());
        }
        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Unsupported("grantChaos: a fractional amount"))?;
        self.instance_mut(id)?.chaos += amount;
        Ok(())
    }

    // ts: the resolutionDouble op of Engine.applyApplicableOps
    pub(super) fn apply_resolution_double(&mut self, targets: &[String]) -> EngineResult<()> {
        if let Some(id) = targets.first().filter(|id| self.state.instances.get(id.as_str()).is_some())
        {
            self.instance_mut(id)?.resolution_double = true;
        }
        Ok(())
    }

    // ts: the raceDrink op of Engine.applyApplicableOps, with boostCharacterAbilities
    pub(super) fn apply_race_drink(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = targets
            .first()
            .filter(|id| self.state.instances.get(id.as_str()).is_some())
            .ok_or_else(|| EngineError::Rejected("Choose a target.".to_owned()))?;
        let own = std::slice::from_ref(id);
        let text = |key: &str| op.get(key).and_then(Value::as_str);
        let flag = |key: &str| op.get(key).and_then(Value::as_bool) == Some(true);
        if self.loyal_to(self.instance(id)?, text("boostRace"))? {
            let mut abilities = vec![
                (AbilityName::Diplomacy, "diplomacy"),
                (AbilityName::Intrigue, "intrigue"),
            ];
            if flag("nonzeroOnly") {
                abilities.extend([
                    (AbilityName::Psi, "psi"),
                    (AbilityName::Military, "military"),
                    (AbilityName::Leadership, "leadership"),
                ]);
            } else {
                abilities.extend([
                    (AbilityName::Leadership, "leadership"),
                    (AbilityName::Psi, "psi"),
                ]);
                if self.def(self.instance(id)?)?.printed_abilities.military.is_some() {
                    abilities.push((AbilityName::Military, "military"));
                }
            }
            for (ability, name) in abilities {
                if flag("nonzeroOnly") {
                    let card = self.instance(id)?;
                    let value =
                        self.reader().pre_damage_ability(card, &*self.def(card)?, ability, &[])?;
                    if value <= 0.0 {
                        continue;
                    }
                }
                let boost: EffectOp = literal(json!({
                    "op": "continuousAbility", "ability": name, "amount": 1, "until": "endOfTurn",
                    "requiresExistingPsi": name == "psi",
                }))?;
                self.apply_ops(actor, source_id, &[boost], own)?;
            }
        }
        let damaged = self.loyal_to(self.instance(id)?, text("damageRace"))?
            || match text("additionalDamageRace") {
                Some(race) => self.loyal_to(self.instance(id)?, Some(race))?,
                None => false,
            };
        let mut effects = Vec::new();
        if damaged {
            effects.push(json!({"op": "dealDamage", "amount": 1, "attack": false}));
        }
        for effect in effects.drain(..) {
            self.apply_ops(actor, source_id, &[literal(effect)?], own)?;
        }
        if self.loyal_to(self.instance(id)?, Some("Human"))? {
            let effect = if flag("humanRotate") {
                json!({"op": "rotateTarget"})
            } else {
                json!({"op": "grantAttackDamageResist", "amount": 1, "until": "endOfTurn"})
            };
            self.apply_ops(actor, source_id, &[literal(effect)?], own)?;
        }
        if self.loyal_to(self.instance(id)?, Some("Minbari"))? {
            let effect = json!({"op": "temporaryMark", "mark": "strife", "amount": 1});
            self.apply_ops(actor, source_id, &[literal(effect)?], own)?;
        }
        if self.loyal_to(self.instance(id)?, Some("Non-Aligned"))?
            && !self.is_species_member(self.instance(id)?, "Pak'ma'ra")?
        {
            let effect = json!({"op": "forceApplyInfluence", "basis": "fixed", "amount": 1});
            self.apply_ops(actor, source_id, &[literal(effect)?], own)?;
        }
        Ok(())
    }

}

impl Engine {
    // ts: Engine.nonWarPairStates
    /// The first live non-war state of each kind between the pair.
    fn non_war_pair_states(&self, pair: [&str; 2]) -> EngineResult<Vec<crate::model::Relations>> {
        let reader = self.reader();
        let turn = self.state.turn as f64;
        let mut kinds: Vec<&str> = Vec::new();
        let mut states = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "war" || !reader.diplomatic_state_active(relation)
                || !self.relation_matches_pair(relation, pair)?
                || self.state.state_negations.iter().flatten()
                    .any(|negation| negation.relation_id == relation.id && negation.turn.0 == turn)
                || (relation.kind == "free-trade" && !reader.active_free_trade(relation)?)
                || kinds.contains(&relation.kind.as_str())
            {
                continue;
            }
            kinds.push(&relation.kind);
            states.push(relation.clone());
        }
        Ok(states)
    }

    // ts: the sever and surrender kinds of the warDiplomacy op of Engine.applyOps
    pub(super) fn apply_war_diplomacy(&mut self, actor: &str, source_id: &str, kind: &str) -> EngineResult<()> {
        let id = self.context.conflict_reward_context_id.as_deref()
            .or(self.state.resolving_conflict_id.as_deref())
            .ok_or_else(|| EngineError::Rejected("Diplomacy requires its resolved conflict.".to_owned()))?
            .to_owned();
        let conflict = self.conflict(&id)?;
        let no_pair = || EngineError::Rejected("That conflict has no faction pair.".to_owned());
        if kind == "sever" {
            let (first, second) = conflict.pair_targets.clone().ok_or_else(no_pair)?;
            let margin = ((conflict.support - conflict.opposition).max(0) as f64 / 5.0).floor();
            let maximum = super::helpers::safe_integer(margin, "sever maximum")?;
            let relations = self.non_war_pair_states([&first, &second])?;
            if maximum == 0 || relations.is_empty() {
                return Ok(());
            }
            let source = self.instance(source_id)?;
            let generation = source.entry_generation;
            let ids: Vec<&str> = relations.iter().map(|relation| relation.id.as_str()).collect();
            let options: Vec<Value> = relations.iter()
                .map(|relation| json!({"id": relation.id, "label": relation.kind})).collect();
            let partial = json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
                "visibility": "public", "prompt": "Choose states to end, or choose none.",
                "publicPrompt": format!("{} may end non-war states.", self.name(actor)),
                "options": options, "min": 0, "max": maximum.min(i64::try_from(relations.len()).unwrap_or(i64::MAX)),
            });
            let resume = serde_json::Map::from_iter([
                ("flow".to_owned(), json!("sever-states")), ("conflictId".to_owned(), json!(id)),
                ("sourceId".to_owned(), json!(source_id)), ("generation".to_owned(), json!(generation)),
                ("maximum".to_owned(), json!(maximum)), ("ids".to_owned(), json!(ids)),
            ]);
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(());
        }
        if kind != "surrender" {
            return Err(EngineError::Unsupported("applyOps: warDiplomacy"));
        }
        let [first, second] = self.surrender_pair(conflict).ok_or_else(no_pair)?;
        let won = conflict.won == Some(true);
        for (a, b) in [(&first, &second), (&second, &first)] {
            let key = super::sponsor_costs::tension_key(
                &self.political_race(faction(&self.state, a)?), &self.political_race(faction(&self.state, b)?));
            let before = self.tension_toward_seat(a, b)?;
            let start = self.state.change_log.len();
            let after = self.set_tension(&key, before.min(4.0), None)?;
            self.record_tension_change(&key, after as f64 - before)?;
            self.record_directed_changes(a, start)?;
        }
        self.end_diplomatic_war(actor, [&first, &second])?;
        let (winner, loser) = if won { (&first, &second) } else { (&second, &first) };
        let loss: EffectOp = literal(json!({"op": "loseInfluence", "amount": 2}))?;
        let gain: EffectOp = literal(json!({"op": "gainInfluence", "amount": 2}))?;
        self.apply_ops(loser, source_id, &[loss], &[])?;
        self.apply_ops(winner, source_id, &[gain], &[])
    }

    // ts: the sever-states answer of Engine.resolveOptionNative
    pub(crate) fn finish_sever_states(&mut self, option_ids: &[String], pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |name: &str| resume.get(name).and_then(Value::as_str).unwrap_or("").to_owned();
        let conflict_id = text("conflictId");
        let pair = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
            .and_then(|conflict| conflict.pair_targets.clone());
        let source_current = self.state.instances.get(&text("sourceId"))
            .is_some_and(|source| Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64));
        let maximum = resume.get("maximum").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let offered: Vec<&str> = resume.get("ids").and_then(Value::as_array).into_iter().flatten()
            .filter_map(Value::as_str).collect();
        let invalid = || EngineError::Rejected("Choose current states from this faction pair.".to_owned());
        let Some((first, second)) = pair.filter(|_| source_current && (option_ids.len() as f64) <= maximum) else {
            return Err(invalid());
        };
        let current = self.non_war_pair_states([&first, &second])?;
        if option_ids.iter().any(|id| !offered.contains(&id.as_str()) || !current.iter().any(|relation| relation.id == *id)) {
            return Err(invalid());
        }
        let turn = self.state.turn as f64;
        self.with_conflict_benefit(&conflict_id, |engine| {
            for id in option_ids {
                let kind = engine.state.relations.iter().find(|relation| relation.id == *id)
                    .map(|relation| relation.kind.clone())
                    .ok_or(EngineError::Invariant("sever-states: the chosen state is gone"))?;
                let reader = engine.reader();
                let mut ids = Vec::new();
                for relation in &engine.state.relations {
                    if relation.kind == kind && engine.relation_matches_pair(relation, [&first, &second])?
                        && reader.diplomatic_state_active(relation)
                        && !engine.state.state_negations.iter().flatten()
                            .any(|negation| negation.relation_id == relation.id && negation.turn.0 == turn)
                        && (relation.kind != "free-trade" || reader.active_free_trade(relation)?)
                    {
                        ids.push(relation.id.clone());
                    }
                }
                engine.remove_diplomatic_relations(&ids)?;
            }
            Ok(())
        })?;
        self.continue_resolved_conflict(&conflict_id)
    }
}

impl Engine {
    // ts: Engine.beginShadowAssaultWinChoice
    pub(super) fn begin_shadow_assault_win_choice(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let conflict = match self.current_resolving()? {
            Some(conflict) => Some(conflict),
            None => self.state.conflicts.iter()
                .find(|entry| entry.status == crate::model::ConflictStateStatus::Resolved),
        };
        let Some(conflict_id) = conflict.filter(|conflict| conflict.target_location_id.is_some())
            .map(|conflict| conflict.id.clone())
        else {
            return Err(EngineError::Rejected("Shadow Assault needs a location target.".to_owned()));
        };
        let mut options = vec![json!({"id": "discard-location", "label": "Discard the location"})];
        for fleet in controlled(&self.state.instances, actor) {
            if self.def(fleet)?.primary_type == CardType::Fleet && !fleet.rotated && !fleet.neutralized
                && matches!(fleet.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                options.push(json!({
                    "id": format!("war-capture:{}", fleet.id),
                    "label": format!("Rotate {}, start war, capture", self.def(fleet)?.name),
                }));
            }
        }
        options.push(json!({"id": "decline", "label": "Decline the reward"}));
        let partial = json!({
            "chooserSeat": actor, "kind": "shadow-assault-win", "optional": true, "visibility": "public",
            "prompt": "Choose the Shadow Assault reward.",
            "publicPrompt": format!("{} is choosing a Shadow Assault reward.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = serde_json::Map::from_iter([
            ("flow".to_owned(), json!("shadow-assault-win")), ("conflictId".to_owned(), json!(conflict_id)),
            ("sourceId".to_owned(), json!(source_id)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishShadowAssaultWin
    pub(crate) fn finish_shadow_assault_win(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let conflict_id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or("").to_owned();
        let location_id = self.state.conflicts.iter().find(|entry| entry.id == conflict_id)
            .and_then(|conflict| conflict.target_location_id.clone())
            .ok_or_else(|| EngineError::Rejected("Shadow Assault target missing.".to_owned()))?;
        let location = self.state.instances.get(&location_id)
            .ok_or_else(|| EngineError::Rejected("Location missing.".to_owned()))?;
        let name = self.def(location)?.name.clone();
        let prior = location.controller_seat.clone();
        if option == "decline" {
            self.log("public", &format!("{} declines the Shadow Assault reward.", self.name(actor)), None)?;
        } else if option == "discard-location" {
            self.remove_instance(&location_id, ZoneName::Discard)?;
            self.log("public", &format!("{name} is discarded."), None)?;
        } else if let Some(fleet_id) = option.strip_prefix("war-capture:") {
            if !self.state.instances.get(fleet_id).is_some_and(|fleet| fleet.controller_seat == actor) {
                return Err(EngineError::Rejected("Choose a ready fleet you control.".to_owned()));
            }
            self.rotate_for_cost(fleet_id, actor)?;
            let race = faction(&self.state, actor)?.race.clone();
            // ts: addRelation's civil war takes its source from the command context.
            if actor != prior && race == faction(&self.state, &prior)?.race && !self.state.civil_war_races.contains(&race) {
                return Err(EngineError::Unsupported("shadowAssaultWinChoice: a civil war"));
            }
            self.declare_forced_war(actor, &prior, actor, "")?;
            let transfer = super::control_transfer::ControlTransfer {
                until_end_of_turn: false,
                capture: Some(crate::model::WarOrEffect::War),
                conflict: Some(&conflict_id),
            };
            self.transfer_control(&location_id, actor, &transfer)?;
        } else {
            return Err(EngineError::Rejected("Illegal Shadow Assault choice.".to_owned()));
        }
        self.probe_open_aftermath()
    }
}
