//! Which cards a ready character or fleet may attack outside a conflict:
//! `outsideAttackTargets` without a special attack (gameplay spine, milestone 15).
//! Special and granted attacks (milestone 40) use `special_attack.rs`.

use super::{
    Engine,
    error::EngineResult,
    helpers::{active_factions, faction},
    sponsor_costs::tension_key,
    stat_reads::led_fleet_ids,
};
use crate::model::{AbilityName, CardInstance, CardType, TurnRuleKind};

/// The retaliation abilities special attacks have granted against `target`.
fn retaliation_grants<'a>(
    attacker: &'a CardInstance,
    target: &'a CardInstance,
) -> impl Iterator<Item = AbilityName> + 'a {
    target
        .special_retaliations
        .iter()
        .flatten()
        .filter(|grant| {
            grant.generation == target.entry_generation
                && grant
                    .seat
                    .as_deref()
                    .is_none_or(|seat| seat.is_empty() || seat == attacker.controller_seat)
        })
        .map(|grant| grant.ability)
}

impl Engine {
    // ts: Engine.outsideAttackTargets, with Engine.calculateOutsideAttackTargets
    /// The ordinary (not special) targets, in instance order. The character action quote only
    /// names the attack as the action being quoted.
    pub(crate) fn outside_attack_targets(
        &self,
        attacker: &CardInstance,
        rotation_payer: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        self.outside_targets_of(attacker, rotation_payer, None)
    }

    /// `special` is `None` for an ordinary attack, else whether the special one is granted.
    pub(crate) fn outside_targets_of(
        &self,
        attacker: &CardInstance,
        rotation_payer: &str,
        special: Option<bool>,
    ) -> EngineResult<Vec<&CardInstance>> {
        if !self.in_play(attacker)
            || self.character_action_rotated(attacker)?
            || attacker.neutralized
            || attacker.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(attacker, "attack")?
            || self.cannot_declare_attack(attacker, None)?
        {
            return Ok(Vec::new());
        }
        if let Some(granted) = special
            && let Some(cards) = self
                .special_attack_spec(attacker, granted)?
                .and_then(|spec| spec.discard_hand)
            && cards.0 > self.hand(rotation_payer)?.len() as f64
        {
            return Ok(Vec::new());
        }
        let acting = self.character_action_seat(attacker)?;
        let mut targets = Vec::new();
        for target in self.state.instances.values() {
            if !self.in_play(target)
                || target.neutralized
                || (target.controller_seat == acting
                    && target.uncontrolled_global != Some(true))
                || self.cannot_be_attacked(target, Some(attacker), None)?
                || !self.passes_attack_restrictions(attacker, target, None)?
            {
                continue;
            }
            let attackable = match special {
                None => !self
                    .retaliation_attack_abilities(attacker, target, rotation_payer)?
                    .is_empty(),
                Some(_) => match self.outside_attack_ability(
                    attacker,
                    target,
                    special,
                    rotation_payer,
                )? {
                    Some(ability) => !self
                        .attack_use_sources(attacker, ability, target)?
                        .is_empty(),
                    None => false,
                },
            };
            if attackable {
                targets.push(target);
            }
        }
        Ok(targets)
    }

    // ts: Engine.retaliationAttackAbilities
    pub(crate) fn retaliation_attack_abilities(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        actor: &str,
    ) -> EngineResult<Vec<AbilityName>> {
        let baseline = self.outside_attack_ability(attacker, target, None, actor)?;
        let mut abilities: Vec<AbilityName> = baseline.into_iter().collect();
        let characters = self.def(attacker)?.primary_type == CardType::Character
            && self.def(target)?.primary_type == CardType::Character;
        let grants = characters
            .then(|| retaliation_grants(attacker, target))
            .into_iter()
            .flatten();
        let quest = self
            .personal_quest_exposed(target)?
            .then_some(AbilityName::Intrigue);
        for ability in grants.chain(quest) {
            if !abilities.contains(&ability) {
                abilities.push(ability);
            }
        }
        let mut usable = Vec::new();
        for ability in abilities {
            if !self.attack_use_sources(attacker, ability, target)?.is_empty() {
                usable.push(ability);
            }
        }
        Ok(usable)
    }

