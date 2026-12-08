//! Sponsorship prices: `Engine.factionCostDelta` (faction-wide cost changes) and
//! `Engine.sponsorBaseCost` (the printed price with its permissions and per-card discounts), with
//! the small reads they share.

use super::{
    Engine,
    blanking::in_zone,
    error::EngineResult,
    helpers::{active_factions, controlled, faction},
    sponsor_sources::is_zathras_character,
};
use crate::model::{
    AbilityName,    CardDefinition, CardInstance, CardType, CharacterBehaviorForeignAction,
    CharacterBehaviorNormalSponsorBy, ConflictPolicyKind, FactionState, MarkName,
    OngoingCardPolicy, ResponseCardPolicy, TurnRuleKind, ZoneName, js,
};
use serde::Serialize;
use std::borrow::Cow;

/// A sponsorship quote: a price, or `"illegal"`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Price {
    Cost(f64),
    Illegal,
}

impl Price {
    pub(crate) fn cost(self) -> Option<f64> {
        match self {
            Self::Cost(cost) => Some(cost),
            Self::Illegal => None,
        }
    }
}

impl Serialize for Price {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Cost(cost) => crate::model::JsNumber(*cost).serialize(serializer),
            Self::Illegal => serializer.serialize_str("illegal"),
        }
    }
}

/// The TypeScript string of a serializable enum value, for comparisons across enum types.
pub(crate) fn js_name<T: Serialize>(value: &T) -> Option<String> {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(name)) => Some(name),
        _ => None,
    }
}

/// `Math.max(0, x)`.
pub(crate) fn non_negative(value: f64) -> f64 {
    js::max(0.0, value)
}

/// ts: babylon5Fleet (stats.ts)
pub(crate) fn babylon5_fleet(definition: &CardDefinition) -> bool {
    definition.primary_type == CardType::Fleet
        && (definition.printed_race.as_deref() == Some("Babylon 5")
            || definition
                .subtypes
                .iter()
                .any(|kind| kind.to_lowercase() == "babylon 5"))
}

/// ts: tensionKey (model.ts)
pub(crate) fn tension_key(from: &str, to: &str) -> String {
    format!("{from}->{to}")
}

/// `Object.values(definition.printedAbilities)`: the abilities the printing has.
fn printed_ability_values(definition: &CardDefinition) -> Vec<i64> {
    let abilities = &definition.printed_abilities;
    [
        abilities.diplomacy,
        abilities.intrigue,
        abilities.psi,
        abilities.military,
        abilities.leadership,
    ]
    .into_iter()
    .flatten()
    .collect()
}

/// A non-empty optional string (`sponsorId &&`).
fn present(value: Option<&str>) -> Option<&str> {
    value.filter(|value| !value.is_empty())
}

impl Engine {
    // ts: Engine.isZathras
    pub(crate) fn is_zathras(&self, definition: &CardDefinition) -> bool {
        is_zathras_character(definition.primary_type, &definition.name)
    }

