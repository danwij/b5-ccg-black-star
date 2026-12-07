//! Action opportunity previews: what a seat's menu says a lead would change, measured on a
//! redacted what-if copy of the match.
//!
//! Only the lead preview is translated. The activation previews and a discounted leader's
//! recruits are reported as untranslated.
//!
//! The lead itself also lives here: the Action round's `lead` answer runs the same code on the
//! match (milestone 19).

use super::{
    Engine,
    attack_damage::Packet,
    error::{EngineError, EngineResult},
    helpers::{active_factions, at, at_mut, card_in_play, controlled, faction},
    participation::number,
};
use crate::model::{
    AbilityName, ActionGrantKind, CardActionRecord, CardDefinition, CardInstance, CardType, Commitment,
    ConflictState, ConflictStateStatus, ContinuityCardPolicy, MarkName, NativeCharacterActionKind,
    OngoingCardPolicy, ParticipationEffectKind, PendingChoiceVisibility, PhaseName, ZoneName,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// A TypeScript `catch` around a what-if read: a thrown error means no answer, while a path the
/// port has not translated, or a port fault, still fails the command.
fn caught<T>(result: EngineResult<T>) -> EngineResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(EngineError::Rejected(_)) => Ok(None),
        Err(error) => Err(error),
    }
}

/// `ABILITIES`, in TypeScript's order.
const CARD_ABILITIES: [(&str, AbilityName); 5] = [
    ("diplomacy", AbilityName::Diplomacy),
    ("intrigue", AbilityName::Intrigue),
    ("psi", AbilityName::Psi),
    ("military", AbilityName::Military),
    ("leadership", AbilityName::Leadership),
];

fn option_id(option: &Value) -> &str {
    option.get("id").and_then(Value::as_str).unwrap_or("")
}

// ts: Engine.actionOpportunityKind
fn activation_opportunity_kind(behavior_id: &str) -> Option<&'static str> {
    match behavior_id {
        "character.rotate-minbari-target" => Some("rotate-character"),
        "character.tension-signed-1" | "character.player-tension-signed-1" => Some("tension"),
        "character.lord-valo" => Some("purge-mark"),
        "character.lennan" => Some("repair-led-fleet"),
        "character.john-sheridan" => Some("extra-conflict"),
        _ => None,
    }
}

/// `ownedConflict`'s margin and each faction's remaining participation capacity.
#[derive(Debug)]
struct Margin {
    conflict_id: String,
    margin: f64,
    capacities: Vec<(String, f64, f64)>,
}

#[derive(Debug)]
struct Asset {
    id: String,
    damage: i64,
    neutralized: bool,
}

#[derive(Debug)]
struct Threat {
    key: String,
    attacker: String,
    target: String,
    seat_id: String,
    damage: f64,
    neutralized: bool,
}

/// The parts of `controlMeasure` an opportunity preview reads.
#[derive(Debug)]
pub(super) struct Control {
    margins: Vec<Margin>,
    threats: Vec<Threat>,
    assets: Vec<Asset>,
}

#[derive(Debug)]
pub(super) struct PowerRow {
    pub(super) seat_id: String,
    pub(super) power: f64,
    pub(super) blocked: bool,
    pub(super) rating: i64,
}

/// `characterOpportunityContext`: one authorized baseline per menu.
#[derive(Debug)]
pub(super) struct Context {
    pub(super) initial: Engine,
    pub(super) control: Control,
    pub(super) power: Vec<PowerRow>,
    /// The known transfer opportunities before the action.
    pub(super) before: Vec<Value>,
    pub(super) paid: i64,
}

impl Engine {
    // ts: Engine.actionOpportunityControlMeasure
    /// Full fixed-helper measurement, including the serial reservation made by controlMeasure.
    pub(crate) fn action_opportunity_control_measure(
        &mut self,
        actor: &str,
    ) -> EngineResult<Value> {
        self.control_measure(actor, true)
    }