    // ts: Engine.outsideAttackAbility
    pub(crate) fn outside_attack_ability(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        special: Option<bool>,
        rotation_payer: &str,
    ) -> EngineResult<Option<AbilityName>> {
        if self.diplomatic_attack_banned(attacker, target)? {
            return Ok(None);
        }
        if special.is_none()
            && let Some(ability) = self.condition_outside_ability(attacker, target)?
        {
            return Ok(Some(ability));
        }
        let kind = self.def(attacker)?.primary_type;
        let target_kind = self.def(target)?.primary_type;
        if let Some(granted) = special
            && kind == CardType::Character
            && (target_kind == CardType::Character
                || target_kind == CardType::Fleet
                    && self
                        .special_attack_spec(attacker, granted)?
                        .is_some_and(|spec| spec.target_fleets == Some(true)))
        {
            return self.special_outside_ability(attacker, target, granted, rotation_payer);
        }
        if kind == CardType::Character && target_kind == CardType::Character {
            return self.outside_character_ability(attacker, target);
        }
        if special.is_some() || kind != CardType::Fleet || target_kind != CardType::Fleet {
            return Ok(None);
        }
        let acting = if self.defense_treaty_authority(rotation_payer, attacker)? {
            rotation_payer
        } else {
            attacker.controller_seat.as_str()
        };
        if self.blocked_military_outside_attack(acting, Some(&target.controller_seat))? {
            return Ok(None);
        }
        if self.mutual_defense_authority(rotation_payer, attacker, "attack", None, Some(target))? {
            return Ok(Some(AbilityName::Military));
        }
        Ok(self
            .outside_fleet_attack(attacker, target, acting)?
            .then_some(AbilityName::Military))
    }

