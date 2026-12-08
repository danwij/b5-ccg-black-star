//! The end-of-turn sequence (gameplay spine, milestone 9): `expireEndOfTurn`, which settles and
//! removes everything that lasted this turn. Card duties that act at the end of a turn are guarded:
//! each is refused whenever a record or card that could make TypeScript act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal, safe_integer},
};
use crate::model::{
    ActionGrantKind, CardType, ConflictModifierKind, ContinuousModUntil, OngoingCardPolicy,
    OperationKind, ZoneName,
};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn in_play_zone(zone: ZoneName) -> bool {
    matches!(zone, ZoneName::Support | ZoneName::InnerCircle)
}

impl Engine {
    fn card_ids(&self) -> Vec<String> {
        self.state.instances.keys().cloned().collect()
    }

    fn card_of(&mut self, id: &str) -> EngineResult<&mut crate::model::CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.settleWorldGoneMad
    /// Each World Gone Mad target whose controller did not win against its race this turn is
    /// discarded or demoted, as its controller chooses.
    fn settle_world_gone_mad(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut index = 0;
        while let Some(duty) = self.state.world_gone_mad.as_ref().and_then(|duties| duties.get(index)).cloned() {
            index += 1;
            if duty.settled == Some(true) || duty.due != turn {
                continue;
            }
            let target = self.state.instances.get(&duty.target_id);
            let live = self.state.instances.contains_key(&duty.source_id)
                && target.is_some_and(|target| self.in_play(target) && target.entry_generation == duty.generation);
            let settle = |engine: &mut Self| -> EngineResult<()> {
                if let Some(entry) = engine.state.world_gone_mad.as_mut().and_then(|duties| duties.get_mut(index - 1)) {
                    entry.settled = Some(true);
                }
                Ok(())
            };
            let Some(target) = target.filter(|_| live) else {
                settle(self)?;
                continue;
            };
            let won = self.state.conflicts.iter().any(|conflict| {
                conflict.initiator_seat == duty.controller
                    && conflict.won == Some(true)
                    && conflict.status == crate::model::ConflictStateStatus::Resolved
                    && conflict.initiated_turn.or(conflict.declared_turn) == Some(turn)
                    && conflict.world_target_races.as_ref().is_some_and(|races| races.contains(&duty.race))
            });
            if won || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str()) {
                settle(self)?;
                continue;
            }
            let name = self.def(target)?.name.clone();
            let mut options = vec![serde_json::json!({"id": "discard", "label": format!("Discard {name}")})];
            if target.zone == ZoneName::InnerCircle {
                options.push(serde_json::json!({"id": "demote", "label": format!("Demote {name}")}));
            }
            let controller = target.controller_seat.clone();
            let parts = vec![
                serde_json::json!(duty.id), serde_json::json!(target.entry_generation), serde_json::to_value(target.zone)
                    .map_err(|error| EngineError::Unrepresentable(format!("a zone: {error}")))?,
            ];
            let answer = self.continuity_rule_decision(&controller, &duty.source_id, "world-penalty", parts, options.clone(), false)?;
            let Some(answer) = answer.filter(|answer| {
                options.iter().any(|option| option.get("id").and_then(serde_json::Value::as_str) == Some(answer.as_str()))
            }) else {
                return Err(EngineError::Rejected("Choose a legal penalty.".to_owned()));
            };
            let op = literal(if answer == "demote" {
                serde_json::json!({"op": "demoteReversibly"})
            } else {
                serde_json::json!({"op": "discardTarget"})
            })?;
            let target_id = duty.target_id.clone();
            self.assembly_receipt(duty.play_id.as_deref(), |engine| {
                engine.apply_ops(&duty.actor, &duty.source_id, &[op], std::slice::from_ref(&target_id))
            })?;
            settle(self)?;
        }
        Ok(())
    }

    // ts: Engine.expireEndOfTurn
    pub(crate) fn expire_end_of_turn(&mut self) -> EngineResult<()> {
        self.settle_world_gone_mad()?;
        self.settle_doomed_returns()?;
        self.continuity_end_turn()?;
        self.expire_ongoing_cards()?;
        self.expire_promotions()?;
        self.expire_conflict_cost_modifiers()?;
        self.expire_temporary_babylon();
        self.peace_income()?;
        self.discard_enhancement_rules()?;
        self.expire_turn_ledgers()?;
        self.expire_cards()?;
        self.expire_turn_records()
    }

    // ts: Engine.continuityEndTurn
    fn continuity_end_turn(&mut self) -> EngineResult<()> {
        let turn = self.state.turn as f64;
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance_mut(&id)?;
            let Some(lease) = card.continuity_return.take_if(|lease| lease.turn.0 == turn) else {
                continue;
            };
            if card.entry_generation as f64 != lease.generation.0 || !self.in_play(self.instance(&id)?) {
                continue;
            }
            if lease.kind == crate::model::CardInstanceContinuityReturnKind::Government {
                self.remove_instance(&id, ZoneName::Discard)?;
            } else if !self.instance(&id)?.neutralized {
                let card = self.instance_mut(&id)?;
                card.controller_seat.clone_from(&card.owner_seat);
                let owner = card.owner_seat.clone();
                self.move_zone(&id, ZoneName::Deck)?;
                self.instance_mut(&id)?.face_down = true;
                self.shuffle_owned_deck(&owner, "quadrant-37")?;
            }
        }
        Ok(())
    }

    // ts: Engine.expireOngoingCards
    pub(super) fn expire_ongoing_cards(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let grants: Vec<(String, f64)> = self
            .state
            .ongoing_kosh
            .iter()
            .flatten()
            .filter(|grant| grant.turn == turn)
            .map(|grant| (grant.actor.clone(), grant.amount.0))
            .collect();
        for (actor, granted) in grants {
            let Some(target) = self.ambassador_card(faction(&self.state, &actor)?) else {
                continue;
            };
            if self.purge_mark_blocked(crate::model::MarkName::Vorlon)? {
                continue;
            }
            let amount = granted.min(self.simple_purgeable_total(target, crate::model::MarkName::Vorlon)?);
            if amount == 0.0 {
                continue;
            }
            let target = target.id.clone();
            let op = literal(serde_json::json!({"op": "purgeMark", "mark": "vorlon", "amount": amount}))?;
            self.apply_ops(&actor, &target, &[op], std::slice::from_ref(&target))?;
        }
        if let Some(grants) = self.state.ongoing_kosh.as_mut() {
            grants.retain(|grant| grant.turn > turn);
        }
        let unmaintained: Vec<String> = self
            .ongoing_sources(OngoingCardPolicy::Worth)?
            .iter()
            .filter(|source| {
                source
                    .effect_counters
                    .as_ref()
                    .and_then(|counters| counters.get("worthMaintained"))
                    != Some(&turn)
            })
            .map(|source| source.id.clone())
            .collect();
        for id in unmaintained {
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        if let Some(entries) = self.state.ongoing_admissions.as_mut() {
            entries.retain(|entry| entry.turn > turn);
        }
        self.state.ongoing_consents = None;
        self.state.ongoing_galen_offers = None;
        if let Some(records) = self.state.ongoing_major_victories.as_mut() {
            records.retain(|record| record.turn > turn);
        }
        if let Some(records) = self.state.ongoing_sponsor_bans.as_mut() {
            records.retain(|record| record.turn > turn);
        }
        Ok(())
    }

    /// A promotion that lapses this turn returns its character to Support.
    fn expire_promotions(&mut self) -> EngineResult<()> {
        let turn = self.state.turn as f64;
        let count = self.state.promotion_expiries.as_ref().map_or(0, Vec::len);
        for index in 0..count {
            let Some(expiry) = self
                .state
                .promotion_expiries
                .as_ref()
                .and_then(|list| list.get(index))
            else {
                continue;
            };
            if expiry.canceled == Some(true) || expiry.turn.0 != turn {
                continue;
            }
            let (target, generation) = (expiry.target_id.clone(), expiry.generation.0);
            let lapses = self.state.instances.get(&target).is_some_and(|card| {
                card.entry_generation as f64 == generation
                    && card.zone == ZoneName::InnerCircle
                    && !self.state.factions.iter().any(|seat| {
                        seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                    })
            });
            if lapses {
                self.move_zone(&target, ZoneName::Support)?;
            }
            if let Some(expiry) = self
                .state
                .promotion_expiries
                .as_mut()
                .and_then(|list| list.get_mut(index))
            {
                expiry.canceled = Some(true);
            }
        }
        Ok(())
    }

    /// "At Any Cost" removes a character it paid with.
    fn expire_conflict_cost_modifiers(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let modifiers: Vec<_> = self.state.conflicts.iter()
            .flat_map(|conflict| conflict.modifiers.iter().flatten())
            .filter(|modifier| {
                modifier.canceled != Some(true)
                    && modifier.turn == turn
                    && modifier.kind == ConflictModifierKind::Cost
            })
            .cloned()
            .collect();
        for modifier in modifiers {
            let Some(recipient) = &modifier.recipient else {
                continue;
            };
            if self.state.instances.get(&recipient.id).is_some_and(|card| {
                card.entry_generation == recipient.generation && self.in_play(card)
            }) {
                self.remove_instance(&recipient.id, ZoneName::Removed)?;
                if let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                    play.source_instance_id.as_deref() == Some(modifier.source_id.as_str())
                        && play.turn == Some(turn)
                }) {
                    play.irreversible_reason = Some(
                        "At Any Cost removed a character from the game (R2:p81:e11).".to_owned(),
                    );
                }
            }
        }
        Ok(())
    }

    /// Temporary Babylon 5 influence from an elder race ends.
    fn expire_temporary_babylon(&mut self) {
        let turn = self.state.turn;
        let mut influence = self.state.babylon5_influence;
        for operation in &mut self.state.operations {
            if operation.kind == OperationKind::BabylonInfluence
                && operation.temporary_elder == Some(true)
                && operation.effect_turn == Some(turn)
                && !operation.reversed
            {
                influence = (influence - operation.amount).max(0);
                operation.temporary_elder = Some(false);
            }
        }
        self.state.babylon5_influence = influence;
    }

    // ts: Engine.expireEndOfTurn, the peace Babylon 5 income
    /// A "peace" enhancement pays its Babylon 5 income once at the end of the turn.
    fn peace_income(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let war = self.state.war_observed_turn == Some(turn)
            || self.state.relations.iter().any(|relation| relation.kind == "war");
        let military = self.state.conflicts.iter().any(|conflict| {
            conflict.initiated_type.as_deref().unwrap_or(conflict.r#type.as_str()) == "military"
                && (conflict.initiated_turn == Some(turn)
                    || conflict.initiated_turn.is_none()
                        && conflict.declared_turn == Some(turn)
                        && !conflict.face_down
                        && conflict.status != crate::model::ConflictStateStatus::Declared)
        });
        for id in self.card_ids() {
            let source = self.instance(&id)?;
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.peace_babylon_income == Some(true))
                })
                || self.def(source)?.primary_type != CardType::Enhancement
                || source
                    .effect_counters
                    .as_ref()
                    .and_then(|counters| counters.get("peace-income-turn"))
                    == Some(&turn)
            {
                continue;
            }
            let margin = source.conversion_margin.unwrap_or(0);
            let controller = source.controller_seat.clone();
            self.instance_mut(&id)?
                .effect_counters
                .get_or_insert_default()
                .insert("peace-income-turn".to_owned(), turn)?;
            let amount = i64::from(!war) + i64::from(margin >= 20 && !military);
            if amount != 0 {
                let op = literal(serde_json::json!({"op": "gainBabylonInfluence", "amount": amount}))?;
                self.apply_ops(&controller, &id, &[op], &[])?;
            }
        }
        Ok(())
    }

    // ts: Engine.expireEndOfTurn, the discard-enhancement-eot turn rules
    fn discard_enhancement_rules(&mut self) -> EngineResult<()> {
        let rules: Vec<(String, String, Option<i64>, Option<String>)> = self
            .active_turn_rules(crate::model::TurnRuleKind::DiscardEnhancementEot).into_iter()
            .map(|rule| (rule.target_id.clone().unwrap_or_default(), rule.source_id.to_string(),
                rule.target_generation, rule.actor_seat.clone()))
            .collect();
        for (target_id, source_id, generation, actor_seat) in rules {
            let (Some(target), Some(source)) = (self.state.instances.get(&target_id), self.state.instances.get(&source_id)) else {
                continue;
            };
            if !self.in_play(target) || Some(target.entry_generation) != generation {
                continue;
            }
            let actor = actor_seat.unwrap_or_else(|| source.owner_seat.clone());
            let before = self.state.operations.len();
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let op = literal(serde_json::json!({"op": "discardEnhancementReversibly"}))?;
            let applied = self.apply_ops(&actor, &source_id, &[op], std::slice::from_ref(&target_id));
            self.context.recording_event_effects = previous;
            applied?;
            let added: Vec<String> = self.state.operations.iter().skip(before).map(|entry| entry.id.clone()).collect();
            if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| play.source_instance_id.as_deref() == Some(source_id.as_str())) {
                play.operation_ids.extend(added);
            }
        }
        Ok(())
    }

    /// Elder influence, delayed power and damage, penalties, ability grants and the factions'
    /// scheduled influence.
    fn expire_turn_ledgers(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let turn_number = turn as f64;
        let expiring: Vec<(crate::model::ShadowOrVorlon, i64)> = self
            .state
            .temporary_elder_influence
            .iter()
            .flatten()
            .filter(|entry| entry.turn <= turn)
            .map(|entry| (entry.elder, entry.amount))
            .collect();
        for (elder, amount) in expiring {
            let influence = match elder {
                crate::model::ShadowOrVorlon::Shadow => &mut self.state.shadow_influence,
                crate::model::ShadowOrVorlon::Vorlon => &mut self.state.vorlon_influence,
            };
            *influence = (*influence - amount).max(0);
        }
        if let Some(entries) = self.state.temporary_elder_influence.as_mut() {
            entries.retain(|entry| entry.turn > turn);
        }
        let mut bonuses = self.state.delayed_power_bonuses.take().unwrap_or_default();
        let due: Vec<(String, i64)> = bonuses
            .iter()
            .filter(|entry| entry.turn <= turn)
            .map(|entry| (entry.actor.clone(), entry.amount))
            .collect();
        bonuses.retain(|entry| entry.turn > turn);
        self.state.delayed_power_bonuses = Some(bonuses);
        for (actor, amount) in due {
            let seat = self
                .state
                .factions
                .iter_mut()
                .find(|seat| seat.seat_id == actor)
                .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))?;
            seat.power_bonus += amount;
        }
        let mut uses = self.state.host_boost_uses.take().unwrap_or_default();
        uses.retain(|used| used.turn > turn);
        self.state.host_boost_uses = Some(uses);
        let mut damage = self.state.delayed_character_damage.take().unwrap_or_default();
        let mut due = Vec::new();
        for entry in &damage {
            if entry.turn.0 != turn_number {
                continue;
            }
            let Some(host) = self.state.instances.get(&entry.id).filter(|host| {
                host.entry_generation as f64 == entry.generation.0 && self.in_play(host)
            }) else {
                continue;
            };
            guard(entry.id != entry.source_id || entry.amount.0 != 2.0,
                "expireEndOfTurn: delayed character damage")?;
            if self.effect_source_applies(host, host, None, &[])? {
                due.push(host.id.clone());
            }
        }
        damage.retain(|entry| entry.turn.0 > turn_number);
        self.state.delayed_character_damage = Some(damage);
        for id in due {
            self.add_damage_from(Some(&id), &id, 2.0)?;
            self.check_neutralization(&id)?;
        }
        if let Some(penalties) = self.state.character_penalties.as_mut() {
            penalties.retain(|penalty| penalty.turn.0 > turn_number);
        }
        for card in self.state.instances.values_mut() {
            if let Some(until) = card.ability_zero_until_turn.as_mut() {
                for value in [
                    &mut until.diplomacy,
                    &mut until.intrigue,
                    &mut until.military,
                    &mut until.psi,
                    &mut until.leadership,
                ] {
                    if value.is_some_and(|last| last <= turn) {
                        *value = None;
                    }
                }
            }
        }
        if let Some(grants) = self.state.granted_ability_actions.as_mut() {
            grants.retain(|grant| grant.turn > turn);
        }
        let printed: Vec<String> = self.state.operations.iter().filter(|operation| {
            operation.kind == OperationKind::PrintedAbility
                && operation.effect_turn == Some(turn)
                && !operation.reversed
        }).map(|operation| operation.id.clone()).collect();
        for id in printed {
            self.reverse_benefit(&id, false)?;
        }
        for seat in &mut self.state.factions {
            if let Some(bans) = seat.build_influence_bans.as_mut() {
                bans.retain(|ban| ban.turn.0 > turn_number);
            }
            let mut grants = seat.scheduled_influence.take().unwrap_or_default();
            let ends = |grant: &crate::model::FactionStateScheduledInfluence| {
                grant.end_turn.map_or(grant.turn as f64, |end| end.0)
            };
            let ending: i64 = grants
                .iter()
                .filter(|grant| {
                    ends(grant) == turn_number
                        && grant.activated == Some(true)
                        && grant.suspended != Some(true)
                        && grant.purpose.is_none()
                })
                .map(|grant| grant.remaining.unwrap_or(grant.amount))
                .sum();
            seat.temporary_influence = (seat.temporary_influence - ending).max(0);
            grants.retain(|grant| ends(grant) > turn_number);
            seat.scheduled_influence = Some(grants);
        }
        Ok(())
    }

    /// Cards whose normal damage was held off only by a bonus that is ending.
    fn cards_losing_a_bonus(&self) -> EngineResult<Vec<String>> {
        let mut losing = Vec::new();
        for card in self.state.instances.values() {
            if card.normal_damage > 0
                && (card.ignore_normal_damage_until_eot == Some(true)
                    || self.reader().action_grant_amount(
                        card,
                        ActionGrantKind::IgnoreDamage,
                        None,
                    )? > 0
                    || card.continuous.iter().any(|modifier| {
                        modifier.until == ContinuousModUntil::EndOfTurn && modifier.amount > 0
                    }))
            {
                losing.push(card.id.clone());
            }
        }
        Ok(losing)
    }

    /// Per-card expiries, with the cards lost to them, then the neutralization checks of those
    /// whose bonus ended.
    fn expire_cards(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let losing = self.cards_losing_a_bonus()?;
        self.expire_action_grants()?;
        if let Some(bans) = self.state.action_bans.as_mut() {
            bans.retain(|ban| ban.turn > turn);
        }
        if let Some(entries) = self.state.participation_history.as_mut() {
            entries.retain(|entry| entry.turn > turn);
        }
        for seat in &mut self.state.factions {
            if let Some(grants) = seat.typed_sponsorship_discounts.as_mut() {
                grants.retain(|grant| grant.turn > turn);
            }
            if let Some(grants) = seat.sponsor_action_grants.as_mut() {
                grants.retain(|grant| grant.turn > turn);
            }
            if let Some(grants) = seat.assistant_discounts.as_mut() {
                grants.retain(|grant| grant.turn > turn);
            }
        }
        for card in self.state.instances.values_mut() {
            if let Some(guards) = card.participation_guards.as_mut() {
                guards.retain(|entry| entry.turn > turn);
            }
        }
        self.with_discard_batch(Self::expire_card_effects)?;
        for id in losing {
            if self
                .state
                .instances
                .get(&id)
                .is_some_and(|card| in_play_zone(card.zone))
            {
                self.check_neutralization(&id)?;
            }
        }
        Ok(())
    }

    /// Action grants end, except a Strife suppression that can still be sustained.
    fn expire_action_grants(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut sustained = Vec::new();
        for grant in self.state.action_grants.iter().flatten() {
            let action = self.state.source_actions.iter().flatten().find(|action| {
                grant.turn <= turn
                    && grant.kind == ActionGrantKind::SuppressStrife
                    && action.id == grant.action_id
            });
            let source = action.and_then(|action| self.state.instances.get(&action.source_id));
            sustained.push(match (source, action.and_then(|action| action.boost.as_ref())) {
                (Some(source), Some(boost)) => self.can_sustain_action(source, boost)?,
                (None, _) | (_, None) => false,
            });
        }
        if let Some(grants) = self.state.action_grants.as_mut() {
            for (grant, sustained) in grants.iter_mut().zip(sustained) {
                if sustained {
                    grant.turn = turn + 1;
                }
            }
            grants.retain(|grant| grant.turn > turn);
        }
        Ok(())
    }

    fn expire_card_effects(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut borrowed = self
            .state
            .borrowed_discard_characters
            .take()
            .unwrap_or_default();
        let ending: Vec<(String, i64)> = borrowed
            .iter()
            .filter(|entry| entry.turn <= turn)
            .map(|entry| (entry.instance_id.clone(), entry.generation))
            .collect();
        borrowed.retain(|entry| entry.turn > turn);
        self.state.borrowed_discard_characters = Some(borrowed);
        for (id, generation) in ending {
            if self
                .state
                .instances
                .get(&id)
                .is_some_and(|card| card.entry_generation == generation && self.in_play(card))
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        for id in self.card_ids() {
            self.expire_one_card(&id, turn)?;
        }
        Ok(())
    }

    fn expire_one_card(&mut self, id: &str, turn: i64) -> EngineResult<()> {
        // A sustained boost's modifier lasts while the boost can be sustained.
        let mut kept = Vec::new();
        for modifier in &self.instance(id)?.continuous {
            let mut keep = modifier.until != ContinuousModUntil::EndOfTurn;
            if !keep
                && let Some(action) = modifier.sustain_action_id.as_deref().filter(|action| !action.is_empty())
                && let Some(source) = self.state.instances.get(&modifier.source_id)
            {
                for boost in self.sustained_actions(source) {
                    keep = keep || boost.id == action && self.can_sustain_action(source, boost)?;
                }
            }
            kept.push(keep);
        }
        let card = self.card_of(id)?;
        let mut kept = kept.into_iter();
        card.continuous.retain(|_| kept.next().unwrap_or(false));
        if card
            .granted_special_attack
            .as_ref()
            .is_some_and(|attack| attack.until_turn <= turn)
        {
            card.granted_special_attack = None;
        }
        card.resolution_double = false;
        let mut restrictions = card.combat_restrictions.take().unwrap_or_default();
        restrictions.retain(|effect| effect.until_turn > turn);
        card.combat_restrictions = Some(restrictions);
        let mut suppressions = card.text_suppressions.take().unwrap_or_default();
        suppressions.retain(|effect| effect.turn > turn);
        card.text_suppressions = Some(suppressions);
        let mut marks = card.temporary_mark_grants.take().unwrap_or_default();
        marks.retain(|grant| grant.turn > turn);
        card.temporary_mark_grants = Some(marks);
        card.cannot_be_attacked_until_eot = Some(false);
        card.half_damage_when_attacked_until_eot = Some(false);
        card.half_damage_ability_filter_until_eot = Some(None);
        card.attack_damage_resist_until_eot = Some(0);
        card.attack_outgoing_bonus_until_eot = Some(0);
        card.ignore_normal_damage_until_eot = Some(false);
        card.normal_damage_removed_this_turn = Some(0);
        if card.dust_started_zero_psi {
            card.zeroed = true;
            card.dust_started_zero_psi = false;
        }
        if card.dust_neutralize_at_eot {
            self.mark_neutralized(id)?;
            let card = self.card_of(id)?;
            card.neutralized_at_turn = Some(turn);
            card.dust_neutralize_at_eot = false;
        }
        let card = self.card_of(id)?;
        if card.discard_at_end_of_turn_number == Some(Some(turn)) && in_play_zone(card.zone) {
            let host = card.attached_to.clone();
            self.remove_instance(id, ZoneName::Discard)?;
            let card = self.card_of(id)?;
            card.face_down = false;
            card.discard_at_end_of_turn_number = Some(None);
            if let Some(host) = host.filter(|host| !host.is_empty())
                && let Some(host) = self.state.instances.get_mut(&host)
                && host.cannot_heal_until_turn == Some(Some(turn))
            {
                host.cannot_heal_until_turn = Some(None);
            }
        }
        let card = self.card_of(id)?;
        if card.temporary_until_end_of_turn && in_play_zone(card.zone) {
            self.remove_instance(id, ZoneName::Discard)?;
            let card = self.card_of(id)?;
            card.temporary_until_end_of_turn = false;
            card.face_down = false;
        }
        if let Some(prior) = self.card_of(id)?.control_until_eot_prior_seat.clone() {
            self.transfer_ordinary_character(id, &prior)?;
            let card = self.card_of(id)?;
            card.control_until_eot_prior_seat = None;
            let name = self.def(self.instance(id)?)?.name.clone();
            self.log("public", &format!("{name} returns to {}'s control.", self.name(&prior)), None)?;
        }
        let card = self.card_of(id)?;
        if card.suppression_cleared_until_eot {
            card.suppression_cleared_until_eot = false;
            let card = self
                .state
                .instances
                .get(id)
                .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
            guard(
                self.def(card)?.primary_type == CardType::Location
                    && card
                        .captured_from_seat
                        .as_deref()
                        .is_some_and(|seat| !seat.is_empty()),
                "expireEndOfTurn: a captured location's suppression",
            )?;
        }
        let card = self.card_of(id)?;
        if card.suppressed_until_turn == Some(turn) {
            card.suppressed = false;
            card.suppressed_until_turn = None;
        }
        Ok(())
    }

    /// The remaining turn-scoped lists, and the grants that settle at the end of a turn.
    fn expire_turn_records(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        if let Some(list) = self.state.condition_rules.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        if let Some(list) = self.state.ability_admissions.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        if let Some(list) = self.state.kemmer_admissions.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        if let Some(list) = self.state.trap_attacks.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        let mut rules = self.state.turn_rules.take().unwrap_or_default();
        rules.retain(|effect| effect.end_turn > turn);
        self.state.turn_rules = Some(rules);
        let mut policies = self.state.conflict_policies.take().unwrap_or_default();
        policies.retain(|effect| effect.end_turn > turn);
        self.state.conflict_policies = Some(policies);
        if let Some(list) = self.state.conflict_order_effects.as_mut() {
            list.retain(|effect| effect.turn > turn);
        }
        if let Some(list) = self.state.declaration_source_uses.as_mut() {
            list.retain(|used| used.turn > turn);
        }
        guard(self.state.factions.iter().flat_map(|seat| seat.scheduled_influence.iter().flatten())
            .any(|grant| grant.neutralizations_at_end_turn == Some(turn) && !grant.id.starts_with("for-good-")),
            "neutralizedEconomyCount")?;
        let neutralizations = self.state.neutralization_history.as_deref().unwrap_or_default();
        for seat in &mut self.state.factions {
            for grant in seat.scheduled_influence.iter_mut().flatten()
                .filter(|grant| grant.neutralizations_at_end_turn == Some(turn))
            {
                let count = neutralizations.iter().filter(|entry| {
                    entry.turn == turn && entry.seat_id == seat.seat_id
                }).map(|entry| entry.id.as_str()).collect::<std::collections::HashSet<_>>().len();
                let bonus = safe_integer(2.0 * count as f64, "For the Good neutralization allowance")?;
                grant.amount = grant.amount.checked_add(bonus).ok_or_else(||
                    EngineError::Unrepresentable("For the Good neutralization allowance overflow".to_owned()))?;
                grant.neutralizations_at_end_turn = None;
            }
        }
        if let Some(list) = self.state.neutralization_history.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        if let Some(list) = self.state.visitor_discounts.as_mut() {
            list.retain(|entry| entry.turn > turn);
        }
        let mut rated = Vec::new();
        for (index, seat) in self.state.factions.iter().enumerate() {
            for (position, grant) in seat.scheduled_influence.iter().flatten().enumerate() {
                if grant.rating_at_end_turn != Some(turn) {
                    continue;
                }
                let from = match grant
                    .rating_from_seat
                    .as_deref()
                    .filter(|from| !from.is_empty())
                {
                    Some(from) => faction(&self.state, from)?,
                    None => seat,
                };
                let rating = self.reader().effective_influence_rating(from)?;
                let divisor = grant.rating_divisor.map_or(1.0, |divisor| divisor as f64);
                rated.push((index, position, (rating / divisor).ceil()));
            }
        }
        for (index, position, amount) in rated {
            let amount = safe_integer(amount, "scheduledInfluence.amount")?;
            let grant = self
                .state
                .factions
                .get_mut(index)
                .and_then(|seat| seat.scheduled_influence.as_mut())
                .and_then(|grants| grants.get_mut(position))
                .ok_or(EngineError::Invariant("a rated grant vanished"))?;
            grant.amount = amount;
            grant.rating_at_end_turn = None;
        }
        Ok(())
    }
}