    // ts: Engine.controlMeasure, without recruitments; `attacks` off is coordinatedFireMeasure
    pub(crate) fn control_measure(&mut self, actor: &str, attacks: bool) -> EngineResult<Value> {
        let conflicts: Vec<&ConflictState> = self.state.conflicts.iter()
            .filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && !conflict.face_down
                    && !conflict.multi_side
            })
            .take(8)
            .collect();
        let mut margins = Vec::new();
        for conflict in &conflicts {
            let Some(strength) = self.public_conflict_strength(conflict)? else {
                continue;
            };
            let support = strength.get("support").and_then(Value::as_f64)
                .ok_or(EngineError::Invariant("controlMeasure support"))?;
            let opposition = strength.get("opposition").and_then(Value::as_f64)
                .ok_or(EngineError::Invariant("controlMeasure opposition"))?;
            let mut capacities = Vec::new();
            let mut people = Vec::new();
            for seat in active_factions(&self.state) {
                let options = self.participation_options(&seat.seat_id, conflict)?;
                let mut support_total = 0.0;
                let mut oppose_total = 0.0;
                for (option, _) in options {
                    let id = option.get("id").and_then(Value::as_str)
                        .ok_or(EngineError::Unsupported("controlMeasure: a participation option without an ID"))?;
                    let mut parts = id.split(':');
                    let (Some(role), Some(reference)) = (parts.next(), parts.next()) else {
                        return Err(EngineError::Unsupported("controlMeasure: a malformed participation option"));
                    };
                    let value = option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0);
                    if id.starts_with("support:") {
                        support_total += value;
                    }
                    if id.starts_with("oppose:") {
                        oppose_total += value;
                    }
                    people.push(json!({
                        "ref": reference,
                        "seatId": seat.seat_id,
                        "role": role,
                        "strength": option.get("participationStrength").cloned().unwrap_or(Value::from(0)),
                    }));
                }
                capacities.push(json!({
                    "seatId": seat.seat_id,
                    "support": number(support_total)?,
                    "oppose": number(oppose_total)?,
                }));
            }
            margins.push(json!({
                "conflictId": conflict.id,
                "margin": number(support - opposition)?,
                "capacities": capacities,
                "people": people,
            }));
        }
        let threats = if attacks { self.attack_threats(&conflicts, false)? } else { Vec::new() };
        let features = self.opportunity_power()?.into_iter().map(|row| Ok(json!({
            "seatId": row.seat_id,
            "power": number(row.power)?,
            "blocked": row.blocked,
        }))).collect::<EngineResult<Vec<_>>>()?;
        let assets = controlled(&self.state.instances, actor)
            .filter(|card| card_in_play(card))
            .map(|card| json!({
                "ref": card.id,
                "damage": card.normal_damage,
                "neutralized": card.neutralized,
            }))
            .collect::<Vec<_>>();
        let packet_count = i64::try_from(threats.len())
            .map_err(|_| EngineError::Invariant("controlMeasure attack packet count"))?;
        self.state.next_serial = self.state.next_serial.checked_add(packet_count)
            .ok_or(EngineError::Invariant("controlMeasure attack packet serial"))?;
        let threats = threats.into_iter().map(|threat| Ok(json!({
            "key": threat.key,
            "attackerRef": threat.attacker,
            "targetRef": threat.target,
            "seatId": threat.seat_id,
            "damage": number(threat.damage)?,
            "neutralized": threat.neutralized,
        }))).collect::<EngineResult<Vec<_>>>()?;
        Ok(json!({
            "features": features,
            "margins": margins,
            "recruits": [],
            "threats": threats,
            "assets": assets,
        }))
    }

    // ts: Engine.actionOpportunityOptions
    /// Restricts the current options to mandatory opposition before adding previews.
    pub(crate) fn action_opportunity_options(
        &self,
        actor: &str,
        options: &mut Vec<Value>,
    ) -> EngineResult<()> {
        let duties = self.krantz_duties(actor)?;
        if !duties.is_empty() {
            options.retain(|option| duties.iter().any(|duty| duty == option_id(option)));
        }
        if self.context.offers_only
            || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
        {
            return Ok(());
        }
        let leads: Vec<String> = options
            .iter()
            .map(|option| option_id(option).to_owned())
            .filter(|id| id.starts_with("lead:"))
            .collect();
        let mut lennan_options = Vec::new();
        let mut sheridans = Vec::new();
        let mut activations = Vec::new();
        for option in options.iter() {
            let mut parts = option_id(option).split(':');
            if parts.next() != Some("activate") {
                continue;
            }
            let Some(card) = parts.next().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            let kind = self
                .behavior(card)?
                .and_then(|behavior| activation_opportunity_kind(&behavior.id));
            match kind {
                Some("repair-led-fleet") => lennan_options.push((option_id(option).to_owned(), card)),
                Some("extra-conflict") => sheridans.push((option_id(option).to_owned(), card)),
                Some(kind) => activations.push((option_id(option).to_owned(), card, kind)),
                None => {}
            }
        }
        let leads = if leads.len() <= 16 { leads } else { Vec::new() };
        if leads.is_empty() && lennan_options.is_empty() && sheridans.is_empty() && activations.is_empty() {
            return Ok(());
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(());
        };
        let mut quotes = Vec::new();
        for (id, card) in lennan_options {
            quotes.push((id, caught(self.measure_lennan(actor, card, None, &context))?.flatten()));
        }
        for (id, card) in sheridans {
            quotes.push((id, self.extra_conflict_opportunity_preview(actor, card, Some(&context), None)?));
        }
        for (id, card, kind) in activations {
            quotes.push((id, caught(self.measure_activation(actor, card, kind, &Selection::default(), &context))?.flatten()));
        }
        for id in &leads {
            let mut parts = id.split(':').skip(1);
            let (Some(source), fleet) = (parts.next(), parts.next()) else {
                return Ok(());
            };
            // A missing leader throws before the preview's own catch, which keeps the options.
            let Some(source) = self.state.instances.get(source) else {
                return Ok(());
            };
            let preview = match fleet {
                Some(fleet) => self.lead_opportunity_preview(actor, source, fleet, &context)?,
                None => return unsupported("actionOpportunityPreview: a lead without a fleet"),
            };
            quotes.push((id.clone(), preview));
        }
        for option in options {
            let id = option_id(option).to_owned();
            let Some((_, preview)) = quotes.iter().rev().find(|(quoted, _)| *quoted == id) else {
                continue;
            };
            if let Some(fields) = option.as_object_mut() {
                match preview {
                    Some(preview) => {
                        fields.insert("actionOpportunity".to_owned(), preview.clone());
                    }
                    None => {
                        fields.remove("actionOpportunity");
                    }
                }
            }
        }
        Ok(())
    }

    // ts: replacementPlanningState (public-state-reconstruction.ts)
    /// The match as `viewer` may see it, quiet, for what-if reads. Only what the translated
    /// previews read is reconstructed: hidden cards and conflicts are removed, and the records
    /// the public packet omits start empty, as in a new engine.
    pub(super) fn planning_world(&self, viewer: &str) -> EngineResult<Engine> {
        let hand: BTreeSet<String> = self
            .hand(viewer)?
            .iter()
            .map(|card| card.id.clone())
            .collect();
        let visible: BTreeSet<String> = self
            .state
            .instances
            .values()
            .filter(|card| hand.contains(&card.id) || self.publicly_known(card, viewer))
            .map(|card| card.id.clone())
            .collect();
        let mut world = Engine::new(self.state.clone(), self.content.clone());
        world.context.planning_actor = Some(viewer.to_owned());
        let state = &mut world.state;
        let removed: Vec<String> = state
            .instances
            .keys()
            .filter(|id| !visible.contains(*id))
            .cloned()
            .collect();
        for id in removed {
            state.instances.remove(&id);
        }
        for card in state.instances.values_mut() {
            card.stored_instance_ids = Vec::new();
        }
        state
            .conflicts
            .retain(|conflict| !conflict.face_down || conflict.initiator_seat == viewer);
        // TypeScript's public packet redacts a reference to a hidden card to null.
        for conflict in &mut state.conflicts {
            if conflict.card_instance_id.as_ref().is_some_and(|id| !state.instances.contains_key(id)) {
                conflict.card_instance_id = None;
            }
        }
        for order in state.deck_order.values_mut() {
            order.clear();
        }
        state.pending = None;
        state.events = Vec::new();
        state.private_random = None;
        state.random_state = 1;
        state.random_log = Vec::new();
        state.response_queue = Vec::new();
        state.foreign_character_action = None;
        state.immediate_action_burst = None;
        state.tactical_attack = None;
        state.attack_interruptions = None;
        state.pawn_action = None;
        state.mage_ready_offers = None;
        state.holo_payment_queue = None;
        state.event_ready_queue = None;
        state.recovery_recycle = None;
        state.enhancement_draw_queue = None;
        state.premonition_replays = None;
        state.character_payments = None;
        state.payment_receipts = None;
        state.native_character_actions = None;
        state.native_character_rotations = None;
        Ok(world)
    }

    /// `projectionAccess`'s `visible` and `reveal` for a quiet state: no inspection is open.
    fn publicly_known(&self, card: &CardInstance, viewer: &str) -> bool {
        let shown = card.revealed_hand_key.as_deref() == Some(card.secret_key.as_str())
            || card.public_declaration_key.as_deref() == Some(card.secret_key.as_str());
        let recalled = card.zone == ZoneName::Outside
            && card
                .response_recalled
                .as_ref()
                .is_some_and(|recall| recall.generation == card.entry_generation);
        let visible = if recalled {
            true
        } else if card.zone == ZoneName::Deck {
            false
        } else if card.zone == ZoneName::Submitted {
            self.state
                .discard_event_play
                .as_ref()
                .is_some_and(|play| play.event_id == card.id && play.committed == Some(true))
        } else if card.zone == ZoneName::Hand {
            self.zone_seat(card) == viewer || shown
        } else if card.face_down && card.attached_to.is_some() {
            card.controller_seat == viewer
        } else {
            let hidden_conflict = (card.face_down && card.zone != ZoneName::Discard)
                .then(|| {
                    self.state.conflicts.iter().find(|conflict| {
                        conflict.card_instance_id.as_deref() == Some(card.id.as_str())
                    })
                })
                .flatten()
                .filter(|conflict| conflict.face_down);
            match hidden_conflict {
                Some(conflict) => conflict.initiator_seat == viewer,
                None => matches!(
                    card.zone,
                    ZoneName::InnerCircle
                        | ZoneName::Support
                        | ZoneName::Discard
                        | ZoneName::Removed
                        | ZoneName::Agenda
                ),
            }
        };
        visible && (shown || !card.face_down || card.controller_seat == viewer || card.neutralized)
    }

    // ts: Engine.handFilteringPreviews, a paid in-play activation on an owner-visible world.
    pub(super) fn imperial_activation_forecast(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        Ok(caught(self.measure_imperial_activation(actor, source))?.flatten())
    }

    fn measure_imperial_activation(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Option<Value>> {
        let mut world = self.planning_world(actor)?;
        let knowledge = self.imperial_quote_deck_knowledge(actor, &world)?;
        let before = world.opportunity_power()?;
        let paid = faction(&world.state, actor)?.applied_influence - faction(&world.state, actor)?.temporary_influence;
        let baseline = world.imperial_filtering_cards(actor, &[])?;
        let quote = self.measure_imperial_filter(
            &mut world, actor, &source.id, &knowledge, &before, paid, &baseline, None, std::slice::from_ref(&source.id),
        )?;
        Ok(Some(json!(quote.into_iter().collect::<Vec<_>>())))
    }

    // ts: Engine.handFilteringPreviews, recruitment branch only.
    pub(super) fn imperial_sponsor_forecasts(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        if self.context.planning_actor.is_some() || self.context.offers_only
            || !self.public_development_quote_safe() || source.zone != ZoneName::Hand
            || !self.behavior(source)?.is_some_and(|behavior| behavior.id == "group.imperial-telepaths")
        {
            return Ok(None);
        }
        caught(self.measure_imperial_sponsors(actor, source))
    }

    fn measure_imperial_sponsors(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<Value>> {
        let mut initial = self.planning_world(actor)?;
        let knowledge = self.imperial_quote_deck_knowledge(actor, &initial)?;
        let before = initial.opportunity_power()?;
        let seat = faction(&initial.state, actor)?;
        let paid = seat.applied_influence - seat.temporary_influence;
        let card = initial.instance(&source.id)?;
        let definition = initial.def(card)?;
        let mut payments = Vec::new();
        if initial.faction_may_sponsor(seat, card)?
            && let Some(price) = initial.sponsor_cost(seat, &definition, None, Some("faction"), 0.0)?.cost()
            && initial.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)?
        {
            payments.push(("faction".to_owned(), vec![source.id.clone()]));
        }
        for sponsor in initial.sponsorship_sponsors(seat, card)? {
            let quote = initial.sponsor_cost(seat, &definition, None, Some(&sponsor.id), 0.0)?;
            if initial.sponsor_affordable(seat, card, sponsor, Some(quote))? {
                let mut rotations = vec![source.id.clone()];
                if initial.named_sponsor_discount(sponsor, &definition)? == 0.0 {
                    rotations.push(sponsor.id.clone());
                }
                payments.push((sponsor.id.clone(), rotations));
            }
        }
        let mut baseline = initial.imperial_filtering_cards(actor, &[])?;
        baseline.retain(|row| row.get("card").and_then(|card| card.get("viewRef"))
            .and_then(Value::as_str) != Some(source.id.as_str()));
        let mut results = Vec::new();
        for (sponsor, rotations) in payments.into_iter().take(8) {
            let mut world = initial.clone();
            world.planned(|world| world.finish_sponsor_phased(actor, &source.id, &sponsor, actor, true))?;
            guard(world.state.pending.is_some() || !world.state.resume_stack.is_empty()
                || !world.state.response_queue.is_empty(), "handFilteringPreviews: a sponsorship follow-up branch")?;
            if let Some(quote) = self.measure_imperial_filter(
                &mut world, actor, &source.id, &knowledge, &before, paid, &baseline, Some(&sponsor), &rotations,
            )? {
                results.push(quote);
            }
        }
        Ok(results)
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn measure_imperial_filter(
        &self, world: &mut Self, actor: &str, source: &str,
        knowledge: &crate::model::DeckKnowledge, before: &[PowerRow], paid: i64,
        baseline: &[Value], sponsor: Option<&str>, rotations: &[String],
    ) -> EngineResult<Option<Value>> {
        let card = world.instance(source)?;
        let behavior = world.behavior(card)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| super::action_options::activated_of(behavior)).cloned() else {
            return Ok(None);
        };
        if !world.shared_activation_available(actor, card, &ability)? {
            return Ok(None);
        }
        world.context.imperial_filtering_source = Some(source.to_owned());
        world.planned(|world| world.finish_activate(actor, source, None, &ability, None))?;
        if world.context.imperial_filtering_amounts != Some((2.0, 3.0)) {
            return Ok(None);
        }
        guard(world.state.pending.is_some() || !world.state.resume_stack.is_empty()
            || !world.state.response_queue.is_empty(), "handFilteringPreviews: a follow-up branch")?;
        let unsafe_draw = knowledge.total_cards < 2;
        let remaining = knowledge.remaining.as_ref().filter(|entries|
            knowledge.composition_exact && entries.len() <= 64
        );
        if !unsafe_draw && remaining.is_none() {
            return Ok(None);
        }
        let held: Vec<_> = world.hand(actor)?.iter().map(|card| card.id.clone()).collect();
        let cards = if unsafe_draw {
            Vec::new()
        } else {
            let definitions: Vec<_> = remaining.into_iter().flatten()
                .map(|entry| entry.definition_id.as_str()).collect();
            world.imperial_filtering_cards(actor, &definitions)?
        };
        let seat = faction(&world.state, actor)?;
        let after = world.opportunity_power()?;
        let mut power = Vec::new();
        let mut rating = Vec::new();
        for row in before {
            let now = after.iter().find(|candidate| candidate.seat_id == row.seat_id)
                .ok_or_else(|| EngineError::Rejected("A forecast faction changed.".to_owned()))?;
            power.push(json!({"seatId":row.seat_id,"before":number(row.power)?,"after":number(now.power)?,
                "blockedBefore":row.blocked,"blockedAfter":now.blocked}));
            rating.push(json!({"seatId":row.seat_id,"before":row.rating,"after":now.rating}));
        }
        let mut quote = super::helpers::literal::<Map<String, Value>>(json!({
            "sourceRef":source,"rotationRefs":rotations,
            "influenceCost":0.max(seat.applied_influence-seat.temporary_influence-paid),
            "availableInfluence":number(self.payment_spendable(seat)?)?,
            "draw":2,"bottom":3,"unsafeDraw":unsafe_draw,"knowledge":knowledge,
            "baseline":baseline,"cards":cards,"heldRefs":held,"power":power,"rating":rating
        }))?;
        if let Some(sponsor) = sponsor {
            quote.insert("sponsorRef".to_owned(), json!(sponsor));
        }
        Ok(Some(Value::Object(quote)))
    }

    // ts: Engine.handFilteringBottom, on a fresh world containing the chooser's authorized cards.
    pub(super) fn imperial_bottom_quote(
        &self, actor: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        caught((|| {
            let mut world = self.planning_world(actor)?;
            let protected = pending.resume.get("filteringOriginalHandRefs")
                .filter(|value| value.is_array()).cloned()
                .unwrap_or(json!(world.hand(actor)?.iter().map(|card| &card.id).collect::<Vec<_>>()));
            let cards = world.imperial_filtering_cards(actor, &[])?;
            let source = pending.resume.get("sourceId").and_then(Value::as_str)
                .ok_or(EngineError::Invariant("Imperial Telepaths: missing source"))?;
            let remaining = pending.resume.get("remaining").and_then(Value::as_i64)
                .ok_or(EngineError::Invariant("Imperial Telepaths: missing remaining bottom choices"))?;
            Ok(json!({"sourceRef":source,"remaining":remaining,"cards":cards,"protectedRefs":protected}))
        })())
    }

    fn imperial_filtering_cards(&mut self, actor: &str, extra: &[&str]) -> EngineResult<Vec<Value>> {
        if self.context.planning_actor.as_deref() != Some(actor) {
            return Err(EngineError::Invariant("filtering requires the chooser's isolated state"));
        }
        let mut future = Engine::new(self.state.clone(), self.content.clone());
        future.context.planning_actor = Some(actor.to_owned());
        future.state.pending = None;
        future.planned(|future| future.expire_end_of_turn())?;
        if future.state.pending.is_some() {
            return rejected("Unknown end-turn continuation");
        }
        future.state.turn += 1;
        future.state.phase = PhaseName::Conflict;
        for seat in &mut future.state.factions {
            seat.applied_influence = 0;
            seat.temporary_influence = 0;
            seat.conflict_declared = false;
            seat.extra_card_conflict_used = Some(false);
            seat.extra_card_conflicts_used = Some(0);
        }
        self.state.pending = None;
        let mut conflicts = Vec::new();
        for conflict in self.state.conflicts.iter().filter(|conflict|
            !conflict.face_down && !conflict.multi_side && conflict.status == ConflictStateStatus::Initiated
                && conflict.initiator_seat == actor).take(8)
        {
            let mut capacity = 0.0;
            for (option, _) in self.participation_options(actor, conflict)? {
                if option_id(&option).starts_with("support:") {
                    capacity += option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0);
                }
            }
            conflicts.push((conflict.clone(), capacity));
        }
        let mut inputs: Vec<_> = self.hand(actor)?.into_iter().map(|card| (card.id.clone(), None)).collect();
        inputs.extend(extra.iter().map(|definition| (String::new(), Some(*definition))));
        let mut cards = Vec::new();
        for (id, definition_id) in inputs {
            let id = match definition_id {
                Some(definition) => self.make_instance(actor, definition, ZoneName::Hand)?,
                None => id,
            };
            let card = self.instance(&id)?;
            let seat = faction(&self.state, actor)?;
            let definition = self.def(card)?;
            let behavior = self.behavior(card)?;
            let mut sponsor_cost: Option<f64> = None;
            if matches!(definition.primary_type, CardType::Character | CardType::Fleet)
                && self.can_sponsor(seat, card, false, false)?
            {
                for sponsor in self.sponsorship_sponsors(seat, card)? {
                    let quote = self.sponsor_instance_cost(seat, card, None, Some(&sponsor.id), 0.0)?;
                    if let Some(price) = quote.cost()
                        && self.sponsor_affordable(seat, card, sponsor, Some(quote))?
                    {
                        let amount = self.sponsor_payable(seat, &definition, price)?
                            + self.host_rotate_influence_cost(sponsor)?;
                        sponsor_cost = Some(sponsor_cost.map_or(amount, |old| old.min(amount)));
                    }
                }
                if self.faction_may_sponsor(seat, card)?
                    && let Some(price) = self.sponsor_instance_cost(seat, card, None, Some("faction"), 0.0)?.cost()
                {
                    let amount = self.sponsor_payable(seat, &definition, price)?;
                    if amount <= self.payment_spendable(seat)? {
                        sponsor_cost = Some(sponsor_cost.map_or(amount, |old| old.min(amount)));
                    }
                }
            }
            let mut row = Map::new();
            if let Some(cost) = sponsor_cost {
                row.insert("sponsorCost".to_owned(), json!(number(cost)?));
            }
            if behavior.as_ref().and_then(|behavior| behavior.event.as_ref()).is_some_and(|event|
                event.target == crate::model::EventBehaviorTarget::NoneValue
                    && event.choose_influence.is_none() && event.variable_influence.is_none())
                && self.event_play_legal(actor, card)?
            {
                row.insert("eventCost".to_owned(), json!(number(self.event_influence_cost(actor, card, None)?)?));
            }
            if let Some(saved) = future.state.instances.get_mut(&card.id) {
                let prior = std::mem::replace(saved, card.clone());
                let future_card = future.instance(&card.id)?;
                let allowed = future.card_conflict_offer_legal(actor, future_card, false, future.open_conflict_declarations())?
                    && future.declaration_source_available(actor, &format!("declare:{}", card.id))?;
                *future.instance_mut(&card.id)? = prior;
                row.insert("declarationAllowed".to_owned(), json!(allowed));
            } else {
                future.state.instances.insert(card.id.clone(), card.clone())?;
                let future_card = future.instance(&card.id)?;
                let allowed = future.card_conflict_offer_legal(actor, future_card, false, future.open_conflict_declarations())?
                    && future.declaration_source_available(actor, &format!("declare:{}", card.id))?;
                future.state.instances.remove(&card.id);
                row.insert("declarationAllowed".to_owned(), json!(allowed));
            }
            row.insert("card".to_owned(), self.planning_card_view(card)?);
            row.insert("identityAvailable".to_owned(), json!(self.identity_allows(&definition, Some(actor))?));
            let mut live_support = Vec::new();
            if sponsor_cost.is_some() && definition.primary_type == CardType::Character
                && behavior.as_ref().and_then(|behavior| behavior.character.as_ref()).is_none_or(|character|
                    serde_json::to_value(character).is_ok_and(|value| value.as_object().is_some_and(Map::is_empty)))
                && !conflicts.is_empty()
            {
                let mut probe = Engine::new(self.state.clone(), self.content.clone());
                probe.context.planning_actor = Some(actor.to_owned());
                let virtual_card = probe.instance_mut(&card.id)?;
                virtual_card.zone = ZoneName::Support;
                virtual_card.face_down = false;
                virtual_card.rotated = false;
                virtual_card.neutralized = false;
                for (conflict, other_support) in &conflicts {
                    let id = format!("support:{}:{}",card.id,conflict.id);
                    let mut amount = 0.0_f64;
                    for (option, _) in probe.participation_options(actor, conflict)? {
                        if option_id(&option) == id {
                            amount = amount.max(option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0));
                        }
                    }
                    live_support.push(json!({"conflictId":conflict.id,"amount":number(amount)?,
                        "otherSupport":number(*other_support)?}));
                }
            }
            row.insert("liveSupport".to_owned(), json!(live_support));
            cards.push(Value::Object(row));
            if definition_id.is_some() {
                self.state.instances.remove(&id);
            }
        }
        Ok(cards)
    }

    // ts: Engine.characterOpportunityContext
    pub(super) fn character_opportunity_context(&self, actor: &str) -> EngineResult<Context> {
        let initial = self.planning_world(actor)?;
        let control = initial.opportunity_control(actor, &BTreeSet::new())?;
        let power = initial.opportunity_power()?;
        let before = initial.known_transfers_with_war_agenda(actor)?;
        let seat = faction(&initial.state, actor)?;
        let paid = seat.applied_influence - seat.temporary_influence;
        Ok(Context {
            initial,
            control,
            power,
            before,
            paid,
        })
    }

    // ts: Engine.controlMeasure, as actionOpportunityControlMeasure asks it
    pub(super) fn opportunity_control(
        &self,
        actor: &str,
        excluded: &BTreeSet<String>,
    ) -> EngineResult<Control> {
        self.opportunity_control_with(actor, excluded, false)
    }

    // ts: Engine.controlMeasure(actor, true, fleets, false, excluded)
    /// `fleets` also measures the attacks of ready fleets.
    pub(super) fn opportunity_control_with(
        &self,
        actor: &str,
        excluded: &BTreeSet<String>,
        fleets: bool,
    ) -> EngineResult<Control> {
        let conflicts: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && !conflict.face_down
                    && !conflict.multi_side
            })
            .take(8)
            .collect();
        let mut margins = Vec::new();
        for conflict in &conflicts {
            if excluded.contains(&conflict.id) || self.conflict_estimate_blocked(conflict) {
                continue;
            }
            let (support, opposition) = self.conflict_strength(conflict)?;
            let mut capacities = Vec::new();
            for seat in active_factions(&self.state) {
                let options = self.participation_options(&seat.seat_id, conflict)?;
                let total = |prefix: &str| -> f64 {
                    options
                        .iter()
                        .filter(|(option, _)| option_id(option).starts_with(prefix))
                        .filter_map(|(option, _)| {
                            option.get("participationStrength").and_then(Value::as_f64)
                        })
                        .sum()
                };
                capacities.push((seat.seat_id.clone(), total("support:"), total("oppose:")));
            }
            margins.push(Margin {
                conflict_id: conflict.id.clone(),
                margin: support - opposition,
                capacities,
            });
        }
        let threats = self.attack_threats(&conflicts, fleets)?;
        for seat in active_factions(&self.state) {
            self.power_of(seat)?;
            self.standard_victory_blocked(seat)?;
        }
        let assets = controlled(&self.state.instances, actor)
            .filter(|card| card_in_play(card))
            .map(|card| Asset {
                id: card.id.clone(),
                damage: card.normal_damage,
                neutralized: card.neutralized,
            })
            .collect();
        Ok(Control {
            margins,
            threats,
            assets,
        })
    }

    // ts: Engine.controlMeasure, the threats
    /// What each ready character's attack would deal to each opposing participant, at most 32
    /// pairs. The proposal's serial number is not consumed, as TypeScript puts it back.
    fn attack_threats(&self, conflicts: &[&ConflictState], fleets: bool) -> EngineResult<Vec<Threat>> {
        let turn = self.state.turn;
        let mut pairs = Vec::new();
        for conflict in conflicts {
            for attacker in self.state.instances.values() {
                if pairs.len() >= 32 {
                    break;
                }
                // `attackTargets` is empty for a card neutralized this turn.
                if !self.in_play(attacker)
                    || attacker.rotated
                    || attacker.neutralized
                    || !(self.def(attacker)?.primary_type == CardType::Character
                        || fleets && self.def(attacker)?.primary_type == CardType::Fleet)
                    || attacker.neutralized_at_turn == Some(turn)
                {
                    continue;
                }
                for target in self.attack_targets(attacker, conflict, &attacker.controller_seat)? {
                    if target.controller_seat == attacker.controller_seat {
                        continue;
                    }
                    if pairs.len() >= 32 {
                        break;
                    }
                    let ability: AbilityName =
                        serde_json::from_value(json!(conflict.r#type)).map_err(|_| {
                            EngineError::Unsupported("controlMeasure: a conflict type attack")
                        })?;
                    let amount = self.outgoing_damage(attacker, ability)?
                        + self.strife_attack_damage(attacker, Some(target))?
                        + self.attack_outgoing_bonus(attacker)?
                        + self.character_attack_modifier(
                            attacker,
                            Some(target),
                            Some(ability),
                            true,
                            true,
                        )?;
                    let key = format!("{}|{}|{}", conflict.id, attacker.id, target.id);
                    pairs.push((key, attacker, target, amount, ability));
                }
            }
        }
        guard(
            !pairs.is_empty()
                && self
                    .state
                    .attack_context
                    .as_ref()
                    .is_some_and(|context| context.captain_protection.is_some()),
            "attackDamageProposal: captain protection",
        )?;
        let mut threats = Vec::new();
        for (key, attacker, target, amount, ability) in pairs {
            let packet = Packet {
                attack: true,
                amount,
                ability: Some(ability),
                force_half: false,
                was_attacked: true,
                redirected: false,
                ignore_resistance: false,
                reduction: 0.0,
                allocated_amount: None,
                original_target_id: target.id.clone(),
                original_target_generation: target.entry_generation,
            };
            let damage = self.attack_packet_amount(packet, target, Some(attacker))?;
            let neutralized = damage > 0.0
                && target.normal_damage as f64 + damage >= self.neutralization_threshold(target)?;
            threats.push(Threat {
                key,
                attacker: attacker.id.clone(),
                target: target.id.clone(),
                seat_id: target.controller_seat.clone(),
                damage,
                neutralized,
            });
        }
        Ok(threats)
    }

    // ts: Engine.opportunityPower
    pub(super) fn opportunity_power(&self) -> EngineResult<Vec<PowerRow>> {
        active_factions(&self.state)
            .map(|seat| {
                Ok(PowerRow {
                    seat_id: seat.seat_id.clone(),
                    power: self.power_of(seat)?,
                    blocked: self.standard_victory_blocked(seat)?,
                    rating: seat.influence_rating,
                })
            })
            .collect()
    }

    // ts: Engine.actionOpportunityPreview, for a lead
    /// `None` is TypeScript's `undefined`: no preview for this option.
    fn lead_opportunity_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        fleet_id: &str,
        context: &Context,
    ) -> EngineResult<Option<Value>> {
        let discounted = self.behavior(source)?.is_some_and(|behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|c| c.sponsor_discount_while_leading.is_some())
        });
        guard(discounted, "actionOpportunityPreview: a discounted leader")?;
        let preview = caught(self.measure_lead(actor, source, fleet_id, context))?;
        Ok(preview.flatten())
    }

    fn measure_lead(
        &self,
        actor: &str,
        source: &CardInstance,
        fleet_id: &str,
        context: &Context,
    ) -> EngineResult<Option<Value>> {
        let initial = &context.initial;
        let before_view = match initial.state.instances.get(fleet_id) {
            Some(fleet) => initial.planning_card_view(fleet)?,
            None => return Ok(None),
        };
        let mut world = initial.clone();
        let Some((character, fleet)) = world
            .state
            .instances
            .get(&source.id)
            .map(|card| (card.id.clone(), fleet_id.to_owned()))
        else {
            return Ok(None);
        };
        world.planned(|world| world.resolve_lead(actor, &character, &fleet))?;
        if let Some(pending) = world.state.pending.as_ref() {
            // The preview walks only a lead's own prompts; any other flow ends it.
            let flow = pending.flow().unwrap_or("");
            guard(
                matches!(
                    flow,
                    "activate-target"
                        | "activate-led-fleet"
                        | "signed-delta"
                        | "tension-destination"
                        | "activate-purge-mark"
                ),
                "actionOpportunityPreview: a lead prompt",
            )?;
            return Ok(None);
        }
        if !world.state.resume_stack.is_empty()
            || world.state.random_state != initial.state.random_state
            || !world.state.random_log.is_empty()
        {
            return Ok(None);
        }
        let plan = Self::fleet_opportunity_plan(actor, fleet_id, context, &world, before_view)?;
        Ok(Some(json!({"kind":"lead","sourceRef":source.id,"before":context.before,"plans":[plan]})))
    }

    pub(super) fn lennan_opportunity(
        &self, actor: &str, source: &CardInstance, selected: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(None);
        };
        self.lennan_opportunity_with(actor, source, selected, &context)
    }

    fn lennan_opportunity_with(
        &self, actor: &str, source: &CardInstance, selected: Option<&str>, context: &Context,
    ) -> EngineResult<Option<Value>> {
        Ok(caught(self.measure_lennan(actor, source, selected, context))?.flatten())
    }

    fn measure_lennan(
        &self, actor: &str, source: &CardInstance, selected: Option<&str>, context: &Context,
    ) -> EngineResult<Option<Value>> {
        let initial = &context.initial;
        let Some(card) = initial.state.instances.get(&source.id) else { return Ok(None); };
        let behavior = initial.behavior(card)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| super::action_options::activated_of(behavior))
            .filter(|ability| super::activation_options::lennan_repair(ability))
        else {
            return Ok(None);
        };
        if !initial.shared_activation_available(actor, card, ability)? {
            return Ok(None);
        }
        let mut targets = initial.lennan_repair_targets(actor, card)?;
        if let Some(selected) = selected {
            targets.retain(|id| id == selected);
        }
        guard(targets.len() > 16, "actionOpportunityPreview: too many led fleets")?;
        let implicit = selected.is_none() && targets.len() == 1;
        let mut plans = Vec::new();
        for fleet in targets {
            let before = initial.planning_card_view(initial.instance(&fleet)?)?;
            let mut world = initial.clone();
            world.planned(|world| world.finish_activate(actor, &source.id, Some(&fleet), ability, None))?;
            guard(world.state.pending.is_some() || !world.state.response_queue.is_empty()
                || !world.state.resume_stack.is_empty(), "actionOpportunityPreview: a led-fleet repair continuation")?;
            if world.state.random_state != initial.state.random_state || !world.state.random_log.is_empty() {
                return Ok(None);
            }
            let mut plan = Self::fleet_opportunity_plan(actor, &fleet, context, &world, before)?;
            if implicit && let Some(fields) = plan.as_object_mut() {
                fields.shift_remove("targetRef");
            }
            plans.push(plan);
        }
        Ok((!plans.is_empty()).then(|| json!({
            "kind":"repair-led-fleet","sourceRef":source.id,"before":context.before,"plans":plans
        })))
    }

    // ts: Engine.actionOpportunityPreview
    /// One quote: a lead when `lead` names the fleet, else the source's activation.
    pub(crate) fn action_opportunity_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        selection: &Selection,
        lead: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let kind = match lead {
            Some(_) => "lead",
            None => match id.as_deref().and_then(activation_opportunity_kind) {
                Some(kind) => kind,
                None => return Ok(None),
            },
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if kind == "extra-conflict" {
            return self.extra_conflict_opportunity_preview(actor, source, None, None);
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(None);
        };
        match (kind, lead) {
            ("lead", Some(fleet)) => self.lead_opportunity_preview(actor, source, fleet, &context),
            ("repair-led-fleet", _) => self.lennan_opportunity_with(actor, source, selection.target.as_deref(), &context),
            _ => Ok(caught(self.measure_activation(actor, source, kind, selection, &context))?.flatten()),
        }
    }

    // ts: Engine.actionOpportunityChoices
    /// Each option of an activation's own prompt gets the quote of its stage's selection. A
    /// rejected context leaves the options as they are; a rejected quote leaves that option
    /// without one.
    pub(crate) fn action_opportunity_choices(
        &self,
        actor: &str,
        source: &CardInstance,
        options: &mut [Value],
        selection: &Selection,
        stage: Stage,
    ) -> EngineResult<()> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let Some(kind) = id.as_deref().and_then(activation_opportunity_kind) else { return Ok(()) };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(());
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(());
        };
        let mut quotes = Vec::with_capacity(options.len());
        for option in options.iter() {
            let id = option_id(option);
            let mut pick = selection.clone();
            match stage {
                Stage::Target => pick.target = Some(id.to_owned()),
                Stage::Sign => pick.signed = Some(id.get(6..).unwrap_or("").parse().unwrap_or(f64::NAN)),
                Stage::Destination => pick.destination = Some(id.get(5..).unwrap_or("").to_owned()),
                Stage::Mark => pick.mark = Some(id.to_owned()),
            }
            let quote = match kind {
                "extra-conflict" => self.extra_conflict_opportunity_preview(actor, source, Some(&context), None)?,
                "repair-led-fleet" => self.lennan_opportunity_with(actor, source, pick.target.as_deref(), &context)?,
                _ => caught(self.measure_activation(actor, source, kind, &pick, &context))?.flatten(),
            };
            quotes.push(quote);
        }
        for (option, quote) in options.iter_mut().zip(quotes) {
            if let Some(fields) = option.as_object_mut() {
                match quote {
                    Some(quote) => {
                        fields.insert("actionOpportunity".to_owned(), quote);
                    }
                    None => {
                        fields.shift_remove("actionOpportunity");
                    }
                }
            }
        }
        Ok(())
    }

    // ts: Engine.actionOpportunityPreview, for an activation
    fn measure_activation(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: &str,
        selection: &Selection,
        context: &Context,
    ) -> EngineResult<Option<Value>> {
        let initial = &context.initial;
        let player_tension = self.behavior(source)?.is_some_and(|b| b.id == "character.player-tension-signed-1");
        let recruits = if kind == "purge-mark" { initial.planning_recruitments(actor)? } else { Vec::new() };
        let mut q = initial.what_if_world(actor);
        let Some(card) = q.state.instances.get(&source.id).cloned() else { return Ok(None) };
        let behavior = q.behavior(&card)?;
        let Some(ability) = behavior.as_ref().and_then(|b| super::action_options::activated_of(b)) else {
            return Ok(None);
        };
        if !q.shared_activation_available(actor, &card, ability)? {
            return Ok(None);
        }
        let ability = ability.clone();
        if let Some(target) = selection.target.as_deref() {
            let supported = super::activation_options::supported(&ability)?;
            if !q.activation_target_legal(actor, &card, supported, q.state.instances.get(target), Some(target))? {
                return Ok(None);
            }
            q.context.signed_amount = match selection.signed {
                Some(amount) => Some(super::helpers::safe_integer(amount, "actionOpportunityPreview: a signed amount")?),
                None => None,
            };
            let finished = q.planned(|q| q.finish_activate_with_destination(
                actor, &source.id, Some(target), &ability, None, None, selection.mark.as_deref(),
                selection.destination.as_deref(),
            ));
            q.context.signed_amount = None;
            finished?;
        } else {
            q.planned(|q| q.resolve_action(actor, &format!("activate:{}", source.id)))?;
        }
        let mut walk = ActivationWalk {
            actor,
            source: &source.id,
            kind,
            context,
            recruits: &recruits,
            nodes: 0,
            max_nodes: if player_tension { 96 } else { 48 },
            max_plans: if player_tension { 32 } else { 16 },
            plans: Vec::new(),
        };
        let complete = walk.step(q, selection.fields()?, 0)?;
        Ok((complete && !walk.plans.is_empty()).then(|| {
            json!({"kind": kind, "sourceRef": source.id, "before": context.before, "plans": walk.plans})
        }))
    }

    // ts: Engine.characterOpportunityPreview (one source of characterOpportunityPreviews)
    /// Narn Agitator, Khamak and Jeffrey Sinclair (with known Minbari wars): what the action changes.
    pub(crate) fn character_opportunity(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if self.behavior(source)?.is_some_and(|b| b.id == "character.jeffrey-sinclair")
            && self.known_jeffrey_war_tensions()?.len() > 8
        {
            return Ok(None);
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(None);
        };
        Ok(caught(self.measure_character(actor, source, &context))?.flatten())
    }

    // ts: Engine.characterOpportunityPreviews
    /// By source ID; a source without a preview has no entry.
    pub(crate) fn character_opportunity_previews(
        &self,
        actor: &str,
        sources: &[&CardInstance],
    ) -> EngineResult<Map<String, Value>> {
        let mut out = Map::new();
        if self.context.planning_actor.is_some() {
            return Ok(out);
        }
        let mut eligible = Vec::new();
        for source in sources {
            if source.controller_seat != actor || !matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(behavior) = behavior.as_ref().filter(|b| {
                matches!(b.id.as_str(), "character.narn-agitator" | "character.khamak" | "character.jeffrey-sinclair")
            }) else {
                continue;
            };
            if let Some(ability) = super::action_options::activated_of(behavior)
                && self.shared_activation_available(actor, source, ability)?
            {
                eligible.push((*source, behavior.id == "character.jeffrey-sinclair"));
            }
        }
        if eligible.is_empty() || !self.public_development_quote_safe() {
            return Ok(out);
        }
        let mut measured = Vec::new();
        for (source, sinclair) in eligible {
            if !sinclair {
                measured.push(source);
                continue;
            }
            let wars = self.known_jeffrey_war_tensions()?;
            if wars.is_empty() {
                out.insert(source.id.clone(), json!({"kind": "no-war-tension", "sourceRef": source.id}));
            } else if wars.len() <= 8 {
                measured.push(source);
            }
        }
        if measured.is_empty() {
            return Ok(out);
        }
        let Some(context) = caught(self.character_opportunity_context(actor))? else {
            return Ok(out);
        };
        for source in measured {
            if let Some(preview) = caught(self.measure_character(actor, source, &context))?.flatten() {
                out.insert(source.id.clone(), preview);
            }
        }
        Ok(out)
    }

    // ts: Engine.knownJeffreyWarTensions
    pub(super) fn known_jeffrey_war_tensions(&self) -> EngineResult<Vec<String>> {
        let mut out = Vec::new();
        for c in &self.state.conflicts {
            let Some(target) = c.target_faction_seat.as_deref().filter(|t| !t.is_empty()) else { continue };
            if c.status == ConflictStateStatus::Initiated
                && !c.face_down
                && c.war
                && faction(&self.state, target)?.race == "Minbari"
                && faction(&self.state, &c.initiator_seat)?.race == "Human"
            {
                out.push(c.id.clone());
            }
        }
        Ok(out)
    }

    fn character_measure(&self, actor: &str, source: &str, context: &Context) -> EngineResult<Value> {
        let covered: BTreeSet<String> = context
            .before
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
        let seat = faction(&self.state, actor)?;
        Ok(json!({
            "influenceCost": (seat.applied_influence - seat.temporary_influence - context.paid).max(0),
            "power": self.opportunity_power_delta(&context.power)?,
            "rating": self.opportunity_rating_delta(&context.power)?,
            "after": self.known_transfers_with_war_agenda(actor)?,
            "impact": control_delta(&context.control, &self.opportunity_control(actor, &covered)?, source)?,
        }))
    }

    fn measure_character(&self, actor: &str, source: &CardInstance, context: &Context) -> EngineResult<Option<Value>> {
        let kind = match self.behavior(source)?.as_ref().map(|b| b.id.as_str()) {
            Some("character.narn-agitator") => "agitator",
            Some("character.khamak") => "recruit-discount",
            Some("character.jeffrey-sinclair") => "tension-protection",
            _ => return Ok(None),
        };
        if source.zone == ZoneName::Hand {
            return Ok(None);
        }
        let initial = &context.initial;
        let mut q = initial.what_if_world(actor);
        let Some(card) = q.state.instances.get(&source.id).cloned() else { return Ok(None) };
        let behavior = q.behavior(&card)?;
        let Some(ability) = behavior.as_ref().and_then(|b| super::action_options::activated_of(b)) else {
            return Ok(None);
        };
        if !q.shared_activation_available(actor, &card, ability)? {
            return Ok(None);
        }
        q.planned(|q| q.finish_activate(actor, &source.id, None, ability, None))?;
        let mut settled: Option<Engine> = None;
        q.replacement_followup_branches(actor, 1, &mut |done, _| {
            settled = Some(done.clone());
            Ok(())
        })?;
        let Some(active) = settled else { return Ok(None) };
        let mut out = Map::new();
        out.insert("kind".to_owned(), json!(kind));
        out.insert("sourceRef".to_owned(), json!(source.id));
        out.insert("before".to_owned(), json!(context.before));
        out.insert("activation".to_owned(), active.character_measure(actor, &source.id, context)?);
        let mut recruits = Vec::new();
        if kind == "tension-protection" {
            let wars = initial.known_jeffrey_war_tensions()?;
            if wars.len() > 8 {
                return Ok(None);
            }
            if !wars.is_empty() {
                let mut prior = initial.what_if_world(actor);
                let mut next = active.what_if_world(actor);
                for id in &wars {
                    prior.bump_war_tension(id)?;
                    next.bump_war_tension(id)?;
                }
                out.insert("tensionProtection".to_owned(), json!({
                    "conditional": true, "conflictRefs": wars,
                    "before": prior.character_measure(actor, &source.id, context)?,
                    "after": next.character_measure(actor, &source.id, context)?,
                }));
            }
        }
        if kind == "recruit-discount" {
            let old = initial.planning_recruitment_quotes(actor, &[CardType::Character], &[])?;
            let next = active.planning_recruitment_quotes(actor, &[CardType::Character], &[])?;
            let view = |row: &Value| row.get("card").and_then(|c| c.get("viewRef")).and_then(Value::as_str).map(str::to_owned);
            let cost = |row: &Value| row.get("cost").and_then(Value::as_f64);
            let old_cost = |reference: &Option<String>| old.iter().find(|row| view(row) == *reference).and_then(cost);
            let mut candidates: Vec<&Value> = next
                .iter()
                .filter(|a| {
                    cost(a).is_some_and(|after| {
                        old.iter().any(|b| view(b) == view(a) && cost(b).is_none_or(|before| before > after))
                    })
                })
                .collect();
            let saving = |row: &Value| old_cost(&view(row)).unwrap_or(30.0) - cost(row).unwrap_or(0.0);
            candidates.sort_by(|a, b| saving(b).partial_cmp(&saving(a)).unwrap_or(std::cmp::Ordering::Equal));
            candidates.truncate(4);
            let people = initial.clone().control_measure(actor, true)?;
            for candidate in candidates {
                let Some(reference) = view(candidate) else { continue };
                let prior_cost = old_cost(&Some(reference.clone()));
                let before = if prior_cost.is_some() {
                    self.recruit_purchases(actor, initial, &reference, &people, context, &source.id)?
                } else {
                    Vec::new()
                };
                if prior_cost.is_some() && before.is_empty() {
                    continue;
                }
                let after = self.recruit_purchases(actor, &active, &reference, &people, context, &source.id)?;
                if !after.is_empty() {
                    recruits.push(json!({"cardRef": reference, "before": before, "after": after}));
                }
            }
        }
        out.insert("recruits".to_owned(), Value::Array(recruits));
        Ok(Some(Value::Object(out)))
    }

    /// `purchases` of characterOpportunityPreview: the two cheapest native sponsorships of a card.
    fn recruit_purchases(
        &self,
        actor: &str,
        world: &Engine,
        reference: &str,
        people: &Value,
        context: &Context,
        source: &str,
    ) -> EngineResult<Vec<Value>> {
        let card = world.instance(reference)?;
        let seat = faction(&world.state, actor)?;
        let definition = world.def(card)?;
        let spendable = self.payment_spendable(seat)?;
        let mut payments: Vec<(String, f64, f64)> = Vec::new();
        for sponsor in world.sponsorship_sponsors(seat, card)? {
            let price = world.sponsor_cost(seat, &definition, None, Some(&sponsor.id), 0.0)?;
            let Some(cost) = price.cost() else { continue };
            if !world.sponsor_affordable(seat, card, sponsor, Some(price))? {
                continue;
            }
            let named = world.named_sponsor_discount(sponsor, &definition)? != 0.0;
            let fee = if named { 0.0 } else { world.host_rotate_influence_cost(sponsor)? };
            let rotation = if named {
                0.0
            } else {
                people.get("margins").and_then(Value::as_array).into_iter().flatten().map(|margin| {
                    margin.get("people").and_then(Value::as_array).into_iter().flatten()
                        .filter(|p| p.get("ref").and_then(Value::as_str) == Some(sponsor.id.as_str()))
                        .filter_map(|p| p.get("strength").and_then(Value::as_f64))
                        .fold(0.0_f64, f64::max)
                }).sum()
            };
            payments.push((sponsor.id.clone(), world.sponsor_payable(seat, &definition, cost)? + fee, rotation));
        }
        if let Some(cost) = world.sponsor_cost(seat, &definition, None, Some("faction"), 0.0)?.cost()
            && world.faction_may_sponsor(seat, card)?
            && world.sponsor_payable(seat, &definition, cost)? <= spendable
        {
            payments.push(("faction".to_owned(), world.sponsor_payable(seat, &definition, cost)?, 0.0));
        }
        payments.retain(|(_, cost, _)| *cost <= spendable);
        payments.sort_by(|a, b| {
            a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal)
                .then(a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
        });
        payments.truncate(2);
        let mut plans = Vec::new();
        for (sponsor, _, _) in payments {
            let mut native = world.what_if_world(actor);
            match native.planned(|native| native.finish_sponsor_phased(actor, reference, &sponsor, actor, true)) {
                Err(EngineError::Rejected(_)) => continue,
                other => other?,
            }
            let walked = native.replacement_followup_branches(actor, 1, &mut |done, _| {
                plans.push(done.character_measure(actor, source, context)?);
                Ok(())
            });
            match walked {
                Err(EngineError::Rejected(_)) => {}
                other => other?,
            }
        }
        Ok(plans)
    }

    fn fleet_opportunity_plan(
        actor: &str, fleet_id: &str, context: &Context, world: &Self, before_view: Value,
    ) -> EngineResult<Value> {
        let covered: BTreeSet<String> = context
            .before
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
        let after = world.opportunity_control(actor, &covered)?;
        let impact = control_delta(&context.control, &after, fleet_id)?;
        let seat = faction(&world.state, actor)?;
        let cost = 0.max(seat.applied_influence - seat.temporary_influence - context.paid);
        let now = world.opportunity_power()?;
        let mut power = Vec::new();
        let mut rating = Vec::new();
        for before in &context.power {
            let current = now
                .iter()
                .find(|row| row.seat_id == before.seat_id)
                .ok_or(EngineError::Invariant("opportunityPowerDelta: a seat"))?;
            power.push(json!({
                "seatId": before.seat_id,
                "before": number(before.power)?,
                "after": number(current.power)?,
                "blockedBefore": before.blocked,
                "blockedAfter": current.blocked,
            }));
            rating.push(json!({
                "seatId": before.seat_id,
                "before": before.rating,
                "after": faction(&world.state, &before.seat_id)?.influence_rating,
            }));
        }
        let mut fleet_change = Map::new();
        fleet_change.insert("before".to_owned(), before_view);
        if let Some(card) = world.state.instances.get(fleet_id)
            && world.in_play(card)
        {
            fleet_change.insert("after".to_owned(), world.planning_card_view(card)?);
        }
        Ok(json!({
            "targetRef": fleet_id,
            "outcome": {
                "influenceCost": cost,
                "power": power,
                "rating": rating,
                "after": world.known_transfers_with_war_agenda(actor)?,
                "impact": impact,
            },
            "fleet": fleet_change,
            "recruits": [],
        }))
    }

    // ts: damageReadout (damage-readout.ts)
    /// Why a harmed card's displayed abilities differ from its undamaged ones. `None` is
    /// TypeScript's `undefined`: an unharmed card, or harm that changes no ability.
    pub(crate) fn damage_readout(
        &self,
        card: &CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Option<Value>> {
        if card.normal_damage <= 0 && card.severe_damage <= 0 && !card.neutralized {
            return Ok(None);
        }
        let reader = self.reader();
        let ignores_damage = card.ignore_normal_damage_until_eot.unwrap_or(false)
            || reader.action_grant_amount(card, ActionGrantKind::IgnoreDamage, None)? > 0
            || (reader
                .definition_behavior(definition)?
                .is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|character| {
                        character.ignores_damage_ability_reduction.unwrap_or(false)
                    })
                })
                && !reader.card_text_blanked(card)?);
        let mut lines = Vec::new();
        for (name, ability) in CARD_ABILITIES {
            let before = reader.pre_damage_ability(card, definition, ability, &[])?;
            let current = reader.current_ability(card, definition, ability)?;
            if before > 0.0 || current > 0.0 {
                lines.push((name, before, current));
            }
        }
        let matches = |expected: &dyn Fn(f64) -> f64| {
            lines
                .iter()
                .all(|(_, before, current)| *current == expected(*before))
        };
        let unchanged = |before: f64| before;
        let damage = card.normal_damage as f64;
        let kind = if card.neutralized {
            "neutralized"
        } else if ignores_damage && card.normal_damage > 0 {
            if matches(&unchanged) {
                "ignored"
            } else {
                "altered"
            }
        } else if card.normal_damage > 0 {
            if matches(&|before| 0f64.max(before - damage)) {
                "ordinary"
            } else {
                "altered"
            }
        } else if card.severe_damage > 0 {
            if matches(&unchanged) {
                "severe"
            } else {
                "altered"
            }
        } else {
            return Ok(None);
        };
        if kind != "neutralized" && kind != "severe" && lines.is_empty() {
            return Ok(None);
        }
        let mut abilities = Vec::new();
        for (name, before, current) in lines {
            abilities.push(json!({
                "ability": name,
                "beforeDamage": number(before)?,
                "current": number(current)?,
            }));
        }
        Ok(Some(json!({
            "kind": kind,
            "normalDamage": card.normal_damage,
            "severeDamage": card.severe_damage,
            "neutralized": card.neutralized,
            "abilities": abilities,
        })))
    }

    /// The card view of a card the probe harms first, as no fixture board does for every card.
    pub(crate) fn probe_harmed_card_view(&mut self, id: &str, harm: &str) -> EngineResult<Value> {
        let card = self
            .state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("probe: no such card"))?;
        match harm {
            "normal" => card.normal_damage += 1,
            "severe" => card.severe_damage += 1,
            "neutralized" => card.neutralized = true,
            _ => {
                card.normal_damage += 2;
                card.ignore_normal_damage_until_eot = Some(true);
            }
        }
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("probe: no such card"))?;
        self.planning_card_view(card)
    }

    // ts: Engine.planningCardView
    pub(crate) fn planning_card_view(&self, card: &CardInstance) -> EngineResult<Value> {
        let definition = self.def(card)?;
        let readout = self.damage_readout(card, definition.as_ref())?;
        let mut view = Map::new();
        let serialize = |value: Result<Value, serde_json::Error>| {
            value.map_err(|error| EngineError::Unrepresentable(format!("a card view: {error}")))
        };
        view.insert("viewRef".to_owned(), json!(card.id));
        view.insert("definitionId".to_owned(), json!(card.definition_id));
        view.insert("name".to_owned(), json!(definition.name));
        view.insert(
            "primaryType".to_owned(),
            serialize(serde_json::to_value(definition.primary_type))?,
        );
        view.insert("ownerSeat".to_owned(), json!(card.owner_seat));
        view.insert("controllerSeat".to_owned(), json!(card.controller_seat));
        view.insert(
            "zone".to_owned(),
            serialize(serde_json::to_value(card.zone))?,
        );
        view.insert("rotated".to_owned(), json!(card.rotated));
        view.insert("neutralized".to_owned(), json!(card.neutralized));
        view.insert("normalDamage".to_owned(), json!(card.normal_damage));
        view.insert("severeDamage".to_owned(), json!(card.severe_damage));
        view.insert("marks".to_owned(), self.visible_applied_marks(card)?);
        view.insert("hidden".to_owned(), json!(false));
        // `race` is `string | null`: a card without one carries the null.
        view.insert("race".to_owned(), json!(self.race(card)?));
        view.insert("printedCost".to_owned(), json!(definition.printed_cost));
        view.insert(
            "effectiveTraits".to_owned(),
            json!(self.effective_bold_traits(card)?),
        );
        let mut abilities = Map::new();
        for (name, ability) in CARD_ABILITIES {
            let value = self
                .reader()
                .current_ability(card, definition.as_ref(), ability)?;
            abilities.insert(name.to_owned(), number(value)?);
        }
        view.insert("abilities".to_owned(), Value::Object(abilities));
        if let Some(readout) = readout {
            view.insert("damageReadout".to_owned(), readout);
        }
        if self.host_text_blanked(card)? {
            view.insert("textBlanked".to_owned(), json!(true));
        }
        Ok(Value::Object(view))
    }

    // ts: Engine.visibleAppliedMarks
    pub(crate) fn visible_applied_marks(&self, card: &CardInstance) -> EngineResult<Value> {
        let mut marks = match serde_json::to_value(&card.marks) {
            Ok(Value::Object(marks)) => marks,
            _ => return Err(EngineError::Invariant("visibleAppliedMarks: the marks")),
        };
        let reader = self.reader();
        let mut attached = Vec::new();
        for source in reader.attached_cards(&card.id) {
            if !self.in_play(source) || source.neutralized || source.face_down {
                continue;
            }
            let behavior = self.behavior(source)?;
            let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
            let grants = enhancement.and_then(|e| e.host_marks.clone());
            let aftermath_grants = behavior
                .as_ref()
                .and_then(|b| b.aftermath.as_ref()?.host_grants_printed_marks)
                == Some(true);
            let grants_printed = aftermath_grants
                || enhancement.and_then(|e| e.host_grants_printed_marks) == Some(true);
            if (grants.is_none() && !grants_printed)
                || (!aftermath_grants && self.host_text_blanked(source)?)
            {
                continue;
            }
            let printed = if grants_printed {
                Some(self.def(source)?.printed_marks.clone())
            } else {
                None
            };
            let diverted = source.unsung_host_diversions.as_ref().filter(|diversion| {
                grants_printed
                    && diversion.generation == source.entry_generation
                    && diversion.host_id == card.id
                    && diversion.host_generation == card.entry_generation
            });
            attached.push((source, grants, printed, diverted));
        }
        let mut ambassador = Vec::new();
        if faction(&self.state, &card.controller_seat)?
            .ambassador_instance_id
            .as_deref()
            == Some(card.id.as_str())
        {
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && source.controller_seat == card.controller_seat
                    && self.behavior(source)?.is_some_and(|b| {
                        b.group.as_ref().is_some_and(|group| {
                            group.ambassador_grants_printed_marks == Some(true)
                        })
                    })
                    && !self.host_text_blanked(source)?
                {
                    ambassador.push(self.def(source)?.printed_marks.clone());
                }
            }
        }
        let definition = self.def(card)?;
        let behavior = self.behavior(card)?;
        for (name, mark) in [
            ("strife", MarkName::Strife),
            ("shadow", MarkName::Shadow),
            ("vorlon", MarkName::Vorlon),
            ("destiny", MarkName::Destiny),
            ("doom", MarkName::Doom),
            ("conspiracy", MarkName::Conspiracy),
        ] {
            let of = |value: &crate::model::PublicCardMarks| -> EngineResult<f64> {
                let value = serde_json::to_value(value)
                    .map_err(|error| EngineError::InvalidContent(format!("marks: {error}")))?;
                Ok(value.get(name).and_then(Value::as_f64).unwrap_or(0.0))
            };
            let optional = |value: Option<&crate::model::PublicCardMarks>| -> EngineResult<f64> {
                value.map_or(Ok(0.0), of)
            };
            let from_behavior = behavior.as_ref().is_some_and(|b| {
                b.symbolic_marks == Some(true)
                    || b.group.as_ref().is_some_and(|group| {
                        group.entry_character_marks.is_some()
                            || group.ambassador_grants_printed_marks == Some(true)
                    })
            });
            let conditional = behavior.as_ref().is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    e.host_mark_while_participating_using
                        .as_ref()
                        .and_then(|rule| serde_json::to_value(rule).ok())
                        .and_then(|rule| {
                            rule.get("mark").and_then(Value::as_str).map(str::to_owned)
                        })
                        .as_deref()
                        == Some(name)
                })
            });
            let printed = if from_behavior || conditional {
                0.0
            } else {
                0f64.max(of(&definition.printed_marks)? - optional(card.purged_printed_marks.as_deref())?)
            };
            let add = |marks: &mut Map<String, Value>, amount: f64| -> EngineResult<()> {
                let current = marks.get(name).and_then(Value::as_f64).unwrap_or(0.0);
                marks.insert(name.to_owned(), number(current + amount)?);
                Ok(())
            };
            if printed != 0.0 {
                add(&mut marks, printed)?;
            }
            let mut amount = 0.0;
            for (source, grants, printed, diverted) in &attached {
                amount += optional(grants.as_ref())?;
                if let Some(printed) = printed {
                    amount += of(printed)? + of(&source.marks)?;
                    if let Some(diverted) = diverted {
                        amount -= of(&diverted.marks)?;
                    }
                    amount += source
                        .temporary_mark_grants
                        .iter()
                        .flatten()
                        .filter(|grant| grant.mark == mark && grant.turn >= self.state.turn)
                        .map(|grant| grant.amount as f64)
                        .sum::<f64>();
                }
            }
            amount += reader.conditional_attached_mark_total(card, mark)?;
            for grants in &ambassador {
                amount += of(grants)?;
            }
            for grant in card.temporary_mark_grants.iter().flatten() {
                let value = serde_json::to_value(grant)
                    .map_err(|error| EngineError::Unrepresentable(format!("a grant: {error}")))?;
                if value.get("mark").and_then(Value::as_str) == Some(name)
                    && value.get("turn").and_then(Value::as_i64) >= Some(self.state.turn)
                {
                    amount += value.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
                }
            }
            if amount != 0.0 {
                let kept = 0f64.max(amount - optional(card.purged_attached_marks.as_deref())?);
                add(&mut marks, kept)?;
            }
            let contextual = reader.contextual_mark_total(card, mark)?;
            if contextual != 0.0 {
                add(&mut marks, contextual)?;
            }
        }
        Ok(Value::Object(marks))
    }

    // ts: Engine.resolveAction, Engine.resolveActionNative and Engine.lead, for a lead option
    /// TypeScript runs the lead under its character performer; what that adds (payment keys and
    /// the performer record) is not read by a preview. The duties and permission prompts that can
    /// precede a lead are guarded.
    fn resolve_lead(&mut self, actor: &str, character: &str, fleet: &str) -> EngineResult<()> {
        let option = format!("lead:{character}:{fleet}");
        let performer = self
            .state
            .instances
            .get(character)
            .ok_or(EngineError::Invariant("lead: the leader"))?;
        if !self.messiah_action_allowed(performer, NativeCharacterActionKind::Lead, None)? {
            return rejected(
                "The Messiah Effect requires the target character's action type and conflict.",
            );
        }
        self.next_action_duties_guard(actor)?;
        guard(
            self.state
                .participation_effects
                .iter()
                .flatten()
                .any(|effect| {
                    effect.kind == ParticipationEffectKind::BanAbility
                        && effect.source_seat == actor
                }),
            "activateParticipationBans",
        )?;
        if self.action_option_banned(&option)? {
            return rejected("That canceled action cannot be repeated this turn.");
        }
        if self.bogged_down(actor) {
            return rejected("You can only pass for the rest of this turn (Bogged Down).");
        }
        self.lead(actor, character, fleet, None)
    }

    // ts: Engine.lead's "ongoing-lead" answer
    pub(crate) fn finish_ongoing_lead(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let part = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        let same = |id: Option<&str>, key: &str| {
            id.and_then(|id| self.state.instances.get(id))
                .filter(|card| {
                    pending.resume.get(key).and_then(Value::as_i64) == Some(card.entry_generation)
                })
                .map(|card| card.id.clone())
        };
        let (Some(character), Some(fleet), "leadership" | "psi" | "diplomacy") = (
            same(part("characterId"), "characterGeneration"),
            same(part("fleetId"), "fleetGeneration"),
            option,
        ) else {
            return rejected("That fleet leadership choice changed.");
        };
        self.lead(actor, &character, &fleet, Some(option))
    }

    // ts: Engine.lead and Engine.finishLead, for a plain Leadership lead of the actor's own fleet
    pub(crate) fn lead(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        mut lead_ability: Option<&str>,
    ) -> EngineResult<()> {
        self.leadership_legal(actor, character_id, fleet_id)?;
        let character = self
            .state
            .instances
            .get(character_id)
            .ok_or(EngineError::Invariant("lead: the leader"))?;
        let fleet = self
            .state
            .instances
            .get(fleet_id)
            .ok_or(EngineError::Invariant("lead: the fleet"))?;
        if self.mobilization_syria(fleet)? {
            let definition = self.def(character)?;
            let mut available = Vec::new();
            for (id, ability) in [
                ("leadership", AbilityName::Leadership),
                ("psi", AbilityName::Psi),
            ] {
                if self.reader().current_ability(character, &definition, ability)? > 0.0 {
                    available.push(id);
                }
            }
            if lead_ability.is_none() && available.len() > 1 {
                let partial = json!({
                    "chooserSeat": actor,
                    "kind": "list",
                    "optional": false,
                    "visibility": "public",
                    "prompt": "Lead Syria Planum using Psi or Leadership?",
                    "publicPrompt": format!("{} chooses a leadership ability.", self.name(actor)),
                    "options": available
                        .iter()
                        .map(|id| json!({"id": id, "label": id}))
                        .collect::<Vec<_>>(),
                    "min": 1,
                    "max": 1,
                });
                let resume = Map::from_iter([
                    ("flow".to_owned(), json!("ongoing-lead")),
                    ("characterId".to_owned(), json!(character_id)),
                    ("fleetId".to_owned(), json!(fleet_id)),
                    ("characterGeneration".to_owned(), json!(character.entry_generation)),
                    ("fleetGeneration".to_owned(), json!(fleet.entry_generation)),
                    ("alyt".to_owned(), json!(false)),
                ]);
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                return Ok(());
            }
            lead_ability = lead_ability.or_else(|| available.first().copied());
            if !lead_ability.is_some_and(|id| available.contains(&id)) {
                return rejected("Choose positive Psi or Leadership.");
            }
        } else if lead_ability == Some("psi") {
            return rejected("Only Syria Planum may use this Psi leadership permission.");
        }
        guard(
            self.ongoing_diplomacy_leader(character, fleet)?,
            "lead: a diplomacy leader",
        )?;
        let defensive = self
            .active_host_enhancements(character)?
            .iter()
            .any(|effect| effect.defensive_leadership == Some(true));
        guard(defensive, "finishLead: defensive leadership")?;
        guard(
            character.fast_transport.is_some(),
            "finishLead: fast transport",
        )?;
        let fleet_generation = fleet.entry_generation;
        self.rotate_leader(character_id, actor)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let character = self
            .state
            .instances
            .get_mut(character_id)
            .ok_or(EngineError::Invariant("lead: the leader"))?;
        if character.leader_of.as_deref().is_none_or(str::is_empty) {
            character.leader_of = Some(fleet_id.to_owned());
        } else {
            character
                .additional_leader_of
                .get_or_insert_default()
                .push(fleet_id.to_owned());
        }
        character.sustain_leadership = true;
        let record: CardActionRecord = serde_json::from_value({
            let mut record = json!({
                "id": format!("card-action-{serial}"),
                "sourceId": character.id,
                "generation": character.entry_generation,
                "turn": turn,
                "key": "lead",
                "canceled": false,
                "preserved": false,
                "leadingFleetId": fleet_id,
                "leadingFleetGeneration": fleet_generation,
            });
            if let Some(ability) = lead_ability
                && let Some(fields) = record.as_object_mut()
            {
                fields.insert("leadAbility".to_owned(), json!(ability));
            }
            if let Some(sequence) = character.rotation_sequence.filter(|_| character.rotated)
                && let Some(fields) = record.as_object_mut()
            {
                fields.insert("rotationSequence".to_owned(), json!(sequence));
            }
            record
        })
        .map_err(|error| EngineError::Unrepresentable(format!("a lead action: {error}")))?;
        guard(
            character.leaders_world_theo.is_some(),
            "beginCardAction: a Theo grant",
        )?;
        self.state
            .source_actions
            .get_or_insert_default()
            .push(record);
        for index in 0..self.state.conflicts.len() {
            let conflict = at(&self.state.conflicts, index, "finishLead: a conflict")?;
            if committed_to(conflict, fleet_id) {
                self.add_leader(actor, character_id, fleet_id, index, lead_ability)?;
            }
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    /// A lead from the Action round. `ready` first readies the leader and the fleet; `commit` also
    /// has the fleet supporting the first initiated conflict.
    pub(crate) fn probe_lead(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        ready: bool,
        commit: bool,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if ready {
            for id in [character_id, fleet_id] {
                let card = self
                    .state
                    .instances
                    .get_mut(id)
                    .ok_or(EngineError::Invariant("probe lead: a card"))?;
                card.rotated = false;
                card.neutralized = false;
                card.neutralized_at_turn = None;
            }
        }
        if commit {
            let fleet = self
                .state
                .instances
                .get_mut(fleet_id)
                .ok_or(EngineError::Invariant("probe lead: the fleet"))?;
            fleet.rotated = true;
            let commitment: Commitment = serde_json::from_value(json!({
                "instanceId": fleet.id,
                "seatId": fleet.controller_seat,
                "sideSeat": fleet.controller_seat,
                "role": "support",
                "entryGeneration": fleet.entry_generation,
                "sourceAbility": "military",
                "asAbility": "military",
            }))
            .map_err(|error| EngineError::Unrepresentable(format!("a commitment: {error}")))?;
            self.state
                .conflicts
                .iter_mut()
                .find(|conflict| conflict.status == ConflictStateStatus::Initiated)
                .ok_or(EngineError::Invariant("probe lead: a conflict"))?
                .commitments
                .push(commitment);
        }
        self.lead(actor, character_id, fleet_id, None)
    }

    // ts: Engine.assertLeadershipLegal, for a fleet of the actor's own
    pub(super) fn leadership_legal(
        &self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
    ) -> EngineResult<()> {
        let (Some(character), Some(fleet)) = (
            self.state.instances.get(character_id),
            self.state.instances.get(fleet_id),
        ) else {
            return rejected("Leadership needs your character and fleet.");
        };
        guard(
            fleet.controller_seat != actor,
            "assertLeadershipLegal: another seat's fleet",
        )?;
        // `characterActionAuthority`: a foreign action's grant is not translated.
        guard(
            self.foreign_seat_frame(),
            "characterActionAuthority: a foreign action",
        )?;
        let unstuck = character
            .unstuck_in_time
            .as_ref()
            .is_some_and(|entry| entry.generation == character.entry_generation)
            && matches!(character.zone, ZoneName::Support | ZoneName::InnerCircle);
        if unstuck || character.controller_seat != actor {
            return rejected("Leadership needs your character and fleet.");
        }
        let fleet_type = self.def(fleet)?.primary_type == CardType::Fleet;
        if !self.in_play(character)
            || self.def(character)?.primary_type != CardType::Character
            || !self.in_play(fleet)
            || !(fleet_type || self.mobilization_syria(fleet)?)
            || fleet.neutralized
            || !self.fleet_leader_admission_allowed(character, fleet)?
        {
            return rejected(
                "A character with Leadership must lead an unneutralized fleet in play.",
            );
        }
        if self.character_action_rotated(character)?
            || character.neutralized
            || character.neutralized_at_turn == Some(self.state.turn)
        {
            guard(
                character.fast_transport.is_some(),
                "assertLeadershipLegal: fast transport",
            )?;
            return rejected("That character cannot lead.");
        }
        if !self.fleet_leader_allowed(character, fleet)? {
            return rejected("That character may not lead this fleet.");
        }
        if self.host_cannot_lead_fleets(character)? {
            return rejected("That character cannot lead fleets.");
        }
        for card in self.state.instances.values() {
            let restricts = !card.neutralized
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && card
                    .attached_to
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|host| host.controller_seat == character.controller_seat)
                && self.behavior(card)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.host_faction_lead_requires_highest_ready_leadership == Some(true)
                    })
                });
            guard(restricts, "chainOfCommandBlocksLead")?;
        }
        if !self.fleet_has_leader_space(fleet, character)? {
            return rejected("That fleet has no room for another leader.");
        }
        let committed: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| committed_to(conflict, fleet_id))
            .collect();
        if !committed.is_empty() {
            self.committed_lead_guard(character)?;
        }
        let seat = faction(&self.state, actor)?;
        if self.host_rotate_influence_cost(character)? > self.payment_spendable(seat)? {
            return rejected("The leader cannot afford its participation costs.");
        }
        let entry_banned = self
            .state
            .participation_effects
            .iter()
            .flatten()
            .any(|effect| effect.turn == self.state.turn && effect.kind == ParticipationEffectKind::GlobalEntryBan
                && !super::participation::sourceless_entry_ban(effect));
        for conflict in committed {
            guard(entry_banned, "assertLeadershipLegal: a global entry ban")?;
            if self.council_entry_banned() || !self.participation_text_allows(character, conflict, true)? {
                return rejected("That character cannot participate in the fleet's conflict.");
            }
        }
        Ok(())
    }

    /// What a lead into a conflict could meet beyond joining it: the Irrelevant fee, Master
    /// Manipulation and Media permission prompts, and the leader's own participation text.
    fn committed_lead_guard(&self, character: &CardInstance) -> EngineResult<()> {
        guard(
            !self
                .continuity_sources(ContinuityCardPolicy::MasterManipulation, false)?
                .is_empty(),
            "ensureMasterPermission",
        )?;
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let irrelevant = self.state.vorlon_influence > 0
                && self.ongoing_kind(source)? == Some(OngoingCardPolicy::Irrelevant);
            guard(irrelevant, "ongoingIrrelevantFee")?;
            let media = self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    serde_json::to_value(&e.sponsorship_discount).is_ok_and(|value| {
                        value.get("mediaParticipationPermission") == Some(&Value::Bool(true))
                    })
                })
            });
            guard(media, "requestMediaPermission")?;
        }
        guard(
            !self.host_text_blanked(character)?
                && self.behavior(character)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.character_policy.is_some()
                            || c.on_participate_ambassador_damage_per_doom.is_some()
                    })
                }),
            "applyParticipationEntry: a character policy",
        )
    }

    // ts: Engine.finishLead's commitment and its participation entry
    fn add_leader(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        index: usize,
        lead_ability: Option<&str>,
    ) -> EngineResult<()> {
        let generation = self
            .state
            .instances
            .get(character_id)
            .ok_or(EngineError::Invariant("lead: the leader"))?
            .entry_generation;
        let commitment: Commitment = serde_json::from_value(json!({
            "instanceId": character_id,
            "seatId": actor,
            "sideSeat": actor,
            "role": "leader",
            "leadingFleetId": fleet_id,
            "entryGeneration": generation,
            "sourceAbility": lead_ability.unwrap_or("leadership"),
            "asAbility": "leadership",
        }))
        .map_err(|error| EngineError::Unrepresentable(format!("a leader commitment: {error}")))?;
        at_mut(&mut self.state.conflicts, index, "finishLead: a conflict")?
            .commitments
            .push(commitment);
        self.apply_participation_entry(index, character_id, None)
    }

    // ts: Engine.rotateCard and Engine.markRotated, for a leader's cost rotation
    fn rotate_leader(&mut self, character_id: &str, actor: &str) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(character_id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        guard(
            self.context.effect_application.is_some(),
            "rotateCard: during an effect",
        )?;
        // A prepaid rotation needs a foreign action, which a planning world does not hold.
        if card.rotated {
            return Ok(());
        }
        if !self.can_rotate_card_for_cost(card)? {
            return rejected("That card cannot rotate for this action.");
        }
        guard(card.controller_seat != actor, "rotateCard: another seat")?;
        guard(
            self.host_rotate_influence_cost(card)? > 0.0,
            "rotateCard: a rotation cost",
        )?;
        guard(
            self.state.monitored_fulfillment.is_some(),
            "markRotated: a monitored fulfillment",
        )?;
        guard(
            self.state.phase == PhaseName::Draw,
            "markRotated: the Draw round",
        )?;
        let definition = self.def(card)?;
        let character = card.converted_card_type.map_or(
            definition.primary_type == CardType::Character,
            |converted| serde_json::to_value(converted).is_ok_and(|value| value == "character"),
        );
        guard(!character, "markRotated: a leader that is not a character")?;
        if self.is_techno_mage(card)? {
            for source in controlled(&self.state.instances, &card.controller_seat) {
                let readies = self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.ready_mage_after_action == Some(true))
                    });
                guard(readies, "markRotated: a Techno-mage ready offer")?;
            }
        }
        for attached in self.state.instances.values() {
            let hurts = attached.attached_to.as_deref() == Some(character_id)
                && !attached.neutralized
                && self.in_play(attached)
                && self.behavior(attached)?.is_some_and(|b| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.host_damage_when_rotated)
                        .is_some()
                });
            guard(hurts, "applyHostDamageWhenRotated")?;
        }
        guard(
            self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.gain_influence_when_rotated.is_some())
            }),
            "rotateCard: influence for a rotation",
        )?;
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let generation = card.entry_generation;
        let card = self
            .state
            .instances
            .get_mut(character_id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        let mut rotations = self
            .state
            .native_character_rotations
            .take()
            .unwrap_or_default();
        rotations.retain(|rotation| {
            serde_json::to_value(rotation)
                .ok()
                .and_then(|value| value.get("turn").and_then(Value::as_i64))
                .is_some_and(|at| at >= turn - 1)
        });
        rotations.push(
            serde_json::from_value(json!({
                "id": character_id,
                "generation": generation,
                "turn": turn,
                "sequence": sequence,
            }))
            .map_err(|error| EngineError::Unrepresentable(format!("a rotation: {error}")))?,
        );
        self.state.native_character_rotations = Some(rotations);
        self.apply_doom_rotation_damage(character_id)?;
        Ok(())
    }
}

