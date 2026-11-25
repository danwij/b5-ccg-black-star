//! Per-seat sponsorship discounts and the price pipeline around `sponsorBaseCost`
//! (`Engine.calculateSponsorCost`, `sponsorCostBeforeAid`, `sponsorCost`, `sponsorPayable`,
//! `sponsorInstanceCost` and the discount reads they sum).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
    sponsor_costs::{Price, babylon5_fleet, js_name, non_negative},
};
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardDefinition, CardInstance, CardInstanceAlternatePrice,
    CardInstanceSponsorActionMode, CardType, ContinuityCardPolicy, FactionState,
    FactionStateScheduledInfluencePurpose, FactionStateSponsorActionGrantsKind, MarkName,
    ResponseCardPolicy, SponsorOrPromote, TurnRuleKind, ZoneName, js,
};
use std::borrow::Cow;

/// A non-empty optional string (`value &&`).
fn present(value: Option<&str>) -> Option<&str> {
    value.filter(|value| !value.is_empty())
}

/// `definition.printedCost === null || definition.undefinedInfluenceCost`.
fn unpriced(definition: &CardDefinition) -> bool {
    definition.printed_cost.is_none() || definition.undefined_influence_cost.unwrap_or(false)
}

/// ts: `/\bmedia\b/i.test(trait)`.
fn mentions_media(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    text.match_indices("media").any(|(at, found)| {
        !word(text[..at].chars().next_back()) && !word(text[at + found.len()..].chars().next())
    })
}

