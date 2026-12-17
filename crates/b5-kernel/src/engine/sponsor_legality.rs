//! Whether a card in hand may be sponsored (`Engine.canSponsor` and the checks under it), and what
//! each sponsoring source can afford (`Engine.sponsorAffordable`).
//!
//! Attachment legality is `attachment_legality.rs`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    sponsor_costs::{Price, js_name, non_negative},
    sponsor_sources::is_zathras_family_card,
};
use crate::model::{
    AbilityName, CardDefinition, CardInstance, CardInstanceAlternatePrice,
    CardInstanceAlternatePriceFixedPromotion, CardInstancePremonitionStored,
    CardInstanceSponsorActionMode, CardType, CasualtyAftermathKind,
    CharacterBehaviorLeadersWorldCharacter, CharacterBehaviorRecoveryService,
    CoincidenceOrPremonition, ConflictState, ConflictStateStatus, ContinuityCardPolicy,
    EnhancementBehaviorAttachmentPolicy, EnhancementOrContingencyOrAftermath, FactionState, MarkName, OngoingCardPolicy,
    ResponseCardPolicy, SponsorOrPromote, TurnRuleKind, ZoneName, js,
};

/// One entry of `Engine.alternatePricingPlans`; the card is its instance ID.
#[derive(Debug, Clone, serde::Serialize)]
pub(crate) struct AlternatePricingPlan {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) card: String,
    pub(crate) policy: CardInstanceAlternatePrice,
}

fn present(value: Option<&str>) -> Option<&str> {
    value.filter(|value| !value.is_empty())
}

fn flag(value: Option<bool>) -> bool {
    value.unwrap_or(false)
}

/// ts: `/\bTechno-mage\b/i` and `/ranger/i` style word tests.
pub(super) fn contains_word_ci(text: &str, word: &str) -> bool {
    let text = text.to_ascii_lowercase();
    let word = word.to_ascii_lowercase();
    let is_word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    text.match_indices(&word).any(|(at, found)| {
        !is_word(text.get(..at).and_then(|before| before.chars().next_back()))
            && !is_word(
                text.get(at + found.len()..)
                    .and_then(|after| after.chars().next()),
            )
    })
}

/// R1 "Enhancement Cards": a race's factional enhancement goes on that race's faction only.
fn race_allows_faction(definition: &CardDefinition, seat: &FactionState) -> bool {
    !definition.race_restricted
        || definition.printed_race.as_deref().is_none_or(|race| {
            race.is_empty() || race == "Neutral" || seat.race == race || (race == "Drakh" && seat.drakh)
        })
}

/// ts: `/shadow\s+influence/i` or `/vorlon(?:'s)?\s+influence/i`.
fn mentions_influence(text: &str, side: MarkName) -> bool {
    let text = text.to_ascii_lowercase();
    let leads: &[&str] = if side == MarkName::Shadow {
        &["shadow"]
    } else {
        &["vorlon's", "vorlon"]
    };
    leads.iter().any(|lead| {
        text.match_indices(lead).any(|(at, found)| {
            let rest = text.get(at + found.len()..).unwrap_or_default();
            let trimmed = rest.trim_start();
            trimmed.len() < rest.len() && trimmed.starts_with("influence")
        })
    })
}

impl Engine {
    // ts: Engine.isTechnoMage
    pub(crate) fn is_techno_mage(&self, card: &CardInstance) -> EngineResult<bool> {
        let primary = self.def(card)?.primary_type;
        Ok(matches!(primary, CardType::Character | CardType::Fleet)
            && self
                .effective_bold_traits(card)?
                .iter()
                .any(|t| contains_word_ci(t, "techno-mage")))
    }

    // ts: Engine.isCurrentZathrasCharacter
    fn is_current_zathras(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let character = match card.converted_card_type {
            Some(_) => false,
            None => definition.primary_type == CardType::Character,
        };
        Ok(character && is_zathras_family_card(definition.primary_type, &definition.name))
    }

