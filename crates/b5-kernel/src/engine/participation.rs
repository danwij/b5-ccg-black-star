//! Participation: `participationOptions`, `canParticipate` and the ability-use checks they need
//! (gameplay spine, milestone 3).
//!
//! The general path is translated: a character, fleet or location joining an ordinary conflict by
//! its own or an alternate ability, with the printed restrictions of characters and fleets, the
//! conflict's printed trait and race restrictions, attached aftermath restrictions and rotation
//! rules. Of the special conflicts, search conflicts, the racial fleet skirmish and continuity
//! conflicts (other than a sustained psi attack) are translated, with the ISA president's
//! admission (milestone 11). Other card-specific mechanisms stay sound guards: each returns
//! `Unsupported` whenever a source of that mechanism is present at all, which is stricter than
//! TypeScript, never looser.
//!
//! The TypeScript engine's `participationGrant` lives in `participation_grant.rs`; the read-scope
//! caches only memoize, so these translations compute directly.

use super::content::BehaviorCow;
use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{action_active, faction},
    sponsor_sources::AftermathFlag,
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, ActionGrantKind, CardInstance, CardType, Commitment, CommitmentRole, FleetBehaviorUnitedFleet,
    ConflictBehavior, ConflictBehaviorSearchOutcome, ConflictModifierKind, ConflictState, ConflictStateStatus, ContinuityCardPolicy,
    EnhancementBehaviorAttachmentPolicy, MarkName, NativeCharacterActionKind,
    ParticipationEffectKind, ResponseCardPolicy, ShadowOrVorlon, SupportOrOppose, TurnRuleKind,
    ZoneName,
};
use serde_json::{Value, json};

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

// ts: ABILITIES (stats.ts)
pub(crate) const ABILITIES: [AbilityName; 5] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Military,
    AbilityName::Leadership,
];

pub(crate) fn ability_text(ability: AbilityName) -> &'static str {
    match ability {
        AbilityName::Diplomacy => "diplomacy",
        AbilityName::Intrigue => "intrigue",
        AbilityName::Psi => "psi",
        AbilityName::Military => "military",
        AbilityName::Leadership => "leadership",
    }
}

pub(crate) fn ability_named(text: &str) -> Option<AbilityName> {
    ABILITIES
        .into_iter()
        .find(|ability| ability_text(*ability) == text)
}

pub(crate) fn role_text(role: SupportOrOppose) -> &'static str {
    match role {
        SupportOrOppose::Support => "support",
        SupportOrOppose::Oppose => "oppose",
    }
}

/// A JavaScript number as the JSON the state holds: integers without a fraction.
pub(crate) fn number(value: f64) -> EngineResult<Value> {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "an integral value inside the safe-integer range converts exactly"
        )]
        let integer = value as i64;
        return Ok(Value::from(integer));
    }
    serde_json::Number::from_f64(value)
        .map(Value::Number)
        .ok_or_else(|| EngineError::Unrepresentable("a participation number".to_owned()))
}

/// `participationAbility`'s answer: the ability used, what it counts as, and whether it is halved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Chosen {
    pub(crate) source: AbilityName,
    pub(crate) counts_as: AbilityName,
    pub(crate) half: bool,
    /// The Visions in Time highest-ability option: its contribution doubles at resolution.
    pub(crate) highest: bool,
}

impl Chosen {
    fn plain(ability: AbilityName) -> Self {
        Self {
            source: ability,
            counts_as: ability,
            half: false,
            highest: false,
        }
    }
}

// ts: getBehavior(conflict.behaviorId)
pub(crate) fn printed_conflict(
    conflict: &ConflictState,
) -> EngineResult<Option<BehaviorCow>> {
    super::content::get_behavior(Some(&conflict.behavior_id))
}

pub(crate) fn conflict_part(
    behavior: &Option<BehaviorCow>,
) -> Option<&ConflictBehavior> {
    behavior.as_ref().and_then(|b| b.conflict.as_deref())
}

impl Engine {
    // ts: Engine.conflictParticipationUnrestricted
    pub(crate) fn conflict_participation_unrestricted(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let behavior = printed_conflict(conflict)?;
        let Some(effect) = conflict_part(&behavior) else {
            return Ok(false);
        };
        Ok(!effect
            .support_only_trait
            .as_deref()
            .is_some_and(|trait_name| !trait_name.is_empty())
            && !effect
                .participant_any_traits
                .as_ref()
                .is_some_and(|traits| !traits.is_empty())
            && !effect
                .participation_require_bold_trait
                .as_deref()
                .is_some_and(|trait_name| !trait_name.is_empty())
            && effect.participation_require_actor_race_fleets != Some(true)
            && effect.oppose_only_target_race != Some(true)
            && effect.single_highest_participation != Some(true)
            && effect.participation_require_initiator_race != Some(true)
            && effect.original_race_characters_only != Some(true)
            && effect.attacks_only_by_war_fleets != Some(true)
            && effect.racial_fleet_skirmish != Some(true)
            && effect.limited_strike != Some(true))
    }