impl Engine {
    // ts: Engine.sponsorTextApplication
    pub(crate) fn sponsor_text_application(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        let per = self
            .definition_behavior(definition)?
            .and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.sponsor_application_per_isa_member)
            })
            .map_or(0.0, |n| n.0);
        Ok(per * self.active_isa_members().len() as f64)
    }

    // ts: Engine.alternateSponsorCard
    pub(crate) fn alternate_sponsor_card(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<Option<&CardInstance>> {
        Ok(self.hand(&seat.seat_id)?.into_iter().find(|card| {
            card.definition_id == definition.id
                && matches!(
                    card.alternate_price,
                    Some(CardInstanceAlternatePrice::Disaffected(_))
                )
        }))
    }

    // ts: Engine.characterSponsorAllowance
    pub(crate) fn character_sponsor_allowance(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> f64 {
        if definition.primary_type != CardType::Character {
            return 0.0;
        }
        let turn = self.state.turn;
        // A safe-integer turn converts to f64 exactly.
        seat.scheduled_influence
            .iter()
            .flatten()
            .filter(|grant| {
                grant.turn <= turn
                    && grant.end_turn.map_or(grant.turn as f64, |end| end.0) >= turn as f64
                    && grant.activated.unwrap_or(false)
                    && grant.purpose
                        == Some(FactionStateScheduledInfluencePurpose::CharacterSponsor)
            })
            .map(|grant| grant.remaining.unwrap_or(grant.amount) as f64)
            .sum()
    }

    // ts: Engine.nextSponsorDiscount
    pub(crate) fn next_sponsor_discount(&self, seat_id: &str) -> EngineResult<f64> {
        Ok(faction(&self.state, seat_id)?
            .sponsor_action_grants
            .iter()
            .flatten()
            .filter(|grant| {
                !grant.consumed.unwrap_or(false)
                    && grant.kind == FactionStateSponsorActionGrantsKind::NextDiscount
                    && grant.turn == self.state.turn
            })
            .map(|grant| grant.amount as f64)
            .sum())
    }

    // ts: Engine.visitorSponsorDiscount
    pub(crate) fn visitor_sponsor_discount(&self, definition: &CardDefinition) -> f64 {
        if definition.primary_type != CardType::Character {
            return 0.0;
        }
        self.state
            .visitor_discounts
            .iter()
            .flatten()
            .filter(|grant| {
                grant.turn == self.state.turn && grant.identity_key == definition.identity_key
            })
            .map(|grant| grant.amount as f64)
            .sum()
    }

    // ts: Engine.transformedCharacterDiscount
    pub(crate) fn transformed_character_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        let foreign = definition.primary_type == CardType::Character
            && definition
                .printed_race
                .as_deref()
                .is_some_and(|race| race != "Neutral" && race != seat.race);
        if !foreign {
            return Ok(0.0);
        }
        let mut sum = 0.0;
        for card in controlled(&self.state.instances, &seat.seat_id) {
            if self.in_play(card) && !self.host_text_blanked(card)? {
                sum += self
                    .behavior(card)?
                    .and_then(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.foreign_character_sponsor_discount)
                    })
                    .map_or(0.0, |n| n.0);
            }
        }
        Ok(sum)
    }

    // ts: Engine.assistantSponsorshipDiscount
    pub(crate) fn assistant_sponsorship_discount(
        &self,
        seat: &FactionState,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let state = &self.state;
        let ambassador = seat.ambassador_instance_id.as_deref();
        let mut sum = 0.0;
        for grant in seat.assistant_discounts.iter().flatten() {
            let live = grant.turn == state.turn
                && (!grant.consumed.unwrap_or(false)
                    || state
                        .cult_sponsorship
                        .as_ref()
                        .map(|cult| cult.host_id.as_str())
                        == sponsor_id)
                && (grant.any_sponsor.unwrap_or(false) || sponsor_id == ambassador)
                && Some(grant.ambassador_id.as_str()) == sponsor_id
                && sponsor_id
                    .and_then(|id| state.instances.get(id))
                    .map(|card| card.entry_generation)
                    == Some(grant.generation)
                && action_active(state, Some(&grant.action_id));
            if !live {
                continue;
            }
            let source = state
                .source_actions
                .iter()
                .flatten()
                .find(|action| action.id == grant.action_id)
                .and_then(|action| state.instances.get(&action.source_id));
            let extra = match source {
                Some(source) if self.host_text_blanked(source)? => {
                    grant.printed_extra.unwrap_or(0) as f64
                }
                _ => 0.0,
            };
            sum += grant.amount as f64 - extra;
        }
        Ok(sum)
    }

    // ts: Engine.sourceEnhancementDiscount
    pub(crate) fn source_enhancement_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        if definition.primary_type != CardType::Enhancement
            || !definition
                .subtypes
                .iter()
                .any(|kind| kind.to_lowercase() == "character")
        {
            return Ok(0.0);
        }
        let state = &self.state;
        let sources: Vec<&CardInstance> = match present(sponsor_id) {
            Some(id) => state.instances.get(id).into_iter().collect(),
            None => {
                let mut sources = Vec::new();
                for card in controlled(&state.instances, &seat.seat_id) {
                    if !card.rotated
                        && !card.neutralized
                        && card.neutralized_at_turn != Some(state.turn)
                        && (card.zone == ZoneName::InnerCircle
                            || self.hindsight_sponsor(card, Some("sponsor"))?)
                    {
                        sources.push(card);
                    }
                }
                sources
            }
        };
        let mut best = 0.0;
        for card in sources {
            let Some(bank) = card.source_chaos_discount.as_ref() else {
                continue;
            };
            if !self.in_play(card)
                || card.controller_seat != seat.seat_id
                || bank.turn != state.turn
            {
                continue;
            }
            let grants = bank.grants.as_deref().unwrap_or(&[]);
            let granted: f64 = grants.iter().map(|grant| grant.amount as f64).sum();
            let live: f64 = grants
                .iter()
                .filter(|grant| action_active(state, Some(&grant.action_id)))
                .map(|grant| grant.amount as f64)
                .sum();
            best = js::max(best, non_negative(bank.amount as f64 - granted) + live);
        }
        Ok(best)
    }

    // ts: Engine.absentRaceSponsorDiscount
    pub(crate) fn absent_race_sponsor_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let race = present(definition.printed_race.as_deref());
        let ambassador = self.ambassador_card(seat);
        let Some((race, ambassador)) = race
            .filter(|race| definition.primary_type == CardType::Character && *race != "Neutral")
            .zip(ambassador)
        else {
            return Ok(0.0);
        };
        if present(sponsor_id).is_some_and(|id| id != ambassador.id) {
            return Ok(0.0);
        }
        for entry in active_factions(&self.state) {
            if let Some(other) = self.ambassador_card(entry)
                && self.in_play(other)
                && self.loyal_to(other, Some(race))?
            {
                return Ok(0.0);
            }
        }
        let mut sum = 0.0;
        for source in self.state.instances.values() {
            let aftermath = source
                .converted_card_type
                .as_ref()
                .is_some_and(|kind| js_name(kind).as_deref() == Some("aftermath"));
            if aftermath
                && source.attached_to.as_deref() == Some(ambassador.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
            {
                sum += self
                    .behavior(source)?
                    .and_then(|b| {
                        b.aftermath
                            .as_ref()
                            .and_then(|a| a.host_sponsor_absent_race_discount)
                    })
                    .map_or(0.0, |n| n.0);
            }
        }
        Ok(sum)
    }

    // ts: Engine.culturalSponsorDiscount
    pub(crate) fn cultural_sponsor_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let Some(ambassador) = self
            .ambassador_card(seat)
            .filter(|_| definition.primary_type == CardType::Character)
        else {
            return Ok(0.0);
        };
        if present(sponsor_id).is_some_and(|id| id != ambassador.id)
            || !self
                .legal_sponsors(seat, Some("sponsor"))?
                .iter()
                .any(|card| card.id == ambassador.id)
        {
            return Ok(0.0);
        }
        let mut count = 0.0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.attached_to.as_deref() == Some(ambassador.id.as_str())
                && source.designated_race.as_deref() == definition.printed_race.as_deref()
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.cultural_connections)
                        .unwrap_or(false)
                })
            {
                count += 1.0;
            }
        }
        Ok(count * 2.0)
    }

    // ts: Engine.sponsorshipDiscountSources
    pub(crate) fn sponsorship_discount_sources(
        &self,
        seat_id: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            let converted = source
                .converted_card_type
                .as_ref()
                .is_some_and(|kind| js_name(kind).as_deref() == Some("enhancement"));
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && converted
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == seat_id)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.sponsorship_discount.is_some())
                })
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.rotatingInnerCircleCount
    fn rotating_inner_circle_count(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let state = &self.state;
        let mut ids: Vec<&str> = Vec::new();
        if let Some(id) = present(sponsor_id).filter(|id| *id != "faction")
            && let Some(sponsor) = state.instances.get(id)
            && sponsor.zone == ZoneName::InnerCircle
            && !sponsor.rotated
            && sponsor.controller_seat == seat.seat_id
            && self.named_sponsor_discount(sponsor, definition)? == 0.0
        {
            ids.push(&sponsor.id);
        }
        for used in state.acolyte_uses.iter().flatten() {
            if let Some(source) = state.instances.get(&used.source_id)
                && source.zone == ZoneName::InnerCircle
                && source.entry_generation == used.source_generation
                && source.controller_seat == seat.seat_id
                && !ids.contains(&source.id.as_str())
            {
                ids.push(&source.id);
            }
        }
        Ok(ids.len() as f64)
    }

    // ts: Engine.otherRace
    pub(crate) fn other_race(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        card: Option<&CardInstance>,
    ) -> EngineResult<Option<String>> {
        let primary = match card {
            Some(card) => self.def(card)?.primary_type,
            None => definition.primary_type,
        };
        if primary != CardType::Character {
            return Ok(None);
        }
        let race = match card {
            Some(card) => self.race(card)?,
            None => definition.printed_race.clone(),
        };
        let Some(race) = race.filter(|race| !race.is_empty()) else {
            return Ok(None);
        };
        let own = match card {
            Some(card) => {
                self.loyal_to(card, Some("Neutral"))?
                    || self.loyal_to(card, Some(&seat.race))?
                    || (self.loyal_to(card, Some("Drakh"))? && seat.drakh)
            }
            None => race == "Neutral" || race == seat.race || (race == "Drakh" && seat.drakh),
        };
        Ok(if own { None } else { Some(race) })
    }

    // ts: Engine.raceUnrest
    fn race_unrest(&self, race: &str) -> f64 {
        active_factions(&self.state)
            .filter(|entry| entry.race == race || (race == "Drakh" && entry.drakh))
            .map(|entry| entry.unrest)
            .max()
            .map_or(0.0, |unrest| unrest as f64)
    }

    // ts: Engine.cardHasMedia
    fn card_has_media(
        &self,
        definition: &CardDefinition,
        card: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let traits = match card {
            Some(card) => self.effective_bold_traits(card)?,
            None => definition.bold_traits.clone(),
        };
        Ok(traits.iter().any(|t| mentions_media(t)))
    }

    // ts: Engine.vorlonDreamPaymentSaving
    /// A live Vorlon Dreams payment frame for this card needs the untranslated holder checks.
    fn vorlon_dream_payment_saving(
        &self,
        card: &CardInstance,
        action: SponsorOrPromote,
    ) -> EngineResult<f64> {
        let Some(frame) = self.state.vorlon_dream_payment.as_ref() else {
            return Ok(0.0);
        };
        let turn = self.state.turn as f64;
        if frame.subject_id != card.id
            || frame.subject_generation.0 != card.entry_generation as f64
            || frame.turn.0 != turn
            || frame.action != action
            || present(frame.holder_id.as_deref()).is_none()
        {
            return Ok(0.0);
        }
        Err(EngineError::Unsupported("vorlonDreamLegal"))
    }

    // ts: Engine.appliedSponsorshipDiscount
    pub(crate) fn applied_sponsorship_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        card: Option<&CardInstance>,
        sponsor_id: Option<&str>,
        promotion: bool,
    ) -> EngineResult<f64> {
        let subject = match card {
            Some(card) => Some(card),
            None => self
                .hand(&seat.seat_id)?
                .into_iter()
                .find(|entry| entry.definition_id == definition.id),
        };
        let mut total = 0.0;
        for source in self.sponsorship_discount_sources(&seat.seat_id)? {
            let Some(spec) = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.sponsorship_discount.clone())
            }) else {
                continue;
            };
            if promotion {
                continue;
            }
            if let Some(per) = spec
                .per_rotated_inner_circle
                .filter(|per| js::truthy_number(per.0))
            {
                total += per.0 * self.rotating_inner_circle_count(seat, definition, sponsor_id)?;
            }
            if spec.other_race_unrest.unwrap_or(false)
                && let Some(race) = self.other_race(seat, definition, subject)?
            {
                total += self.race_unrest(&race);
            }
            if let Some(amount) = spec
                .media_trait_amount
                .filter(|amount| js::truthy_number(amount.0))
                && self.card_has_media(definition, subject)?
            {
                total += amount.0;
            }
        }
        let frame = self.state.vorlon_dream_payment.as_ref();
        let paid = card.or_else(|| frame.and_then(|f| self.state.instances.get(&f.subject_id)));
        if let Some(paid) = paid.filter(|paid| paid.definition_id == definition.id) {
            let action = if promotion {
                SponsorOrPromote::Promote
            } else {
                SponsorOrPromote::Sponsor
            };
            total += self.vorlon_dream_payment_saving(paid, action)?;
        }
        Ok(total)
    }

    // ts: Engine.typedSponsorshipMatches
    fn typed_sponsorship_total(&self, seat: &FactionState, definition: &CardDefinition) -> f64 {
        seat.typed_sponsorship_discounts
            .iter()
            .flatten()
            .filter(|grant| grant.turn == self.state.turn)
            .filter(|grant| {
                let wanted = match grant.card_type {
                    Some(_) => CardType::Enhancement,
                    None => CardType::Character,
                };
                definition.primary_type == wanted
                    && present(grant.race.as_deref())
                        .is_none_or(|race| definition.printed_race.as_deref() == Some(race))
                    && present(grant.r#trait.as_deref()).is_none_or(|wanted| {
                        let wanted = wanted.to_lowercase();
                        definition
                            .bold_traits
                            .iter()
                            .any(|text| text.to_lowercase().contains(&wanted))
                    })
            })
            .map(|grant| grant.amount as f64)
            .sum()
    }

    // ts: Engine.constructionSources
    pub(crate) fn construction_sources(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let applies = self.behavior(source)?.is_some_and(|b| {
                b.construction_discount.as_ref().is_some_and(|discount| {
                    !discount.fleets_only.unwrap_or(false)
                        || definition.primary_type == CardType::Fleet
                })
            });
            if applies {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.mobilizationGather
    pub(crate) fn mobilization_gather(&self, actor: &str) -> EngineResult<bool> {
        Ok(self
            .continuity_sources(ContinuityCardPolicy::Gather, false)?
            .iter()
            .any(|card| card.controller_seat == actor))
    }

    // ts: Engine.gatherFleet
    pub(crate) fn gather_fleet(&self, definition: &CardDefinition) -> bool {
        definition.primary_type == CardType::Fleet
            && matches!(
                definition.name.as_str(),
                "First Battle Fleet" | "Second Battle Fleet"
            )
    }

    // ts: Engine.disaffectedPriceValid
    pub(crate) fn disaffected_price_valid(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(CardInstanceAlternatePrice::Disaffected(policy)) = card.alternate_price.as_ref()
        else {
            return Ok(false);
        };
        if policy.generation != card.entry_generation {
            return Ok(false);
        }
        let Some(source) = self.state.instances.get(&policy.source_id) else {
            return Ok(false);
        };
        if source.entry_generation != policy.source_generation
            || source.controller_seat != seat.seat_id
            || source.zone != ZoneName::InnerCircle
            || self.host_text_blanked(source)?
        {
            return Ok(false);
        }
        let race = self.behavior(source)?.and_then(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.disaffected_sponsor_race.clone())
        });
        let definition = self.def(card)?;
        // `undefined === printedRace` is false, also for a null printed race.
        Ok(race.is_some()
            && race.as_deref() == definition.printed_race.as_deref()
            && (definition.primary_type == CardType::Character
                || (self.mobilization_gather(&seat.seat_id)? && self.gather_fleet(&definition))))
    }

    // ts: Engine.loyaltySubstitutedCost
    pub(crate) fn loyalty_substituted_cost(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        promotion: bool,
    ) -> EngineResult<f64> {
        let printed = definition.printed_cost.unwrap_or(0) as f64;
        let mut increases = if promotion {
            0.0
        } else {
            self.unrest_play_surcharge(&seat.seat_id)?
        };
        increases += self.shadow_card_surcharge(seat, definition)?;
        for source in self.state.instances.values() {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let Some(effect) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref().and_then(|e| e.faction_cost.clone()))
            else {
                continue;
            };
            if promotion && !effect.promotion.unwrap_or(false) {
                continue;
            }
            if js_name(&effect.scope).as_deref() == Some("target")
                && !self
                    .faction_enhancement_targets(source)?
                    .contains(&seat.seat_id)
            {
                continue;
            }
            if effect
                .min_unrest
                .is_some_and(|minimum| (seat.unrest as f64) < minimum.0)
                || (effect.at_war.unwrap_or(false) && !self.at_war(&seat.seat_id))
                || effect.neutral_only.unwrap_or(false)
            {
                continue;
            }
            let card_type = js_name(&effect.card_type);
            if card_type.as_deref() == Some("fleet-or-leader") {
                if definition.primary_type != CardType::Fleet
                    && !(definition.primary_type == CardType::Character
                        && definition.printed_abilities.leadership.unwrap_or(0) >= 2)
                {
                    continue;
                }
            } else if card_type != js_name(&definition.primary_type) {
                continue;
            }
            let mut piece = effect.amount.map_or(0.0, |amount| amount.0)
                + if effect.per_unrest.unwrap_or(false) {
                    seat.unrest as f64
                } else {
                    0.0
                };
            for mark in effect.per_faction_marks.iter().flatten() {
                piece += self.faction_mark_total(seat, *mark)?;
            }
            if piece > 0.0 {
                increases += piece;
            }
        }
        let inner = if promotion {
            controlled(&self.state.instances, &seat.seat_id)
                .filter(|card| card.zone == ZoneName::InnerCircle)
                .count() as f64
        } else {
            0.0
        };
        Ok(non_negative(printed + increases + inner))
    }

    // ts: Engine.isSpeciesMember, with speciesTextMatches
    fn is_species_member(&self, card: &CardInstance, species: &str) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if definition.printed_race.as_deref() != Some("Non-Aligned")
            && !self.loyal_to(card, Some("Non-Aligned"))?
        {
            return Ok(false);
        }
        let words = format!(
            "{}. {}",
            definition.name,
            self.effective_bold_traits(card)?.join(" ")
        )
        .to_lowercase();
        let needle = species.to_lowercase();
        if definition
            .species
            .iter()
            .any(|value| value.to_lowercase() == needle)
        {
            return Ok(true);
        }
        let letter = |c: Option<char>| c.is_some_and(|c| c.is_ascii_lowercase());
        let mut start = 0;
        while let Some(found) = words.get(start..).and_then(|rest| rest.find(&needle)) {
            let at = start + found;
            if !letter(words[..at].chars().next_back())
                && !letter(words[at + needle.len()..].chars().next())
            {
                return Ok(true);
            }
            start = at + words[at..].chars().next().map_or(1, char::len_utf8);
        }
        Ok(false)
    }

    // ts: Engine.teepSponsorMultiplier
    pub(crate) fn teep_sponsor_multiplier(&self, definition: &CardDefinition) -> EngineResult<f64> {
        if definition.primary_type != CardType::Character
            || !(definition.printed_abilities.psi.unwrap_or(0) > 0
                || definition.printed_race.as_deref() == Some("Drakh"))
        {
            return Ok(1.0);
        }
        let mut product = 1.0;
        for source in self.state.instances.values() {
            let aftermath = source
                .converted_card_type
                .as_ref()
                .is_some_and(|kind| js_name(kind).as_deref() == Some("aftermath"));
            if self.in_play(source) && aftermath && !self.host_text_blanked(source)? {
                product *= self
                    .behavior(source)?
                    .and_then(|b| b.aftermath.as_ref().and_then(|a| a.teep_sponsor_multiplier))
                    .map_or(1.0, |n| n.0);
            }
        }
        Ok(product)
    }

    // ts: Engine.agendaRoundForgingRace, without an instance
    fn agenda_round_forging_race(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        if self.context.agenda_round_forging_pricing
            || definition.primary_type != CardType::Character
        {
            return Ok(false);
        }
        Ok(self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Forging, Some(actor))?
            .iter()
            .any(|source| {
                source.agenda_round_data.as_ref().is_some_and(|data| {
                    data.races
                        .iter()
                        .flatten()
                        .any(|race| definition.printed_race.as_deref() == Some(race.as_str()))
                })
            }))
    }

    // ts: Engine.calculateSponsorCost
    pub(crate) fn calculate_sponsor_cost(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        host_id: Option<&str>,
        sponsor_id: Option<&str>,
        additional_assistant_discount: f64,
        half_cost: bool,
    ) -> EngineResult<Price> {
        if self.agenda_round_forging_race(&seat.seat_id, definition)? {
            // The comparison prices on a copy with the guard flag set.
            let mut guarded = self.clone();
            guarded.context.agenda_round_forging_pricing = true;
            let regular = guarded.calculate_sponsor_cost(
                seat,
                definition,
                host_id,
                sponsor_id,
                additional_assistant_discount,
                half_cost,
            )?;
            let own = Self::with_printed_race(definition, &seat.race);
            let base = guarded.sponsor_base_cost(seat, &own, host_id, sponsor_id, half_cost)?;
            let (Price::Cost(regular_cost), Price::Cost(_)) = (regular, base) else {
                return Ok(regular);
            };
            let forged = non_negative(
                definition.printed_cost.unwrap_or(0) as f64
                    + non_negative(
                        guarded.faction_cost_delta(seat, definition, false, None, None)?,
                    )
                    + guarded.shadow_card_surcharge(seat, definition)?,
            ) + guarded.sponsor_text_application(definition)?;
            return Ok(Price::Cost(js::min(regular_cost, forged)));
        }
        if self.leaders_world_burn_mode(&seat.seat_id, definition)? {
            return self.sponsor_base_cost(seat, definition, host_id, sponsor_id, false);
        }
        let behavior = self.definition_behavior(definition)?;
        let neutral_sponsor = behavior.as_ref().is_some_and(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.sponsor_as_neutral)
                .unwrap_or(false)
        });
        let count_species = behavior.as_ref().and_then(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.sponsor_count_species.clone())
        });
        let priced: Cow<'_, CardDefinition> =
            match count_species.as_deref().filter(|s| !s.is_empty()) {
                Some(species) => {
                    let mut count = 0;
                    for card in self.state.instances.values() {
                        if self.in_play(card) && self.is_species_member(card, species)? {
                            count += 1;
                        }
                    }
                    let mut copy = definition.clone();
                    copy.printed_cost = Some(count);
                    Cow::Owned(copy)
                }
                None => Cow::Borrowed(definition),
            };
        let granted = self.alternate_sponsor_card(seat, definition)?;
        if let Some(granted) = granted
            && self.gather_fleet(definition)
            && self.disaffected_price_valid(seat, granted)?
        {
            return Ok(Price::Cost(
                self.loyalty_substituted_cost(seat, definition, false)?,
            ));
        }
        let priced = if neutral_sponsor {
            Self::with_printed_race(&priced, "Neutral")
        } else {
            priced
        };
        let cost = self.sponsor_base_cost(seat, &priced, host_id, sponsor_id, half_cost)?;
        if behavior.as_ref().is_some_and(|b| {
            b.enhancement.as_ref().and_then(|e| e.response_policy)
                == Some(ResponseCardPolicy::Recalled)
        }) {
            return Ok(cost);
        }
        if let Some(alternate) = self.alternate_sponsor_card(seat, definition)? {
            return Ok(match cost {
                Price::Illegal => Price::Illegal,
                Price::Cost(_) if !self.disaffected_price_valid(seat, alternate)? => Price::Illegal,
                Price::Cost(_) => {
                    Price::Cost(self.loyalty_substituted_cost(seat, definition, false)?)
                }
            });
        }
        let location_discount = if definition.primary_type == CardType::Location {
            self.active_turn_rules(TurnRuleKind::LocationSponsorship)
                .iter()
                .map(|effect| {
                    if effect.actor_seat.as_deref() == Some(seat.seat_id.as_str()) {
                        1.0
                    } else {
                        2.0
                    }
                })
                .sum()
        } else {
            0.0
        };
        let typed = self.typed_sponsorship_total(seat, definition);
        let mut drake_saving = 0.0;
        if babylon5_fleet(definition) {
            for source in self.legal_sponsors(seat, Some("sponsor"))? {
                if present(sponsor_id).is_some_and(|id| source.id != id)
                    || !self.in_play(source)
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                let saving = self
                    .behavior(source)?
                    .and_then(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.babylon_sponsor_saving_per_remaining_chaos)
                    })
                    .map_or(0.0, |n| n.0);
                drake_saving = js::max(drake_saving, non_negative(saving - source.chaos as f64));
            }
        }
        let mut construction = 0.0;
        for source in self.construction_sources(&seat.seat_id, definition)? {
            let amount = self
                .behavior(source)?
                .and_then(|b| b.construction_discount.as_ref().map(|d| d.amount.0))
                .unwrap_or(0.0);
            construction += source.construction_tokens.unwrap_or(0) as f64 * amount;
        }
        let Price::Cost(cost) = cost else {
            return Ok(Price::Illegal);
        };
        let total = cost
            - drake_saving
            - self.visitor_sponsor_discount(definition)
            - self.transformed_character_discount(seat, definition)?
            - location_discount
            - seat.banked_sponsorship_discount.unwrap_or(0) as f64
            - typed
            - construction
            - self.assistant_sponsorship_discount(seat, sponsor_id)?
            - additional_assistant_discount
            - self.next_sponsor_discount(&seat.seat_id)?
            - self.source_enhancement_discount(seat, definition, sponsor_id)?
            - self.absent_race_sponsor_discount(seat, definition, sponsor_id)?
            - self.cultural_sponsor_discount(seat, definition, sponsor_id)?
            - self.applied_sponsorship_discount(seat, definition, None, sponsor_id, false)?;
        Ok(Price::Cost(
            non_negative(total) + self.sponsor_text_application(definition)?,
        ))
    }

    // ts: Engine.sponsorCostBeforeAid
    pub(crate) fn sponsor_cost_before_aid(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        host_id: Option<&str>,
        sponsor_id: Option<&str>,
        additional_assistant_discount: f64,
    ) -> EngineResult<Price> {
        let behavior = self.definition_behavior(definition)?;
        let b = behavior.as_deref();
        let shadow_tech = b
            .and_then(|b| b.enhancement.as_ref())
            .and_then(|e| e.fleet_policy.as_ref())
            .is_some_and(|policy| js_name(policy).as_deref() == Some("shadow-tech"));
        if shadow_tech {
            return Ok(Price::Cost(non_negative(
                self.faction_cost_delta(seat, definition, false, None, None)?
                    + self.shadow_card_surcharge(seat, definition)?,
            )));
        }
        if b.and_then(|b| b.character.as_ref())
            .and_then(|c| c.character_policy.as_ref())
            .is_some_and(|policy| js_name(policy).as_deref() == Some("sprach"))
        {
            return Ok(Price::Cost(
                self.unrest_play_surcharge(&seat.seat_id)?
                    + self.shadow_card_surcharge(seat, definition)?,
            ));
        }
        if b.and_then(|b| b.enhancement.as_ref())
            .and_then(|e| e.league_spokesbeing)
            .unwrap_or(false)
        {
            return Ok(if seat.race == "Non-Aligned" && !seat.drakh {
                Price::Cost(0.0)
            } else {
                Price::Illegal
            });
        }
        Ok(
            match self.calculate_sponsor_cost(
                seat,
                definition,
                host_id,
                sponsor_id,
                additional_assistant_discount,
                false,
            )? {
                Price::Illegal => Price::Illegal,
                Price::Cost(cost) => Price::Cost(cost * self.teep_sponsor_multiplier(definition)?),
            },
        )
    }

    // ts: Engine.sponsorCost
    pub(crate) fn sponsor_cost(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        host_id: Option<&str>,
        sponsor_id: Option<&str>,
        additional_assistant_discount: f64,
    ) -> EngineResult<Price> {
        Ok(
            match self.sponsor_cost_before_aid(
                seat,
                definition,
                host_id,
                sponsor_id,
                additional_assistant_discount,
            )? {
                Price::Illegal => Price::Illegal,
                Price::Cost(cost) => Price::Cost(
                    cost + self.aid_entry_fee(&seat.seat_id, definition, host_id)?
                        + self.agenda_round_fee(&seat.seat_id)?,
                ),
            },
        )
    }

    // ts: Engine.sponsorPayable
    pub(crate) fn sponsor_payable(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        quoted: f64,
    ) -> EngineResult<f64> {
        if self.leaders_world_burn_mode(&seat.seat_id, definition)? {
            return Ok(quoted);
        }
        let behavior = self.definition_behavior(definition)?;
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        if enhancement
            .and_then(|e| e.fleet_policy.as_ref())
            .is_some_and(|policy| js_name(policy).as_deref() == Some("shadow-tech"))
            || enhancement.and_then(|e| e.response_policy) == Some(ResponseCardPolicy::Recalled)
        {
            return Ok(quoted);
        }
        let alternate = self.alternate_sponsor_card(seat, definition)?.is_some();
        let text = self.sponsor_text_application(definition)?;
        let discount = if definition.primary_type == CardType::Agenda || alternate {
            0.0
        } else {
            seat.sponsor_discount as f64
        };
        Ok(js::max(
            self.agenda_round_fee(&seat.seat_id)?,
            quoted - text - discount - self.character_sponsor_allowance(seat, definition),
        ) + text)
    }

    // ts: Engine.ancientTargetDiscount
    pub(crate) fn ancient_target_discount(
        &self,
        definition: &CardDefinition,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let Some(target_id) = present(target_id).filter(|_| !unpriced(definition)) else {
            return Ok(0.0);
        };
        let card = self.state.instances.get(target_id);
        let seat_id = match target_id.strip_prefix("seat:") {
            Some(seat) => Some(seat),
            None => card.and_then(|card| {
                card.enhanced_faction_seat
                    .as_deref()
                    .or(Some(card.controller_seat.as_str()))
            }),
        };
        let Some(seat_id) = present(seat_id) else {
            return Ok(0.0);
        };
        let seat = faction(&self.state, seat_id)?;
        let shadow = self.definition_played_mark(Some(definition), MarkName::Shadow)?;
        let vorlon = self.definition_played_mark(Some(definition), MarkName::Vorlon)?;
        let sources = self
            .continuity_sources(ContinuityCardPolicy::Ancient, false)?
            .len() as f64;
        let mut per = 0.0;
        if shadow {
            per += (self.faction_mark_total(seat, MarkName::Vorlon)? / 2.0).floor();
        }
        if vorlon {
            per += (self.faction_mark_total(seat, MarkName::Shadow)? / 2.0).floor();
        }
        Ok(sources * per)
    }

    // ts: Engine.sponsorInstanceCost
    pub(crate) fn sponsor_instance_cost(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        host_id: Option<&str>,
        sponsor_id: Option<&str>,
        additional_assistant_discount: f64,
    ) -> EngineResult<Price> {
        if self.copy_entry_unprepared_drone(card)? {
            return Err(EngineError::Unsupported("copyEntryDroneStage"));
        }
        let definition = self.def(card)?;
        if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn) {
            return self.sponsor_cost(seat, &definition, host_id, sponsor_id, 0.0);
        }
        let half = card.retrieved_sponsor_half.as_ref().is_some_and(|grant| {
            grant.actor == seat.seat_id
                && grant.turn == self.state.turn
                && grant.generation == card.entry_generation
        });
        let price = if half {
            self.calculate_sponsor_cost(
                seat,
                &definition,
                host_id,
                sponsor_id,
                additional_assistant_discount,
                true,
            )?
        } else {
            self.sponsor_cost(
                seat,
                &definition,
                host_id,
                sponsor_id,
                additional_assistant_discount,
            )?
        };
        let Price::Cost(price) = price else {
            return Ok(Price::Illegal);
        };
        if self.response_kind(Some(card))? == Some(ResponseCardPolicy::Recalled) {
            return Ok(Price::Cost(price.ceil()));
        }
        let destination = match host_id {
            Some(id) => Some(id.to_owned()),
            None => match card.sponsorship_faction_destination.as_ref() {
                Some(crate::model::CardInstanceSponsorshipFactionDestination::Faction(
                    destination,
                )) => Some(format!("seat:{}", destination.seat_id)),
                _ => card
                    .enhanced_faction_seat
                    .as_deref()
                    .filter(|seat| !seat.is_empty())
                    .map(|seat| format!("seat:{seat}")),
            },
        };
        let adjusted = non_negative(
            price.ceil() - self.ancient_target_discount(&definition, destination.as_deref())?,
        );
        let declined = card.good_press_selection.as_ref().is_some_and(|selection| {
            selection.turn == self.state.turn
                && selection.generation == card.entry_generation
                && !selection.r#use
        });
        let mut discount = 0.0;
        if !declined {
            for rule in self.active_turn_rules(TurnRuleKind::GoodPress) {
                let loyal = match rule.race.as_deref() {
                    Some(race) => self.loyal_to(card, Some(race))?,
                    None => false,
                };
                if rule.actor_seat.as_deref() == Some(seat.seat_id.as_str())
                    && loyal
                    && !rule.discount_used.unwrap_or(false)
                {
                    discount += rule.amount.map_or(0.0, |amount| amount as f64);
                }
            }
        }
        let shadow_tech = self.behavior(card)?.is_some_and(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.fleet_policy.as_ref())
                .is_some_and(|policy| js_name(policy).as_deref() == Some("shadow-tech"))
        });
        if shadow_tech && let Some(host_id) = present(host_id) {
            let cost = match self.state.instances.get(host_id) {
                Some(host) => self.def(host)?.printed_cost,
                None => None,
            };
            return Ok(match cost {
                Some(cost) => Price::Cost(non_negative(adjusted - discount) + 2.0 * cost as f64),
                None => Price::Illegal,
            });
        }
        Ok(Price::Cost(non_negative(adjusted - discount)))
    }

    // ts: Engine.copyEntryPhysicalKind with copyEntryDronePrepared
    /// The printed copy-entry kind is a drone not yet staged with its donor.
    pub(crate) fn copy_entry_unprepared_drone(&self, card: &CardInstance) -> EngineResult<bool> {
        let kind = match self.content.definition(&card.definition_id) {
            Some(definition) => self
                .definition_behavior(definition)?
                .and_then(|b| b.copy_entry_kind),
            None => None,
        };
        let drone = kind.is_some_and(|kind| js_name(&kind).as_deref() == Some("drone"));
        let prepared = card
            .drone_fleet_plan
            .as_ref()
            .is_some_and(|plan| plan.generation == card.entry_generation)
            && card
                .copied_card
                .as_ref()
                .is_some_and(|copy| copy.generation == card.entry_generation);
        Ok(drone && !prepared)
    }
}
