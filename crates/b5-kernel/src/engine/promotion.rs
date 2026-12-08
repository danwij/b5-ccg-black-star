//! Promotion legality and price (gameplay spine, milestone 4): `canPromote` with its
//! restrictions and permissions, `promotionCost`, and the character action quote it pays under.

use std::collections::HashSet;

use super::{
    CharacterPaymentContext, Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
    payments::PaymentHooks,
    sponsor_sources::AftermathFlag,
};
use crate::model::{
    AftermathBehaviorConflictControl, AgendaBehaviorAgendaRoundPolicy, CardDefinition,
    CardInstance, CardInstanceAlternatePrice, CardInstanceSponsorActionMode, CardType,
    EnhancementOrContingencyOrAftermath, FactionState, MarkName, ResponseCardPolicy,
    SponsorOrPromote, ZoneName, js,
};

impl Engine {
    // ts: Engine.entryPromotionAction, start and finish of Delenn's installment.
    pub(super) fn delenn_entry_promotion(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let stale = || EngineError::Rejected("That delayed promotion changed.".to_owned());
        if !self.delenn_entry_promotion_options(actor)?.iter().any(|entry| {
            entry.get("id").and_then(serde_json::Value::as_str) == Some(option)
        }) {
            return Err(stale());
        }
        if let Some(rest) = option.strip_prefix("entry-promotion:rumor:") {
            let parts: Vec<_> = rest.split(':').collect();
            let [group_id, _, target_id, _] = parts.as_slice() else { return Err(stale()); };
            let (group_id, target_id) = ((*group_id).to_owned(), (*target_id).to_owned());
            let version = self.def(self.instance(&target_id)?)?.name.clone();
            let cost = 1.0 + self.agenda_round_fee(actor)?;
            if let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.rotate_for_cost(&group_id, actor)?;
            self.begin_card_action(&group_id, "entry-promotion-rumor")?;
            let target = self.instance_mut(&target_id)?;
            target.converted_card_type = Some(EnhancementOrContingencyOrAftermath::Enhancement);
            target.converted_subtypes = Some(vec!["Group".to_owned()]);
            let before = self.context.entry_promotion_rumor_entering.replace(target_id.clone());
            let entered = self.enter_play_by(&target_id, ZoneName::Support, actor, actor,
                super::entry::EntryMethod::PutIntoPlay);
            self.context.entry_promotion_rumor_entering = before;
            entered?;
            let group_generation = self.instance(&group_id)?.entry_generation;
            let target = self.instance_mut(&target_id)?;
            target.attached_to = Some(group_id.clone());
            target.entry_promotion_rumor = Some(Box::new(crate::model::CardInstanceEntryPromotionRumor {
                generation: target.entry_generation, group_generation, version,
            }));
            self.log("public", &format!("{} enhances {}.", self.def(self.instance(&target_id)?)?.name,
                self.def(self.instance(&group_id)?)?.name), None)?;
        } else if let Some(id) = option.strip_prefix("entry-promotion:finish:") {
            let (index, due) = self.state.entry_promotion_installments.iter().flatten()
                .enumerate().find(|(_, due)| due.id == id).ok_or_else(stale)?;
            let target = due.target_id.clone();
            let cost = due.remaining as f64 + self.agenda_round_fee(actor)?;
            if let Some(error) = self.pay_development_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.state.entry_promotion_installments.get_or_insert_default().remove(index);
            self.move_zone(&target, ZoneName::InnerCircle)?;
            self.log("public", &format!("{} completes the promotion of {}.",
                self.name(actor), self.def(self.instance(&target)?)?.name), None)?;
        } else {
            let parts: Vec<_> = option.strip_prefix("entry-promotion:start:")
                .ok_or_else(stale)?.split(':').collect();
            let [source_id, _, sponsor, _, target_id, _] = parts.as_slice() else { return Err(stale()); };
            let seat = super::helpers::faction(&self.state, actor)?;
            let target = self.instance(target_id)?;
            let generation = target.entry_generation;
            let source_name = self.def(self.instance(source_id)?)?.name.clone();
            let total = self.calculate_promotion_cost(
                seat, target, Some(*sponsor), self.context.agenda_round_forging_pricing,
            )?;
            let first = (total / 2.0).ceil();
            let remaining = super::helpers::safe_integer(total - first, "promotion installment")?;
            let card_action_id = self.begin_card_action(sponsor, "entry-promotion")?;
            if let Some(error) = self.pay_influence(actor, first)? {
                return Err(EngineError::Rejected(error));
            }
            self.rotate_for_cost(sponsor, actor)?;
            let id = format!("installment-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let due = crate::model::EntryPromotionInstallments {
                id, actor: actor.to_owned(), target_id: (*target_id).to_owned(),
                generation, due: self.state.turn + 1, remaining, card_action_id,
            };
            self.state.entry_promotion_installments.get_or_insert_default().push(due);
            self.log("public", &format!("{source_name} arranges a promotion for next turn."), None)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    fn free_corporate_promotion_legal(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(source.zone == ZoneName::Support && self.in_play(source)
            && !source.rotated && !source.neutralized && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|spec| {
                    spec.free_promotion_on_corporate_neutralization == Some(true)
                })
            })
            && (!self.promotion_restriction(source)? || self.promotion_permission(source)?)
            && self.payment_spendable(super::helpers::faction(&self.state, &source.controller_seat)?)?
                >= self.agenda_round_fee(&source.controller_seat)?)
    }

    pub(crate) fn corporate_promotion_reactions(
        &self, trigger: &CardInstance,
    ) -> EngineResult<Vec<crate::model::PromotionReactions>> {
        let mut reactions = Vec::new();
        for source in controlled(&self.state.instances, &trigger.controller_seat) {
            if source.id != trigger.id && self.free_corporate_promotion_legal(source)? {
                reactions.push(crate::model::PromotionReactions {
                    source_id: source.id.clone(),
                    generation: source.entry_generation,
                    actor: source.controller_seat.clone(),
                    trigger_id: trigger.id.clone(),
                    trigger_generation: trigger.entry_generation,
                });
            }
        }
        Ok(reactions)
    }

    pub(crate) fn prompt_corporate_promotion(&mut self) -> EngineResult<bool> {
        use serde_json::{Map, json};
        while let Some(reaction) = self.state.promotion_reactions.as_ref()
            .and_then(|queue| queue.first()).cloned()
        {
            if let Some(source) = self.state.instances.get(&reaction.source_id)
                && source.entry_generation == reaction.generation
                && source.controller_seat == reaction.actor
                && self.free_corporate_promotion_legal(source)?
            {
                let definition = self.def(source)?;
                let name = definition.name.as_str();
                let partial = json!({
                    "chooserSeat":reaction.actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":format!("Promote {name} for free?"),
                    "publicPrompt":format!("{} may promote a Corporate character.",self.name(&reaction.actor)),
                    "options":[{"id":"decline","label":"Do not promote"},{"id":"promote","label":format!("Promote {name} for free")}],
                    "min":1,"max":1,
                });
                let resume = Map::from_iter([
                    ("flow".to_owned(),json!("corporate-promotion")),
                    ("sourceId".to_owned(),json!(reaction.source_id)),
                    ("generation".to_owned(),json!(reaction.generation)),
                ]);
                let choice = self.choice(partial, resume)?;
                self.state.promotion_reaction_resume = Some(crate::model::Pending {
                    pending: self.state.pending.take(),
                });
                self.prompt(choice);
                return Ok(true);
            }
            if let Some(queue) = self.state.promotion_reactions.as_mut() {
                queue.remove(0);
            }
        }
        Ok(false)
    }

    pub(crate) fn finish_corporate_promotion(
        &mut self, actor: &str, choice: &crate::model::PendingChoice, option: &str,
    ) -> EngineResult<()> {
        use serde_json::Value;
        let rejected = |message: &'static str| EngineError::Rejected(message.to_owned());
        let reaction = self.state.promotion_reactions.as_ref()
            .and_then(|queue| queue.first()).cloned()
            .filter(|reaction| reaction.actor == actor
                && Some(reaction.source_id.as_str()) == choice.resume.get("sourceId").and_then(Value::as_str)
                && Some(reaction.generation) == choice.resume.get("generation").and_then(Value::as_i64))
            .ok_or_else(|| rejected("That promotion offer changed."))?;
        if option == "promote" {
            let source = self.instance(&reaction.source_id)?;
            if source.entry_generation != reaction.generation || source.controller_seat != actor
                || !self.free_corporate_promotion_legal(source)?
            {
                return Err(rejected("That free promotion is no longer legal."));
            }
            let fee = self.agenda_round_fee(actor)?;
            if let Some(error) = self.pay_influence(actor, fee)? {
                return Err(EngineError::Rejected(error));
            }
            self.move_zone(&reaction.source_id, ZoneName::InnerCircle)?;
            self.instance_mut(&reaction.source_id)?.face_down = false;
            self.check_neutralization(&reaction.source_id)?;
        }
        if let Some(queue) = self.state.promotion_reactions.as_mut() {
            queue.remove(0);
        }
        self.state.pending = self.state.promotion_reaction_resume.take().and_then(|resume| resume.pending);
        Ok(())
    }

    // ts: Engine.canPromote
    pub(crate) fn can_promote(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        requirements_only: bool,
    ) -> EngineResult<bool> {
        if card.zone != ZoneName::Support {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if (definition.primary_type != CardType::Character
            && (self.response_kind(Some(card))? != Some(ResponseCardPolicy::GreyCouncil)
                || self.host_text_blanked(card)?))
            || definition.printed_cost.is_none()
            || definition.undefined_influence_cost.unwrap_or(false)
        {
            return Ok(false);
        }
        if card.neutralized || card.rotated {
            return Ok(false);
        }
        if let Some(CardInstanceAlternatePrice::Disaffected(price)) = &card.alternate_price
            && !self
                .legal_sponsors(seat, Some("promote"))?
                .iter()
                .any(|source| source.id == price.source_id)
        {
            return Ok(false);
        }
        if self.promotion_restriction(card)? && !self.promotion_permission(card)? {
            return Ok(false);
        }
        if requirements_only {
            return Ok(true);
        }
        let savings = self.optional_sponsor_savings(seat, card, SponsorOrPromote::Promote)?;
        let fee = self.agenda_round_fee(&seat.seat_id)?;
        if self.context.native_character_selection.is_none()
            && self
                .active_agenda(seat)?
                .is_some_and(|agenda| agenda.character_entry_without_rotation == Some(true))
            && self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?
                >= js::max(fee, self.promotion_cost(seat, card, None)? - savings)
        {
            return Ok(true);
        }
        for source in self.legal_sponsors(seat, Some("promote"))? {
            if self.promotion_affordable(seat, card, source, fee, savings)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The test `canPromote` runs for one sponsor under `withCharacterActionQuote`.
    fn promotion_affordable(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        source: &CardInstance,
        fee: f64,
        savings: f64,
    ) -> EngineResult<bool> {
        // ts: Engine.withCharacterActionQuote. The quote makes the sponsor the paying character:
        // its chips and credit row, and the quoting seat as the native actor. A credit row is
        // keyed by the quote, which is not translated.
        if self
            .state
            .character_payments
            .iter()
            .flatten()
            .any(|row| row.card_id == source.id)
        {
            return Err(EngineError::Unsupported(
                "canPromote: a character credit row",
            ));
        }
        let context = CharacterPaymentContext {
            actor: seat.seat_id.clone(),
            card_id: source.id.clone(),
            generation: source.entry_generation,
            key: String::new(),
        };
        let hooks = self.final_payment_hooks_quoting(&seat.seat_id);
        let rotation = if self
            .agenda_round_sources(
                AgendaBehaviorAgendaRoundPolicy::Mobilization,
                Some(&seat.seat_id),
            )?
            .is_empty()
        {
            self.host_rotate_influence_cost(source)?
        } else {
            0.0
        };
        let spendable = self.payment_development_spendable(seat, &hooks, Some(&context))?;
        let cost = self.promotion_cost(seat, card, Some(&source.id))?;
        Ok(spendable >= js::max(fee, cost - savings) + rotation)
    }

    // ts: Engine.paymentDevelopmentSpendable
    pub(crate) fn payment_development_spendable(
        &self,
        seat: &FactionState,
        hooks: &PaymentHooks,
        context: Option<&CharacterPaymentContext>,
    ) -> EngineResult<f64> {
        let context = context.or(self.context.character_payment_context.as_ref());
        let capacity = self.payment_capacity(seat, hooks, context, true)?;
        let capacity = self.copied_application_capacity(seat, capacity)?;
        Ok(js::max(0.0, capacity - self.payment_reserved(seat)))
    }

    // ts: Engine.promotionCost
    pub(crate) fn promotion_cost(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let forging = self.context.agenda_round_forging_pricing;
        Ok(
            self.calculate_promotion_cost(seat, card, sponsor_id, forging)?
                + self.agenda_round_fee(&seat.seat_id)?,
        )
    }

    // ts: Engine.calculatePromotionCost
    /// `forging_pricing` is the engine's `agendaRoundForgingPricing` while the Forging price is
    /// compared with the regular one.
    pub(super) fn calculate_promotion_cost(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        sponsor_id: Option<&str>,
        forging_pricing: bool,
    ) -> EngineResult<f64> {
        match &card.alternate_price {
            Some(CardInstanceAlternatePrice::Disaffected(_)) => {
                return if self.mobilization_gather(&seat.seat_id)?
                    && self.disaffected_price_valid(seat, card)?
                {
                    self.loyalty_substituted_cost(seat, self.def(card)?.as_ref(), true)
                } else {
                    Ok(f64::INFINITY)
                };
            }
            Some(CardInstanceAlternatePrice::FixedPromotion(_)) => {
                let fixed = self.behavior(card)?.and_then(|b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.fixed_promotion_with_psi_cop_ambassador)
                });
                return Ok(match fixed {
                    Some(amount) if self.fixed_promotion_eligible(seat, card)? => amount.0,
                    _ => f64::INFINITY,
                });
            }
            None => {}
        }
        let definition = self.def(card)?;
        if !forging_pricing && self.promotion_forging_race(&seat.seat_id, &definition, card)? {
            let regular = self.calculate_promotion_cost(seat, card, sponsor_id, true)?;
            let race = self.race(card)?;
            let forged = definition.printed_cost.unwrap_or(0) as f64
                + self.inner_circle_count(&seat.seat_id) as f64
                + js::max(
                    0.0,
                    self.faction_cost_delta(
                        seat,
                        &definition,
                        true,
                        Some(race.as_deref()),
                        Some(card),
                    )?,
                );
            return Ok(js::min(regular, forged));
        }
        let base = definition.printed_cost.unwrap_or(0) as f64;
        let race = self.race(card)?;
        let doubled = js::truthy_str(race.as_deref())
            && !self.loyal_to(card, Some("Neutral"))?
            && !self.loyal_to(card, Some(&seat.race))?
            && !(self.loyal_to(card, Some("Drakh"))? && seat.drakh);
        let mut cost =
            if doubled { base * 2.0 } else { base } + self.inner_circle_count(&seat.seat_id) as f64;
        cost -= self.promotion_text_discount(seat, card)?;
        cost -= self.promotion_ignored_inner_circle(seat, card)? as f64;
        for attached in self.reader().attached_cards(&card.id) {
            if attached.neutralized
                || !matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            cost -= self
                .behavior(attached)?
                .and_then(|b| b.aftermath.as_ref().and_then(|a| a.host_promote_discount))
                .map_or(0.0, |amount| amount.0);
        }
        let corps = self.corps_promotion_saving(seat, card, &definition, sponsor_id)?;
        let delta =
            self.faction_cost_delta(seat, &definition, true, Some(race.as_deref()), Some(card))?;
        Ok(js::max(
            0.0,
            cost + delta
                - self.next_sponsor_discount(&seat.seat_id)?
                - corps
                - self.promotion_fleet_saving(&seat.seat_id, card)?
                - self.applied_sponsorship_discount(
                    seat,
                    &definition,
                    Some(card),
                    sponsor_id,
                    true,
                )?,
        ))
    }

    fn inner_circle_count(&self, actor: &str) -> usize {
        controlled(&self.state.instances, actor)
            .filter(|card| card.zone == ZoneName::InnerCircle)
            .count()
    }

    // ts: Engine.agendaRoundForgingRace, with an instance
    fn promotion_forging_race(
        &self,
        actor: &str,
        definition: &CardDefinition,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        if definition.primary_type != CardType::Character {
            return Ok(false);
        }
        for source in
            self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Forging, Some(actor))?
        {
            let races = source
                .agenda_round_data
                .as_ref()
                .and_then(|data| data.races.as_deref());
            for race in races.unwrap_or_default() {
                if self.loyal_to(card, Some(race))? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// The card's own Vorlon mark, racial location and named attachment discounts.
    fn promotion_text_discount(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<f64> {
        if self.host_text_blanked(card)? {
            return Ok(0.0);
        }
        let behavior = self.behavior(card)?;
        let Some(character) = behavior.as_ref().and_then(|b| b.character.as_ref()) else {
            return Ok(0.0);
        };
        let mut discount = 0.0;
        if character.promote_discount_per_vorlon_mark == Some(true) {
            discount += self.faction_mark_total(seat, MarkName::Vorlon)?;
        }
        if let Some(rule) = &character.promotion_discount_with_racial_location {
            for source in controlled(&self.state.instances, &seat.seat_id) {
                if self.in_play(source)
                    && self.def(source)?.primary_type == CardType::Location
                    && self.loyal_to(source, Some(&rule.race))?
                    && (!rule.non_homeworld || !self.is_homeworld(source)?)
                {
                    discount += rule.amount.0;
                    break;
                }
            }
        }
        if let Some(rule) = &character.promotion_discount_with_named_attachment {
            for source in self.reader().attached_cards(&card.id) {
                if self.in_play(source) && self.def(source)?.name == rule.name {
                    discount += rule.amount.0;
                    break;
                }
            }
        }
        Ok(discount)
    }

    /// The Inner Circle cards whose seat in the circle costs nothing for this promotion.
    fn promotion_ignored_inner_circle(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<usize> {
        let has = |engine: &Self, entry: &CardInstance, wanted: &str| -> EngineResult<bool> {
            let wanted = wanted.to_lowercase();
            Ok(engine
                .effective_bold_traits(entry)?
                .iter()
                .any(|t| t.to_lowercase().contains(&wanted)))
        };
        let mut traits: Vec<String> = Vec::new();
        for source in controlled(&self.state.instances, &seat.seat_id) {
            if !self.in_play(source) || source.neutralized {
                continue;
            }
            let Some(wanted) = self
                .behavior(source)?
                .and_then(|b| {
                    b.group
                        .as_ref()?
                        .promotion_ignore_inner_circle_trait
                        .clone()
                })
                .filter(|wanted| !wanted.is_empty())
            else {
                continue;
            };
            if !self.host_text_blanked(source)? && !traits.contains(&wanted) {
                traits.push(wanted);
            }
        }
        let mut ignored: HashSet<&str> = HashSet::new();
        for policy in self.reader().active_agenda_policies(&seat.seat_id)? {
            let Some(wanted) = policy
                .promotion_ignore_all_inner_circle_trait
                .as_deref()
                .filter(|wanted| !wanted.is_empty())
            else {
                continue;
            };
            for entry in controlled(&self.state.instances, &seat.seat_id) {
                if entry.zone == ZoneName::InnerCircle && has(self, entry, wanted)? {
                    ignored.insert(entry.id.as_str());
                }
            }
        }
        for wanted in &traits {
            if !has(self, card, wanted)? {
                continue;
            }
            for other in controlled(&self.state.instances, &seat.seat_id) {
                if other.zone == ZoneName::InnerCircle
                    && other.id != card.id
                    && has(self, other, wanted)?
                {
                    ignored.insert(other.id.as_str());
                }
            }
        }
        Ok(ignored.len())
    }

    /// The discount a Psi Corps character gets from a Corps sponsor, per Inner Circle Psi Cop.
    fn corps_promotion_saving(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        definition: &CardDefinition,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        if !self.has_character_trait(Some(card), definition, "Psi Corps")? {
            return Ok(0.0);
        }
        let candidates: Vec<&CardInstance> =
            if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::AffirmAlliance) {
                self.ambassador_card(seat).into_iter().collect()
            } else if let Some(id) = sponsor_id.filter(|id| !id.is_empty()) {
                self.state.instances.get(id).into_iter().collect()
            } else {
                self.legal_sponsors(seat, Some("promote"))?
            };
        let mut sponsored = false;
        for source in candidates {
            sponsored |= source.controller_seat == seat.seat_id
                && self.behavior(source)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.promote_corps_discount_per_inner_circle_psi_cop == Some(true)
                    })
                })
                && !self.host_text_blanked(source)?;
        }
        if !sponsored {
            return Ok(0.0);
        }
        let mut cops = 0.0;
        for entry in controlled(&self.state.instances, &seat.seat_id) {
            if entry.zone == ZoneName::InnerCircle
                && self.has_character_trait(Some(entry), self.def(entry)?.as_ref(), "Psi Cop")?
            {
                cops += 1.0;
            }
        }
        Ok(cops)
    }

    // ts: Engine.promotionFleetCandidates
    pub(crate) fn promotion_fleet_candidates(
        &self, actor: &str, card: &CardInstance,
    ) -> EngineResult<Vec<(&CardInstance, f64)>> {
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
        {
            return Ok(Vec::new());
        }
        let definition = self.def(card)?;
        let mut candidates = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            let Some(spec) = self.behavior(source)?.and_then(|b| {
                b.fleet
                    .as_ref()
                    .and_then(|f| f.promotion_rotation_discount.clone())
            }) else {
                continue;
            };
            if !self.in_play(source)
                || source.neutralized
                || source.rotated
                || source.neutralized_at_turn == Some(self.state.turn)
                || self.host_text_blanked(source)?
                || !self.can_rotate_card_for_cost(source)?
            {
                continue;
            }
            for wanted in &spec.traits {
                if self.has_character_trait(Some(card), &definition, wanted)? {
                    if source.definition_id != "owner:466" {
                        return Err(EngineError::Unsupported("promotionFleetCandidates"));
                    }
                    candidates.push((source,spec.amount.0));
                    break;
                }
            }
        }
        Ok(candidates)
    }

    // ts: Engine.promotionFleetSaving
    fn promotion_fleet_saving(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        let stale = card.promotion_fleet_choice.as_ref().is_some_and(|choice| {
            choice.turn.0 != self.state.turn as f64
                || choice.subject_generation.0 != card.entry_generation as f64
        });
        if stale {
            return Ok(0.0);
        }
        let options = self.promotion_fleet_candidates(actor, card)?;
        Ok(options.into_iter().filter(|(source,_)| {
            card.promotion_fleet_choice.as_ref().is_none_or(|choice|
                choice.id.as_deref() == Some(source.id.as_str())
                && choice.generation.is_some_and(|generation| generation.0 == source.entry_generation as f64))
        }).map(|(_,saving)| saving).fold(0.0, js::max))
    }

    // ts: Engine.fixedPromotionEligible
    fn fixed_promotion_eligible(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(CardInstanceAlternatePrice::FixedPromotion(price)) = &card.alternate_price else {
            return Ok(false);
        };
        if card.controller_seat != seat.seat_id
            || price.generation != card.entry_generation
            || self.host_text_blanked(card)?
            || !self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.fixed_promotion_with_psi_cop_ambassador.is_some())
            })
        {
            return Ok(false);
        }
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(false);
        };
        Ok(self.in_play(ambassador)
            && self.has_character_trait(
                Some(ambassador),
                self.def(ambassador)?.as_ref(),
                "Psi Cop",
            )?)
    }

    // ts: Engine.promotionRestriction
    pub(crate) fn promotion_restriction(&self, host: &CardInstance) -> EngineResult<bool> {
        self.promotion_restriction_allow_starting(host, false)
    }

    pub(crate) fn promotion_restriction_allow_starting(
        &self, host: &CardInstance, allow_starting: bool,
    ) -> EngineResult<bool> {
        Ok(self.loyalty_bid_for(host).is_none()
            && (self.loyalty_promotion_blocked(host)
                || self.actual_promotion_restriction(host, allow_starting)?))
    }

    // ts: Engine.actualPromotionRestriction
    pub(crate) fn actual_promotion_restriction(&self, host: &CardInstance, allow_starting: bool) -> EngineResult<bool> {
        if self.alien_promotion_blocked(host)?
            || host.asylum_exile == Some(true)
            || self.take_over_blocks(&host.id)?
        {
            return Ok(true);
        }
        if !self.host_text_blanked(host)?
            && self.behavior(host)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.cannot_promote == Some(true) || c.cannot_inner_circle == Some(true)
                })
            })
        {
            return Ok(true);
        }
        let definition = self.def(host)?;
        Ok((!allow_starting && definition.starting_ambassador
            && definition.printed_race.as_deref() != Some("Non-Aligned")
            && host.zone == ZoneName::Support)
            || self.host_has_aftermath_flag(host, AftermathFlag::HostCannotPromote)?)
    }

    // ts: Engine.promotionPermission
    pub(crate) fn promotion_permission(&self, host: &CardInstance) -> EngineResult<bool> {
        if self.loyalty_bid_for(host).is_none() && self.loyalty_promotion_blocked(host) {
            return Ok(false);
        }
        self.actual_promotion_permission(host)
    }

    // ts: Engine.actualPromotionPermission
    pub(crate) fn actual_promotion_permission(&self, host: &CardInstance) -> EngineResult<bool> {
        if self.alien_promotion_blocked(host)? || host.asylum_exile == Some(true) {
            return Ok(false);
        }
        // ts: Engine.liveHostEnhancements
        for source in self.reader().attached_cards(&host.id) {
            if source.attached_to.as_deref() == Some(host.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_may_promote == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.loyaltyBidFor
    /// The open loyalty contest the card's promotion would bid in.
    pub(crate) fn loyalty_bid_for(&self, card: &CardInstance) -> Option<&str> {
        let marker = card.loyalty_pending_bid.as_ref()?;
        if marker.generation != card.entry_generation
            || marker.actor != card.controller_seat
            || marker.turn != self.state.turn
        {
            return None;
        }
        self.state
            .loyalty_contests
            .iter()
            .flatten()
            .find(|contest| {
                contest.id == marker.contest_id
                    && !contest.settled.unwrap_or(false)
                    && contest.due_turn == self.state.turn
                    && contest.bids.get(&marker.actor).is_none()
            })
            .map(|contest| contest.id.as_str())
    }

    // ts: Engine.loyaltyPromotionBlocked
    fn loyalty_promotion_blocked(&self, card: &CardInstance) -> bool {
        self.state.loyalty_contests.iter().flatten().any(|contest| {
            !contest.settled.unwrap_or(false)
                && self.state.turn <= contest.due_turn
                && contest
                    .entries
                    .iter()
                    .any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
        })
    }

    // ts: Engine.alienPromotionBlocked, with Engine.controlConverted("alien")
    pub(super) fn alien_promotion_blocked(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Character {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            let alien = self.behavior(source)?.is_some_and(|b| {
                b.aftermath.as_ref().is_some_and(|a| {
                    a.conflict_control == Some(AftermathBehaviorConflictControl::Alien)
                })
            });
            if !alien
                || !self.in_play(source)
                || source.face_down
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let aftermath = match source.converted_card_type {
                Some(kind) => kind == EnhancementOrContingencyOrAftermath::Aftermath,
                None => self.def(source)?.primary_type == CardType::Aftermath,
            };
            if aftermath
                && source.enhanced_faction_seat.as_deref() == Some(card.controller_seat.as_str())
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
