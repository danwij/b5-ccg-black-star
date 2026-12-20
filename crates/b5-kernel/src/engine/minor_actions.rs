//! The smaller Action Round answers (gameplay spine, milestone 26): assisting, healing,
//! promotion, the faction action duty, contingency placement and its reveal, and the agenda
//! reveal. Card-specific branches are guarded as elsewhere in the spine.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal, safe_integer},
    sponsor_costs::js_name,
};
use crate::model::{
    CardActionRecordAssistance, CardActionRecordAssistanceMode, CardInstance,
    CardInstancePromotionFleetChoice, CardInstanceSponsorActionMode, CardType,
    CommitmentRole, ConflictState, ConflictStateStatus, ContingencyBehavior,
    ContingencyBehaviorResolutionEffect, NativeCharacterActionKind, PhaseName,
    PremonitionReplaysResumeStackType, SponsorOrPromote, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn yes(value: Option<bool>) -> bool {
    value == Some(true)
}

impl Engine {
    /// The checks `resolveActionNative` runs before an answer other than passing.
    pub(crate) fn action_answer_preamble(
        &mut self,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        self.activate_participation_bans(actor)?;
        if self.action_option_banned(option)? {
            return rejected("That canceled action cannot be repeated this turn.");
        }
        if !self.context.mercenary_answer && self.bogged_down(actor) {
            return rejected("You can only pass for the rest of this turn (Bogged Down).");
        }
        Ok(())
    }

    // ts: Engine.assist
    pub(crate) fn assist(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let source_id = parts.next().unwrap_or_default().to_owned();
        let mode = parts.next();
        let target_id = parts.next().filter(|id| !id.is_empty());
        let generation = parts.next();
        let seat = faction(&self.state, actor)?;
        let source = self.state.instances.get(&source_id);
        let target = match target_id {
            Some(id) => self.state.instances.get(id),
            None => self.ambassador_card(seat),
        };
        let mode = match mode {
            Some("abilities") => Some(CardActionRecordAssistanceMode::Abilities),
            Some("discount") => Some(CardActionRecordAssistanceMode::Discount),
            _ => None,
        };
        let (Some(source), Some(target), Some(mode)) = (source, target, mode) else {
            return rejected("That assistant action is not legal.");
        };
        if !self
            .assistable_targets(actor, source)?
            .iter()
            .any(|card| card.id == target.id)
            || target_id.is_some()
                && generation.and_then(|text| text.parse::<i64>().ok())
                    != Some(target.entry_generation)
        {
            return rejected("That assistant action is not legal.");
        }
        let target_id = target.id.clone();
        let target_generation = target.entry_generation;
        let controller = source.controller_seat.clone();
        self.rotate_for_cost(&source_id, &controller)?;
        let action_id = self.begin_card_action(&source_id, "assist")?;
        if let Some(action) = self
            .state
            .source_actions
            .iter_mut()
            .flatten()
            .find(|action| action.id == action_id)
        {
            action.assistance = Some(CardActionRecordAssistance {
                ambassador_id: target_id.clone(),
                generation: target_generation,
                seat_id: actor.to_owned(),
                mode,
            });
        }
        let source = self.instance(&source_id)?;
        let dedicated = safe_integer(self.assistant_improvement(source)?, "an assistant bonus")?;
        let printed_extra = if self.host_text_blanked(source)? {
            0.0
        } else {
            self.behavior(source)?
                .and_then(|b| b.character.as_ref()?.assistant_extra)
                .map_or(0.0, |extra| extra.0)
        };
        let printed_extra = safe_integer(printed_extra, "an assistant extra")?;
        if mode == CardActionRecordAssistanceMode::Discount {
            let any = self.non_aligned_assistant(actor, source)?
                && self.species_ambassador(self.instance(&target_id)?)?;
            let mut grant = json!({
                "ambassadorId": target_id,
                "generation": target_generation,
                "turn": self.state.turn,
                "amount": dedicated,
                "printedExtra": printed_extra,
                "actionId": action_id,
            });
            if any && let Some(fields) = grant.as_object_mut() {
                fields.insert("anySponsor".to_owned(), Value::Bool(true));
            }
            let grant = literal(grant)?;
            let index = self.seat_index(actor)?;
            super::helpers::at_mut(&mut self.state.factions, index, "factions")?
                .assistant_discounts
                .get_or_insert_default()
                .push(grant);
        } else {
            let (printed_bonus, amounts) = self.assistant_boost_amounts(source)?;
            let spec = literal(json!({
                "assistant": true,
                "assistantPrintedBonus": printed_bonus,
                "assistantPrintedExtra": printed_extra,
                "kind": "all",
                "amount": dedicated,
                "abilityAmounts": amounts,
                "whileRotated": true,
            }))?;
            let previous = self.context.current_source_action_id.replace(action_id);
            let started = self.start_sustained_boost(actor, &source_id, &spec, Some(&target_id));
            self.context.current_source_action_id = previous;
            started?;
        }
        let mode = js_name(&mode).ok_or(EngineError::Invariant("an assistance mode"))?;
        let summary = format!(
            "{} assists {} ({mode}).",
            self.def(self.instance(&source_id)?)?.name,
            self.def(self.instance(&target_id)?)?.name
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.heal
    /// A character heals as its own action.
    pub(crate) fn heal(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        if let Some(card) = self.state.instances.get(instance_id)
            && self.def(card)?.primary_type == CardType::Character
            && !self
                .context
                .native_character_actor
                .as_ref()
                .is_some_and(|performer| {
                    performer.id == card.id
                        && performer.generation == card.entry_generation
                        && performer.kind == NativeCharacterActionKind::Heal
                })
        {
            let performer = super::NativeOffer {
                actor: actor.to_owned(),
                id: card.id.clone(),
                generation: card.entry_generation,
                kind: NativeCharacterActionKind::Heal,
                conflict_id: None,
                payment_key: None,
            };
            return self.with_native_character_actor(performer, None, |engine| {
                engine.heal(actor, instance_id)
            });
        }
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That healing is not legal.");
        };
        if !self.can_heal(card)? || !self.character_action_authority(actor, card)? {
            return rejected("That healing is not legal.");
        }
        let floor = self.normal_damage_floor(card)?;
        let amount = if card.neutralized && card.severe_damage > 0 {
            1.0
        } else {
            js::max(0.0, card.normal_damage as f64 - floor)
        };
        let cost = self.healing_influence_cost(card, amount)?;
        // ts: Engine.payHealingInfluence pays from characterActionSeat.
        let controller = self.character_action_seat(card)?.to_owned();
        if js::truthy_number(cost)
            && let Some(error) = self.pay_influence(&controller, cost)?
        {
            return rejected(error);
        }
        self.rotate_for_cost(instance_id, actor)?;
        self.begin_card_action(instance_id, "heal")?;
        let floor = safe_integer(
            self.normal_damage_floor(self.instance(instance_id)?)?,
            "a normal damage floor",
        )?;
        let card = self.instance_mut(instance_id)?;
        let outcome = if !card.neutralized {
            let removed = card.normal_damage - floor;
            card.normal_damage = floor;
            if removed > 0 { format!(": {removed} damage removed") } else { String::new() }
        } else if card.severe_damage > 0 {
            card.severe_damage -= 1;
            format!(": 1 severe damage removed, {} left, still neutralized", card.severe_damage)
        } else {
            card.neutralized = false;
            card.face_down = false;
            card.normal_damage = floor;
            card.location_character_healing_generation = None;
            card.location_healing_grants = None;
            ": recovers from neutralization".to_owned()
        };
        self.reconcile_recovery_constraints()?;
        let index = self.seat_index(actor)?;
        super::helpers::at_mut(&mut self.state.factions, index, "factions")?
            .heal_rotations
            .push(instance_id.to_owned());
        let summary = format!(
            "{} heals {}{outcome}.",
            self.name(actor),
            self.def(self.instance(instance_id)?)?.name
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginPromote
    pub(crate) fn begin_promote(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        self.state.acolyte_uses = None;
        let seat = faction(&self.state, actor)?;
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That promotion is not legal.");
        };
        if !self.can_promote(seat, card, false)? {
            return rejected("That promotion is not legal.");
        }
        let hooks = self.final_payment_hooks();
        let mut sponsors = Vec::new();
        for source in self.legal_sponsors(seat, Some("promote"))? {
            let spendable = self.payment_development_spendable(seat, &hooks, None)?;
            let cost = self.promotion_cost(seat, card, Some(&source.id))?;
            let savings = self.optional_sponsor_savings(seat, card, SponsorOrPromote::Promote)?;
            if spendable >= js::max(0.0, cost - savings) {
                sponsors.push((source, cost));
            }
        }
        if let Some(crate::model::CardInstanceAlternatePrice::Disaffected(price)) =
            &card.alternate_price
        {
            let source = price.source_id.clone();
            if !self.disaffected_price_valid(seat, card)?
                || !self
                    .legal_sponsors(seat, Some("promote"))?
                    .iter()
                    .any(|entry| entry.id == source)
            {
                return rejected("The Disaffected sponsor is not ready to promote.");
            }
            return self.finish_promote(actor, instance_id, &source);
        }
        if self
            .active_agenda(seat)?
            .is_some_and(|agenda| agenda.character_entry_without_rotation == Some(true))
        {
            return self.finish_promote(actor, instance_id, "faction");
        }
        if let [(only, _)] = sponsors.as_slice() {
            let only = only.id.clone();
            return self.finish_promote(actor, instance_id, &only);
        }
        let mut options = Vec::new();
        let mut generations = Map::new();
        for (source, cost) in sponsors {
            let cost = safe_integer(cost, "a promotion cost")?;
            options.push(json!({
                "id": source.id,
                "label": format!("{}: {cost} influence", self.def(source)?.name),
            }));
            generations.insert(source.id.clone(), json!(source.entry_generation));
        }
        if card.alternate_price.is_some() {
            options.insert(0, super::sponsor_command::cancel_alternate_option());
        }
        let generation = card.entry_generation;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "sponsor-pick",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose which Inner Circle character rotates to promote.",
            "publicPrompt": format!("{} is choosing a promotion sponsor.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("sponsor-pick"));
        resume.insert("mode".to_owned(), json!("promote"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        resume.insert("sponsorGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishPromote, in its "ask" phase
    pub(crate) fn finish_promote(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
    ) -> EngineResult<()> {
        self.finish_promote_phased(actor, instance_id, sponsor_id, true)
    }

    // ts: Engine.finishPromote; `ask` is `acolytePhase === "ask"`
    pub(crate) fn finish_promote_phased(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        ask: bool,
    ) -> EngineResult<()> {
        let performer = self
            .state
            .instances
            .get(sponsor_id)
            .map(|sponsor| super::NativeOffer {
                actor: actor.to_owned(),
                id: sponsor.id.clone(),
                generation: sponsor.entry_generation,
                kind: NativeCharacterActionKind::Promote,
                conflict_id: None,
                payment_key: None,
            });
        match performer {
            Some(performer) => self.with_native_character_actor(performer, None, |engine| {
                engine.finish_promote_native(actor, instance_id, sponsor_id, ask)
            }),
            None => self.finish_promote_native(actor, instance_id, sponsor_id, ask),
        }
    }

    fn prompt_promotion_fleet(&mut self, actor: &str, id: &str, sponsor: &str, ask: bool) -> EngineResult<()> {
        let seat = faction(&self.state,actor)?;
        let card = self.instance(id)?;
        let turn = self.state.turn;
        let mut declined = card.clone();
        declined.promotion_fleet_choice = Some(Box::new(CardInstancePromotionFleetChoice {
            id:None,generation:None,turn:crate::model::JsNumber(turn as f64),subject_generation:crate::model::JsNumber(card.entry_generation as f64),
        }));
        let cost = self.promotion_cost(seat,&declined,Some(sponsor))?;
        let savings = self.optional_sponsor_savings(seat,card,SponsorOrPromote::Promote)?;
        let mut options = Vec::new();
        if self.payment_development_spendable(seat,&self.final_payment_hooks(),None)? >= (cost-savings).max(0.0) {
            options.push(json!({"id":"decline","label":format!("Do not rotate a fleet (before other optional discounts: {})",js::number_to_string(cost))}));
        }
        let mut entries = Map::new();
        for (fleet,saving) in self.promotion_fleet_candidates(actor,card)? {
            options.push(json!({"id":fleet.id,"label":format!("Rotate {}: -{} promotion cost",self.def(fleet)?.name,js::number_to_string(saving))}));
            entries.insert(fleet.id.clone(),json!(fleet.entry_generation));
        }
        let partial = json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Optionally rotate a fleet to reduce this promotion cost.",
            "publicPrompt":format!("{} is choosing a promotion discount.",self.name(actor)),
            "min":1,"max":1,"options":options,
        });
        let mut resume = Map::from_iter([
            ("flow".to_owned(),json!("promotion-fleet-discount")),("sourceId".to_owned(),json!(id)),
            ("generation".to_owned(),json!(card.entry_generation)),("sponsorId".to_owned(),json!(sponsor)),
        ]);
        if let Some(sponsor) = self.state.instances.get(sponsor) {
            resume.insert("sponsorGeneration".to_owned(),json!(sponsor.entry_generation));
        }
        resume.insert("acolytePhase".to_owned(),json!(if ask { "ask" } else { "apply" }));
        resume.insert("turn".to_owned(),json!(turn));
        resume.insert("entries".to_owned(),Value::Object(entries));
        let choice = self.choice(partial,resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(crate) fn finish_promotion_fleet(&mut self, actor: &str, pending: &crate::model::PendingChoice, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That promotion entry changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let sponsor = pending.resume.get("sponsorId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.state.instances.get(id).ok_or_else(changed)?;
        let turn = self.state.turn;
        if Some(card.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || Some(turn) != pending.resume.get("turn").and_then(Value::as_i64)
            || self.state.instances.get(sponsor).map(|sponsor| sponsor.entry_generation)
                != pending.resume.get("sponsorGeneration").and_then(Value::as_i64)
        {
            return Err(changed());
        }
        let fleet = if option == "decline" {
            None
        } else {
            let offered = pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            let Some((fleet,_)) = self.promotion_fleet_candidates(actor,card)?.into_iter().find(|(fleet,_)|
                fleet.id == option && Some(fleet.entry_generation) == offered) else {
                return rejected("Choose a ready promotion discount fleet.");
            };
            Some((fleet.id.clone(),crate::model::JsNumber(fleet.entry_generation as f64)))
        };
        let (fleet_id, generation) = fleet.map_or((None,None), |(fleet,generation)| (Some(fleet),Some(generation)));
        let choice = CardInstancePromotionFleetChoice {
            id:fleet_id,generation,turn:crate::model::JsNumber(turn as f64),subject_generation:crate::model::JsNumber(card.entry_generation as f64),
        };
        self.instance_mut(id)?.promotion_fleet_choice = Some(Box::new(choice));
        self.finish_promote_phased(actor,id,sponsor,pending.resume.get("acolytePhase").and_then(Value::as_str) != Some("apply"))
    }

    // ts: Engine.finishPromoteNative
    /// Alternate prices, fleet discounts, Acolytes, Vorlon Dreams and loyalty bids are not
    /// translated.
    fn finish_promote_native(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        ask: bool,
    ) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That promotion is not legal.");
        };
        let sponsor = self.state.instances.get(sponsor_id);
        let mode = card.sponsor_action_mode;
        let seductive = mode == Some(CardInstanceSponsorActionMode::Seductive);
        let affirm = mode == Some(CardInstanceSponsorActionMode::AffirmAlliance);
        let faction_sponsor = affirm
            || seductive
            || sponsor_id == "faction"
                && self
                    .active_agenda(seat)?
                    .is_some_and(|agenda| agenda.character_entry_without_rotation == Some(true));
        if seductive {
            if card.zone != ZoneName::Support
                || card.controller_seat != actor
                || card.neutralized
                || card.rotated
                || self.def(card)?.primary_type != CardType::Character
                || self.promotion_restriction(card)? && !self.promotion_permission(card)?
                || !self.seductive_character_legal(seat, card)?
            {
                return rejected("That promotion is not legal.");
            }
        } else if !self.can_promote(seat, card, false)? {
            return rejected("That promotion is not legal.");
        }
        if !seductive
            && !faction_sponsor
            && !match sponsor {
                Some(sponsor) => self
                    .legal_sponsors(seat, Some("promote"))?
                    .iter()
                    .any(|entry| entry.id == sponsor.id),
                None => false,
            }
        {
            return rejected("That promotion is not legal.");
        }
        let candidates = self.promotion_fleet_candidates(actor, card)?;
        if card.promotion_fleet_choice.is_none() && !candidates.is_empty() {
            return self.prompt_promotion_fleet(actor, instance_id, sponsor_id, ask);
        }
        let fleet_id = if let Some(selected) = card.promotion_fleet_choice.as_ref().and_then(|choice| choice.id.as_deref()) {
            let choice = card.promotion_fleet_choice.as_ref()
                .ok_or(EngineError::Invariant("a chosen promotion fleet"))?;
            if !candidates.iter().any(|(fleet,_)| fleet.id == selected
                && choice.generation.is_some_and(|generation| generation.0 == fleet.entry_generation as f64))
                || choice.turn.0 != self.state.turn as f64 || choice.subject_generation.0 != card.entry_generation as f64
            {
                return rejected("That promotion discount fleet changed.");
            }
            Some(selected.to_owned())
        } else {
            None
        };
        if ask && self.offer_acolyte_sponsorship(actor, instance_id, sponsor_id, actor, SponsorOrPromote::Promote)? {
            return Ok(());
        }
        if self.offer_vorlon_dream_payment(actor, instance_id, sponsor_id, actor, SponsorOrPromote::Promote)? {
            return Ok(());
        }
        let cost = self.promotion_action_cost(actor, self.instance(instance_id)?, Some(sponsor_id))?;
        self.pay_sponsor_action_event(actor, instance_id)?;
        let hooks = self.final_payment_hooks();
        let seat = faction(&self.state, actor)?;
        let applied_before = seat.applied_influence;
        let temporary_before = seat.temporary_influence;
        let spendable = self.payment_development_spendable(seat, &hooks, None)?;
        let loyalty_bid = self.loyalty_bid_for(self.instance(instance_id)?).map(str::to_owned);
        let payment = match &loyalty_bid {
            Some(contest_id) => {
                // Array.from({length}) clamps a negative length to none.
                let count = safe_integer((spendable - cost + 1.0).floor().max(0.0), "a loyalty bid range")?;
                let options: Vec<Value> = (0..count).map(|index| {
                    let amount = js::number_to_string(cost + index as f64);
                    json!({"id": amount, "label": format!("Apply {amount} influence")})
                }).collect();
                let sponsor_generation = self.state.instances.get(sponsor_id).map(|sponsor| sponsor.entry_generation);
                let cost_value = serde_json::to_value(crate::model::JsNumber(cost))
                    .map_err(|error| EngineError::Unrepresentable(format!("loyalty bid cost: {error}")))?;
                let parts = vec![json!(contest_id), json!(sponsor_id), json!(sponsor_generation), cost_value];
                self.continuity_rule_decision(actor, instance_id, "loyalty-amount", parts, options, true)?
                    .and_then(|answer| answer.parse::<f64>().ok())
                    .unwrap_or(f64::NAN)
            }
            None => cost,
        };
        if payment.fract() != 0.0
            || !payment.is_finite()
            || payment < cost
            || payment > spendable
        {
            return rejected("Apply at least the ordinary promotion amount.");
        }
        if let Some(error) = self.pay_development_influence(actor, payment)? {
            return rejected(error);
        }
        self.consume_vorlon_dream_payment(actor, instance_id, SponsorOrPromote::Promote)?;
        // ts: Engine.consumeNextSponsorDiscount
        let keep_discount = seductive || self.instance(instance_id)?.alternate_price.is_some();
        let turn = self.state.turn;
        let index = self.seat_index(actor)?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        for grant in seat.sponsor_action_grants.iter_mut().flatten() {
            if !keep_discount
                && grant.consumed != Some(true)
                && js_name(&grant.kind).as_deref() == Some("next-discount")
                && grant.turn == turn
            {
                grant.consumed = Some(true);
            }
        }
        let uses = self.state.acolyte_uses.clone().unwrap_or_default();
        let (acolyte_rotations, acolyte_discards) = self.apply_acolyte_uses(actor, &uses)?;
        if let Some(fleet) = fleet_id {
            self.rotate_for_cost(&fleet, actor)?;
            self.begin_card_action(&fleet, "promotion-discount")?;
        }
        self.instance_mut(instance_id)?.promotion_fleet_choice = None;
        let mut rotations = Vec::new();
        if affirm {
            rotations.push(self.rotate_ambassador_for_action(actor, SponsorOrPromote::Promote)?);
        }
        if !faction_sponsor {
            let sponsor = self.instance(sponsor_id)?;
            if self.action_banned(sponsor, "promote")? {
                return rejected("That canceled promotion cannot repeat.");
            }
            // ts: Engine.rotateForSponsorship
            let controller = self.character_action_seat(sponsor)?.to_owned();
            if self
                .agenda_round_sources(
                    crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization,
                    Some(&controller),
                )?
                .is_empty()
            {
                self.rotate_for_cost(sponsor_id, &controller)?;
                self.instance_mut(sponsor_id)?.rotation_purpose = Some(literal(json!({
                    "turn": turn,
                    "action": "promote",
                }))?);
            }
            self.begin_card_action(sponsor_id, "promote")?;
        }
        let from_generation = self.instance(instance_id)?.entry_generation;
        if let Some(contest_id) = &loyalty_bid {
            let card = self.instance(instance_id)?;
            if !self.actual_promotion_restriction(card, false)? || self.actual_promotion_permission(card)? {
                self.move_zone(instance_id, ZoneName::InnerCircle)?;
            }
            let contest = self.state.loyalty_contests.iter_mut().flatten()
                .find(|contest| contest.id == *contest_id)
                .ok_or(EngineError::Invariant("a loyalty contest"))?;
            contest.bids.insert(actor.to_owned(), safe_integer(payment, "a loyalty bid")?)?;
            self.instance_mut(instance_id)?.loyalty_pending_bid = None;
        } else {
            self.move_zone(instance_id, ZoneName::InnerCircle)?;
        }
        self.instance_mut(instance_id)?.alternate_price = None;
        let card = self.instance(instance_id)?;
        let summary = if loyalty_bid.is_some() && card.zone != ZoneName::InnerCircle {
            format!(
                "{} applies {} influence for Conflicting Loyalties; {} remains a supporting character.",
                self.name(actor),
                js::number_to_string(payment),
                self.def(card)?.name
            )
        } else {
            format!("{} promotes {}.", self.name(actor), self.def(card)?.name)
        };
        self.log("public", &summary, None)?;
        if mode.is_some_and(|mode| mode != CardInstanceSponsorActionMode::LeadersBurn)
            && self.instance(instance_id)?.sponsor_action_event_id.is_some()
        {
            let seat = faction(&self.state, actor)?;
            let receipt = super::sponsor_events::SponsorReceipt {
                character_generation: from_generation,
                from_zone: "support",
                to_zone: "innerCircle",
                ordinary_applied: seat.applied_influence - applied_before,
                temporary_applied: temporary_before - seat.temporary_influence,
                rotations: rotations.into_iter().chain(acolyte_rotations).collect(),
                discards: acolyte_discards,
            };
            self.complete_sponsor_action_event(actor, instance_id, receipt)?;
        } else {
            self.note_chance(actor, true)?;
        }
        self.after_action(actor, true)
    }

    // ts: Engine.offerAcolyte, its `eligible` for a promotion
    pub(crate) fn promotion_acolyte_eligible(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let Some(race) = definition
            .printed_race
            .as_deref()
            .filter(|race| !race.is_empty() && definition.primary_type == CardType::Character)
        else {
            return Ok(false);
        };
        for source in controlled(&self.state.instances, actor) {
            if self.host_text_blanked(source)? {
                continue;
            }
            if self.behavior(source)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.optional_sponsor_discount.as_ref())
                    .is_some_and(|discount| {
                        discount.race == race
                            && discount.actions.contains(&SponsorOrPromote::Promote)
                    })
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.characterActionCost, for a promotion without an alternate price or action event
    pub(crate) fn promotion_action_cost(
        &self,
        actor: &str,
        card: &CardInstance,
        sponsor_id: Option<&str>,
    ) -> EngineResult<f64> {
        let seat = faction(&self.state, actor)?;
        if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive) {
            let price = self.loyalty_substituted_cost(seat, self.def(card)?.as_ref(), true)?;
            return Ok(price + self.agenda_round_fee(actor)?);
        }
        let base = self.promotion_cost(seat, card, sponsor_id)?;
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn)
        {
            return Ok(base);
        }
        let behavior = self.behavior(card)?;
        let shadow_tech = behavior
            .as_ref()
            .and_then(|b| b.enhancement.as_ref())
            .and_then(|e| js_name(&e.fleet_policy))
            .as_deref()
            == Some("shadow-tech");
        if shadow_tech || js_name(&self.response_kind(Some(card))?).as_deref() == Some("recalled")
        {
            return Ok(base);
        }
        let acolytes = self.state.acolyte_uses.as_ref().map_or(0, Vec::len) as f64;
        let granted = self.event_action_discount(seat, card, SponsorOrPromote::Promote)?;
        let location = match self.selected_sponsor_location(card, sponsor_id)? {
            Some(location) => self.location_sponsor_saving(location)?,
            None => 0.0,
        };
        Ok(js::max(self.agenda_round_fee(actor)?, base - granted - acolytes * 2.0 - location))
    }

    // ts: Engine.actionDutySources, for one source
    /// The cost of the duty `source` binds `actor` with.
    pub(crate) fn action_duty_cost(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<f64>> {
        if !self.in_play(source) || source.face_down || source.neutralized {
            return Ok(None);
        }
        let Some(duty) = self
            .behavior(source)?
            .and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.action_influence_duty_cost)
            })
            .filter(|duty| js::truthy_number(duty.0))
        else {
            return Ok(None);
        };
        let bound = !self.host_text_blanked(source)?
            && self
                .faction_enhancement_targets(source)?
                .iter()
                .any(|seat| seat == actor);
        Ok(bound.then_some(duty.0))
    }

    // ts: Engine.canPayActionDuty
    /// The duty's cost when `actor` may pay it now.
    pub(crate) fn payable_action_duty(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<f64>> {
        if self.state.phase != PhaseName::Action || self.state.substep == "mercenary" {
            return Ok(None);
        }
        let Some(duty) = self.action_duty_cost(actor, source)? else {
            return Ok(None);
        };
        let paid = source
            .action_duty_paid
            .as_ref()
            .and_then(|paid| paid.get(actor))
            == Some(&self.state.turn);
        if paid || self.payment_spendable(faction(&self.state, actor)?)? < duty {
            return Ok(None);
        }
        Ok(Some(duty))
    }

    // ts: the `action-duty:` answer of Engine.resolveActionNative
    pub(crate) fn pay_action_duty(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let id = parts.next().unwrap_or_default().to_owned();
        let generation = parts.next().and_then(|text| text.parse::<i64>().ok());
        let cost = match self.state.instances.get(&id) {
            Some(source) if generation == Some(source.entry_generation) => {
                self.payable_action_duty(actor, source)?
            }
            _ => None,
        };
        let Some(cost) = cost else {
            return rejected("That faction duty is no longer available.");
        };
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(error);
        }
        let turn = self.state.turn;
        self.instance_mut(&id)?
            .action_duty_paid
            .get_or_insert_default()
            .insert(actor.to_owned(), turn)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.omenZogReady
    pub(super) fn omen_zog_ready(&self, seat: &crate::model::FactionState) -> EngineResult<bool> {
        Ok(self.faction_mark_total(seat, crate::model::MarkName::Destiny)? >= 2.0
            && self.faction_mark_total(seat, crate::model::MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, crate::model::MarkName::Vorlon)? == 0.0)
    }

    // ts: Engine.contingencyHosts
    /// The unrestricted-conflict test is not translated.
    pub(crate) fn contingency_hosts(
        &self,
        actor: &str,
        card: &CardInstance,
        behavior: &ContingencyBehavior,
    ) -> EngineResult<Vec<&CardInstance>> {
        let definition = self.def(card)?;
        let attach_to = match behavior.attach_to.as_ref().and_then(js_name) {
            Some(kind) => kind,
            None => {
                // ts: Engine.inferContingencyAttach
                let lower: Vec<String> = definition
                    .subtypes
                    .iter()
                    .map(|entry| entry.to_lowercase())
                    .collect();
                [
                    "character",
                    "fleet",
                    "location",
                    "conflict",
                    "enhancement",
                    "agenda",
                ]
                .into_iter()
                .find(|kind| lower.iter().any(|entry| entry.contains(kind)))
                .unwrap_or("any")
                .to_owned()
            }
        };
        let seat = faction(&self.state, actor)?;
        let ambassador = seat.ambassador_instance_id.as_deref();
        if yes(behavior.require_shadow_war_placement) && !self.state.shadow_war {
            return Ok(Vec::new());
        }
        let continuity = behavior.continuity_policy.as_ref().and_then(js_name);
        let continuity = continuity.as_deref();
        let response = behavior.response_policy.as_ref().and_then(js_name);
        let response = response.as_deref();
        let resolution_effect = behavior.resolution_effect.as_ref().and_then(js_name);
        let last_ditch = behavior
            .resolution_reaction
            .as_ref()
            .and_then(js_name)
            .as_deref()
            == Some("last-ditch");
        let mut hosts = Vec::new();
        for host in self.state.instances.values() {
            let is_ambassador = ambassador == Some(host.id.as_str());
            if continuity == Some("meddle-unknown") && !is_ambassador && !self.is_techno_mage(host)?
            {
                continue;
            }
            if continuity == Some("signs")
                && self.mark_total(host, crate::model::MarkName::Vorlon)? <= 0.0
            {
                continue;
            }
            if continuity == Some("outfoxed")
                && (!self.assistant_for(seat, host)?
                    || self.def(host)?.printed_cost.is_none_or(|cost| cost < 4))
            {
                continue;
            }
            if continuity == Some("zog") && !self.omen_zog_ready(seat)? {
                continue;
            }
            if continuity == Some("unity") && host.zone != ZoneName::InnerCircle {
                continue;
            }
            if self.effect_untargetable(host)?
                || host.uncontrolled_global == Some(true) && !yes(behavior.allow_foreign_host)
                || self.crusade_protected(host)?
            {
                continue;
            }
            let blanked = self.host_text_blanked(host)?;
            let own = self.behavior(host)?;
            if !blanked
                && own
                    .as_ref()
                    .and_then(|b| b.enhancement.as_ref())
                    .is_some_and(|e| e.incentives.is_some())
            {
                continue;
            }
            let host_definition = self.def(host)?;
            if host.controller_seat != actor
                && !yes(behavior.allow_foreign_host)
                && !(yes(behavior.allow_foreign_conflict_host)
                    && host_definition.primary_type == CardType::Conflict)
            {
                continue;
            }
            if js_name(&behavior.trigger).as_deref() == Some("loseInfluenceNotYourAction")
                && host.uncontrolled_global == Some(true)
            {
                continue;
            }
            if !blanked
                && own
                    .as_ref()
                    .and_then(|b| b.character.as_ref())
                    .is_some_and(|c| yes(c.cannot_host_contingency))
            {
                continue;
            }
            if !matches!(
                host.zone,
                ZoneName::InnerCircle | ZoneName::Support | ZoneName::Agenda
            ) || host.id == card.id
                || yes(behavior.ambassador_host_only) && !is_ambassador
            {
                continue;
            }
            if yes(behavior.first_action_only)
                && (self.state.phase != PhaseName::Action
                    || self.state.substep == "mercenary"
                    || self.action_chance_ordinal(actor) != 0)
            {
                continue;
            }
            let hosts_conflict = |own_only: bool| {
                self.state.conflicts.iter().any(|conflict| {
                    conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                        && conflict.status == ConflictStateStatus::Initiated
                        && (!own_only || conflict.initiator_seat == actor)
                })
            };
            if resolution_effect.as_deref() == Some("forbid-lost")
                && (host.converted_card_type.is_some() || !hosts_conflict(false))
            {
                continue;
            }
            if last_ditch && (host.converted_card_type.is_some() || !hosts_conflict(true)) {
                continue;
            }
            if behavior.resolution_outcome.is_some() {
                let conflicts: Vec<_> = self
                    .state
                    .conflicts
                    .iter()
                    .filter(|conflict| {
                        conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                            && conflict.status == ConflictStateStatus::Initiated
                            && conflict.initiator_seat == actor
                    })
                    .collect();
                if conflicts.is_empty()
                    || yes(behavior.require_opposable_conflict)
                        && !conflicts
                            .iter()
                            .any(|conflict| !conflict.multi_side)
                {
                    continue;
                }
                if yes(behavior.require_unrestricted_conflict)
                    && (self.state.conflicts.iter()
                        .filter(|conflict| conflict.card_instance_id.as_deref() == Some(host.id.as_str()))
                        .count() != 1
                        || !conflicts.first().map(|conflict| self.conflict_participation_unrestricted(conflict))
                            .transpose()?.unwrap_or(false))
                {
                    continue;
                }
            }
            if let Some(forbidden) = behavior
                .forbidden_host_behavior
                .as_deref()
                .filter(|id| !id.is_empty())
                && own.as_ref().is_some_and(|b| b.id == forbidden)
            {
                continue;
            }
            let primary = js_name(&host_definition.primary_type)
                .ok_or(EngineError::Invariant("a host's card type"))?;
            if attach_to != "any" && primary != attach_to {
                continue;
            }
            if behavior.requires_conflict_card && host_definition.primary_type != CardType::Conflict
            {
                continue;
            }
            if yes(behavior.require_host_own_loyalty) && !self.loyal_to(host, Some(&seat.race))? {
                continue;
            }
            if response == Some("protected")
                && (!matches!(
                    host_definition.primary_type,
                    CardType::Character | CardType::Fleet
                ) || !self
                    .effective_bold_traits(host)?
                    .iter()
                    .any(|name| js::contains_word_ignore_ascii_case(name, "Techno-mage")))
            {
                continue;
            }
            if response == Some("tactical-error")
                && !self.state.conflicts.iter().any(|conflict| {
                    conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                        && conflict.status == ConflictStateStatus::Initiated
                        && js_name(&conflict.r#type).as_deref() == Some("military")
                })
            {
                continue;
            }
            if yes(behavior.require_effective_teep) && !self.is_teep(host)? {
                continue;
            }
            if let Some(wanted) = behavior
                .require_host_exact_trait
                .as_deref()
                .filter(|name| !name.is_empty())
                && !self.effective_bold_traits(host)?.iter().any(|name| {
                    name.split(['.', ';'])
                        .any(|part| part.trim().to_lowercase() == wanted.to_lowercase())
                })
            {
                continue;
            }
            if let Some(need) = behavior.require_host_ability.as_ref()
                && self
                    .reader()
                    .current_ability(host, &host_definition, need.ability)?
                    < need.minimum.0
            {
                continue;
            }
            if yes(behavior.require_host_ambassador) && !is_ambassador {
                continue;
            }
            if let Some(race) = behavior
                .require_host_race
                .as_deref()
                .filter(|race| !race.is_empty())
                && !self.loyal_to(host, Some(race))?
            {
                continue;
            }
            if yes(behavior.require_host_loyal_race)
                && self
                    .race(host)?
                    .is_none_or(|race| race.is_empty() || race == "Neutral")
            {
                continue;
            }
            if resolution_effect.as_deref() == Some("use-psi") && !self.is_teep(host)? {
                continue;
            }
            if yes(behavior.require_host_teep)
                && host_definition.printed_abilities.psi.unwrap_or(0) <= 0
            {
                continue;
            }
            if let Some(wanted) = behavior
                .require_host_trait
                .as_deref()
                .filter(|name| !name.is_empty())
            {
                let needle = wanted.to_lowercase();
                if !self
                    .effective_bold_traits(host)?
                    .iter()
                    .any(|name| name.to_lowercase().contains(&needle))
                {
                    continue;
                }
            }
            hosts.push(host);
        }
        Ok(hosts)
    }

    // ts: Engine.placeContingency
    pub(crate) fn place_contingency(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let card = self.must_control_hand(actor, instance_id)?;
        let behavior = self.behavior(card)?;
        let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
            return rejected("That card is not a contingency.");
        };
        let hosts = self.contingency_hosts(actor, card, contingency)?;
        match hosts.as_slice() {
            [] => rejected("There is no legal host for that contingency."),
            [only] => {
                let only = only.id.clone();
                self.finish_place_contingency(actor, instance_id, &only, false)
            }
            _ => {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for host in &hosts {
                    options.push(json!({ "id": host.id, "label": self.def(host)?.name }));
                    entries.insert(host.id.clone(), json!(host.entry_generation));
                }
                let generation = card.entry_generation;
                let partial = json!({
                    "chooserSeat": actor,
                    "kind": "attach-contingency",
                    "optional": false,
                    "visibility": "chooser",
                    "prompt": "Choose a host for your contingency.",
                    "publicPrompt": format!("{} is placing a contingency.", self.name(actor)),
                    "options": options,
                    "min": 1,
                    "max": 1,
                });
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("attach-contingency"));
                resume.insert("instanceId".to_owned(), json!(instance_id));
                resume.insert("sourceGeneration".to_owned(), json!(generation));
                resume.insert("entries".to_owned(), Value::Object(entries));
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                Ok(())
            }
        }
    }

    // ts: the `attach-contingency` flow of Engine.resolveOptionNative
    pub(crate) fn finish_contingency_choice(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        option: &str,
    ) -> EngineResult<()> {
        let instance_id = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .unwrap_or("undefined") // String(undefined)
            .to_owned();
        if let Some(generation) = resume.get("sourceGeneration").and_then(Value::as_i64) {
            let source = self.state.instances.get(&instance_id);
            let host = self.state.instances.get(option);
            let wanted = resume
                .get("entries")
                .and_then(|entries| entries.get(option))
                .and_then(Value::as_i64);
            if source.is_none_or(|card| card.entry_generation != generation)
                || host.map(|card| card.entry_generation) != wanted
            {
                return rejected("That contingency or host entry changed.");
            }
        }
        self.finish_place_contingency(actor, &instance_id, option, false)
    }

    // ts: Engine.finishPlaceContingency
    /// An `immediate` placement belongs to another effect and is no action of its own.
    pub(crate) fn finish_place_contingency(
        &mut self,
        actor: &str,
        instance_id: &str,
        host_id: &str,
        immediate: bool,
    ) -> EngineResult<()> {
        let card = self.must_control_hand(actor, instance_id)?;
        let behavior = self.behavior(card)?;
        let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
            return rejected("That card is not a contingency.");
        };
        if !self
            .contingency_hosts(actor, card, contingency)?
            .iter()
            .any(|host| host.id == host_id)
        {
            return rejected("That host is not legal for the contingency.");
        }
        self.pay_shadow_card_surcharge(actor, instance_id, None)?;
        self.move_zone(instance_id, ZoneName::Support)?;
        self.instance_mut(instance_id)?.face_down = true;
        self.attach_with_mark_gain(instance_id, host_id)?;
        let generation = self.instance(host_id)?.entry_generation;
        self.instance_mut(instance_id)?.contingency_host_generation = Some(generation);
        let card = self.instance(instance_id)?;
        let record = literal(json!({
            "definitionId": card.definition_id,
            "instanceId": card.id,
            "generation": card.entry_generation,
            "playerSeat": actor,
            "turn": self.state.turn,
        }))?;
        self.state
            .special_card_play_history
            .get_or_insert_default()
            .push(record);
        let last_ditch = contingency
            .resolution_reaction
            .as_ref()
            .and_then(js_name)
            .as_deref()
            == Some("last-ditch");
        if contingency.resolution_outcome.is_some()
            || contingency.resolution_effect.is_some()
            || last_ditch
        {
            let hosted: Vec<&str> = self
                .state
                .conflicts
                .iter()
                .filter(|conflict| {
                    conflict.card_instance_id.as_deref() == Some(host_id)
                        && conflict.status == ConflictStateStatus::Initiated
                })
                .map(|conflict| conflict.id.as_str())
                .collect();
            let only = match hosted.as_slice() {
                [only] => Some((*only).to_owned()),
                _ => None,
            };
            self.instance_mut(instance_id)?.conflict_contingency_id = only;
        }
        self.instance_mut(instance_id)?.controller_seat = actor.to_owned();
        if contingency
            .continuity_policy
            .as_ref()
            .and_then(js_name)
            .as_deref()
            == Some("overwhelmed")
        {
            let keys: Vec<String> = self
                .state
                .conflicts
                .iter()
                .map(|conflict| format!("overwhelmed:{}", conflict.id))
                .collect();
            for key in keys {
                self.instance_mut(instance_id)?
                    .effect_counters
                    .get_or_insert_default()
                    .insert(key, 1)?;
            }
        }
        let host = self.instance(host_id)?;
        let host_name = if host.face_down {
            "a face-down card".to_owned()
        } else {
            self.def(host)?.name.clone()
        };
        let summary = format!(
            "{} places a contingency under {host_name}.",
            self.name(actor)
        );
        self.log("public", &summary, None)?;
        if immediate {
            return Ok(());
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.attachWithMarkGain
    pub(crate) fn attach_with_mark_gain(&mut self, source_id: &str, host_id: &str) -> EngineResult<()> {
        use crate::model::MarkName;
        const MARKS: [MarkName; 6] = [
            MarkName::Destiny,
            MarkName::Doom,
            MarkName::Strife,
            MarkName::Conspiracy,
            MarkName::Shadow,
            MarkName::Vorlon,
        ];
        let host = self.instance(host_id)?;
        let host_generation = host.entry_generation;
        let seat = faction(&self.state, &host.controller_seat)?;
        let operation_start = self.state.operations.len();
        let mut before = Vec::new();
        for mark in MARKS {
            let total = self.raw_mark_total(host, mark)?;
            if self.mark_gain_allowed(host, mark)? && self.mark_compatible(seat, mark)? {
                before.push((mark, total, host.marks.get(mark).unwrap_or(0)));
            }
        }
        let source = self.instance_mut(source_id)?;
        if source.attached_to.as_deref() != Some(host_id)
            || source
                .unsung_host_diversions
                .as_ref()
                .is_none_or(|d| d.host_generation != host_generation)
        {
            source.unsung_host_diversions = None;
        }
        self.attach_before_unsung(source_id, host_id)?;
        self.unsung_attached_gain(source_id, host_id, &before, operation_start)
    }

    // ts: Engine.attachWithMarkGainBeforeUnsung
    pub(crate) fn attach_before_unsung(&mut self, source_id: &str, host_id: &str) -> EngineResult<()> {
        let host = self.instance(host_id)?;
        let host_generation = host.entry_generation;
        let source = self.instance(source_id)?;
        if source.converted_card_type
            == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
            && self.behavior(source)?.is_some_and(|b| {
                b.conflict.as_ref().is_some_and(|c| {
                    c.target_conversion == Some(crate::model::ConflictBehaviorTargetConversion::Hole)
                })
            })
        {
            let card = self.instance_mut(source_id)?;
            if let Some(selection) = card.host_ability_selection.as_mut() {
                selection.host_generation = host_generation;
            }
            if let Some(snapshot) = card.host_ability_snapshot.as_mut() {
                snapshot.host_generation = host_generation;
            }
        }
        if let Some(protected) = self.instance_mut(source_id)?.protected_character.as_mut() {
            protected.host_generation = host_generation;
        }
        let host = self.instance(host_id)?;
        let first_extra = self
            .behavior(host)?
            .and_then(|b| b.character.as_ref().and_then(|c| c.first_new_mark_extra));
        let Some(extra) = first_extra.filter(|extra| js::truthy_number(extra.0)) else {
            self.instance_mut(source_id)?.attached_to = Some(host_id.to_owned());
            return Ok(());
        };
        use crate::model::MarkName;
        let mut unmarked = Vec::new();
        for mark in [
            MarkName::Destiny,
            MarkName::Doom,
            MarkName::Strife,
            MarkName::Conspiracy,
            MarkName::Shadow,
            MarkName::Vorlon,
        ] {
            if self.mark_total(host, mark)? == 0.0 {
                unmarked.push(mark);
            }
        }
        self.instance_mut(source_id)?.attached_to = Some(host_id.to_owned());
        let host = self.instance(host_id)?;
        let source = self.instance(source_id)?;
        let bonus = if self.in_play(host)
            && !self.host_text_blanked(host)?
            && !self
                .behavior(source)?
                .is_some_and(|b| yes(b.symbolic_marks))
        {
            extra.0
        } else {
            0.0
        };
        if bonus <= 0.0 {
            return Ok(());
        }
        let bonus = safe_integer(bonus, "firstNewMarkExtra")?;
        for mark in unmarked {
            if self.mark_total(self.instance(host_id)?, mark)? <= 0.0 {
                continue;
            }
            let host = self.instance_mut(host_id)?;
            let slot = match mark {
                MarkName::Conspiracy => &mut host.marks.conspiracy,
                MarkName::Destiny => &mut host.marks.destiny,
                MarkName::Doom => &mut host.marks.doom,
                MarkName::Shadow => &mut host.marks.shadow,
                MarkName::Strife => &mut host.marks.strife,
                MarkName::Vorlon => &mut host.marks.vorlon,
            };
            *slot = Some(slot.unwrap_or(0) + bonus);
            let record = json!({
                "kind": "markGrant",
                "targetInstanceId": host.id,
                "targetEntryGeneration": host.entry_generation,
                "seatId": host.controller_seat,
                "amount": bonus,
                "mark": mark,
                "sourceInstanceId": source_id,
            });
            self.record_benefit(record)?;
        }
        Ok(())
    }

    // ts: Engine.contingencyHostLive
    pub(crate) fn contingency_host_live(&self, card: &CardInstance) -> Option<&CardInstance> {
        let host = self.state.instances.get(card.attached_to.as_deref()?)?;
        (self.in_play(card)
            && self.in_play(host)
            && card
                .contingency_host_generation
                .is_none_or(|at| at == host.entry_generation))
        .then_some(host)
    }

    // ts: Engine.resolutionRevealEligible
    pub(crate) fn resolution_reveal_eligible(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        mode: ContingencyBehaviorResolutionEffect,
    ) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let effect = self.behavior(card)?.and_then(|behavior| {
            behavior
                .contingency
                .as_ref()
                .and_then(|contingency| contingency.resolution_effect)
        });
        let Some(host) = self.contingency_host_live(card) else {
            return Ok(false);
        };
        if effect != Some(mode) || !card.face_down || self.host_text_blanked(card)? {
            return Ok(false);
        }
        Ok(match mode {
            ContingencyBehaviorResolutionEffect::ForbidLost => {
                conflict.status == ConflictStateStatus::Resolved
                    && conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                    && card
                        .conflict_contingency_id
                        .as_deref()
                        .is_none_or(|id| id == conflict.id.as_str())
            }
            ContingencyBehaviorResolutionEffect::UsePsi => {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == host.id
                            && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                            && entry
                                .entry_generation
                                .is_none_or(|generation| generation == host.entry_generation)
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    })
            }
        })
    }

    // ts: Engine.contingencyActionLegal
    /// A reveal that damages a participant fleet is not translated.
    pub(crate) fn contingency_action_legal(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let Some(kind) = behavior
            .as_ref()
            .and_then(|b| b.contingency.as_ref())
            .and_then(|c| c.action_reveal.as_ref())
            .and_then(js_name)
        else {
            return Ok(false);
        };
        let Some(host) = self.contingency_host_live(card) else {
            return Ok(false);
        };
        if card.controller_seat != actor
            || !card.face_down
            || self.host_text_blanked(card)?
            || self.state.phase != PhaseName::Action
            || self.state.substep == "mercenary"
            || self.action_banned(card, "reveal-contingency")?
        {
            return Ok(false);
        }
        if kind == "return-self" {
            let turn = self.state.turn;
            return Ok(!self
                .state
                .contingency_action_uses
                .iter()
                .flatten()
                .any(|used| {
                    used.seat_id == actor
                        && used.turn == turn
                        && js_name(&used.kind).as_deref() == Some(kind.as_str())
                }));
        }
        let threatened = self.def(host)?.primary_type == CardType::Location
            && self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && (conflict.target_location_id.as_deref() == Some(host.id.as_str())
                        || conflict.target_card_id.as_deref() == Some(host.id.as_str())
                            && conflict
                                .target_card_generation
                                .is_none_or(|at| at == host.entry_generation))
            });
        Ok(threatened && !self.contingency_fleet_targets()?.is_empty())
    }

    // ts: Engine.contingencyFleetTargets
    pub(crate) fn contingency_fleet_targets(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut fleets = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            for entry in self.resolution_participant_entries(conflict) {
                if seen.insert(&entry.instance_id)
                    && let Some(card) = self.state.instances.get(&entry.instance_id)
                    && self.def(card)?.primary_type == CardType::Fleet
                {
                    fleets.push(card);
                }
            }
        }
        Ok(fleets)
    }

    pub(super) fn finish_contingency_action_target(
        &mut self, actor: &str, target: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That reveal source or target entry changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let target_card = self.state.instances.get(target).ok_or_else(changed)?;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || self.contingency_host_live(source).map(|host| host.entry_generation)
                != pending.resume.get("hostGeneration").and_then(Value::as_i64)
            || Some(target_card.entry_generation) != pending.resume.get("entries")
                .and_then(|entries| entries.get(target)).and_then(Value::as_i64)
        {
            return Err(changed());
        }
        if !self.contingency_action_legal(actor, source)? {
            return rejected("That contingency cannot be revealed as an action.");
        }
        if !self.contingency_fleet_targets()?.iter().any(|fleet| fleet.id == target) {
            return rejected("Choose a current participant fleet.");
        }
        let ops = self.behavior(source)?.as_ref().and_then(|b| b.contingency.as_ref())
            .filter(|rule| rule.action_reveal.as_ref().and_then(js_name).as_deref() == Some("location-fleet-damage"))
            .map(|rule| rule.ops.clone()).ok_or_else(changed)?;
        let checkpoint = self.clone();
        let result = self.settle_action_contingency(actor, id, "location-fleet-damage", Some((target, &ops)));
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled)
        }) {
            *self = checkpoint;
        }
        result
    }

    // ts: the `reveal-action:` answer and Engine.revealActionContingency
    pub(crate) fn reveal_action_contingency(
        &mut self,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let id = parts.next().unwrap_or_default().to_owned();
        let generation = parts.next().and_then(|text| text.parse::<i64>().ok());
        let host_generation = parts.next().and_then(|text| text.parse::<i64>().ok());
        let Some(source) = self.state.instances.get(&id) else {
            return rejected("That contingency entry changed.");
        };
        let host = source
            .attached_to
            .as_deref()
            .and_then(|host| self.state.instances.get(host));
        if generation != Some(source.entry_generation)
            || host.map(|host| host.entry_generation) != host_generation
        {
            return rejected("That contingency entry changed.");
        }
        if !self.contingency_action_legal(actor, source)? {
            return rejected("That contingency cannot be revealed as an action.");
        }
        let behavior = self.behavior(source)?;
        let kind = behavior
            .as_ref()
            .and_then(|b| b.contingency.as_ref())
            .and_then(|c| c.action_reveal.as_ref())
            .and_then(js_name);
        if kind.as_deref() == Some("location-fleet-damage") {
            let targets = self.contingency_fleet_targets()?;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for target in targets {
                options.push(json!({"id":target.id,"label":self.def(target)?.name}));
                entries.insert(target.id.clone(), json!(target.entry_generation));
            }
            let choice = self.choice(
                json!({
                    "chooserSeat":actor,"kind":"target","optional":false,"visibility":"chooser",
                    "prompt":"Choose a participant fleet to receive 5 damage.",
                    "publicPrompt":format!("{} is choosing a fleet.",self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),
                literal(json!({
                    "flow":"contingency-action-target","sourceId":id,"generation":generation,
                    "hostGeneration":host_generation,"entries":entries,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        // actionReveal is "return-self" | "location-fleet-damage" only (card-behaviors/src/index.ts).
        self.settle_action_contingency(actor, &id, "return-self", None)
    }

    // ts: Engine.agendaVictoryEntry
    pub(crate) fn agenda_victory_entry(&mut self, id: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        if source.face_down || source.zone != ZoneName::Agenda || self.host_text_blanked(source)? {
            return Ok(());
        }
        let controller = source.controller_seat.clone();
        match self.continuity_kind(source)?.as_ref().and_then(js_name).as_deref() {
            Some("people-first") => {
                let ambassador = self
                    .ambassador_card(faction(&self.state, &controller)?)
                    .map(|card| card.id.clone());
                if let Some(ambassador) = ambassador {
                    let op = literal(serde_json::json!({"op":"grantTrait","trait":"Nightwatch"}))?;
                    self.apply_ops(&controller, id, &[op], &[ambassador])?;
                }
            }
            Some("feast") => {
                let turn = self.state.turn;
                let awarded: Vec<String> = self
                    .state
                    .factions
                    .iter()
                    .filter(|seat| {
                        self.state
                            .agenda_victory_losses
                            .iter()
                            .flatten()
                            .filter(|loss| loss.turn == turn && loss.seat == seat.seat_id)
                            .map(|loss| loss.military)
                            .sum::<i64>()
                            >= 10
                    })
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                for seat in awarded {
                    self.instance_mut(id)?
                        .effect_counters
                        .get_or_insert_default()
                        .insert(format!("feast-awarded:{seat}"), turn)?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    // ts: Engine.build and Engine.buildNative
    pub(crate) fn build(&mut self, actor: &str, builder: Option<&str>) -> EngineResult<()> {
        let performer = builder
            .and_then(|id| self.state.instances.get(id))
            .map(|card| super::NativeOffer {
                actor: actor.to_owned(),
                id: card.id.clone(),
                generation: card.entry_generation,
                kind: NativeCharacterActionKind::Build,
                conflict_id: None,
                payment_key: None,
            });
        match performer {
            Some(performer) => self.with_native_character_actor(performer, None, |engine| {
                engine.build_native(actor, builder)
            }),
            None => self.build_native(actor, builder),
        }
    }

    fn build_native(&mut self, actor: &str, builder: Option<&str>) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        if !self.can_build(seat)? {
            return Err(EngineError::Rejected("Building is not legal.".to_owned()));
        }
        let sponsors: Vec<String> =
            self.builders(seat)?.iter().map(|card| card.id.clone()).collect();
        if builder.is_none() && sponsors.len() > 1 {
            let mut options = Vec::new();
            for id in &sponsors {
                options.push(serde_json::json!({"id":id,"label":self.def(self.instance(id)?)?.name}));
            }
            let choice = self.choice(serde_json::json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose a character to build influence.",
                "publicPrompt":format!("{} is choosing a builder.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }), literal(serde_json::json!({"flow":"build-pick"}))?)?;
            self.prompt(choice);
            return Ok(());
        }
        let sponsor = match builder {
            Some(id) => sponsors.iter().find(|sponsor| *sponsor == id),
            None => sponsors.first(),
        }
        .cloned()
        .ok_or_else(|| EngineError::Rejected("Choose a ready Inner Circle character.".to_owned()))?;
        let generation = self.instance(&sponsor)?.entry_generation;
        // The plain `build` option names no builder: the chosen one performs it as its own action.
        let performing = self.context.native_character_actor.as_ref().is_some_and(|performer| {
            performer.id == sponsor
                && performer.generation == generation
                && performer.kind == NativeCharacterActionKind::Build
        });
        if !performing {
            let performer = super::NativeOffer {
                actor: actor.to_owned(),
                id: sponsor.clone(),
                generation,
                kind: NativeCharacterActionKind::Build,
                conflict_id: None,
                payment_key: None,
            };
            return self.with_native_character_actor(performer, None, |engine| {
                engine.build_native(actor, Some(&sponsor))
            });
        }
        let rating_before = faction(&self.state, actor)?.influence_rating;
        let card = self.instance(&sponsor)?;
        let earns_bonus = !self.host_text_blanked(card)?
            && self.behavior(card)?
                .and_then(|b| b.character.as_ref()?.build_influence_bonus_at_most)
                .is_some_and(|most| rating_before as f64 <= most.0);
        if let Some(error) = self.pay_influence(actor, 3.0)? {
            return Err(EngineError::Rejected(error));
        }
        if self.action_banned(self.instance(&sponsor)?, "build")? {
            return Err(EngineError::Rejected("That canceled build cannot repeat.".to_owned()));
        }
        self.rotate_for_cost(&sponsor, actor)?;
        self.begin_card_action(&sponsor, "build")?;
        let index = self.state.factions.iter().position(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("build: the faction"))?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        seat.influence_rating += 1;
        let rating = seat.influence_rating;
        let operation = literal(serde_json::json!({
            "id":format!("op-{}", self.state.next_serial),"kind":"buildInfluence","seatId":actor,
            "amount":1,"reversible":false,"reversed":false,
            "irreversibility":"Building influence is protected.",
        }))?;
        self.state.next_serial += 1;
        self.state.operations.push(operation);
        if earns_bonus {
            self.gain_under_policies(actor, 1.0, None, None)?;
        }
        let summary = format!("{} builds influence to {rating}.", self.name(actor));
        self.log("public", &summary, None)?;
        let mut answered = false;
        for card in self.state.instances.values() {
            answered = answered
                || (card.face_down
                    && self.behavior(card)?.is_some_and(|b| {
                        b.contingency.as_ref().is_some_and(|c| {
                            c.damage_response.is_none()
                                && c.trigger == crate::model::ContingencyTrigger::BuildInfluence
                        })
                    }));
        }
        if answered {
            self.state.building_influence = Some(literal(serde_json::json!({
                "actor":actor,"ratingBefore":rating_before,"builderId":sponsor,"generation":generation,
            }))?);
            return self.open_council_responses(crate::model::ContingencyTrigger::BuildInfluence);
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    fn settle_action_contingency(
        &mut self, actor: &str, id: &str, kind: &str,
        damage: Option<(&str, &[crate::model::EffectOp])>,
    ) -> EngineResult<()> {
        let name = self.def(self.instance(id)?)?.name.clone();
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        self.begin_card_action(id, "reveal-contingency")?;
        self.remove_instance(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        let summary = format!("{} reveals {name}.", self.name(actor));
        self.log("public", &summary, None)?;
        if let Some((target, ops)) = damage {
            self.apply_ops(actor, id, ops, &[target.to_owned()])?;
        } else {
            let used = literal(json!({
                "seatId": actor,
                "turn": self.state.turn,
                "kind": kind,
            }))?;
            self.state
                .contingency_action_uses
                .get_or_insert_default()
                .push(used);
            self.move_zone(id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            let card = self.instance_mut(id)?;
            card.controller_seat = card.owner_seat.clone();
            card.face_down = true;
            card.secret_key = format!("hand-{}-{serial}", card.id);
            self.state.next_serial += 1;
        }
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    // ts: Engine.agendaRevealQualified
    /// R1 p. 22 / R2:p50:e3: could this agenda be sponsored now? Its own entry is not a copy that blocks it.
    fn agenda_reveal_qualified(&mut self, instance_id: &str) -> EngineResult<bool> {
        let card = self.instance(instance_id)?;
        let (zone, identity) = (card.zone, self.def(card)?.identity_key.clone());
        let used_unique = self.state.used_unique.clone();
        self.instance_mut(instance_id)?.zone = ZoneName::Hand;
        self.state.used_unique.retain(|key| *key != identity);
        let qualified = self.agenda_sponsor_qualified(instance_id);
        self.instance_mut(instance_id)?.zone = zone;
        self.state.used_unique = used_unique;
        qualified
    }

    // ts: Engine.agendaSponsorQualified
    pub(super) fn agenda_sponsor_qualified(&self, instance_id: &str) -> EngineResult<bool> {
        let mut card = self.instance(instance_id)?.clone();
        let seat = faction(&self.state, &card.controller_seat)?;
        card.zone = ZoneName::Hand;
        card.owner_seat.clone_from(&seat.seat_id);
        self.can_sponsor(seat, &card, false, true)
    }

    // ts: Engine.revealAgenda
    pub(crate) fn reveal_agenda(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That agenda cannot be revealed.");
        };
        let behavior = self.behavior(card)?;
        let Some(agenda) = behavior
            .as_ref()
            .and_then(|b| b.agenda.as_ref())
            .filter(|_| card.controller_seat == actor)
        else {
            return rejected("That agenda cannot be revealed.");
        };
        self.agenda_round_reveal(instance_id, actor)?;
        let unmet = match agenda.require_mark {
            Some(mark) => {
                self.ambassador_card(faction(&self.state, actor)?)
                    .and_then(|ambassador| ambassador.marks.get(mark))
                    .unwrap_or(0)
                    < 1
            }
            None => false,
        };
        if unmet || !self.agenda_reveal_qualified(instance_id)? {
            self.move_zone(instance_id, ZoneName::Discard)?;
            self.instance_mut(instance_id)?.face_down = false;
            let summary = format!(
                "{} is discarded because its reveal requirement failed.",
                self.def(self.instance(instance_id)?)?.name
            );
            self.log("public", &summary, None)?;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        self.instance_mut(instance_id)?.face_down = false;
        self.agenda_round_enter(instance_id)?;
        self.agenda_victory_entry(instance_id)?;
        if let Some(ops) = agenda.on_reveal.as_ref() {
            self.apply_ops(actor, instance_id, ops, &[])?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
