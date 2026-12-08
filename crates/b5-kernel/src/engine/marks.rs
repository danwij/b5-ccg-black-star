//! Possessed marks (`stats.ts`, `contextual-marks.ts`, `mark-reinterpretation.ts`): a character's
//! marks with source-bestowed, conditional, contextual and purged grants, a faction's mark total,
//! and the Sheridan and Higher Calling reinterpretations.
//!
//! Mark counts are JavaScript numbers; translations sum them in `f64`.

use super::{
    blanking::{Reader, inactive_character_body, unstuck_placeholder},
    error::{EngineError, EngineResult},
    helpers::{action_active, card_in_play, controlled},
    stat_reads::{active, leaders_for_fleet, length, live_conflict, same_entry},
};
use crate::model::{
    CardDefinition, CardInstance, CardType, ContextualMarkGrant, ContextualMarkGrantAttacking,
    ContinuityCardPolicy, FactionState, MarkName, SustainedBoostSpecKind, ZoneName,
};
use std::borrow::Cow;

/// `marks[mark] ?? 0` as a number.
fn mark_of(marks: Option<&crate::model::PublicCardMarks>, mark: MarkName) -> f64 {
    // Mark counts are safe integers.
    marks.and_then(|marks| marks.get(mark)).unwrap_or(0) as f64
}

/// `(card.temporaryMarkGrants ?? []).filter(this mark, this turn or later).reduce(+amount)`.
fn temporary(card: &CardInstance, mark: MarkName, turn: i64) -> f64 {
    card.temporary_mark_grants
        .iter()
        .flatten()
        .filter(|grant| grant.mark == mark && grant.turn >= turn)
        .map(|grant| grant.amount as f64)
        .sum()
}

/// The shared core of `rawCharacterMarkCount` and the per-card read of `factionMarkCount`: the
/// basic marks and the attached grants, after the early returns both share.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AttachedScan {
    /// `effectAttachments(state, card.id, catalog)` (raw count).
    EffectAttachments,
    /// `Object.values(state.instances)` (faction count).
    AllInstances,
}

impl<'a> Reader<'a> {
    // ts: sheridanMarkCount (mark-reinterpretation.ts)
    /// Anna reinterprets possessed marks; she never purges or grants actual marks.
    pub(crate) fn sheridan_mark_count(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
        total: f64,
        raw_destiny: impl FnOnce() -> EngineResult<f64>,
    ) -> EngineResult<f64> {
        let state = self.state;
        if !matches!(mark, MarkName::Doom | MarkName::Destiny) || !active(card) {
            return Ok(total);
        }
        let mut applies = false;
        for action in state.source_actions.iter().flatten() {
            let Some(boost) = action.boost.as_ref() else {
                continue;
            };
            let Some(source) = state.instances.get(&action.source_id) else {
                continue;
            };
            if boost.spec.kind == SustainedBoostSpecKind::SheridanMarks
                && !action.stopped.unwrap_or(false)
                && action_active(state, Some(&action.id))
                && active(source)
                && source.entry_generation == action.generation
                && source.rotated
                && source.rotation_sequence == action.rotation_sequence
                && !self.card_text_blanked(source)?
                && boost.targets.iter().any(|target| {
                    target.id == card.id && target.generation == card.entry_generation
                })
            {
                applies = true;
                break;
            }
        }
        if !applies {
            return Ok(total);
        }
        if mark == MarkName::Destiny {
            return Ok(total.min(1.0));
        }
        Ok(total + 0f64.max(raw_destiny()? - 1.0))
    }

    // ts: characterMarkCount (stats.ts)
    pub(crate) fn character_mark_count(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let abandoned = self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if abandoned && !self.is_recipient(card) {
            return self
                .recipient_stat_read(card, |reader| reader.character_mark_count(card, mark));
        }
        let raw = self.raw_character_mark_count(card, mark)?;
        let reinterpreted = self.sheridan_mark_count(card, mark, raw, || self.raw_character_mark_count(card, MarkName::Destiny))?;
        Ok(reinterpreted * self.higher_calling_multiplier(card, mark)?)
    }

