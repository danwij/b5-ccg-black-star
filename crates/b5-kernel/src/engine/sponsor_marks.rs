//! Mark counting (`stats.ts` `factionMarkCount`, `rawCharacterMarkCount`,
//! `conditionalAttachedMarkTotal`, `higherCallingMultiplier`; `contextual-marks.ts`;
//! `mark-reinterpretation.ts` `sheridanMarkCount`) and `hasCharacterTrait`, the trait test they use.
//!
//! Mark totals mix the model's integer fields with a few `JsNumber` amounts, so they are summed as
//! JavaScript numbers (`f64`), which is exact for safe integers.

use super::{
    Engine,
    blanking::{Reader, inactive_character_body, unstuck_placeholder},
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::action_active,
    traits::normalized_character_roles,
};
use crate::model::{
    Behavior, CardDefinition, CardInstance, CardType, ConflictStateStatus, ContextualMarkGrant,
    ContextualMarkGrantAttacking, ContinuityCardPolicy, FactionState, MarkName,
    SustainedBoostSpecKind, ZoneName,
};
use std::borrow::Cow;

fn in_play(card: &CardInstance) -> bool {
    matches!(
        card.zone,
        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
    )
}

fn active(card: &CardInstance) -> bool {
    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
}

/// A mark count read from a marks record (`marks[mark] ?? 0`).
fn mark_of(marks: Option<&crate::model::PublicCardMarks>, mark: MarkName) -> f64 {
    // A safe integer converts to f64 exactly.
    marks.and_then(|marks| marks.get(mark)).unwrap_or(0) as f64
}

/// ts: `/\b<trait>\b/i.test(name)` for the title traits, with ASCII word characters.
fn contains_word(name: &str, word: &str) -> bool {
    let name = name.to_lowercase();
    let word = word.to_lowercase();
    if word.is_empty() {
        return false;
    }
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut start = 0;
    while let Some(found) = name[start..].find(&word) {
        let at = start + found;
        let end = at + word.len();
        let before = name[..at].chars().next_back();
        let after = name[end..].chars().next();
        let starts =
            before.is_none_or(|c| !is_word(c)) || word.chars().next().is_some_and(|c| !is_word(c));
        let ends = after.is_none_or(|c| !is_word(c))
            || word.chars().next_back().is_some_and(|c| !is_word(c));
        if starts && ends {
            return true;
        }
        start = at + word.chars().next().map_or(1, char::len_utf8);
    }
    false
}

