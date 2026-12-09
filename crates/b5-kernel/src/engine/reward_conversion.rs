//! Conflict rewards that keep the conflict card in play (gameplay spine, milestone 6): the
//! `convertConflict` op, `timeJumpWin` and `becomeIsaGlobalAftermath`. A duplicate that must be
//! discarded and a conflict's special conversion text stop by name.

use super::{
    sponsor_sources::AftermathFlag,
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
};
use crate::model::{
    AbilityName, ActionGrantKind, CardInstanceHostAbilitySnapshot, ConflictBehaviorTargetConversion,EnhancementOrContingencyOrAftermath, OngoingCardPolicy, ZoneName, js};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.applyOps, the becomeIsaGlobalAftermath op
    /// Keep the source in play as an uncontrolled global aftermath. A second copy of an active
    /// ISA aftermath is discarded instead.
    pub(crate) fn become_isa_global_aftermath(&mut self, source_id: &str) -> EngineResult<()> {
        let source = self.reward_source(source_id)?;
        if !self
            .behavior(source)?
            .is_some_and(|behavior| behavior.isa_aftermath_policy.is_some())
        {
            return Err(EngineError::Rejected(
                "Missing trusted ISA aftermath policy.".to_owned(),
            ));
        }
        let identity = self.def(source)?.identity_key.clone();
        let mut duplicate = false;
        for other in self.state.instances.values() {
            if other.id != source_id
                && self.in_play(other)
                && other.active_isa_aftermath_policy == Some(true)
                && self.def(other)?.identity_key == identity
            {
                duplicate = true;
                break;
            }
        }
        if duplicate {
            return self.remove_instance(source_id, ZoneName::Discard);
        }
        self.move_zone(source_id, ZoneName::Support)?;
        let source = self.reward_source_mut(source_id)?;
        source.face_down = false;
        source.uncontrolled_global = Some(true);
        source.converted_card_type = Some(EnhancementOrContingencyOrAftermath::Aftermath);
        source.active_isa_aftermath_policy = Some(true);
        Ok(())
    }

    /// ts: convertConflict's Hole snapshot, `min(0, currentAbilityDelta(host, ability, 1))`.
    fn snapshot_host_ability(&mut self, source_id: &str, host_id: &str) -> EngineResult<()> {
        let host = self.instance(host_id)?;
        let generation = host.entry_generation;
        let Some(ability) = self
            .reward_source(source_id)?
            .host_ability_selection
            .as_ref()
            .filter(|selection| selection.host_generation == generation)
            .map(|selection| selection.ability)
        else {
            return Ok(());
        };
        let reader = self.reader();
        let definition = self.def(host)?;
        let ignores_damage = host.ignore_normal_damage_until_eot == Some(true)
            || reader.action_grant_amount(host, ActionGrantKind::IgnoreDamage, None)? > 0
            || (!self.host_text_blanked(host)?
                && self.behavior(host)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|character| {
                        character.ignores_damage_ability_reduction == Some(true)
                    })
                }));
        let damage = if ignores_damage { 0.0 } else { host.normal_damage as f64 };
        let delta = 1.0 + damage - reader.pre_damage_ability(host, &definition, ability, &[])?;
        let amount = safe_integer(delta.min(0.0), "host ability snapshot")?;
        self.reward_source_mut(source_id)?.host_ability_snapshot =
            Some(Box::new(CardInstanceHostAbilitySnapshot {
                host_generation: generation,
                amount,
            }));
        Ok(())
    }

    // ts: Engine.applyOps, the convertConflict op
    pub(crate) fn convert_conflict(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let context = self.context.conflict_reward_context_id.as_deref();
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == context)
            .filter(|conflict| {
                conflict.card_instance_id.as_deref() == Some(source_id)
                    && conflict.won == Some(true)
            })
            .ok_or_else(|| {
                EngineError::Rejected("Only the successful conflict card can convert.".to_owned())
            })?;
        let conflict_id = conflict.id.clone();
        let flag = |name: &str| op.get(name).and_then(Value::as_bool).unwrap_or(false);
        let text = |name: &str| {
            op.get(name)
                .and_then(Value::as_str)
                // ts: EffectOp's convertConflict always carries cardType and target.
                .ok_or(EngineError::Invariant("convertConflict: an op without cardType or target"))
        };
        let number = |name: &str| op.get(name).and_then(Value::as_f64);
        let support = conflict.support as f64;
        let margin = js::max(0.0, support - conflict.opposition as f64);
        let unrest = faction(&self.state, actor)?.unrest as f64;
        if flag("uncontested") && conflict.contested == Some(true)
            || number("supportPerUnrest")
                .is_some_and(|per| js::truthy_number(per) && support < unrest * per)
            || margin < number("minimumMargin").unwrap_or(0.0)
        {
            return Ok(());
        }
        let card_type: EnhancementOrContingencyOrAftermath =
            literal(Value::from(text("cardType")?))?;
        let target = text("target")?;
        let target_faction = conflict.target_faction_seat.clone();
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let rule = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let source = self.reward_source(source_id)?;
        let host = match target {
            "conflict-target" => {
                let live = conflict
                    .target_card_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    .filter(|card| {
                        self.in_play(card)
                            && conflict
                                .target_card_generation
                                .is_none_or(|generation| generation == card.entry_generation)
                    });
                match live {
                    Some(live) => Some(live),
                    None if self.ongoing_kind(source)? == Some(OngoingCardPolicy::JumpGate)
                        || self.response_kind(Some(source))?
                            == Some(crate::model::ResponseCardPolicy::Prohibited) =>
                    {
                        conflict
                            .target_location_id
                            .as_deref()
                            .filter(|id| !id.is_empty())
                            .and_then(|id| self.state.instances.get(id))
                            .filter(|card| Some(card.entry_generation) == conflict.target_location_generation)
                    }
                    None => None,
                }
            }
            "ambassador" => self.ambassador_card(faction(&self.state, actor)?),
            "agenda" => controlled(&self.state.instances, actor)
                .find(|card| card.zone == ZoneName::Agenda && !card.face_down),
            _ => None,
        };
        let needs_host = matches!(target, "conflict-target" | "ambassador" | "agenda");
        if needs_host && !host.is_some_and(|host| self.in_play(host)) {
            return Ok(());
        }
        if card_type == EnhancementOrContingencyOrAftermath::Enhancement
            && let Some(host) = host
            && !self.host_text_blanked(host)?
            && self.behavior(host)?.is_some_and(|behavior| {
                behavior
                    .fleet
                    .as_ref()
                    .is_some_and(|f| f.cannot_be_enhanced == Some(true))
                    || behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.cannot_be_enhanced == Some(true))
            })
        {
            return Ok(());
        }
        let conversion = rule.and_then(|r| r.target_conversion);
        if conversion == Some(ConflictBehaviorTargetConversion::Suppressors) {
            let beaten = match host {
                Some(host) => {
                    margin > self.reader().effective_printed_ability(
                        host,
                        self.def(host)?.as_ref(),
                        AbilityName::Psi,
                    )?
                }
                None => false,
            };
            if !beaten {
                return Ok(());
            }
        }
        if conversion.is_some()
            && card_type == EnhancementOrContingencyOrAftermath::Aftermath
            && let Some(host) = host
            && host.controller_seat != actor
            && self.host_has_aftermath_flag(host, AftermathFlag::BlocksOtherPlayersAftermaths)?
        {
            return Ok(());
        }
        let host_id = host.map(|host| host.id.clone());
        let identity = self.def(source)?.identity_key.clone();
        let per_race = rule.is_some_and(|r| r.one_per_designated_race == Some(true));
        let designated = source.designated_race.clone();
        let wanted_seat = if target == "target-faction" {
            target_faction.as_deref()
        } else {
            Some(actor)
        };
        let mut duplicate = false;
        for other in self.state.instances.values() {
            if other.id == source_id
                || !self.in_play(other)
                || other.converted_card_type != Some(card_type)
                || self.def(other)?.identity_key != identity
            {
                continue;
            }
            duplicate = match target {
                _ if per_race => {
                    other.enhanced_faction_seat.as_deref() == Some(actor)
                        && other.designated_race == designated
                }
                "global" => true,
                "faction" | "target-faction" => {
                    other.enhanced_faction_seat.as_deref() == wanted_seat
                }
                _ => other.attached_to == host_id,
            };
            if duplicate {
                break;
            }
        }
        if duplicate {
            let name = self.def(self.reward_source(source_id)?)?.name.clone();
            return self.log(
                "public",
                &format!("{name} cannot create a second copy on the same target."),
                None,
            );
        }
        let empathy = rule.is_some_and(|r| r.empathy_counters == Some(true));
        let immunity = behavior.as_ref().is_some_and(|b| {
            b.aftermath
                .as_ref()
                .is_some_and(|a| a.expulsion_immunity == Some(true))
        });
        let subtypes: Vec<String> = literal(op.get("subtypes").cloned().unwrap_or(json!([])))?;
        let whole_margin = safe_integer(margin, "conversionMargin")?;
        self.move_zone(source_id, ZoneName::Support)?;
        let origin = if card_type == EnhancementOrContingencyOrAftermath::Aftermath {
            let record = json!({
                "actor": actor,
                "generation": self.reward_source(source_id)?.entry_generation,
                "conflict": self.conflict(&conflict_id)?,
            });
            Some(literal(record)?)
        } else {
            None
        };
        let monopoly = {
            let source = self.reward_source_mut(source_id)?;
            source.face_down = false;
            source.controller_seat = actor.to_owned();
            if let Some(origin) = origin {
                source.aftermath_origin = Some(origin);
            }
            source.converted_card_type = Some(card_type);
            source.converted_subtypes = Some(subtypes);
            source.conversion_margin = Some(whole_margin);
            source.attached_to = host_id.clone();
            self.ongoing_kind(self.reward_source(source_id)?)? == Some(OngoingCardPolicy::Monopoly)
        };
        if monopoly {
            let sequence = self.state.sequence;
            self.reward_source_mut(source_id)?
                .effect_counters
                .get_or_insert_with(Default::default)
                .insert("monopolySequence".to_owned(), sequence)?;
        }
        let enhanced = match target {
            "faction" => Some(actor.to_owned()),
            "target-faction" => target_faction,
            _ => None,
        };
        let source = self.reward_source_mut(source_id)?;
        if target == "global" {
            source.uncontrolled_global = Some(true);
        }
        source.enhanced_faction_seat = enhanced;
        if let Some(tokens) = op
            .get("marginTokens")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
        {
            source
                .effect_counters
                .get_or_insert_with(Default::default)
                .insert(tokens.to_owned(), whole_margin)?;
        }
        if empathy {
            let count = whole_margin.div_euclid(10);
            let source = self.reward_source_mut(source_id)?;
            source.effect_counters.get_or_insert_with(Default::default).insert("empathy".to_owned(), count)?;
            let (id, generation) = (source.id.clone(), source.entry_generation);
            if count == 0 {
                self.remove_instance(&id, ZoneName::Discard)?;
            } else {
                self.record_benefit(json!({
                    "kind":"conflictConversion","seatId":actor,"amount":1,
                    "targetInstanceId":id,"targetEntryGeneration":generation,
                }))?;
            }
        }
        if immunity {
            let ids: Vec<String> = self.state.instances.keys().cloned().collect();
            for id in ids {
                let Some(other) = self.state.instances.get(&id) else { continue };
                if other.id != source_id
                    && self.in_play(other)
                    && self.def(other)?.name == "Expelled"
                    && (other.enhanced_faction_seat.as_deref() == Some(actor)
                        || other.attached_to.as_deref().filter(|host| !host.is_empty())
                            .and_then(|host| self.state.instances.get(host))
                            .is_some_and(|host| host.controller_seat == actor))
                {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
        }
        if let Some(host) = host_id {
            if conversion == Some(ConflictBehaviorTargetConversion::Hole) {
                self.snapshot_host_ability(source_id, &host)?;
            }
            self.check_neutralization(&host)?;
        }
        Ok(())
    }

    // ts: Engine.timeJumpWin
    /// Grant next turn's initiation of the targeted discarded conflict.
    pub(crate) fn time_jump_win(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving_conflict()? else {
            return Ok(());
        };
        if conflict.won != Some(true) {
            return Ok(());
        }
        let Some(target) = conflict
            .target_card_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(());
        };
        if target.zone != ZoneName::Discard
            || Some(target.entry_generation) != conflict.target_card_generation
        {
            return Ok(());
        }
        let conflict_id = conflict.id.clone();
        let source = self.reward_source(source_id)?;
        let grant_id = format!("time-jump-{}", self.state.next_serial);
        let record = json!({
            "id": grant_id,
            "actor": actor,
            "sourceId": source.id,
            "sourceGeneration": source.entry_generation,
            "targetId": target.id,
            "targetGeneration": target.entry_generation,
            "startTurn": self.state.turn + 1,
            "endTurn": self.state.turn + 2,
        });
        let definition = source.definition_id.clone();
        let record = literal(record)?;
        self.state.next_serial += 1;
        self.state
            .time_jump_grants
            .get_or_insert_with(Vec::new)
            .push(record);
        self.record_benefit(json!({
            "kind": "timeJumpPermission",
            "seatId": actor,
            "amount": 1,
            "ruleEffectId": grant_id,
            "conflictId": conflict_id,
        }))?;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && card.id != source_id
                && self.def(card)?.id == definition
                && card.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
            {
                return Ok(());
            }
        }
        let convert = literal(json!({
            "op": "convertConflict",
            "cardType": "aftermath",
            "target": "faction",
            "subtypes": ["Won"],
        }))?;
        self.apply_ops(actor, source_id, &[convert], &[])
    }

    // ts: Engine.currentResolving, outside an aftermath play
    fn current_resolving_conflict(&self) -> EngineResult<Option<&crate::model::ConflictState>> {
        let id = match self.state.resolving_conflict_id.as_deref() {
            Some(id) => Some(id),
            None => {
                let cursor = usize::try_from(self.state.cursor)
                    .map_err(|_| EngineError::Invariant("cursor is negative"))?;
                let last = self.state.resolution_queue.len().saturating_sub(1);
                self.state
                    .resolution_queue
                    .get(cursor.min(last))
                    .map(String::as_str)
            }
        };
        Ok(self
            .state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == id))
    }

    fn reward_source(&self, id: &str) -> EngineResult<&crate::model::CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("an effect source is missing"))
    }

    fn reward_source_mut(&mut self, id: &str) -> EngineResult<&mut crate::model::CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("an effect source is missing"))
    }
}
