//! Which participants a card may attack: `attackTargets` and the legality predicates under it.
//! Damage is not translated; this decides the Action round's attack options and whether a
//! preview has a threat to measure. Mass drivers are reported as untranslated.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    sponsor_legality::contains_word_ci,
    participation::ABILITIES,
    error::EngineResult,
    helpers::{action_active, faction},
    sponsor_sources::AftermathFlag,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CharacterBehaviorCharacterPolicy,
    CharacterBehaviorConditionCharacter, CharacterBehaviorForeignAction,
    CharacterBehaviorRecoveryService, CombatRestriction, CommitmentRole,
    ConflictBehaviorConditionConflict, ConflictState, ConflictStateStatus,
    EnhancementBehaviorAttachmentPolicy, MarkName, ParticipationEffectKind, EnhancementBehaviorFleetPolicy, NativeCharacterActionKind,
    ResponseCardPolicy, SupportOrOppose, ZoneName,
};

fn on_table(card: &CardInstance) -> bool {
    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
}

/// `/^Mercenary[.]?$/i`
fn mercenary(name: &str) -> bool {
    name.eq_ignore_ascii_case("Mercenary") || name.eq_ignore_ascii_case("Mercenary.")
}

/// `entry.entryGeneration === undefined || entry.entryGeneration === generation`
fn same_entry(entry: Option<i64>, generation: i64) -> bool {
    entry.is_none_or(|entry| entry == generation)
}

impl Engine {
    // ts: Engine.attackTargets
    /// The targets of `attacker` in the conflict, in commitment order. The character action quote
    /// only names the attack as the action being quoted, which this translation passes on to the
    /// rotation check.
    pub(crate) fn attack_targets(
        &self,
        attacker: &CardInstance,
        conflict: &ConflictState,
        rotation_payer: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        self.calculate_attack_targets(attacker, conflict, rotation_payer, false, None)
    }

    // ts: Engine.calculateAttackTargets
    pub(crate) fn calculate_attack_targets(
        &self,
        attacker: &CardInstance,
        conflict: &ConflictState,
        rotation_payer: &str,
        paid_rotation: bool,
        candidate_ids: Option<&[String]>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let _reads = self.share_reads();
        // ts: Engine.characterActionSeat
        let treaty = self.defense_treaty_authority(rotation_payer, attacker)?;
        let acting = if treaty {
            rotation_payer
        } else {
            self.character_action_seat(attacker)?
        };
        if !on_table(attacker)
            || (!paid_rotation && self.character_action_rotated(attacker)?)
            || attacker.neutralized
            || attacker.neutralized_at_turn == Some(self.state.turn)
            || conflict.status != ConflictStateStatus::Initiated
            || (!paid_rotation && !self.can_rotate_to_attack(attacker, Some(&conflict.id), rotation_payer)?)
            || self.cannot_declare_attack(attacker, Some(conflict))?
            || self.participation_limits_block(
                attacker,
                conflict,
                self.participation_ignores_race(attacker, conflict)?,
            )?
        {
            return Ok(Vec::new());
        }
        let printed = super::content::get_behavior(Some(&conflict.behavior_id))?;
        let rule = printed.as_ref().and_then(|b| b.conflict.as_ref());
        let blanked_at_reveal = conflict.declaration_blanked_at_reveal == Some(true);
        let skirmish =
            !blanked_at_reveal && rule.is_some_and(|r| r.racial_fleet_skirmish == Some(true));
        let war_fleets_only =
            !blanked_at_reveal && rule.is_some_and(|r| r.attacks_only_by_war_fleets == Some(true));
        let mut targets = Vec::new();
        for commitment in &conflict.commitments {
            if candidate_ids.is_some_and(|ids| !ids.contains(&commitment.instance_id)) {
                continue;
            }
            if skirmish {
                let opposes = commitment.role == CommitmentRole::Support
                    || (commitment.role == CommitmentRole::Attack
                        && commitment.side_seat == conflict.initiator_seat);
                let role = if opposes { SupportOrOppose::Oppose } else { SupportOrOppose::Support };
                if !self.skirmish_role_allowed(attacker, conflict, role)? {
                    continue;
                }
            }
            let instance = self.state.instances.get(&commitment.instance_id);
            if commitment.role == CommitmentRole::Leader
                || (commitment.seat_id == acting
                    && instance.and_then(|card| card.uncontrolled_global) != Some(true))
                || commitment.entry_generation.is_some_and(|generation| {
                    instance.map(|card| card.entry_generation) != Some(generation)
                })
            {
                continue;
            }
            let Some(target) = instance else {
                continue;
            };
            if !on_table(target)
                || target.neutralized
                || (target.controller_seat == acting && target.uncontrolled_global != Some(true))
            {
                continue;
            }
            if war_fleets_only
                && !(self.def(attacker)?.primary_type == CardType::Fleet
                    && self
                        .war_enemy_seats(acting)
                        .contains(&target.controller_seat.as_str()))
            {
                continue;
            }
            if self.attack_target_legal(attacker, target, conflict)? {
                targets.push(target);
            }
        }
        Ok(targets)
    }

