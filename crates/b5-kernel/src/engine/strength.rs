//! Conflict strength and the participation labels that report it (gameplay spine, milestones 3
//! and 5).
//!
//! Strength queries support translated card mechanisms. Resolution-only effects apply in
//! Resolution, and untranslated strength mechanisms remain guarded.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
    participation::{ABILITIES, ability_text, conflict_part, printed_conflict},
};
use crate::model::{
    AbilityName, CardInstance, ConflictBehaviorCivicOutcome, ConflictBehaviorCosmicOutcome, ConflictBehaviorLateConflictKind,
    ConflictBehaviorRankedResolution, ConflictPolicyKind, ConflictStatePrintedSourceKind, EnhancementBehaviorAttachmentPolicy, CardType, Commitment, CommitmentRole,
    ConflictModifierKind, ConflictState, ConflictStateRecurringKind, ConflictStateStatus, ContinuityCardPolicy,
    EnhancementOrContingencyOrAftermath, MarkName, ConflictBehaviorMultilateralOutcome, OngoingCardPolicy, PhaseName, ShadowOrVorlon,
    ParticipationPolicyKind, SupportOrOppose, TurnRuleKind, ZoneName,
    js::{self, number_to_string},
};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

fn filled<T>(list: &Option<Vec<T>>) -> bool {
    list.as_ref().is_some_and(|entries| !entries.is_empty())
}

fn elder_name(elder: ShadowOrVorlon) -> &'static str {
    match elder {
        ShadowOrVorlon::Shadow => "the Shadows",
        ShadowOrVorlon::Vorlon => "the Vorlons",
    }
}

impl Engine {
    pub(super) fn resolution_psi_applies(
        &self,
        entry: &Commitment,
        conflict: &ConflictState,
    ) -> bool {
        if self.state.phase != PhaseName::Resolution
            || !matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
        {
            return false;
        }
        let target_generation = self
            .state
            .instances
            .get(&entry.instance_id)
            .map(|target| target.entry_generation);
        self.state.participation_effects.iter().flatten().any(|effect| {
            effect.kind == crate::model::ParticipationEffectKind::ResolutionPsi
                && effect.turn == self.state.turn
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                && effect.target_id.as_deref() == Some(entry.instance_id.as_str())
                && effect.generation == target_generation
                && entry
                    .entry_generation
                    .is_none_or(|generation| effect.generation == Some(generation))
                && action_active(&self.state, effect.action_id.as_deref())
        })
    }

    // ts: Engine.resolvedParticipationSource
    pub(crate) fn resolved_participation_source(
        &self,
        entry: &Commitment,
        conflict: &ConflictState,
    ) -> AbilityName {
        if self.resolution_psi_applies(entry, conflict) {
            AbilityName::Psi
        } else {
            entry.source_ability
        }
    }

    pub(super) fn milashi_participation_effect(&self, effect: &crate::model::ParticipationEffect) -> bool {
        effect.kind == crate::model::ParticipationEffectKind::SuppressOpposition
            && effect.source_id.as_deref().and_then(|id| self.state.instances.get(id))
                .is_some_and(|source| source.definition_id == "owner:901")
            && effect.source_generation.is_some() && effect.target_id.is_some()
            && effect.generation.is_some() && effect.action_id.is_some()
            && effect.active == Some(true) && effect.conflict_id.is_none()
            && effect.immediate.is_none() && effect.ability.is_none()
            && effect.trigger_action_id.is_none() && effect.consumed.is_none()
    }

    /// State, conflict and board mechanisms that change strength and are not translated.
    pub(super) fn strength_scope_guard(&self, _conflict: &ConflictState) -> EngineResult<()> {
        let state = &self.state;
        guard(
            state
                .participation_effects
                .iter()
                .flatten()
                .any(|effect| effect.turn == state.turn
                    && effect.kind != crate::model::ParticipationEffectKind::ResolutionPsi
                    && !super::participation::sourceless_entry_ban(effect)
                    && !matches!(effect.kind, crate::model::ParticipationEffectKind::BanAbility
                        | crate::model::ParticipationEffectKind::BlockEntry
                        | crate::model::ParticipationEffectKind::SupplyOnly
                        | crate::model::ParticipationEffectKind::SuppressSupport
                        | crate::model::ParticipationEffectKind::SuppressOpposition
                        | crate::model::ParticipationEffectKind::NextFleetHalf)),
            "conflictStrength: participation effects",
        )?;
        guard(
            state.conflict_policies.iter().flatten().any(|policy| {
                !matches!(policy.kind, ConflictPolicyKind::StakesMarks | ConflictPolicyKind::DangerousGame | ConflictPolicyKind::ExcludeNeutral
                    | ConflictPolicyKind::NoConflictGains | ConflictPolicyKind::ProtectAftermath | ConflictPolicyKind::NeutralSponsorCost | ConflictPolicyKind::InsufficientSupport | ConflictPolicyKind::IntrigueOpposition)
            }),
            "conflictStrength: conflict policies",
        )?;

        Ok(())
    }