    // ts: Engine.sponsorshipRace
    pub(crate) fn sponsorship_race(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<Option<String>> {
        let identity = seat.psi_corps
            && self.definition_behavior(definition)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.psi_corps_faction_identity)
                    .unwrap_or(false)
            });
        Ok(if identity {
            Some("Human".to_owned())
        } else {
            definition.printed_race.clone()
        })
    }

    // ts: Engine.race
    /// ts: effectiveRace (stats.ts): the first effective loyalty, or `null`.
    pub(crate) fn race(&self, card: &CardInstance) -> EngineResult<Option<String>> {
        let definition = self.def(card)?;
        let reader = self.reader();
        let definition = reader.effective_instance_definition(card, &definition)?;
        Ok(reader
            .effective_loyalties(card, &definition)?
            .into_iter()
            .next()
            .flatten())
    }

    // ts: Engine.zoneSeat-based hand lookup `hand(seat).find(c => c.definitionId === id)`
    fn hand_copy(&self, seat_id: &str, definition_id: &str) -> EngineResult<Option<&CardInstance>> {
        Ok(self
            .hand(seat_id)?
            .into_iter()
            .find(|card| card.definition_id == definition_id))
    }

    /// The hosts the hand copy of a definition may attach to, limited to `host_id` when given.
    fn hand_copy_hosts(
        &self,
        seat_id: &str,
        definition_id: &str,
        host_id: Option<&str>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut hosts = Vec::new();
        if let Some(source) = self.hand_copy(seat_id, definition_id)? {
            for host in self.state.instances.values() {
                if host_id.is_none_or(|id| host.id == id)
                    && self.enhancement_attachment_legal(source, host)?
                {
                    hosts.push(host);
                }
            }
        }
        Ok(hosts)
    }

    // ts: Engine.atWar
    pub(crate) fn at_war(&self, seat_id: &str) -> bool {
        self.state.relations.iter().any(|relation| {
            js_name(&relation.kind).as_deref() == Some("war")
                && relation.parties.iter().any(|party| party == seat_id)
        })
    }

    // ts: Engine.tensionTowardSeat
    pub(crate) fn tension_toward_seat(&self, from: &str, to: &str) -> EngineResult<f64> {
        let source = faction(&self.state, from)?;
        let target = faction(&self.state, to)?;
        let tensions = &self.state.tensions;
        Ok(tensions
            .get(&tension_key(
                &self.political_race(source),
                &self.political_race(target),
            ))
            .or_else(|| tensions.get(&tension_key(&source.race, &target.race)))
            .map_or(2.0, |tension| *tension as f64))
    }

    // ts: Engine.highestPsiRaceTension
    /// Returns directed tension toward the unique race with the highest total active character Psi.
    pub(crate) fn highest_psi_race_tension(&self, seat: &FactionState) -> EngineResult<f64> {
        let mut totals: Vec<(String, f64)> = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            let Some(race) = self.race(card)? else { continue; };
            if race.is_empty() || race == "Neutral" {
                continue;
            }
            let definition = self.def(card)?;
            let reader = self.reader();
            let loyalties = reader.effective_loyalties(card, definition.as_ref())?;
            if !loyalties.iter().flatten().any(|loyalty| !loyalty.is_empty() && loyalty != "Neutral") {
                continue;
            }
            let psi = reader.current_ability(card, definition.as_ref(), AbilityName::Psi)?;
            for loyalty in loyalties.into_iter().flatten().filter(|loyalty| !loyalty.is_empty() && loyalty != "Neutral") {
                if let Some((_, total)) = totals.iter_mut().find(|(candidate, _)| candidate.as_str() == loyalty.as_str()) {
                    *total += psi;
                } else {
                    totals.push((loyalty, psi));
                }
            }
        }
        let mut highest: Option<(String, f64)> = None;
        let mut tied = false;
        for (race, total) in totals {
            match highest.as_ref() {
                None => highest = Some((race, total)),
                Some((_, current)) if total > *current => {
                    highest = Some((race, total));
                    tied = false;
                }
                Some((_, current)) if total == *current => tied = true,
                Some(_) => {}
            }
        }
        let Some((race, total)) = highest else { return Ok(0.0); };
        if total <= 0.0 || tied || race == seat.race {
            return Ok(0.0);
        }
        Ok(self.state.tensions.get(&tension_key(&seat.race, &race)).map_or(2.0, |value| *value as f64))
    }
    // ts: Engine.locationCostTextActive
    /// Melat ignores capture suppression, but not independent text blanking.
    pub(crate) fn location_cost_text_active(&self, source: &CardInstance) -> EngineResult<bool> {
        let usable = self.behavior(source)?.is_some_and(|b| {
            b.location
                .as_ref()
                .and_then(|l| l.character_sponsor_discount.as_ref())
                .and_then(|effect| effect.usable_while_captured)
                .unwrap_or(false)
        });
        if usable
            && present(source.captured_from_seat.as_deref()).is_some()
            && source.suppressed_until_turn.is_none()
        {
            // TypeScript reads a detached copy with `suppressed: false`.
            let mut copy = source.clone();
            copy.suppressed = false;
            return Ok(!self.reader().card_text_blanked(&copy)?);
        }
        Ok(!self.reader().card_text_blanked(source)?)
    }

    // ts: Engine.unmarkedFleetServices
    /// The fleet discounts of live unmarked-fleet services, when the seat has no Shadow or Vorlon
    /// marks.
    fn unmarked_fleet_service_discount(&self, actor: &str) -> EngineResult<f64> {
        let seat = faction(&self.state, actor)?;
        if self.faction_mark_total(seat, MarkName::Shadow)? != 0.0
            || self.faction_mark_total(seat, MarkName::Vorlon)? != 0.0
        {
            return Ok(0.0);
        }
        let mut sum = 0.0;
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            if let Some(spec) = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.unmarked_fleet_services.clone())
            }) {
                sum += spec.discount.0;
            }
        }
        Ok(sum)
    }

    // ts: Engine.pressureSources
    pub(crate) fn pressure_sources_isolationism(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.isolationism)
                        .unwrap_or(false)
                })
                && !self.host_text_blanked(source)?
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.activeConflictPolicies
    /// Policies of one kind active this turn; no effect recipient applies to engine reads.
    pub(crate) fn active_conflict_policies(&self, kind: ConflictPolicyKind) -> usize {
        let state = &self.state;
        state
            .conflict_policies
            .iter()
            .flatten()
            .filter(|effect| {
                effect.kind == kind
                    && effect.start_turn <= state.turn
                    && effect.end_turn >= state.turn
            })
            .count()
    }

    // ts: continuityCultureCount (stats.ts)
    pub(crate) fn continuity_culture_count(&self, entry: &FactionState) -> EngineResult<f64> {
        let cards = self
            .reader()
            .continuity_cards(crate::model::ContinuityCardPolicy::Culture)?;
        Ok(cards
            .into_iter()
            .filter(|card| {
                self.state
                    .factions
                    .iter()
                    .find(|seat| {
                        Some(seat.seat_id.as_str()) == card.enhanced_faction_seat.as_deref()
                    })
                    .is_some_and(|seat| seat.race == entry.race)
            })
            .count() as f64)
    }

    // ts: Engine.factionCostDelta
    /// Faction-wide changes to a sponsorship (or, with `promotion`, a promotion) price. `race` is
    /// `sponsorshipRace(seat, definition)` by default.
    pub(crate) fn faction_cost_delta(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        promotion: bool,
        race: Option<Option<&str>>,
        instance: Option<&CardInstance>,
    ) -> EngineResult<f64> {
        let state = &self.state;
        let default_race;
        let race: Option<&str> = match race {
            Some(race) => race,
            None => {
                default_race = self.sponsorship_race(seat, definition)?;
                default_race.as_deref()
            }
        };
        let target = match instance {
            Some(card) => Some(card),
            None => state.instances.values().find(|card| {
                self.zone_seat(card) == seat.seat_id
                    && card.zone == ZoneName::Hand
                    && card.definition_id == definition.id
            }),
        };
        let target_loyal = |r: &str| -> EngineResult<bool> {
            match target {
                Some(target) => self.loyal_to(target, Some(r)),
                None => Ok(race == Some(r)),
            }
        };
        let character = definition.primary_type == CardType::Character;
        let fleet = definition.primary_type == CardType::Fleet;
        let behavior = self.definition_behavior(definition)?;
        let mut delta = 0.0;
        if !promotion && fleet {
            delta += self
                .active_turn_rules(TurnRuleKind::MeddlingFleetTax)
                .iter()
                .filter(|rule| rule.race.is_some() && rule.race == definition.printed_race)
                .count() as f64;
        }
        if !promotion && character && race.is_none_or(|race| race.is_empty() || race == "Neutral") {
            delta +=
                2.0 * self.active_conflict_policies(ConflictPolicyKind::NeutralSponsorCost) as f64;
        }
        if !promotion
            && character
            && definition.printed_abilities.diplomacy.unwrap_or(0) > 0
            && race == Some(seat.race.as_str())
        {
            delta += 2.0 * self.continuity_culture_count(seat)?;
        }
        if !promotion {
            delta += self.unrest_play_surcharge(&seat.seat_id)?
                - self.mark_required_play_discount(seat, definition)?;
        }
        if !promotion && fleet {
            delta -= self.unmarked_fleet_service_discount(&seat.seat_id)?;
        }
        if behavior.as_ref().is_some_and(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.cost_discount_from_highest_race_psi)
                .unwrap_or(false)
        }) {
            delta -= self.highest_psi_race_tension(seat)?;
        }
        if !promotion {
            for rule in self.active_turn_rules(TurnRuleKind::GoodPress) {
                if rule.actor_seat.as_deref() != Some(seat.seat_id.as_str())
                    && rule.race.is_some()
                    && rule.race.as_deref() == race
                {
                    delta += rule.amount.map_or(0.0, |amount| amount as f64);
                }
            }
        }
        if !promotion && character {
            delta -= self
                .active_turn_rules(TurnRuleKind::OppositionSponsorDiscount)
                .iter()
                .filter(|rule| {
                    rule.actor_seat.as_deref() != Some(seat.seat_id.as_str())
                        && rule.race.is_some()
                        && rule.race.as_deref() == race
                })
                .count() as f64;
        }
        // The neutral Teep discount: only ready controlled sources with the discount can change
        // the price, so the Teep test is needed only when they would.
        if character {
            let mut teep_discount = 0.0;
            for card in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(card)
                    && !card.rotated
                    && !card.neutralized
                    && !self.host_text_blanked(card)?
                {
                    teep_discount += self
                        .behavior(card)?
                        .and_then(|b| b.group.as_ref().and_then(|g| g.ready_neutral_teep_discount))
                        .map_or(0.0, |amount| amount.0);
                }
            }
            if teep_discount != 0.0 && target_loyal("Neutral")? {
                let teep = match target {
                    Some(target) => self.reader().pre_damage_ability(target, &*self.def(target)?, AbilityName::Psi, &[])? > 0.0,
                    None => definition.printed_abilities.psi.unwrap_or(0) > 0,
                };
                if teep {
                    delta -= teep_discount;
                }
            }
        }
        if !promotion && character {
            for source in self.pressure_sources_isolationism()? {
                for protected_seat in self.faction_enhancement_targets(source)? {
                    let owner = faction(state, &protected_seat)?;
                    if race == Some(owner.race.as_str())
                        && self.political_race(owner) != self.political_race(seat)
                    {
                        delta += self.tension_toward_seat(&owner.seat_id, &seat.seat_id)?;
                    }
                }
            }
        }
        let agenda = self.active_agenda(seat)?;
        if let Some(recruit) = agenda
            .as_ref()
            .and_then(|a| a.faction_recruit_discount.as_ref())
        {
            let typed = recruit
                .types
                .iter()
                .any(|kind| js_name(kind) == js_name(&definition.primary_type));
            if typed {
                let teep_ok = if recruit.teep.unwrap_or(false) {
                    match target {
                        Some(target) => self.reader().pre_damage_ability(target, &*self.def(target)?, AbilityName::Psi, &[])? > 0.0,
                        None => definition.printed_abilities.psi.unwrap_or(0) > 0,
                    }
                } else {
                    true
                };
                let trait_ok = match recruit.r#trait.as_deref().filter(|t| !t.is_empty()) {
                    None => true,
                    Some(wanted) => {
                        if character {
                            self.has_character_trait(target, definition, wanted)?
                        } else {
                            let traits = match target {
                                Some(target) => self.effective_bold_traits(target)?,
                                None => definition.bold_traits.clone(),
                            };
                            let wanted = wanted.to_lowercase();
                            traits.iter().any(|t| t.to_lowercase().contains(&wanted))
                        }
                    }
                };
                if teep_ok && trait_ok {
                    delta -= recruit.amount.0;
                }
            }
        }
        let controlled_cards: Vec<&CardInstance> = controlled(&state.instances, &seat.seat_id)
            .filter(|card| self.in_play(card))
            .collect();
        if character {
            for source in &controlled_cards {
                let spec = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.trait_cost_discount_per_mark.clone())
                });
                let Some(spec) = spec else { continue };
                if self.host_text_blanked(source)? {
                    continue;
                }
                let mut matches = false;
                for wanted in &spec.traits {
                    if self.has_character_trait(target, definition, wanted)? {
                        matches = true;
                        break;
                    }
                }
                if matches {
                    delta -= self.mark_total(source, spec.mark)?;
                }
            }
        }
        if !promotion && character && matches!(race, Some("Neutral" | "Non-Aligned")) {
            delta -= agenda
                .as_ref()
                .and_then(|a| a.neutral_non_aligned_sponsor_discount)
                .map_or(0.0, |amount| amount.0);
        }
        if !promotion
            && fleet
            && let Some(amount) = agenda.as_ref().and_then(|a| a.fleet_discount_when_none)
        {
            let mut any_fleet = false;
            for card in &controlled_cards {
                if self.def(card)?.primary_type == CardType::Fleet {
                    any_fleet = true;
                    break;
                }
            }
            if js::truthy_number(amount.0) && !any_fleet {
                delta -= amount.0;
            }
        }
        if character {
            let ambassador = self.ambassador_card(seat);
            if !promotion
                && let Some(mark) = agenda
                    .as_ref()
                    .and_then(|a| a.character_discount_per_ambassador_mark)
                && let Some(card) = ambassador.filter(|card| self.in_play(card))
            {
                delta -= self.mark_total(card, mark)?;
            }
            if let Some(at_most) = agenda
                .as_ref()
                .and_then(|a| a.character_discount_at_most.as_ref())
            {
                let mut characters = 0.0;
                for card in &controlled_cards {
                    if self.def(card)?.primary_type == CardType::Character {
                        characters += 1.0;
                    }
                }
                if characters <= at_most.count.0 {
                    delta -= at_most.amount.0;
                }
            }
            if !promotion
                && let Some(threshold) = agenda
                    .as_ref()
                    .and_then(|a| a.sponsor_character_ability_threshold.as_ref())
                && printed_ability_values(definition)
                    .into_iter()
                    .any(|value| (value as f64) >= threshold.ability.0)
            {
                delta -= threshold.amount.0;
            }
        }
        if !promotion && definition.primary_type == CardType::Enhancement {
            let mut stations = Vec::new();
            for source in state.instances.values() {
                if self.in_play(source)
                    && self.behavior(source)?.is_some_and(|b| {
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.research_station_discount)
                            .unwrap_or(false)
                    })
                {
                    stations.push(source);
                }
            }
            let count = stations
                .iter()
                .filter(|source| source.controller_seat == seat.seat_id)
                .count() as f64;
            let mut active = 0.0;
            for source in &stations {
                if self.host_text_blanked(source)? {
                    continue;
                }
                let host =
                    present(source.attached_to.as_deref()).and_then(|id| state.instances.get(id));
                if host
                    .is_some_and(|host| host.controller_seat == seat.seat_id && self.in_play(host))
                {
                    active += 1.0;
                }
            }
            delta -= count * active;
        }
        if !promotion {
            for source in controlled(&state.instances, &seat.seat_id) {
                let effect = self.behavior(source)?.and_then(|b| {
                    b.group
                        .as_ref()
                        .and_then(|g| g.sponsor_discount_race_fleet_or_leader.clone())
                });
                let Some(effect) = effect else { continue };
                if self.in_play(source)
                    && !source.neutralized
                    && !self.host_text_blanked(source)?
                    && target_loyal(&effect.race)?
                    && (fleet
                        || (character && definition.printed_abilities.leadership.unwrap_or(0) > 0))
                {
                    delta -= effect.amount.0;
                }
            }
        }
        for source in controlled(&state.instances, &seat.seat_id) {
            let location = self.behavior(source)?.and_then(|b| b.location.clone());
            let Some(location) = location else { continue };
            if !self.in_play(source)
                || source.neutralized
                || !self.location_cost_text_active(source)?
            {
                continue;
            }
            if promotion {
                delta -= location.promotion_discount.map_or(0.0, |amount| amount.0);
            } else if character && let Some(effect) = location.character_sponsor_discount.as_ref() {
                let mut ambassador_in_play = false;
                if let Some(race) = race.filter(|race| !race.is_empty())
                    && !target_loyal("Neutral")?
                {
                    for entry in &state.factions {
                        if let Some(ambassador) = self.ambassador_card(entry)
                            && self.in_play(ambassador)
                            && self.loyal_to(ambassador, Some(race))?
                        {
                            ambassador_in_play = true;
                            break;
                        }
                    }
                }
                if !effect.unless_race_ambassador_in_play.unwrap_or(false) || !ambassador_in_play {
                    delta -= effect.amount.0;
                }
            }
        }
        if !promotion {
            let inherent: Vec<String> = behavior
                .as_ref()
                .and_then(|b| b.enhancement.as_ref())
                .and_then(|e| e.inherent_traits.clone())
                .unwrap_or_default();
            for source in controlled(&state.instances, &seat.seat_id) {
                let spec = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.sponsor_union_discount.clone())
                });
                let Some(spec) = spec else { continue };
                if !self.in_play(source) || self.host_text_blanked(source)? {
                    continue;
                }
                let character_amount = if character
                    && spec
                        .character_races
                        .iter()
                        .any(|entry| entry == race.unwrap_or(""))
                {
                    spec.character_amount.0
                } else {
                    0.0
                };
                let wanted = spec.r#trait.to_lowercase();
                let trait_amount = if definition
                    .bold_traits
                    .iter()
                    .chain(inherent.iter())
                    .any(|t| t.to_lowercase().contains(&wanted))
                {
                    spec.trait_amount.0
                } else {
                    0.0
                };
                delta -= js::max(character_amount, trait_amount);
            }
        }
        if !promotion && definition.primary_type == CardType::Group {
            for source in controlled(&state.instances, &seat.seat_id) {
                let discount = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.sponsor_group_trait_discount.clone())
                });
                let Some(discount) = discount else { continue };
                let wanted = discount.r#trait.to_lowercase();
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && definition
                        .bold_traits
                        .iter()
                        .any(|t| t.to_lowercase().contains(&wanted))
                {
                    delta -= discount.amount.0;
                }
            }
        }
        for source in controlled(&state.instances, &seat.seat_id) {
            let discount = self.behavior(source)?.and_then(|b| {
                b.group
                    .as_ref()
                    .and_then(|g| g.sponsor_promotion_union_discount.clone())
            });
            let Some(discount) = discount else { continue };
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let wanted = discount.r#trait.to_lowercase();
            let has_trait = match instance {
                Some(instance) => {
                    self.has_character_trait(Some(instance), definition, &discount.r#trait)?
                }
                None => {
                    character
                        && definition
                            .bold_traits
                            .iter()
                            .any(|t| t.replace('.', "").to_lowercase() == wanted)
                }
            };
            let species = discount.species.iter().any(|species| {
                definition
                    .species
                    .iter()
                    .any(|s| s.to_lowercase() == species.to_lowercase())
                    || definition.printed_race.as_deref() == Some(species.as_str())
            });
            if has_trait || species {
                delta -= discount.amount.0;
            }
        }
        if !promotion {
            for source in controlled(&state.instances, &seat.seat_id) {
                let discount = self.behavior(source)?.and_then(|b| {
                    b.group
                        .as_ref()
                        .and_then(|g| g.sponsor_discount_trait.clone())
                });
                let Some(discount) = discount else { continue };
                if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                    continue;
                }
                let wanted = discount.r#trait.to_lowercase();
                if definition
                    .bold_traits
                    .iter()
                    .any(|t| t.to_lowercase().contains(&wanted))
                {
                    delta -= discount.amount.0;
                }
            }
        }
        for source in state.instances.values() {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let effect = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref().and_then(|e| e.faction_cost.clone()));
            let Some(effect) = effect else { continue };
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
            {
                continue;
            }
            if effect.at_war.unwrap_or(false) && !self.at_war(&seat.seat_id) {
                continue;
            }
            if effect.own_race.unwrap_or(false) && !target_loyal(&seat.race)? {
                continue;
            }
            if effect.neutral_only.unwrap_or(false)
                && race.is_some_and(|race| !race.is_empty())
                && !target_loyal("Neutral")?
            {
                continue;
            }
            let card_type = js_name(&effect.card_type);
            if card_type.as_deref() == Some("fleet-or-leader") {
                if !fleet
                    && !(character && definition.printed_abilities.leadership.unwrap_or(0) >= 2)
                {
                    continue;
                }
            } else if card_type != js_name(&definition.primary_type) {
                continue;
            }
            delta += effect.amount.map_or(0.0, |amount| amount.0);
            if effect.per_unrest.unwrap_or(false) {
                delta += seat.unrest as f64;
            }
            for mark in effect.per_faction_marks.iter().flatten() {
                delta += self.faction_mark_total(seat, *mark)?;
            }
        }
        if !promotion {
            for source in controlled(&state.instances, &seat.seat_id) {
                let discount = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.sponsor_discount_while_leading.clone())
                });
                let Some(discount) = discount else { continue };
                if !self.in_play(source) || self.host_text_blanked(source)? {
                    continue;
                }
                let wanted = discount.character_trait.to_lowercase();
                let applies = (fleet && race == Some(discount.fleet_race.as_str()))
                    || (character
                        && definition
                            .bold_traits
                            .iter()
                            .any(|t| t.to_lowercase().contains(&wanted)));
                if !applies {
                    continue;
                }
                let fleets: Vec<&CardInstance> = super::stat_reads::led_fleet_ids(state, source)
                    .into_iter()
                    .filter_map(|id| state.instances.get(id))
                    .collect();
                let mut named = false;
                if let Some(named_leading) = discount.named_leading.as_ref() {
                    for fleet_card in &fleets {
                        if named_leading.names.contains(&self.def(fleet_card)?.name) {
                            named = true;
                            break;
                        }
                    }
                }
                delta -= match (named, discount.named_leading.as_ref()) {
                    (true, Some(named_leading)) => named_leading.amount.0,
                    _ if !fleets.is_empty() => discount.leading.0,
                    _ => discount.normal.0,
                };
            }
        }
        Ok(delta)
    }

    // ts: Engine.rangersFleetPermission
    pub(crate) fn rangers_fleet_permission(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        Ok(babylon5_fleet(definition)
            && self.active_isa_members().contains(&seat.seat_id)
            && self.reader().active_rangers()?)
    }

    // ts: Engine.entryPromotionPresidentSponsor
    pub(crate) fn entry_promotion_president_sponsor(
        &self,
        actor: &str,
        source: Option<&CardInstance>,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        let Some(source) = source else {
            return Ok(false);
        };
        if source.controller_seat != actor {
            return Ok(false);
        }
        if source.zone != ZoneName::InnerCircle
            && !(self.state.cult_sponsorship.is_some()
                && self.cult_host(None)?.is_some_and(|host| host.id == source.id))
        {
            return Ok(false);
        }
        if source.neutralized || self.host_text_blanked(source)? {
            return Ok(false);
        }
        let president = self.behavior(source)?.is_some_and(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.entry_promotion_president)
                .unwrap_or(false)
        });
        let race = definition.printed_race.as_deref().unwrap_or("");
        if !president || !["Centauri", "Minbari", "Narn", "Non-Aligned"].contains(&race) {
            return Ok(false);
        }
        Ok(!active_factions(&self.state).any(|other| {
            Some(other.race.as_str()) == definition.printed_race.as_deref()
                && self.state.relations.iter().any(|relation| {
                    js_name(&relation.kind).as_deref() == Some("war")
                        && relation.parties.iter().any(|party| party == actor)
                        && relation.parties.contains(&other.seat_id)
                })
        }))
    }

    // ts: Engine.namedSponsorDiscount
    pub(crate) fn named_sponsor_discount(
        &self,
        source: &CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        let effect = self.behavior(source)?.and_then(|b| {
            b.character
                .as_ref()
                .and_then(|c| c.sponsor_named_without_rotation.clone())
        });
        if source.zone == ZoneName::InnerCircle
            && !source.neutralized
            && source.neutralized_at_turn != Some(self.state.turn)
            && !self.host_text_blanked(source)?
            && definition.primary_type == CardType::Character
            && let Some(effect) = effect.filter(|effect| effect.name == definition.name)
        {
            return Ok(effect.discount.0);
        }
        Ok(0.0)
    }

    // ts: Engine.workingSponsorDiscount
    pub(crate) fn working_sponsor_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        if definition.primary_type != CardType::Character {
            return Ok(0.0);
        }
        let mut sum = 0.0;
        for source in self.state.instances.values() {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            if source.chosen_sponsorship_race.as_deref() != definition.printed_race.as_deref() {
                continue;
            }
            let spec = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.ambassador_race_sponsorship.clone())
            });
            let Some(spec) = spec else { continue };
            if source.attached_to == seat.ambassador_instance_id
                && present(sponsor_id).is_none_or(|id| Some(id) == source.attached_to.as_deref())
            {
                sum += spec.discount.0;
            }
        }
        Ok(sum)
    }

    // ts: Engine.sponsorshipRaceFactionCount
    pub(crate) fn sponsorship_race_faction_count(
        &self,
        actor: &str,
        race: Option<&str>,
    ) -> EngineResult<f64> {
        let mut count = active_factions(&self.state)
            .filter(|entry| Some(entry.race.as_str()) == race)
            .count() as f64;
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let override_count = self.behavior(source)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_as_race_faction_count.clone())
            });
            if let Some(entry) = override_count
                && Some(entry.race.as_str()) == race
            {
                count = js::max(count, entry.count.0);
            }
        }
        if race == Some(faction(&self.state, actor)?.race.as_str()) {
            for policy in self.reader().active_agenda_policies(actor)? {
                count = js::max(
                    count,
                    policy.sponsor_own_race_faction_count.map_or(0.0, |n| n.0),
                );
            }
        }
        Ok(count)
    }

    // ts: Engine.ownFactionPolicy, key "sponsorForeignGroups"
    pub(crate) fn own_faction_policy_foreign_groups(
        &self,
        seat: &FactionState,
    ) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.sponsor_foreign_groups)
                        .unwrap_or(false)
                })
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&seat.seat_id)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.enhancementUniversalRace
    pub(crate) fn enhancement_universal_race(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.enhancement_universal_race)
                    .unwrap_or(false)
            }))
    }

    // ts: Engine.psiCorpsCard
    pub(crate) fn psi_corps_card(
        &self,
        definition: &CardDefinition,
        seat: Option<&FactionState>,
    ) -> EngineResult<bool> {
        let behavior = self.definition_behavior(definition)?;
        let flag = |value: Option<bool>| value.unwrap_or(false);
        if seat.is_some_and(|seat| seat.psi_corps)
            && behavior.as_ref().is_some_and(|b| {
                flag(
                    b.character
                        .as_ref()
                        .and_then(|c| c.psi_corps_faction_identity),
                )
            })
        {
            return Ok(true);
        }
        Ok(definition.printed_race.as_deref() == Some("Psi Corps")
            || definition
                .bold_traits
                .iter()
                .any(|t| t.to_lowercase().contains("psi corps"))
            || behavior.as_ref().is_some_and(|b| {
                flag(b.agenda.as_ref().and_then(|a| a.psi_corps_card))
                    || flag(b.group.as_ref().and_then(|g| g.psi_corps_card))
                    || flag(b.fleet.as_ref().and_then(|f| f.psi_corps_card))
                    || flag(b.enhancement.as_ref().and_then(|e| e.psi_corps_card))
            }))
    }

    // ts: Engine.instancePsiCorps
    pub(crate) fn instance_psi_corps(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.cannot_be_psi_corps)
                    .unwrap_or(false)
            })
        {
            return Ok(false);
        }
        // ts: Engine.activeHostEnhancements
        for source in self.reader().host_effect_sources(card)? {
            if source.neutralized || !in_zone(source, &[ZoneName::Support, ZoneName::InnerCircle]) {
                continue;
            }
            let enhancement = self.behavior(source)?.and_then(|b| b.enhancement.clone());
            let Some(enhancement) = enhancement else {
                continue;
            };
            if self.host_text_blanked(source)? {
                continue;
            }
            if enhancement.host_cannot_be_psi_corps.unwrap_or(false) {
                return Ok(false);
            }
        }
        if self.psi_corps_card(self.def(card)?.as_ref(), None)? {
            return Ok(true);
        }
        Ok(self
            .effective_bold_traits(card)?
            .iter()
            .any(|t| t.to_lowercase().contains("psi corps")))
    }

    // ts: Engine.leadersWorldBurnMode
    pub(crate) fn leaders_world_burn_mode(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        for card in self.hand(actor)? {
            if card.definition_id == definition.id
                && card
                    .sponsor_action_mode
                    .as_ref()
                    .is_some_and(|mode| js_name(mode).as_deref() == Some("leaders-burn"))
                && self.leaders_world_burn_location(actor, card)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.leadersWorldBurnLocation
    pub(super) fn leaders_world_burn_location(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let d = self.def(card)?;
        if self.zone_seat(card) != actor
            || card.zone != ZoneName::Hand
            || d.primary_type != CardType::Location
        {
            return Ok(false);
        }
        let race = d.printed_race.as_deref().filter(|race| !race.is_empty());
        if race.is_none_or(|race| race == "Neutral")
            || d.printed_cost.is_none()
            || d.undefined_influence_cost.unwrap_or(false)
        {
            return Ok(false);
        }
        if self.behavior(card)?.is_some_and(|b| {
            b.location
                .as_ref()
                .and_then(|l| l.multiple_homeworld)
                .unwrap_or(false)
        }) {
            return Ok(false);
        }
        // ts: Engine.leadersWorldBurnSources
        let mut burn = false;
        for source in self.state.instances.values() {
            if source.zone == ZoneName::Agenda
                && !source.face_down
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.agenda
                        .as_ref()
                        .and_then(|a| a.leaders_world_burn)
                        .unwrap_or(false)
                })
                && source.controller_seat == actor
            {
                burn = true;
                break;
            }
        }
        Ok(burn && active_factions(&self.state).any(|seat| Some(seat.race.as_str()) == race))
    }

    // ts: Engine.shadowWarSponsorCostAdmitted
    pub(crate) fn shadow_war_sponsor_cost_admitted(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        for card in self.hand(actor)? {
            if card.definition_id == definition.id
                && self.shadow_war_sponsor_admitted(actor, card)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.shadowWarSponsorAdmitted
    pub(crate) fn shadow_war_sponsor_admitted(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let state = &self.state;
        // ts: Engine.copyEntryShadowAdmitted
        if card
            .shadow_of_shadow_admission
            .as_ref()
            .is_some_and(|grant| {
                grant.actor == actor
                    && grant.generation == card.entry_generation
                    && grant.turn == state.turn
            })
        {
            return Ok(true);
        }
        if !self.copy_entry_shadow_sources(actor, card)?.is_empty() {
            return Ok(true);
        }
        if self.context.shadow_war_sponsor_probe.as_ref().is_some_and(|(probe_actor, card_id, generation)| {
            probe_actor == actor && card_id == &card.id && *generation == card.entry_generation
        }) {
            return Ok(true);
        }
        Ok(card.shadow_war_sponsorship.as_ref().is_some_and(|grant| {
            grant.actor == actor
                && grant.generation == card.entry_generation
                && grant.turn == state.turn
                && super::helpers::action_active(state, Some(&grant.action_id))
        }))
    }

    // ts: Engine.copyEntryShadowSources
    pub(crate) fn copy_entry_shadow_sources(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let state = &self.state;
        let definition = self.def(card)?;
        if definition.primary_type == CardType::Enhancement {
            return Ok(Vec::new());
        }
        let behavior = self.behavior(card)?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let during = behavior.as_ref().is_some_and(|b| {
            flag(
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_during_shadow_war),
            ) || flag(b.fleet.as_ref().and_then(|f| f.sponsor_during_shadow_war))
        });
        let needs_war = (!state.shadow_war && during)
            || (definition.primary_type == CardType::Conflict
                && !state.shadow_war
                && spec.is_some_and(|spec| {
                    flag(spec.requires_shadow_war)
                        || spec
                            .condition_conflict
                            .as_ref()
                            .is_some_and(|kind| js_name(kind).as_deref() == Some("force-back"))
                }));
        if !needs_war {
            return Ok(Vec::new());
        }
        let mut result = Vec::new();
        for source in state.instances.values() {
            if source.controller_seat != actor
                || !self.in_play(source)
                || source.face_down
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let shadow = self.behavior(source)?.is_some_and(|b| {
                b.copy_entry_kind
                    .as_ref()
                    .is_some_and(|kind| js_name(kind).as_deref() == Some("shadow"))
            });
            if shadow
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|seat| seat == actor)
                && source.chaos >= 10
                && !state.shadow_of_shadow_history.iter().flatten().any(|used| {
                    used.actor == actor && used.source_id == source.id && used.card_id == card.id
                })
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.sponsorshipSponsors
    /// The sources that may sponsor this card for the seat, in source order.
    pub(crate) fn sponsorship_sponsors(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        if self.state.cult_sponsorship.is_some() {
            return Ok(self.cult_host(Some(&card.id))?.into_iter().collect());
        }
        let state = &self.state;
        let card_behavior = self.behavior(card)?;
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let card_def = self.def(card)?;
        let card_response = self.response_kind(Some(card))?;
        let drakh_permission = card_behavior.as_ref().is_some_and(|b| {
            flag(
                b.character
                    .as_ref()
                    .and_then(|c| c.drakh_sponsor_permission),
            )
        });
        let drakh_ambassador = card_behavior
            .as_ref()
            .is_some_and(|b| flag(b.character.as_ref().and_then(|c| c.drakh_ambassador)));
        let home_only = card_behavior.as_ref().is_some_and(|b| {
            flag(
                b.agenda
                    .as_ref()
                    .and_then(|a| a.home_ambassador_sponsor_only),
            )
        });
        let ambassador_only = card_behavior.as_ref().is_some_and(|b| {
            flag(
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.ambassador_only_sponsor),
            )
        });
        let attaches_character = card_behavior.as_ref().is_some_and(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.attach_to.as_ref())
                .is_some_and(|attach| js_name(attach).as_deref() == Some("character"))
        });
        let mut result = Vec::new();
        for source in self.character_action_sources(&seat.seat_id, None)? {
            if !self.messiah_action_allowed(
                source,
                crate::model::NativeCharacterActionKind::Sponsor,
                None,
            )? || self.response_kind(Some(source))? == Some(ResponseCardPolicy::GreyCouncil)
            {
                continue;
            }
            let support = source.zone == ZoneName::Support;
            let mut zone_ok = source.zone == ZoneName::InnerCircle;
            if !zone_ok
                && card_response == Some(ResponseCardPolicy::WhyHere)
                && support
                && self.def(source)?.name == "Lorien"
            {
                zone_ok = true;
            }
            if !zone_ok
                && drakh_permission
                && support
                && self.def(source)?.primary_type == CardType::Character
                && self.loyal_to(source, Some("Drakh"))?
            {
                zone_ok = true;
            }
            if !zone_ok && support && !self.host_text_blanked(source)? {
                let source_behavior = self.behavior(source)?;
                zone_ok = source_behavior.as_ref().is_some_and(|b| {
                    flag(b.group.as_ref().and_then(|g| g.sponsor_as_inner_circle))
                        || (card_def.primary_type == CardType::Enhancement
                            && flag(b.group.as_ref().and_then(|g| g.sponsor_enhancements)))
                });
            }
            if !zone_ok && support && !self.host_text_blanked(source)? {
                let sponsor = self.behavior(source)?.is_some_and(|b| {
                    flag(
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.character_enhancement_sponsor),
                    )
                });
                zone_ok = sponsor
                    && attaches_character
                    && present(card.sponsorship_host_id.as_deref()).is_none_or(|id| {
                        state
                            .instances
                            .get(id)
                            .is_some_and(|host| host.controller_seat == seat.seat_id)
                    });
            }
            if !zone_ok && !self.hindsight_sponsor(source, Some("sponsor"))? {
                continue;
            }
            if drakh_ambassador && !self.loyal_to(source, Some("Drakh"))? {
                continue;
            }
            if home_only
                && !(seat.home_faction
                    && Some(source.id.as_str()) == seat.ambassador_instance_id.as_deref())
            {
                continue;
            }
            if self.action_banned(source, "sponsor")? {
                continue;
            }
            if ambassador_only && Some(source.id.as_str()) != seat.ambassador_instance_id.as_deref()
            {
                continue;
            }
            if !((!source.neutralized && source.neutralized_at_turn != Some(state.turn))
                || self.leaders_world_theo_allowed(source)?)
            {
                continue;
            }
            if self.character_action_rotated(source)?
                && self
                    .agenda_round_sources(
                        crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization,
                        Some(&seat.seat_id),
                    )?
                    .is_empty()
                && self.named_sponsor_discount(source, &card_def)? <= 0.0
            {
                continue;
            }
            result.push(source);
        }
        Ok(result)
    }

    /// `controlled(state, seat, zone)` cards in the zone.
    fn controlled_in(&self, seat_id: &str, zone: ZoneName) -> Vec<&CardInstance> {
        controlled(&self.state.instances, seat_id)
            .filter(|card| card.zone == zone)
            .collect()
    }

    /// `Math.max(0, baseCost + factionCostDelta + shadowCardSurcharge)` with an optional
    /// multiplier on the base.
    fn normal_price(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        base: f64,
    ) -> EngineResult<Price> {
        Ok(Price::Cost(non_negative(
            base + self.faction_cost_delta(seat, definition, false, None, None)?
                + self.shadow_card_surcharge(seat, definition)?,
        )))
    }

    // ts: Engine.sponsorBaseCost
    /// The printed price with sponsorship permissions and per-card discounts, or `"illegal"`.
    pub(crate) fn sponsor_base_cost(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
        host_id: Option<&str>,
        sponsor_id: Option<&str>,
        half_cost: bool,
    ) -> EngineResult<Price> {
        let state = &self.state;
        let host_id = present(host_id);
        let sponsor_id = present(sponsor_id);
        let card_behavior = self.definition_behavior(definition)?;
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let b = card_behavior.as_deref();
        let enhancement = b.and_then(|b| b.enhancement.as_ref());
        let character = b.and_then(|b| b.character.as_ref());
        let location = b.and_then(|b| b.location.as_ref());
        let group = b.and_then(|b| b.group.as_ref());
        let fleet_behavior = b.and_then(|b| b.fleet.as_ref());
        let mark_gates = |engine: &Self| -> EngineResult<bool> {
            if let Some(need) = location.and_then(|l| l.sponsor_marks_required.as_ref())
                && !engine.entry_mark_requirement_met(&seat.seat_id, need, None)?
            {
                return Ok(false);
            }
            if let Some(need) = location.and_then(|l| l.sponsor_min_marks_in_play.as_ref())
                && engine.marks_in_play(need.mark)? < need.amount as f64
            {
                return Ok(false);
            }
            Ok(true)
        };
        if self.leaders_world_burn_mode(&seat.seat_id, definition)? {
            if !mark_gates(self)? {
                return Ok(Price::Illegal);
            }
            return Ok(Price::Cost(
                definition.printed_cost.unwrap_or(0) as f64
                    + non_negative(self.faction_cost_delta(seat, definition, false, None, None)?)
                    + self.shadow_card_surcharge(seat, definition)?
                    + self.unrest_play_surcharge(&seat.seat_id)?,
            ));
        }
        if enhancement.and_then(|e| e.response_policy) == Some(ResponseCardPolicy::Recalled) {
            let mut lowest: Option<f64> = None;
            for host in self.hand_copy_hosts(&seat.seat_id, &definition.id, host_id)? {
                let value = self.reader().current_ability(
                    host,
                    self.def(host)?.as_ref(),
                    AbilityName::Military,
                )?;
                lowest = Some(lowest.map_or(value, |current| js::min(current, value)));
            }
            return Ok(lowest.map_or(Price::Illegal, Price::Cost));
        }
        if enhancement
            .and_then(|e| e.inherent_traits.as_ref())
            .is_some_and(|traits| traits.iter().any(|t| t == "Ranger"))
            && self.faction_has_mark(seat, MarkName::Shadow)?
        {
            return Ok(Price::Illegal);
        }
        if definition.printed_race.as_deref() == Some("Drakh") && !seat.drakh {
            return Ok(Price::Illegal);
        }
        if flag(enhancement.and_then(|e| e.drakh_sponsorship_only)) && !seat.drakh {
            return Ok(Price::Illegal);
        }
        let per_player = enhancement
            .and_then(|e| e.sponsor_cost_per_player)
            .unwrap_or(false);
        if (definition.printed_cost.is_none() || flag(definition.undefined_influence_cost))
            && definition.primary_type != CardType::Agenda
            && !per_player
        {
            return Ok(Price::Illegal);
        }
        if !mark_gates(self)? {
            return Ok(Price::Illegal);
        }
        let sponsor_card = sponsor_id.and_then(|id| state.instances.get(id));
        let galen = fleet_behavior
            .and_then(|f| f.ongoing_policy)
            .is_some_and(|policy| policy == OngoingCardPolicy::GalenShip)
            && match sponsor_card {
                Some(sponsor) => {
                    self.def(sponsor)?.name == "Galen" && !self.host_text_blanked(sponsor)?
                }
                None => false,
            };
        let override_cost = character.and_then(|c| c.sponsor_base_cost_for_races.as_ref());
        let printed_base = if galen {
            0.0
        } else if let Some(entry) = override_cost.filter(|entry| entry.races.contains(&seat.race)) {
            entry.cost.0
        } else if per_player {
            active_factions(state).count() as f64
        } else {
            definition.printed_cost.unwrap_or(0) as f64
        };
        let ambassador = self.ambassador_card(seat);
        let half = flag(group.and_then(|g| g.half_cost_with_psi_cop_ambassador))
            && match ambassador {
                Some(ambassador) => self.has_character_trait(
                    Some(ambassador),
                    self.def(ambassador)?.as_ref(),
                    "Psi Cop",
                )?,
                None => false,
            };
        let shared_fleet = self.hand(&seat.seat_id)?.iter().any(|card| {
            card.definition_id == definition.id
                && card
                    .valarius_faction
                    .as_ref()
                    .is_some_and(|valarius| valarius.generation == card.entry_generation)
        });
        let base_cost = (if half_cost {
            printed_base / 2.0
        } else if half {
            (printed_base / 2.0).ceil()
        } else {
            printed_base
        }) * if shared_fleet { 2.0 } else { 1.0 };
        if self.rangers_fleet_permission(seat, definition)? {
            return self.normal_price(seat, definition, base_cost);
        }
        let president_permission = match sponsor_id {
            Some(_) => {
                self.entry_promotion_president_sponsor(&seat.seat_id, sponsor_card, definition)?
            }
            None => {
                let mut any = false;
                for source in self.legal_sponsors(seat, Some("sponsor"))? {
                    if self.entry_promotion_president_sponsor(
                        &seat.seat_id,
                        Some(source),
                        definition,
                    )? {
                        any = true;
                        break;
                    }
                }
                any
            }
        };
        if (flag(fleet_behavior.and_then(|f| f.sponsor_during_shadow_war))
            || flag(character.and_then(|c| c.sponsor_during_shadow_war)))
            && !state.shadow_war
            && !self.shadow_war_sponsor_cost_admitted(&seat.seat_id, definition)?
        {
            return Ok(Price::Illegal);
        }
        if let Some(need) = fleet_behavior.and_then(|f| f.sponsor_location.as_ref()) {
            let mut found = false;
            for card in state.instances.values() {
                if !self.in_play(card) {
                    continue;
                }
                let card_def = self.def(card)?;
                if card_def.primary_type != CardType::Location {
                    continue;
                }
                if let Some(race) = need.race.as_deref().filter(|race| !race.is_empty())
                    && !self.loyal_to(card, Some(race))?
                {
                    continue;
                }
                if need
                    .names
                    .as_ref()
                    .is_some_and(|names| !names.contains(&card_def.name))
                {
                    continue;
                }
                found = true;
                break;
            }
            if !found {
                return Ok(Price::Illegal);
            }
        }
        if flag(fleet_behavior.and_then(|f| f.sponsor_require_isa_member))
            && !self.active_isa_members().contains(&seat.seat_id)
        {
            return Ok(Price::Illegal);
        }
        if let Some(needed) = fleet_behavior.and_then(|f| f.sponsor_other_babylon_fleets)
            && js::truthy_number(needed.0)
        {
            let mut fleets = 0.0;
            for card in state.instances.values() {
                if self.in_play(card) && babylon5_fleet(self.def(card)?.as_ref()) {
                    fleets += 1.0;
                }
            }
            if fleets < needed.0 {
                return Ok(Price::Illegal);
            }
        }
        if let Some(name) = fleet_behavior
            .and_then(|f| f.sponsor_after_shadow_war_and_named_entry.as_deref())
            .filter(|name| !name.is_empty())
        {
            let war = state.shadow_war
                || state.shadow_war_has_begun.unwrap_or(false)
                || state.shadow_vorlon_influence_locked
                || self.shadow_war_sponsor_cost_admitted(&seat.seat_id, definition)?;
            let entered = state
                .ever_entered_names
                .iter()
                .any(|entry| entry.to_lowercase() == name.to_lowercase());
            if !war || !entered {
                return Ok(Price::Illegal);
            }
        }
        if let Some(minimum) = fleet_behavior.and_then(|f| f.sponsor_min_same_race_factions)
            && self
                .sponsorship_race_faction_count(&seat.seat_id, definition.printed_race.as_deref())?
                < minimum.0
        {
            return Ok(Price::Illegal);
        }
        if let Some(needed) = fleet_behavior.and_then(|f| f.sponsor_require_isa_or_vorlon_marks) {
            let member = state.isa.exists && state.isa.members.contains(&seat.seat_id);
            let marks: f64 = controlled(&state.instances, &seat.seat_id)
                .filter(|card| {
                    matches!(
                        card.zone,
                        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
                    )
                })
                .map(|card| card.marks.get(MarkName::Vorlon).unwrap_or(0) as f64)
                .sum();
            if !member && marks < needed.0 {
                return Ok(Price::Illegal);
            }
        }
        if let Some(need) = fleet_behavior.and_then(|f| f.sponsor_require_tension_toward_other_race)
        {
            let from_race = &seat.race;
            let ok = state.factions.iter().any(|other| {
                other.seat_id != seat.seat_id
                    && other.race != *from_race
                    && state
                        .tensions
                        .get(&tension_key(from_race, &other.race))
                        .map_or(2.0, |tension| *tension as f64)
                        >= need.0
            });
            if !ok {
                return Ok(Price::Illegal);
            }
        }
        if flag(fleet_behavior.and_then(|f| f.sponsor_any_race_at_double_cost)) {
            let race = definition
                .printed_race
                .as_deref()
                .filter(|race| !race.is_empty());
            let matching = race.is_none_or(|race| {
                race == "Neutral"
                    || race == seat.race
                    || (race == "Non-Aligned" && seat.race == "Non-Aligned")
            });
            return self.normal_price(
                seat,
                definition,
                if matching { base_cost } else { base_cost * 2.0 },
            );
        }
        if flag(fleet_behavior.and_then(|f| f.sponsor_any_faction)) {
            let multiplier = fleet_behavior
                .and_then(|f| f.sponsor_cost_multiplier)
                .map_or(1.0, |n| n.0);
            return self.normal_price(seat, definition, base_cost * multiplier);
        }
        if flag(character.and_then(|c| c.drakh_sponsor_permission)) {
            for source in controlled(&state.instances, &seat.seat_id) {
                if sponsor_id.is_none_or(|id| source.id == id)
                    && self.in_play(source)
                    && self.def(source)?.primary_type == CardType::Character
                    && self.loyal_to(source, Some("Drakh"))?
                    && !source.rotated
                    && !source.neutralized
                    && !self.action_banned(source, "sponsor")?
                {
                    return self.normal_price(seat, definition, base_cost);
                }
            }
        }
        if flag(character.and_then(|c| c.sponsor_at_normal_cost_if_drakh)) && seat.drakh {
            return self.normal_price(seat, definition, base_cost);
        }
        if flag(character.and_then(|c| c.sponsor_at_normal_cost_if_isa))
            && state.isa.exists
            && state.isa.members.contains(&seat.seat_id)
        {
            return self.normal_price(seat, definition, base_cost);
        }
        if let Some(needed) = character.and_then(|c| c.sponsor_normal_at_vorlon_marks)
            && self.faction_mark_total(seat, MarkName::Vorlon)? >= needed.0
        {
            return self.normal_price(seat, definition, base_cost);
        }
        if flag(character.and_then(|c| c.sponsor_any_faction)) {
            return self.normal_price(seat, definition, base_cost);
        }
        let printed_race = definition
            .printed_race
            .as_deref()
            .filter(|race| !race.is_empty());
        let drakh_own = printed_race == Some("Drakh") && seat.drakh;
        let foreign_group = definition.primary_type == CardType::Group
            && definition.race_restricted
            && printed_race.is_some_and(|race| race != "Neutral" && race != seat.race)
            && !drakh_own;
        if foreign_group && !president_permission && self.own_faction_policy_foreign_groups(seat)? {
            if sponsor_id.is_some() {
                let illegal = match sponsor_card {
                    None => true,
                    Some(sponsor) => {
                        let sponsor_type_ok = self.def(sponsor)?.primary_type
                            == CardType::Character
                            || (!self.host_text_blanked(sponsor)?
                                && self.behavior(sponsor)?.is_some_and(|b| {
                                    flag(b.group.as_ref().and_then(|g| g.sponsor_as_inner_circle))
                                }));
                        !sponsor_type_ok || !self.loyal_to(sponsor, printed_race)?
                    }
                };
                if illegal {
                    return Ok(Price::Illegal);
                }
            }
            return self.normal_price(seat, definition, base_cost * 2.0);
        }
        if !president_permission
            && definition.primary_type != CardType::Character
            && definition.race_restricted
            && printed_race.is_some_and(|race| race != seat.race && race != "Neutral")
            && !drakh_own
        {
            let mut enhancement_ok = false;
            if definition.primary_type == CardType::Enhancement {
                for sponsor in self.legal_sponsors(seat, Some("sponsor"))? {
                    if self.loyal_to(sponsor, printed_race)?
                        || self.enhancement_universal_race(sponsor)?
                    {
                        enhancement_ok = true;
                        break;
                    }
                }
            }
            if !enhancement_ok {
                return Ok(Price::Illegal);
            }
        }
        let mut cost = base_cost;
        if flag(enhancement.and_then(|e| e.sponsor_cost_from_host)) {
            let mut lowest: Option<i64> = None;
            for host in self.hand_copy_hosts(&seat.seat_id, &definition.id, host_id)? {
                if let Some(value) = self.def(host)?.printed_cost {
                    lowest = Some(lowest.map_or(value, |current| current.min(value)));
                }
            }
            match lowest {
                Some(value) => cost = value as f64,
                None => return Ok(Price::Illegal),
            }
        }
        if definition.primary_type == CardType::Enhancement {
            for source in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(source)
                    && self.behavior(source)?.is_some_and(|b| {
                        flag(
                            b.location
                                .as_ref()
                                .and_then(|l| l.halve_enhancement_sponsor_cost),
                        )
                    })
                    && self.location_cost_text_active(source)?
                {
                    cost = (cost / 2.0).ceil();
                    break;
                }
            }
        }
        if let Some(per) = fleet_behavior.and_then(|f| f.discount_per_inner_circle_species)
            && js::truthy_number(per.0)
        {
            let mut species: Vec<String> = Vec::new();
            for card in self.controlled_in(&seat.seat_id, ZoneName::InnerCircle) {
                let card_def = self.def(card)?;
                if card_def.primary_type == CardType::Character
                    && self.loyal_to(card, Some("Non-Aligned"))?
                {
                    for entry in &card_def.species {
                        if !species.contains(entry) {
                            species.push(entry.clone());
                        }
                    }
                }
            }
            cost -= (species.len() as f64 / per.0).floor();
        }
        if let Some(discount) =
            fleet_behavior.and_then(|f| f.sponsor_discount_per_controlled_trait.as_ref())
        {
            let wanted = discount.r#trait.to_lowercase();
            let mut count = 0.0;
            for card in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(card)
                    && self
                        .effective_bold_traits(card)?
                        .iter()
                        .any(|t| t.strip_suffix('.').unwrap_or(t).to_lowercase() == wanted)
                {
                    count += 1.0;
                }
            }
            cost -= discount.amount.0 * count;
        }
        let normal_by = character.and_then(|c| c.normal_sponsor_by.as_ref());
        let mut normal_permission = false;
        if let Some(normal_by) = normal_by {
            for source in self.legal_sponsors(seat, Some("sponsor"))? {
                if sponsor_id.is_some_and(|id| source.id != id) {
                    continue;
                }
                let normal_source = match normal_by {
                    CharacterBehaviorNormalSponsorBy::Literal(_) => {
                        Some(source.id.as_str()) == seat.ambassador_instance_id.as_deref()
                    }
                    CharacterBehaviorNormalSponsorBy::Object(spec) => self.has_character_trait(
                        Some(source),
                        self.def(source)?.as_ref(),
                        &spec.r#trait,
                    )?,
                };
                if normal_source {
                    normal_permission = true;
                    break;
                }
            }
        }
        if definition.primary_type == CardType::Character
            && printed_race
                .is_some_and(|race| race != "Neutral" && race != seat.race && race != "Psi Corps")
            && !drakh_own
            && !president_permission
            && !normal_permission
        {
            let mut babylon = false;
            if flag(character.and_then(|c| c.normal_sponsor_with_babylon_fleet)) {
                for source in controlled(&state.instances, &seat.seat_id) {
                    if self.in_play(source) && babylon5_fleet(self.def(source)?.as_ref()) {
                        babylon = true;
                        break;
                    }
                }
            }
            if !babylon {
                cost = base_cost * 2.0;
            }
        }
        if definition.primary_type == CardType::Character
            && definition.printed_abilities.leadership.unwrap_or(0) > 0
        {
            for group_card in controlled(&state.instances, &seat.seat_id) {
                if !matches!(group_card.zone, ZoneName::Support | ZoneName::InnerCircle)
                    || group_card.neutralized
                {
                    continue;
                }
                cost -= self
                    .behavior(group_card)?
                    .and_then(|b| {
                        b.group
                            .as_ref()
                            .and_then(|g| g.sponsor_discount_leadership_characters)
                    })
                    .map_or(0.0, |n| n.0);
            }
        }
        if let Some(mark) = character.and_then(|c| c.sponsor_discount_per_faction_mark) {
            let count: f64 = controlled(&state.instances, &seat.seat_id)
                .filter(|card| {
                    matches!(
                        card.zone,
                        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
                    )
                })
                .map(|card| card.marks.get(mark).unwrap_or(0) as f64)
                .sum();
            cost -= count;
        }
        if character.and_then(|c| c.sponsor_discount_own_unrest_race.as_deref())
            == Some(seat.race.as_str())
        {
            cost -= seat.unrest as f64;
        }
        let mut host_discount = 0.0;
        if enhancement
            .and_then(|e| e.attach_to.as_ref())
            .is_some_and(|attach| js_name(attach).as_deref() == Some("character"))
        {
            for host in self.hand_copy_hosts(&seat.seat_id, &definition.id, host_id)? {
                host_discount = js::max(
                    host_discount,
                    self.enhancement_host_discount(&seat.seat_id, host)?,
                );
            }
        }
        if let Some(spec) = enhancement.and_then(|e| e.named_host_sponsor_discount.as_ref())
            && let Some(source) = self.hand_copy(&seat.seat_id, &definition.id)?
        {
            for host in state.instances.values() {
                if host_id.is_none_or(|id| host.id == id)
                    && spec.names.contains(&self.def(host)?.name)
                    && self.enhancement_attachment_legal(source, host)?
                {
                    host_discount += spec.amount.0;
                    break;
                }
            }
        }
        let mut enhancement_saving = 0.0;
        let sponsor_character = match sponsor_id {
            None => true,
            Some(_) => match sponsor_card {
                Some(sponsor) => self.def(sponsor)?.primary_type == CardType::Character,
                None => false,
            },
        };
        if definition.primary_type == CardType::Enhancement && sponsor_character {
            for source in controlled(&state.instances, &seat.seat_id) {
                if !self.in_play(source) || self.host_text_blanked(source)? {
                    continue;
                }
                let spec = self.behavior(source)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.sponsor_enhancement_trait_discount.clone())
                });
                if let Some(spec) = spec
                    && definition.bold_traits.iter().any(|t| {
                        spec.traits
                            .iter()
                            .any(|wanted| t.to_lowercase().contains(&wanted.to_lowercase()))
                    })
                {
                    enhancement_saving += spec.amount.0;
                }
            }
        }
        let mut fleet_saving = 0.0;
        if let Some(discount) = character.and_then(|c| c.sponsor_fleet_discount.as_ref()) {
            let mut fleets = Vec::new();
            for card in controlled(&state.instances, &seat.seat_id) {
                if self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet {
                    fleets.push(card);
                }
            }
            let mut loyal = false;
            for card in &fleets {
                if self.loyal_to(card, Some(&discount.race))? {
                    loyal = true;
                    break;
                }
            }
            if loyal {
                let mut corps = false;
                if discount.forbid_psi_corps {
                    for card in &fleets {
                        if self.instance_psi_corps(card)? {
                            corps = true;
                            break;
                        }
                    }
                }
                if !corps {
                    fleet_saving = discount.amount.0;
                }
            }
        }
        let mut court_saving = 0.0;
        if let Some(court) = character.and_then(|c| c.sponsor_by_race_trait_discount.as_ref()) {
            let subject = state.instances.values().find(|card| {
                card.definition_id == definition.id && card.controller_seat == seat.seat_id
            });
            if let Some(subject) = subject {
                for source in self.sponsorship_sponsors(seat, subject)? {
                    if sponsor_id.is_none_or(|id| source.id == id)
                        && self.loyal_to(source, Some(&court.race))?
                        && self.has_character_trait(
                            Some(source),
                            self.def(source)?.as_ref(),
                            &court.r#trait,
                        )?
                    {
                        court_saving = court.amount.0;
                        break;
                    }
                }
            }
        }
        if let Some(draal) = sponsor_card
            && !self.host_text_blanked(draal)?
            && self.behavior(draal)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.foreign_action == Some(CharacterBehaviorForeignAction::Draal)
                })
            })
            && self.is_zathras(definition)
        {
            cost -= 2.0;
        }
        let named_discount = match sponsor_id {
            Some(_) => match sponsor_card {
                Some(sponsor) => self.named_sponsor_discount(sponsor, definition)?,
                None => 0.0,
            },
            None => {
                let mut best = 0.0;
                for source in self.controlled_in(&seat.seat_id, ZoneName::InnerCircle) {
                    best = js::max(best, self.named_sponsor_discount(source, definition)?);
                }
                best
            }
        };
        let mut wife_discount = 0.0;
        if let Some(discount) = group.and_then(|g| g.sponsor_by_trait_discount.as_ref()) {
            let matching = |source: &CardInstance| -> EngineResult<bool> {
                Ok(source.zone == ZoneName::InnerCircle
                    && !source.rotated
                    && !source.neutralized
                    && source.neutralized_at_turn != Some(state.turn)
                    && self.has_character_trait(
                        Some(source),
                        self.def(source)?.as_ref(),
                        &discount.r#trait,
                    )?)
            };
            let found = match sponsor_id {
                Some(_) => match sponsor_card {
                    Some(sponsor) => matching(sponsor)?,
                    None => false,
                },
                None => {
                    let mut any = false;
                    for source in controlled(&state.instances, &seat.seat_id) {
                        if matching(source)? {
                            any = true;
                            break;
                        }
                    }
                    any
                }
            };
            if found {
                wife_discount = discount.amount.0;
            }
        }
        Ok(Price::Cost(non_negative(
            cost + self.faction_cost_delta(seat, definition, false, None, None)?
                + self.shadow_card_surcharge(seat, definition)?
                - host_discount
                - named_discount
                - wife_discount
                - court_saving
                - fleet_saving
                - enhancement_saving
                - self.working_sponsor_discount(seat, definition, sponsor_id)?,
        )))
    }

    /// A copy of the definition with another printed race (`{ ...definition, printedRace }`).
    pub(crate) fn with_printed_race<'d>(
        definition: &'d CardDefinition,
        race: &str,
    ) -> Cow<'d, CardDefinition> {
        let mut copy = definition.clone();
        copy.printed_race = Some(race.to_owned());
        Cow::Owned(copy)
    }
}