fn committed_to(conflict: &ConflictState, fleet_id: &str) -> bool {
    conflict.status == ConflictStateStatus::Initiated
        && conflict
            .commitments
            .iter()
            .any(|entry| entry.instance_id == fleet_id)
}

// ts: Engine.planningControlDelta
/// Threats are always empty here: a measured attack is reported as untranslated.
pub(super) fn control_delta(before: &Control, after: &Control, target: &str) -> EngineResult<Value> {
    let mut conflicts = Vec::new();
    for margin in &before.margins {
        let Some(next) = after
            .margins
            .iter()
            .find(|entry| entry.conflict_id == margin.conflict_id)
        else {
            continue;
        };
        let mut capacities = Vec::new();
        for (seat, support, oppose) in &margin.capacities {
            let (support_after, oppose_after) = next
                .capacities
                .iter()
                .find(|(entry, _, _)| entry == seat)
                .map_or((0.0, 0.0), |(_, support, oppose)| (*support, *oppose));
            capacities.push(json!({
                "seatId": seat,
                "supportBefore": number(*support)?,
                "supportAfter": number(support_after)?,
                "opposeBefore": number(*oppose)?,
                "opposeAfter": number(oppose_after)?,
            }));
        }
        conflicts.push(json!({
            "targetRef": target,
            "conflictId": margin.conflict_id,
            "influenceCost": 0,
            "beforeMargin": number(margin.margin)?,
            "afterMargin": number(next.margin)?,
            "capacities": capacities,
        }));
    }
    let mut threats = Vec::new();
    for threat in &before.threats {
        let next = after.threats.iter().find(|entry| entry.key == threat.key);
        threats.push(json!({
            "attackerRef": threat.attacker,
            "targetRef": threat.target,
            "seatId": threat.seat_id,
            "damageBefore": number(threat.damage)?,
            "damageAfter": number(next.map_or(0.0, |entry| entry.damage))?,
            "neutralizationBefore": threat.neutralized,
            "neutralizationAfter": next.is_some_and(|entry| entry.neutralized),
        }));
    }
    let mut losses = Vec::new();
    for asset in &before.assets {
        let next = after.assets.iter().find(|entry| entry.id == asset.id);
        let damage = 0.max(next.map_or(asset.damage, |entry| entry.damage) - asset.damage);
        let neutralized = !asset.neutralized && next.is_some_and(|entry| entry.neutralized);
        let removed = next.is_none();
        if damage != 0 || neutralized || removed {
            losses.push(json!({
                "ref": asset.id,
                "damage": damage,
                "neutralized": neutralized,
                "removed": removed,
            }));
        }
    }
    Ok(json!({ "conflicts": conflicts, "threats": threats, "losses": losses }))
}