    /// "Can only participate in conflicts targeting you": true when this card may not become a
    /// participant in `conflict` by supporting, opposing or attacking (R1 p. 21: an attacker must
    /// be eligible to become a participant).
    pub(super) fn home_defense_blocks(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if self.host_text_blanked(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let Some(fleet) = behavior.as_ref().and_then(|b| b.fleet.as_deref()) else {
            return Ok(false);
        };
        if !truthy(fleet.home_defense_only) {
            return Ok(false);
        }
        if truthy(fleet.home_defense_unless_at_war) && self.at_war(&card.controller_seat) {
            return Ok(false);
        }
        let conflict_behavior = self.conflict_behavior_for(conflict, card)?;
        let onslaught = card.controller_seat != conflict.initiator_seat
            && !truthy(conflict.declaration_blanked_at_reveal)
            && conflict_part(&conflict_behavior).is_some_and(|r| {
                r.continuity_policy == Some(ContinuityCardPolicy::OnslaughtConflict)
            });
        if onslaught
            || self
                .active_host_enhancements(card)?
                .iter()
                .any(|effect| truthy(effect.lift_home_defense_restriction))
        {
            return Ok(false);
        }
        Ok(!self.conflict_targets_controller(conflict, &card.controller_seat)?)
    }

    /// The limits on joining a conflict at all, whatever the role: true when `card` may not
    /// support, oppose or attack in it (R1 p. 21: an attacker must be eligible to become a
    /// participant). Card text such as "cannot participate in any conflict" (Lamentations),
    /// "... initiated by his controller" (Pariah), Warleader's Fleet, home defense, a leader lent
    /// through Officer Exchange, and the conflict's own limits ("Only Rangers may participate",
    /// With an Iron Fist).
    pub(super) fn participation_limits_block(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        ignore_race: bool,
    ) -> EngineResult<bool> {
        if self.host_has_aftermath_flag(card, AftermathFlag::HostCannotParticipate)?
            || (conflict.initiator_seat == card.controller_seat
                && self.host_has_aftermath_flag(
                    card,
                    AftermathFlag::HostCannotParticipateInControllerInitiated,
                )?)
            || self.home_defense_blocks(card, conflict)?
            || (self.def(card)?.primary_type == CardType::Fleet
                && self.warleader_ready_lock_blocks(card)?)
        {
            return Ok(true);
        }
        // A character lent through Officer Exchange must itself be able to join (as leader).
        if self.def(card)?.primary_type == CardType::Fleet {
            for leader in leaders_for_fleet(&self.state, &card.id) {
                if leader.controller_seat != card.controller_seat
                    && self.officer_exchange_between(&leader.controller_seat, &card.controller_seat)?
                    && !self.participation_text_allows(leader, conflict, true)?
                {
                    return Ok(true);
                }
            }
        }
        let conflict_behavior = self.conflict_behavior_for(conflict, card)?;
        let rule = conflict_part(&conflict_behavior);
        if let Some(needed) = rule
            .and_then(|r| r.participation_require_bold_trait.as_deref())
            .filter(|t| !t.is_empty())
        {
            let needed = needed.to_lowercase();
            if !self
                .effective_bold_traits(card)?
                .iter()
                .any(|t| t.to_lowercase().contains(&needed))
            {
                return Ok(true);
            }
        }
        if rule.is_some_and(|r| truthy(r.participation_require_actor_race_fleets)) {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Fleet {
                return Ok(true);
            }
            let race = &faction(&self.state, &conflict.initiator_seat)?.race;
            if !ignore_race && definition.printed_race.as_deref() != Some(race.as_str()) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Effects that let a card join a conflict whatever its race limits say.
    pub(super) fn participation_ignores_race(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        Ok(self.master_permission(card, conflict)? || self.mobilization_president(card, conflict)?
            || self.ongoing_mothership_grant(card, conflict)? || self.grant_ignores_race()
            || self.allow_modifier_admits(conflict, &card.controller_seat))
    }

    pub(super) fn council_entry_banned(&self) -> bool {
        self.active_participation_effects()
            .any(|effect| effect.kind == ParticipationEffectKind::GlobalEntryBan)
    }

    pub(super) fn ongoing_mothership_grant(&self, card: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Fleet
            || !self.state.ongoing_admissions.iter().flatten().any(|entry| {
                entry.turn == self.state.turn && entry.target_id == card.id && entry.generation == card.entry_generation
                    && action_active(&self.state,Some(entry.action_id.as_str()))
            })
        {
            return Ok(false);
        }
        if self.ability_use_allowed(card,AbilityName::Military,SupportOrOppose::Support,conflict,AbilityName::Military)?
            || self.ability_use_allowed(card,AbilityName::Military,SupportOrOppose::Oppose,conflict,AbilityName::Military)?
        {
            return Ok(true);
        }
        let printed = printed_conflict(conflict)?;
        if !truthy(conflict.declaration_blanked_at_reveal)
            && conflict_part(&printed).is_some_and(|rule| truthy(rule.pawn_conflict))
        {
            return Ok(false);
        }
        Ok(self.participation_fee_affordable(card, conflict)?
            && self.attack_ability_use_allowed(card,AbilityName::Military,AbilityName::Military)?)
    }

    // ts: Engine.participationOptions, with labels
    /// The participation offers of one initiated conflict, each with its performing card.
    pub fn participation_options(
        &self,
        actor: &str,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<(Value, String)>> {
        let _reads = self.share_reads();
        super::repeat_probe::probed!("participation_options", self.probe_point(), (actor, &conflict.id, super::repeat_probe::address(conflict)), super::repeat_probe::out_debug, {
        let mut options = Vec::new();
        if conflict.status != ConflictStateStatus::Initiated {
            return Ok(options);
        }
        let turn = self.state.turn;
        for card in self.character_action_sources(actor, None)? {
            if !matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support)
                || self.character_action_rotated(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(turn)
            {
                continue;
            }
            for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
                if role == SupportOrOppose::Oppose && conflict.multi_side {
                    continue;
                }
                if !self.can_participate(card, conflict, role, actor)? {
                    continue;
                }
                let mut option = serde_json::Map::new();
                option.insert(
                    "id".to_owned(),
                    json!(format!("{}:{}:{}", role_text(role), card.id, conflict.id)),
                );
                option.insert("conflictId".to_owned(), json!(conflict.id));
                let concealed = self
                    .state
                    .instances
                    .values()
                    .any(|other| other.face_down && self.in_play(other));
                if !concealed {
                    let strength =
                        self.eligible_public_participation_strength(card, conflict, role)?;
                    option.insert("participationStrength".to_owned(), number(strength)?);
                }
                option.insert(
                    "label".to_owned(),
                    json!(self.participation_label(card, conflict, role)?),
                );
                options.push((Value::Object(option), card.id.clone()));
            }
        }
        Ok(options)
        })
    }

    // ts: Engine.futilityParticipationCost
    /// Each live attached Futility contributes the participant's current value in this ability.
    pub(crate) fn futility_participation_cost(
        &self,
        card: &CardInstance,
        ability: AbilityName,
    ) -> EngineResult<f64> {
        let mut count = 0.0;
        for source in self.reader().attached_cards(&card.id) {
            if source.attached_to.as_deref() != Some(card.id.as_str())
                || !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            if self.behavior(source)?.is_some_and(|behavior| {
                behavior.aftermath.as_deref().is_some_and(|aftermath| {
                    aftermath.recovery_constraint
                        == Some(crate::model::AftermathBehaviorRecoveryConstraint::Futility)
                })
            }) {
                count += 1.0;
            }
        }
        if count == 0.0 {
            return Ok(0.0);
        }
        let definition = self.def(card)?;
        Ok(count * self.reader().current_ability(card, &definition, ability)?)
    }

    // ts: Engine.canParticipate, without an override ability
    pub(crate) fn can_participate(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        rotation_payer: &str,
    ) -> EngineResult<bool> {
        self.can_participate_with(card, conflict, role, rotation_payer, None)
    }

    // ts: Engine.canParticipate
    pub(crate) fn can_participate_with(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        rotation_payer: &str,
        override_ability: Option<(AbilityName, AbilityName)>,
    ) -> EngineResult<bool> {
        self.with_character_action_quote(rotation_payer, &card.id, NativeCharacterActionKind::Participate, |engine| {
            if !engine.messiah_action_allowed(
                card,
                NativeCharacterActionKind::Participate,
                Some(&conflict.id),
            )? {
                return Ok(false);
            }
            engine.as_effect_recipient(card, || {
                engine.participation_offer_for_recipient(card, conflict, role, rotation_payer, override_ability)
            })
        })
    }

    // ts: Engine.participationOfferForRecipient
    fn participation_offer_for_recipient(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        rotation_payer: &str,
        override_ability: Option<(AbilityName, AbilityName)>,
    ) -> EngineResult<bool> {
        // A supply-only character does not enter, so calculateParticipation answers for it before the entry ban.
        if unstuck_placeholder(Some(card)) || self.council_entry_banned() && !self.supply_only(card)? {
            return Ok(false);
        }
        let turn = self.state.turn;
        if card.reaction_oppose_only.iter().flatten().any(|grant| {
            grant.turn == turn
                && (role != SupportOrOppose::Oppose || grant.conflict_id != conflict.id)
        }) {
            return Ok(false);
        }
        if self.response_participation_blocked(card, conflict, role)? {
            return Ok(false);
        }
        // N'Grath, a Mercenary, joins only through the mercenary substep's grant of its controller.
        if self.behavior(card)?.is_some_and(|b| {
            b.character.as_deref().is_some_and(|c| {
                c.recovery_service == Some(crate::model::CharacterBehaviorRecoveryService::NGrath)
            })
        }) && !self.host_text_blanked(card)?
            && self.effective_bold_traits(card)?.iter()
                .any(|name| name.eq_ignore_ascii_case("Mercenary") || name.eq_ignore_ascii_case("Mercenary."))
            && (self.state.substep != "mercenary"
                || self.participation_grant().is_none_or(|grant| grant.owner_seat != card.controller_seat))
        {
            return Ok(false);
        }
        // `favorRestricted(participationAdmissionSeat(card), conflict)`
        let admission = self.participation_admission_seat(card)?;
        if role == SupportOrOppose::Oppose
            && self
                .state
                .favor_obligations
                .iter()
                .flatten()
                .any(|grant| {
                    grant.recipient == admission
                        && grant.conflict_id.as_deref() == Some(conflict.id.as_str())
                })
        {
            return Ok(false);
        }
        if role == SupportOrOppose::Support
            && !truthy(conflict.declaration_blanked_at_reveal)
            && let Some(behavior) = self.conflict_behavior_for(conflict, card)?
            && let Some(rule) = behavior.conflict.as_deref()
            && let Some(needed) = rule.support_only_trait.as_deref().filter(|t| !t.is_empty())
        {
            let character_only = truthy(rule.support_only_characters)
                && self.def(card)?.primary_type != CardType::Character;
            let needed = needed.to_lowercase();
            if character_only
                || !self.effective_bold_traits(card)?.iter().any(|t| {
                    t.strip_suffix('.').unwrap_or(t).to_lowercase() == needed
                })
            {
                return Ok(false);
            }
        }
        if role == SupportOrOppose::Oppose && conflict.multi_side {
            return Ok(false);
        }
        if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            || conflict.status != ConflictStateStatus::Initiated
        {
            return Ok(false);
        }
        if self.def(card)?.primary_type == CardType::Fleet
            && (self.loyal_to(card, Some("Shadow"))? || self.loyal_to(card, Some("Vorlon"))?)
            && self.united_fleet_blocks_elder(conflict)?
        {
            return Ok(false);
        }
        if override_ability.is_none()
            && (self.character_action_rotated(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(turn))
        {
            return Ok(false);
        }
        self.calculate_participation(card, conflict, role, rotation_payer, override_ability)
    }

    // ts: Engine.unitedFleetBlocksElder
    fn united_fleet_blocks_elder(&self, conflict: &ConflictState) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.neutralized
                && !self.host_text_blanked(card)?
                && self.united_fleet(card)?
                    == Some(FleetBehaviorUnitedFleet::BlockElderParticipation)
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && matches!(
                            entry.role,
                            CommitmentRole::Support | CommitmentRole::Oppose
                        )
                        && action_active(
                            &self.state,
                            entry.card_action_id.as_deref(),
                        )
                        && entry
                            .entry_generation
                            .is_none_or(|g| g == card.entry_generation)
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The card's printed United Fleet ability.
    pub(crate) fn united_fleet(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<FleetBehaviorUnitedFleet>> {
        Ok(self
            .behavior(card)?
            .and_then(|b| b.fleet.as_deref().and_then(|f| f.united_fleet)))
    }

    // ts: Engine.responseParticipationBlocked
    fn response_participation_blocked(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Fleet {
            return Ok(false);
        }
        if truthy(conflict.response_tactical_error) && role == SupportOrOppose::Oppose {
            return Ok(true);
        }
        if !truthy(conflict.response_confrontation) {
            return Ok(false);
        }
        let other = match role {
            SupportOrOppose::Support => CommitmentRole::Oppose,
            SupportOrOppose::Oppose => CommitmentRole::Support,
        };
        for entry in conflict.commitments.iter().filter(|e| e.role == other) {
            if let Some(fleet) = self.state.instances.get(&entry.instance_id)
                && self.def(fleet)?.primary_type == CardType::Fleet
                && self.in_play(fleet)
                && !fleet.neutralized
                && entry
                    .entry_generation
                    .is_none_or(|generation| fleet.entry_generation == generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.conflictBehaviorFor
    /// The conflict's behavior, unless its source card's effects do not apply to `recipient`.
    pub(crate) fn conflict_behavior_for(
        &self,
        conflict: &ConflictState,
        recipient: &CardInstance,
    ) -> EngineResult<Option<BehaviorCow>> {
        let source_id = match conflict.card_instance_id.as_deref().filter(|id| !id.is_empty()) {
            Some(id) => Some(id),
            None => conflict
                .generated_source
                .as_ref()
                .and_then(|source| source.entry.as_ref())
                .map(|entry| entry.id.as_str()),
        };
        if let Some(source) = source_id.and_then(|id| self.state.instances.get(id))
            && !self.effect_source_applies(source, recipient, Some(&conflict.initiator_seat), &[])?
        {
            return Ok(None);
        }
        printed_conflict(conflict)
    }

    // ts: Engine.supplyOnly
    pub(crate) fn supply_only(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.def(card)?.primary_type == CardType::Character
            && self.active_participation_effects().any(|effect| {
                effect.kind == ParticipationEffectKind::SupplyOnly
                    && effect.target_id.as_deref() == Some(card.id.as_str())
                    && effect.generation == Some(card.entry_generation)
            }))
    }

    /// `calculateParticipation` for a supply-only character: it supplies strength without joining.
    fn supply_only_participation(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        rotation_payer: &str,
    ) -> EngineResult<bool> {
        let options = self.contextual_participation_options(card, conflict, role)?;
        let fallback = self.participation_ability(card, conflict, role)?;
        let key = match role {
            SupportOrOppose::Support => "support",
            SupportOrOppose::Oppose => "oppose",
        };
        if !self.in_play(card)
            || self.character_action_rotated(card)?
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
            || conflict.status != ConflictStateStatus::Initiated
            || role == SupportOrOppose::Oppose && conflict.multi_side
            || self.action_banned(card, key)?
            || !self.can_rotate_to_join(card, Some(conflict), role, rotation_payer)?
            || self.payment_spendable(faction(&self.state, rotation_payer)?)? < self.host_rotate_influence_cost(card)?
        {
            return Ok(false);
        }
        for option in options.iter().chain(std::iter::once(&fallback)) {
            if self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
                && self.participation_ability_value(card, conflict, role, option.source)? > 0.0
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.calculateParticipation
    pub(super) fn calculate_participation(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        rotation_payer: &str,
        override_ability: Option<(AbilityName, AbilityName)>,
    ) -> EngineResult<bool> {
        let _reads = self.share_reads();
        super::repeat_probe::probed!("calculate_participation", self.probe_point(), (&card.id, super::repeat_probe::address(card), &conflict.id, super::repeat_probe::address(conflict), format!("{role:?}"), rotation_payer, format!("{override_ability:?}")), super::repeat_probe::out_debug, {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let conflict_behavior = self.conflict_behavior_for(conflict, card)?;
        let rule = conflict_part(&conflict_behavior);
        let needed_mark = rule
            .and_then(|r| r.require_faction_marks.as_ref())
            .map(|marks| marks.mark);
        let character = behavior.as_ref().and_then(|b| b.character.as_deref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_deref());
        if !blanked && let Some(marks) = character.and_then(|c| c.participation_marks.as_ref()) {
            let elder = match needed_mark {
                Some(MarkName::Shadow) => Some(ShadowOrVorlon::Shadow),
                Some(MarkName::Vorlon) => Some(ShadowOrVorlon::Vorlon),
                _ => None,
            };
            let refused = if truthy(marks.either) {
                elder.is_none()
            } else {
                let own = match role {
                    SupportOrOppose::Support => marks.support,
                    SupportOrOppose::Oppose => marks.oppose,
                };
                // `marks[role] !== need`: an absent mark equals only an absent requirement.
                match own {
                    Some(own) => elder != Some(own),
                    None => needed_mark.is_some(),
                }
            };
            if refused {
                return Ok(false);
            }
        }
        let declared = !truthy(conflict.declaration_blanked_at_reveal);
        if role == SupportOrOppose::Support
            && card.controller_seat == conflict.initiator_seat
            && declared
            && rule.is_some_and(|r| truthy(r.psi_attack_sustain))
            && conflict.psi_initial_support.is_none()
            && self.def(card)?.primary_type == CardType::Character
        {
            let definition = self.def(card)?;
            let refused = if rule.and_then(|r| r.continuity_policy) == Some(ContinuityCardPolicy::NuclearBluff) {
                match self.live_conflict_card_target(conflict) {
                    Some(target) => match self.def(target)?.printed_cost {
                        Some(cost) => {
                            self.reader().current_ability(card, &definition, AbilityName::Intrigue)? < (cost as f64) / 2.0
                        }
                        None => true,
                    },
                    None => true,
                }
            } else {
                self.reader().current_ability(card, &definition, AbilityName::Psi)? < 5.0
            };
            if refused {
                return Ok(false);
            }
        }
        if override_ability.is_none() && self.supply_only(card)? {
            return self.supply_only_participation(card, conflict, role, rotation_payer);
        }
        if role == SupportOrOppose::Oppose {
            for source in self.reader().attached_cards(&card.id) {
                if source.attached_to.as_deref() == Some(card.id.as_str())
                    && source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && source.controller_seat == conflict.initiator_seat
                    && let Some(margin) = self
                        .behavior(source)?
                        .and_then(|b| b.enhancement.as_deref()?.host_cannot_oppose_controller_at_margin)
                    && (source.conversion_margin.unwrap_or(0) as f64) >= margin.0
                {
                    return Ok(false);
                }
            }
        }
        let ignore_race = self.participation_ignores_race(card, conflict)?;
        if !ignore_race
            && declared
            && rule.is_some_and(|r| truthy(r.limited_strike))
            && !self.limited_strike_seat_allowed(&self.participation_admission_seat(card)?, conflict)
        {
            return Ok(false);
        }
        if declared
            && rule.is_some_and(|r| truthy(r.racial_fleet_skirmish))
            && !self.skirmish_role_allowed(card, conflict, role)?
        {
            return Ok(false);
        }
        if !ignore_race
            && role == SupportOrOppose::Oppose
            && declared
            && rule.is_some_and(|r| truthy(r.oppose_only_target_race))
            && !self.loyal_to(card, conflict.target_race.as_deref())?
        {
            return Ok(false);
        }
        if override_ability.is_none() && self.action_banned(card, role_text(role))?
            || !self.participation_text_allows(card, conflict, false)?
            || override_ability.is_none() && !self.can_rotate_to_join(card, Some(conflict), role, rotation_payer)?
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if !blanked {
            if self.psi_corps_avoided(card, conflict, role)? {
                return Ok(false);
            }
            let support = role == SupportOrOppose::Support;
            if let Some(fleet) = fleet {
                if !support
                    && let Some(mark) = fleet.oppose_military_mark
                    && needed_mark != Some(mark)
                {
                    return Ok(false);
                }
                if support
                    && fleet.support_military_mark.is_some()
                    && !self.marked_fleet_support(card, conflict)?
                {
                    return Ok(false);
                }
                if override_ability.is_none()
                    && !support
                    && truthy(fleet.rotation_only_attack_repair_or_marked_support)
                {
                    return Ok(false);
                }
                if support && truthy(fleet.cannot_support) {
                    return Ok(false);
                }
                if support && self.state.shadow_war && truthy(fleet.cannot_support_during_shadow_war)
                {
                    return Ok(false);
                }
                if support
                    && truthy(fleet.cannot_support_or_attack_influence_loss)
                    && self.conflict_can_lose_influence(conflict, &self.turn_order())?
                {
                    return Ok(false);
                }
            }
            if support
                && conflict.initiator_seat == card.controller_seat
                && character
                    .is_some_and(|c| truthy(c.support_own_conflict_requires_prior_character))
                && !self.has_prior_participant(card, conflict, None, CardType::Character)?
            {
                return Ok(false);
            }
            if fleet.is_some_and(|f| truthy(f.participation_requires_prior_fleet_same_role))
                && !self.has_prior_participant(card, conflict, Some(role), CardType::Fleet)?
            {
                return Ok(false);
            }
        }
        let rotate_cost = self.host_rotate_influence_cost(card)?;
        if override_ability.is_none()
            && rotate_cost > 0.0
            && self.payment_spendable(faction(&self.state, rotation_payer)?)? < rotate_cost
        {
            return Ok(false);
        }
        if self.participation_limits_block(card, conflict, ignore_race)? {
            return Ok(false);
        }
        if definition.primary_type == CardType::Fleet
            && conflict.initiator_seat == card.controller_seat
            && let Some(leader) = self.state.instances.values().find(|entry| {
                led_fleet_ids(&self.state, entry).contains(&card.id.as_str())
            })
            && self.host_has_aftermath_flag(
                leader,
                AftermathFlag::HostLedFleetsBlockedInControllerInitiated,
            )?
        {
            return Ok(false);
        }
        if let Some((source, effective)) = override_ability {
            return self.ability_use_allowed(card, source, role, conflict, effective);
        }
        if definition.primary_type == CardType::Character && conflict.r#type == "military" {
            // Characters have no Military; they may join only via an alternate ability.
            let mut alternates = conflict.alternate_participation_abilities.clone();
            if role == SupportOrOppose::Oppose {
                alternates.extend(self.opposition_abilities(conflict)?);
            }
            let half_military = !blanked
                && character
                    .and_then(|c| c.use_half_ability_as.as_ref())
                    .is_some_and(|h| h.r#as.contains(&AbilityName::Military));
            if self
                .contextual_participation_options(card, conflict, role)?
                .is_empty()
                && !alternates.iter().any(|a| *a != AbilityName::Military)
                && !half_military
                && self.conversion_sources(card, AbilityName::Military)?.is_empty()
                && !(role == SupportOrOppose::Oppose
                    && !blanked
                    && character.is_some_and(|c| truthy(c.opposing_military_with_psi)))
            {
                return Ok(false);
            }
        }
        if definition.primary_type == CardType::Location {
            if role == SupportOrOppose::Support {
                return Ok(false);
            }
            let own_only = behavior.as_ref().is_some_and(|b| {
                b.location
                    .as_ref()
                    .is_some_and(|l| truthy(l.oppose_controller_faction_or_cards))
            });
            if own_only {
                if !self.conflict_targets_controller(conflict, &card.controller_seat)? {
                    return Ok(false);
                }
            } else if conflict.target_location_id.as_deref() != Some(card.id.as_str())
                && !self.kemmer_admission(card, conflict, role)?
            {
                return Ok(false);
            }
        }
        let contextual = self.contextual_participation_options(card, conflict, role)?;
        if !truthy(conflict.declaration_blanked_at_reveal)
            && conflict_part(&self.conflict_behavior_for(conflict, card)?)
                .is_some_and(|rule| truthy(rule.single_highest_participation))
        {
            return Ok(!contextual.is_empty());
        }
        if !contextual.is_empty() {
            return Ok(true);
        }
        let chosen = self.participation_ability(card, conflict, role)?;
        if !self.ability_use_allowed(card, chosen.source, role, conflict, chosen.counts_as)? {
            return Ok(false);
        }
        Ok(self.participation_ability_value(card, conflict, role, chosen.source)? > 0.0)
        })
    }

    /// Whether another committed card of `kind` (in `role`, when given) is already in the
    /// conflict. TypeScript counts a fleet only while it is in play, and a character whenever its
    /// instance exists.
    fn has_prior_participant(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: Option<SupportOrOppose>,
        kind: CardType,
    ) -> EngineResult<bool> {
        for entry in &conflict.commitments {
            if entry.instance_id == card.id {
                continue;
            }
            let wanted = match role {
                Some(SupportOrOppose::Support) => entry.role == CommitmentRole::Support,
                Some(SupportOrOppose::Oppose) => entry.role == CommitmentRole::Oppose,
                None => true,
            };
            if wanted
                && let Some(other) = self.state.instances.get(&entry.instance_id)
                && (kind != CardType::Fleet
                    || matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle))
                && self.def(other)?.primary_type == kind
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.markedFleetSupport
    pub(crate) fn marked_fleet_support(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let Some(mark) = self
            .behavior(card)?
            .and_then(|b| b.fleet.as_deref()?.support_military_mark)
        else {
            return Ok(false);
        };
        Ok(conflict.r#type == "military"
            && self.conflict_behavior_for(conflict, card)?.is_some_and(|b| {
                b.conflict
                    .as_ref()
                    .and_then(|c| c.require_faction_marks.as_ref())
                    .is_some_and(|need| need.mark == mark && need.amount > 0)
            }))
    }

    // ts: Engine.warleaderReadyLockBlocks
    fn warleader_ready_lock_blocks(&self, fleet: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(fleet)?;
        for other in super::helpers::controlled(&self.state.instances, &fleet.controller_seat) {
            if other.id == fleet.id
                || other.rotated
                || other.neutralized
                || !matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            let Some(behavior) = self.behavior(other)? else {
                continue;
            };
            if let Some(lock) = behavior
                .fleet
                .as_ref()
                .and_then(|f| f.while_ready_blocks_other_racial_fleets.as_ref())
                && definition.printed_race.as_deref() == Some(lock.race.as_str())
                && !lock.except_names.contains(&definition.name)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.canRotateCard, for the cost of joining a conflict
    pub(crate) fn can_rotate_to_join(
        &self,
        card: &CardInstance,
        conflict: Option<&ConflictState>,
        role: SupportOrOppose,
        actor: &str,
    ) -> EngineResult<bool> {
        if !self.messiah_rotation_allowed(card)? {
            return Ok(false);
        }
        let kind = self.rotation_kind(card, NativeCharacterActionKind::Participate);
        if !self.messiah_action_allowed(card, kind, conflict.map(|conflict| conflict.id.as_str()))? {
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
        let behavior = self.behavior(card)?;
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_deref());
        let only = fleet.is_some_and(|f| truthy(f.rotation_only_attack_repair_or_marked_support));
        let priority = fleet.is_some_and(|f| truthy(f.marked_support_priority));
        if (only || priority) && !self.host_text_blanked(card)? {
            if only
                && !(role == SupportOrOppose::Support
                    && conflict.map(|conflict| self.marked_fleet_support(card, conflict)).transpose()? == Some(true))
            {
                return Ok(false);
            }
            // ts: Engine.markedFleetDuty
            if priority && role != SupportOrOppose::Support {
                for other in &self.state.conflicts {
                    if self.marked_fleet_support(card, other)?
                        && self.can_participate(card, other, SupportOrOppose::Support, &card.controller_seat)?
                    {
                        return Ok(false);
                    }
                }
            }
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

    // ts: Engine.mobilizationPresident
    /// An ISA president's host ignores race and faction when the conflict involves a member.
    pub(crate) fn mobilization_president(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if !self
            .active_host_enhancements(card)?
            .iter()
            .any(|e| e.continuity_policy == Some(ContinuityCardPolicy::IsaPresident))
        {
            return Ok(false);
        }
        let members = self.active_isa_members();
        if members.contains(&conflict.initiator_seat) {
            return Ok(true);
        }
        for seat in &self.state.factions {
            if members.contains(&seat.seat_id) && self.conflict_targets_controller(conflict, &seat.seat_id)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.conflictModifiers(c).some(m=>m.kind==="allow"&&m.actor===actor)
    /// We Can't Allow That: the modifier's actor joins ignoring race and faction.
    pub(crate) fn allow_modifier_admits(&self, conflict: &ConflictState, actor: &str) -> bool {
        conflict.modifiers.iter().flatten().any(|modifier| modifier.kind == ConflictModifierKind::Allow
            && modifier.actor == actor && modifier.canceled != Some(true) && modifier.turn == self.state.turn)
    }

    // ts: Engine.skirmishRoleAllowed
    /// The racial fleet skirmish admits one fleet a side, of the initiator's or the target's
    /// race. An `allow` conflict modifier is excluded by the scope guard; a participation grant
    /// that ignores race and faction is the exception.
    pub(super) fn skirmish_role_allowed(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<bool> {
        let actor = card.controller_seat.as_str();
        let seat = faction(&self.state, actor)?;
        let Some(target) = conflict
            .target_faction_seat
            .as_deref()
            .filter(|t| !t.is_empty())
        else {
            return Ok(false);
        };
        let support = role == SupportOrOppose::Support;
        let required = if support {
            conflict.initiator_seat.as_str()
        } else {
            target
        };
        let exception = self.grant_ignores_race() || self.allow_modifier_admits(conflict, actor);
        if !exception
            && (seat.race != faction(&self.state, required)?.race
                || self.state.civil_war_races.contains(&seat.race) && actor != required)
        {
            return Ok(false);
        }
        let other_role = if support {
            CommitmentRole::Oppose
        } else {
            CommitmentRole::Support
        };
        let active: Vec<_> = conflict
            .commitments
            .iter()
            .filter_map(|e| {
                self.state
                    .instances
                    .get(&e.instance_id)
                    .map(|member| (e, member))
            })
            .filter(|(e, member)| {
                self.in_play(member)
                    && e.entry_generation
                        .is_none_or(|generation| generation == member.entry_generation)
                    && e.role != CommitmentRole::Leader
            })
            .collect();
        let initiating = |e: &Commitment| e.side_seat == conflict.initiator_seat;
        if active.iter().any(|(e, _)| {
            e.seat_id == actor
                && (e.role == other_role
                    || e.role == CommitmentRole::Attack && initiating(e) != support)
        }) {
            return Ok(false);
        }
        for (e, member) in &active {
            if e.instance_id != card.id
                && (!exception || e.seat_id == actor)
                && self.def(member)?.primary_type == CardType::Fleet
                && (e.role == CommitmentRole::Support
                    || e.role == CommitmentRole::Attack && initiating(e))
                    == support
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.skirmishCardAllowed
    fn skirmish_card_allowed(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        leader: bool,
    ) -> EngineResult<bool> {
        if leader {
            return Ok(self.def(card)?.primary_type == CardType::Character);
        }
        Ok(self.def(card)?.primary_type == CardType::Fleet
            && (self.skirmish_role_allowed(card, conflict, SupportOrOppose::Support)?
                || self.skirmish_role_allowed(card, conflict, SupportOrOppose::Oppose)?))
    }

    // ts: Engine.limitedStrikeSeatAllowed
    pub(crate) fn limited_strike_seat_allowed(&self, seat_id: &str, conflict: &ConflictState) -> bool {
        if seat_id == conflict.initiator_seat {
            return true;
        }
        let find = |id: Option<&str>| self.state.factions.iter().find(|s| Some(s.seat_id.as_str()) == id);
        match (find(conflict.target_faction_seat.as_deref()), find(Some(seat_id))) {
            (Some(target), Some(seat)) => if self.state.civil_war_races.contains(&target.race) {
                seat_id == target.seat_id
            } else {
                seat.race == target.race
            },
            _ => false,
        }
    }

    // ts: Engine.participationTextAllows
    /// `joining_as_leader` also matters to Narn fleet leaders.
    // ts: Engine.responseLorienParticipation
    pub(crate) fn response_lorien_participation(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if self.host_text_blanked(card)?
            || self.response_kind(Some(card))? != Some(ResponseCardPolicy::Lorien)
        {
            return Ok(true);
        }
        for entry in self.resolution_participant_entries(conflict) {
            if let Some(participant) = self.state.instances.get(&entry.instance_id)
                && self.in_play(participant)
                && (self.mark_total(participant, MarkName::Shadow)? > 0.0
                    || self.mark_total(participant, MarkName::Vorlon)? > 0.0)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(crate) fn participation_text_allows(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        joining_as_leader: bool,
    ) -> EngineResult<bool> {
        if !self.response_lorien_participation(card, conflict)? {
            return Ok(false);
        }
        // TypeScript uses live physical attachments for Quarantine, including Agenda sources.
        let mut live_attachments = Vec::new();
        for source in self.reader().attached_cards(&card.id) {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
            {
                live_attachments.push(source);
            }
        }
        for source in live_attachments {
            if self
                .behavior(source)?
                .is_some_and(|behavior| {
                    behavior.enhancement.as_deref().is_some_and(|enhancement| {
                        enhancement.attachment_policy
                            == Some(EnhancementBehaviorAttachmentPolicy::Quarantine)
                    })
                })
            {
                return Ok(false);
            }
        }
        let conflict_behavior = self.conflict_behavior_for(conflict, card)?;
        let rule = conflict_part(&conflict_behavior);
        let primary = self.def(card)?.primary_type;
        match rule.and_then(|rule| rule.multilateral_outcome) {
            Some(crate::model::ConflictBehaviorMultilateralOutcome::Elections) if primary != CardType::Character => {
                return Ok(false);
            }
            Some(crate::model::ConflictBehaviorMultilateralOutcome::Fight) if card.controller_seat == conflict.initiator_seat => {
                return Ok(false);
            }
            _ => {}
        }
        let ignore_race = self.participation_ignores_race(card, conflict)?;
        if !truthy(conflict.declaration_blanked_at_reveal)
            && rule.is_some_and(|rule| truthy(rule.original_race_characters_only))
        {
            if self.def(card)?.primary_type != CardType::Character {
                return Ok(false);
            }
            let initiator = faction(&self.state, &conflict.initiator_seat)?;
            if !ignore_race && !self.loyal_to(card, Some(&initiator.original_race))?
            {
                return Ok(false);
            }
        }
        let limited = !ignore_race
            && !truthy(conflict.declaration_blanked_at_reveal)
            && rule.is_some_and(|r| truthy(r.limited_strike));
        if limited && !self.limited_strike_seat_allowed(&self.participation_admission_seat(card)?, conflict) {
            return Ok(false);
        }
        if !truthy(conflict.declaration_blanked_at_reveal)
            && rule.is_some_and(|r| truthy(r.racial_fleet_skirmish))
            && !self.skirmish_card_allowed(card, conflict, joining_as_leader)?
        {
            return Ok(false);
        }
        let mut restricted = vec![card];
        restricted.extend(
            leaders_for_fleet(&self.state, &card.id)
                .into_iter()
                .filter(|leader| !leader.neutralized),
        );
        let elder_requirement = matches!(
            rule.and_then(|r| r.require_faction_marks.as_ref())
                .map(|m| m.mark),
            Some(MarkName::Shadow | MarkName::Vorlon)
        );
        if !elder_requirement {
            for member in &restricted {
                if !self.host_text_blanked(member)?
                    && self.behavior(member)?.is_some_and(|b| {
                        b.character.as_deref().is_some_and(|c| {
                            c.participation_marks
                                .as_ref()
                                .is_some_and(|m| truthy(m.either))
                        })
                    })
                {
                    return Ok(false);
                }
            }
        }
        if limited {
            for member in &restricted {
                let seat = if member.id == card.id { self.participation_admission_seat(member)? } else { member.controller_seat.clone() };
                if !self.limited_strike_seat_allowed(&seat, conflict) {
                    return Ok(false);
                }
            }
        }
        if self.own_conflicts_blocks(&restricted, conflict)? {
            return Ok(false);
        }
        if conflict.r#type == "military"
            && !self
                .active_turn_rules(TurnRuleKind::MilitaryElderFleetsOnly)
                .is_empty()
        {
            for member in &restricted {
                let definition = self.def(member)?;
                if definition.primary_type != CardType::Fleet
                    || !self.reader().effective_loyalties(member, &definition)?.iter()
                        .any(|race| matches!(race.as_deref(), Some("Shadow" | "Vorlon")))
                {
                    return Ok(false);
                }
            }
        }
        let declared = !truthy(conflict.declaration_blanked_at_reveal);
        if !ignore_race
            && declared
            && rule.is_some_and(|r| truthy(r.participation_require_initiator_race))
        {
            let race = faction(&self.state, &conflict.initiator_seat)?.race.clone();
            for member in &restricted {
                if !self.loyal_to(member, Some(&race))? {
                    return Ok(false);
                }
            }
        }
        if declared && let Some(traits) = rule.and_then(|r| r.participant_any_traits.as_ref()) {
            if primary != CardType::Character {
                return Ok(false);
            }
            let definition = self.def(card)?;
            let mut any = false;
            for r#trait in traits {
                if self.has_character_trait(Some(card), &definition, r#trait)? {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if restricted.iter().any(|participant| self.active_participation_effects().any(|effect| {
            effect.kind == ParticipationEffectKind::BlockEntry
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                && effect.target_id.as_deref() == Some(participant.id.as_str())
                && effect.generation == Some(participant.entry_generation)
        })) {
            return Ok(false);
        }
        if !self.participant_caps_allow(card, &restricted, conflict)? {
            return Ok(false);
        }
        if !self.narn_fleet_leaders_allow(&card.id, &restricted, conflict, joining_as_leader)? {
            return Ok(false);
        }
        let turn = self.state.turn;
        // ts: Engine.canParticipate: a ready effect bars re-entry only after joining that conflict.
        for participant in &restricted {
            let generation = participant.entry_generation;
            let guarded = participant.participation_guards.iter().flatten().any(|guard| {
                guard.turn == turn && guard.generation == generation
                    && guard.conflict_id.as_deref().is_none_or(|id| id.is_empty() || id == conflict.id.as_str())
            });
            if guarded && self.state.participation_history.iter().flatten().any(|entry| {
                entry.source_id == participant.id && entry.generation == generation
                    && entry.turn == turn && entry.conflict_id == conflict.id
            }) {
                return Ok(false);
            }
        }
        // ts: the exclude-neutral conflict policy of Engine.canParticipate
        if !ignore_race && self.state.conflict_policies.iter().flatten().any(|effect| {
            effect.kind == crate::model::ConflictPolicyKind::ExcludeNeutral
                && effect.start_turn <= turn && effect.end_turn >= turn
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
        }) {
            for participant in &restricted {
                if self.race(participant)?.is_none() || self.loyal_to(participant, Some("Neutral"))? {
                    return Ok(false);
                }
            }
        }
        for participant in &restricted {
            if self.behavior(participant)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| truthy(c.participation_requires_own_or_targeted_conflict))
            }) && !self.host_text_blanked(participant)?
                && conflict.initiator_seat != participant.controller_seat
                && !self.conflict_targets_controller(conflict, &participant.controller_seat)?
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.oppositionAbilities, outside a pawn conflict
    pub(crate) fn opposition_abilities(&self, conflict: &ConflictState) -> EngineResult<Vec<AbilityName>> {
        if self.live_pawn_conflict(conflict)? {
            return if let Some(target) = self.live_conflict_card_target(conflict) {
                self.pawn_printed_opposition_abilities(target)
            } else {
                Ok(conflict.alternate_opposition_abilities.clone().unwrap_or_default())
            };
        }
        let mut abilities: Vec<AbilityName> = Vec::new();
        let granted = self
            .state
            .action_grants
            .iter()
            .flatten()
            .filter(|grant| {
                grant.kind == ActionGrantKind::OppositionAbility
                    && grant.target_id == conflict.id
                    && grant.turn == self.state.turn
                    && action_active(&self.state, Some(grant.action_id.as_str()))
            })
            .filter_map(|grant| grant.ability);
        for ability in conflict
            .alternate_opposition_abilities
            .iter()
            .flatten()
            .copied()
            .chain(granted)
        {
            if !abilities.contains(&ability) {
                abilities.push(ability);
            }
        }
        Ok(abilities)
    }

    // ts: Engine.conversionSources
    pub(crate) fn conversion_sources(
        &self,
        card: &CardInstance,
        effective: AbilityName,
    ) -> EngineResult<Vec<AbilityName>> {
        let granted = card
            .ability_conversions
            .iter()
            .flatten()
            .filter(|grant| {
                grant.until_turn >= self.state.turn
                    && action_active(&self.state, grant.card_action_id.as_deref())
            })
            .map(|grant| (grant.source, grant.r#as, grant.when_trait.clone()));
        let behavior = self.behavior(card)?;
        let inherent: Vec<_> = if self.host_text_blanked(card)? {
            Vec::new()
        } else {
            behavior
                .as_ref()
                .and_then(|b| b.character.as_deref())
                .and_then(|c| c.ability_conversions.as_ref())
                .into_iter()
                .flatten()
                .map(|grant| (grant.source, grant.r#as, grant.when_trait.clone()))
                .collect()
        };
        let definition = self.def(card)?;
        let mut sources = Vec::new();
        for (source, counts_as, when_trait) in granted.chain(inherent) {
            if counts_as != effective {
                continue;
            }
            if let Some(needed) = when_trait.filter(|t| !t.is_empty())
                && !self.has_character_trait(Some(card), &definition, &needed)?
            {
                continue;
            }
            if !sources.contains(&source) {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.fleetMilitaryParticipationPermission
    fn fleet_military_participation_permission(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let is_fleet = definition.primary_type == CardType::Fleet;
        if is_fleet && definition.name == "Expeditionary Fleet" && conflict.r#type == "diplomacy" {
            let agenda = self.active_agenda(faction(&self.state, &card.controller_seat)?)?;
            if agenda.is_some_and(|a| truthy(a.force_majeure)) {
                return Ok(true);
            }
        }
        if !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.fleet.as_deref().is_some_and(|f| {
                    f.participation_using_military
                        .iter()
                        .flatten()
                        .any(|t| *t == conflict.r#type)
                })
            })
        {
            return Ok(true);
        }
        if !is_fleet {
            return Ok(false);
        }
        for leader in self.state.instances.values() {
            if led_fleet_ids(&self.state, leader).contains(&card.id.as_str())
                && leader.controller_seat == card.controller_seat
                && self.in_play(leader)
                && !leader.neutralized
                && !self.host_text_blanked(leader)?
                && self.behavior(leader)?.is_some_and(|b| {
                    b.character.as_deref().is_some_and(|c| {
                        c.led_fleet_participation_using_military
                            .iter()
                            .flatten()
                            .any(|t| *t == conflict.r#type)
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.conflictPermitsMilitary
    /// The Military-permission branches used by the Universal Policeman query.
    pub(crate) fn conflict_permits_military(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if self.active_participation_effects().any(|effect| {
            effect.kind == ParticipationEffectKind::BanAbility
                && effect.active == Some(true)
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                && effect.ability == Some(AbilityName::Military)
        }) {
            return Ok(false);
        }
        if conflict.r#type == "military"
            || conflict.alternate_participation_abilities.contains(&AbilityName::Military)
            || conflict.alternate_opposition_abilities.as_ref().is_some_and(|abilities| {
                abilities.contains(&AbilityName::Military)
            })
            || conflict.half_alternate_opposition_abilities.as_ref().is_some_and(|abilities| {
                abilities.contains(&AbilityName::Military)
            })
        {
            return Ok(true);
        }

        let effective = match conflict.r#type.as_str() {
            "diplomacy" => Some(AbilityName::Diplomacy),
            "intrigue" => Some(AbilityName::Intrigue),
            "leadership" => Some(AbilityName::Leadership),
            "military" => Some(AbilityName::Military),
            "psi" => Some(AbilityName::Psi),
            _ => None,
        };
        for card in self.state.instances.values() {
            if !self.in_play(card)
                || card.neutralized
                || self.def(card)?.primary_type != CardType::Fleet
                || !self.participation_text_allows(card, conflict, false)?
            {
                continue;
            }
            let direct = self.fleet_military_participation_permission(card, conflict)?
                || self.attached_participation_abilities(card, conflict)?.contains(&AbilityName::Military);
            let fighters = !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.fleet.as_deref().is_some_and(|fleet| fleet.any_player_support_lower_tension == Some(true))
                })
                && super::stat_reads::conflict_can_lower_tensions(conflict)?;
            let converted = if let Some(effective) = effective {
                self.conversion_sources(card, effective)?
                    .contains(&AbilityName::Military)
            } else {
                false
            };
            for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
                if ((direct || (role == SupportOrOppose::Support && fighters))
                    && self.ability_use_allowed(
                        card,
                        AbilityName::Military,
                        role,
                        conflict,
                        AbilityName::Military,
                    )?)
                    || (converted
                        && self.ability_use_allowed(
                            card,
                            AbilityName::Military,
                            role,
                            conflict,
                            effective.ok_or(EngineError::Invariant(
                                "a converted Military permission has an effective ability",
                            ))?,
                        )?)
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.participationAbilityValue
    pub(crate) fn participation_ability_value(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        ability: AbilityName,
    ) -> EngineResult<f64> {
        let ambassador = faction(&self.state, &card.controller_seat)?
            .ambassador_instance_id
            .as_deref()
            == Some(card.id.as_str());
        if role != SupportOrOppose::Oppose
            || !self.conflict_targets_controller(conflict, &card.controller_seat)?
            || !ambassador
            || conflict
                .commitments
                .iter()
                .any(|c| c.instance_id == card.id && c.role == CommitmentRole::Oppose)
        {
            let definition = self.def(card)?;
            return self.reader().current_ability(card, &definition, ability);
        }
        // The value the ambassador would have once opposing.
        let read = || self.opposing_ambassador_value(card, conflict, ability);
        if self.context.effect_recipient.borrow().is_some() {
            return read();
        }
        self.read_cache.opposing_ability(&self.state, card, &conflict.id, ability, read)
    }

    fn opposing_ambassador_value(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        ability: AbilityName,
    ) -> EngineResult<f64> {
        let mut preview = self.clone();
        let commitment: Commitment = super::helpers::literal(json!({
            "instanceId": card.id,
            "entryGeneration": card.entry_generation,
            "role": "oppose",
            "sideSeat": card.controller_seat,
            "seatId": card.controller_seat,
            "sourceAbility": ability_text(ability),
            "asAbility": ability_text(ability),
        }))?;
        // Only a listed conflict gains the commitment; the read is of `card` itself.
        for listed in preview.state.conflicts.iter_mut().filter(|c| c.id == conflict.id) {
            listed.commitments.push(commitment.clone());
        }
        let definition = self.def(card)?;
        preview.read_cache.enter(|| preview.reader().current_ability(card, &definition, ability))
    }

    /// A non-Minbari character in a declared Starfire Wheel conflict, which uses Intrigue.
    fn starfire_outsider(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        rule: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        Ok(!truthy(conflict.declaration_blanked_at_reveal)
            && rule.is_some_and(|r| r.faction_service == Some(crate::model::ConflictBehaviorFactionService::Starfire))
            && self.def(card)?.primary_type == CardType::Character
            && !self.loyal_to(card, Some("Minbari"))?)
    }

    // ts: Engine.opposedElderSupportBlocked
    /// R2 p62:e6: permission to use another ability does not lift a source-ability prohibition.
    pub(super) fn opposed_elder_support_blocked(&self, card: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        let mut active = false;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_deref().is_some_and(|e| truthy(e.forbid_opposed_elder_support))
                })
                && !self.host_text_blanked(source)?
            {
                active = true;
                break;
            }
        }
        if !active {
            return Ok(false);
        }
        let kind = self.def(card)?.primary_type;
        let seat = faction(&self.state, &conflict.initiator_seat)?;
        let elder = |race: &str, mark: MarkName| -> EngineResult<bool> {
            Ok(kind == CardType::Fleet && self.loyal_to(card, Some(race))?
                || kind == CardType::Character && self.mark_total(card, mark)? > 0.0)
        };
        Ok(elder("Vorlon", MarkName::Vorlon)? && self.faction_mark_total(seat, MarkName::Shadow)? > 0.0
            || elder("Shadow", MarkName::Shadow)? && self.faction_mark_total(seat, MarkName::Vorlon)? > 0.0)
    }

    // ts: Engine.abilityUseAllowed, for a participant
    pub(crate) fn ability_use_allowed(
        &self,
        card: &CardInstance,
        source: AbilityName,
        role: SupportOrOppose,
        conflict: &ConflictState,
        effective: AbilityName,
    ) -> EngineResult<bool> {
        let generation = card.entry_generation;
        if card.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
            && (card
                .entry_promotion_rumor
                .as_ref()
                .is_some_and(|r| r.generation == generation)
                || card
                    .leaders_world_hive
                    .as_ref()
                    .is_some_and(|h| h.generation == generation))
        {
            return Ok(false);
        }
        if role == SupportOrOppose::Support && !conflict.multi_side && self.opposed_elder_support_blocked(card, conflict)? {
            return Ok(false);
        }
        let fee = self.ongoing_participation_fee(card, conflict)? + self.futility_participation_cost(card, source)?;
        if fee > 0.0
            && self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                < self.host_rotate_influence_cost(card)? + fee
        {
            return Ok(false);
        }
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_deref());
        let printed = printed_conflict(conflict)?;
        let rule = conflict_part(&printed);
        if (source == AbilityName::Diplomacy || effective == AbilityName::Diplomacy)
            && self.starfire_outsider(card, conflict, rule)?
        {
            return Ok(false);
        }
        if !blanked
            && character.is_some_and(|c| {
                c.participation_marks
                    .as_ref()
                    .is_some_and(|m| truthy(m.either))
            })
            && !matches!(
                rule.and_then(|r| r.require_faction_marks.as_ref())
                    .map(|m| m.mark),
                Some(MarkName::Shadow | MarkName::Vorlon)
            )
        {
            return Ok(false);
        }
        if conflict
            .chosen_participation_abilities
            .as_ref()
            .is_some_and(|chosen| !chosen.contains(&effective))
        {
            return Ok(false);
        }
        // An untyped conflict that chooses its abilities allows only the listed ones.
        if conflict.r#type == "untyped"
            && !truthy(conflict.declaration_blanked_at_reveal)
            && let Some(rule) = rule
            && truthy(rule.choose_alternate_participation)
            && !truthy(rule.pawn_conflict)
            && let Some(listed) = rule
                .allow_alternate_participation
                .as_ref()
                .filter(|listed| !listed.is_empty())
        {
            let opposing = role == SupportOrOppose::Oppose
                && rule
                    .allow_alternate_opposition
                    .iter()
                    .flatten()
                    .any(|ability| *ability == effective);
            if !listed.contains(&effective) && !opposing {
                return Ok(false);
            }
        }
        if self.live_pawn_conflict(conflict)?
            && match role {
                SupportOrOppose::Oppose => !self.opposition_abilities(conflict)?.contains(&effective),
                SupportOrOppose::Support => !matches!(effective, AbilityName::Intrigue | AbilityName::Psi),
            }
        {
            return Ok(false);
        }
        if self.participation_ability_banned(card, conflict, source, effective, true) {
            return Ok(false);
        }
        let Some(restriction) = character
            .filter(|_| !blanked)
            .and_then(|c| c.ability_use_only_to_oppose.as_ref())
        else {
            return Ok(true);
        };
        Ok(
            (source != restriction.ability && effective != restriction.ability)
                || (role == SupportOrOppose::Oppose
                    && conflict.r#type == restriction.conflict_type),
        )
    }

    // ts: Engine.activeParticipationEffects
    /// Under an effect recipient, only the effects whose source reaches it.
    pub(crate) fn active_participation_effects(&self) -> impl Iterator<Item = &crate::model::ParticipationEffect> {
        self.state.participation_effects.iter().flatten()
            .filter(|effect| effect.turn == self.state.turn && action_active(&self.state, effect.action_id.as_deref())
                && self.source_applies_to_recipient_scope(
                    effect.source_id.as_deref().or_else(|| {
                        self.state.source_actions.iter().flatten()
                            .find(|action| Some(action.id.as_str()) == effect.action_id.as_deref())
                            .map(|action| action.source_id.as_str())
                    }),
                    Some(effect.source_seat.as_str()),
                ))
    }

    // ts: Engine.conflictModifiers
    /// This turn's uncanceled modifiers whose source reaches the effect recipient.
    pub(crate) fn conflict_modifiers<'c>(&self, conflict: &'c ConflictState) -> Vec<&'c crate::model::ConflictStateModifiers> {
        conflict.modifiers.iter().flatten()
            .filter(|modifier| modifier.canceled != Some(true) && modifier.turn == self.state.turn
                && self.source_applies_to_recipient_scope(Some(modifier.source_id.as_str()), Some(modifier.actor.as_str())))
            .collect()
    }

    // ts: Engine.participationAbilityBanned
    pub(crate) fn participation_ability_banned(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        source: AbilityName,
        effective: AbilityName,
        prospective: bool,
    ) -> bool {
        self.active_participation_effects().any(|effect| {
            effect.kind == ParticipationEffectKind::BanAbility
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                && (effect.active == Some(true) || prospective && effect.source_seat == card.controller_seat)
                && (effect.ability == Some(source) || effect.ability == Some(effective))
        })
    }

    // ts: Engine.attachedParticipationAbilities
    /// The abilities a live attachment lets its host use in a conflict of this type: a learned
    /// development for the host's entry, else the aftermath's or enhancement's host participation.
    pub(crate) fn attached_participation_abilities(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<AbilityName>> {
        let mut abilities = Vec::new();
        for source in self.reader().attached_cards(&card.id) {
            if !self.in_play(source) || source.neutralized {
                continue;
            }
            let behavior = self.behavior(source)?;
            let aftermath = behavior.as_ref().and_then(|b| b.aftermath.as_deref());
            let permission = match source.aftermath_control.as_deref() {
                Some(control)
                    if aftermath.is_some_and(|a| truthy(a.learned_participation))
                        && control.host_generation == card.entry_generation =>
                {
                    Some((control.conflict_type.clone(), control.ability))
                }
                _ => aftermath.and_then(|a| a.host_participation.as_ref())
                    .or_else(|| behavior.as_ref().and_then(|b| b.enhancement.as_deref())
                        .and_then(|e| e.host_participation.as_ref()))
                    .map(|p| (Some(p.conflict_type.clone()), Some(p.ability))),
            };
            if let Some((Some(conflict_type), ability)) = permission
                && conflict_type == conflict.r#type
                && !self.host_text_blanked(source)?
            {
                // ts: a learned development without an ability pushes undefined, which no option uses.
                abilities.extend(ability);
            }
        }
        Ok(abilities)
    }

    // ts: Engine.participationAbility
    pub(crate) fn participation_ability(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Chosen> {
        if self.starfire_outsider(card, conflict, conflict_part(&printed_conflict(conflict)?))? {
            return Ok(Chosen::plain(AbilityName::Intrigue));
        }
        let fallback = ability_named(&conflict.r#type).unwrap_or(AbilityName::Diplomacy);
        let available = |ability: AbilityName| -> EngineResult<bool> {
            Ok(
                self.ability_use_allowed(card, ability, role, conflict, ability)?
                    && self.participation_ability_value(card, conflict, role, ability)? > 0.0,
            )
        };
        let argument = |name: &str| {
            self.state
                .current_args
                .get(name)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
        };
        let requested_text = argument("sourceAbility");
        let requested = requested_text.and_then(ability_named);
        // `!requested || requested === x` reads the raw argument.
        let unrequested = requested_text.is_none();
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_deref());
        if self.bodyguard_half_psi(card, conflict, role == SupportOrOppose::Oppose)?
            && available(AbilityName::Psi)?
            && (requested == Some(AbilityName::Psi) || !available(fallback)?)
        {
            return Ok(Chosen { highest: false, source: AbilityName::Psi, counts_as: fallback, half: true });
        }
        for ability in self.attached_participation_abilities(card, conflict)? {
            if available(ability)? && (requested == Some(ability) || !available(fallback)?) {
                return Ok(Chosen::plain(ability));
            }
        }
        let psi_opposition = !blanked
            && character.is_some_and(|c| truthy(c.opposing_military_with_psi));
        if role == SupportOrOppose::Oppose
            && fallback == AbilityName::Military
            && psi_opposition
            && (unrequested || requested == Some(AbilityName::Psi))
            && available(AbilityName::Psi)?
        {
            return Ok(Chosen::plain(AbilityName::Psi));
        }
        let mut converted = None;
        for source in self.conversion_sources(card, fallback)? {
            if (unrequested || requested == Some(source))
                && available(source)?
                && self.ability_use_allowed(card, source, role, conflict, fallback)?
            {
                converted = Some(source);
                break;
            }
        }
        if let Some(source) = converted
            && (requested == Some(source) || !available(fallback)?)
        {
            return Ok(Chosen { highest: false,
                source,
                counts_as: fallback,
                half: false,
            });
        }
        if self.fleet_military_participation_permission(card, conflict)?
            && (unrequested || requested == Some(AbilityName::Military))
        {
            return Ok(Chosen::plain(AbilityName::Military));
        }
        let half = character
            .filter(|_| !blanked)
            .and_then(|c| c.use_half_ability_as.as_ref());
        let half_applies = half.filter(|h| h.r#as.contains(&fallback));
        let halved_opposition = |ability: AbilityName| {
            role == SupportOrOppose::Oppose
                && conflict
                    .half_alternate_opposition_abilities
                    .iter()
                    .flatten()
                    .any(|a| *a == ability)
        };
        if let Some(requested) = requested {
            let opposition = self.opposition_abilities(conflict)?;
            let from_half = half_applies.is_some_and(|h| h.source == requested);
            if requested == fallback
                || conflict.alternate_participation_abilities.contains(&requested)
                || (role == SupportOrOppose::Oppose && opposition.contains(&requested))
                || from_half
            {
                let counts_as = if from_half {
                    fallback
                } else {
                    argument("asAbility")
                        .and_then(ability_named)
                        .unwrap_or(requested)
                };
                return Ok(Chosen { highest: false,
                    source: requested,
                    counts_as,
                    half: from_half || halved_opposition(requested),
                });
            }
        }
        if available(fallback)? {
            return Ok(Chosen::plain(fallback));
        }
        if let Some(half) = half_applies
            && available(half.source)?
        {
            return Ok(Chosen { highest: false,
                source: half.source,
                counts_as: fallback,
                half: true,
            });
        }
        let mut alternates = conflict.alternate_participation_abilities.clone();
        if role == SupportOrOppose::Oppose {
            alternates.extend(self.opposition_abilities(conflict)?);
        }
        for alternate in alternates {
            if available(alternate)? {
                return Ok(Chosen { highest: false,
                    source: alternate,
                    counts_as: alternate,
                    half: halved_opposition(alternate),
                });
            }
        }
        Ok(Chosen::plain(fallback))
    }

    // ts: Engine.kemmerAdmission
    fn kemmer_admission(&self, card: &CardInstance, conflict: &ConflictState, role: SupportOrOppose) -> EngineResult<bool> {
        Ok(role == SupportOrOppose::Oppose
            && self.def(card)?.primary_type == CardType::Location
            && self.state.kemmer_admissions.iter().flatten().any(|entry| {
                entry.target_id == card.id && entry.generation == card.entry_generation
                    && entry.conflict_id == conflict.id && entry.turn == self.state.turn
                    && action_active(&self.state, Some(entry.action_id.as_str()))
            }))
    }

    // ts: Engine.conditionAbilityAdmission
    pub(super) fn condition_ability_admission(&self, card: &CardInstance, conflict: &ConflictState, role: SupportOrOppose) -> bool {
        self.state.ability_admissions.iter().flatten().any(|entry| {
            entry.turn == self.state.turn && entry.target_id == card.id && entry.generation == card.entry_generation
                && entry.conflict_id.as_deref().is_none_or(|id| id == conflict.id)
                && action_active(&self.state, Some(entry.action_id.as_str()))
                && (entry.kind == crate::model::AbilityAdmissionsKind::Trace
                    || (role == SupportOrOppose::Oppose && conflict.r#type == "psi"))
        })
    }

    // ts: Engine.contextualParticipationOptions
    /// The ordinary choices, with the raid's own fleet using Military and the participant
    /// policies, the admissions and the mage Military.
    pub(crate) fn contextual_participation_options(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Vec<Chosen>> {
        let mut options = self.ordinary_participation_options(card, conflict, role)?;
        let military = AbilityName::Military;
        if self.kemmer_admission(card, conflict, role)?
            && self.participation_ability_value(card, conflict, role, military)? > 0.0
            && self.ability_use_allowed(card, military, role, conflict, military)?
            && !options.iter().any(|o| o.source == military && o.counts_as == military)
        {
            options.push(Chosen::plain(military));
        }
        if self.condition_ability_admission(card, conflict, role) {
            for source in ABILITIES {
                if self.participation_ability_value(card, conflict, role, source)? > 0.0
                    && self.ability_use_allowed(card, source, role, conflict, source)?
                    && !options.iter().any(|o| o.source == source && o.counts_as == source)
                {
                    options.push(Chosen::plain(source));
                }
            }
        }
        if !truthy(conflict.declaration_blanked_at_reveal)
            && conflict_part(&self.conflict_behavior_for(conflict, card)?).is_some_and(|rule| {
                rule.civic_outcome == Some(crate::model::ConflictBehaviorCivicOutcome::Agitation)
            })
            && card.controller_seat == conflict.initiator_seat && self.def(card)?.primary_type == CardType::Character
        {
            for ability in [AbilityName::Diplomacy, AbilityName::Intrigue] {
                if self.participation_ability_value(card, conflict, role, ability)? > 0.0
                    && self.ability_use_allowed(card, ability, role, conflict, ability)?
                    && !options.iter().any(|option| option.source == ability && option.counts_as == ability)
                {
                    options.push(Chosen::plain(ability));
                }
            }
        }
        self.add_mage_military_options(card, conflict, role, &mut options)?;
        if self.starfire_outsider(card, conflict, conflict_part(&self.conflict_behavior_for(conflict, card)?))? {
            options.retain(|o| o.source != AbilityName::Diplomacy && o.counts_as != AbilityName::Diplomacy);
            let intrigue = AbilityName::Intrigue;
            if self.participation_ability_value(card, conflict, role, intrigue)? > 0.0
                && self.ability_use_allowed(card, intrigue, role, conflict, intrigue)?
                && !options.iter().any(|o| o.source == intrigue && o.counts_as == intrigue)
            {
                options.push(Chosen::plain(intrigue));
            }
            // `halfParticipationOptions` for Intrigue.
            if !self.host_text_blanked(card)?
                && let Some(half) = self.behavior(card)?.and_then(|b| b.character.as_deref()?.use_half_ability_as.clone())
                && self.participation_ability_value(card, conflict, role, half.source)? > 0.0
                && half.r#as.contains(&intrigue)
                && self.ability_use_allowed(card, half.source, role, conflict, intrigue)?
                && !options.iter().any(|o| o.source == half.source && o.counts_as == intrigue && o.half)
            {
                options.push(Chosen { highest: false, source: half.source, counts_as: intrigue, half: true });
            }
        }
        if self.raid_fleet_option(card, conflict, role)? {
            options.push(Chosen::plain(AbilityName::Military));
        }
        self.add_policy_options(card, conflict, role, &mut options)?;
        Ok(options)
    }

    /// The available per-role ability choices for a participation plan.
    pub(crate) fn participation_plan_abilities(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Vec<Chosen>> {
        let definition = self.def(card)?;
        let available = |source, counts_as| -> EngineResult<bool> {
            Ok(self.ability_use_allowed(card, source, role, conflict, counts_as)?
                && self.reader().current_ability(card, definition.as_ref(), source)? > 0.0)
        };
        let contextual = self.contextual_participation_options(card, conflict, role)?;
        let mut options = Vec::new();
        if !contextual.is_empty() {
            for option in contextual {
                if available(option.source, option.counts_as)? {
                    options.push(option);
                }
            }
            return Ok(options);
        }

        let fallback = self.participation_ability(card, conflict, role)?;
        let counts_as = fallback.counts_as;
        let mut sources = vec![counts_as];
        sources.extend(self.conversion_sources(card, counts_as)?);
        if !self.host_text_blanked(card)?
            && self.behavior(card)?.as_ref().and_then(|b| b.character.as_deref()).is_some_and(|c| {
                c.snapshot_half_psi == Some(true)
                    && c.use_half_ability_as.as_ref().is_some_and(|half| half.r#as.contains(&counts_as))
            })
        {
            sources.push(AbilityName::Psi);
        }
        for source in sources {
            if !options.iter().any(|option| option.source == source) && available(source, counts_as)? {
                options.push(Chosen { highest: false, source, counts_as, half: false });
            }
        }
        if options.is_empty() && available(fallback.source, counts_as)? {
            options.push(fallback);
        }
        Ok(options)
    }

    /// The initiator's one supporting fleet of a raid, using Military.
    fn raid_fleet_option(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<bool> {
        if truthy(conflict.declaration_blanked_at_reveal)
            || role != SupportOrOppose::Support
            || card.controller_seat != conflict.initiator_seat
            || !self
                .conflict_behavior_for(conflict, card)?
                .as_deref()
                .and_then(|behavior| behavior.conflict.as_deref())
                .is_some_and(|rule| {
                    rule.search_outcome == Some(ConflictBehaviorSearchOutcome::Raid)
                })
            || self.def(card)?.primary_type != CardType::Fleet
        {
            return Ok(false);
        }
        for entry in &conflict.commitments {
            if entry.role == CommitmentRole::Support
                && entry.seat_id == conflict.initiator_seat
                && let Some(member) = self.state.instances.get(&entry.instance_id)
                && self.def(member)?.primary_type == CardType::Fleet
            {
                return Ok(false);
            }
        }
        Ok(
            self.participation_ability_value(card, conflict, role, AbilityName::Military)? > 0.0
                && self.ability_use_allowed(
                    card,
                    AbilityName::Military,
                    role,
                    conflict,
                    AbilityName::Military,
                )?,
        )
    }

    // ts: Engine.ordinaryContextualParticipationOptions
    /// Outside the guarded mechanisms, only a psi opposer of a military conflict offers a choice.
    pub(crate) fn ordinary_participation_options(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Vec<Chosen>> {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let declared = !truthy(conflict.declaration_blanked_at_reveal);
        let conflict_behavior = self.conflict_behavior_for(conflict, card)?;
        let rule = conflict_part(&conflict_behavior).filter(|_| declared);
        if rule.and_then(|r| r.targeted_resolution) == Some(crate::model::ConflictBehaviorTargetedResolution::TrialFire)
            && let Some(seat) = conflict.target_faction_seat.as_deref()
            && faction(&self.state, seat)?.ambassador_instance_id.as_deref() == Some(card.id.as_str())
        {
            let mut options = Vec::new();
            for ability in ABILITIES {
                if self.participation_ability_value(card, conflict, role, ability)? > 0.0
                    && self.ability_use_allowed(card, ability, role, conflict, ability)?
                {
                    options.push(Chosen::plain(ability));
                }
            }
            return Ok(options);
        }
        // A snapshot half Psi offers the plain abilities and the half before any conflict rule.
        if let Some(options) = self.snapshot_half_options(card, conflict, role)? {
            return Ok(options);
        }
        let definition = self.def(card)?;
        if role == SupportOrOppose::Support
            && rule.is_some_and(|r| truthy(r.babylon_excalibur_military_support))
            && definition.primary_type == CardType::Fleet
            && (super::traits::babylon5_fleet(&definition) || definition.name == "Excalibur")
            && self.reader().current_ability(card, &definition, AbilityName::Military)? > 0.0
            && self.ability_use_allowed(card, AbilityName::Military, role, conflict, AbilityName::Military)?
        {
            return Ok(vec![Chosen::plain(AbilityName::Military)]);
        }
        if rule.is_some_and(|r| truthy(r.single_highest_participation)) {
            let mut values = Vec::new();
            for ability in ABILITIES {
                values.push((ability, self.participation_ability_value(card, conflict, role, ability)?));
            }
            let highest = values.iter().fold(0.0_f64, |high, (_, value)| high.max(*value));
            let mut sources = values.iter().filter(|(_, value)| *value == highest).map(|(ability, _)| *ability);
            return Ok(match (sources.next(), sources.next()) {
                (Some(source), None)
                    if highest > 0.0 && self.ability_use_allowed(card, source, role, conflict, source)? =>
                {
                    vec![Chosen::plain(source)]
                }
                _ => Vec::new(),
            });
        }
        if self.highest_trait_participant(card, conflict)? {
            let mut values = Vec::new();
            for ability in ABILITIES {
                values.push((ability, self.participation_ability_value(card, conflict, role, ability)?));
            }
            let value = |ability: AbilityName| values.iter().find(|(a, _)| *a == ability).map_or(0.0, |(_, v)| *v);
            let highest = values.iter().fold(f64::NEG_INFINITY, |high, (_, value)| high.max(*value));
            let mut native = ability_named(&conflict.r#type).into_iter().collect::<Vec<_>>();
            native.extend(conflict.alternate_participation_abilities.iter().copied());
            if role == SupportOrOppose::Oppose {
                native.extend(self.opposition_abilities(conflict)?);
            }
            let mut options = Vec::new();
            for source in native {
                if value(source) > 0.0 && self.ability_use_allowed(card, source, role, conflict, source)? {
                    options.push(Chosen::plain(source));
                }
            }
            if let Some(effective) = ability_named(&conflict.r#type) {
                for source in self.conversion_sources(card, effective)? {
                    if value(source) > 0.0 && self.ability_use_allowed(card, source, role, conflict, effective)? {
                        options.push(Chosen { highest: false, source, counts_as: effective, half: false });
                    }
                }
            }
            for ability in ABILITIES {
                if highest > 0.0 && value(ability) == highest && self.ability_use_allowed(card, ability, role, conflict, ability)? {
                    options.push(Chosen { highest: true, ..Chosen::plain(ability) });
                }
            }
            return Ok(options);
        }
        if role == SupportOrOppose::Support
            && !blanked
            && behavior.as_ref().is_some_and(|b| {
                b.fleet.as_deref().is_some_and(|f| truthy(f.any_player_support_lower_tension))
            })
            && super::stat_reads::conflict_can_lower_tensions(conflict)?
        {
            let ability = AbilityName::Military;
            return Ok(if self.ability_use_allowed(card, ability, role, conflict, ability)? {
                vec![Chosen::plain(ability)]
            } else {
                Vec::new()
            });
        }
        if self.bodyguard_half_psi(card, conflict, role == SupportOrOppose::Oppose)? {
            return self.bodyguard_options(card, conflict, role);
        }
        if !truthy(conflict.declaration_blanked_at_reveal)
            && self
                .conflict_behavior_for(conflict, card)?
                .as_deref()
                .and_then(|behavior| behavior.conflict.as_deref())
                .is_some_and(|rule| truthy(rule.choose_alternate_participation))
        {
            return self.alternate_participation_choices(card, conflict, role);
        }
        let attached = self.attached_participation_abilities(card, conflict)?;
        if !attached.is_empty() {
            let fallback = ability_named(&conflict.r#type);
            let mut native: Vec<AbilityName> = fallback.into_iter().collect();
            native.extend(conflict.alternate_participation_abilities.iter().copied());
            if role == SupportOrOppose::Oppose {
                native.extend(self.opposition_abilities(conflict)?);
            }
            native.extend(attached);
            let mut options = Vec::new();
            for source in native {
                if self.participation_ability_value(card, conflict, role, source)? > 0.0 {
                    options.push(Chosen::plain(source));
                }
            }
            if let Some(fallback) = fallback {
                for source in self.conversion_sources(card, fallback)? {
                    if self.participation_ability_value(card, conflict, role, source)? > 0.0 {
                        options.push(Chosen { highest: false, source, counts_as: fallback, half: false });
                    }
                }
            }
            let mut allowed: Vec<Chosen> = Vec::new();
            for option in options {
                if self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
                    && !allowed.contains(&option)
                {
                    allowed.push(option);
                }
            }
            return Ok(allowed);
        }
        if role != SupportOrOppose::Oppose
            || conflict.r#type != "military"
            || blanked
            || !behavior.as_ref().is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| truthy(c.opposing_military_with_psi))
            })
        {
            return Ok(Vec::new());
        }
        let mut options = Vec::new();
        if self.participation_ability_value(card, conflict, role, AbilityName::Psi)? > 0.0 {
            options.push(Chosen::plain(AbilityName::Psi));
        }
        let mut alternates = conflict.alternate_participation_abilities.clone();
        alternates.extend(self.opposition_abilities(conflict)?);
        for source in alternates {
            if source == AbilityName::Psi
                || self.participation_ability_value(card, conflict, role, source)? <= 0.0
            {
                continue;
            }
            options.push(Chosen { highest: false,
                source,
                counts_as: source,
                half: conflict
                    .half_alternate_opposition_abilities
                    .iter()
                    .flatten()
                    .any(|a| *a == source),
            });
        }
        for source in self.conversion_sources(card, AbilityName::Military)? {
            if self.participation_ability_value(card, conflict, role, source)? > 0.0 {
                options.push(Chosen { highest: false,
                    source,
                    counts_as: AbilityName::Military,
                    half: false,
                });
            }
        }
        let mut allowed: Vec<Chosen> = Vec::new();
        for option in options {
            if self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
                && !allowed.contains(&option)
            {
                allowed.push(option);
            }
        }
        Ok(allowed)
    }

    /// The Psi bodyguard branch of `ordinaryContextualParticipationOptions`: the conflict's own
    /// abilities, its conversions, and half Psi counted as the conflict's type.
    fn bodyguard_options(&self, card: &CardInstance, conflict: &ConflictState, role: SupportOrOppose) -> EngineResult<Vec<Chosen>> {
        let fallback = ability_named(&conflict.r#type);
        let mut sources: Vec<AbilityName> = fallback.into_iter().collect();
        sources.extend(conflict.alternate_participation_abilities.iter().copied());
        sources.extend(self.opposition_abilities(conflict)?);
        let mut options = Vec::new();
        for source in sources {
            if self.participation_ability_value(card, conflict, role, source)? > 0.0 {
                let half = conflict.half_alternate_opposition_abilities.iter().flatten().any(|a| *a == source);
                options.push(Chosen { highest: false, source, counts_as: source, half });
            }
        }
        if let Some(fallback) = fallback {
            for source in self.conversion_sources(card, fallback)? {
                if self.participation_ability_value(card, conflict, role, source)? > 0.0 {
                    options.push(Chosen { highest: false, source, counts_as: fallback, half: false });
                }
            }
            options.push(Chosen { highest: false, source: AbilityName::Psi, counts_as: fallback, half: true });
        }
        let mut allowed: Vec<Chosen> = Vec::new();
        for option in options {
            if self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
                && !allowed.contains(&option)
            {
                allowed.push(option);
            }
        }
        Ok(allowed)
    }

    /// The snapshot half Psi branch of `ordinaryContextualParticipationOptions`; none when the
    /// card has no such half ability for this conflict's type.
    fn snapshot_half_options(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Option<Vec<Chosen>>> {
        if self.host_text_blanked(card)? {
            return Ok(None);
        }
        let behavior = self.behavior(card)?;
        let Some(half) = behavior
            .as_ref()
            .and_then(|b| b.character.as_deref())
            .filter(|c| truthy(c.snapshot_half_psi))
            .and_then(|c| c.use_half_ability_as.as_ref())
        else {
            return Ok(None);
        };
        let Some(kind) = ability_named(&conflict.r#type).filter(|kind| half.r#as.contains(kind))
        else {
            return Ok(None);
        };
        let mut abilities = vec![kind];
        abilities.extend(conflict.alternate_participation_abilities.iter().copied());
        if role == SupportOrOppose::Oppose {
            abilities.extend(self.opposition_abilities(conflict)?);
        }
        let mut options: Vec<Chosen> = abilities.into_iter().map(Chosen::plain).collect();
        options.push(Chosen { highest: false,
            source: half.source,
            counts_as: kind,
            half: true,
        });
        let definition = self.def(card)?;
        let mut allowed = Vec::new();
        for option in options {
            if self
                .reader()
                .current_ability(card, &definition, option.source)?
                > 0.0
                && self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
            {
                allowed.push(option);
            }
        }
        Ok(Some(allowed))
    }

    /// The `chooseAlternateParticipation` branch of `contextualParticipationOptions`, with
    /// `halfParticipationOptions`.
    fn alternate_participation_choices(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<Vec<Chosen>> {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_deref());
        // An untyped conflict has no ability of its own.
        let fallback = ability_named(&conflict.r#type);
        let opposition = if role == SupportOrOppose::Oppose {
            self.opposition_abilities(conflict)?
        } else {
            Vec::new()
        };
        let halved = |ability: AbilityName| {
            conflict
                .half_alternate_opposition_abilities
                .iter()
                .flatten()
                .any(|a| *a == ability)
        };
        let mut shared: Vec<AbilityName> = fallback.into_iter().collect();
        shared.extend(conflict.alternate_participation_abilities.iter().copied());
        shared.extend(self.attached_participation_abilities(card, conflict)?);
        let mut options: Vec<Chosen> = shared.iter().copied().map(Chosen::plain).collect();
        options.extend(opposition.iter().map(|&source| Chosen { highest: false,
            source,
            counts_as: source,
            half: halved(source),
        }));
        if let Some(fallback) = fallback {
            for source in self.conversion_sources(card, fallback)? {
                options.push(Chosen { highest: false,
                    source,
                    counts_as: fallback,
                    half: false,
                });
            }
        }
        if let Some(half) = character
            .filter(|_| !blanked)
            .and_then(|c| c.use_half_ability_as.as_ref())
            && self.participation_ability_value(card, conflict, role, half.source)? > 0.0
        {
            let mut seen: Vec<AbilityName> = Vec::new();
            for &counts_as in shared.iter().chain(opposition.iter()) {
                if seen.contains(&counts_as) {
                    continue;
                }
                seen.push(counts_as);
                if half.r#as.contains(&counts_as)
                    && self.ability_use_allowed(card, half.source, role, conflict, counts_as)?
                {
                    options.push(Chosen { highest: false,
                        source: half.source,
                        counts_as,
                        half: true,
                    });
                }
            }
        }
        if role == SupportOrOppose::Oppose
            && fallback == Some(AbilityName::Military)
            && !blanked
            && character.is_some_and(|c| truthy(c.opposing_military_with_psi))
        {
            options.push(Chosen::plain(AbilityName::Psi));
        }
        let definition = self.def(card)?;
        let mut allowed: Vec<Chosen> = Vec::new();
        for option in options {
            if self
                .reader()
                .current_ability(card, &definition, option.source)?
                > 0.0
                && self.ability_use_allowed(card, option.source, role, conflict, option.counts_as)?
                && !allowed.contains(&option)
            {
                allowed.push(option);
            }
        }
        Ok(allowed)
    }

    // ts: Engine.eligiblePublicParticipationStrength
    pub(super) fn eligible_public_participation_strength(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<f64> {
        let _reads = self.share_reads();
        let mut candidates = self.contextual_participation_options(card, conflict, role)?;
        if candidates.is_empty() {
            candidates.push(self.participation_ability(card, conflict, role)?);
        }
        let mut best: f64 = 0.0;
        for option in candidates {
            let value = self.participation_ability_value(card, conflict, role, option.source)?
                / if option.half { 2.0 } else { 1.0 };
            best = crate::model::js::max(best, value);
        }
        Ok(best)
    }
}

impl Engine {
    // ts: Engine.bodyguardHalfPsi
    pub(crate) fn bodyguard_half_psi(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        oppose: bool,
    ) -> EngineResult<bool> {
        if !oppose
            || !self.active_host_enhancements(card)?.iter().any(|effect| {
                effect.half_psi_opposition_for_character_target.as_deref()
                    == Some(conflict.r#type.as_str())
            })
        {
            return Ok(false);
        }
        let Some(target) = conflict
            .target_card_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(false);
        };
        if !self.in_play(target)
            || target.controller_seat != card.controller_seat
            || self.def(target)?.primary_type != CardType::Character
            || conflict
                .target_card_generation
                .is_some_and(|generation| generation != target.entry_generation)
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        Ok(self
            .reader()
            .current_ability(card, definition.as_ref(), AbilityName::Psi)?
            > 0.0)
    }
}
