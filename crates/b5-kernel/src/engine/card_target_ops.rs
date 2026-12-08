//! The effect ops an aftermath puts on its target card (gameplay spine, milestone 25): ability
//! changes, discarding, promotion, demotion, a skipped Ready and the elder influence losses.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    AbilityName, CardInstance, CardInstanceOngoingPromotion, CardType, ConflictStateStatus,
    TurnRuleKind, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn field<'a>(op: &'a Value, name: &'static str) -> EngineResult<&'a Value> {
    op.get(name)
        .ok_or(EngineError::Invariant("applyOps: an op without a field"))
}

fn whole(op: &Value, name: &'static str) -> EngineResult<i64> {
    field(op, name)?
        .as_i64()
        .ok_or_else(|| EngineError::Unrepresentable(format!("applyOps: {name} is not a whole number")))
}

fn ability(op: &Value) -> EngineResult<AbilityName> {
    literal(field(op, "ability")?.clone())
}

fn flag(op: &Value, name: &str) -> bool {
    op.get(name).and_then(Value::as_bool).unwrap_or(false)
}

impl Engine {
    // ts: Engine.applyApplicableOps, the enhancementUltimatum op
    pub(super) fn begin_enhancement_ultimatum(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(target) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return rejected("Choose an enhancement targeting another faction.");
        };
        if !self.foreign_enhancement_target(actor, target)? {
            return rejected("Choose an enhancement targeting another faction.");
        }
        let partial = serde_json::json!({
            "questionSourceId": source_id, "chooserSeat": target.owner_seat, "kind": "list",
            "optional": false, "visibility": "public",
            "prompt": "Blank this enhancement for this turn, or discard it at end of turn?",
            "publicPrompt": "The enhancement owner chooses blanking or delayed discard.",
            "options": [{"id": "blank", "label": "Blank for this turn"}, {"id": "discard", "label": "Discard at end of turn"}],
            "min": 1, "max": 1,
        });
        let resume = literal(serde_json::json!({
            "flow": "enhancement-ultimatum", "effectActor": actor, "sourceId": source_id,
            "targetId": target.id, "generation": target.entry_generation,
        }))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the enhancement-ultimatum flow
    pub(super) fn finish_enhancement_ultimatum(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let read = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default();
        let (source_id, target_id, effect_actor) = (read("sourceId"), read("targetId"), read("effectActor"));
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let legal = match self.state.instances.get(target_id) {
            Some(target) => {
                self.state.instances.contains_key(source_id)
                    && target.owner_seat == actor
                    && Some(target.entry_generation) == generation
                    && self.foreign_enhancement_target(effect_actor, target)?
            }
            None => false,
        };
        if !legal {
            return rejected("That enhancement target changed.");
        }
        let before = self.state.operations.len();
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let applied = self.apply_ultimatum(effect_actor, source_id, target_id, option);
        self.context.recording_event_effects = previous;
        applied?;
        let ids: Vec<String> = self.state.operations.iter().skip(before).map(|op| op.id.clone()).collect();
        if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| play.source_instance_id.as_deref() == Some(source_id)) {
            play.operation_ids.extend(ids);
        }
        Ok(())
    }

    fn apply_ultimatum(&mut self, actor: &str, source_id: &str, target_id: &str, option: &str) -> EngineResult<()> {
        match option {
            "blank" => {
                let op = literal(serde_json::json!({"op": "suppressTextUntilEot", "anyCard": true}))?;
                self.apply_ops(actor, source_id, &[op], &[target_id.to_owned()])
            }
            "discard" => {
                let id = format!("turn-rule-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let generation = self.instance(target_id)?.entry_generation;
                let rule = literal(serde_json::json!({
                    "id": id, "kind": "discard-enhancement-eot", "sourceId": source_id, "actorSeat": actor,
                    "targetId": target_id, "targetGeneration": generation, "startTurn": self.state.turn,
                    "endTurn": self.state.turn, "passedSeats": [],
                }))?;
                self.state.turn_rules.get_or_insert_default().push(rule);
                self.record_benefit(serde_json::json!({
                    "kind": "turnRule", "ruleEffectId": id, "seatId": actor, "amount": 1,
                    "sourceInstanceId": source_id,
                }))
            }
            _ => rejected("Choose blank or discard."),
        }
    }

    fn effect_target(&self, targets: &[String]) -> Option<&CardInstance> {
        targets
            .first()
            .and_then(|id| self.state.instances.get(id))
    }

    /// A positive ability change on a host that cannot increase abilities does nothing.
    fn blocked_ability_increase(&mut self, target_id: &str, amount: i64) -> EngineResult<bool> {
        let target = self.instance(target_id)?;
        if amount <= 0 || !self.host_blocks_ability_increases(target)? {
            return Ok(false);
        }
        let name = self.def(target)?.name.clone();
        self.log(
            "public",
            &format!("{name}'s abilities cannot be increased (Nowhere But Down)."),
            None,
        )?;
        Ok(true)
    }

    // ts: Engine.applyApplicableOps, snapshotAbilityPenalty
    pub(super) fn snapshot_ability_penalty(
        &mut self, actor: &str, source_id: &str, op: &Value, targets: &[String],
    ) -> EngineResult<()> {
        let family = op.get("family").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("snapshotAbilityPenalty without a family"))?;
        let abilities: Vec<AbilityName> = literal(field(op, "abilities")?.clone())?;
        let source = self.instance(source_id)?;
        let target = self.effect_target(targets)
            .ok_or(EngineError::Invariant("snapshotAbilityPenalty without a target"))?;
        // R2 22/23 Dec 1999: fixed at activation, noncumulative on one recipient.
        if target.continuous.iter().any(|modifier| {
            modifier.family.as_deref() == Some(family)
                && modifier.until == crate::model::ContinuousModUntil::EndOfTurn
                && super::helpers::action_active(&self.state, modifier.card_action_id.as_deref())
        }) {
            return Ok(());
        }
        let target_id = target.id.clone();
        let definition = self.def(source)?;
        let reader = self.reader();
        let penalties = abilities.into_iter()
            .map(|ability| {
                let amount = super::helpers::safe_integer(
                    -reader.current_ability(source, &definition, ability)?, "snapshotAbilityPenalty",
                )?;
                literal(json!({
                    "op":"continuousAbility", "ability":ability, "amount":amount,
                    "until":"endOfTurn", "afterModifiers":true, "family":family,
                }))
            })
            .collect::<EngineResult<Vec<_>>>()?;
        for penalty in penalties {
            self.apply_ops(actor, source_id, std::slice::from_ref(&penalty), std::slice::from_ref(&target_id))?;
        }
        self.check_neutralization(&target_id)
    }

    // ts: Engine.applyApplicableOps, continuousAbility
    pub(crate) fn add_continuous_ability(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let target_id = self
            .effect_target(targets)
            .map_or_else(|| source_id.to_owned(), |card| card.id.clone());
        let ability = ability(op)?;
        let amount = whole(op, "amount")?;
        let creates_psi = flag(op, "createsPsi");
        let target = self.instance(&target_id)?;
        let definition = self.def(target)?;
        if ability == AbilityName::Psi
            && definition
                .printed_abilities
                .get(AbilityName::Psi)
                .unwrap_or(0)
                <= 0
            && !creates_psi
            && !(flag(op, "requiresExistingPsi")
                && self
                    .reader()
                    .pre_damage_ability(target, &definition, AbilityName::Psi, &[])?
                    > 0.0)
        {
            return self.log("public", "A generic bonus does not create Psi.", None);
        }
        if self.blocked_ability_increase(&target_id, amount)? {
            return Ok(());
        }
        let until = field(op, "until")?.clone();
        let mut modifier = Map::new();
        if let Some(action) = self.ongoing_action_id(source_id)? {
            modifier.insert("cardActionId".to_owned(), json!(action));
        }
        modifier.insert("ability".to_owned(), json!(ability));
        modifier.insert("amount".to_owned(), json!(amount));
        for name in ["afterModifiers", "family"] {
            if let Some(value) = op.get(name) {
                modifier.insert(name.to_owned(), value.clone());
            }
        }
        modifier.insert("until".to_owned(), until.clone());
        modifier.insert("sourceId".to_owned(), json!(source_id));
        modifier.insert("createsPsi".to_owned(), json!(creates_psi));
        for name in ["requiresExistingPsi", "perMark", "perMarkAmount"] {
            if let Some(value) = op.get(name) {
                modifier.insert(name.to_owned(), value.clone());
            }
        }
        let modifier = literal(Value::Object(modifier))?;
        self.instance_mut(&target_id)?.continuous.push(modifier);
        if ability == AbilityName::Diplomacy
            && matches!(until.as_str(), Some("permanent" | "whileSourceInPlay"))
        {
            self.aftermath_diplomacy_gain(source_id, Some(&target_id), amount as f64)?;
        }
        let target = self.instance(&target_id)?;
        let mut record = Map::new();
        record.insert("kind".to_owned(), json!("continuousAbility"));
        if let Some(value) = op.get("afterModifiers") {
            record.insert("afterModifiers".to_owned(), value.clone());
        }
        record.insert("effectTurn".to_owned(), json!(self.state.turn));
        record.insert(
            "targetEntryGeneration".to_owned(),
            json!(target.entry_generation),
        );
        record.insert("seatId".to_owned(), json!(target.controller_seat));
        record.insert("amount".to_owned(), json!(amount));
        record.insert("ability".to_owned(), json!(ability));
        record.insert("targetInstanceId".to_owned(), json!(target_id));
        record.insert("sourceInstanceId".to_owned(), json!(source_id));
        record.insert("until".to_owned(), until);
        record.insert("createsPsi".to_owned(), json!(creates_psi));
        self.record_benefit(Value::Object(record))
    }

    // ts: Engine.applyApplicableOps, printedAbility
    pub(crate) fn change_printed_ability(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(target_id) = self.effect_target(targets).map(|card| card.id.clone()) else {
            return rejected("Choose a target card.");
        };
        let ability = ability(op)?;
        let amount = whole(op, "amount")?;
        if self.blocked_ability_increase(&target_id, amount)? {
            return Ok(());
        }
        let target = self.instance(&target_id)?;
        let before = self.def(target)?.printed_abilities.get(ability).unwrap_or(0)
            + target.printed_delta.get(ability).unwrap_or(0);
        let intended = before + amount;
        let after = match op.get("floor") {
            Some(_) => whole(op, "floor")?.max(intended),
            None => intended,
        };
        let actual = after - before;
        if actual == 0 {
            return Ok(());
        }
        let delta = &mut self.instance_mut(&target_id)?.printed_delta;
        let slot = match ability {
            AbilityName::Diplomacy => &mut delta.diplomacy,
            AbilityName::Intrigue => &mut delta.intrigue,
            AbilityName::Military => &mut delta.military,
            AbilityName::Psi => &mut delta.psi,
            AbilityName::Leadership => &mut delta.leadership,
        };
        *slot = Some(slot.unwrap_or(0) + actual);
        let end_of_turn = op.get("until").and_then(Value::as_str) == Some("endOfTurn");
        if ability == AbilityName::Diplomacy && !end_of_turn {
            self.aftermath_diplomacy_gain(source_id, Some(&target_id), actual as f64)?;
        }
        let target = self.instance(&target_id)?;
        let mut record = Map::new();
        record.insert("kind".to_owned(), json!("printedAbility"));
        record.insert(
            "targetEntryGeneration".to_owned(),
            json!(target.entry_generation),
        );
        if end_of_turn {
            record.insert("effectTurn".to_owned(), json!(self.state.turn));
        }
        record.insert("seatId".to_owned(), json!(target.controller_seat));
        record.insert("amount".to_owned(), json!(actual));
        record.insert("ability".to_owned(), json!(ability));
        record.insert("targetInstanceId".to_owned(), json!(target_id));
        record.insert("sourceInstanceId".to_owned(), json!(source_id));
        self.record_benefit_with(Value::Object(record), true)
    }

    // ts: Engine.applyApplicableOps, discardTarget
    pub(crate) fn discard_effect_target(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(id) = self
            .effect_target(targets)
            .filter(|card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
            .map(|card| card.id.clone())
        else {
            return rejected("Choose a card in play to discard.");
        };
        self.remove_instance(&id, ZoneName::Discard)?;
        self.instance_mut(&id)?.face_down = false;
        Ok(())
    }

    // ts: Engine.applyApplicableOps, skipNextReady
    pub(crate) fn skip_next_ready(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(target) = self
            .effect_target(targets)
            .filter(|card| self.in_play(card))
        else {
            return rejected("Choose a live ready-skip recipient.");
        };
        let (target_id, generation, seat) = (
            target.id.clone(),
            target.entry_generation,
            target.controller_seat.clone(),
        );
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("ready-skip-{serial}");
        let turn = self.state.turn + 1;
        let skip = literal(json!({ "id": id, "turn": turn, "generation": generation }))?;
        self.instance_mut(&target_id)?
            .ready_skips
            .get_or_insert_default()
            .push(skip);
        self.record_benefit(json!({
            "kind": "readySkip",
            "seatId": seat,
            "amount": 1,
            "targetInstanceId": target_id,
            "targetEntryGeneration": generation,
            "combatRestrictionId": id,
            "effectTurn": turn,
        }))
    }

    // ts: Engine.applyApplicableOps, promoteTargetToInnerCircle and demoteTargetToSupport
    pub(crate) fn move_effect_character(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        promote: bool,
    ) -> EngineResult<()> {
        if promote {
            let fee = self.agenda_round_fee(actor)?;
            if let Some(error) = self.pay_influence(actor, fee)? {
                return Err(EngineError::Rejected(error));
            }
        }
        let missing = if promote {
            "Choose a character to promote."
        } else {
            "Choose a character to demote."
        };
        let Some(target) = self.effect_target(targets) else {
            return rejected(missing);
        };
        let definition = self.def(target)?;
        if definition.primary_type != CardType::Character {
            return rejected(missing);
        }
        let name = definition.name.clone();
        let id = target.id.clone();
        if promote {
            if target.zone != ZoneName::Support {
                return rejected("That character is not in the supporting row.");
            }
        } else {
            if target.zone != ZoneName::InnerCircle {
                return rejected("That character is not in the Inner Circle.");
            }
            let seat = faction(&self.state, &target.controller_seat)?;
            if seat.ambassador_instance_id.as_deref() == Some(id.as_str()) {
                return rejected("The ambassador cannot be demoted.");
            }
        }
        let zone = if promote {
            ZoneName::InnerCircle
        } else {
            ZoneName::Support
        };
        self.move_zone(&id, zone)?;
        self.instance_mut(&id)?.face_down = false;
        let message = if promote {
            let source = self.instance(source_id)?;
            if self.behavior(source)?.is_some_and(|behavior| {
                behavior.aftermath.as_ref().is_some_and(|a| a.ongoing_promotion == Some(true))
            }) {
                let target = self.instance(&id)?;
                let grant = CardInstanceOngoingPromotion {
                    source_generation: source.entry_generation,
                    host_id: id.clone(),
                    host_generation: target.entry_generation,
                    controller_seat: target.controller_seat.clone(),
                    active: true,
                };
                self.instance_mut(source_id)?.ongoing_promotion = Some(Box::new(grant));
            }
            format!("{name} is promoted to the Inner Circle.")
        } else {
            format!("{name} is demoted to a supporting character.")
        };
        self.log("public", &message, None)
    }

    // ts: Engine.reconcileOngoingPromotions
    pub(crate) fn reconcile_ongoing_promotions(&mut self) -> EngineResult<()> {
        let sources: Vec<_> = self.state.instances.values()
            .filter(|card| card.ongoing_promotion.is_some())
            .map(|card| card.id.clone())
            .collect();
        let mut claimed_hosts = std::collections::HashSet::new();
        for id in &sources {
            let source = self.instance(id)?;
            let Some(grant) = &source.ongoing_promotion else {
                continue;
            };
            // The TypeScript source set and instance table can order overlapping grants differently.
            if self.state.instances.get(&grant.host_id).is_some_and(|host| {
                self.in_play(host) && host.entry_generation == grant.host_generation
            }) && !claimed_hosts.insert((&grant.host_id, grant.host_generation)) {
                return Err(EngineError::Unsupported("reconcileOngoingPromotions: overlapping grants"));
            }
        }

        for id in sources {
            let source = self.instance(&id)?;
            let Some(grant) = source.ongoing_promotion.clone() else {
                continue;
            };
            let host = self.state.instances.get(&grant.host_id).filter(|host| {
                self.in_play(host) && host.entry_generation == grant.host_generation
            });
            let active = match host {
                Some(host) => source.entry_generation == grant.source_generation
                    && self.in_play(source)
                    && source.attached_to.as_deref() == Some(host.id.as_str())
                    && host.controller_seat == grant.controller_seat
                    && !self.host_text_blanked(source)?,
                None => false,
            };
            if active == grant.active {
                continue;
            }
            let zone = match host.map(|host| host.zone) {
                Some(ZoneName::InnerCircle) if !active && !self.state.factions.iter().any(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(grant.host_id.as_str())
                }) => Some(ZoneName::Support),
                Some(ZoneName::Support) if active => Some(ZoneName::InnerCircle),
                _ => None,
            };
            if let Some(record) = self.instance_mut(&id)?.ongoing_promotion.as_mut() {
                record.active = active;
            }
            if let Some(zone) = zone {
                self.move_zone(&grant.host_id, zone)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps, gainShadowInfluence and gainVorlonInfluence, with elderGain
    pub(crate) fn gain_elder_influence(
        &mut self,
        actor: &str,
        requested: i64,
        shadow: bool,
    ) -> EngineResult<()> {
        let (name, kind) = if shadow {
            ("Shadow", "shadowInfluence")
        } else {
            ("Vorlon", "vorlonInfluence")
        };
        if self.state.shadow_vorlon_influence_locked {
            return self.log("public", &format!("{name} influence cannot increase."), None);
        }
        let limited = !self
            .active_turn_rules(TurnRuleKind::ElderGainLimit)
            .is_empty();
        let mut used = 0;
        for operation in &self.state.operations {
            if serde_json::to_value(operation.kind).is_ok_and(|value| value == kind)
                && operation.effect_turn == Some(self.state.turn)
                && !operation.reversed
                && operation.amount > 0
            {
                used += operation.amount;
            }
        }
        let amount = if self.additional_conflict_income_forbidden()? {
            0
        } else if limited {
            requested.min((1 - used).max(0))
        } else {
            requested
        };
        if shadow {
            self.state.shadow_influence += amount;
        } else {
            self.state.vorlon_influence += amount;
        }
        self.record_benefit_with(
            json!({
                "kind": kind,
                "seatId": actor,
                "amount": amount,
                "effectTurn": self.state.turn,
            }),
            limited,
        )
    }

    // ts: Engine.applyApplicableOps, initiatorLoseInfluence and initiatorLoseInfluenceIfSupportZero
    pub(crate) fn initiator_loses_influence(
        &mut self,
        amount: f64,
        only_without_support: bool,
    ) -> EngineResult<()> {
        let conflict = match self.current_resolving()? {
            Some(conflict) => Some(conflict),
            None => self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.status == ConflictStateStatus::Resolved),
        };
        let Some(conflict) = conflict else {
            return rejected("There is no resolving conflict.");
        };
        let (seat, support) = (conflict.initiator_seat.clone(), conflict.support);
        if only_without_support && support != 0 {
            return self.log("public", "Support was not 0; Loss of Face has no effect.", None);
        }
        self.lose_rating(&seat, amount, 3.0)?;
        let name = self.name(&seat);
        let reason = if only_without_support {
            " (support was 0)"
        } else {
            ""
        };
        self.log(
            "public",
            &format!("{name} loses {} influence{reason}.", js::number_to_string(amount)),
            None,
        )
    }

    // ts: Engine.applyApplicableOps, loseShadowInfluence and loseVorlonInfluence
    pub(crate) fn lose_elder_influence(
        &mut self,
        actor: &str,
        amount: i64,
        shadow: bool,
    ) -> EngineResult<()> {
        let before = if shadow {
            self.state.shadow_influence
        } else {
            self.state.vorlon_influence
        };
        let after = (before - amount).max(0);
        if shadow {
            self.state.shadow_influence = after;
            self.log("public", &format!("Shadow influence falls by {amount}."), None)?;
        } else {
            self.state.vorlon_influence = after;
        }
        self.record_benefit(json!({
            "kind": if shadow { "shadowInfluence" } else { "vorlonInfluence" },
            "seatId": actor,
            "amount": after - before,
        }))?;
        if !shadow {
            self.log("public", &format!("Vorlon influence falls by {amount}."), None)?;
        }
        Ok(())
    }
}
