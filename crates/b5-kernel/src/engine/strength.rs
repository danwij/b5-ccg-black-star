//! Conflict strength in the Action round and the participation labels that report it (gameplay
//! spine, milestone 3).
//!
//! `conflictStrength` and `contribution` are translated for the Action round, where the
//! Resolution-only terms are zero by their own phase tests. The Resolution round itself and the
//! card mechanisms that change strength are sound guards.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, faction},
    participation::{conflict_part, printed_conflict},
    stat_reads::conflict_targets_controller,
};
use crate::model::{
    AbilityName, BehaviorIsaAftermathPolicy, CardInstance, CardType, Commitment, CommitmentRole,
    ConflictState, ConflictStateRecurringKind, ConflictStateStatus, MarkName, PhaseName,
    ShadowOrVorlon, SupportOrOppose, ZoneName,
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
    /// State, conflict and board mechanisms that change strength and are not translated.
    fn strength_scope_guard(&self, conflict: &ConflictState) -> EngineResult<()> {
        let state = &self.state;
        guard(
            state.phase == PhaseName::Resolution,
            "conflictStrength: the Resolution round",
        )?;
        guard(
            state
                .participation_effects
                .iter()
                .flatten()
                .any(|effect| effect.turn == state.turn),
            "conflictStrength: participation effects",
        )?;
        guard(
            filled(&state.conflict_policies),
            "conflictStrength: conflict policies",
        )?;

        guard(
            conflict.printed_source.is_some()
                || filled(&conflict.seasons_sources)
                || filled(&conflict.response_terror),
            "conflictStrength: a conflict mechanism",
        )?;
        let printed = printed_conflict(conflict)?;
        if let Some(rule) = conflict_part(&printed) {
            guard(
                truthy(rule.support_babylon_half)
                    || truthy(rule.death_of_kosh)
                    || rule.cosmic_outcome.is_some()
                    || rule.continuity_policy.is_some()
                    || rule
                        .require_faction_marks
                        .as_ref()
                        .is_some_and(|m| m.mark == MarkName::Shadow && m.amount > 0),
                "conflictStrength: a special conflict",
            )?;
        }
        let card_behavior = match self.conflict_card(conflict) {
            Some(card) => self.behavior(card)?,
            None => None,
        };
        if let Some(rule) = conflict_part(&card_behavior) {
            guard(
                truthy(rule.rebellion_location)
                    || rule.automatic_support_from_target_faction_marks.is_some()
                    || rule.automatic_support_marks.is_some()
                    || truthy(rule.add_target_current_military_to_opposition)
                    || truthy(rule.add_target_printed_military_to_opposition),
                "conflictStrength: a conflict card's strength text",
            )?;
        }
        guard(
            !self
                .reader()
                .active_isa_aftermaths(BehaviorIsaAftermathPolicy::UniversalPoliceman)?
                .is_empty(),
            "universalPolicemanOpposition",
        )?;
        for card in state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let Some(behavior) = self.behavior(card)? else {
                continue;
            };
            guard(
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|e| truthy(e.opposition_per_target_unrest)),
                "unrestOpposition",
            )?;
            guard(
                behavior.group.as_ref().is_some_and(|g| {
                    g.opposing_character_bonus_against_marked_supporter
                        .is_some()
                }),
                "markedSupporterOppositionBonus",
            )?;
            guard(
                behavior
                    .character
                    .as_ref()
                    .is_some_and(|c| c.support_affinity.is_some()),
                "supportAffinity",
            )?;
            guard(
                behavior
                    .fleet
                    .as_ref()
                    .is_some_and(|f| f.elder_conflict_opposition.is_some()),
                "elderConflictOpposition",
            )?;
        }
        Ok(())
    }

    // ts: Engine.conflictStrength
    /// The support and opposition totals.
    pub(crate) fn conflict_strength(&self, conflict: &ConflictState) -> EngineResult<(f64, f64)> {
        self.strength_scope_guard(conflict)?;
        let mut support = conflict.initiation_automatic_support.unwrap_or(0) as f64;
        // `distrustOpposition` is zero outside the Resolution round.
        let mut opposition = conflict.automatic_opposition as f64;
        let (adjusted_support, adjusted_opposition) = self.strength_adjustment_totals(conflict)?;
        support += adjusted_support;
        opposition += adjusted_opposition;
        for source in self.state.instances.values() {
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
                && conflict_targets_controller(&self.state, conflict, &source.controller_seat)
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
        for commitment in &conflict.commitments {
            let amount = self.contribution(commitment, conflict)?;
            match commitment.role {
                CommitmentRole::Oppose => opposition += amount,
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

    // ts: Engine.contribution
    /// In the Action round.
    fn contribution(&self, commitment: &Commitment, conflict: &ConflictState) -> EngineResult<f64> {
        if !matches!(
            commitment.role,
            CommitmentRole::Support | CommitmentRole::Oppose
        ) || !action_active(&self.state, commitment.card_action_id.as_deref())
        {
            return Ok(0.0);
        }
        let Some(card) = self.state.instances.get(&commitment.instance_id) else {
            return Ok(0.0);
        };
        if card.neutralized
            || !self.in_play(card)
            || commitment
                .entry_generation
                .is_some_and(|generation| generation != card.entry_generation)
        {
            return Ok(0.0);
        }
        let definition = self.def(card)?;
        let source = commitment.source_ability;
        let mut value = self.reader().current_ability(card, &definition, source)?;
        if truthy(commitment.half_contribution) {
            value = (value / 2.0).ceil();
        }
        guard(
            source == AbilityName::Psi
                && self
                    .state
                    .source_actions
                    .iter()
                    .flatten()
                    .any(|action| action.boost.is_some()),
            "sustainedPsiModifier",
        )?;
        if conflict.status == ConflictStateStatus::Canceled {
            return Ok(0.0);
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
        if commitment.role == CommitmentRole::Oppose {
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
        if commitment.role == CommitmentRole::Support
            && conflict.initiator_seat != card.controller_seat
            && character
            && let Some(bonus) = self
                .active_agenda(faction(&self.state, &card.controller_seat)?)?
                .and_then(|a| a.foreign_character_support)
        {
            value += bonus.0;
        }
        Ok(value)
    }

    // ts: Engine.conflictEstimateBlocked
    fn conflict_estimate_blocked(&self, conflict: &ConflictState) -> bool {
        conflict.face_down
            || conflict.status != ConflictStateStatus::Initiated
            || self
                .state
                .instances
                .values()
                .any(|card| card.face_down && self.in_play(card))
    }

    // ts: Engine.sideStandingPhrase
    fn side_standing_phrase(
        &self,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<String> {
        if self.conflict_estimate_blocked(conflict) {
            return Ok("standing concealed".to_owned());
        }
        guard(conflict.multi_side, "liveMultiSideTotals")?;
        let (support, opposition) = self.conflict_strength(conflict)?;
        Ok(match role {
            SupportOrOppose::Oppose => {
                format!("opposition is {}", number_to_string(opposition))
            }
            SupportOrOppose::Support => format!("support is {}", number_to_string(support)),
        })
    }

    fn conflict_card(&self, conflict: &ConflictState) -> Option<&CardInstance> {
        conflict
            .card_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
    }

    // ts: Engine.conflictPublicName
    /// The name a viewer who may see the conflict reads. A Drakh-named, pawn or Taking Credit
    /// conflict, or a printed source, is not translated.
    fn conflict_public_name(&self, conflict: &ConflictState) -> EngineResult<String> {
        let printed = printed_conflict(conflict)?;
        guard(
            conflict_part(&printed).is_some_and(|r| {
                truthy(r.pawn_conflict)
                    || (conflict.chosen_participation_abilities.is_some()
                        && truthy(r.choose_participation_abilities))
            }) || conflict.target_conflict_id.is_some()
                || conflict.printed_source.is_some(),
            "conflictPublicName",
        )?;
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

    // ts: Engine.conflictShortName
    fn conflict_short_name(&self, conflict: &ConflictState, actor: &str) -> EngineResult<String> {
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

    // ts: Engine.publicConflictTargetLabel
    fn public_conflict_target_label(
        &self,
        conflict: &ConflictState,
        you: &str,
    ) -> EngineResult<Option<String>> {
        if conflict.face_down && conflict.initiator_seat != you {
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
            || target.controller_seat == you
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
                self.side_standing_phrase(conflict, SupportOrOppose::Oppose)?
            ),
            SupportOrOppose::Support if conflict.multi_side => {
                format!("Support a side of {short} with {who}.")
            }
            SupportOrOppose::Support => format!(
                "Support {short} with {who} — {}.",
                self.side_standing_phrase(conflict, SupportOrOppose::Support)?
            ),
        })
    }
}