/// `ActionOpportunitySelection`: what an activation's earlier prompts already chose.
#[derive(Debug, Clone, Default)]
pub(crate) struct Selection {
    pub(crate) target: Option<String>,
    pub(crate) signed: Option<f64>,
    pub(crate) destination: Option<String>,
    pub(crate) mark: Option<String>,
}

impl Selection {
    fn fields(&self) -> EngineResult<Map<String, Value>> {
        let mut fields = Map::new();
        if let Some(target) = &self.target {
            fields.insert("targetRef".to_owned(), json!(target));
        }
        if let Some(amount) = self.signed {
            fields.insert("signedAmount".to_owned(), number(amount)?);
        }
        if let Some(seat) = &self.destination {
            fields.insert("destinationFactionSeat".to_owned(), json!(seat));
        }
        if let Some(mark) = &self.mark {
            fields.insert("mark".to_owned(), json!(mark));
        }
        Ok(fields)
    }
}

/// The prompt stage of `actionOpportunityChoices`.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Stage {
    Target,
    Sign,
    Destination,
    Mark,
}

/// The state of `actionOpportunityPreview`'s walk over an activation's own prompts.
struct ActivationWalk<'a> {
    actor: &'a str,
    source: &'a str,
    kind: &'a str,
    context: &'a Context,
    recruits: &'a [super::what_if::Recruit],
    nodes: usize,
    max_nodes: usize,
    max_plans: usize,
    plans: Vec<Value>,
}