    /// The character against character part of `outsideAttackAbility`.
    fn outside_character_ability(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<Option<AbilityName>> {
        if self.mindwalker_retaliation(attacker, target)? {
            return Ok(Some(AbilityName::Psi));
        }
        let permission = self
            .behavior(attacker)?
            .and_then(|b| b.character.as_ref()?.outside_attack_race.clone());
        if let Some(permission) = permission
            && !self.host_text_blanked(attacker)?
            && self.loyal_to(target, Some(&permission.race))?
        {
            let allowed = !permission.require_target_positive_ability.unwrap_or(false)
                || self.reader().current_ability(
                    target,
                    self.def(target)?.as_ref(),
                    permission.ability,
                )? > 0.0;
            if allowed {
                return Ok(Some(permission.ability));
            }
        }
        for ability in retaliation_grants(attacker, target) {
            if !self.unopposed_attack_sources(attacker, ability)?.is_empty() {
                return Ok(Some(ability));
            }
        }
        Ok(self
            .personal_quest_exposed(target)?
            .then_some(AbilityName::Intrigue))
    }

    // ts: Engine.reactionMindwalkerRetaliation
    /// The teep's Mindwalkers action still touches a card of the attacker's controller.
    fn mindwalker_retaliation(&self, attacker: &CardInstance, teep: &CardInstance) -> EngineResult<bool> {
        if !teep.rotated || !self.in_play(teep) {
            return Ok(false);
        }
        for action in self.state.source_actions.iter().flatten() {
            let Some(boost) = action.boost.as_ref() else { continue };
            if boost.spec.mindwalkers != Some(true)
                || action.source_id != teep.id
                || action.generation != teep.entry_generation
                || !super::helpers::action_active(&self.state, Some(&action.id))
            {
                continue;
            }
            let provider = boost.spec.permission_source_id.as_deref().and_then(|id| self.state.instances.get(id));
            let Some(provider) = provider else { continue };
            if Some(provider.entry_generation) != boost.spec.permission_source_generation
                || !self.in_play(provider)
                || self.host_text_blanked(provider)?
            {
                continue;
            }
            if boost.targets.iter().any(|entry| {
                self.state.instances.get(&entry.id).is_some_and(|card| {
                    card.entry_generation == entry.generation
                        && self.in_play(card)
                        && card.controller_seat == attacker.controller_seat
                })
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The fleet against fleet permissions of `outsideAttackAbility`.
    fn outside_fleet_attack(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        acting: &str,
    ) -> EngineResult<bool> {
        let owner = faction(&self.state, acting)?;
        let target_owner = faction(&self.state, &target.controller_seat)?;
        let target_race = self.race(target)?;
        let attacker_race = self.race(attacker)?;
        if self.led_fleet_attack_permitted(attacker, target_race.as_deref())?
            || self.led_fleet_attack_permitted(target, attacker_race.as_deref())?
        {
            return Ok(true);
        }
        if !self.active_turn_rules(TurnRuleKind::OpenSeason).is_empty()
            && self.races_at_war(attacker_race.as_deref(), target_race.as_deref())
        {
            return Ok(true);
        }
        let reciprocal = |card: &CardInstance, race: Option<&str>| -> EngineResult<bool> {
            if self.host_text_blanked(card)? {
                return Ok(false);
            }
            let printed = self
                .behavior(card)?
                .and_then(|b| b.fleet.as_ref()?.outside_attack_race_reciprocal.clone());
            Ok(printed.is_some_and(|printed| race == Some(printed.as_str())))
        };
        if reciprocal(attacker, target_race.as_deref())?
            || reciprocal(target, attacker_race.as_deref())?
        {
            return Ok(true);
        }
        let at_tension = |card: &CardInstance,
                          own: &str,
                          other: Option<&str>|
         -> EngineResult<bool> {
            let threshold = if self.host_text_blanked(card)? {
                None
            } else {
                self.behavior(card)?
                    .and_then(|b| b.fleet.as_ref()?.outside_attack_at_tension)
            };
            let (Some(threshold), Some(other)) = (threshold, other) else {
                return Ok(false);
            };
            Ok(!other.is_empty()
                && other != own
                && self
                    .state
                    .tensions
                    .get(&tension_key(own, other))
                    .is_some_and(|tension| *tension as f64 == threshold.0))
        };
        if at_tension(attacker, &owner.race, target_race.as_deref())?
            || at_tension(target, &target_owner.race, attacker_race.as_deref())?
        {
            return Ok(true);
        }
        for leader in self.state.instances.values() {
            if self.in_play(leader)
                && !leader.neutralized
                && !self.host_text_blanked(leader)?
                && self.behavior(leader)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.led_fleets_may_be_attacked_outside_conflict == Some(true)
                    })
                })
                && led_fleet_ids(&self.state, leader).contains(&target.id.as_str())
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.ledFleetAttackPermissions, asked for one race
    /// A neutralized leader still grants the led fleet the text.
    fn led_fleet_attack_permitted(
        &self,
        fleet: &CardInstance,
        race: Option<&str>,
    ) -> EngineResult<bool> {
        for leader in super::stat_reads::leaders_for_fleet(&self.state, &fleet.id) {
            if !self.in_play(leader) || self.host_text_blanked(leader)? {
                continue;
            }
            let permission = self
                .behavior(leader)?
                .and_then(|b| b.character.as_ref()?.led_fleet_reciprocal_attack.clone());
            if permission.is_some_and(|p| race == Some(p.race.as_str())) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.racesAtWar
    pub(super) fn races_at_war(&self, first: Option<&str>, second: Option<&str>) -> bool {
        let (Some(first), Some(second)) = (first, second) else {
            return false;
        };
        if first.is_empty() || second.is_empty() {
            return false;
        }
        let seats: Vec<_> = active_factions(&self.state).collect();
        self.state.relations.iter().any(|relation| {
            relation.kind == "war" && {
                let parties: Vec<_> = seats
                    .iter()
                    .filter(|seat| relation.parties.contains(&seat.seat_id))
                    .collect();
                parties.iter().any(|left| {
                    left.race == first
                        && parties
                            .iter()
                            .any(|right| right.seat_id != left.seat_id && right.race == second)
                })
            }
        })
    }

    // ts: Engine.conditionOutsideAbility
    pub(crate) fn condition_outside_ability(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<Option<AbilityName>> {
        let kind = self.def(attacker)?.primary_type;
        let target_kind = self.def(target)?.primary_type;
        let combatant = |kind| matches!(kind, CardType::Character | CardType::Fleet);
        if !combatant(kind)
            || !combatant(target_kind)
            || (kind == CardType::Fleet
                && self.blocked_military_outside_attack(&attacker.controller_seat, Some(&target.controller_seat))?)
        {
            return Ok(None);
        }
        for source in self.reader().attached_cards(&target.id) {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.condition_aftermath
                            .as_ref()
                            .and_then(super::sponsor_costs::js_name)
                            .as_deref()
                            == Some("universal")
                    })
                })
                && let Some(ability) = source.universal_ability
            {
                return Ok(Some(ability));
            }
        }
        if kind != CardType::Fleet || target_kind != CardType::Fleet {
            return Ok(None);
        }
        let trapped = self.state.trap_attacks.iter().flatten().any(|trap| {
            let names = |entries: &[crate::model::IdGeneration]| {
                entries
                    .iter()
                    .any(|e| e.id == target.id && e.generation == target.entry_generation)
            };
            trap.turn == self.state.turn
                && ((attacker.controller_seat == trap.actor
                    && target.controller_seat == trap.initiator
                    && names(&trap.targets))
                    || (attacker.controller_seat == trap.initiator
                        && target.controller_seat == trap.actor
                        && names(&trap.attackers)))
        });
        Ok(trapped.then_some(AbilityName::Military))
    }

    // ts: Engine.personalQuestExposed
    pub(crate) fn personal_quest_exposed(&self, target: &CardInstance) -> EngineResult<bool> {
        if self.def(target)?.primary_type != CardType::Character {
            return Ok(false);
        }
        let last_turn = self.state.turn - 1;
        for source in self.reader().attached_cards(&target.id) {
            if self.in_play(source)
                && !source.face_down
                && source.sponsored_at_turn == Some(last_turn)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_intrigue_attack_next_turn == Some(true))
                })
                && !self.host_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