    // ts: Engine.ongoingManifestSupport
    fn ongoing_manifest_support(&self, conflict: &ConflictState) -> EngineResult<f64> {
        if self.state.phase != PhaseName::Resolution {
            return Ok(0.0);
        }
        let location = conflict.target_location_id.as_deref().is_some_and(|id| !id.is_empty())
            || match conflict
                .target_card_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id))
            {
                Some(card) => self.def(card)?.primary_type == CardType::Location,
                None => false,
            };
        if !location {
            return Ok(0.0);
        }
        let count = self
            .ongoing_sources(OngoingCardPolicy::Manifest)?
            .iter()
            .filter(|source| {
                source.controller_seat == conflict.initiator_seat && source.zone == ZoneName::Agenda
            })
            .count();
        Ok(10.0 * count as f64)
    }

    /// The suppress-support and suppress-opposition effects that take a commitment's
    /// contribution to 0: TypeScript's resolutionParticipantSuppressed, the Resolution
    /// suppress-support and the immediate suppressions of `contribution`.
    // ts: Engine.resolutionParticipantSuppressed, its suppress-opposition effect
    fn participation_effect_suppresses(&self, commitment: &Commitment, conflict: &ConflictState) -> EngineResult<bool> {
        let resolution = self.state.phase == PhaseName::Resolution;
        let generation = self.state.instances.get(&commitment.instance_id).map(|card| card.entry_generation);
        let targets = |effect: &crate::model::ParticipationEffect| {
            effect.target_id.as_deref() == Some(commitment.instance_id.as_str()) && effect.generation == generation
        };
        let in_conflict = |effect: &crate::model::ParticipationEffect| effect.conflict_id.as_deref() == Some(conflict.id.as_str());
        let listed = conflict.commitments.iter().any(|entry| std::ptr::eq(entry, commitment));
        let suppressed = self.active_participation_effects().any(|effect| {
            use crate::model::ParticipationEffectKind::{SuppressOpposition, SuppressSupport};
            let opposition = resolution && commitment.role == CommitmentRole::Oppose && effect.kind == SuppressOpposition
                && effect.conflict_id.as_deref().is_none_or(|id| id.is_empty() || id == conflict.id)
                && targets(effect);
            let support = resolution && commitment.role == CommitmentRole::Support && effect.kind == SuppressSupport
                && in_conflict(effect)
                && match effect.target_id.as_deref().filter(|id| !id.is_empty()) {
                    Some(_) => targets(effect),
                    None => listed && effect.source_seat == commitment.seat_id,
                };
            let immediate = effect.immediate == Some(true) && in_conflict(effect) && targets(effect)
                && effect.kind == if commitment.role == CommitmentRole::Oppose { SuppressOpposition } else { SuppressSupport };
            opposition || support || immediate
        });
        if suppressed {
            guard(self.state.abandoned_sources.iter().flatten().next().is_some(),
                "conflictStrength: a scoped participation effect")?;
        }
        Ok(suppressed)
    }

    // ts: Engine.resolutionParticipantSuppressed
    fn resolution_participant_suppressed(&self, entry: &Commitment, conflict: &ConflictState) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Resolution {
            return Ok(false);
        }
        let duel = conflict.commitments.iter().any(|listed| std::ptr::eq(listed, entry))
            && entry.seat_id != conflict.initiator_seat
            && self.has_current_duel(conflict)
            && !self.conflict_targets_controller(conflict, &entry.seat_id)?;
        let demons = conflict.modifiers.iter().flatten().any(|modifier| {
            modifier.kind == ConflictModifierKind::Demons && modifier.turn == self.state.turn
                && modifier.canceled != Some(true)
                && entry.unpaid_conflict_modifiers.iter().flatten().any(|id| id == &modifier.id)
        });
        if duel || self.momentum_suppresses(conflict, entry) || demons {
            return Ok(true);
        }
        let generation = self.state.instances.get(&entry.instance_id).map(|card| card.entry_generation);
        Ok(entry.role == CommitmentRole::Oppose && self.active_participation_effects().any(|effect| {
            effect.kind == crate::model::ParticipationEffectKind::SuppressOpposition
                && effect.conflict_id.as_deref().is_none_or(|id| id.is_empty() || id == conflict.id)
                && effect.target_id.as_deref() == Some(entry.instance_id.as_str())
                && effect.generation == generation
        }))
    }

    // ts: Engine.participantFleetOppositionBonus
    fn participant_fleet_opposition_bonus(&self, entry: &Commitment, conflict: &ConflictState) -> EngineResult<f64> {
        let Some(fleet) = self.state.instances.get(&entry.instance_id) else {
            return Ok(0.0);
        };
        if entry.role != CommitmentRole::Oppose
            || self.resolution_participant_suppressed(entry, conflict)?
            || fleet.neutralized
            || !self.in_play(fleet)
            || self.host_text_blanked(fleet)?
            || entry.entry_generation.is_some_and(|generation| generation != fleet.entry_generation)
            || !action_active(&self.state, entry.card_action_id.as_deref())
            || !self.elder_restricted_conflict(conflict)?
        {
            return Ok(0.0);
        }
        Ok(self.behavior(fleet)?
            .and_then(|behavior| behavior.fleet.as_ref()?.elder_conflict_opposition)
            .map_or(0.0, |amount| amount.0))
    }

    // ts: Engine.vipCharacter
    pub(super) fn vip_character(&self, card: &CardInstance, definition: &crate::model::CardDefinition) -> EngineResult<bool> {
        for name in ["Grey Council Member", "Senator", "General", "Lord", "Minister", "Kha'Ri", "Species Ambassador"] {
            if self.has_character_trait(Some(card), definition, name)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.conflictTraits
    pub(crate) fn conflict_traits(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        if let Some(traits) = &conflict.initiating_card_traits {
            return Ok(traits.clone());
        }
        Ok(match self.conflict_card(conflict) {
            Some(source) => self.def(source)?.bold_traits.clone(),
            None => Vec::new(),
        })
    }

    // ts: Engine.supportAffinitySources
    /// The card, and for a fleet its leaders, with a live support affinity, with that affinity.
    pub(crate) fn support_affinity_sources(
        &self, card: &CardInstance,
    ) -> EngineResult<Vec<(String, crate::model::CharacterBehaviorSupportAffinity)>> {
        let mut candidates = vec![card];
        if self.def(card)?.primary_type == CardType::Fleet {
            candidates.extend(self.state.instances.values()
                .filter(|leader| super::stat_reads::led_fleet_ids(&self.state, leader).contains(&card.id.as_str())));
        }
        let mut sources = Vec::new();
        for source in candidates {
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            if let Some(spec) = self.behavior(source)?.and_then(|b| b.character.as_ref().and_then(|c| c.support_affinity.clone())) {
                sources.push((source.id.clone(), spec));
            }
        }
        Ok(sources)
    }

    // ts: Engine.supportAffinityApplies
    pub(crate) fn support_affinity_applies(
        &self, card: &CardInstance, spec: &crate::model::CharacterBehaviorSupportAffinity, conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if !matches!(conflict.status, ConflictStateStatus::Initiated | ConflictStateStatus::Resolved)
            || !conflict.commitments.iter().any(|c| {
                c.instance_id == card.id && c.role == CommitmentRole::Support
                    && c.entry_generation.is_none_or(|at| at == card.entry_generation)
                    && action_active(&self.state, c.card_action_id.as_deref())
            })
        {
            return Ok(false);
        }
        let wanted = spec.r#trait.to_lowercase();
        Ok(self.conflict_traits(conflict)?.iter().any(|t| t.to_lowercase().contains(&wanted))
            || spec.isa_initiator && self.state.isa.exists && self.state.isa.members.contains(&conflict.initiator_seat))
    }

    fn momentum_suppresses(&self, conflict: &ConflictState, commitment: &Commitment) -> bool {
        conflict.modifiers.iter().flatten().any(|modifier| {
            modifier.kind == ConflictModifierKind::Momentum
                && modifier.canceled != Some(true) && modifier.turn == self.state.turn
                && modifier.recipient.as_ref().is_some_and(|recipient| {
                    recipient.id == commitment.instance_id
                        && recipient.action_id == commitment.card_action_id
                        && self.state.instances.get(&recipient.id).is_some_and(|card| {
                            card.entry_generation == recipient.generation
                        })
                })
        })
    }

    // ts: Engine.commitmentContests
    pub(crate) fn commitment_contests(&self, commitment: &Commitment) -> EngineResult<bool> {
        if filled(&commitment.contest_suppressed_by)
            || self.state.conflicts.iter().any(|conflict| {
                conflict.commitments.iter().any(|entry| std::ptr::eq(entry, commitment))
                    && self.momentum_suppresses(conflict, commitment)
            })
        {
            return Ok(false);
        }
        let Some(card) = self.state.instances.get(&commitment.instance_id) else {
            return Ok(true);
        };
        Ok(self.host_text_blanked(card)?
            || !self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| truthy(f.does_not_contest))
            }))
    }

    /// The `opposingParticipants` count of `conflictStrength`.
    pub(crate) fn conflict_opposing_participants(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<usize> {
        let mut count = 0;
        for commitment in &conflict.commitments {
            if commitment.role == CommitmentRole::Oppose && self.commitment_contests(commitment)? {
                count += 1;
            }
        }
        Ok(count)
    }

    /// A conflict that requires Shadow marks is opposed by each aftermath that opposes such
    /// conflicts, for the Vorlon and Babylon 5 influence together.
    fn shadow_mark_opposition(&self, conflict: &ConflictState) -> EngineResult<f64> {
        let printed = printed_conflict(conflict)?;
        let requires_shadow = conflict_part(&printed)
            .and_then(|rule| rule.require_faction_marks.as_ref())
            .is_some_and(|marks| marks.mark == MarkName::Shadow && marks.amount > 0);
        if !requires_shadow {
            return Ok(0.0);
        }
        let mut aftermaths = 0.0;
        for source in self.state.instances.values() {
            if source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .aftermath
                        .as_ref()
                        .is_some_and(|a| truthy(a.shadow_mark_conflict_opposition))
                })
            {
                aftermaths += 1.0;
            }
        }
        if aftermaths == 0.0 {
            return Ok(0.0);
        }
        Ok(aftermaths
            * (self.state.vorlon_influence as f64 + self.effective_babylon_influence()?.0))
    }

    // ts: Engine.distrustOpposition
    pub(crate) fn distrust_opposition(&self, conflict: &ConflictState) -> EngineResult<f64> {
        if self.state.phase != PhaseName::Resolution || conflict.multi_side {
            return Ok(0.0);
        }
        let count = self
            .active_turn_rules(TurnRuleKind::GrowingDistrust)
            .into_iter()
            .filter(|rule| rule.conflict_id.as_deref() == Some(conflict.id.as_str()))
            .count();
        if count == 0 {
            return Ok(0.0);
        }

        let participants = self.resolution_participant_entries(conflict);
        let mut initiated = conflict.clone();
        initiated.status = ConflictStateStatus::Initiated;
        let mut tension = 0.0;
        for faction in active_factions(&self.state) {
            if participants.iter().any(|entry| entry.seat_id == faction.seat_id) {
                continue;
            }
            for card in controlled(&self.state.instances, &faction.seat_id) {
                if !self.in_play(card)
                    || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                {
                    continue;
                }
                let mut candidate = card.clone();
                candidate.rotated = false;
                if self.can_participate(&candidate, &initiated, SupportOrOppose::Support, &faction.seat_id)?
                    || self.can_participate(&candidate, &initiated, SupportOrOppose::Oppose, &faction.seat_id)?
                {
                    tension += self.tension_toward_seat(&faction.seat_id, &conflict.initiator_seat)?;
                    break;
                }
            }
        }
        Ok(count as f64 * tension)
    }

    pub(super) fn intrigue_policy_opposition(&self, conflict: &ConflictState) -> f64 {
        if conflict.r#type == "intrigue" {
            5.0 * self.active_conflict_policies(ConflictPolicyKind::IntrigueOpposition) as f64
        } else {
            0.0
        }
    }

    // ts: Engine.dangerousGameBonus
    pub(super) fn dangerous_game_bonus(&self, card: &CardInstance, conflict: &ConflictState) -> EngineResult<f64> {
        if !self.in_play(card) || card.neutralized || conflict.status == ConflictStateStatus::Canceled {
            return Ok(0.0);
        }
        let opposing = conflict.commitments.iter().any(|entry| {
            entry.instance_id == card.id
                && entry.role == CommitmentRole::Oppose
                && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
        });
        if !opposing {
            return Ok(0.0);
        }
        let turn = self.state.turn;
        let policies = self.state.conflict_policies.iter().flatten().filter(|effect| {
            effect.kind == ConflictPolicyKind::DangerousGame
                && effect.start_turn <= turn && effect.end_turn >= turn
                && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
        }).count();
        let unrest = faction(&self.state, &conflict.initiator_seat)?.unrest;
        Ok(policies as f64 * (unrest - 1).max(0) as f64)
    }

    // ts: Engine.unrestOpposition
    pub(super) fn unrest_opposition(&self, conflict: &ConflictState) -> EngineResult<f64> {
        let mut sources = 0.0;
        let mut discord = false;
        for source in self.state.instances.values() {
            let Some(behavior) = self.behavior(source)? else { continue };
            if self.in_play(source) && !self.host_text_blanked(source)?
                && behavior.enhancement.as_ref().is_some_and(|e| truthy(e.opposition_per_target_unrest))
                && self.faction_enhancement_targets(source)?.contains(&conflict.initiator_seat)
            {
                sources += 1.0;
            }
            discord |= source.zone == ZoneName::Agenda && !source.face_down && !self.host_text_blanked(source)?
                && behavior.agenda.as_ref().is_some_and(|a| truthy(a.foment_discord));
        }
        if self.state.phase == PhaseName::Resolution && !conflict.multi_side && discord {
            sources += 5.0;
        }
        Ok(sources * faction(&self.state, &conflict.initiator_seat)?.unrest as f64)
    }

    // ts: Engine.seasonsOpposition
    pub(super) fn seasons_opposition(&self, conflict: &ConflictState) -> EngineResult<f64> {
        if conflict.multi_side {
            return Ok(0.0);
        }
        let mut total = 0.0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| e.attachment_policy == Some(EnhancementBehaviorAttachmentPolicy::Seasons))
                })
                && conflict.seasons_sources.iter().flatten().any(|r| r.id == source.id && r.generation == source.entry_generation)
                && source.controller_seat != conflict.initiator_seat
                && !source.seasons_exclusions.iter().flatten().any(|e| {
                    e.generation.0 == source.entry_generation as f64 && e.conflict_id == conflict.id
                })
            {
                total += self.faction_mark_total(faction(&self.state, &source.controller_seat)?, MarkName::Destiny)?;
            }
        }
        Ok(total)
    }

    // ts: Engine.conflictStrength
    /// The support and opposition totals.
    pub(crate) fn conflict_strength(&self, conflict: &ConflictState) -> EngineResult<(f64, f64)> {
        self.strength_scope_guard(conflict)?;
        let printed_support = match conflict.printed_source.as_deref() {
            Some(source) if source.kind == ConflictStatePrintedSourceKind::Sebastian => {
                match conflict.target_card_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                    Some(target) if self.in_play(target) && Some(target.entry_generation) == conflict.target_card_generation => {
                        self.mark_total(target, MarkName::Destiny)?
                    }
                    _ => 0.0,
                }
            }
            _ => 0.0,
        };
        let mut support = printed_support + conflict.initiation_automatic_support.unwrap_or(0) as f64;
        let distrust = self.distrust_opposition(conflict)?;
        let (adjusted_support, adjusted_opposition) = self.strength_adjustment_totals(conflict)?;
        support += adjusted_support;
        let printed = printed_conflict(conflict)?;
        let rule = conflict_part(&printed);
        let text_active = !truthy(conflict.declaration_blanked_at_reveal);
        if text_active && rule.is_some_and(|rule| truthy(rule.support_babylon_half)) {
            support += (self.effective_babylon_influence()?.0 / 2.0).ceil();
        }
        let automatic_opposition = if text_active && rule.is_some_and(|rule| truthy(rule.death_of_kosh)) {
            match self.conflict_card(conflict) {
                Some(source) => self.play_vorlon_influence(&conflict.initiator_seat, source)?,
                None => self.state.vorlon_influence as f64,
            }
        } else {
            conflict.automatic_opposition as f64
        };
        let mut opposition = distrust + adjusted_opposition + automatic_opposition
            + self.intrigue_policy_opposition(conflict);
        let resolution = self.state.phase == PhaseName::Resolution;
        for source in self.state.instances.values() {
            if resolution
                && let Some(automatic) = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.automatic_opposition_to_controller_target)
                })
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.conflict_targets_controller(conflict, &source.controller_seat)?
            {
                opposition += automatic.0;
            }
            let Some(effect) = self.behavior(source)?.and_then(|b| {
                b.group
                    .as_ref()
                    .and_then(|g| g.automatic_opposition_when_controller_targeted.clone())
            }) else {
                continue;
            };
            if effect.conflict_type == conflict.r#type
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.conflict_targets_controller(conflict, &source.controller_seat)?
            {
                opposition += effect.amount.0;
            }
        }
        if let Some(reference) = conflict.host_military_opposition.as_ref()
            && let Some(host) = self.state.instances.get(&reference.id)
            && self.in_play(host)
            && host.entry_generation == reference.generation
        {
            let definition = self.def(host)?;
            opposition += self
                .reader()
                .current_ability(host, &definition, AbilityName::Military)?;
        }
        if resolution && conflict.r#type == "intrigue" && !conflict.multi_side {
            for source in self.timing_enhancements()? {
                if !self.behavior(source)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| truthy(e.underground_resistance))) {
                    continue;
                }
                let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else { continue };
                if self.in_play(host)
                    && host.controller_seat == conflict.initiator_seat
                    && !self.loyal_to(host, Some(&faction(&self.state, &host.controller_seat)?.race))?
                {
                    let definition = self.def(host)?;
                    opposition += (self.reader().current_ability(host, &definition, AbilityName::Military)? / 5.0).ceil();
                }
            }
        }
        opposition += self.shadow_mark_opposition(conflict)?;
        opposition += self.unrest_opposition(conflict)? + self.seasons_opposition(conflict)?;
        if text_active && rule.is_some_and(|rule| rule.cosmic_outcome == Some(ConflictBehaviorCosmicOutcome::AttackBabylon)) {
            opposition += self.effective_babylon_influence()?.0;
        }
        if text_active && let Some(source) = self.conflict_card(conflict)
            && self.behavior(source)?.as_ref().and_then(|behavior| behavior.conflict.as_ref())
                .is_some_and(|rule| truthy(rule.rebellion_location))
            && let Some(target) = conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id))
            && self.in_play(target) && Some(target.entry_generation) == conflict.rebellion_target_generation
        {
            let definition = self.def(target)?;
            opposition += (self.reader().current_ability(target, &definition, AbilityName::Military)? / 5.0).ceil();
        }
        let card_behavior = match self.conflict_card(conflict) {
            Some(card) => self.behavior(card)?,
            None => None,
        };
        if let Some(card_rule) = conflict_part(&card_behavior) {
            if let Some(marks) = card_rule.automatic_support_from_target_faction_marks.as_ref()
                && let Some(seat) = conflict.target_faction_seat.as_deref()
            {
                support += self.faction_mark_total(faction(&self.state, seat)?, marks.mark)? * marks.multiplier.0;
            }
            if truthy(card_rule.add_target_current_military_to_opposition)
                && let Some(target) = self.live_conflict_card_target(conflict)
            {
                let definition = self.def(target)?;
                opposition += self.reader().current_ability(target, &definition, AbilityName::Military)?;
            }
            if truthy(card_rule.add_target_printed_military_to_opposition)
                && let Some(location) = conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id))
            {
                opposition += self.def(location)?.printed_abilities.military.unwrap_or(0) as f64;
            }
        }
        if let Some(source) = self.conflict_card(conflict)
            && let Some(marks) = self.behavior(source)?.as_ref()
                .and_then(|behavior| behavior.conflict.as_ref())
                .and_then(|rule| rule.automatic_support_marks.clone())
        {
            support += self.faction_mark_total(faction(&self.state, &conflict.initiator_seat)?, marks.actor)?;
            if let Some(target) = self.live_conflict_card_target(conflict) {
                support += self.mark_total(target, marks.target)?;
            }
        }
        if let Some(host) = conflict
            .target_card_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        {
            for attached in self.state.instances.values() {
                if attached.attached_to.as_deref() != Some(host.id.as_str()) {
                    continue;
                }
                let bonus = self.behavior(attached)?.and_then(|b| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.host_automatic_opposition_when_targeted)
                });
                if let Some(bonus) = bonus {
                    opposition += bonus.0;
                }
            }
        }
        opposition += self.universal_policeman_opposition(conflict)?;
        for commitment in &conflict.commitments {
            let amount = self.contribution(commitment, conflict)?;
            match commitment.role {
                CommitmentRole::Oppose => {
                    opposition += amount + self.participant_fleet_opposition_bonus(commitment, conflict)?;
                }
                CommitmentRole::Support => {
                    if commitment.seat_id == conflict.initiator_seat
                        || commitment.side_seat == conflict.initiator_seat
                    {
                        support += amount;
                    } else {
                        opposition += amount;
                    }
                }
                CommitmentRole::Attack
                | CommitmentRole::Leader
                | CommitmentRole::Participant => {}
            }
        }
        for binding in conflict.supplied_strength.iter().flatten() {
            let amount = self.contribution(binding, conflict)?;
            if binding.role == CommitmentRole::Oppose
                || binding.side_seat != conflict.initiator_seat
            {
                opposition += amount;
            } else {
                support += amount;
            }
        }
        support += self.ongoing_manifest_support(conflict)?;
        if text_active && rule.is_some_and(|rule| rule.continuity_policy == Some(ContinuityCardPolicy::DestroyBabylon)) {
            opposition += 5.0 * self.effective_babylon_influence()?.0;
        }
        if text_active && rule.is_some_and(|rule| rule.continuity_policy == Some(ContinuityCardPolicy::Maintain)) {
            opposition = 0.0;
        }
        if self.state.phase == PhaseName::Resolution
            && conflict.agenda_victory_war_vote.as_ref().is_some_and(|vote| vote.passed)
            && !truthy(conflict.declaration_blanked_at_reveal)
        {
            support *= 2.0;
        }
        if !truthy(conflict.declaration_blanked_at_reveal) {
            match conflict.recurring_kind {
                Some(ConflictStateRecurringKind::Cloud) => {
                    support += 75.0 + self.state.shadow_influence as f64;
                }
                Some(ConflictStateRecurringKind::Killer) => {
                    support += 75.0 + self.state.vorlon_influence as f64;
                }
                Some(ConflictStateRecurringKind::Thirdspace) => {
                    support += 10.0 * active_factions(&self.state).count() as f64;
                }
                _ => {}
            }
        }
        if let Some(base) = conflict.prolonged_base.as_ref() {
            support += base.support as f64;
            opposition += base.opposition as f64;
        }
        Ok((support, opposition))
    }

    pub(super) fn contribution_probe(
        &self,
        commitment: &Commitment,
        conflict: &ConflictState,
    ) -> EngineResult<f64> {
        self.strength_scope_guard(conflict)?;
        self.contribution(commitment, conflict)
    }

    // ts: Engine.responseTerrorBonus
    fn response_terror_bonus(&self, card: &CardInstance, conflict: &ConflictState, commitment: &Commitment, ability: AbilityName) -> EngineResult<f64> {
        if self.state.phase != PhaseName::Resolution || commitment.role != CommitmentRole::Oppose {
            return Ok(0.0);
        }
        let definition = self.def(card)?;
        if definition.primary_type != CardType::Character || card.neutralized || self.host_blocks_ability_increases(card)? {
            return Ok(0.0);
        }
        let mut bonus = 0.0;
        for entry in conflict.response_terror.iter().flatten() {
            if entry.actor == card.controller_seat && action_active(&self.state, entry.action_id.as_deref()) {
                bonus += self.reader().effective_printed_ability(card, &definition, ability)?;
            }
        }
        Ok(bonus)
    }

    // ts: Engine.contribution
    /// The Resolution-only terms apply by the phase, as in TypeScript.
    pub(crate) fn contribution(&self, commitment: &Commitment, conflict: &ConflictState) -> EngineResult<f64> {
        if !matches!(
            commitment.role,
            CommitmentRole::Support | CommitmentRole::Oppose
        ) || !action_active(&self.state, commitment.card_action_id.as_deref())
        {
            return Ok(0.0);
        }
        guard(
            self.state.phase == PhaseName::Resolution
                && self.state.abandoned_sources.iter().flatten().next().is_some()
                && conflict.modifiers.iter().flatten().any(|modifier| {
                    modifier.kind == ConflictModifierKind::Demons
                }),
            "conflictStrength: a scoped Holo-Demons modifier",
        )?;
        if self.state.phase == PhaseName::Resolution
            && conflict.commitments.iter().any(|entry| std::ptr::eq(entry, commitment))
            && commitment.seat_id != conflict.initiator_seat
            && self.has_current_duel(conflict)
            && !self.conflict_targets_controller(conflict, &commitment.seat_id)?
        {
            guard(self.state.abandoned_sources.iter().flatten().next().is_some(), "conflictStrength: a scoped Duel")?;
            return Ok(0.0);
        }
        if self.state.phase == PhaseName::Resolution
            && (self.momentum_suppresses(conflict, commitment)
                || conflict.modifiers.iter().flatten().any(|modifier| {
                    modifier.kind == ConflictModifierKind::Demons && modifier.turn == self.state.turn
                        && modifier.canceled != Some(true)
                        && commitment.unpaid_conflict_modifiers.iter().flatten().any(|id| id == &modifier.id)
                }))
        {
            return Ok(0.0);
        }
        if self.participation_effect_suppresses(commitment, conflict)? {
            return Ok(0.0);
        }
        let Some(card) = self.state.instances.get(&commitment.instance_id) else {
            return Ok(0.0);
        };
        // A full-ability participant counts as unneutralized and undamaged in the Resolution round.
        let full = self.state.phase == PhaseName::Resolution
            && self.active_participant_policies().iter().any(|policy| {
                policy.kind == ParticipationPolicyKind::FullAbility
                    && policy.target_id.as_deref() == Some(card.id.as_str())
                    && policy.generation == Some(card.entry_generation)
            });
        if card.neutralized && !full
            || !self.in_play(card)
            || commitment
                .entry_generation
                .is_some_and(|generation| generation != card.entry_generation)
        {
            return Ok(0.0);
        }
        let definition = self.def(card)?;
        let substitute_psi = self.state.phase == PhaseName::Resolution
            && self.state.participation_effects.iter().flatten().any(|effect| {
                effect.kind == crate::model::ParticipationEffectKind::ResolutionPsi
                    && effect.turn == self.state.turn
                    && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && effect.target_id.as_deref() == Some(card.id.as_str())
                    && effect.generation == Some(card.entry_generation)
                    && action_active(&self.state, effect.action_id.as_deref())
            });
        if substitute_psi {
            guard(self.state.abandoned_sources.iter().flatten().next().is_some(), "resolutionPsi: abandoned sources")?;
        }
        let source = if substitute_psi { AbilityName::Psi } else { commitment.source_ability };
        let as_ability = if substitute_psi { AbilityName::Psi } else { commitment.as_ability };
        if self.participation_ability_banned(card, conflict, source, as_ability, false) {
            return Ok(0.0);
        }
        let terror = self.response_terror_bonus(card, conflict, commitment, source)?;
        let mut value = if terror == 0.0 && !full {
            self.reader().current_ability(card, &definition, source)?
        } else {
            // ts: the restored and healed copy, read on a viewed state
            let mut viewed = (*self.state).clone();
            let healed = viewed.instances.get_mut(&card.id)
                .ok_or(EngineError::Invariant("responseTerrorBonus: the participant"))?;
            if full {
                healed.neutralized = false;
                healed.normal_damage = 0;
            }
            let delta = &mut healed.printed_delta;
            let slot = match source {
                AbilityName::Diplomacy => &mut delta.diplomacy,
                AbilityName::Intrigue => &mut delta.intrigue,
                AbilityName::Military => &mut delta.military,
                AbilityName::Psi => &mut delta.psi,
                AbilityName::Leadership => &mut delta.leadership,
            };
            if terror != 0.0 {
                *slot = Some(slot.unwrap_or(0) + super::helpers::safe_integer(terror, "printedDelta")?);
            }
            let healed = viewed.instances.get(&card.id)
                .ok_or(EngineError::Invariant("responseTerrorBonus: the participant"))?;
            self.reader_over(&viewed).current_ability(healed, &definition, source)?
        };
        let printed = printed_conflict(conflict)?;
        let rule = conflict_part(&printed);
        let text_resolution = self.state.phase == PhaseName::Resolution && !truthy(conflict.declaration_blanked_at_reveal);
        // A character whose Psi a Subtle conflict doubles is not doubled by other effects.
        let subtle = text_resolution && source == AbilityName::Psi && conflict.politics_double.iter().flatten()
            .any(|entry| entry.id == card.id && entry.generation == card.entry_generation);
        if subtle {
            value *= 2.0;
        }
        let diplomat = text_resolution && source == AbilityName::Diplomacy && definition.primary_type == CardType::Character;
        if diplomat
            && rule.is_some_and(|rule| rule.late_conflict_kind == Some(ConflictBehaviorLateConflictKind::Legitimacy))
            && conflict.target_race.is_some()
            && self.race(card)? == conflict.target_race
        {
            value *= 2.0;
        }
        if conflict_part(&printed_conflict(conflict)?)
            .is_some_and(|rule| truthy(rule.double_racial_diplomacy_at_resolution))
            && self.state.phase == PhaseName::Resolution
            && !truthy(conflict.declaration_blanked_at_reveal)
            && source == AbilityName::Diplomacy
            && definition.primary_type == CardType::Character
        {
            let initiator = faction(&self.state, &conflict.initiator_seat)?;
            let target_race = match (conflict.target_race.as_deref(), conflict.target_faction_seat.as_deref()) {
                (Some(race), _) => Some(race),
                (None, Some(seat)) => Some(faction(&self.state, seat)?.race.as_str()),
                (None, None) => None,
            };
            if self.reader().effective_loyalties(card, &definition)?.iter().any(|race| {
                let race = race.as_deref().unwrap_or_default();
                race == initiator.race.as_str() || Some(race) == target_race
            }) {
                value *= 2.0;
            }
        }
        if diplomat
            && rule.is_some_and(|rule| rule.civic_outcome == Some(ConflictBehaviorCivicOutcome::Opposition))
            && self.loyal_to(card, Some(&faction(&self.state, &conflict.initiator_seat)?.race))?
        {
            value *= 2.0;
        }
        if !subtle
            && self.state.phase == PhaseName::Resolution
            && truthy(commitment.highest_trait_ability)
            && self.highest_trait_participant(card, conflict)?
        {
            value *= 2.0;
        }
        if !subtle
            && self.state.phase == PhaseName::Resolution
            && commitment.role == CommitmentRole::Support
            && commitment.seat_id == conflict.initiator_seat
        {
            for modifier in conflict.modifiers.iter().flatten() {
                let modifier_type = match modifier.new_type {
                    Some(ability) => ability_text(ability),
                    None => conflict.r#type.as_str(),
                };
                if modifier.kind == ConflictModifierKind::Strange
                    && modifier.canceled != Some(true)
                    && modifier.turn == self.state.turn
                    && modifier_type == ability_text(as_ability)
                {
                    value *= 2.0;
                }
            }
        }
        if truthy(commitment.half_contribution) && !substitute_psi {
            value = (value / 2.0).ceil();
        }
        // The role is support or oppose: other entries returned 0 above.
        if source == AbilityName::Psi {
            value += self.sustained_psi_modifier(card, true);
        }
        if source != as_ability && !self.host_blocks_ability_increases(card)? {
            value += self.reader().marked_supporter_opposition_bonus(card, as_ability.into())?;
        }
        if conflict.status == ConflictStateStatus::Canceled {
            return Ok(0.0);
        }
        let resolution = self.state.phase == PhaseName::Resolution;
        if resolution {
            value = self.resolution_contribution(commitment, conflict, card, value, subtle)?;
        }
        if commitment.role == CommitmentRole::Support && source == AbilityName::Diplomacy {
            for attached in self.state.instances.values() {
                if attached.attached_to.as_deref() == Some(card.id.as_str())
                    && self.in_play(attached)
                    && !attached.neutralized
                    && !self.host_text_blanked(attached)?
                    && let Some(bonus) = self.behavior(attached)?.and_then(|b| {
                        b.aftermath
                            .as_ref()
                            .and_then(|a| a.host_diplomacy_support)
                    })
                {
                    value += bonus.0;
                }
            }
        }
        if resolution && commitment.role == CommitmentRole::Support {
            value += conflict
                .fleet_resolution_bonuses
                .iter()
                .flatten()
                .filter(|bonus| bonus.id == card.id && bonus.generation == card.entry_generation)
                .map(|bonus| bonus.amount as f64)
                .sum::<f64>();
        }
        if commitment.role == CommitmentRole::Oppose {
            value += self.dangerous_game_bonus(card, conflict)?;
            let initiator = faction(&self.state, &conflict.initiator_seat)?;
            for seat in active_factions(&self.state) {
                if seat.seat_id != initiator.seat_id
                    && seat.race == initiator.race
                    && self.loyal_to(card, Some(&seat.race))?
                    && !self.state.civil_war_races.contains(&seat.race)
                    && let Some(bonus) = self
                        .active_agenda(seat)?
                        .and_then(|a| a.same_race_foreign_conflict_opposition)
                {
                    value += bonus.0;
                }
            }
        }
        if resolution && commitment.role == CommitmentRole::Support {
            for policy in self.active_participant_policies() {
                if policy.conflict_id.as_deref() != Some(conflict.id.as_str()) {
                    continue;
                }
                if policy.kind == ParticipationPolicyKind::AboveItAll
                    && policy.target_id.as_deref() == Some(card.id.as_str())
                    && policy.generation == Some(card.entry_generation)
                    && commitment.side_seat == policy.actor_seat
                {
                    value += 3.0;
                }
                if policy.kind == ParticipationPolicyKind::Vip && !card.neutralized && self.vip_character(card, &definition)? {
                    value += 5.0;
                }
            }
        }
        let character = definition.primary_type == CardType::Character;
        if character {
            let turn = self.state.turn as f64;
            let reduced: f64 = conflict
                .character_contribution_reductions
                .iter()
                .flatten()
                .filter(|e| {
                    e.turn.0 == turn && action_active(&self.state, e.card_action_id.as_deref())
                })
                .map(|e| e.amount.0)
                .sum();
            value = js::max(0.0, value - reduced);
        }
        if resolution && commitment.role == CommitmentRole::Support {
            let halves = self.active_participation_effects().filter(|effect| {
                effect.kind == crate::model::ParticipationEffectKind::NextFleetHalf
                    && effect.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && truthy(effect.consumed)
                    && effect.target_id.as_deref() == Some(card.id.as_str())
                    && effect.generation == Some(card.entry_generation)
                    && effect.trigger_action_id == commitment.card_action_id
            }).count();
            if halves > 0 {
                value = (value / 2f64.powi(i32::try_from(halves).unwrap_or(i32::MAX))).ceil();
            }
        }
        if commitment.role == CommitmentRole::Support
            && conflict.initiator_seat != card.controller_seat
            && character
            && let Some(bonus) = self
                .active_agenda(faction(&self.state, &card.controller_seat)?)?
                .and_then(|a| a.foreign_character_support)
        {
            value += bonus.0;
        }
        if commitment.role == CommitmentRole::Support {
            for (_, spec) in self.support_affinity_sources(card)? {
                if self.support_affinity_applies(card, &spec, conflict)? {
                    value += spec.support.0;
                }
            }
        }
        if text_resolution
            && rule.is_some_and(|rule| rule.ranked_resolution == Some(ConflictBehaviorRankedResolution::Wheel))
            && commitment.role == CommitmentRole::Support
            && conflict.commitments.iter().any(|entry| std::ptr::eq(entry, commitment))
            && character
        {
            for ability in ABILITIES {
                if ability != source {
                    value += self.reader().current_ability(card, &definition, ability)?;
                }
            }
        }
        if text_resolution && let Some(cap) = rule.and_then(|rule| rule.participant_resolution_cap) {
            value = js::min(cap.0, value);
        }
        Ok(value)
    }

    /// The doublings and bonuses `contribution` adds only in the Resolution round, applied in
    /// TypeScript's order to the value after the half contribution.
    fn resolution_contribution(
        &self,
        commitment: &Commitment,
        conflict: &ConflictState,
        card: &CardInstance,
        mut value: f64,
        subtle: bool,
    ) -> EngineResult<f64> {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let opposing = commitment.role == CommitmentRole::Oppose;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
        if !subtle
            && !blanked
            && opposing
            && character
                .and_then(|c| c.double_opposition_when_controller_targeted.as_ref())
                .is_some_and(|ability| {
                    serde_json::to_value(ability).is_ok_and(|v| v == conflict.r#type.as_str())
                })
            && self.conflict_targets_controller(conflict, &card.controller_seat)?
        {
            value *= 2.0;
        }
        for modifier in conflict.modifiers.iter().flatten() {
            if !subtle
                && modifier.kind == ConflictModifierKind::Cost
                && modifier.canceled != Some(true)
                && modifier.turn == self.state.turn
                && modifier.recipient.as_ref().is_some_and(|recipient| {
                    recipient.id == card.id && recipient.generation == card.entry_generation
                })
            {
                guard(
                    self.state.abandoned_sources.iter().flatten().next().is_some(),
                    "conflictStrength: a scoped cost modifier",
                )?;
                value *= 2.0;
            }
        }
        if !subtle && card.resolution_double {
            value *= 2.0;
        }
        if !truthy(conflict.declaration_blanked_at_reveal)
            && conflict_part(&printed_conflict(conflict)?).is_some_and(|rule| {
                rule.resolution_package == Some(crate::model::ConflictBehaviorResolutionPackage::ArrestDissidents)
            })
            && self.def(card)?.primary_type == CardType::Fleet
            && self.loyal_to(card, Some(&faction(&self.state, &conflict.initiator_seat)?.race))?
        {
            value *= 2.0;
        }
        if !subtle && !blanked && commitment.role == CommitmentRole::Support
            && let Some(trait_name) = character
                .and_then(|rule| rule.double_contribution_while_supporting_trait_at_resolution.as_deref())
                .filter(|name| !name.is_empty())
        {
            let trait_name = trait_name.to_lowercase();
            let matches_trait = |entry: &String| entry.to_lowercase().contains(&trait_name);
            let matched = if let Some(traits) = &conflict.initiating_card_traits {
                traits.iter().any(matches_trait)
            } else if let Some(source) = self.conflict_card(conflict) {
                self.def(source)?.bold_traits.iter().any(matches_trait)
            } else {
                false
            };
            if matched {
                value *= 2.0;
            }
        }
        if conflict.status == ConflictStateStatus::Canceled {
            return Ok(value);
        }
        if opposing
            && card
                .fleet_mode
                .is_some_and(|mode| serde_json::to_value(mode).is_ok_and(|v| v == "opposition"))
            && !blanked
            && fleet.is_some_and(|f| truthy(f.sponsor_mode_choice))
            && self.conflict_targets_controller(conflict, &card.controller_seat)?
        {
            value += 4.0;
        }
        if commitment.role == CommitmentRole::Support
            && !blanked
            && let Some(extra) = fleet.and_then(|f| f.resolution_support.as_ref()).filter(|extra| !truthy(extra.optional))
        {
            let traits = match &conflict.initiating_card_traits {
                Some(traits) => traits.clone(),
                None => match self.conflict_card(conflict) {
                    Some(source) => self.def(source)?.bold_traits.clone(),
                    None => Vec::new(),
                },
            };
            if traits.iter().any(|name| {
                let name = name.to_lowercase();
                extra.traits.iter().any(|wanted| name.contains(&wanted.to_lowercase()))
            }) {
                value += extra.amount.0;
            }
        }
        Ok(value)
    }

    // ts: Engine.conflictEstimateBlocked
    pub(crate) fn conflict_estimate_blocked(&self, conflict: &ConflictState) -> bool {
        conflict.face_down
            || conflict.status != ConflictStateStatus::Initiated
            || self
                .state
                .instances
                .values()
                .any(|card| card.face_down && self.in_play(card))
    }

    // ts: Engine.multilateralSides
    pub(crate) fn multilateral_sides(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let printed = printed_conflict(conflict)?;
        let kind = conflict_part(&printed).and_then(|rule| rule.multilateral_outcome);
        let race = faction(&self.state, &conflict.initiator_seat)?.race.clone();
        Ok(active_factions(&self.state)
            .filter(|seat| match kind {
                Some(ConflictBehaviorMultilateralOutcome::Fight) => conflict
                    .multilateral_targets
                    .as_ref()
                    .is_some_and(|targets| targets.contains(&seat.seat_id)),
                Some(ConflictBehaviorMultilateralOutcome::Elections | ConflictBehaviorMultilateralOutcome::Internecine) => seat.race == race,
                _ => true,
            })
            .map(|seat| seat.seat_id.clone())
            .collect())
    }

    // ts: Engine.liveMultiSideTotals
    /// Side totals in JS insertion order. Manifest support is left to the scope guard.
    pub(crate) fn live_multi_side_totals(&self, conflict: &ConflictState) -> EngineResult<Vec<(String, f64)>> {
        self.strength_scope_guard(conflict)?;
        fn add(sides: &mut Vec<(String, f64)>, seat: &str, amount: f64) {
            match sides.iter_mut().find(|(name, _)| name == seat) {
                Some((_, total)) => *total += amount,
                None => sides.push((seat.to_owned(), amount)),
            }
        }
        let printed = printed_conflict(conflict)?;
        let rule = conflict_part(&printed);
        let mut sides = Vec::new();
        if rule.is_some_and(|rule| rule.ranked_resolution.is_some()) {
            sides.extend(active_factions(&self.state).map(|seat| (seat.seat_id.clone(), 0.0)));
        }
        let manifest = self.ongoing_manifest_support(conflict)?;
        if manifest != 0.0 {
            add(&mut sides, &conflict.initiator_seat, manifest);
        }
        for (effect, amount) in self.active_strength_adjustments(conflict)? {
            if effect.role == SupportOrOppose::Support
                && let Some(side) = effect.side_seat.as_deref().filter(|side| !side.is_empty())
            {
                add(&mut sides, side, amount);
            }
        }
        if let Some(automatic) = conflict.initiation_automatic_support.filter(|value| *value != 0) {
            add(&mut sides, &conflict.initiator_seat, automatic as f64);
        }
        for entry in conflict.commitments.iter().chain(conflict.supplied_strength.iter().flatten()) {
            add(&mut sides, &entry.side_seat, self.contribution(entry, conflict)?);
        }
        if let Some(kind) = rule.and_then(|rule| rule.multilateral_outcome) {
            let allowed = self.multilateral_sides(conflict)?;
            for id in &allowed {
                add(&mut sides, id, 0.0);
            }
            sides.retain(|(id, _)| allowed.contains(id));
            if kind == ConflictBehaviorMultilateralOutcome::Explore && self.state.phase == PhaseName::Resolution {
                let reduction = 15.0 * self.state.vorlon_influence as f64;
                for (_, total) in &mut sides {
                    *total = (*total - reduction).max(0.0);
                }
            }
        }
        if let Some(base) = &conflict.prolonged_base {
            for (seat, amount) in base.sides.iter() {
                add(&mut sides, seat, amount.0);
            }
        }
        Ok(sides)
    }

    // ts: Engine.sideStandingPhrase
    pub(crate) fn side_standing_phrase(
        &self,
        conflict: &ConflictState,
        side: &str,
    ) -> EngineResult<String> {
        if self.conflict_estimate_blocked(conflict) {
            return Ok("standing concealed".to_owned());
        }
        if conflict.multi_side {
            let total = self.live_multi_side_totals(conflict)?;
            let side = total.iter().find(|(seat, _)| seat == side).map_or(0.0, |(_, amount)| *amount);
            return Ok(format!("that side is {}", number_to_string(side)));
        }
        let (support, opposition) = self.conflict_strength(conflict)?;
        Ok(if side == "oppose" {
            format!("opposition is {}", number_to_string(opposition))
        } else {
            format!("support is {}", number_to_string(support))
        })
    }

    fn conflict_card(&self, conflict: &ConflictState) -> Option<&CardInstance> {
        conflict
            .card_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
    }

    // ts: Engine.conflictPublicName
    /// The name a viewer who may see the conflict reads.
    pub(crate) fn conflict_public_name(&self, conflict: &ConflictState) -> EngineResult<String> {
        let printed = printed_conflict(conflict)?;
        let rule = conflict_part(&printed);
        // ts: Engine.drakhConflictName
        if let Some(chosen) = &conflict.chosen_participation_abilities
            && rule.is_some_and(|r| truthy(r.choose_participation_abilities))
        {
            let names: Vec<&str> = chosen.iter().map(|ability| ability_text(*ability)).collect();
            return Ok(format!("Work of the Wicked ({})", names.join(" / ")));
        }
        if rule.is_some_and(|r| truthy(r.pawn_conflict)) {
            return Ok("The Secret Masters".to_owned());
        }
        if conflict.target_conflict_id.is_some() {
            return Ok("Taking Credit".to_owned());
        }
        if let Some(source) = conflict.printed_source.as_deref() {
            use crate::model::ConflictStatePrintedSourceKind as Kind;
            let named = source
                .snapshot
                .as_deref()
                .and_then(|snapshot| self.content.definition(&snapshot.definition_id))
                .map(|definition| definition.name.clone());
            let name = named.unwrap_or_else(|| {
                match source.kind {
                    Kind::Arthur => "King Arthur",
                    Kind::Sebastian => "Sebastian",
                    Kind::MediaCircus => "Media Circus",
                    Kind::Knowledge => "Seeking Knowledge",
                }
                .to_owned()
            });
            return Ok(format!("{name}: {}", conflict.r#type));
        }
        if let Some(elder) = conflict.elder_target {
            return Ok(format!(
                "Military against {}",
                match elder {
                    ShadowOrVorlon::Shadow => "the Shadows",
                    ShadowOrVorlon::Vorlon => "the Vorlons",
                }
            ));
        }
        match self.conflict_card(conflict) {
            Some(card) => Ok(self.def(card)?.name.clone()),
            None => Ok(conflict.r#type.clone()),
        }
    }

    // ts: Engine.conflictTitle
    pub(crate) fn conflict_title(
        &self,
        conflict: &ConflictState,
        actor: &str,
    ) -> EngineResult<String> {
        let target = self.public_conflict_target_label(conflict, actor)?;
        let against = target
            .filter(|target| !target.is_empty())
            .map(|target| format!(" against {target}"))
            .unwrap_or_default();
        Ok(format!(
            "{}, started by {}{against}",
            self.conflict_short_name(conflict, actor)?,
            self.name(&conflict.initiator_seat)
        ))
    }

    // ts: Engine.conflictShortName
    pub(crate) fn conflict_short_name(&self, conflict: &ConflictState, actor: &str) -> EngineResult<String> {
        if conflict.face_down && conflict.initiator_seat != actor {
            return Ok("a face-down conflict".to_owned());
        }
        let base = self.conflict_public_name(conflict)?;
        Ok(
            if self.conflict_card(conflict).is_some()
                && !conflict.r#type.is_empty()
                && base.to_lowercase() != conflict.r#type.to_lowercase()
            {
                format!("{base} ({})", conflict.r#type)
            } else {
                base
            },
        )
    }

    pub(crate) fn public_conflict_target_label(
        &self,
        conflict: &ConflictState,
        you: &str,
    ) -> EngineResult<Option<String>> {
        self.public_conflict_target_label_for_viewer(conflict, Some(you))
    }

    // ts: Engine.publicConflictTargetLabel
    pub(super) fn public_conflict_target_label_for_viewer(
        &self,
        conflict: &ConflictState,
        you: Option<&str>,
    ) -> EngineResult<Option<String>> {
        if conflict.face_down && you != Some(conflict.initiator_seat.as_str()) {
            return Ok(None);
        }
        if let Some(elder) = conflict.elder_target {
            return Ok(Some(elder_name(elder).to_owned()));
        }
        if let Some((first, second)) = conflict.pair_targets.as_ref() {
            return Ok(Some(format!("{} and {}", self.name(first), self.name(second))));
        }
        if let Some(seat) = conflict
            .target_faction_seat
            .as_deref()
            .filter(|seat| !seat.is_empty())
        {
            return Ok(Some(self.name(seat)));
        }
        if let Some(race) = conflict.target_race.as_ref().filter(|r| !r.is_empty()) {
            return Ok(Some(race.clone()));
        }
        let Some(target) = conflict
            .target_card_id
            .as_deref()
            .or(conflict.target_location_id.as_deref())
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(None);
        };
        // ts: Engine.participantIdentity, without revealAll
        let revealed = !target.face_down
            || you == Some(target.controller_seat.as_str())
            || target.neutralized
            || matches!(target.zone, ZoneName::Discard | ZoneName::Removed);
        Ok(Some(if revealed {
            self.def(target)?.name.clone()
        } else {
            "a hidden card".to_owned()
        }))
    }

    // ts: Engine.participationLabel
    /// With `conflictTitle`.
    pub(crate) fn participation_label(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<String> {
        let actor = card.controller_seat.as_str();
        let mut short = format!(
            "{}, started by {}",
            self.conflict_short_name(conflict, actor)?,
            self.name(&conflict.initiator_seat)
        );
        if let Some(target) = self
            .public_conflict_target_label(conflict, actor)?
            .filter(|t| !t.is_empty())
        {
            short.push_str(" against ");
            short.push_str(&target);
        }
        let who = self.def(card)?.name.clone();
        Ok(match role {
            SupportOrOppose::Oppose => format!(
                "Oppose {short} with {who} — {}.",
                self.side_standing_phrase(conflict, "oppose")?
            ),
            SupportOrOppose::Support if conflict.multi_side => {
                format!("Support a side of {short} with {who}.")
            }
            SupportOrOppose::Support => format!(
                "Support {short} with {who} — {}.",
                self.side_standing_phrase(conflict, &conflict.initiator_seat)?
            ),
        })
    }
}