impl ActivationWalk<'_> {
    fn step(&mut self, world: Engine, selected: Map<String, Value>, depth: usize) -> EngineResult<bool> {
        self.nodes += 1;
        if self.nodes > self.max_nodes || depth > 4 {
            return Ok(false);
        }
        let base = &self.context.initial.state;
        if let Some(pending) = world.state.pending.clone() {
            let flow = pending.flow().unwrap_or("");
            let resume_text = |key: &str| pending.resume.get(key).and_then(Value::as_str).map(str::to_owned);
            if pending.chooser_seat != self.actor
                || pending.visibility != PendingChoiceVisibility::Public
                || resume_text("instanceId").as_deref() != Some(self.source)
                || !matches!(flow, "activate-target" | "activate-led-fleet" | "signed-delta" | "tension-destination" | "activate-purge-mark")
                || (matches!(flow, "signed-delta" | "tension-destination") && resume_text("mode").as_deref() != Some("activate"))
            {
                return Ok(false);
            }
            for option in &pending.options {
                let mut q = world.what_if_world(self.actor);
                let mut pick = selected.clone();
                if let Some(target) = pending.resume.get("targetId").filter(|v| !v.is_null()) {
                    pick.insert("targetRef".to_owned(), json!(js_text(target)));
                }
                if let Some(seat) = pending.resume.get("destinationFactionSeat").filter(|v| !v.is_null()) {
                    pick.insert("destinationFactionSeat".to_owned(), json!(js_text(seat)));
                }
                match flow {
                    "activate-target" | "activate-led-fleet" => {
                        pick.insert("targetRef".to_owned(), json!(option.id));
                    }
                    "signed-delta" => {
                        let amount: f64 = option.id.get(6..).unwrap_or("").parse().unwrap_or(f64::NAN);
                        pick.insert("signedAmount".to_owned(), number(amount)?);
                    }
                    "tension-destination" => {
                        pick.insert("destinationFactionSeat".to_owned(), json!(option.id.get(5..).unwrap_or("")));
                    }
                    _ => {
                        pick.insert("mark".to_owned(), json!(option.id));
                    }
                }
                q.planned(|q| q.resolve_option(self.actor, pending.clone(), std::slice::from_ref(&option.id)))?;
                if !self.step(q, pick, depth + 1)? {
                    return Ok(false);
                }
            }
            return Ok(!pending.options.is_empty());
        }
        if !world.state.resume_stack.is_empty()
            || self.plans.len() >= self.max_plans
            || world.state.random_state != base.random_state
            || world.state.random_log.len() != base.random_log.len()
        {
            return Ok(false);
        }
        let covered: BTreeSet<String> = self
            .context
            .before
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
        let after = world.opportunity_control(self.actor, &covered)?;
        let target = selected.get("targetRef").and_then(Value::as_str).unwrap_or(self.source).to_owned();
        let mut impact = control_delta(&self.context.control, &after, &target)?;
        let keys: BTreeSet<&str> = self.context.control.threats.iter().map(|t| t.key.as_str()).collect();
        if let Some(threats) = impact.get_mut("threats").and_then(Value::as_array_mut) {
            for threat in after.threats.iter().filter(|t| !keys.contains(t.key.as_str())) {
                threats.push(json!({"attackerRef": threat.attacker, "targetRef": threat.target, "seatId": threat.seat_id,
                    "damageBefore": 0, "damageAfter": number(threat.damage)?, "neutralizationBefore": false,
                    "neutralizationAfter": threat.neutralized}));
            }
        }
        let seat = faction(&world.state, self.actor)?;
        let next = if self.kind == "purge-mark" { world.planning_recruitments(self.actor)? } else { Vec::new() };
        let mut plan = Map::new();
        for key in ["targetRef", "signedAmount", "destinationFactionSeat", "mark"] {
            if let Some(value) = selected.get(key) {
                plan.insert(key.to_owned(), value.clone());
            }
        }
        plan.insert("outcome".to_owned(), json!({
            "influenceCost": (seat.applied_influence - seat.temporary_influence - self.context.paid).max(0),
            "power": world.opportunity_power_delta(&self.context.power)?,
            "rating": world.opportunity_rating_delta(&self.context.power)?,
            "after": world.known_transfers_with_war_agenda(self.actor)?,
            "impact": impact,
        }));
        let mut recruits = Vec::new();
        for recruit in self.recruits {
            let view = recruit.card.get("viewRef");
            let mut row = Map::new();
            row.insert("card".to_owned(), recruit.card.clone());
            if let Some(cost) = recruit.cost {
                row.insert("beforeCost".to_owned(), number(cost)?);
            }
            if let Some(cost) = next.iter().find(|r| r.card.get("viewRef") == view).and_then(|r| r.cost) {
                row.insert("afterCost".to_owned(), number(cost)?);
            }
            recruits.push(Value::Object(row));
        }
        plan.insert("recruits".to_owned(), Value::Array(recruits));
        self.plans.push(Value::Object(plan));
        Ok(true)
    }
}

/// `String(value)` for a resume field.
fn js_text(value: &Value) -> String {
    value.as_str().map_or_else(|| value.to_string(), str::to_owned)
}