    // ts: higherCallingMultiplier (stats.ts)
    pub(crate) fn higher_calling_multiplier(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            return Ok(1.0);
        }
        if !matches!(mark, MarkName::Shadow | MarkName::Vorlon) {
            return Ok(1.0);
        }
        let character = match card.converted_card_type {
            Some(_) => false,
            None => self
                .effective_catalog_definition(card)?
                .is_some_and(|definition| definition.primary_type == CardType::Character),
        };
        if !character || !active(card) {
            return Ok(1.0);
        }
        Ok(
            if self
                .continuity_cards(ContinuityCardPolicy::HigherCalling)?
                .is_empty()
            {
                1.0
            } else {
                2.0
            },
        )
    }

    /// The printed marks of an Unstuck in Time placeholder.
    fn placeholder_marks(&self, card: &'a CardInstance, mark: MarkName) -> EngineResult<f64> {
        let definition = self.definition_of(card)?;
        Ok(if definition.pictured_marks_only {
            0.0
        } else {
            mark_of(Some(&definition.printed_marks), mark)
        })
    }

    /// `basic + max(0, granted - purgedAttached)` for a card past the shared early returns, or
    /// `None` when a source-bestowed card is attached (it holds no marks of its own).
    fn possessed_marks(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
        ambassador: Option<bool>,
        scan: AttachedScan,
    ) -> EngineResult<Option<f64>> {
        let state = self.state;
        let behavior = self.strict_behavior(card)?;
        let enhancement = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref());
        let aftermath = behavior
            .as_ref()
            .and_then(|behavior| behavior.aftermath.as_ref());
        let group = behavior
            .as_ref()
            .and_then(|behavior| behavior.group.as_ref());
        let bestowed = enhancement
            .is_some_and(|effect| effect.host_grants_printed_marks.unwrap_or(false))
            || aftermath.is_some_and(|effect| effect.host_grants_printed_marks.unwrap_or(false));
        let group_bestowed = behavior
            .as_ref()
            .is_some_and(|behavior| behavior.symbolic_marks.unwrap_or(false))
            || group.is_some_and(|group| {
                group.ambassador_grants_printed_marks.unwrap_or(false)
                    || group.entry_character_marks.is_some()
            });
        if bestowed && card.attached_to.as_deref().is_some_and(|id| !id.is_empty()) {
            return Ok(None);
        }
        let contextual = self.contextual_mark_total(card, mark)?;
        let participating = enhancement
            .and_then(|effect| effect.host_mark_while_participating_using.as_ref())
            .is_some_and(|effect| effect.mark == mark);
        let printed = if bestowed || group_bestowed || participating {
            0.0
        } else {
            let definition = self.definition_of(card)?;
            0f64.max(
                mark_of(Some(&definition.printed_marks), mark)
                    - mark_of(card.purged_printed_marks.as_deref(), mark),
            )
        };
        let basic = contextual + mark_of(Some(&card.marks), mark) + printed;
        let mut granted =
            temporary(card, mark, state.turn) + self.conditional_attached_mark_total(card, mark)?;
        // `card.id === seat.ambassadorInstanceId`, where a missing seat is a TypeError.
        let ambassador = ambassador.ok_or(EngineError::Unsupported(
            "rawCharacterMarkCount: a card whose controller has no seat",
        ))?;
        if ambassador {
            let sources: Vec<&'a CardInstance> = match scan {
                AttachedScan::EffectAttachments => self.active_stat_sources().collect(),
                AttachedScan::AllInstances => state.instances.values().collect(),
            };
            for source in sources {
                if !card_in_play(source) || source.controller_seat != card.controller_seat {
                    continue;
                }
                let grants = self
                    .strict_behavior(source)?
                    .and_then(|behavior| behavior.group.as_ref()?.ambassador_grants_printed_marks)
                    .unwrap_or(false);
                if grants && !self.card_text_blanked(source)? {
                    let definition = self.definition_of(source)?;
                    granted += mark_of(Some(&definition.printed_marks), mark);
                }
            }
        }
        let attached: Vec<&'a CardInstance> = match scan {
            AttachedScan::EffectAttachments => self.effect_attachments(Some(&card.id))?,
            AttachedScan::AllInstances => state.instances.values().collect(),
        };
        for source in attached {
            if source.attached_to.as_deref() != Some(card.id.as_str())
                || !card_in_play(source)
                || source.neutralized
            {
                continue;
            }
            let behavior = self.strict_behavior(source)?;
            let enhancement = behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_ref());
            let aftermath_grants = behavior
                .as_ref()
                .and_then(|behavior| behavior.aftermath.as_ref()?.host_grants_printed_marks)
                .unwrap_or(false);
            if !aftermath_grants && self.card_text_blanked(source)? {
                continue;
            }
            if !(aftermath_grants
                || enhancement.is_some_and(|effect| {
                    effect.host_grants_printed_marks.unwrap_or(false) || effect.host_marks.is_some()
                }))
            {
                continue;
            }
            let definition = self.definition_of(source)?;
            granted += mark_of(Some(&source.marks), mark)
                + mark_of(Some(&definition.printed_marks), mark)
                + mark_of(
                    enhancement.and_then(|effect| effect.host_marks.as_ref()),
                    mark,
                )
                + temporary(source, mark, state.turn);
            if let Some(diverted) = source.unsung_host_diversions.as_ref()
                && diverted.generation == source.entry_generation
                && diverted.host_id == card.id
                && diverted.host_generation == card.entry_generation
            {
                granted -= mark_of(Some(&diverted.marks), mark);
            }
        }
        Ok(Some(
            basic + 0f64.max(granted - mark_of(card.purged_attached_marks.as_deref(), mark)),
        ))
    }

    // ts: rawCharacterMarkCount (stats.ts)
    pub(crate) fn raw_character_mark_count(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            return self.placeholder_marks(card, mark);
        }
        if inactive_character_body(card) || self.continuity_marks_suppressed(card)? {
            return Ok(0.0);
        }
        if !self.card_text_blanked(card)? && self.ignores_mark(card, mark)? {
            return Ok(0.0);
        }
        // `state.factions.find(...)!`: TypeScript reads the seat's ambassador only after counting the
        // basic and conditional marks, and throws a TypeError there if the controller has no seat.
        let seat = self
            .state
            .factions
            .iter()
            .find(|seat| seat.seat_id == card.controller_seat);
        let ambassador =
            seat.map(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()));
        Ok(self
            .possessed_marks(card, mark, ambassador, AttachedScan::EffectAttachments)?
            .unwrap_or(0.0))
    }

    /// `getBehavior(effectiveCatalogDefinition(...)?.…)?.character?.ignoredMarks?.includes(mark)`.
    fn ignores_mark(&self, card: &'a CardInstance, mark: MarkName) -> EngineResult<bool> {
        Ok(self
            .card_behavior(card)?
            .and_then(|behavior| {
                behavior
                    .character
                    .as_ref()?
                    .ignored_marks
                    .as_ref()
                    .map(|marks| marks.contains(&mark))
            })
            .unwrap_or(false))
    }

    // ts: factionMarkCount (stats.ts)
    /// Shared possessed faction-mark accounting, including source-bestowed and purged grants.
    pub(crate) fn faction_mark_count(
        &self,
        seat: &'a FactionState,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let mut total = 0.0;
        for card in self.state.instances.values() {
            if card.controller_seat != seat.seat_id || !card_in_play(card) {
                continue;
            }
            total += self
                .recipient_stat_read(card, |reader| reader.faction_card_marks(seat, card, mark))?;
        }
        Ok(total)
    }

    /// One card's contribution to `factionMarkCount`.
    fn faction_card_marks(
        &self,
        seat: &'a FactionState,
        card: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            // `definition(card).picturedMarksOnly ? 0 : definition(card).printedMarks[mark] ?? 0`
            let definition = self.definition_of(card)?;
            return Ok(if definition.pictured_marks_only {
                0.0
            } else {
                mark_of(Some(&definition.printed_marks), mark)
            });
        }
        if inactive_character_body(card) || self.continuity_marks_suppressed(card)? {
            return Ok(0.0);
        }
        if !self.card_text_blanked(card)?
            && self
                .strict_behavior(card)?
                .and_then(|behavior| {
                    behavior
                        .character
                        .as_ref()?
                        .ignored_marks
                        .as_ref()
                        .map(|marks| marks.contains(&mark))
                })
                .unwrap_or(false)
        {
            return Ok(0.0);
        }
        let ambassador = Some(seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()));
        let Some(mut amount) =
            self.possessed_marks(card, mark, ambassador, AttachedScan::AllInstances)?
        else {
            return Ok(0.0);
        };
        if self.higher_calling_multiplier(card, mark)? > 1.0 {
            amount += self.raw_character_mark_count(card, mark)?;
        }
        if matches!(mark, MarkName::Destiny | MarkName::Doom) {
            let raw = self.raw_character_mark_count(card, mark)?;
            amount += self.sheridan_mark_count(card, mark, raw, || self.raw_character_mark_count(card, MarkName::Destiny))? - raw;
        }
        Ok(amount)
    }

    // ts: contextualMarkTotal (contextual-marks.ts)
    pub(crate) fn contextual_mark_total(
        &self,
        recipient: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let mut total = 0.0;
        for grant in recipient.contextual_mark_grants.iter().flatten() {
            if grant.mark == mark && self.contextual_mark_active(recipient, grant)? {
                total += 0f64.max(grant.amount as f64 - grant.purged as f64);
            }
        }
        Ok(total)
    }

    // ts: contextualMarkActive (contextual-marks.ts), with `sourceActive` = text not blanked
    pub(crate) fn contextual_mark_active(
        &self,
        recipient: &'a CardInstance,
        grant: &ContextualMarkGrant,
    ) -> EngineResult<bool> {
        let state = self.state;
        if !card_in_play(recipient) || recipient.entry_generation != grant.recipient_generation {
            return Ok(false);
        }
        if grant.until_turn.is_some_and(|until| state.turn > until) {
            return Ok(false);
        }
        if let Some(reference) = grant.source.as_ref() {
            let source = state.instances.get(&reference.id);
            if grant.thomas.unwrap_or(false) {
                let definition = self.effective_catalog_definition(recipient)?;
                let Some(definition) = definition else {
                    return Ok(false);
                };
                if source.is_none_or(|source| source.controller_seat != recipient.controller_seat)
                    || definition.primary_type != CardType::Character
                    || !self.card_loyal_to(recipient, &definition, Some("Neutral"))?
                    || self.effective_printed_ability(
                        recipient,
                        &definition,
                        crate::model::AbilityName::Psi,
                    )? > 8.0
                {
                    return Ok(false);
                }
                // `preDamageAbility(state, { ...recipient, neutralized: false }, …)`: a detached copy.
                let mut copy = recipient.clone();
                copy.neutralized = false;
                let reader = self.shorten();
                if reader.pre_damage_ability(
                    &copy,
                    &definition,
                    crate::model::AbilityName::Psi,
                    &[],
                )? <= 0.0
                {
                    return Ok(false);
                }
            }
            if grant.shared_controller.unwrap_or(false) {
                let host = source
                    .and_then(|source| source.attached_to.as_deref())
                    .filter(|id| !id.is_empty())
                    .and_then(|id| state.instances.get(id));
                let shared = match (source, host) {
                    (Some(source), Some(host)) => {
                        source.controller_seat == recipient.controller_seat
                            && card_in_play(host)
                            && source.aftermath_control.as_ref().is_some_and(|control| {
                                control.host_generation == host.entry_generation
                            })
                    }
                    _ => false,
                };
                if !shared {
                    return Ok(false);
                }
            }
            let Some(source) = source else {
                return Ok(false);
            };
            if source.entry_generation != reference.generation
                || !card_in_play(source)
                || self.card_text_blanked(source)?
            {
                return Ok(false);
            }
        }
        if let Some(conflict_id) = grant
            .participating_in
            .as_deref()
            .filter(|id| !id.is_empty())
        {
            let conflict = state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == conflict_id);
            let participating = conflict.is_some_and(|conflict| {
                live_conflict(conflict)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == recipient.id
                            && same_entry(entry.entry_generation, recipient)
                    })
            });
            if !participating {
                return Ok(false);
            }
        }
        if let Some(maximum) = grant.max_printed_military {
            let definition = self.effective_catalog_definition(recipient)?;
            let Some(definition) = definition else {
                return Ok(false);
            };
            let printed = 0f64.max(
                definition.printed_abilities.military.unwrap_or(0) as f64
                    + recipient.printed_delta.military.unwrap_or(0) as f64,
            );
            // `state.conflicts.find(c => c.id === grant.participatingIn)`: an absent ID finds none.
            let conflict = state
                .conflicts
                .iter()
                .find(|conflict| Some(conflict.id.as_str()) == grant.participating_in.as_deref());
            let committed = conflict.is_some_and(|conflict| {
                conflict.commitments.iter().any(|entry| {
                    entry.instance_id == recipient.id
                        && same_entry(entry.entry_generation, recipient)
                        && action_active(state, entry.card_action_id.as_deref())
                })
            });
            if printed > maximum as f64 || !committed {
                return Ok(false);
            }
        }
        if let Some(attacking) = grant.attacking.as_ref() {
            let Some(attack) = state.attack_context.as_ref() else {
                return Ok(false);
            };
            let target = state.instances.get(&attack.target_id);
            let Some(target) =
                target.filter(|target| attack.attacker_id == recipient.id && card_in_play(target))
            else {
                return Ok(false);
            };
            if attack
                .attacker_generation
                .is_some_and(|generation| generation != recipient.entry_generation)
            {
                return Ok(false);
            }
            if attack
                .target_generation
                .is_some_and(|generation| generation != target.entry_generation)
            {
                return Ok(false);
            }
            let target_type = self
                .effective_catalog_definition(target)?
                .map(|definition| definition.primary_type);
            let (fleet_only, character_only) = attacking_filters(attacking);
            if fleet_only && target_type != Some(CardType::Fleet) {
                return Ok(false);
            }
            if character_only && target_type != Some(CardType::Character) {
                return Ok(false);
            }
            match attacking {
                ContextualMarkGrantAttacking::Seat(seat) => {
                    if target.controller_seat != seat.seat_id {
                        return Ok(false);
                    }
                }
                ContextualMarkGrantAttacking::Card(entry) => {
                    if target.id != entry.entry.id
                        || target.entry_generation != entry.entry.generation
                    {
                        return Ok(false);
                    }
                }
            }
        }
        Ok(true)
    }

    // ts: conditionalAttachedMarkTotal (stats.ts)
    /// Source-bestowed participation and leadership marks, never permanent tokens.
    pub(crate) fn conditional_attached_mark_total(
        &self,
        host: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let state = self.state;
        if unstuck_placeholder(Some(host)) {
            return Ok(0.0);
        }
        let abandoned = state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (abandoned || self.recipient.is_some()) && !self.is_recipient(host) {
            return self.recipient_stat_read(host, |reader| {
                reader.conditional_attached_mark_total(host, mark)
            });
        }
        if inactive_character_body(host) || !active(host) {
            return Ok(0.0);
        }
        let definition = self.definition_of(host)?;
        let own_behavior = self.definition_behavior(&definition)?;
        let character = own_behavior
            .as_ref()
            .and_then(|behavior| behavior.character.as_ref());
        let own_amount = match character.and_then(|character| character.self_trait_mark.as_ref()) {
            Some(own)
                if own.mark == mark
                    && !self.card_text_blanked(host)?
                    && self.has_character_trait(Some(host), &definition, &own.r#trait)? =>
            {
                own.amount.0
            }
            _ => 0.0,
        };
        let mut leading = 0.0;
        for source in leaders_for_fleet(state, &host.id) {
            if source.neutralized || self.card_text_blanked(source)? {
                continue;
            }
            let effect = self
                .card_behavior(source)?
                .and_then(|behavior| behavior.character.as_ref()?.led_fleet_mark.clone());
            if let Some(effect) = effect.filter(|effect| effect.mark == mark) {
                leading += effect.amount as f64;
            }
        }
        let counted = if self.card_text_blanked(host)? {
            None
        } else {
            character.and_then(|character| character.mark_per_other_controlled_trait.as_ref())
        };
        let mut other_mark = 0.0;
        if let Some(counted) = counted.filter(|counted| counted.mark == mark) {
            let mut count = 0usize;
            for card in state.instances.values() {
                if card.id != host.id
                    && card.controller_seat == host.controller_seat
                    && active(card)
                {
                    let card_definition = self.definition_of(card)?;
                    if self.has_character_trait(Some(card), &card_definition, &counted.r#trait)? {
                        count += 1;
                    }
                }
            }
            if length(count) >= counted.minimum.0 {
                other_mark = counted.amount.0;
            }
        }
        let ambassador = state.factions.iter().any(|seat| {
            seat.seat_id == host.controller_seat
                && seat.ambassador_instance_id.as_deref() == Some(host.id.as_str())
        });
        let join_marks = if mark == MarkName::Conspiracy && ambassador {
            controlled(&state.instances, &host.controller_seat)
                .filter(|card| card.zone == ZoneName::Agenda && !card.face_down)
                .map(|card| {
                    card.effect_counters
                        .as_ref()
                        .and_then(|counters| counters.get("comeJoinMarks"))
                        .copied()
                        .unwrap_or(0) as f64
                })
                .sum()
        } else {
            0.0
        };
        let ambassador_agenda_marks = if ambassador {
            let mut total = 0.0;
            for policy in self.active_agenda_policies(&host.controller_seat)? {
                total += mark_of(policy.ambassador_marks.as_ref(), mark);
            }
            total + join_marks
        } else {
            0.0
        };
        let agenda_strife = if mark == MarkName::Strife
            && matches!(
                definition.primary_type,
                CardType::Character | CardType::Fleet
            ) {
            let mut total = 0.0;
            for policy in self.active_agenda_policies(&host.controller_seat)? {
                total += policy
                    .all_characters_and_fleets_strife
                    .map_or(0.0, |amount| amount.0);
            }
            total
        } else {
            0.0
        };
        let location_strife = if mark == MarkName::Strife
            && definition.primary_type == CardType::Fleet
            && !host.face_down
        {
            let mut count = 0usize;
            for source in state.instances.values() {
                if !active(source) || source.face_down || source.neutralized {
                    continue;
                }
                let race = self
                    .card_behavior(source)?
                    .and_then(|behavior| {
                        behavior
                            .location
                            .as_ref()?
                            .fleet_strife_while_in_play
                            .clone()
                    })
                    .filter(|race| !race.is_empty());
                if let Some(race) = race
                    && self.card_loyal_to(host, &definition, Some(&race))?
                    && !self.card_text_blanked(source)?
                {
                    count += 1;
                }
            }
            length(count)
        } else {
            0.0
        };
        let mut ambassador_provided = 0.0;
        for (source, _) in self.table_enhancements()? {
            let Some(grant) = source
                .provided_ambassador_marks
                .as_ref()
                .and_then(|marks| marks.get(&host.controller_seat))
            else {
                continue;
            };
            if grant.active
                && grant.source_generation == source.entry_generation
                && grant.host_id == host.id
                && grant.host_generation == host.entry_generation
                && ambassador
                && self
                    .strict_faction_enhancement_seats(source)?
                    .contains(&host.controller_seat.as_str())
            {
                ambassador_provided += mark_of(Some(&grant.marks), mark);
            }
        }
        let mut council = 0.0;
        for rule in self.council_ambassador_policies(host)? {
            council += mark_of(rule.marks.as_ref(), mark);
        }
        let elder = if mark == MarkName::Strife && self.elder_fleet_assault_active(host)? {
            1.0
        } else {
            0.0
        };
        let mut attached = 0.0;
        for source in self.effect_attachments(Some(&host.id))? {
            if source.attached_to.as_deref() != Some(host.id.as_str())
                || source.neutralized
                || !active(source)
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let behavior = self.card_behavior(source)?;
            let enhancement = behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_ref());
            let type_amount = match enhancement
                .and_then(|effect| effect.host_mark_while_conflict_type.as_ref())
            {
                Some(type_mark)
                    if type_mark.mark == mark
                        && state.conflicts.iter().any(|conflict| {
                            live_conflict(conflict)
                                && conflict.r#type == type_mark.r#type
                                && conflict.commitments.iter().any(|entry| {
                                    entry.instance_id == host.id
                                        && same_entry(entry.entry_generation, host)
                                        && action_active(state, entry.card_action_id.as_deref())
                                })
                        }) =>
                {
                    type_mark.amount.0
                }
                _ => 0.0,
            };
            let effect =
                enhancement.and_then(|effect| effect.host_mark_while_participating_using.as_ref());
            let Some(effect) = effect.filter(|effect| effect.mark == mark) else {
                attached += type_amount;
                continue;
            };
            let participating = state.conflicts.iter().any(|conflict| {
                live_conflict(conflict)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == host.id
                            && entry.as_ability == effect.ability
                            && same_entry(entry.entry_generation, host)
                    })
            });
            attached += type_amount + if participating { effect.amount.0 } else { 0.0 };
        }
        Ok(ambassador_provided
            + location_strife
            + agenda_strife
            + other_mark
            + ambassador_agenda_marks
            + council
            + own_amount
            + elder
            + leading
            + attached)
    }

    // ts: elderFleetAssaultActive (stats.ts)
    /// Attack-local White Star Fleet permission; never a placed or permanent mark.
    pub(crate) fn elder_fleet_assault_active(
        &self,
        source: &'a CardInstance,
    ) -> EngineResult<bool> {
        let state = self.state;
        let Some(attack) = state.attack_context.as_ref() else {
            return Ok(false);
        };
        if attack.attacker_id != source.id || self.card_text_blanked(source)? {
            return Ok(false);
        }
        let assault = self
            .card_behavior(source)?
            .and_then(|behavior| behavior.fleet.as_ref()?.elder_fleet_assault)
            .unwrap_or(false);
        if !assault {
            return Ok(false);
        }
        let Some(target) = state.instances.get(&attack.target_id) else {
            return Ok(false);
        };
        let Some(definition) = self.effective_catalog_definition(target)? else {
            return Ok(false);
        };
        if definition.primary_type != CardType::Fleet {
            return Ok(false);
        }
        Ok(self
            .effective_loyalties(target, &definition)?
            .iter()
            .any(|race| matches!(race.as_deref(), Some("Shadow" | "Vorlon"))))
    }

    // ts: councilAmbassadorPolicies (stats.ts)
    pub(crate) fn council_ambassador_policies(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Vec<crate::model::AgendaBehaviorHomeCouncilAmbassador>> {
        let state = self.state;
        if !state.factions.iter().any(|seat| {
            seat.seat_id == card.controller_seat
                && seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
        }) {
            return Ok(Vec::new());
        }
        let definition: Option<Cow<'a, CardDefinition>> =
            self.effective_catalog_definition(card)?;
        let mut rules = Vec::new();
        for effect in self.active_agenda_policies(&card.controller_seat)? {
            let Some(rule) = effect
                .home_council
                .as_ref()
                .map(|council| &council.ambassador)
            else {
                continue;
            };
            // `def` is dereferenced only once a rule exists.
            let definition = definition
                .as_deref()
                .ok_or_else(super::stat_reads::missing_definition)?;
            let named = rule
                .names
                .as_ref()
                .is_some_and(|names| names.contains(&definition.name));
            let mut qualifies = named;
            if !qualifies && let Some(traits) = rule.traits.as_ref() {
                for r#trait in traits {
                    if self.has_character_trait(Some(card), definition, r#trait)? {
                        qualifies = true;
                        break;
                    }
                }
            }
            if qualifies {
                rules.push(rule.clone());
            }
        }
        Ok(rules)
    }

    /// The same read with a shorter lifetime, so detached card copies can be read like state cards.
    pub(crate) fn shorten<'b>(&self) -> Reader<'b>
    where
        'a: 'b,
    {
        self.clone()
    }
}

/// `grant.attacking.fleetOnly` and `characterOnly`.
fn attacking_filters(attacking: &ContextualMarkGrantAttacking) -> (bool, bool) {
    match attacking {
        ContextualMarkGrantAttacking::Seat(seat) => (
            seat.fleet_only.unwrap_or(false),
            seat.character_only.unwrap_or(false),
        ),
        ContextualMarkGrantAttacking::Card(entry) => (
            entry.fleet_only.unwrap_or(false),
            entry.character_only.unwrap_or(false),
        ),
    }
}