    // ts: Engine.enhancementSponsorLegal
    pub(crate) fn enhancement_sponsor_legal(
        &self,
        source: &CardInstance,
        sponsor: &CardInstance,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(source)?;
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let group = behavior.as_ref().and_then(|b| b.group.as_ref());
        if behavior.as_ref().and_then(|b| b.final_event_copy_kind)
            == Some(CoincidenceOrPremonition::Premonition)
            && !self.is_techno_mage(sponsor)?
            && !self.has_character_trait(Some(sponsor), self.def(sponsor)?.as_ref(), "Seeress")?
        {
            return Ok(false);
        }
        if source.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn)
            && self.loyal_to(sponsor, Some("Drakh"))?
            && self.def(source)?.printed_race.as_deref() != Some("Drakh")
        {
            return Ok(false);
        }
        if self.response_kind(Some(source))? == Some(ResponseCardPolicy::WhyHere)
            && self.def(sponsor)?.name != "Lorien"
        {
            return Ok(false);
        }
        if matches!(
            self.ongoing_kind(source)?,
            Some(OngoingCardPolicy::Exodus | OngoingCardPolicy::GalenShip)
        ) && !self.is_techno_mage(sponsor)?
        {
            return Ok(false);
        }
        if flag(self.behavior(sponsor)?.and_then(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.character_enhancement_sponsor)
        })) {
            let host = self
                .state
                .instances
                .get(source.sponsorship_host_id.as_deref().unwrap_or(""));
            let attaches = enhancement
                .and_then(|e| e.attach_to.as_ref())
                .is_some_and(|attach| js_name(attach).as_deref() == Some("character"));
            if self.host_text_blanked(sponsor)? || !attaches {
                return Ok(false);
            }
            match host {
                Some(host) => {
                    if host.controller_seat != sponsor.controller_seat
                        || !self.enhancement_attachment_legal(source, host)?
                    {
                        return Ok(false);
                    }
                }
                None => {
                    let mut any = false;
                    for target in self.state.instances.values() {
                        if target.controller_seat == sponsor.controller_seat
                            && self.enhancement_attachment_legal(source, target)?
                        {
                            any = true;
                            break;
                        }
                    }
                    if !any {
                        return Ok(false);
                    }
                }
            }
        }
        if flag(enhancement.and_then(|e| e.ambassador_only_sponsor))
            && faction(&self.state, &sponsor.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                != Some(sponsor.id.as_str())
        {
            return Ok(false);
        }
        let source_def = self.def(source)?;
        if flag(self.definition_behavior(&source_def)?.and_then(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.drakh_sponsorship_only)
        })) && (self.def(sponsor)?.primary_type != CardType::Character
            || !self.loyal_to(sponsor, Some("Drakh"))?)
        {
            return Ok(false);
        }
        let required_race = enhancement.and_then(|e| e.require_sponsor_race.clone());
        let race = match required_race.clone() {
            Some(race) => Some(race),
            None if source_def.primary_type == CardType::Enhancement
                && source_def.race_restricted =>
            {
                self.race(source)?
            }
            None => None,
        };
        if flag(group.and_then(|g| g.family_zathras)) && !self.is_current_zathras(sponsor)? {
            return Ok(false);
        }
        if let Some(wanted) = present(group.and_then(|g| g.require_sponsor_trait.as_deref()))
            && (self.def(sponsor)?.primary_type != CardType::Character
                || !self.has_character_trait(Some(sponsor), self.def(sponsor)?.as_ref(), wanted)?)
        {
            return Ok(false);
        }
        if let Some(wanted) = present(enhancement.and_then(|e| e.require_sponsor_trait.as_deref()))
        {
            let wanted = wanted.to_lowercase();
            if !self
                .effective_bold_traits(sponsor)?
                .iter()
                .any(|text| text.to_lowercase().contains(&wanted))
            {
                return Ok(false);
            }
        }
        let Some(race) = race.filter(|race| !race.is_empty()) else {
            return Ok(true);
        };
        Ok(self.loyal_to(sponsor, Some(&race))?
            || self.enhancement_universal_race(sponsor)?
            || (present(required_race.as_deref()).is_none()
                && self.entry_promotion_president_sponsor(
                    &sponsor.controller_seat,
                    Some(sponsor),
                    &source_def,
                )?))
    }

    // ts: Engine.sponsorInnerCircleAllowed
    pub(crate) fn sponsor_inner_circle_allowed(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        for source in controlled(&self.state.instances, actor) {
            let gate = self.behavior(source)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_inner_circle_minimum.clone())
            });
            let Some(gate) = gate else { continue };
            if gate.card_name != definition.name
                || !self.in_play(source)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let mut characters = 0.0;
            for card in controlled(&self.state.instances, actor) {
                if card.zone == ZoneName::InnerCircle
                    && self.def(card)?.primary_type == CardType::Character
                {
                    characters += 1.0;
                }
            }
            if characters < gate.minimum.0 {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.sponsorQuotaAllows
    pub(crate) fn sponsor_quota_allows(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let limit = self
            .definition_behavior(&definition)?
            .and_then(|b| b.group.as_ref().and_then(|g| g.sponsor_limit_per_seat));
        let Some(limit) = limit else { return Ok(true) };
        let mut count = 0.0;
        for other in self.state.instances.values() {
            if other.id != card.id
                && self.in_play(other)
                && other.sponsored_by_seat.as_deref() == Some(actor)
                && self.def(other)?.identity_key == definition.identity_key
            {
                count += 1.0;
            }
        }
        Ok(count < limit.0)
    }

    // ts: Engine.drakhSponsorshipPlanWithEntryBudget
    pub(crate) fn drakh_sponsorship_plan<'a>(
        &'a self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Option<(f64, Vec<&'a CardInstance>)>> {
        use crate::model::AgendaBehaviorAgendaRoundPolicy;

        let seat = faction(&self.state, actor)?;
        // `withReactionBudget`: only paymentSpendable reads the quote, so it is set on a copy of the seat.
        let mut budget_seat = None;
        if self.reaction_budget_applies(actor, card)? {
            let mut copy = seat.clone();
            copy.reaction_budget_quote = Some(crate::model::FactionStateReactionBudgetQuote {
                card_id: card.id.clone(),
                amount: js::JsNumber(self.reaction_card_budget(actor, Some(card))?),
                active: true,
            });
            budget_seat = Some(copy);
        }
        let spending_seat = budget_seat.as_ref().unwrap_or(seat);
        let definition = self.def(card)?;
        if seat.drakh
            || self.ongoing_sponsorship_banned(actor, card)?
            || self.faction_mark_gain_blocked(actor, MarkName::Shadow)?
        {
            return Ok(None);
        }
        if !self.behavior(card)?.is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|character| flag(character.drakh_ambassador))
        }) && !(definition.subtypes.iter().any(|value| value == "Drakh")
            && definition.bold_traits.iter().any(|value| value == "Ambassador"))
        {
            return Ok(None);
        }
        let Some(printed_cost) = definition.printed_cost else {
            return Ok(None);
        };
        if flag(definition.undefined_influence_cost)
            || !self.identity_allows(&definition, None)?
            || self.faction_mark_total(seat, MarkName::Vorlon)? > 0.0
        {
            return Ok(None);
        }

        let cost = self.agenda_round_fee(actor)?
            + js::max(
                0.0,
                printed_cost as f64 + self.shadow_card_surcharge(seat, &definition)?
                    - seat.banked_sponsorship_discount.unwrap_or(0) as f64,
            );
        let mut sponsors = Vec::new();
        for source in self.legal_sponsors(seat, Some("sponsor"))? {
            if self.def(source)?.primary_type != CardType::Character
                || self.loyal_to(source, Some("Drakh"))?
            {
                continue;
            }
            let mobilization = !self
                .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
                .is_empty();
            if !mobilization && !self.can_rotate_card_for_cost(source)? {
                continue;
            }
            let rotation_cost = if mobilization {
                0.0
            } else {
                self.host_rotate_influence_cost(source)?
            };
            if self.payment_spendable(spending_seat)? >= cost + rotation_cost {
                sponsors.push(source);
            }
        }
        Ok((!sponsors.is_empty()).then_some((cost, sponsors)))
    }

    // ts: Engine.ongoingSponsorshipBanned
    pub(crate) fn ongoing_sponsorship_banned(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        for ban in self.state.ongoing_sponsor_bans.iter().flatten() {
            if ban.actor == actor
                && ban.turn == self.state.turn
                && Some(&self.def(card)?.identity_key)
                    == self
                        .content
                        .definition(&ban.definition_id)
                        .map(|definition| &definition.identity_key)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.oqmSources
    pub(crate) fn oqm_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.continuity_sources(ContinuityCardPolicy::Oqm, false)? {
            if card.controller_seat == actor
                && !card.neutralized
                && self.reader().current_ability(card, &*self.def(card)?, AbilityName::Military)? > 0.0
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.oqmPotential
    pub(crate) fn oqm_potential(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
        {
            return Ok(0.0);
        }
        let mut total = 0.0;
        for source in self.oqm_sources(actor)? {
            total += js::floor(self.reader().current_ability(source, &*self.def(source)?, AbilityName::Military)? / 2.0);
        }
        Ok(total)
    }

    // ts: Engine.vorlonDreamLegal
    pub(crate) fn vorlon_dream_legal(&self, seat_id: &str, source: &CardInstance) -> EngineResult<bool> {
        let purge = self.behavior(source)?.is_some_and(|b| {
            flag(
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.sponsorship_discount.as_ref())
                    .and_then(|d| d.vorlon_mark_purge),
            )
        });
        if !purge
            || !self.in_play(source)
            || source.neutralized
            || self.host_text_blanked(source)?
            || source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Enhancement)
            || source.enhanced_faction_seat.as_deref() != Some(seat_id)
        {
            return Ok(false);
        }
        if let Some(used) = source.turn_sponsor_discount.as_ref()
            && used.turn == self.state.turn
            && used.generation == source.entry_generation
        {
            return Ok(false);
        }
        Ok(!self.mark_cost_sources(seat_id, MarkName::Vorlon)?.is_empty())
    }

    // ts: Engine.vorlonDreamPotential
    pub(crate) fn vorlon_dream_potential(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        action: SponsorOrPromote,
    ) -> EngineResult<f64> {
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
            || self
                .other_race(seat, self.def(card)?.as_ref(), Some(card))?
                .is_none()
        {
            return Ok(0.0);
        }
        if let Some(frame) = self.state.vorlon_dream_payment.as_ref()
            && frame.subject_id == card.id
            && frame.subject_generation.0 == card.entry_generation as f64
            && frame.action == action
        {
            return Ok(0.0);
        }
        for source in self.sponsorship_discount_sources(&seat.seat_id)? {
            if self.vorlon_dream_legal(&seat.seat_id, source)? {
                return Ok((self.faction_mark_total(seat, MarkName::Vorlon)? - 1.0).max(0.0));
            }
        }
        Ok(0.0)
    }

    // ts: Engine.optionalSponsorSavings
    pub(crate) fn optional_sponsor_savings(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        action: SponsorOrPromote,
    ) -> EngineResult<f64> {
        let definition = self.def(card)?;
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
            || definition.primary_type != CardType::Character
            || present(definition.printed_race.as_deref()).is_none()
        {
            return Ok(0.0);
        }
        let uses = self.state.acolyte_uses.as_deref().unwrap_or(&[]);
        let affirm =
            if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::AffirmAlliance) {
                self.ambassador_diplomacy_discount(seat)?
            } else {
                0.0
            };
        // ts: Engine.acolyteCandidates (only their count is used)
        let mut extra = 0usize;
        for source in controlled(&self.state.instances, &seat.seat_id) {
            let Some(spec) = self.behavior(source)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.optional_sponsor_discount.clone())
            }) else {
                continue;
            };
            if !self.in_play(source)
                || source.rotated
                || source.neutralized
                || source.neutralized_at_turn == Some(self.state.turn)
                || uses.iter().any(|used| used.source_id == source.id)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            if Some(spec.race.as_str()) == definition.printed_race.as_deref()
                && spec.actions.contains(&action)
            {
                extra += 1;
            }
        }
        // ts: Engine.acolyteDiscards (only their count is used)
        let event_id = card.sponsor_action_event_id.as_deref();
        let discards = self
            .hand(&seat.seat_id)?
            .into_iter()
            .filter(|other| other.id != card.id && Some(other.id.as_str()) != event_id)
            .count();
        let potential = self.vorlon_dream_potential(seat, card, action)?;
        let spare = non_negative(discards as f64 - uses.len() as f64);
        Ok(potential + affirm + uses.len() as f64 * 2.0 + 2.0 * js::min(extra as f64, spare))
    }

    // ts: Engine.hostRotateInfluenceCost
    /// Personal Enemies: sum of attached aftermath rotate influence costs.
    pub(crate) fn host_rotate_influence_cost(&self, card: &CardInstance) -> EngineResult<f64> {
        for frame in self.foreign_character_frames() {
            if frame.target_id == card.id
                && frame.target_generation == card.entry_generation
                && frame.rotation_prepaid
                && !frame.rotation_consumed.unwrap_or(false)
                && frame.rotation_sequence == card.rotation_sequence
                && self.foreign_character_grant_valid(frame)?
            {
                return Ok(0.0);
            }
        }
        let mut cost = 0.0;
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || attached.neutralized
                || !matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            cost += self
                .behavior(attached)?
                .and_then(|b| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.host_rotate_influence_cost)
                })
                .map_or(0.0, |n| n.0);
        }
        // "Apply 2 influence when you rotate" (Ipsha Battleglobe) is the card's own rotation cost.
        if !self.host_text_blanked(card)? {
            cost += self.behavior(card)?
                .and_then(|behavior| behavior.fleet.as_ref().and_then(|fleet| fleet.rotate_influence_cost))
                .map_or(0.0, |n| n.0);
        }
        Ok(cost)
    }

    // ts: Engine.locationSponsorSaving
    pub(crate) fn location_sponsor_saving(&self, source: &CardInstance) -> EngineResult<f64> {
        let name = self.behavior(source)?.and_then(|b| {
            b.location
                .as_ref()
                .and_then(|l| l.optional_sponsor_discount_per_named_card.clone())
        });
        let Some(name) = name.filter(|name| !name.is_empty()) else {
            return Ok(0.0);
        };
        let mut count = 0.0;
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.name == name {
                count += 1.0;
            }
        }
        Ok(count)
    }

    // ts: Engine.sponsorDiscountLocations
    pub(crate) fn sponsor_discount_locations(
        &self,
        actor: &str,
        card: &CardInstance,
        sponsor: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        if self.def(card)?.primary_type == CardType::Character
            || self.def(sponsor)?.primary_type != CardType::Character
            || sponsor.controller_seat != actor
            || !self.in_play(sponsor)
            || sponsor.rotated
            || sponsor.neutralized
        {
            return Ok(Vec::new());
        }
        let mut result = Vec::new();
        for location in controlled(&self.state.instances, actor) {
            let named = self.behavior(location)?.is_some_and(|b| {
                b.location.as_ref().is_some_and(|l| {
                    present(l.optional_sponsor_discount_per_named_card.as_deref()).is_some()
                })
            });
            if !named
                || !self.in_play(location)
                || location.rotated
                || location.neutralized
                || self.host_text_blanked(location)?
            {
                continue;
            }
            if self.can_rotate_card(location, actor, super::sponsor_sources::RotationPurpose::Cost)?
                && self.location_sponsor_saving(location)? > 0.0
            {
                result.push(location);
            }
        }
        Ok(result)
    }

    // ts: Engine.sponsorAffordableNative
    fn sponsor_affordable_native(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        source: &CardInstance,
        quoted: Option<Price>,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if !self.entry_promotion_president_sponsor(&seat.seat_id, Some(source), &definition)?
            && definition.primary_type == CardType::Group
            && definition.race_restricted
            && definition.printed_race.as_deref() != Some(seat.race.as_str())
            && definition.printed_race.as_deref() != Some("Neutral")
            && self.own_faction_policy_foreign_groups(seat)?
        {
            let sponsor_type_ok = self.def(source)?.primary_type == CardType::Character
                || (!self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        flag(b.group.as_ref().and_then(|g| g.sponsor_as_inner_circle))
                    }));
            let loyal = match definition.printed_race.as_deref() {
                Some(race) => self.loyal_to(source, Some(race))?,
                None => self.loyal_to(source, None)?,
            };
            if !sponsor_type_ok || !loyal {
                return Ok(false);
            }
        }
        let cost = match quoted {
            Some(quoted) => quoted,
            None => self.sponsor_cost(
                seat,
                &definition,
                card.sponsorship_host_id.as_deref(),
                Some(&source.id),
                0.0,
            )?,
        };
        let Price::Cost(cost) = cost else {
            return Ok(false);
        };
        if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn) {
            return Ok(self.enhancement_sponsor_legal(card, source)?
                && self.payment_spendable(seat)?
                    >= cost + self.host_rotate_influence_cost(source)?);
        }
        let saved = js::min(
            cost,
            self.optional_sponsor_savings(seat, card, SponsorOrPromote::Sponsor)?
                + self.oqm_potential(&seat.seat_id, card)?,
        );
        let locations = self.sponsor_discount_locations(&seat.seat_id, card, source)?;
        for location in locations {
            let price = self.sponsor_payable(
                seat,
                &definition,
                non_negative(cost - saved - self.location_sponsor_saving(location)?),
            )?;
            if self.payment_spendable(seat)? >= price + self.host_rotate_influence_cost(location)? {
                return Ok(true);
            }
        }
        let rotation = if js::truthy_number(self.named_sponsor_discount(source, &definition)?)
            || !self
                .agenda_round_sources(
                    crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization,
                    Some(&seat.seat_id),
                )?
                .is_empty()
        {
            0.0
        } else {
            self.host_rotate_influence_cost(source)?
        };
        let payable = self.sponsor_payable(seat, &definition, cost - saved)?;
        Ok(self.payment_spendable(seat)? >= payable + rotation)
    }

    // ts: Engine.sponsorAffordable
    /// `withCharacterActionQuote` only sets the payment context `paymentSpendable` reads, which the
    /// stub above does not need.
    pub(crate) fn sponsor_affordable(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        source: &CardInstance,
        quoted: Option<Price>,
    ) -> EngineResult<bool> {
        self.sponsor_affordable_native(seat, card, source, quoted)
    }

    // ts: Engine.responseSources
    pub(crate) fn response_sources(&self, kind: ResponseCardPolicy) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self.response_kind(Some(card))? == Some(kind)
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.responseFirstOne
    pub(super) fn response_first_one(&self, actor: &str) -> EngineResult<bool> {
        for source in self.response_sources(ResponseCardPolicy::FirstOne)? {
            if self
                .faction_enhancement_targets(source)?
                .iter()
                .any(|seat| seat == actor)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.initializePremonition
    pub(super) fn initialize_premonition(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut events = Vec::new();
        let mut options = Vec::new();
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Event && self.behavior(card)?.is_some_and(|b| b.event.is_some()) {
                events.push(card.id.clone());
                options.push(serde_json::json!({"id":card.id,"label":definition.name}));
            }
        }
        if events.is_empty() {
            return Err(EngineError::Rejected("Premonition must store one event when sponsored.".to_owned()));
        }
        let source_generation = self.instance(source_id)?.entry_generation;
        let parts = vec![serde_json::json!(source_generation)];
        let Some(selected) = self.continuity_rule_decision(actor, source_id, "premonition-store", parts, options, true)? else {
            return Ok(());
        };
        if !events.contains(&selected) {
            return Err(EngineError::Rejected("That event left your hand.".to_owned()));
        }
        self.move_zone(&selected, ZoneName::Support)?;
        let event = self.instance_mut(&selected)?;
        event.face_down = true;
        event.attached_to = Some(source_id.to_owned());
        event.converted_card_type = Some(super::helpers::literal(serde_json::json!("contingency"))?);
        event.converted_subtypes = Some(super::helpers::literal(serde_json::json!([]))?);
        let generation = event.entry_generation;
        let stored = super::helpers::literal(serde_json::json!({
            "generation":generation,"sourceId":source_id,"sourceGeneration":self.instance(source_id)?.entry_generation,
        }))?;
        self.instance_mut(&selected)?.premonition_stored = Some(stored);
        Ok(())
    }

    // ts: Engine.premonitionEvents, as the emptiness test canSponsor uses
    fn has_premonition_events(&self, actor: &str) -> EngineResult<bool> {
        for card in self.hand(actor)? {
            if self.def(card)?.primary_type == CardType::Event
                && self.behavior(card)?.is_some_and(|b| b.event.is_some())
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.valariusCandidate
    pub(crate) fn valarius_candidate(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if card.zone != ZoneName::Hand
            || self.zone_seat(card) != actor
            || definition.primary_type != CardType::Enhancement
            || definition.printed_cost.is_none()
            || definition.undefined_influence_cost == Some(true)
            || !self.definition_behavior(&definition)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|enhancement| {
                    js_name(&enhancement.attach_to).as_deref() == Some("fleet")
                        && enhancement.cannot_become_faction_enhancement != Some(true)
                })
            })
        {
            return Ok(false);
        }
        for other in self.state.instances.values() {
            if self.in_play(other)
                && other.valarius_faction.as_ref().is_some_and(|grant| {
                    grant.generation == other.entry_generation && grant.seat_id == actor
                })
                && self.def(other)?.identity_key == definition.identity_key
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.valariusSources
    pub(crate) fn valarius_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && self
                    .behavior(source)?
                    .is_some_and(|b| flag(b.enhancement.as_ref().and_then(|e| e.valarius)))
                && !self.host_text_blanked(source)?
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    pub(crate) fn valarius_sponsorship_options(&self, actor: &str) -> EngineResult<Vec<serde_json::Value>> {
        let sources = self.valarius_sources(actor)?;
        if sources.is_empty() {
            return Ok(Vec::new());
        }
        let hand = self.hand(actor)?;
        let owner = faction(&self.state, actor)?;
        let mut options = Vec::new();
        for source in sources {
            for card in &hand {
                let definition = self.def(card)?;
                if !race_allows_faction(&definition, owner) || definition.primary_type != CardType::Enhancement || definition.printed_cost.is_none()
                    || definition.undefined_influence_cost == Some(true)
                    || !self.definition_behavior(&definition)?.is_some_and(|behavior| {
                        behavior.enhancement.as_ref().is_some_and(|enhancement| {
                            js_name(&enhancement.attach_to).as_deref() == Some("fleet")
                                && enhancement.cannot_become_faction_enhancement != Some(true)
                        })
                    })
                {
                    continue;
                }
                let mut live_copy = false;
                for other in self.state.instances.values() {
                    if self.in_play(other) && other.valarius_faction.as_ref().is_some_and(|grant| {
                        grant.generation == other.entry_generation && grant.seat_id == actor
                    }) && self.def(other)?.identity_key == definition.identity_key
                    {
                        live_copy = true;
                        break;
                    }
                }
                if live_copy {
                    continue;
                }
                let mut quote = Engine::new(self.state.clone(), self.content.clone());
                quote.instance_mut(&card.id)?.valarius_faction = Some(Box::new(crate::model::CardInstanceValariusFaction {
                    generation: card.entry_generation,
                    seat_id: actor.to_owned(),
                    source_id: source.id.clone(),
                    source_generation: source.entry_generation,
                }));
                let quoted_card = quote.instance(&card.id)?;
                let seat = faction(&quote.state, actor)?;
                if quote.can_sponsor(seat, quoted_card, false, false)? {
                    options.push(serde_json::json!({
                        "id":format!("valarius-sponsor:{}:{}:{}:{}",card.id,card.entry_generation,source.id,source.entry_generation),
                        "label":format!("Use Valarius to sponsor {} as a faction enhancement",definition.name),
                    }));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.lateConflictSanctioned
    pub(crate) fn late_conflict_sanctioned(&self, actor: &str) -> bool {
        self.state
            .late_conflict_sanctions
            .iter()
            .flatten()
            .any(|rule| rule.seat == actor && rule.until_turn >= self.state.turn)
    }

    // ts: Engine.ongoingSources
    pub(crate) fn ongoing_sources(&self, kind: OngoingCardPolicy) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && self.ongoing_kind(source)? == Some(kind)
                && !self.host_text_blanked(source)?
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.ongoingRegentBlocks
    fn ongoing_regent_blocks(&self, card: &CardInstance) -> EngineResult<bool> {
        let emperor = |engine: &Self, c: &CardInstance| -> EngineResult<bool> {
            Ok(engine.def(c)?.primary_type == CardType::Character
                && engine
                    .effective_bold_traits(c)?
                    .iter()
                    .any(|t| t.to_lowercase().contains("centauri emperor")))
        };
        if self.ongoing_kind(card)? == Some(OngoingCardPolicy::Regent) {
            for other in self.state.instances.values() {
                if self.in_play(other) && emperor(self, other)? {
                    return Ok(true);
                }
            }
        }
        Ok(emperor(self, card)? && !self.ongoing_sources(OngoingCardPolicy::Regent)?.is_empty())
    }

    // ts: Engine.needsShadowWarAdmission
    pub(crate) fn needs_shadow_war_admission(&self, card: &CardInstance) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        let during = behavior.as_ref().is_some_and(|b| {
            flag(
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_during_shadow_war),
            ) || flag(b.fleet.as_ref().and_then(|f| f.sponsor_during_shadow_war))
        });
        let after = behavior.as_ref().is_some_and(|b| {
            b.fleet.as_ref().is_some_and(|f| {
                present(f.sponsor_after_shadow_war_and_named_entry.as_deref()).is_some()
            })
        });
        Ok((during && !self.state.shadow_war)
            || (after
                && !(self.state.shadow_war
                    || self.state.shadow_war_has_begun.unwrap_or(false)
                    || self.state.shadow_vorlon_influence_locked)))
    }

    // ts: Engine.friendlessAttachments, as the emptiness test canSponsor uses
    pub(crate) fn has_friendless_attachments(&self, host: &CardInstance) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    flag(b.aftermath.as_ref().and_then(|a| a.friendless_forgotten))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.timingEnhancements, as canSponsor's Corporations Go On test uses them
    fn corporations_go_on_covers(&self, seat_id: &str) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if !self.in_play(source)
                || source.face_down
                || source.neutralized
                || self
                    .behavior(source)?
                    .is_none_or(|b| b.enhancement.is_none())
                || self.host_text_blanked(source)?
            {
                continue;
            }
            if self
                .behavior(source)?
                .is_some_and(|b| flag(b.enhancement.as_ref().and_then(|e| e.corporations_go_on)))
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == seat_id)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(crate) fn faction_mark_gain_blocked(&self, seat_id: &str, mark: MarkName) -> EngineResult<bool> {
        self.faction_mark_gain_blocked_except(seat_id, mark, None)
    }

    // ts: Engine.factionMarkGainBlocked
    pub(crate) fn faction_mark_gain_blocked_except(
        &self,
        seat_id: &str,
        mark: MarkName,
        except: Option<&str>,
    ) -> EngineResult<bool> {
        for source in controlled(&self.state.instances, seat_id) {
            if Some(source.id.as_str()) == except || !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let behavior = self.behavior(source)?;
            let character = behavior
                .as_ref()
                .and_then(|b| b.character.as_ref())
                .and_then(|c| c.forbid_faction_mark_gain);
            let agenda = source.zone == ZoneName::Agenda
                && !source.face_down
                && behavior.as_ref().is_some_and(|b| {
                    b.agenda
                        .as_ref()
                        .and_then(|a| a.forbid_gaining_marks.as_ref())
                        .is_some_and(|marks| marks.contains(&mark))
                });
            if character == Some(mark) || agenda {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.entryMarkGainProhibited
    pub(crate) fn entry_mark_gain_prohibited(
        &self,
        definition: &CardDefinition,
        seat_id: &str,
    ) -> EngineResult<bool> {
        if !matches!(
            definition.primary_type,
            CardType::Character | CardType::Fleet | CardType::Location
        ) || flag(
            self.definition_behavior(definition)?
                .and_then(|b| b.symbolic_marks),
        ) {
            return Ok(false);
        }
        // `Object.entries(printedMarks)` in the printing's key order; the test is a plain `some`.
        for mark in [
            MarkName::Conspiracy,
            MarkName::Destiny,
            MarkName::Doom,
            MarkName::Strife,
            MarkName::Shadow,
            MarkName::Vorlon,
        ] {
            if definition.printed_marks.get(mark).is_some_and(|n| n != 0)
                && self.faction_mark_gain_blocked(seat_id, mark)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.homeworldEntryLegal, without an excluded card
    pub(crate) fn homeworld_entry_legal(&self, controller: &str) -> EngineResult<bool> {
        let own = &faction(&self.state, controller)?.race;
        for card in self.state.instances.values() {
            if self.in_play(card) && self.racial_homeworld_race(card)?.as_deref() == Some(own) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.flagshipControlAllowed
    pub(crate) fn flagship_control_allowed(
        &self,
        card: &CardInstance,
        controller: &str,
    ) -> EngineResult<bool> {
        if let Some(cap) = self.behavior(card)?.and_then(|b| b.max_controlled_copies) {
            let identity = self.def(card)?.identity_key.clone();
            let mut count = 0.0;
            for other in controlled(&self.state.instances, controller) {
                if other.id != card.id
                    && self.in_play(other)
                    && self.def(other)?.identity_key == identity
                {
                    count += 1.0;
                }
            }
            if count >= cap.0 {
                return Ok(false);
            }
        }
        let flagship = |engine: &Self, entry: &CardInstance| -> EngineResult<bool> {
            Ok(engine
                .def(entry)?
                .bold_traits
                .iter()
                .any(|t| contains_word_ci(t, "flagship")))
        };
        if !flagship(self, card)? {
            return Ok(true);
        }
        for other in controlled(&self.state.instances, controller) {
            if other.id != card.id && self.in_play(other) && flagship(self, other)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.foreignCharacterBarred
    pub(super) fn foreign_character_barred(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat);
        let race = match ambassador {
            Some(ambassador) => self.race(ambassador)?,
            None => Some(seat.race.clone()),
        };
        let shares = match ambassador {
            Some(ambassador) => {
                // ts: cardsShareLoyalty (stats.ts)
                let reader = self.reader();
                let left = reader.effective_loyalties(card, self.def(card)?.as_ref())?;
                let right =
                    reader.effective_loyalties(ambassador, self.def(ambassador)?.as_ref())?;
                right.iter().any(|race| left.contains(race))
            }
            None => self.loyal_to(card, race.as_deref())?,
        };
        if shares {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == actor)
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.casualty_settlement == Some(CasualtyAftermathKind::Hatred)
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.conflictTargetsController
    pub(crate) fn conflict_targets_controller(
        &self,
        conflict: &ConflictState,
        seat_id: &str,
    ) -> EngineResult<bool> {
        if conflict
            .pair_targets
            .as_ref()
            .is_some_and(|(first, second)| first == seat_id || second == seat_id)
            || conflict.target_faction_seat.as_deref() == Some(seat_id)
            || conflict.target_race.as_deref() == Some(faction(&self.state, seat_id)?.race.as_str())
        {
            return Ok(true);
        }
        if let Some(location) = present(conflict.target_location_id.as_deref())
            .and_then(|id| self.state.instances.get(id))
            && location.controller_seat == seat_id
        {
            return Ok(true);
        }
        Ok(present(conflict.target_card_id.as_deref())
            .and_then(|id| self.state.instances.get(id))
            .is_some_and(|target| {
                !target.uncontrolled_global.unwrap_or(false) && target.controller_seat == seat_id
            }))
    }

    // ts: Engine.agendaDisrupted
    pub(super) fn agenda_disrupted(&self, seat_id: &str) -> EngineResult<bool> {
        let ambassador = faction(&self.state, seat_id)?
            .ambassador_instance_id
            .as_deref();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    flag(
                        b.aftermath
                            .as_ref()
                            .and_then(|a| a.disrupt_host_faction_agenda),
                    )
                })
                && !self.host_text_blanked(source)?
                && source.attached_to.as_deref() == ambassador
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.agendaChangeLocked
    pub(super) fn agenda_change_locked(&self, seat_id: &str) -> EngineResult<bool> {
        let terror = self
            .response_sources(ResponseCardPolicy::Terror)?
            .iter()
            .any(|card| card.controller_seat == seat_id);
        if terror {
            for conflict in &self.state.conflicts {
                if conflict.status == ConflictStateStatus::Initiated
                    && self.conflict_targets_controller(conflict, seat_id)?
                {
                    return Ok(true);
                }
            }
        }
        if self
            .active_turn_rules(TurnRuleKind::AgendaLock)
            .iter()
            .any(|rule| rule.target_seat.as_deref() == Some(seat_id))
        {
            return Ok(true);
        }
        // ts: Engine.statementLocksAgenda
        for card in controlled(&self.state.instances, seat_id) {
            if card.zone != ZoneName::Agenda {
                continue;
            }
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && source.attached_to.as_deref() == Some(card.id.as_str())
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        flag(
                            b.aftermath
                                .as_ref()
                                .and_then(|a| a.host_agenda_major_only_replacement),
                        )
                    })
                {
                    return Ok(true);
                }
            }
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|b| {
                    flag(
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.agenda_major_replacement_only),
                    )
                })
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == seat_id)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.legacySources
    pub(super) fn legacy_sources(&self, actor: &str, side: MarkName) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let legacy = self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    flag(if side == MarkName::Shadow {
                        e.dark_legacy
                    } else {
                        e.vorlon_legacy
                    })
                })
            });
            if legacy
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == actor)
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.playVorlonInfluence, as a preview
    fn preview_vorlon_influence(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        if let Some(selected) =
            self.selected_legacy_influence(actor, card, MarkName::Vorlon)?
        {
            return Ok(selected);
        }
        let influence = self.state.vorlon_influence as f64;
        Ok(if self.legacy_side_available(actor, card, MarkName::Vorlon)? {
            js::max(
                influence,
                self.faction_mark_total(faction(&self.state, actor)?, MarkName::Vorlon)?,
            )
        } else {
            influence
        })
    }

    // ts: Engine.selectedLegacyInfluence
    pub(crate) fn selected_legacy_influence(
        &self,
        actor: &str,
        card: &CardInstance,
        side: MarkName,
    ) -> EngineResult<Option<f64>> {
        let play = if side == MarkName::Shadow {
            card.shadow_play.as_ref()
        } else {
            card.vorlon_play.as_ref()
        };
        if self.def(card)?.primary_type != CardType::Agenda
            && let Some(selected) = play
            && selected.generation == card.entry_generation
            && selected.turn == self.state.turn
        {
            if let Some(grant_id) = present(selected.grant_id.as_deref()) {
                let held = self.legacy_sources(actor, side)?.iter().any(|grant| {
                    grant.id == grant_id
                        && Some(grant.entry_generation) == selected.grant_generation
                });
                if !held {
                    return Err(EngineError::Rejected(
                        "That influence substitution grant changed.".to_owned(),
                    ));
                }
            }
            return Ok(Some(selected.value as f64));
        }
        Ok(None)
    }

    // ts: Engine.legacySideAvailable
    pub(super) fn legacy_side_available(
        &self,
        actor: &str,
        card: &CardInstance,
        side: MarkName,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if definition.primary_type == CardType::Agenda {
            return Ok(false);
        }
        let typed = side == MarkName::Vorlon
            && self.behavior(card)?.is_some_and(|b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| e.sponsor_minimum_vorlon_influence.is_some())
            });
        let text = definition
            .effective_text_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .unwrap_or(&definition.printed_text);
        Ok((typed || mentions_influence(text, side))
            && !self.legacy_sources(actor, side)?.is_empty())
    }

    // ts: Engine.substitutedInfluenceFloor
    pub(crate) fn substituted_influence_floor(
        &self,
        actor: &str,
        card: &CardInstance,
        side: MarkName,
    ) -> EngineResult<f64> {
        if let Some(selected) = self.selected_legacy_influence(actor, card, side)? {
            return Ok(selected);
        }
        let global = if side == MarkName::Shadow {
            self.state.shadow_influence
        } else {
            self.state.vorlon_influence
        } as f64;
        Ok(
            if self.legacy_side_available(actor, card, side)? {
                js::min(
                    global,
                    self.faction_mark_total(faction(&self.state, actor)?, side)?,
                )
            } else {
                global
            },
        )
    }

    // ts: Engine.isHomeworld
    pub(crate) fn is_homeworld(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        Ok(definition.primary_type == CardType::Location
            && (self
                .racial_homeworld_race(card)?
                .is_some_and(|race| !race.is_empty())
                || definition
                    .bold_traits
                    .iter()
                    .any(|t| t.to_lowercase().contains("homeworld"))
                || definition.name.to_lowercase().contains("homeworld")))
    }

    // ts: Engine.powerBlockHomeworld, as canSponsor's presence test
    pub(super) fn has_power_block_homeworld(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        if self.state.civil_war_races.contains(&seat.race) {
            return Ok(false);
        }
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Location
                && self.is_homeworld(card)?
                && self.loyal_to(card, Some(&seat.race))?
                && card.controller_seat != actor
                && !card.uncontrolled_global.unwrap_or(false)
                && self.political_race(seat)
                    == self.political_race(faction(&self.state, &card.controller_seat)?)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.legalFactionEnhancementTargets
    /// The seats this enhancement could be played on. `ignore_copies` also admits a seat that
    /// already has a copy, as the ISA host check asks.
    pub(crate) fn legal_faction_enhancement_targets(
        &self,
        source: &CardInstance,
        ignore_copies: bool,
    ) -> EngineResult<Vec<String>> {
        let behavior = self.behavior(source)?;
        let rule = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        if rule.is_some_and(|e| flag(e.cannot_become_faction_enhancement)) {
            return Ok(Vec::new());
        }
        let definition = self.def(source)?;
        let mut targets = Vec::new();
        for seat in active_factions(&self.state) {
            if !self.targeted_mark_requirement_met(
                &source.controller_seat,
                rule.and_then(|e| e.sponsor_marks_required.as_ref()),
                &seat.seat_id,
                true,
            )? {
                continue;
            }
            if let Some(range) = rule.and_then(|e| e.faction_unrest_entry.as_ref()) {
                let unrest = seat.unrest as f64;
                if !(unrest >= range.min.0 && unrest <= range.max.0) {
                    continue;
                }
            }
            if rule.is_some_and(|e| flag(e.target_self_faction))
                && seat.seat_id != source.controller_seat
            {
                continue;
            }
            if let Some(race) = rule
                .and_then(|e| e.target_faction_race.as_deref())
                .filter(|race| !race.is_empty())
                && seat.race != race
            {
                continue;
            }
            if !race_allows_faction(&definition, seat) {
                continue;
            }
            if let Some(block) = rule.and_then(|e| e.block_fleet_repair.as_ref()) {
                let mut locations = 0.0;
                for card in controlled(&self.state.instances, &seat.seat_id) {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Location {
                        locations += 1.0;
                    }
                }
                if locations.partial_cmp(&block.sponsor_below_locations.0)
                    != Some(std::cmp::Ordering::Less)
                {
                    continue;
                }
            }
            if !ignore_copies && self.seat_has_copy(source, &seat.seat_id)? {
                continue;
            }
            targets.push(seat.seat_id.clone());
        }
        Ok(targets)
    }

    /// Another card in play enhancing the seat has this card's identity.
    fn seat_has_copy(&self, source: &CardInstance, seat_id: &str) -> EngineResult<bool> {
        for other in self.state.instances.values() {
            if other.id != source.id
                && self.in_play(other)
                && self
                    .faction_enhancement_targets(other)?
                    .iter()
                    .any(|seat| seat == seat_id)
                && self.def(other)?.identity_key == self.def(source)?.identity_key
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.legalIsaEnhancementHosts
    /// The ISA-sharing hosts in play that could take this faction enhancement.
    pub(super) fn legal_isa_enhancement_hosts(&self, source: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut hosts = Vec::new();
        let behavior = self.behavior(source)?;
        let Some(effect) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) else {
            return Ok(hosts);
        };
        let definition = self.def(source)?;
        if !definition
            .subtypes
            .iter()
            .any(|kind| kind.to_lowercase() == "faction")
            || flag(effect.target_self_faction)
            || effect
                .target_faction_race
                .as_deref()
                .is_some_and(|race| !race.is_empty())
            || definition
                .printed_race
                .as_deref()
                .is_some_and(|race| !race.is_empty() && race != "Neutral")
            || !self.state.isa.exists
        {
            return Ok(hosts);
        }
        if !self
            .legal_faction_enhancement_targets(source, true)?
            .iter()
            .any(|seat| self.state.isa.members.contains(seat))
        {
            return Ok(hosts);
        }
        for host in self.state.instances.values() {
            if !self.in_play(host)
                || host.face_down
                || self.host_text_blanked(host)?
                || !self.behavior(host)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| flag(e.share_faction_enhancements_with_isa))
                })
            {
                continue;
            }
            let mut copy = false;
            for other in self.state.instances.values() {
                if other.id != source.id
                    && self.in_play(other)
                    && other.attached_to.as_deref() == Some(host.id.as_str())
                    && self.def(other)?.identity_key == definition.identity_key
                {
                    copy = true;
                    break;
                }
            }
            if !copy {
                hosts.push(host);
            }
        }
        Ok(hosts)
    }

    // ts: Engine.sponsorshipConspiracy
    pub(crate) fn sponsorship_conspiracy(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        let mut total = self.faction_mark_total(seat, MarkName::Conspiracy)?;
        if self.psi_corps_card(definition, Some(seat))? {
            // ts: Engine.ownFactionPolicy "sponsorPsiCorpsWithDestiny"
            let mut policy = false;
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        flag(
                            b.enhancement
                                .as_ref()
                                .and_then(|e| e.sponsor_psi_corps_with_destiny),
                        )
                    })
                    && self
                        .faction_enhancement_targets(source)?
                        .contains(&seat.seat_id)
                {
                    policy = true;
                    break;
                }
            }
            if policy {
                total += self.faction_mark_total(seat, MarkName::Destiny)?;
            }
        }
        Ok(total)
    }

    // ts: Engine.restrictedCount
    pub(crate) fn restricted_count(&self, seat: &FactionState) -> EngineResult<f64> {
        let mut count = 0.0;
        for card in controlled(&self.state.instances, &seat.seat_id) {
            let Some(race) = self.race(card)? else {
                continue;
            };
            if !race.is_empty()
                && race != "Psi Corps"
                && race != "Neutral"
                && !self.instance_psi_corps(card)?
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                count += 1.0;
            }
        }
        Ok(count)
    }

    // ts: Engine.withReactionBudget
    /// Runs with the card's reaction purse quoted, then restores the prior quote and files the
    /// card's reactionPurse operations under its event play.
    pub(crate) fn with_reaction_budget<T>(
        &mut self,
        actor: &str,
        card_id: Option<&str>,
        run: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let Some(card) = card_id.and_then(|id| self.state.instances.get(id)) else {
            return run(self);
        };
        if !self.reaction_budget_applies(actor, card)? {
            return run(self);
        }
        let amount = self.reaction_card_budget(actor, Some(card))?;
        let (card_id, event_id) = (card.id.clone(), card.sponsor_action_event_id.clone());
        let operation_start = self.state.operations.len();
        let prior = self.faction_mut(actor)?.reaction_budget_quote.replace(
            crate::model::FactionStateReactionBudgetQuote { card_id: card_id.clone(), amount: js::JsNumber(amount), active: true },
        );
        let result = run(self);
        if let Some(live) = self.state.factions.iter_mut().find(|seat| seat.seat_id == actor) {
            live.reaction_budget_quote = prior;
        }
        let ops: Vec<String> = self.state.operations.iter().skip(operation_start)
            .filter(|op| op.kind == crate::model::OperationKind::ReactionPurse
                && op.source_instance_id.as_deref() == Some(card_id.as_str()))
            .map(|op| op.id.clone())
            .collect();
        if !ops.is_empty() {
            let turn = self.state.turn;
            if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| {
                event_id.as_deref() == Some(play.id.as_str())
                    || play.source_instance_id.as_deref() == Some(card_id.as_str()) && play.turn == Some(turn)
            }) {
                for op in ops {
                    if !play.operation_ids.contains(&op) {
                        play.operation_ids.push(op);
                    }
                }
            }
        }
        result
    }

    // ts: Engine.withReactionBudget, for a read-only run
    /// The quote is set on a copy of the engine; a read-only run records no operations.
    pub(crate) fn with_reaction_budget_read<T>(
        &self,
        actor: &str,
        card: &CardInstance,
        run: impl FnOnce(&Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        if !self.reaction_budget_applies(actor, card)? {
            return run(self);
        }
        let amount = self.reaction_card_budget(actor, Some(card))?;
        let mut quoted = self.clone();
        quoted.faction_mut(actor)?.reaction_budget_quote = Some(crate::model::FactionStateReactionBudgetQuote {
            card_id: card.id.clone(),
            amount: js::JsNumber(amount),
            active: true,
        });
        run(&quoted)
    }

    // ts: Engine.withReactionBudget with reactionCardBudget
    /// A reaction purse quote is set only when the card has a positive Shadow reaction budget.
    fn reaction_budget_applies(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let Ok(seat) = faction(&self.state, actor) else {
            return Ok(false);
        };
        if seat
            .reaction_budget_quote
            .as_ref()
            .is_some_and(|quote| quote.card_id == card.id)
            || !self.definition_played_mark(
                self.content.definition(&card.definition_id),
                MarkName::Shadow,
            )?
        {
            return Ok(false);
        }
        Ok(self.reaction_shadow_budget(seat)? != 0.0)
    }

    // ts: Engine.reactionCardBudget
    pub(crate) fn reaction_card_budget(&self, actor: &str, card: Option<&CardInstance>) -> EngineResult<f64> {
        match card {
            Some(card)
                if self.definition_played_mark(
                    self.content.definition(&card.definition_id),
                    MarkName::Shadow,
                )? =>
            {
                self.reaction_shadow_budget(faction(&self.state, actor)?)
            }
            _ => Ok(0.0),
        }
    }

    // ts: Engine.reactionShadowBudget
    /// Each Morden source's unused Shadow purse this turn: source, generation and amount.
    pub(crate) fn reaction_shadow_grants(&self, actor: &str) -> EngineResult<Vec<(String, i64, i64)>> {
        let seat = faction(&self.state, actor)?;
        let marks = self.faction_mark_total(seat, MarkName::Shadow)?;
        let mut grants = Vec::new();
        for source in self.continuity_sources(ContinuityCardPolicy::Morden, false)? {
            let used: i64 = seat.reaction_shadow_uses.iter().flatten()
                .filter(|grant| grant.source_id == source.id
                    && grant.generation == source.entry_generation
                    && grant.turn == self.state.turn)
                .map(|grant| grant.amount)
                .sum();
            let amount = js::JsNumber(non_negative(marks - used as f64)).to_safe_integer().ok_or_else(|| {
                EngineError::Unrepresentable(format!("a Shadow purse {marks}"))
            })?;
            grants.push((source.id.clone(), source.entry_generation, amount));
        }
        Ok(grants)
    }

    // ts: Engine.reactionShadowBudget, summed
    fn reaction_shadow_budget(&self, seat: &FactionState) -> EngineResult<f64> {
        let marks = self.faction_mark_total(seat, MarkName::Shadow)?;
        let mut budget = 0.0;
        for source in self.continuity_sources(ContinuityCardPolicy::Morden, false)? {
            let used: f64 = seat
                .reaction_shadow_uses
                .iter()
                .flatten()
                .filter(|grant| {
                    grant.source_id == source.id
                        && grant.generation == source.entry_generation
                        && grant.turn == self.state.turn
                })
                .map(|grant| grant.amount as f64)
                .sum();
            budget += non_negative(marks - used);
        }
        Ok(budget)
    }

    // ts: Engine.canSponsor
    pub(crate) fn can_sponsor(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        free_agenda: bool,
        requirements_only: bool,
    ) -> EngineResult<bool> {
        if self.copy_entry_unprepared_drone(card)? {
            for donor in self.copy_entry_drone_donors(&seat.seat_id, card)? {
                if self.can_sponsor(seat, &self.drone_staged(card, donor)?, free_agenda, requirements_only)? {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        self.with_reaction_budget_read(&seat.seat_id, card, |engine| {
            // Only the stored seat carries the quote; a hypothetical seat (You Are Expendable) keeps its changes.
            let seat = if std::ptr::eq(engine, self) || faction(&self.state, &seat.seat_id)? != seat {
                seat
            } else {
                faction(&engine.state, &seat.seat_id)?
            };
            engine.can_sponsor_with_budget_quote(seat, card, free_agenda, requirements_only)
        })
    }

    // ts: Engine.canSponsorWithBudgetQuote
    fn can_sponsor_with_budget_quote(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        free_agenda: bool,
        requirements_only: bool,
    ) -> EngineResult<bool> {
        let state = &self.state;
        if let Some(valarius) = card.valarius_faction.as_ref()
            && card.zone == ZoneName::Hand
            && valarius.generation == card.entry_generation
            && !self.valarius_sources(&seat.seat_id)?.iter().any(|source| {
                source.id == valarius.source_id
                    && source.entry_generation == valarius.source_generation
            })
        {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let b = behavior.as_deref();
        let character = b.and_then(|b| b.character.as_ref());
        let enhancement = b.and_then(|b| b.enhancement.as_ref());
        let agenda = b.and_then(|b| b.agenda.as_ref());
        let location = b.and_then(|b| b.location.as_ref());
        let fleet = b.and_then(|b| b.fleet.as_ref());
        let group = b.and_then(|b| b.group.as_ref());
        if b.and_then(|b| b.final_event_copy_kind) == Some(CoincidenceOrPremonition::Premonition)
            && !self.has_premonition_events(&seat.seat_id)?
        {
            return Ok(false);
        }
        if character.and_then(|c| c.leaders_world_character)
            == Some(CharacterBehaviorLeadersWorldCharacter::Kosh)
            && self.preview_vorlon_influence(&seat.seat_id, card)? < 10.0
        {
            return Ok(false);
        }
        if self.late_conflict_sanctioned(&seat.seat_id)
            && self.def(card)?.printed_abilities.military.is_some()
        {
            return Ok(false);
        }
        // `paymentSpendable` is never negative, so only a positive fee can fail this check.
        if !requirements_only {
            let fee = self.agenda_round_fee(&seat.seat_id)?;
            if fee > 0.0 && self.payment_spendable(seat)? < fee {
                return Ok(false);
            }
        }
        if !self.round_control_allowed(&seat.seat_id, card)? {
            return Ok(false);
        }
        let continuity = self.continuity_kind(card)?;
        let continuity_name = continuity.as_ref().and_then(js_name);
        if continuity_name.as_deref() == Some("maintain") {
            let mut military = 0.0;
            for fleet_card in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(fleet_card)
                    && self.def(fleet_card)?.primary_type == CardType::Fleet
                    && !fleet_card.rotated
                    && !fleet_card.neutralized
                {
                    military += self.reader().current_ability(fleet_card, &*self.def(fleet_card)?, AbilityName::Military)?;
                }
            }
            if military < 20.0 {
                return Ok(false);
            }
        }
        if continuity_name.as_deref() == Some("syria") && !seat.psi_corps {
            return Ok(false);
        }
        if continuity_name.as_deref() == Some("government") && seat.unrest > 2 {
            return Ok(false);
        }
        if self.response_kind(Some(card))? == Some(ResponseCardPolicy::Lorien)
            && !self.host_text_blanked(card)?
            && !self.response_first_one(&seat.seat_id)?
            && !seat.strike_heart_lorien.unwrap_or(false)
        {
            return Ok(false);
        }
        if self.ongoing_sponsorship_banned(&seat.seat_id, card)? {
            return Ok(false);
        }
        if self.ongoing_regent_blocks(card)? {
            return Ok(false);
        }
        if character.and_then(|c| c.recovery_service)
            == Some(CharacterBehaviorRecoveryService::Natchok)
            && seat.unrest != 1
        {
            return Ok(false);
        }
        if state
            .cult_sponsorship
            .as_ref()
            .is_some_and(|cult| cult.card_id != card.id)
        {
            return Ok(false);
        }
        if self.def(card)?.primary_type == CardType::Agenda
            && self
                .active_turn_rules(TurnRuleKind::AgendaLock)
                .iter()
                .any(|rule| rule.target_seat.as_deref() == Some(seat.seat_id.as_str()))
        {
            return Ok(false);
        }
        if self.needs_shadow_war_admission(card)?
            && self.shadow_war_sponsor_cost_admitted(&seat.seat_id, self.def(card)?.as_ref())?
            && !self.shadow_war_sponsor_admitted(&seat.seat_id, card)?
        {
            return Ok(false);
        }
        if self.def(card)?.primary_type == CardType::Agenda {
            let identity = self.def(card)?.identity_key.clone();
            for old in controlled(&state.instances, &seat.seat_id) {
                if old.zone == ZoneName::Agenda
                    && self.has_friendless_attachments(old)?
                    && self.def(old)?.identity_key == identity
                {
                    return Ok(false);
                }
            }
        }
        if self.def(card)?.name == "Defense in Depth"
            && self.corporations_go_on_covers(&seat.seat_id)?
        {
            return Ok(false);
        }
        if flag(character.and_then(|c| c.chrysalis_required)) {
            return Ok(false);
        }
        if enhancement.and_then(|e| e.attachment_policy)
            == Some(EnhancementBehaviorAttachmentPolicy::Preeminence)
            && !state.shadow_war_has_begun.unwrap_or(false)
            && !state.shadow_war
        {
            return Ok(false);
        }
        if flag(enhancement.and_then(|e| e.propaganda)) {
            // ts: Engine.propagandaRaces: nonempty exactly when an active faction is a war enemy.
            let enemy = active_factions(state).any(|other| {
                other.seat_id != seat.seat_id
                    && state.relations.iter().any(|relation| {
                        js_name(&relation.kind).as_deref() == Some("war")
                            && relation.parties.contains(&seat.seat_id)
                            && relation.parties.contains(&other.seat_id)
                    })
            });
            if !enemy {
                return Ok(false);
            }
        }
        if flag(enhancement.and_then(|e| e.presidential_coup)) {
            let mut clark = false;
            for other in state.instances.values() {
                if self.in_play(other) && self.def(other)?.name == "William Morgan Clark" {
                    clark = true;
                    break;
                }
            }
            if !clark {
                return Ok(false);
            }
        }
        if b.is_some_and(|b| b.crusade.is_some()) || fleet.is_some_and(|f| f.united_fleet.is_some())
        {
            return Ok(false);
        }
        if self.entry_mark_gain_prohibited(self.def(card)?.as_ref(), &seat.seat_id)? {
            return Ok(false);
        }
        if !self.sponsor_inner_circle_allowed(&seat.seat_id, self.def(card)?.as_ref())? {
            return Ok(false);
        }
        if flag(location.and_then(|l| l.multiple_homeworld))
            && !self.homeworld_entry_legal(&seat.seat_id)?
        {
            return Ok(false);
        }
        if card.zathras_removed_by_effect.unwrap_or(false) {
            return Ok(false);
        }
        if !self.flagship_control_allowed(card, &seat.seat_id)? {
            return Ok(false);
        }
        if (card.zone != ZoneName::Hand && !(free_agenda && card.zone == ZoneName::Deck))
            || self.zone_seat(card) != seat.seat_id
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if state.sponsorship_identity_bans.iter().flatten().any(|ban| {
            ban.seat_id == seat.seat_id
                && ban.identity_key == definition.identity_key
                && ban.turn == state.turn
        }) {
            return Ok(false);
        }
        if flag(character.and_then(|c| c.soul_hunter)) {
            for source in state.instances.values() {
                if self.in_play(source)
                    && self.def(source)?.primary_type == CardType::Aftermath
                    && self.behavior(source)?.is_some_and(|b| {
                        flag(
                            b.aftermath
                                .as_ref()
                                .and_then(|a| a.global_soul_hunter_sponsor_ban),
                        )
                    })
                    && !self.host_text_blanked(source)?
                {
                    return Ok(false);
                }
            }
        }
        if definition.primary_type == CardType::Character
            && self.foreign_character_barred(&seat.seat_id, card)?
        {
            return Ok(false);
        }
        if let Some(minimum) = enhancement.and_then(|e| e.sponsor_minimum_vorlon_influence)
            && self.preview_vorlon_influence(&seat.seat_id, card)? < minimum.0
        {
            return Ok(false);
        }
        if let Some(minimum) = enhancement.and_then(|rule| rule.all_players_minimum_influence) {
            for participant in active_factions(state) {
                if self.reader().effective_influence_rating(participant)? < minimum.0 {
                    return Ok(false);
                }
            }
        }
        if let Some(bans) = character.and_then(|c| c.sponsor_forbid_faction_traits.as_ref()) {
            for wanted in bans {
                for other in controlled(&state.instances, &seat.seat_id) {
                    if self.in_play(other)
                        && self.has_character_trait(
                            Some(other),
                            self.def(other)?.as_ref(),
                            wanted,
                        )?
                    {
                        return Ok(false);
                    }
                }
            }
        }
        for other in controlled(&state.instances, &seat.seat_id) {
            if !self.in_play(other) {
                continue;
            }
            let Some(bans) = self.behavior(other)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.faction_forbid_sponsor_traits.clone())
            }) else {
                continue;
            };
            if bans.is_empty() || self.host_text_blanked(other)? {
                continue;
            }
            for wanted in &bans {
                if self.has_character_trait(Some(card), definition.as_ref(), wanted)? {
                    return Ok(false);
                }
            }
        }
        for source in state.instances.values() {
            if !self.in_play(source) || source.neutralized {
                continue;
            }
            let Some(bans) = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.host_faction_forbid_sponsor_traits.clone())
            }) else {
                continue;
            };
            let Some(host) =
                present(source.attached_to.as_deref()).and_then(|id| state.instances.get(id))
            else {
                continue;
            };
            if bans.is_empty()
                || !self.in_play(host)
                || host.controller_seat != seat.seat_id
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let traits = self.effective_bold_traits(card)?;
            if bans.iter().any(|wanted| {
                let wanted = wanted.to_lowercase();
                traits
                    .iter()
                    .any(|actual| actual.to_lowercase().contains(&wanted))
            }) {
                return Ok(false);
            }
        }
        if let Some(required) =
            present(character.and_then(|c| c.required_controller_race.as_deref()))
            && seat.race != required
        {
            return Ok(false);
        }
        if !self.sponsor_quota_allows(&seat.seat_id, card)? {
            return Ok(false);
        }
        if self.rangers_fleet_permission(seat, &definition)? {
            if !self.identity_allows(&definition, Some(&seat.seat_id))?
                || self
                    .sponsor_cost(seat, &definition, None, None, 0.0)?
                    .cost()
                    .is_none()
            {
                return Ok(false);
            }
            for source in self.sponsorship_sponsors(seat, card)? {
                if self.sponsor_affordable(seat, card, source, None)? {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        if matches!(
            definition.primary_type,
            CardType::Event | CardType::Conflict | CardType::Aftermath | CardType::Contingency
        ) {
            return Ok(false);
        }
        if definition.primary_type == CardType::Character
            && state
                .forbid_character_sponsor_until_turn
                .is_some_and(|until| state.turn as f64 <= until.0)
        {
            return Ok(false);
        }
        if definition.starting_ambassador
            && definition.printed_race.as_deref() != Some("Non-Aligned")
        {
            return Ok(false);
        }
        if let Some(minimum) = agenda.and_then(|a| a.sponsor_minimum_influence)
            && self.reader().effective_influence_rating(seat)? < minimum.0
        {
            return Ok(false);
        }
        if flag(agenda.and_then(|a| a.home_ambassador_sponsor_only)) && !seat.home_faction {
            return Ok(false);
        }
        let major = agenda.is_some_and(|a| a.major);
        if definition.primary_type == CardType::Agenda {
            if self.agenda_disrupted(&seat.seat_id)? {
                return Ok(false);
            }
            let old = controlled(&state.instances, &seat.seat_id)
                .find(|card| card.zone == ZoneName::Agenda);
            if let Some(old) = old {
                if self.agenda_change_locked(&seat.seat_id)? && !major {
                    return Ok(false);
                }
                let old_major = self
                    .behavior(old)?
                    .is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major));
                if old_major && !major {
                    return Ok(false);
                }
            }
        }
        let inherent = character.and_then(|c| c.inherent_traits.as_ref());
        if definition
            .bold_traits
            .iter()
            .chain(inherent.into_iter().flatten())
            .any(|t| t.to_lowercase().contains("ranger"))
            && self.faction_has_mark(seat, MarkName::Shadow)?
        {
            return Ok(false);
        }
        if flag(location.and_then(|l| l.racial_homeworld))
            && definition.printed_race.as_deref() != Some(seat.race.as_str())
        {
            let mut permitted = false;
            for source in self.sponsorship_sponsors(seat, card)? {
                if self.entry_promotion_president_sponsor(
                    &seat.seat_id,
                    Some(source),
                    &definition,
                )? {
                    permitted = true;
                    break;
                }
            }
            if !permitted {
                return Ok(false);
            }
        }
        if enhancement.is_some_and(|e| e.attach_to.is_some()) {
            let mut any = false;
            for host in state.instances.values() {
                if self.enhancement_attachment_legal(card, host)? {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        let cost_effect = enhancement.and_then(|e| e.faction_cost.as_ref());
        let targets_faction = enhancement.is_some_and(|e| {
            flag(e.target_faction)
                || e.faction_build_limit.is_some()
                || e.blocks_standard_victory_at_unrest.is_some()
                || e.paid_draw_cost
                    .as_ref()
                    .is_some_and(|c| js_name(c).as_deref() == Some("hand-groups-of-four"))
                || flag(e.requires_conflict_win_to_check_victory)
                || e.block_fleet_repair.is_some()
        }) || cost_effect
            .is_some_and(|effect| js_name(&effect.scope).as_deref() == Some("target"));
        if targets_faction
            && self
                .legal_faction_enhancement_targets(card, false)?
                .is_empty()
            && self.legal_isa_enhancement_hosts(card)?.is_empty()
        {
            return Ok(false);
        }
        if cost_effect.is_some_and(|effect| js_name(&effect.scope).as_deref() == Some("global"))
            || flag(enhancement.and_then(|e| e.global))
        {
            for other in state.instances.values() {
                if other.id != card.id
                    && self.in_play(other)
                    && self.def(other)?.identity_key == definition.identity_key
                {
                    return Ok(false);
                }
            }
        }
        if let Some(minimum) = agenda.and_then(|a| a.sponsor_minimum_power)
            && self.power_of(seat)? < minimum.0
        {
            return Ok(false);
        }
        if flag(enhancement.and_then(|e| e.captured_homeworld_income))
            && !self.has_power_block_homeworld(&seat.seat_id)?
        {
            return Ok(false);
        }
        if flag(enhancement.and_then(|e| e.require_isa_sponsor))
            && !self.active_isa_members().contains(&seat.seat_id)
        {
            return Ok(false);
        }
        if let Some(mark) = agenda.and_then(|a| a.forbid_sponsor_faction_mark)
            && self.faction_mark_total(seat, mark)? > 0.0
        {
            return Ok(false);
        }
        for mark in agenda
            .and_then(|a| a.forbid_sponsor_faction_marks.as_ref())
            .into_iter()
            .flatten()
        {
            if self.faction_mark_total(seat, *mark)? > 0.0 {
                return Ok(false);
            }
        }
        let sprach = character
            .and_then(|c| c.character_policy.as_ref())
            .is_some_and(|p| js_name(p).as_deref() == Some("sprach"));
        if sprach && !self.faction_may_sponsor(seat, card)? {
            return Ok(false);
        }
        if flag(character.and_then(|c| c.drakh_ambassador)) && !seat.drakh {
            return Ok(false);
        }
        if flag(character.and_then(|c| c.cannot_sponsor))
            || character.is_some_and(|c| c.must_replace_named.is_some())
            || character
                .and_then(|c| c.forbid_sponsor_races.as_ref())
                .is_some_and(|races| races.contains(&seat.race))
        {
            return Ok(false);
        }
        let race_need = character
            .and_then(|c| c.sponsor_min_race_factions.clone())
            .or_else(|| fleet.and_then(|f| f.sponsor_min_race_factions.clone()));
        for mark in enhancement
            .and_then(|e| e.sponsor_forbid_faction_marks.as_ref())
            .into_iter()
            .flatten()
        {
            if self.faction_mark_total(seat, *mark)? > 0.0 {
                return Ok(false);
            }
        }
        if let Some(need) = race_need
            && self.sponsorship_race_faction_count(&seat.seat_id, Some(&need.race))? < need.count.0
        {
            return Ok(false);
        }
        if flag(enhancement.and_then(|e| e.vorlon_proxy)) {
            for other in active_factions(state) {
                if other.seat_id != seat.seat_id
                    && self.faction_mark_total(other, MarkName::Vorlon)?
                        >= self.faction_mark_total(seat, MarkName::Vorlon)?
                {
                    return Ok(false);
                }
            }
        }
        let marks_need = fleet
            .and_then(|f| f.sponsor_marks_required.clone())
            .or_else(|| character.and_then(|c| c.sponsor_marks_required.clone()))
            .or_else(|| group.and_then(|g| g.sponsor_marks_required.clone()))
            .or_else(|| enhancement.and_then(|e| e.sponsor_marks_required.clone()))
            .or_else(|| agenda.and_then(|a| a.sponsor_marks_required.clone()));
        if let Some(need) = marks_need {
            let actual = if need.mark == MarkName::Conspiracy {
                Some(self.sponsorship_conspiracy(seat, &definition)?)
            } else {
                None
            };
            if !self.entry_mark_requirement_met(&seat.seat_id, &need, actual)? {
                return Ok(false);
            }
        }
        if let Some(need) = character.and_then(|c| c.sponsor_into_faction_with_marks.as_ref()) {
            let mut any = false;
            for entry in &state.factions {
                if !entry.eliminated && self.faction_mark_total(entry, need.mark)? > 0.0 {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if definition.subtypes.iter().any(|s| s == "Drakh") && !(requirements_only && seat.drakh) {
            return Ok(false);
        }
        if self
            .sponsor_cost(seat, &definition, None, None, 0.0)?
            .cost()
            .is_none()
        {
            return Ok(false);
        }
        if !self.identity_allows(&definition, Some(&seat.seat_id))? {
            return Ok(false);
        }
        let talia = character
            .and_then(|c| c.character_policy.as_ref())
            .is_some_and(|p| js_name(p).as_deref() == Some("talia"));
        if !seat.psi_corps
            && !talia
            && !flag(
                self.definition_behavior(&definition)?
                    .and_then(|b| b.group.as_ref().and_then(|g| g.sponsor_outside_corps_quota)),
            )
            && self.psi_corps_card(&definition, Some(seat))?
        {
            let mut count = 0.0;
            for source in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(source) && self.instance_psi_corps(source)? {
                    count += 1.0;
                }
            }
            if count >= self.sponsorship_conspiracy(seat, &definition)? {
                return Ok(false);
            }
        }
        if seat.psi_corps
            && !flag(character.and_then(|c| c.sponsor_as_neutral))
            && !self.psi_corps_card(&definition, Some(seat))?
            && present(definition.printed_race.as_deref())
                .is_some_and(|race| race != "Psi Corps" && race != "Neutral")
        {
            let allowed = self.faction_mark_total(seat, MarkName::Conspiracy)?;
            if self.restricted_count(seat)? >= allowed {
                return Ok(false);
            }
        }
        if definition.marks_granted.get(MarkName::Shadow).unwrap_or(0) != 0
            && self.faction_has_mark(seat, MarkName::Vorlon)?
        {
            return Ok(false);
        }
        if definition.marks_granted.get(MarkName::Vorlon).unwrap_or(0) != 0
            && self.faction_has_mark(seat, MarkName::Shadow)?
        {
            return Ok(false);
        }
        if requirements_only {
            return Ok(true);
        }
        if free_agenda && definition.primary_type == CardType::Agenda {
            return Ok(true);
        }
        if self.ancient_sponsorship_available(seat, card)? {
            return Ok(true);
        }
        let cost = self.sponsor_cost(seat, &definition, None, None, 0.0)?;
        if let Price::Cost(cost) = cost
            && self.payment_spendable(seat)? < self.sponsor_payable(seat, &definition, cost)?
        {
            let mut any = false;
            for source in self.sponsorship_sponsors(seat, card)? {
                if self.enhancement_sponsor_legal(card, source)?
                    && self.sponsor_affordable(seat, card, source, None)?
                {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        let faction_cost = self.sponsor_cost(
            seat,
            &definition,
            card.sponsorship_host_id.as_deref(),
            Some("faction"),
            0.0,
        )?;
        if self.faction_may_sponsor(seat, card)?
            && let Price::Cost(faction_cost) = faction_cost
            && self.payment_spendable(seat)? + self.oqm_potential(&seat.seat_id, card)?
                >= self.sponsor_payable(seat, &definition, faction_cost)?
        {
            return Ok(true);
        }
        for sponsor in self.sponsorship_sponsors(seat, card)? {
            if self.enhancement_sponsor_legal(card, sponsor)?
                && self.sponsor_affordable(seat, card, sponsor, None)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.ancientSponsorshipAvailable
    pub(crate) fn ancient_sponsorship_available(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let _reads = self.share_reads();
        let behavior = self.behavior(card)?;
        let Some(rule) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) else {
            return Ok(false);
        };
        if self
            .continuity_sources(ContinuityCardPolicy::Ancient, false)?
            .is_empty()
        {
            return Ok(false);
        }
        let target = flag(rule.target_faction)
            || rule
                .faction_cost
                .as_ref()
                .is_some_and(|c| js_name(&c.scope).as_deref() == Some("target"))
            || rule.faction_build_limit.is_some()
            || rule.blocks_standard_victory_at_unrest.is_some()
            || rule
                .paid_draw_cost
                .as_ref()
                .is_some_and(|c| js_name(c).as_deref() == Some("hand-groups-of-four"))
            || flag(rule.requires_conflict_win_to_check_victory)
            || rule.block_fleet_repair.is_some();
        let mut hosts: Vec<String> = Vec::new();
        if rule.attach_to.is_some() {
            for host in self.state.instances.values() {
                if self.enhancement_attachment_legal(card, host)? {
                    hosts.push(host.id.clone());
                }
            }
        }
        if target {
            for seat_id in self.legal_faction_enhancement_targets(card, false)? {
                hosts.push(format!("seat:{seat_id}"));
            }
        }
        let definition = self.def(card)?;
        for host_id in hosts {
            let discount = self.ancient_target_discount(&definition, Some(&host_id))?;
            if discount == 0.0 || discount.is_nan() {
                continue;
            }
            let mut candidate = card.clone();
            candidate.sponsorship_host_id = Some(host_id.clone());
            if self.faction_may_sponsor(seat, &candidate)?
                && let Price::Cost(price) =
                    self.sponsor_instance_cost(seat, &candidate, Some(&host_id), Some("faction"), 0.0)?
                && self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)?
            {
                return Ok(true);
            }
            for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                if self.enhancement_sponsor_legal(&candidate, sponsor)? {
                    let quote =
                        self.sponsor_instance_cost(seat, &candidate, Some(&host_id), Some(&sponsor.id), 0.0)?;
                    if self.sponsor_affordable(seat, &candidate, sponsor, Some(quote))? {
                        return Ok(true);
                    }
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.alternatePricingPlans / alternatePricingPlansUncached
    /// The alternate prices a seat may use. Each candidate is judged on a copy of the engine with
    /// the policy set on the card, as TypeScript sets and deletes it.
    pub(crate) fn alternate_pricing_plans(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<AlternatePricingPlan>> {
        let seat = faction(&self.state, actor)?;
        let mut plans = Vec::new();
        let mut sources = Vec::new();
        for source in self.character_action_sources(actor, Some(ZoneName::InnerCircle))? {
            if self.host_text_blanked(source)? {
                continue;
            }
            let race = self.behavior(source)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.disaffected_sponsor_race.clone())
            });
            if let Some(race) = race.filter(|race| !race.is_empty()) {
                sources.push((source, race));
            }
        }
        for (source, race) in &sources {
            for card in self.hand(actor)? {
                let definition = self.def(card)?;
                let eligible = definition.primary_type == CardType::Character
                    || (self.mobilization_gather(actor)? && self.gather_fleet(&definition));
                if !eligible || definition.printed_race.as_deref() != Some(race.as_str()) {
                    continue;
                }
                if card.alternate_price.is_some() {
                    continue;
                }
                let policy =
                    CardInstanceAlternatePrice::Disaffected(CardInstancePremonitionStored {
                        generation: card.entry_generation,
                        source_id: source.id.clone(),
                        source_generation: source.entry_generation,
                    });
                let mut trial = self.clone();
                let held =
                    trial.state.instances.get_mut(&card.id).ok_or_else(|| {
                        EngineError::Rejected(format!("Missing card {}", card.id))
                    })?;
                held.alternate_price = Some(policy.clone());
                let held =
                    trial.state.instances.get(&card.id).ok_or_else(|| {
                        EngineError::Rejected(format!("Missing card {}", card.id))
                    })?;
                let trial_seat = faction(&trial.state, actor)?;
                if trial.can_sponsor(trial_seat, held, false, false)? {
                    let cost = trial.loyalty_substituted_cost(
                        trial_seat,
                        trial.def(held)?.as_ref(),
                        false,
                    )?;
                    plans.push(AlternatePricingPlan {
                        id: format!(
                            "normal-race-sponsor:{}:{}:{}:{}",
                            source.id, source.entry_generation, card.id, card.entry_generation
                        ),
                        label: format!(
                            "Sponsor {} for {} influence at normal cost via {}; no other cost reductions",
                            definition.name,
                            js::number_to_string(cost),
                            self.def(source)?.name
                        ),
                        card: card.id.clone(),
                        policy,
                    });
                }
            }
        }
        let gather = self.mobilization_gather(actor)?;
        for (source, race) in &sources {
            if !gather {
                break;
            }
            for card in controlled(&self.state.instances, actor) {
                if card.zone != ZoneName::Support
                    || self.def(card)?.primary_type != CardType::Character
                    || !self.loyal_to(card, Some(race))?
                    || card.alternate_price.is_some()
                {
                    continue;
                }
                let policy =
                    CardInstanceAlternatePrice::Disaffected(CardInstancePremonitionStored {
                        generation: card.entry_generation,
                        source_id: source.id.clone(),
                        source_generation: source.entry_generation,
                    });
                if self.promotable_at(actor, &card.id, &policy)? {
                    plans.push(AlternatePricingPlan {
                        id: format!(
                            "normal-race-promote:{}:{}:{}:{}",
                            source.id, source.entry_generation, card.id, card.entry_generation
                        ),
                        label: format!(
                            "Promote {} at normal racial cost via {}",
                            self.def(card)?.name,
                            self.def(source)?.name
                        ),
                        card: card.id.clone(),
                        policy,
                    });
                }
            }
        }
        for card in controlled(&self.state.instances, &seat.seat_id) {
            if card.zone != ZoneName::Support || card.alternate_price.is_some() {
                continue;
            }
            let Some(amount) = self.behavior(card)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.fixed_promotion_with_psi_cop_ambassador)
            }) else {
                continue;
            };
            let policy =
                CardInstanceAlternatePrice::FixedPromotion(CardInstanceAlternatePriceFixedPromotion {
                    generation: card.entry_generation,
                });
            if self.promotable_at(actor, &card.id, &policy)? {
                plans.push(AlternatePricingPlan {
                    id: format!("fixed-promote:{}:{}", card.id, card.entry_generation),
                    label: format!(
                        "Promote {} for exactly {} influence; no modifiers",
                        self.def(card)?.name,
                        js::number_to_string(amount.0)
                    ),
                    card: card.id.clone(),
                    policy,
                });
            }
        }
        Ok(plans)
    }

    /// `canPromote` with an alternate price set on the card, judged on a copy of the engine.
    fn promotable_at(
        &self,
        actor: &str,
        card_id: &str,
        policy: &CardInstanceAlternatePrice,
    ) -> EngineResult<bool> {
        let mut trial = self.clone();
        let held = trial
            .state
            .instances
            .get_mut(card_id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing card {card_id}")))?;
        held.alternate_price = Some(policy.clone());
        let held = trial
            .state
            .instances
            .get(card_id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing card {card_id}")))?;
        trial.can_promote(faction(&trial.state, actor)?, held, false)
    }
}

// ts: Engine.offerVorlonDreamPayment, finishVorlonDreamChoice, consumeVorlonDreamPayment
impl Engine {
    // ts: Engine.vorlonMarkHolders
    pub(crate) fn vorlon_mark_holders(&self, seat_id: &str) -> EngineResult<Vec<String>> {
        if self.purge_mark_blocked(MarkName::Vorlon)? {
            return Ok(Vec::new());
        }
        self.mark_cost_sources(seat_id, MarkName::Vorlon)
    }

    // ts: Engine.offerVorlonDreamPayment
    /// Ask which Vorlon Mark to purge for the discount, or to pay without it.
    pub(crate) fn offer_vorlon_dream_payment(
        &mut self,
        actor: &str,
        card_id: &str,
        sponsor_id: &str,
        destination: &str,
        action: SponsorOrPromote,
    ) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let card = self.instance(card_id)?;
        if let Some(frame) = self.state.vorlon_dream_payment.as_ref()
            && frame.subject_id == card.id
            && frame.subject_generation.0 == card.entry_generation as f64
            && frame.action == action
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
            || self.other_race(seat, definition.as_ref(), Some(card))?.is_none()
        {
            return Ok(false);
        }
        let mut source = None;
        for entry in self.sponsorship_discount_sources(actor)? {
            if self.vorlon_dream_legal(actor, entry)? {
                source = Some((entry.id.clone(), entry.entry_generation));
                break;
            }
        }
        let Some((source_id, source_generation)) = source else {
            return Ok(false);
        };
        let holders = self.vorlon_mark_holders(actor)?;
        let sponsor_generation = self.state.instances.get(sponsor_id).map(|sponsor| sponsor.entry_generation);
        let (payable, available) = match action {
            SponsorOrPromote::Sponsor => {
                let Price::Cost(cost) = self.sponsor_action_cost(actor, card, Some(sponsor_id))? else {
                    return Err(EngineError::Rejected("That character payment is unavailable.".to_owned()));
                };
                (self.sponsor_payable(seat, &definition, cost)?, self.payment_spendable(seat)?)
            }
            SponsorOrPromote::Promote => (
                self.promotion_action_cost(actor, card, Some(sponsor_id))?,
                self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?,
            ),
        };
        let amount = js::max(0.0, self.faction_mark_total(seat, MarkName::Vorlon)? - 1.0);
        let mut options = Vec::new();
        if available >= payable {
            options.push(serde_json::json!({"id": "decline", "label": "Do not use Vorlon Dreams"}));
        }
        let mut generations = serde_json::Map::new();
        for holder_id in &holders {
            let holder = self.instance(holder_id)?;
            generations.insert(holder_id.clone(), serde_json::json!(holder.entry_generation));
            if available >= js::max(0.0, payable - amount) {
                options.push(serde_json::json!({
                    "id": holder_id,
                    "label": format!("Purge a mark from {}: reduce this cost by {}", self.def(holder)?.name, js::number_to_string(amount)),
                }));
            }
        }
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), serde_json::json!("vorlon-dream-mark"));
        resume.insert("actor".to_owned(), serde_json::json!(actor));
        resume.insert("turn".to_owned(), serde_json::json!(self.state.turn));
        resume.insert("sourceId".to_owned(), serde_json::json!(source_id));
        resume.insert("generation".to_owned(), serde_json::json!(source_generation));
        resume.insert("subjectId".to_owned(), serde_json::json!(card.id));
        resume.insert("subjectGeneration".to_owned(), serde_json::json!(card.entry_generation));
        resume.insert("action".to_owned(), serde_json::json!(action));
        resume.insert("sponsorId".to_owned(), serde_json::json!(sponsor_id));
        if let Some(generation) = sponsor_generation {
            resume.insert("sponsorGeneration".to_owned(), serde_json::json!(generation));
        }
        resume.insert("destination".to_owned(), serde_json::json!(destination));
        resume.insert("holders".to_owned(), serde_json::Value::Object(generations));
        let choice = self.choice(serde_json::json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser",
            "prompt": "Purge one Vorlon Mark to reduce this character's cost, or pay without Vorlon Dreams.",
            "publicPrompt": format!("{} is choosing a character cost reduction.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), super::helpers::literal(serde_json::Value::Object(resume))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishVorlonDreamChoice
    pub(crate) fn finish_vorlon_dream_choice(
        &mut self,
        actor: &str,
        holder_id: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let changed = || Err(EngineError::Rejected("That Vorlon Dreams payment changed.".to_owned()));
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| resume.get(key).and_then(serde_json::Value::as_i64);
        let (source_id, subject_id, sponsor_id) = (text("sourceId"), text("subjectId"), text("sponsorId"));
        if resume.get("actor").and_then(serde_json::Value::as_str) != Some(actor) || number("turn") != Some(self.state.turn) {
            return changed();
        }
        let Some(source) = self.state.instances.get(&source_id) else { return changed() };
        if Some(source.entry_generation) != number("generation") || !self.vorlon_dream_legal(actor, source)? {
            return changed();
        }
        let source_generation = source.entry_generation;
        let Some(card) = self.state.instances.get(&subject_id) else { return changed() };
        if Some(card.entry_generation) != number("subjectGeneration") {
            return changed();
        }
        let card_generation = card.entry_generation;
        if resume.get("sponsorGeneration").is_some()
            && self.state.instances.get(&sponsor_id).map(|sponsor| sponsor.entry_generation) != number("sponsorGeneration")
        {
            return changed();
        }
        let holder = self.state.instances.get(holder_id);
        if holder_id != "decline" {
            let offered = resume.get("holders").and_then(|holders| holders.get(holder_id)).and_then(serde_json::Value::as_i64);
            if holder.is_none_or(|holder| Some(holder.entry_generation) != offered)
                || !self.vorlon_mark_holders(actor)?.iter().any(|id| id == holder_id)
            {
                return changed();
            }
        }
        let action: SponsorOrPromote = super::helpers::literal(resume.get("action").cloned().unwrap_or_default())?;
        self.state.vorlon_dream_payment = Some(crate::model::VorlonDreamPayment {
            subject_id: subject_id.clone(),
            subject_generation: crate::model::JsNumber(card_generation as f64),
            source_id,
            source_generation: crate::model::JsNumber(source_generation as f64),
            holder_id: (holder_id != "decline").then(|| holder_id.to_owned()),
            holder_generation: holder.map(|holder| crate::model::JsNumber(holder.entry_generation as f64)),
            turn: crate::model::JsNumber(self.state.turn as f64),
            action,
        });
        match action {
            SponsorOrPromote::Promote => self.finish_promote(actor, &subject_id, &sponsor_id),
            SponsorOrPromote::Sponsor => self.finish_sponsor_phased(actor, &subject_id, &sponsor_id, &text("destination"), false),
        }
    }

    // ts: Engine.consumeVorlonDreamPayment
    /// Purge the chosen Vorlon Mark outside any event or reward record, and spend the source for the turn.
    pub(crate) fn consume_vorlon_dream_payment(
        &mut self,
        actor: &str,
        card_id: &str,
        action: SponsorOrPromote,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let Some(frame) = self.state.vorlon_dream_payment.as_ref().filter(|frame| {
            frame.subject_id == card.id
                && frame.subject_generation.0 == card.entry_generation as f64
                && frame.action == action
                && present(frame.holder_id.as_deref()).is_some()
        }) else {
            return Ok(());
        };
        let (source_id, holder_id) = (frame.source_id.clone(), frame.holder_id.clone().unwrap_or_default());
        let amount = self.vorlon_dream_payment_saving(faction(&self.state, actor)?, card, action)?;
        let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
        let conflict = self.context.conflict_reward_context_id.take();
        let aftermath = self.context.aftermath_play_context_id.take();
        let paid = self.vorlon_mark_holders(actor).and_then(|holders| {
            self.pay_purge_cost(actor, &source_id, MarkName::Vorlon, &holders, Some(&holder_id))
        });
        self.context.recording_event_effects = recording;
        self.context.conflict_reward_context_id = conflict;
        self.context.aftermath_play_context_id = aftermath;
        paid?;
        let turn = self.state.turn;
        let amount = super::helpers::safe_integer(amount, "a Vorlon Dreams discount")?;
        let source = self.instance_mut(&source_id)?;
        source.turn_sponsor_discount = Some(Box::new(crate::model::CardInstanceTurnSponsorDiscount {
            turn,
            generation: source.entry_generation,
            amount,
        }));
        self.state.vorlon_dream_payment = None;
        Ok(())
    }
}