    /// The filters of `calculateAttackTargets` from `cannotBeAttacked` onwards.
    fn attack_target_legal(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if self.cannot_be_attacked(target, Some(attacker), Some(conflict))? {
            return Ok(false);
        }
        if !self.response_tactical_target(target, conflict)?
            && self.diplomatic_attack_banned(attacker, target)?
        {
            return Ok(false);
        }
        if self.highest_trait_participant(target, conflict)? {
            return Ok(false);
        }
        let definition = self.def(target)?;
        if conflict.printed_source.as_ref().is_some_and(|source| {
            serde_json::to_value(source.kind).is_ok_and(|kind| kind == "media-circus")
        }) && definition.primary_type == CardType::Character
            && self.effective_bold_traits(target)?.iter().any(|name| contains_word_ci(name, "Media"))
        {
            let mut highest = f64::NEG_INFINITY;
            for ability in ABILITIES {
                highest = highest.max(self.resting_ability(target, ability)?);
            }
            if highest < 3.0 {
                return Ok(false);
            }
        }
        if definition.primary_type == CardType::Character
            && self
                .active_host_enhancements(attacker)?
                .iter()
                .any(|e| e.host_cannot_attack_own_race_in_conflict == Some(true))
            && self.race(target)?.is_some_and(|race| !race.is_empty())
            && !self.loyal_to(target, Some("Neutral"))?
            && self.share_loyalty(target, attacker)?
        {
            return Ok(false);
        }
        if !self.passes_attack_restrictions(attacker, target, Some(conflict))? {
            return Ok(false);
        }
        for ability in self.attack_effective_abilities(target, conflict, attacker)? {
            if self.attack_ability_available(attacker, ability, target)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The restrictions on the pair that attacks in and outside a conflict share: Doom
    /// protections, large fleet bans and mundane race bans.
    pub(crate) fn passes_attack_restrictions(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        conflict: Option<&ConflictState>,
    ) -> EngineResult<bool> {
        let definition = self.def(target)?;
        let attacker_definition = self.def(attacker)?;
        if !self.host_text_blanked(target)?
            && self.behavior(target)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.cannot_be_attacked_by_doom_characters == Some(true))
            })
            && attacker_definition.primary_type == CardType::Character
            && self.mark_total(attacker, MarkName::Doom)? > 0.0
        {
            return Ok(false);
        }
        let tactical = match conflict {
            Some(conflict) => self.response_tactical_target(target, conflict)?,
            None => false,
        };
        if !tactical
            && self.has_combat_restriction(target, CombatRestriction::NoLargeFleetAttackers)
            && attacker_definition.primary_type == CardType::Fleet
            && attacker_definition
                .printed_abilities
                .military
                .unwrap_or(0)
                >= 5
        {
            return Ok(false);
        }
        let restricted = self.behavior(attacker)?.and_then(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.cannot_attack_mundane_race.clone())
        });
        if let Some(race) = restricted.filter(|race| !race.is_empty())
            && !self.host_text_blanked(attacker)?
            && definition.primary_type == CardType::Character
            && self.loyal_to(target, Some(&race))?
            && self
                .reader()
                .pre_damage_ability(target, &definition, AbilityName::Psi, &[])?
                <= 0.0
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.canRotateCard, the action kind it checks
    /// The kind of the character action performing with this card, else that of the rotation's
    /// purpose.
    pub(crate) fn rotation_kind(
        &self,
        card: &CardInstance,
        purpose: NativeCharacterActionKind,
    ) -> NativeCharacterActionKind {
        self.context
            .native_character_actor
            .as_ref()
            .filter(|native| native.id == card.id)
            .map_or(purpose, |native| native.kind)
    }

    // ts: Engine.canRotateCard, for an attack
    pub(crate) fn can_rotate_to_attack(
        &self,
        card: &CardInstance,
        conflict_id: Option<&str>,
        actor: &str,
    ) -> EngineResult<bool> {
        if !self.messiah_rotation_allowed(card)? {
            return Ok(false);
        }
        let kind = self.rotation_kind(card, NativeCharacterActionKind::Attack);
        if !self.messiah_action_allowed(card, kind, conflict_id)? {
            return Ok(false);
        }
        // ts: Engine.rotationAllowedForRecipient
        if unstuck_placeholder(Some(card)) {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if self.tyrant_forbids_rotation(card, actor)? {
            return Ok(false);
        }
        if self
            .state
            .immediate_action_burst
            .as_ref()
            .is_some_and(|burst| {
                burst
                    .blocked
                    .iter()
                    .any(|e| e.id == card.id && e.generation == card.entry_generation)
            })
        {
            return Ok(false);
        }
        // An attack is one of the two rotations a marked-support fleet may always make.
        if self.marked_fleet_duty(card)? {
            return Ok(false);
        }
        if self.host_has_aftermath_flag(card, AftermathFlag::HostCannotAct)? {
            return Ok(false);
        }
        if definition.primary_type != CardType::Location || card.controller_seat != actor {
            return Ok(true);
        }
        let unrest = faction(&self.state, actor)?.unrest;
        for source in self.state.instances.values() {
            let threshold = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.forbid_own_location_rotation_at_unrest)
            });
            if let Some(threshold) = threshold
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && (unrest as f64) >= f64::from(threshold)
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.cannotDeclareAttack
    pub(crate) fn cannot_declare_attack(
        &self,
        card: &CardInstance,
        conflict: Option<&ConflictState>,
    ) -> EngineResult<bool> {
        // R1 p. 16: a location may only use its Military to oppose conflicts targeting it, and no
        // location's text lets it attack.
        if self.def(card)?.primary_type == CardType::Location {
            return Ok(true);
        }
        let controller = card.controller_seat.as_str();
        if let Some(conflict) = conflict
            && conflict.declaration_blanked_at_reveal != Some(true)
            && super::content::get_behavior(Some(&conflict.behavior_id))?
                .as_ref()
                .and_then(|b| b.conflict.as_ref())
                .is_some_and(|r| {
                    r.condition_conflict == Some(ConflictBehaviorConditionConflict::OutSky)
                })
            && controller != conflict.initiator_seat
            && conflict.target_faction_seat.as_deref() != Some(controller)
        {
            return Ok(true);
        }
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
        if !blanked
            && character.is_some_and(|c| {
                c.recovery_service == Some(CharacterBehaviorRecoveryService::NGrath)
            })
            && self
                .effective_bold_traits(card)?
                .iter()
                .any(|name| mercenary(name))
        {
            return Ok(true);
        }
        if conflict.is_some_and(|conflict| {
            self.state.favor_obligations.iter().flatten().any(|favor| {
                favor.recipient == controller && favor.conflict_id.as_deref() == Some(&conflict.id)
            })
        }) {
            return Ok(true);
        }
        let mut host_cannot_attack = false;
        let mut quarantined = false;
        // ts: Engine.liveHostEnhancements
        for source in self.reader().attached_cards(&card.id) {
            if source.attached_to.as_deref() != Some(card.id.as_str())
                || !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            if let Some(enhancement) = self.behavior(source)?.and_then(|b| b.enhancement.clone()) {
                host_cannot_attack |= enhancement.host_cannot_attack == Some(true);
                quarantined |= enhancement.attachment_policy
                    == Some(EnhancementBehaviorAttachmentPolicy::Quarantine);
            }
        }
        if host_cannot_attack
            || card.consultant_deployment.is_some()
            || quarantined
            || self.has_combat_restriction(card, CombatRestriction::NoAttack)
        {
            return Ok(true);
        }
        if let Some(conflict) = conflict
            && !blanked
            && fleet.is_some_and(|f| f.cannot_support_or_attack_influence_loss == Some(true))
            && self.conflict_can_lose_influence(conflict, &self.turn_order())?
        {
            return Ok(true);
        }
        let turn = self.state.turn;
        if let Some(conflict) = conflict {
            // Engine reads run without an effect recipient, so every source applies to the scope.
            if self
                .active_participation_effects()
                .any(|effect| effect.kind == ParticipationEffectKind::GlobalEntryBan)
            {
                return Ok(true);
            }
            if !self.participation_text_allows(card, conflict, false)? {
                return Ok(true);
            }
        }
        if self
                .state
                .cannot_attack_until_turn
                .is_some_and(|until| (turn as f64) <= until.0)
            || (!blanked
                && (character.is_some_and(|c| c.cannot_attack == Some(true))
                    || fleet.is_some_and(|f| f.cannot_attack == Some(true))))
            || self.host_has_aftermath_flag(card, AftermathFlag::HostCannotAttack)?
        {
            return Ok(true);
        }
        if self.def(card)?.primary_type == CardType::Fleet
            && let Some(leader) = self
                .state
                .instances
                .values()
                .find(|entry| led_fleet_ids(&self.state, entry).contains(&card.id.as_str()))
        {
            if self.host_has_aftermath_flag(leader, AftermathFlag::HostLedFleetsCannotAttack)? {
                return Ok(true);
            }
            if conflict.is_some_and(|conflict| conflict.initiator_seat == controller)
                && self.host_has_aftermath_flag(
                    leader,
                    AftermathFlag::HostLedFleetsBlockedInControllerInitiated,
                )?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.cannotBeAttacked, with an attacker
    // ts: Engine.factionAttackWardRaces, for one seat
    /// The races a rotated source still in play protects from attack on its controller's behalf.
    pub(super) fn faction_attack_ward_races(&self, seat: &str) -> EngineResult<Vec<&str>> {
        let mut races = Vec::new();
        for action in self.state.source_actions.iter().flatten() {
            let Some(race) = action.faction_attack_ward_race.as_deref().filter(|race| !race.is_empty()) else {
                continue;
            };
            if action.canceled || action.stopped == Some(true) {
                continue;
            }
            let Some(source) = self.state.instances.get(&action.source_id) else { continue };
            if source.controller_seat != seat
                || source.uncontrolled_global == Some(true)
                || !self.in_play(source)
                || !source.rotated
                || action.generation != source.entry_generation
                || action.rotation_sequence != source.rotation_sequence
                || self.host_text_blanked(source)?
            {
                continue;
            }
            races.push(race);
        }
        Ok(races)
    }

    pub(crate) fn cannot_be_attacked(
        &self,
        card: &CardInstance,
        attacker: Option<&CardInstance>,
        conflict: Option<&ConflictState>,
    ) -> EngineResult<bool> {
        let turn = self.state.turn;
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
        if !blanked
            && character
                .is_some_and(|c| c.foreign_action == Some(CharacterBehaviorForeignAction::Draal))
            && !self.state.attack_history.iter().flatten().any(|attack| {
                attack.attacker_id == card.id
                    && attack.attacker_generation == card.entry_generation
                    && attack.turn == turn
            })
        {
            return Ok(true);
        }
        let attacker_definition = attacker.map(|attacker| self.def(attacker)).transpose()?;
        let attacker_character = attacker_definition
            .as_ref()
            .is_some_and(|definition| definition.primary_type == CardType::Character);
        if let Some(attacker) = attacker
            && attacker_character
            && !blanked
            && character.is_some_and(|c| c.entry_promotion_president == Some(true))
            && (self.mark_total(attacker, MarkName::Shadow)? > 0.0
                || self.mark_total(attacker, MarkName::Vorlon)? > 0.0)
        {
            return Ok(true);
        }
        if let (Some(attacker), Some(attacker_definition)) = (attacker, attacker_definition.as_ref())
            && attacker_character
                && self.response_kind(Some(card))? == Some(ResponseCardPolicy::Ivanova)
                && !blanked
                && (self
                    .reader()
                    .effective_loyalties(attacker, attacker_definition)?
                    .iter()
                    .any(|race| matches!(race.as_deref(), Some("Human" | "Drakh")))
                    || self.has_character_trait(Some(attacker), attacker_definition, "Ranger")?)
            {
                return Ok(true);
            }
        if let Some(conflict) = conflict
            && self.response_tactical_target(card, conflict)?
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        let race = faction(&self.state, &card.controller_seat)?.race.clone();
        if definition.primary_type == CardType::Fleet
            && self.loyal_to(card, Some(&race))?
            && definition
                .printed_abilities
                .military
                .is_some_and(|military| military <= 3)
        {
            for leader in self.state.instances.values() {
                if led_fleet_ids(&self.state, leader).contains(&card.id.as_str())
                    && !leader.neutralized
                    && !self.host_text_blanked(leader)?
                    && self.behavior(leader)?.is_some_and(|b| {
                        b.character.as_ref().is_some_and(|c| {
                            c.condition_character == Some(CharacterBehaviorConditionCharacter::Trace)
                        })
                    })
                {
                    return Ok(true);
                }
            }
        }
        // A Neutral teep supporting a psi conflict is protected by another live supporter.
        if definition.primary_type == CardType::Character
            && self.loyal_to(card, Some("Neutral"))?
            && self.is_teep(card)?
        {
            for other in &self.state.conflicts {
                if !matches!(other.status, ConflictStateStatus::Initiated | ConflictStateStatus::Resolved)
                    || other.r#type != "psi"
                    || !other.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.role == CommitmentRole::Support
                            && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    })
                {
                    continue;
                }
                for entry in &other.commitments {
                    let Some(source) = self.state.instances.get(&entry.instance_id) else { continue };
                    if source.id != card.id
                        && self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character.as_ref().is_some_and(|c| c.protect_neutral_psi_supporters == Some(true))
                        })
                        && entry.role == CommitmentRole::Support
                        && entry.entry_generation.is_none_or(|generation| generation == source.entry_generation)
                        && action_active(&self.state, entry.card_action_id.as_deref())
                    {
                        return Ok(true);
                    }
                }
            }
        }
        if definition.primary_type == CardType::Character {
            let wards = self.faction_attack_ward_races(&card.controller_seat)?;
            if !wards.is_empty()
                && self
                    .reader()
                    .effective_loyalties(card, definition.as_ref())?
                    .iter()
                    .any(|race| race.as_deref().is_some_and(|race| wards.contains(&race)))
            {
                return Ok(true);
            }
        }
        if let (Some(attacker), Some(attacker_definition)) = (attacker, attacker_definition.as_ref())
            && self.war_fleet_attack_entry(card)?
                && (attacker_definition.primary_type != CardType::Fleet
                    || !self
                        .war_enemy_seats(&attacker.controller_seat)
                        .contains(&card.controller_seat.as_str()))
            {
                return Ok(true);
            }
        if let Some(attacker) = attacker
            && definition.primary_type == CardType::Character
        {
            for source in self.reader().attached_cards(&attacker.id) {
                if source.converted_card_type.is_some_and(|kind| {
                    serde_json::to_value(kind).is_ok_and(|kind| kind == "enhancement")
                }) && source.controller_seat == card.controller_seat
                    && self.in_play(source)
                    && self.behavior(source)?.is_some_and(|b| {
                        b.enhancement.as_ref().is_some_and(|e| {
                            e.host_cannot_attack_controller_characters == Some(true)
                        })
                    })
                    && !self.host_text_blanked(source)?
                {
                    return Ok(true);
                }
            }
            if attacker.combat_restrictions.iter().flatten().any(|effect| {
                effect.kind == CombatRestriction::NoAttacksOnActorCharacters
                    && effect.protected_seat.as_deref() == Some(card.controller_seat.as_str())
                    && effect.generation == attacker.entry_generation
                    && effect.until_turn >= turn
                    && action_active(&self.state, effect.card_action_id.as_deref())
            }) {
                return Ok(true);
            }
        }
        if let Some(attacker) = attacker
            && self.behavior(attacker)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.cannot_attack_psi_corps == Some(true))
            }) && !self.host_text_blanked(attacker)?
            && self.instance_psi_corps(card)?
        {
            return Ok(true);
        }
        if !blanked {
            if fleet.is_some_and(|f| f.cannot_be_attacked == Some(true)) {
                return Ok(true);
            }
            if fleet.is_some_and(|f| {
                f.same_side_fleet_aura
                    .as_ref()
                    .is_some_and(|aura| aura.protect_source)
            }) && !self.reader().same_side_fleet_peers(card)?.is_empty()
            {
                return Ok(true);
            }
            if let Some(needed) = character
                .and_then(|c| c.only_attacked_by_trait.as_deref())
                .filter(|needed| !needed.is_empty())
            {
                let attacker_has_trait = if let (Some(attacker), Some(definition)) =
                    (attacker, attacker_definition.as_ref())
                {
                    self.has_character_trait(Some(attacker), definition, needed)?
                } else {
                    false
                };
                if !attacker_has_trait {
                    return Ok(true);
                }
            }
        }
        if card.cannot_be_attacked_until_eot == Some(true)
            || self.has_combat_restriction(card, CombatRestriction::NoBeingAttacked)
        {
            return Ok(true);
        }
        if self
            .active_host_enhancements(card)?
            .iter()
            .any(|e| e.host_cannot_be_attacked_except_psi_participation == Some(true))
            && !self.state.conflicts.iter().any(|other| {
                matches!(
                    other.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                ) && other.r#type == "psi"
                    && other
                        .commitments
                        .iter()
                        .any(|entry| entry.instance_id == card.id)
            })
        {
            return Ok(true);
        }
        Ok(!blanked && character.is_some_and(|c| c.cannot_be_attacked == Some(true)))
    }

    // ts: Engine.warFleetAttackEntries
    /// Each committed card's ID and entry.
    pub(super) fn war_fleet_attack_entries(&self) -> EngineResult<Vec<(&str, Option<i64>)>> {
        let mut entries = Vec::new();
        for conflict in &self.state.conflicts {
            if !matches!(
                conflict.status,
                ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
            ) || conflict.declaration_blanked_at_reveal == Some(true)
            {
                continue;
            }
            let printed = super::content::get_behavior(Some(&conflict.behavior_id))?;
            if printed
                .as_ref()
                .and_then(|b| b.conflict.as_ref())
                .is_some_and(|r| r.attacks_only_by_war_fleets == Some(true))
            {
                entries.extend(conflict.commitments.iter()
                    .filter(|entry| action_active(&self.state, entry.card_action_id.as_deref()))
                    .map(|entry| (entry.instance_id.as_str(), entry.entry_generation)));
            }
        }
        Ok(entries)
    }

    fn war_fleet_attack_entry(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.war_fleet_attack_entries()?.into_iter()
            .any(|(id, generation)| id == card.id && same_entry(generation, card.entry_generation)))
    }

    // ts: Engine.shareLoyalty, cardsShareLoyalty (stats.ts)
    pub(crate) fn share_loyalty(&self, left: &CardInstance, right: &CardInstance) -> EngineResult<bool> {
        let reader = self.reader();
        let first = reader.effective_loyalties(left, self.def(left)?.as_ref())?;
        let second = reader.effective_loyalties(right, self.def(right)?.as_ref())?;
        Ok(second.iter().any(|race| first.contains(race)))
    }

    // ts: Engine.hasCombatRestriction
    pub(crate) fn has_combat_restriction(&self, card: &CardInstance, kind: CombatRestriction) -> bool {
        card.combat_restrictions.iter().flatten().any(|effect| {
            effect.kind == kind
                && effect.generation == card.entry_generation
                && effect.until_turn >= self.state.turn
                && action_active(&self.state, effect.card_action_id.as_deref())
        })
    }

    // ts: Engine.responseTacticalTarget
    pub(crate) fn response_tactical_target(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        Ok(self.def(card)?.primary_type == CardType::Fleet
            && conflict.status == ConflictStateStatus::Initiated
            && conflict.response_tactical_error == Some(true)
            && conflict.commitments.iter().any(|entry| {
                entry.instance_id == card.id
                    && entry.role == CommitmentRole::Support
                    && same_entry(entry.entry_generation, card.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            }))
    }

    // ts: Engine.diplomaticAttackBanned
    pub(crate) fn diplomatic_attack_banned(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let (Some(left), Some(right)) = (self.race(attacker)?, self.race(target)?) else {
            return Ok(false);
        };
        if left.is_empty() || right.is_empty() {
            return Ok(false);
        }
        let types = [
            self.def(attacker)?.primary_type,
            self.def(target)?.primary_type,
        ];
        // ts: Engine.neutralityBetweenRaces
        let neutral = self.state.relations.iter().any(|relation| {
            relation.kind == "neutrality"
                && relation.treaty.as_ref().is_some_and(|treaty| {
                    // ts: Engine.racePair
                    left != right
                        && treaty.races.len() == 2
                        && treaty.races.contains(&left)
                        && treaty.races.contains(&right)
                })
                && self.reader().diplomatic_state_active(relation)
        });
        if neutral
            && types
                .iter()
                .all(|kind| matches!(kind, CardType::Character | CardType::Fleet))
        {
            return Ok(true);
        }
        Ok(types.iter().all(|kind| *kind == CardType::Fleet)
            && self.non_aggression_between_races(&left, &right))
    }

    // ts: Engine.highestTraitParticipant
    pub(crate) fn highest_trait_participant(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
        {
            return Ok(false);
        }
        let behavior = self.conflict_behavior_for(conflict, card)?;
        let Some(traits) = behavior
            .as_ref()
            .and_then(|b| b.conflict.as_ref())
            .and_then(|c| c.highest_trait_participation.as_ref())
        else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        if definition.primary_type != CardType::Character {
            return Ok(false);
        }
        for name in traits {
            if self.has_character_trait(Some(card), &definition, name)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.attackEffectiveAbilities
    pub(crate) fn attack_effective_abilities(
        &self,
        target: &CardInstance,
        conflict: &ConflictState,
        attacker: &CardInstance,
    ) -> EngineResult<Vec<AbilityName>> {
        let printed = super::content::get_behavior(Some(&conflict.behavior_id))?;
        let starfire = conflict.declaration_blanked_at_reveal != Some(true)
            && printed.as_ref().and_then(|b| b.conflict.as_ref()).is_some_and(|r| {
                r.faction_service == Some(crate::model::ConflictBehaviorFactionService::Starfire)
            });
        if starfire {
            let mut abilities = Vec::new();
            for entry in &conflict.commitments {
                if entry.instance_id != target.id
                    || entry.role == CommitmentRole::Leader
                    || !same_entry(entry.entry_generation, target.entry_generation)
                    || (entry.as_ability == AbilityName::Diplomacy
                        && !self.loyal_to(attacker, Some("Minbari"))?)
                    || abilities.contains(&entry.as_ability)
                {
                    continue;
                }
                abilities.push(entry.as_ability);
            }
            return Ok(abilities);
        }
        let Some(entry) = conflict.commitments.iter().find(|entry| {
            entry.instance_id == target.id
                && entry.role != CommitmentRole::Leader
                && same_entry(entry.entry_generation, target.entry_generation)
        }) else {
            return Ok(Vec::new());
        };
        let definition = self.def(target)?;
        if !self.host_text_blanked(attacker)?
            && self.behavior(attacker)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.character_policy == Some(CharacterBehaviorCharacterPolicy::Edgars)
                })
            })
            && definition.primary_type == CardType::Character
            && self
                .reader()
                .pre_damage_ability(target, &definition, AbilityName::Psi, &[])?
                > 0.0
        {
            let mut abilities = vec![entry.as_ability];
            if entry.as_ability != AbilityName::Intrigue {
                abilities.push(AbilityName::Intrigue);
            }
            return Ok(abilities);
        }
        if conflict.r#type == "military"
            && entry.role == CommitmentRole::Oppose
            && entry.source_ability == AbilityName::Psi
            && entry.as_ability == AbilityName::Psi
            && !self.host_text_blanked(target)?
            && self.behavior(target)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.opposing_military_with_psi == Some(true))
            })
        {
            return Ok(vec![AbilityName::Psi, AbilityName::Leadership]);
        }
        Ok(vec![entry.as_ability])
    }

    fn attack_ability_available(
        &self,
        card: &CardInstance,
        effective: AbilityName,
        opponent: &CardInstance,
    ) -> EngineResult<bool> {
        Ok(!self
            .attack_use_sources(card, effective, opponent)?
            .is_empty())
    }

    // ts: Engine.abilityUseSources, for an attack
    pub(crate) fn attack_use_sources(
        &self,
        card: &CardInstance,
        effective: AbilityName,
        opponent: &CardInstance,
    ) -> EngineResult<Vec<AbilityName>> {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let opponent_definition = self.def(opponent)?;
        // ts: Engine.combatConversion
        let combat = match character
            .filter(|_| !blanked)
            .and_then(|c| c.combat_conversion_against_teep.as_ref())
        {
            Some(spec)
                if opponent_definition.primary_type == CardType::Character
                    && self.reader().pre_damage_ability(
                        opponent,
                        &opponent_definition,
                        AbilityName::Psi,
                        &[],
                    )? > 0.0 =>
            {
                Some((spec.source, spec.r#as))
            }
            _ => None,
        };
        let drivers = opponent_definition.primary_type == CardType::Location
            && self
                .active_host_enhancements(card)?
                .iter()
                .any(|e| e.fleet_policy == Some(EnhancementBehaviorFleetPolicy::MassDrivers));
        // Mass Drivers count the attack before it is declared, on a copy of the state.
        let preview = if drivers {
            let mut state = (*self.state).clone();
            state.attack_context = Some(super::helpers::literal(serde_json::json!({
                "attackerId": card.id, "targetId": opponent.id, "conflictId": "preview",
            }))?);
            Some(state)
        } else {
            None
        };
        let protected = self.reader().implants_psi_protected(opponent)?;
        let no_psi = self.has_combat_restriction(opponent, CombatRestriction::NoPsiAttacks);
        if effective == AbilityName::Psi && (protected || no_psi) {
            return Ok(Vec::new());
        }
        let mut sources = vec![effective];
        sources.extend(self.conversion_sources(card, effective)?);
        if !blanked
            && character.is_some_and(|c| {
                c.snapshot_half_psi == Some(true)
                    && c.use_half_ability_as
                        .as_ref()
                        .is_some_and(|half| half.r#as.contains(&effective))
            })
        {
            sources.push(AbilityName::Psi);
        }
        if let Some((source, counts_as)) = combat
            && counts_as == effective
        {
            sources.push(source);
        }
        let definition = self.def(card)?;
        let mut usable = Vec::new();
        for source in sources {
            if usable.contains(&source) {
                continue;
            }
            if source == AbilityName::Psi
                && (protected || no_psi || self.reader().opposing_implants_psi_ward(card)?)
            {
                continue;
            }
            if !self.attack_ability_use_allowed(card, source, effective)? {
                continue;
            }
            let value = match &preview {
                Some(state) => self.reader_of(state).current_ability(card, &definition, source)?,
                None => self.reader().current_ability(card, &definition, source)?,
            };
            if value > 0.0 {
                usable.push(source);
            }
        }
        Ok(usable)
    }

    // ts: Engine.abilityUseSources, for an attack that names no opponent
    pub(crate) fn unopposed_attack_sources(
        &self,
        card: &CardInstance,
        effective: AbilityName,
    ) -> EngineResult<Vec<AbilityName>> {
        let mut sources = vec![effective];
        sources.extend(self.conversion_sources(card, effective)?);
        if !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.snapshot_half_psi == Some(true)
                        && c.use_half_ability_as
                            .as_ref()
                            .is_some_and(|half| half.r#as.contains(&effective))
                })
            })
        {
            sources.push(AbilityName::Psi);
        }
        let definition = self.def(card)?;
        let mut usable = Vec::new();
        for source in sources {
            if !usable.contains(&source)
                && self.attack_ability_use_allowed(card, source, effective)?
                && self.reader().current_ability(card, &definition, source)? > 0.0
            {
                usable.push(source);
            }
        }
        Ok(usable)
    }

    // ts: Engine.abilityUseAllowed, for an attack, which names no conflict
    pub(super) fn attack_ability_use_allowed(
        &self,
        card: &CardInstance,
        source: AbilityName,
        effective: AbilityName,
    ) -> EngineResult<bool> {
        let generation = card.entry_generation;
        if card.converted_card_type.is_some_and(|kind| {
            serde_json::to_value(kind).is_ok_and(|kind| kind == "enhancement")
        }) && (card
            .entry_promotion_rumor
            .as_ref()
            .is_some_and(|rumor| rumor.generation == generation)
            || card
                .leaders_world_hive
                .as_ref()
                .is_some_and(|hive| hive.generation == generation))
        {
            return Ok(false);
        }
        if self.host_text_blanked(card)? {
            return Ok(true);
        }
        Ok(self
            .behavior(card)?
            .and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.ability_use_only_to_oppose.clone())
            })
            .is_none_or(|restriction| {
                source != restriction.ability && effective != restriction.ability
            }))
    }
}