impl<'a> Reader<'a> {
    /// `effectiveCatalogDefinition(catalog, card, state)!`: a missing definition makes the
    /// TypeScript read throw.
    fn required_definition(&self, card: &'a CardInstance) -> EngineResult<Cow<'a, CardDefinition>> {
        self.effective_catalog_definition(card)?.ok_or_else(|| {
            EngineError::InvalidContent(format!("Missing definition {}", card.definition_id))
        })
    }

    /// `getBehavior(definition(card).behaviorRefsByRuleset[rulesetId])` with a required definition.
    fn required_behavior(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<Cow<'static, Behavior>>> {
        let definition = self.required_definition(card)?;
        get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str),
        )
    }

    /// The `temporary` closure: this turn's and later temporary grants of the mark.
    fn temporary_marks(&self, card: &CardInstance, mark: MarkName) -> f64 {
        card.temporary_mark_grants
            .iter()
            .flatten()
            .filter(|grant| grant.mark == mark && grant.turn >= self.state.turn)
            .map(|grant| grant.amount as f64)
            .sum()
    }

    // ts: hasCharacterTrait (stats.ts)
    /// Titles named by Prime Minister Refa count; otherwise the effective traits (the printed and
    /// normalized ones without a card) contain the trait, unless suppressed.
    pub(crate) fn has_character_trait(
        &self,
        card: Option<&'a CardInstance>,
        definition: &CardDefinition,
        r#trait: &str,
    ) -> EngineResult<bool> {
        let definition = match card {
            Some(card) => self.effective_instance_definition(card, definition)?,
            None => Cow::Borrowed(definition),
        };
        let primary = match card.and_then(|card| card.converted_card_type) {
            Some(_) => false,
            None => definition.primary_type == CardType::Character,
        };
        if !primary {
            return Ok(false);
        }
        let wanted = r#trait.to_lowercase();
        if ["lord", "lady", "minister", "prime minister"].contains(&wanted.as_str())
            && contains_word(&definition.name, r#trait)
        {
            return Ok(true);
        }
        if wanted == "senator" && {
            let name = definition.name.to_lowercase();
            name.starts_with("senator")
                && name[7..]
                    .chars()
                    .next()
                    .is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_'))
        } {
            return Ok(true);
        }
        let traits = match card {
            Some(card) => self.effective_traits(card, &definition)?,
            None => {
                let bold: Vec<&str> = definition.bold_traits.iter().map(String::as_str).collect();
                let mut all = definition.bold_traits.clone();
                all.extend(definition.normalized_traits.iter().flatten().cloned());
                all.extend(normalized_character_roles(
                    definition.primary_type,
                    definition.printed_race.as_deref(),
                    &bold,
                ));
                all
            }
        };
        let suppressed: &[String] = card.map_or(&[], |card| card.suppressed_bold_traits.as_slice());
        Ok(traits.iter().any(|text| {
            let lower = text.to_lowercase();
            !suppressed.iter().any(|entry| entry.to_lowercase() == lower) && lower.contains(&wanted)
        }))
    }

    // ts: contextualMarkActive (contextual-marks.ts), with the text test `!cardTextBlanked`
    fn contextual_mark_active(
        &self,
        recipient: &'a CardInstance,
        grant: &ContextualMarkGrant,
    ) -> EngineResult<bool> {
        let state = self.state;
        if !in_play(recipient) || recipient.entry_generation != grant.recipient_generation {
            return Ok(false);
        }
        if grant.until_turn.is_some_and(|until| state.turn > until) {
            return Ok(false);
        }
        if let Some(reference) = grant.source.as_ref() {
            let source = state.instances.get(&reference.id);
            if grant.thomas.unwrap_or(false) {
                let definition = self.effective_catalog_definition(recipient)?;
                let Some(definition) = definition.filter(|definition| {
                    source.is_some_and(|source| source.controller_seat == recipient.controller_seat)
                        && definition.primary_type == CardType::Character
                }) else {
                    return Ok(false);
                };
                if !self.card_loyal_to(recipient, &definition, Some("Neutral"))? {
                    return Ok(false);
                }
                return Err(EngineError::Unsupported("effectivePrintedAbility"));
            }
            if grant.shared_controller.unwrap_or(false) {
                let host = source
                    .and_then(|source| source.attached_to.as_deref())
                    .filter(|id| !id.is_empty())
                    .and_then(|id| state.instances.get(id));
                let shared = match (source, host) {
                    (Some(source), Some(host)) => {
                        source.controller_seat == recipient.controller_seat
                            && in_play(host)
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
            let Some(source) = source.filter(|source| {
                source.entry_generation == reference.generation && in_play(source)
            }) else {
                return Ok(false);
            };
            if self.card_text_blanked(source)? {
                return Ok(false);
            }
        }
        let participating = grant
            .participating_in
            .as_deref()
            .filter(|id| !id.is_empty());
        if let Some(conflict_id) = participating {
            let committed = state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == conflict_id)
                .is_some_and(|conflict| {
                    matches!(
                        conflict.status,
                        ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                    ) && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == recipient.id
                            && entry
                                .entry_generation
                                .is_none_or(|generation| generation == recipient.entry_generation)
                    })
                });
            if !committed {
                return Ok(false);
            }
        }
        if let Some(maximum) = grant.max_printed_military {
            let Some(definition) = self.effective_catalog_definition(recipient)? else {
                return Ok(false);
            };
            let printed = definition.printed_abilities.military.unwrap_or(0)
                + recipient.printed_delta.military.unwrap_or(0);
            if printed.max(0) > maximum {
                return Ok(false);
            }
            let conflict = state
                .conflicts
                .iter()
                .find(|conflict| Some(conflict.id.as_str()) == grant.participating_in.as_deref());
            let committed = conflict.is_some_and(|conflict| {
                conflict.commitments.iter().any(|entry| {
                    entry.instance_id == recipient.id
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == recipient.entry_generation)
                        && action_active(state, entry.card_action_id.as_deref())
                })
            });
            if !committed {
                return Ok(false);
            }
        }
        if let Some(attacking) = grant.attacking.as_ref() {
            let Some(attack) = state.attack_context.as_ref() else {
                return Ok(false);
            };
            let Some(target) = state
                .instances
                .get(&attack.target_id)
                .filter(|target| attack.attacker_id == recipient.id && in_play(target))
            else {
                return Ok(false);
            };
            if attack
                .attacker_generation
                .is_some_and(|generation| generation != recipient.entry_generation)
                || attack
                    .target_generation
                    .is_some_and(|generation| generation != target.entry_generation)
            {
                return Ok(false);
            }
            let (fleet_only, character_only) = match attacking {
                ContextualMarkGrantAttacking::Seat(seat) => (seat.fleet_only, seat.character_only),
                ContextualMarkGrantAttacking::Card(card) => (card.fleet_only, card.character_only),
            };
            let target_type = |engine: &Self| -> EngineResult<Option<CardType>> {
                Ok(engine
                    .effective_catalog_definition(target)?
                    .map(|definition| definition.primary_type))
            };
            if fleet_only.unwrap_or(false) && target_type(self)? != Some(CardType::Fleet) {
                return Ok(false);
            }
            if character_only.unwrap_or(false) && target_type(self)? != Some(CardType::Character) {
                return Ok(false);
            }
            match attacking {
                ContextualMarkGrantAttacking::Seat(seat) => {
                    if target.controller_seat != seat.seat_id {
                        return Ok(false);
                    }
                }
                ContextualMarkGrantAttacking::Card(card) => {
                    if target.id != card.entry.id
                        || target.entry_generation != card.entry.generation
                    {
                        return Ok(false);
                    }
                }
            }
        }
        Ok(true)
    }

    // ts: contextualMarkTotal (contextual-marks.ts), with the text test `!cardTextBlanked`
    fn contextual_mark_total(
        &self,
        recipient: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let mut total = 0.0;
        for grant in recipient.contextual_mark_grants.iter().flatten() {
            if grant.mark == mark && self.contextual_mark_active(recipient, grant)? {
                total += (grant.amount - grant.purged).max(0) as f64;
            }
        }
        Ok(total)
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

    // ts: sheridanMarkCount (mark-reinterpretation.ts), with the text test `!cardTextBlanked`
    fn sheridan_mark_count(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
        total: f64,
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
        Ok(total + (self.raw_character_mark_count(card, MarkName::Destiny)? - 1.0).max(0.0))
    }

    /// The marks a card bestows on its host or ambassador rather than holding them itself.
    fn bestowed(behavior: Option<&Behavior>) -> (bool, bool) {
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let bestowed = behavior.is_some_and(|behavior| {
            flag(
                behavior
                    .enhancement
                    .as_ref()
                    .and_then(|e| e.host_grants_printed_marks),
            ) || flag(
                behavior
                    .aftermath
                    .as_ref()
                    .and_then(|a| a.host_grants_printed_marks),
            )
        });
        let group = behavior.is_some_and(|behavior| {
            flag(behavior.symbolic_marks)
                || flag(
                    behavior
                        .group
                        .as_ref()
                        .and_then(|g| g.ambassador_grants_printed_marks),
                )
                || behavior
                    .group
                    .as_ref()
                    .is_some_and(|g| g.entry_character_marks.is_some())
        });
        (bestowed, group)
    }

    /// The `basic` part of both mark counts: contextual, placed and unpurged printed marks.
    fn basic_marks(
        &self,
        card: &'a CardInstance,
        behavior: Option<&Behavior>,
        definition: &CardDefinition,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let (bestowed, group) = Self::bestowed(behavior);
        let participating = behavior
            .and_then(|behavior| behavior.enhancement.as_ref())
            .and_then(|enhancement| enhancement.host_mark_while_participating_using.as_ref())
            .is_some_and(|effect| effect.mark == mark);
        let printed = if bestowed || group || participating {
            0.0
        } else {
            (mark_of(Some(&definition.printed_marks), mark)
                - mark_of(card.purged_printed_marks.as_ref(), mark))
            .max(0.0)
        };
        Ok(self.contextual_mark_total(card, mark)? + mark_of(Some(&card.marks), mark) + printed)
    }

    /// The marks an attached card grants its host in the mark counts.
    fn attached_grant(
        &self,
        attached: &'a CardInstance,
        card: &CardInstance,
        mark: MarkName,
    ) -> EngineResult<Option<f64>> {
        if attached.attached_to.as_deref() != Some(card.id.as_str())
            || !in_play(attached)
            || attached.neutralized
        {
            return Ok(None);
        }
        let behavior = self.required_behavior(attached)?;
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let aftermath_grants = behavior.as_ref().is_some_and(|behavior| {
            flag(
                behavior
                    .aftermath
                    .as_ref()
                    .and_then(|a| a.host_grants_printed_marks),
            )
        });
        if !aftermath_grants && self.card_text_blanked(attached)? {
            return Ok(None);
        }
        let enhancement = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref());
        let grants = aftermath_grants
            || flag(enhancement.and_then(|e| e.host_grants_printed_marks))
            || enhancement.is_some_and(|e| e.host_marks.is_some());
        if !grants {
            return Ok(None);
        }
        let definition = self.required_definition(attached)?;
        let mut granted = mark_of(Some(&attached.marks), mark)
            + mark_of(Some(&definition.printed_marks), mark)
            + mark_of(enhancement.and_then(|e| e.host_marks.as_ref()), mark)
            + self.temporary_marks(attached, mark);
        if let Some(diverted) = attached.unsung_host_diversions.as_ref()
            && diverted.generation == attached.entry_generation
            && diverted.host_id == card.id
            && diverted.host_generation == card.entry_generation
        {
            granted -= mark_of(Some(&diverted.marks), mark);
        }
        Ok(Some(granted))
    }

    /// Printed marks of the seat's in-play groups that grant their marks to its ambassador.
    fn ambassador_group_marks(
        &self,
        sources: &[&'a CardInstance],
        seat_id: &str,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let mut total = 0.0;
        for source in sources {
            if !in_play(source) || source.controller_seat != seat_id {
                continue;
            }
            let grants = self.required_behavior(source)?.is_some_and(|behavior| {
                behavior
                    .group
                    .as_ref()
                    .and_then(|group| group.ambassador_grants_printed_marks)
                    .unwrap_or(false)
            });
            if grants && !self.card_text_blanked(source)? {
                total += mark_of(Some(&self.required_definition(source)?.printed_marks), mark);
            }
        }
        Ok(total)
    }

    // ts: rawCharacterMarkCount (stats.ts)
    fn raw_character_mark_count(
        &self,
        card: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            let definition = self.required_definition(card)?;
            return Ok(if definition.pictured_marks_only {
                0.0
            } else {
                mark_of(Some(&definition.printed_marks), mark)
            });
        }
        if inactive_character_body(card) || self.continuity_marks_suppressed(card)? {
            return Ok(0.0);
        }
        if !self.card_text_blanked(card)? && self.ignores_mark(card, mark)? {
            return Ok(0.0);
        }
        let seat = self
            .state
            .factions
            .iter()
            .find(|seat| seat.seat_id == card.controller_seat)
            .ok_or_else(|| {
                EngineError::InvalidContent(format!(
                    "No seat {} controls a card",
                    card.controller_seat
                ))
            })?;
        let definition = self.required_definition(card)?;
        let behavior = self.required_behavior(card)?;
        let (bestowed, _) = Self::bestowed(behavior.as_deref());
        if bestowed && card.attached_to.as_deref().is_some_and(|id| !id.is_empty()) {
            return Ok(0.0);
        }
        let basic = self.basic_marks(card, behavior.as_deref(), &definition, mark)?;
        let mut granted =
            self.temporary_marks(card, mark) + self.conditional_attached_mark_total(card, mark)?;
        if seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()) {
            let sources: Vec<&CardInstance> = self.active_stat_sources().collect();
            granted += self.ambassador_group_marks(&sources, &seat.seat_id, mark)?;
        }
        for attached in self.effect_attachments(Some(&card.id))? {
            if let Some(amount) = self.attached_grant(attached, card, mark)? {
                granted += amount;
            }
        }
        Ok(basic + (granted - mark_of(card.purged_attached_marks.as_ref(), mark)).max(0.0))
    }

    /// `getBehavior(effectiveCatalogDefinition(...)?...)?.character?.ignoredMarks?.includes(mark)`
    fn ignores_mark(&self, card: &'a CardInstance, mark: MarkName) -> EngineResult<bool> {
        Ok(self.card_behavior(card)?.is_some_and(|behavior| {
            behavior
                .character
                .as_ref()
                .and_then(|character| character.ignored_marks.as_ref())
                .is_some_and(|marks| marks.contains(&mark))
        }))
    }

    // ts: factionMarkCount (stats.ts)
    /// The marks a seat holds on its in-play cards, each read as that card's effect recipient.
    pub(crate) fn faction_mark_count(
        &self,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let mut total = 0.0;
        for card in self.state.instances.values() {
            if card.controller_seat != seat.seat_id || !in_play(card) {
                continue;
            }
            total +=
                self.recipient_stat_read(card, |reader| reader.held_marks(card, seat, mark))?;
        }
        Ok(total)
    }

    /// The body `factionMarkCount` reads for one card.
    fn held_marks(
        &self,
        card: &'a CardInstance,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            let definition = self.required_definition(card)?;
            return Ok(if definition.pictured_marks_only {
                0.0
            } else {
                mark_of(Some(&definition.printed_marks), mark)
            });
        }
        if inactive_character_body(card) || self.continuity_marks_suppressed(card)? {
            return Ok(0.0);
        }
        let behavior = self.required_behavior(card)?;
        if !self.card_text_blanked(card)?
            && behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .character
                    .as_ref()
                    .and_then(|character| character.ignored_marks.as_ref())
                    .is_some_and(|marks| marks.contains(&mark))
            })
        {
            return Ok(0.0);
        }
        let (bestowed, _) = Self::bestowed(behavior.as_deref());
        if bestowed && card.attached_to.as_deref().is_some_and(|id| !id.is_empty()) {
            return Ok(0.0);
        }
        let definition = self.required_definition(card)?;
        let mut amount = self.basic_marks(card, behavior.as_deref(), &definition, mark)?;
        let mut granted =
            self.temporary_marks(card, mark) + self.conditional_attached_mark_total(card, mark)?;
        if seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()) {
            let sources: Vec<&CardInstance> = self.state.instances.values().collect();
            granted += self.ambassador_group_marks(&sources, &seat.seat_id, mark)?;
        }
        for attached in self.state.instances.values() {
            if let Some(grant) = self.attached_grant(attached, card, mark)? {
                granted += grant;
            }
        }
        amount += (granted - mark_of(card.purged_attached_marks.as_ref(), mark)).max(0.0);
        if self.higher_calling_multiplier(card, mark)? > 1.0 {
            amount += self.raw_character_mark_count(card, mark)?;
        }
        if matches!(mark, MarkName::Destiny | MarkName::Doom) {
            let raw = self.raw_character_mark_count(card, mark)?;
            amount += self.sheridan_mark_count(card, mark, raw)? - raw;
        }
        Ok(amount)
    }

    // ts: ledFleetIds (action-lifetime.ts)
    pub(crate) fn led_fleet_ids(&self, leader: &CardInstance) -> Vec<&'a str> {
        let state = self.state;
        if !active(leader) {
            return Vec::new();
        }
        let mut ids: Vec<&str> = Vec::new();
        for id in leader
            .leader_of
            .iter()
            .chain(leader.additional_leader_of.iter().flatten())
        {
            if !ids.contains(&id.as_str()) {
                ids.push(id);
            }
        }
        ids.into_iter()
            .filter_map(|id| {
                let (key, fleet) = state.instances.get_key_value(id)?;
                let action = state.source_actions.iter().flatten().rev().find(|action| {
                    action.source_id == leader.id
                        && action.generation == leader.entry_generation
                        && action.leading_fleet_id.as_deref() == Some(id)
                });
                let ok = active(fleet)
                    && action.is_none_or(|action| {
                        !action.canceled
                            && !action.stopped.unwrap_or(false)
                            && action
                                .leading_fleet_generation
                                .is_none_or(|generation| generation == fleet.entry_generation)
                    });
                ok.then_some(key.as_str())
            })
            .collect()
    }

    // ts: elderFleetAssaultActive (stats.ts)
    fn elder_fleet_assault_active(&self, source: &'a CardInstance) -> EngineResult<bool> {
        let state = self.state;
        let Some(attack) = state
            .attack_context
            .as_ref()
            .filter(|attack| attack.attacker_id == source.id)
        else {
            return Ok(false);
        };
        if self.card_text_blanked(source)? {
            return Ok(false);
        }
        let target = state.instances.get(&attack.target_id);
        let definition = match target {
            Some(target) => self.effective_catalog_definition(target)?,
            None => None,
        };
        let assault = self.card_behavior(source)?.is_some_and(|behavior| {
            behavior
                .fleet
                .as_ref()
                .and_then(|fleet| fleet.elder_fleet_assault)
                .unwrap_or(false)
        });
        let (Some(target), Some(definition)) = (target, definition) else {
            return Ok(false);
        };
        if !assault || definition.primary_type != CardType::Fleet {
            return Ok(false);
        }
        Ok(self
            .effective_loyalties(target, &definition)?
            .iter()
            .any(|race| matches!(race.as_deref(), Some("Shadow" | "Vorlon"))))
    }

    /// The seat's ambassador is this card.
    fn is_ambassador(&self, card: &CardInstance) -> bool {
        self.state.factions.iter().any(|seat| {
            seat.seat_id == card.controller_seat
                && seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
        })
    }

    // ts: conditionalAttachedMarkTotal (stats.ts)
    /// Source-bestowed participation and leadership marks, never permanent tokens.
    pub(crate) fn conditional_attached_mark_total(
        &self,
        host: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        if unstuck_placeholder(Some(host)) {
            return Ok(0.0);
        }
        self.recipient_stat_read(host, |reader| reader.conditional_attached_marks(host, mark))
    }

    fn conditional_attached_marks(
        &self,
        host: &'a CardInstance,
        mark: MarkName,
    ) -> EngineResult<f64> {
        let state = self.state;
        if inactive_character_body(host) || !active(host) {
            return Ok(0.0);
        }
        let definition = self.required_definition(host)?;
        let behavior = get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&state.manifest.ruleset_id)
                .map(String::as_str),
        )?;
        let character = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.as_ref());
        let own = character.and_then(|character| character.self_trait_mark.as_ref());
        let mut own_amount = 0.0;
        if let Some(own) = own
            && own.mark == mark
            && !self.card_text_blanked(host)?
            && self.has_character_trait(Some(host), &definition, &own.r#trait)?
        {
            own_amount = own.amount.0;
        }
        // ts: leadersForFleet (stats.ts): every card leading the host, in instance order.
        let mut leading = 0.0;
        for source in state.instances.values() {
            if !self.led_fleet_ids(source).contains(&host.id.as_str()) {
                continue;
            }
            if source.neutralized || self.card_text_blanked(source)? {
                continue;
            }
            let effect = self.card_behavior(source)?.and_then(|behavior| {
                behavior
                    .character
                    .as_ref()
                    .and_then(|character| character.led_fleet_mark.clone())
            });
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
            let mut count = 0.0;
            for card in state.instances.values() {
                if card.id == host.id
                    || card.controller_seat != host.controller_seat
                    || !active(card)
                {
                    continue;
                }
                let definition = self.required_definition(card)?;
                if self.has_character_trait(Some(card), &definition, &counted.r#trait)? {
                    count += 1.0;
                }
            }
            if count >= counted.minimum.0 {
                other_mark = counted.amount.0;
            }
        }
        let ambassador = self.is_ambassador(host);
        let join_marks = if mark == MarkName::Conspiracy && ambassador {
            state
                .instances
                .values()
                .filter(|card| {
                    card.uncontrolled_global != Some(true)
                        && card.controller_seat == host.controller_seat
                        && card.zone == ZoneName::Agenda
                        && !card.face_down
                })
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
        let policies = self.active_agenda_policies(&host.controller_seat)?;
        let ambassador_agenda_marks = if ambassador {
            policies
                .iter()
                .map(|policy| mark_of(policy.ambassador_marks.as_ref(), mark))
                .sum::<f64>()
                + join_marks
        } else {
            0.0
        };
        let agenda_strife = if mark == MarkName::Strife
            && matches!(
                definition.primary_type,
                CardType::Character | CardType::Fleet
            ) {
            policies
                .iter()
                .map(|policy| policy.all_characters_and_fleets_strife.map_or(0.0, |n| n.0))
                .sum()
        } else {
            0.0
        };
        let mut location_strife = 0.0;
        if mark == MarkName::Strife && definition.primary_type == CardType::Fleet && !host.face_down
        {
            for source in state.instances.values() {
                if !active(source) || source.face_down || source.neutralized {
                    continue;
                }
                let race = self.card_behavior(source)?.and_then(|behavior| {
                    behavior
                        .location
                        .as_ref()
                        .and_then(|location| location.fleet_strife_while_in_play.clone())
                });
                if let Some(race) = race.filter(|race| !race.is_empty())
                    && self.card_loyal_to(host, &definition, Some(&race))?
                    && !self.card_text_blanked(source)?
                {
                    location_strife += 1.0;
                }
            }
        }
        let mut ambassador_provided = 0.0;
        for (source, _) in self.table_enhancements()? {
            let Some(grant) = source
                .provided_ambassador_marks
                .as_ref()
                .and_then(|grants| grants.get(&host.controller_seat))
            else {
                continue;
            };
            if grant.active
                && grant.source_generation == source.entry_generation
                && grant.host_id == host.id
                && grant.host_generation == host.entry_generation
                && ambassador
            {
                let text_active = |card: &'a CardInstance| -> EngineResult<bool> {
                    Ok(!self.card_text_blanked(card)?)
                };
                let seats = self.faction_enhancement_seats_required(source, &text_active)?;
                if seats.contains(&host.controller_seat.as_str()) {
                    ambassador_provided += mark_of(Some(&grant.marks), mark);
                }
            }
        }
        // ts: councilAmbassadorPolicies (stats.ts)
        let mut council = 0.0;
        if ambassador {
            let own_definition = self.required_definition(host)?;
            for policy in &policies {
                let Some(rule) = policy
                    .home_council
                    .as_ref()
                    .map(|council| &council.ambassador)
                else {
                    continue;
                };
                let named = rule
                    .names
                    .as_ref()
                    .is_some_and(|names| names.contains(&own_definition.name));
                let mut traited = false;
                if !named {
                    for r#trait in rule.traits.iter().flatten() {
                        if self.has_character_trait(Some(host), &own_definition, r#trait)? {
                            traited = true;
                            break;
                        }
                    }
                }
                if named || traited {
                    council += mark_of(rule.marks.as_ref(), mark);
                }
            }
        }
        let elder = if mark == MarkName::Strife && self.elder_fleet_assault_active(host)? {
            1.0
        } else {
            0.0
        };
        let mut attached_sum = 0.0;
        for source in self.effect_attachments(Some(&host.id))? {
            if source.attached_to.as_deref() != Some(host.id.as_str())
                || source.neutralized
                || !active(source)
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let enhancement = self
                .card_behavior(source)?
                .and_then(|behavior| behavior.enhancement.clone());
            let type_amount = match enhancement
                .as_ref()
                .and_then(|enhancement| enhancement.host_mark_while_conflict_type.as_ref())
            {
                Some(type_mark) if type_mark.mark == mark => {
                    let engaged = state.conflicts.iter().any(|conflict| {
                        matches!(
                            conflict.status,
                            ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                        ) && conflict.r#type == type_mark.r#type
                            && conflict.commitments.iter().any(|entry| {
                                entry.instance_id == host.id
                                    && entry.entry_generation.is_none_or(|generation| {
                                        generation == host.entry_generation
                                    })
                                    && action_active(state, entry.card_action_id.as_deref())
                            })
                    });
                    if engaged { type_mark.amount.0 } else { 0.0 }
                }
                _ => 0.0,
            };
            let effect = enhancement
                .as_ref()
                .and_then(|enhancement| enhancement.host_mark_while_participating_using.as_ref());
            let Some(effect) = effect.filter(|effect| effect.mark == mark) else {
                attached_sum += type_amount;
                continue;
            };
            let participating = state.conflicts.iter().any(|conflict| {
                matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                ) && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == host.id
                        && entry.as_ability == effect.ability
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == host.entry_generation)
                })
            });
            attached_sum += type_amount + if participating { effect.amount.0 } else { 0.0 };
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
            + attached_sum)
    }

    /// `factionEnhancementSeats` with the effective identity and a text test, as stats reads pass
    /// it (`effectiveCatalogDefinition(...)!.identityKey`).
    fn faction_enhancement_seats_required(
        &self,
        source: &'a CardInstance,
        text_active: &dyn Fn(&'a CardInstance) -> EngineResult<bool>,
    ) -> EngineResult<Vec<&'a str>> {
        self.faction_enhancement_seats(source, Some(text_active))
    }
}

impl Engine {
    // ts: Engine.factionMarkTotal
    pub(crate) fn faction_mark_total(
        &self,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<f64> {
        self.reader().faction_mark_count(seat, mark)
    }

    // ts: Engine.factionHasMark
    pub(crate) fn faction_has_mark(
        &self,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<bool> {
        Ok(self.faction_mark_total(seat, mark)? > 0.0)
    }

    // ts: Engine.marksInPlay
    pub(crate) fn marks_in_play(&self, mark: MarkName) -> EngineResult<f64> {
        let mut total = 0.0;
        for seat in super::helpers::active_factions(&self.state) {
            total += self.faction_mark_total(seat, mark)?;
        }
        Ok(total)
    }

    /// `hasCharacterTrait(card, definition, trait, this.state, this.deps.catalog)`.
    pub(crate) fn has_character_trait(
        &self,
        card: Option<&CardInstance>,
        definition: &CardDefinition,
        r#trait: &str,
    ) -> EngineResult<bool> {
        self.reader().has_character_trait(card, definition, r#trait)
    }
}
