//! Event play legality: `eventPlayLegal` and the identity, round and response gates under it,
//! with `targetsFor` and the protection reads they share.
//!
//! `eventPlayLegalWithBudgetQuote` checks a long list of behavior gates in order; the first that
//! fails answers `false`. A gate whose check reaches an untranslated method answers
//! `Unsupported` with that method's name, and only when TypeScript would call it: gates that
//! short-circuit on an empty list (no conflicts, no candidate targets) are translated exactly.

use serde_json::json;
use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
    participation::ability_named,
    post_dispatch::names_g_quan,
};
use super::sponsor_costs::tension_key;
use std::collections::BTreeSet;
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardDefinition, CardInstance, CardType,
    CharacterBehaviorLeadersWorldCharacter, CharacterBehaviorRoundCharacter,
    CoincidenceOrPremonition, CombatSearchPolicy, ConflictModifierKind, ConflictState,
    ConflictStateStatus, CommitmentRole, EventBehavior,
    EventBehaviorChooseInfluence, EventBehaviorConditionEvent, EventBehaviorEffectTextCost,
    EventBehaviorEntryEconomy, EventBehaviorModes, EventBehaviorParticipationEvent, EventBehaviorPoliticalIntervention,
    EventBehaviorRacialChoice, EventBehaviorRecoveryService, EventBehaviorRoundEvent,
    EventBehaviorSelection, EventBehaviorSponsorAction, EventBehaviorTarget, FactionEventKind,
    CardInstanceSponsorActionMode, FactionState, IdentityClass, MarkAmount, MarkName, OngoingCardPolicy, ParticipationPolicyKind, PhaseName,
    ResponseCardPolicy, TurnRuleKind, ZoneName, js,
};
use serde_json::Value;

// ts: Engine.eventStrengthConflictLegal
pub(super) fn event_strength_conflict_legal(
    conflict: &ConflictState,
    kind: Option<&str>,
    oppose: bool,
) -> bool {
    conflict.status == ConflictStateStatus::Initiated
        && kind.is_none_or(|kind| kind.is_empty() || conflict.r#type == kind)
        && !(conflict.multi_side && oppose)
}

/// `EventBehavior["target"]` as the string `targetsFor` receives.
pub(crate) fn target_name(target: EventBehaviorTarget) -> &'static str {
    match target {
        EventBehaviorTarget::Character => "character",
        EventBehaviorTarget::Fleet => "fleet",
        EventBehaviorTarget::Location => "location",
        EventBehaviorTarget::Enhancement => "enhancement",
        EventBehaviorTarget::Conflict => "conflict",
        EventBehaviorTarget::Outside => "outside",
        EventBehaviorTarget::Faction => "faction",
        EventBehaviorTarget::NoneValue => "none",
        EventBehaviorTarget::ControlledCharacter => "controlled-character",
        EventBehaviorTarget::CharacterOrFleet => "character-or-fleet",
        EventBehaviorTarget::AnyInPlay => "any-in-play",
        EventBehaviorTarget::DiscardCharacter => "discard-character",
        EventBehaviorTarget::DiscardEvent => "discard-event",
        EventBehaviorTarget::SupportingCharacter => "supporting-character",
        EventBehaviorTarget::ReversibleEvent => "reversible-event",
    }
}

const CHOSEN_EXCLUDED_RACES: &[&str] = &["Centauri", "Human", "Minbari", "Narn"];

impl Engine {
    // ts: Engine.gainedInfluenceFromEvent
    pub(crate) fn gained_influence_from_event(&self, seat_id: &str) -> EngineResult<bool> {
        let reader = self.reader();
        for operation in &self.state.operations {
            if operation.kind != crate::model::OperationKind::GainInfluence
                || operation.seat_id != seat_id
                || operation.amount <= 0
                || operation.reversed
            {
                continue;
            }
            if self.state.event_plays.iter().any(|play| {
                play.turn == Some(self.state.turn)
                    && !play.reversed
                    && play.operation_ids.contains(&operation.id)
            }) {
                return Ok(true);
            }
            if operation.effect_turn != Some(self.state.turn) {
                continue;
            }
            if let Some(source) = operation
                .source_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                && reader
                    .effective_catalog_definition(source)?
                    .is_some_and(|definition| definition.primary_type == CardType::Event)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.uniqueFewestInnerCircleSeat
    pub(crate) fn unique_fewest_inner_circle_seat(&self) -> EngineResult<Option<&str>> {
        let mut fewest = None;
        let mut unique = None;
        for seat in active_factions(&self.state) {
            let mut count = 0;
            for card in controlled(&self.state.instances, &seat.seat_id) {
                if card.zone == ZoneName::InnerCircle
                    && self.def(card)?.primary_type == CardType::Character
                {
                    count += 1;
                }
            }
            if fewest.is_none_or(|minimum| count < minimum) {
                fewest = Some(count);
                unique = Some(seat.seat_id.as_str());
            } else if fewest == Some(count) {
                unique = None;
            }
        }
        Ok(unique)
    }

    // ts: Engine.ambassadorCard
    pub(crate) fn ambassador_card(&self, seat: &FactionState) -> Option<&CardInstance> {
        let id = seat
            .ambassador_instance_id
            .as_deref()
            .filter(|id| !id.is_empty())?;
        self.state.instances.get(id)
    }

    // ts: Engine.expendableCandidates, with replacementIdentityAllows without moving the target
    pub(crate) fn expendable_candidates(&self, actor: &str) -> EngineResult<Vec<String>> {
        let seat = faction(&self.state, actor)?;
        let mut candidates = Vec::new();
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(candidates);
        };
        if seat.drakh
            || !self.in_play(ambassador)
            || self.faction_mark_total(seat, MarkName::Vorlon)? > 0.0
        {
            return Ok(candidates);
        }
        let mut drakh_seat = seat.clone();
        drakh_seat.drakh = true;
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            if !self
                .behavior(card)?
                .and_then(|b| b.character.as_ref()?.drakh_ambassador)
                .unwrap_or(false)
            {
                continue;
            }
            let mut held = card.clone();
            held.zone = ZoneName::Hand;
            let incoming = self.def(card)?;
            if self.can_sponsor(&drakh_seat, &held, false, true)?
                && self.can_become_ambassador(actor, card)?
                && self.identity_allows_without(&incoming, None, Some(&ambassador.id))?
            {
                candidates.push(id);
            }
        }
        Ok(candidates)
    }

    // ts: Engine.eventSelectionCards
    pub(crate) fn event_selection_cards(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(Vec::new());
        };
        let Some(event) = behavior.event.as_ref() else {
            return Ok(Vec::new());
        };
        let Some(selection) = event.selection else {
            return Ok(Vec::new());
        };
        let mut cards = Vec::new();
        let pairs = if selection == EventBehaviorSelection::CoordinatedFire {
            self.coordinated_options(actor)?
        } else {
            Vec::new()
        };
        for target in self.state.instances.values() {
            if !self.in_play(target) {
                continue;
            }
            if selection == EventBehaviorSelection::CoordinatedFire {
                if pairs
                    .iter()
                    .any(|option| option.ids.contains(&target.id))
                {
                    cards.push(target);
                }
                continue;
            }
            if selection == EventBehaviorSelection::SevereDamage {
                if target.controller_seat == actor && target.severe_damage > 0 {
                    cards.push(target);
                }
                continue;
            }
            if self.event_host_protected(actor, Some(&target.id), Some("any-in-play"), None)? {
                continue;
            }
            let eligible = match selection {
                EventBehaviorSelection::ThreeAreOne => {
                    target.controller_seat == actor
                        && self.def(target)?.primary_type == CardType::Character
                }
                EventBehaviorSelection::AboveItAll => {
                    target.controller_seat == actor
                        && self.def(target)?.primary_type == CardType::Character
                        && self.state.conflicts.iter().any(|conflict| {
                            conflict.status == ConflictStateStatus::Initiated
                                && conflict.multi_side
                                && self
                                    .resolution_participant_entries(conflict)
                                    .iter()
                                    .any(|entry| {
                                        entry.instance_id == target.id
                                            && entry.role == CommitmentRole::Support
                                            && entry.side_seat == actor
                                    })
                        })
                }
                EventBehaviorSelection::Weapons => {
                    let definition = self.def(target)?;
                    definition.primary_type == CardType::Enhancement
                        && definition.printed_cost.is_some()
                        && !definition.undefined_influence_cost.unwrap_or(false)
                        && self.effective_bold_traits(target)?.iter().any(|trait_text| {
                            trait_text.split(|character: char| {
                                !character.is_ascii_alphanumeric() && character != '_'
                            }).any(|word| word.eq_ignore_ascii_case("weapon"))
                        })
                }
                EventBehaviorSelection::NewlySponsored => {
                    target.sponsored_at_turn == Some(self.state.turn)
                }
                EventBehaviorSelection::SameConflictFleets => {
                    target.controller_seat == actor
                        && self.def(target)?.primary_type == CardType::Fleet
                        && self.state.conflicts.iter().any(|conflict| {
                            conflict.status == ConflictStateStatus::Initiated
                                && conflict.commitments.iter().any(|entry| {
                                    entry.instance_id == target.id
                                        && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                                })
                        })
                }
                EventBehaviorSelection::CoordinatedFire | EventBehaviorSelection::SevereDamage | EventBehaviorSelection::DiplomaticAdjustments | EventBehaviorSelection::CheatFate | EventBehaviorSelection::AmbassadorOffers => false,
            };
            if eligible {
                cards.push(target);
            }
        }
        Ok(cards)
    }

    // ts: Engine.crusadeProtected
    pub(crate) fn crusade_protected(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && !card.face_down
            && self
                .behavior(card)?
                .is_some_and(|behavior| behavior.crusade.is_some())
            && !self.host_text_blanked(card)?)
    }

    // ts: Engine.nonPermanentTarget
    /// D13 (owner 2026-12-13): "target a card" means a permanent; a conflict card on the table is not one until it converts,
    /// and a face-down card (contingency, hidden agenda; R2:p50:e1) is not one until revealed.
    /// Lists that target conflicts by type are unaffected.
    pub(crate) fn non_permanent_target(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.face_down
            || self.in_play(card)
            && card.converted_card_type.is_none()
            && self.def(card)?.primary_type == CardType::Conflict)
    }

    // ts: Engine.effectUntargetable
    pub(crate) fn effect_untargetable(&self, card: &CardInstance) -> EngineResult<bool> {
        if unstuck_placeholder(Some(card)) {
            return Ok(true);
        }
        if !self.in_play(card) || card.face_down || self.host_text_blanked(card)? {
            return Ok(false);
        }
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            behavior
                .location
                .as_ref()
                .is_some_and(|location| location.effect_untargetable.unwrap_or(false))
                || behavior
                    .character
                    .as_ref()
                    .and_then(|c| c.leaders_world_character)
                    == Some(CharacterBehaviorLeadersWorldCharacter::Kosh)
        }))
    }

    // ts: Engine.isEffectiveEnhancement
    pub(crate) fn is_effective_enhancement(&self, card: &CardInstance) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        let enhancement = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref());
        Ok(self.def(card)?.primary_type == CardType::Enhancement
            || enhancement.is_some_and(|enhancement| {
                !enhancement
                    .activated
                    .as_ref()
                    .is_some_and(|activated| activated.require_faction_enhancement.unwrap_or(false))
                    || js::truthy_str(card.enhanced_faction_seat.as_deref())
            }))
    }

    /// The cards whose effective definition has this primary type, in order.
    fn of_type<'c>(
        &self,
        kind: CardType,
        cards: Vec<&'c CardInstance>,
    ) -> EngineResult<Vec<&'c CardInstance>> {
        let mut kept = Vec::new();
        for card in cards {
            if self.def(card)?.primary_type == kind {
                kept.push(card);
            }
        }
        Ok(kept)
    }

    // ts: Engine.targetsFor
    /// The cards an effect may target: untargetable and crusade-protected cards in play are
    /// excluded; a discard or outside target names the actor's own cards there.
    pub(crate) fn targets_for(
        &self,
        actor: &str,
        target: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        if matches!(target, "none" | "faction" | "conflict") {
            return Ok(Vec::new());
        }
        let mut in_play = Vec::new();
        for card in self.state.instances.values() {
            if matches!(
                card.zone,
                ZoneName::InnerCircle | ZoneName::Support | ZoneName::Agenda
            ) && !self.crusade_protected(card)?
                && !self.effect_untargetable(card)?
            {
                in_play.push(card);
            }
        }
        match target {
            "any-in-play" => Ok(in_play),
            "character" => self.of_type(CardType::Character, in_play),
            "enhancement" => {
                let mut kept = Vec::new();
                for card in in_play {
                    if self.is_effective_enhancement(card)?
                        && !self.reader().card_irrevocable(card)?
                    {
                        kept.push(card);
                    }
                }
                Ok(kept)
            }
            "fleet" => self.of_type(CardType::Fleet, in_play),
            "character-or-fleet" => {
                let mut kept = Vec::new();
                for card in in_play {
                    if matches!(
                        self.def(card)?.primary_type,
                        CardType::Character | CardType::Fleet
                    ) {
                        kept.push(card);
                    }
                }
                Ok(kept)
            }
            "controlled-character" => Ok(self
                .of_type(CardType::Character, in_play)?
                .into_iter()
                .filter(|card| card.controller_seat == actor)
                .collect()),
            "supporting-character" => Ok(self
                .of_type(CardType::Character, in_play)?
                .into_iter()
                .filter(|card| card.zone == ZoneName::Support && !card.rotated && !card.neutralized)
                .collect()),
            "location" => {
                let mut kept = Vec::new();
                for card in self.of_type(CardType::Location, in_play)? {
                    if !self.effect_untargetable(card)? {
                        kept.push(card);
                    }
                }
                Ok(kept)
            }
            "group" => self.of_type(CardType::Group, in_play),
            "outside" => Ok(self
                .state
                .instances
                .values()
                .filter(|card| {
                    card.owner_seat == actor
                        && card.zone == ZoneName::Outside
                        && !js::truthy_str(card.stored_on_instance_id.as_deref())
                })
                .collect()),
            "discard-event" => {
                let mut kept = Vec::new();
                for card in self.state.instances.values() {
                    if card.zone == ZoneName::Discard
                        && card.owner_seat == actor
                        && self.def(card)?.primary_type == CardType::Event
                    {
                        kept.push(card);
                    }
                }
                Ok(kept)
            }
            "discard-character" => {
                let mut kept = Vec::new();
                for card in self.state.instances.values() {
                    if card.zone == ZoneName::Discard
                        && self.def(card)?.primary_type == CardType::Character
                        && card.owner_seat == actor
                    {
                        kept.push(card);
                    }
                }
                Ok(kept)
            }
            _ => Ok(in_play),
        }
    }

    // ts: Engine.eventHostProtected
    /// Whether an event of `actor` may not target `target_id` (a card, a conflict's card, or a
    /// seat for faction targets).
    pub(crate) fn event_host_protected(
        &self,
        actor: &str,
        target_id: Option<&str>,
        target_kind: Option<&str>,
        event_name: Option<&str>,
    ) -> EngineResult<bool> {
        let target_id = target_id.filter(|id| !id.is_empty());
        if let Some(id) = target_id
            && target_kind == Some("faction")
        {
            let seat = id.strip_prefix("seat:").unwrap_or(id);
            if self
                .state
                .next_action_event_protections
                .iter()
                .flatten()
                .any(|grant| {
                    grant.actor_seat == actor
                        && grant.protected_seat == seat
                        && (!js::truthy_str(grant.event_name.as_deref())
                            || grant.event_name.as_deref() == event_name)
                })
            {
                return Ok(true);
            }
        }
        let Some(id) = target_id else {
            return Ok(false);
        };
        if target_kind == Some("faction") {
            return Ok(false);
        }
        let target = match self.state.instances.get(id) {
            Some(card) => Some(card),
            None => {
                let card_id = self
                    .state
                    .conflicts
                    .iter()
                    .find(|conflict| conflict.id == id)
                    .and_then(|conflict| conflict.card_instance_id.as_deref())
                    .unwrap_or("");
                self.state.instances.get(card_id)
            }
        };
        let Some(target) = target else {
            return Ok(false);
        };
        if self.crusade_protected(target)? || self.effect_untargetable(target)? {
            return Ok(true);
        }
        if self.in_play(target)
            && self.behavior(target)?.is_some_and(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|e| e.untargetable_by_events.unwrap_or(false))
            })
            && !self.host_text_blanked(target)?
        {
            return Ok(true);
        }
        if actor == target.controller_seat {
            return Ok(false);
        }
        // ts: attachedCards (stats.ts): the cards attached to the target, in instance order.
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() != Some(target.id.as_str()) {
                continue;
            }
            if self.in_play(source)
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.protect_host_from_other_events.unwrap_or(false))
                })
                && !self.host_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.roundPlayAllowed
    pub(crate) fn round_play_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        self.round_control_allowed(actor, card)
    }

    // ts: Engine.roundConfusion
    pub(crate) fn round_confusion(&mut self, actor: &str, source_id: &str, amount: f64) -> EngineResult<()> {
        let source = self.instance_mut(source_id)?;
        source.public_declaration_key = Some(source.secret_key.clone());
        source.face_down = false;
        let mut continued = false;
        for other in self.turn_order() {
            let max = self.payment_spendable(faction(&self.state, &other)?)?.floor();
            let mut choices = vec![json!({"id": "decline", "label": "Let the Action Round end"})];
            let mut index = 0.0;
            while index < max - amount {
                let value = js::number_to_string(amount + index + 1.0);
                choices.push(json!({"id": value, "label": format!("Apply {value} influence to continue the Action Round")}));
                index += 1.0;
            }
            if choices.len() == 1 {
                continue;
            }
            let parts = vec![json!(self.state.turn), json!(js::JsNumber(amount)), json!(other)];
            let answer = self.continuity_rule_decision(&other, source_id, "round-confusion", parts, choices, false)?;
            let Some(answer) = answer.filter(|answer| answer != "decline") else {
                continue;
            };
            // ts: `Number(answer)`
            let paid = answer.parse::<f64>().unwrap_or(f64::NAN);
            if !paid.is_finite()
                || paid.fract() != 0.0
                || paid <= amount
                || paid > self.payment_spendable(faction(&self.state, &other)?)?
            {
                return Err(EngineError::Rejected("The counter-application is no longer affordable.".to_owned()));
            }
            if let Some(error) = self.pay_influence(&other, paid)? {
                return Err(EngineError::Rejected(error));
            }
            continued = true;
            break;
        }
        if !continued {
            self.state.round_forced_end = Some(crate::model::ActorTurn { actor: actor.to_owned(), turn: self.state.turn });
            self.instance_mut(source_id)?.event_irreversible_reason =
                Some("Ending the Action Round is irreversible (R2:p22:e3).".to_owned());
        }
        Ok(())
    }

    // ts: Engine.roundEventLegal
    /// A round event is played in the action phase, a Sneak only for its recorded interruption.
    pub(crate) fn round_event_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let Some(kind) = self
            .behavior(card)?
            .and_then(|behavior| behavior.event.as_ref()?.round_event)
        else {
            return Ok(true);
        };
        if !self.round_play_allowed(actor, card)? {
            return Ok(false);
        }
        if kind == EventBehaviorRoundEvent::Sneak {
            return Ok(self.state.round_sneak.as_ref().is_some_and(|sneak| {
                sneak.actor == actor
                    && sneak.event_id.as_deref() == Some(card.id.as_str())
                    && self.state.turn == sneak.turn
            }));
        }
        Ok(self.state.phase == PhaseName::Action && self.state.substep != "mercenary")
    }

    // ts: Engine.responsePrioritiesPayers
    pub(crate) fn response_priorities_payers(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        let mut ids = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Support
                || card.id == source.id
                || card.face_down
                || card.rotated
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let definition = self.def(card)?;
            if definition.printed_cost.is_some()
                && !definition.undefined_influence_cost.unwrap_or(false)
                && !self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
            {
                ids.push(card.id.clone());
            }
        }
        Ok(ids)
    }

    // ts: Engine.responseRoundCharacters
    pub(crate) fn response_round_characters(&self, actor: &str, own: bool) -> EngineResult<Vec<String>> {
        let mut ids = Vec::new();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::InnerCircle
                || self.def(card)?.primary_type != CardType::Character
            {
                continue;
            }
            let ambassador = faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref();
            if ambassador == Some(card.id.as_str()) {
                continue;
            }
            let side = if own {
                card.controller_seat == actor
            } else {
                card.controller_seat != actor
                    && self.state.isa.members.contains(&card.controller_seat)
            };
            if side && !self.event_host_protected(actor, Some(&card.id), Some("character"), None)? {
                ids.push(card.id.clone());
            }
        }
        Ok(ids)
    }

    // ts: Engine.responseEventLegal
    pub(crate) fn response_event_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        match self.response_kind(Some(source))? {
            Some(ResponseCardPolicy::Priorities) => {
                Ok(!self.response_priorities_payers(actor, source)?.is_empty())
            }
            Some(ResponseCardPolicy::RoundTable) => Ok(self.state.isa.exists
                && self.state.isa.members.iter().any(|member| member == actor)
                && !self.response_round_characters(actor, true)?.is_empty()
                && !self.response_round_characters(actor, false)?.is_empty()),
            _ => Ok(true),
        }
    }

    // ts: Engine.roundDefinitionAllowed
    pub(crate) fn round_definition_allowed(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        if !self
            .round_sources(CharacterBehaviorRoundCharacter::Forsaken, Some(actor))?
            .is_empty()
        {
            let text = definition
                .effective_text_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map_or("undefined", String::as_str);
            if names_g_quan(&format!("{} {}", definition.name, text)) {
                return Ok(false);
            }
        }
        if self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Chosen, Some(actor))?
            .is_empty()
        {
            return Ok(true);
        }
        let Some(template) = self.ambassador_card(faction(&self.state, actor)?) else {
            let race = definition.printed_race.as_deref().unwrap_or("");
            return Ok(!CHOSEN_EXCLUDED_RACES.contains(&race));
        };
        let mut candidate = template.clone();
        candidate.id = format!("round-prospective:{}", definition.id);
        candidate.definition_id = definition.id.clone();
        candidate.controller_seat = actor.to_owned();
        candidate.zone = ZoneName::Support;
        candidate.loyalty_race = None;
        candidate.attached_to = None;
        candidate.suppressed = false;
        candidate.face_down = false;
        candidate.neutralized = false;
        self.agenda_round_control_allowed(actor, &candidate)
    }

    // ts: Engine.speciesTextMatches
    fn species_text_matches(
        definition: &CardDefinition,
        words: &str,
        species: &str,
    ) -> EngineResult<bool> {
        let needle = species.to_lowercase();
        if definition
            .species
            .iter()
            .any(|value| value.to_lowercase() == needle)
        {
            return Ok(true);
        }
        let mut from = 0;
        while let Some(found) = words.get(from..).and_then(|rest| rest.find(&needle)) {
            let index = from + found;
            let before = words.get(..index).and_then(|head| head.chars().next_back());
            let after = words.get(index + needle.len()..).and_then(|tail| tail.chars().next());
            if !before.is_some_and(|c| c.is_ascii_lowercase()) && !after.is_some_and(|c| c.is_ascii_lowercase()) {
                return Ok(true);
            }
            from = index + words.get(index..).and_then(|rest| rest.chars().next()).map_or(1, char::len_utf8);
        }
        Ok(false)
    }

    // ts: Engine.plagueBans
    /// R1 multi-side results apply even when the initiator lost for aftermath purposes.
    pub(crate) fn plague_bans(&self, definition: &CardDefinition) -> EngineResult<bool> {
        if definition.printed_race.as_deref() != Some("Non-Aligned") {
            return Ok(false);
        }
        if self.state.plagued_species.iter().flatten().next().is_none() {
            return Ok(false);
        }
        let words = format!("{}. {}", definition.name, definition.bold_traits.join(" "));
        let words = words.to_lowercase();
        for species in self.state.plagued_species.iter().flatten() {
            if Self::species_text_matches(definition, &words, species)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.natchokBlocks
    fn natchok_blocks(&self, actor: &str, definition: &CardDefinition) -> EngineResult<bool> {
        let mut natchok = false;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|c| {
                        c.recovery_service.is_some_and(|service| {
                            serde_json::to_value(service).ok() == Some(Value::from("natchok"))
                        })
                    })
                })
            {
                natchok = true;
                break;
            }
        }
        if !natchok {
            return Ok(false);
        }
        let Some(behavior) = self.definition_behavior(definition)? else {
            return Ok(false);
        };
        let value = serde_json::to_value(behavior.as_ref())
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        let field = |path: &[&str]| path.iter().try_fold(&value, |node, key| node.get(key));
        let truthy = |node: Option<&Value>| match node {
            None | Some(Value::Null) => false,
            Some(Value::Bool(flag)) => *flag,
            Some(Value::Number(number)) => number.as_f64().is_some_and(js::truthy_number),
            Some(Value::String(text)) => !text.is_empty(),
            Some(_) => true,
        };
        let positive = |node: Option<&Value>| node.and_then(Value::as_f64).is_some_and(|n| n > 0.0);
        if truthy(field(&["event", "chrysalis"]))
            || field(&["event", "racialChoice"]) == Some(&Value::from("power-play"))
            || field(&["conflict", "verdict"]) == Some(&Value::from("disinformation"))
            || truthy(field(&[
                "enhancement",
                "beginTurnUnrestPerCombinedElderMarks",
            ]))
            || truthy(field(&[
                "enhancement",
                "unrestOnTargetForeignCharacterSponsor",
            ]))
            || (truthy(field(&[
                "enhancement",
                "unrestOnTargetConflictOutcome",
                "loss",
            ])) && positive(field(&[
                "enhancement",
                "unrestOnTargetConflictOutcome",
                "loss",
            ])))
            || (truthy(field(&[
                "enhancement",
                "locationCaptureUnrest",
                "onLoseControl",
            ])) && positive(field(&[
                "enhancement",
                "locationCaptureUnrest",
                "onLoseControl",
            ])))
        {
            return Ok(true);
        }
        let target_only_foreign = truthy(field(&["conflict", "targetFaction", "otherFaction"]));
        let race = faction(&self.state, actor)?.race.clone();
        self.natchok_visit(&value, actor, target_only_foreign, &race)
    }

    /// The recursive `visit` of `natchokBlocks` over the behavior's JSON.
    fn natchok_visit(
        &self,
        value: &Value,
        actor: &str,
        target_only_foreign: bool,
        race: &str,
    ) -> EngineResult<bool> {
        match value {
            Value::Array(items) => {
                for item in items {
                    if self.natchok_visit(item, actor, target_only_foreign, race)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            Value::Object(object) => {
                let op = object.get("op").and_then(Value::as_str);
                let text = |key: &str| object.get(key).and_then(Value::as_str);
                if op == Some("conflictEntryPolicy") && text("kind") == Some("intervention") {
                    return Ok(true);
                }
                if op == Some("spreadUnrest") {
                    let seat = faction(&self.state, actor)?;
                    if self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
                        && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0
                    {
                        return Ok(true);
                    }
                }
                if op == Some("adjustUnrest") {
                    // JavaScript `(amount ?? 0) > 0`: a string converts, a boolean is 0 or 1, other shapes are NaN.
                    let amount = match object.get("amount") {
                        None | Some(Value::Null) => 0.0,
                        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
                        Some(Value::String(text)) => {
                            let trimmed = text.trim();
                            if trimmed.is_empty() { 0.0 } else { trimmed.parse::<f64>().unwrap_or(f64::NAN) }
                        }
                        Some(other) => other.as_f64().unwrap_or(f64::NAN),
                    };
                    let op_race = text("race").filter(|race| !race.is_empty());
                    if amount > 0.0
                        && (!target_only_foreign
                            || text("who") == Some("actor")
                            || op_race.is_some())
                        && op_race.is_none_or(|op_race| op_race == race)
                    {
                        return Ok(true);
                    }
                }
                for item in object.values() {
                    if self.natchok_visit(item, actor, target_only_foreign, race)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => Ok(false),
        }
    }

    // ts: Engine.doomedSearchTargets
    /// Whether the list is non-empty.
    pub(crate) fn doomed_search_targets_any(
        &self,
        actor: &str,
        target_seat: &str,
    ) -> EngineResult<bool> {
        let observer = faction(&self.state, actor)?;
        let since = observer
            .last_substantive_sequence
            .max(observer.last_pass_sequence.unwrap_or(-1));
        Ok(self.state.doomed_searches.iter().flatten().any(|row| {
            row.actor == target_seat && row.turn == self.state.turn && row.sequence > since
        }))
    }

    // ts: Engine.storedConflictForbidden
    pub(super) fn stored_conflict_forbidden(
        &self,
        actor: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        let ambassador = faction(&self.state, actor)?
            .ambassador_instance_id
            .as_deref();
        for source in self.continuity_sources(crate::model::ContinuityCardPolicy::Stops, false)? {
            let host = self
                .state
                .instances
                .get(source.attached_to.as_deref().unwrap_or(""));
            if host.is_none_or(|host| Some(host.id.as_str()) != ambassador) {
                continue;
            }
            for id in &source.stored_instance_ids {
                if let Some(stored) = self.state.instances.get(id)
                    && self.def(stored)?.identity_key == definition.identity_key
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.timingEnhancements
    pub(crate) fn timing_enhancements(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && self
                    .behavior(source)?
                    .is_some_and(|b| b.enhancement.is_some())
                && !self.host_text_blanked(source)?
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.workingRaceCount
    /// -1 when any outgoing tension has risen above its start; else how many have fallen.
    pub(crate) fn working_race_count(&self, actor: &str) -> EngineResult<i64> {
        let seat = faction(&self.state, actor)?;
        let from = self.political_race(seat);
        // ts: initialTension (model.ts)
        let initial = |a: &str, b: &str| match (a.min(b), a.max(b)) {
            ("Centauri", "Human") => 1,
            ("Human", "Minbari") => 3,
            ("Centauri", "Narn") => 4,
            _ => 2,
        };
        let starting = |key: &str, to: &str| {
            self.state
                .starting_tensions
                .as_ref()
                .and_then(|tensions| tensions.get(key))
                .copied()
                .unwrap_or_else(|| initial(&seat.original_race, to))
        };
        let raised = self.state.tensions.iter().any(|(key, value)| {
            key.split_once("->").is_some_and(|(a, z)| {
                a == from && z != from && *value > starting(&tension_key(&seat.race, z), z)
            })
        });
        if raised {
            return Ok(-1);
        }
        let races: BTreeSet<&str> = active_factions(&self.state)
            .map(|other| other.race.as_str())
            .filter(|race| *race != seat.race)
            .collect();
        let mut lowered = 0;
        for race in races {
            let current = self
                .state
                .tensions
                .get(&tension_key(&from, race))
                .copied()
                .unwrap_or_else(|| initial(&seat.race, race));
            if current < starting(&tension_key(&seat.race, race), race) {
                lowered += 1;
            }
        }
        Ok(lowered)
    }

    // ts: Engine.playDefinitionAllowed
    pub(crate) fn play_definition_allowed(
        &self,
        definition: &CardDefinition,
        seat_id: Option<&str>,
    ) -> EngineResult<bool> {
        let seat = seat_id.filter(|seat| !seat.is_empty());
        if let Some(seat) = seat {
            if !self.round_definition_allowed(seat, definition)? {
                return Ok(false);
            }
            if definition.primary_type == CardType::Agenda
                && self
                    .state
                    .continuity_agenda_bans
                    .iter()
                    .flatten()
                    .any(|ban| ban.actor == seat && ban.identity_key == definition.identity_key)
            {
                return Ok(false);
            }
            if definition.primary_type == CardType::Conflict
                && self.stored_conflict_forbidden(seat, definition)?
            {
                return Ok(false);
            }
            if self.natchok_blocks(seat, definition)? {
                return Ok(false);
            }
        }
        if self.plague_bans(definition)? {
            return Ok(false);
        }
        if let Some(seat) = seat.filter(|_| definition.name == "Defense in Depth") {
            for source in self.timing_enhancements()? {
                if self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.corporations_go_on.unwrap_or(false))
                }) && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|target| target == seat)
                {
                    return Ok(false);
                }
            }
        }
        let shadow_or_coup = |engine: &Self| -> EngineResult<bool> {
            Ok(
                engine.definition_played_mark(Some(definition), MarkName::Shadow)?
                    || definition.id == "owner:1732",
            )
        };
        let vorlon = |engine: &Self| -> EngineResult<bool> {
            Ok(
                engine.definition_played_mark(Some(definition), MarkName::Vorlon)?
                    || definition.printed_vorlon_requirement.unwrap_or(0) > 0,
            )
        };
        if !self
            .active_turn_rules(TurnRuleKind::BanShadowPlays)
            .is_empty()
            && shadow_or_coup(self)?
        {
            return Ok(false);
        }
        if !self
            .active_turn_rules(TurnRuleKind::BanVorlonPlays)
            .is_empty()
            && vorlon(self)?
        {
            return Ok(false);
        }
        if let Some(seat) = seat {
            if self
                .active_turn_rules(TurnRuleKind::BanOwnShadowPlays)
                .iter()
                .any(|rule| rule.actor_seat.as_deref() == Some(seat))
                && shadow_or_coup(self)?
            {
                return Ok(false);
            }
            if self
                .active_turn_rules(TurnRuleKind::BanOwnVorlonPlays)
                .iter()
                .any(|rule| rule.actor_seat.as_deref() == Some(seat))
                && vorlon(self)?
            {
                return Ok(false);
            }
        }
        if definition.primary_type != CardType::Event {
            return Ok(true);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.named_event.as_deref() == Some(definition.name.as_str())
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.name_non_shadow_event_on_sponsor.unwrap_or(false))
                })
                && !self.host_text_blanked(source)?
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.altruismHomeworlds
    /// Return the actor's ordered homeworlds that can pay their host rotation costs.
    pub(crate) fn altruism_homeworlds(&self, actor: &str) -> EngineResult<Vec<CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let spendable = self.payment_spendable(seat)?;
        let mut homes = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || card.rotated
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.racial_homeworld_race(card)?.as_deref() != Some(seat.race.as_str())
                || !self.can_rotate_card_for_cost(card)?
                || spendable < self.host_rotate_influence_cost(card)?
            {
                continue;
            }
            homes.push(card.clone());
        }
        Ok(homes)
    }

    // ts: Engine.racialHomeworldRace
    pub(crate) fn racial_homeworld_race(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<String>> {
        if let Some(race) = card.racial_homeworld_race.as_ref() {
            return Ok(Some(race.clone()));
        }
        let definition = self.def(card)?;
        let homeworld = self.definition_behavior(&definition)?.is_some_and(|b| {
            b.location
                .as_ref()
                .is_some_and(|l| l.racial_homeworld.unwrap_or(false))
        });
        Ok(if homeworld {
            definition.printed_race.clone()
        } else {
            None
        })
    }

    // ts: Engine.rangerOneAvailable
    pub(crate) fn ranger_one_available(&self, definition: &CardDefinition) -> EngineResult<bool> {
        self.ranger_one_available_except(definition, None)
    }

    // ts: rangerOneAvailable's exceptId, the card that is itself entering
    pub(crate) fn ranger_one_available_except(
        &self,
        definition: &CardDefinition,
        except: Option<&str>,
    ) -> EngineResult<bool> {
        let behavior = self.definition_behavior(definition)?;
        let inherent = behavior
            .as_ref()
            .and_then(|b| b.character.as_ref()?.inherent_traits.clone())
            .unwrap_or_default();
        let ranger = |traits: &[String]| {
            traits
                .iter()
                .any(|t| js::contains_word_ignore_ascii_case(t, "Ranger One"))
        };
        if !ranger(&definition.bold_traits) && !ranger(&inherent) {
            return Ok(true);
        }
        for card in self.state.instances.values() {
            if except != Some(card.id.as_str()) && self.in_play(card) && ranger(&self.effective_bold_traits(card)?) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.identityAllows
    /// Copy caps, personality and identity uniqueness, homeworlds, bans and the play gates of
    /// `playDefinitionAllowed` for a definition entering under `controller_seat`.
    pub(crate) fn identity_allows(
        &self,
        definition: &CardDefinition,
        controller_seat: Option<&str>,
    ) -> EngineResult<bool> {
        self.identity_allows_without(definition, controller_seat, None)
    }

    /// `identityAllows` as if the card `leaving` had already left play.
    pub(crate) fn identity_allows_without(
        &self,
        definition: &CardDefinition,
        controller_seat: Option<&str>,
        leaving: Option<&str>,
    ) -> EngineResult<bool> {
        let behavior = self.definition_behavior(definition)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let in_play: Vec<&CardInstance> = self
            .state
            .instances
            .values()
            .filter(|c| self.in_play(c) && leaving != Some(c.id.as_str()))
            .collect();
        if let Some(cap) = behavior
            .as_ref()
            .and_then(|b| b.enhancement.as_ref()?.max_copies_in_play)
        {
            let mut copies = 0usize;
            for card in &in_play {
                if self.def(card)?.identity_key == definition.identity_key {
                    copies += 1;
                }
            }
            if copies as f64 >= cap.0 {
                return Ok(false);
            }
        }
        if character.is_some_and(|c| c.assumes_sinclair_replacement.unwrap_or(false)) {
            for card in &in_play {
                if self.def(card)?.name == "Jeffrey Sinclair" {
                    return Ok(false);
                }
            }
        }
        if definition.name == "Luis Santiago"
            && self.state.presidential_coup_played.unwrap_or(false)
        {
            return Ok(false);
        }
        if !self.play_definition_allowed(definition, controller_seat)? {
            return Ok(false);
        }
        if !self.ranger_one_available(definition)? {
            return Ok(false);
        }
        let personality_key = match character
            .and_then(|c| c.personality_group.clone())
            .filter(|g| !g.is_empty())
        {
            Some(group) => Some(group),
            None => definition.personality_key.clone(),
        };
        let aliases = character
            .and_then(|c| c.personality_names.clone())
            .unwrap_or_default();
        if definition.primary_type == CardType::Character {
            let exception =
                character.is_some_and(|c| c.remove_named_personality_exception.unwrap_or(false));
            for card in &in_play {
                let other = self.def(card)?;
                if other.primary_type != CardType::Character {
                    continue;
                }
                if exception
                    && character
                        .and_then(|c| c.remove_named_on_entry.as_ref())
                        .is_some_and(|names| names.contains(&other.name))
                {
                    continue;
                }
                let named = aliases.contains(&other.name)
                    || self
                        .behavior(card)?
                        .and_then(|b| b.character.as_ref()?.personality_names.clone())
                        .is_some_and(|names| names.contains(&definition.name));
                if named {
                    return Ok(false);
                }
            }
        }
        if behavior.as_ref().is_some_and(|b| {
            b.location
                .as_ref()
                .is_some_and(|l| l.racial_homeworld.unwrap_or(false))
        }) {
            for other in &in_play {
                let race = self.racial_homeworld_race(other)?;
                if race.is_some() && race == definition.printed_race {
                    return Ok(false);
                }
            }
        }
        if self
            .state
            .banned_identity_keys
            .contains(&definition.identity_key)
        {
            return Ok(false);
        }
        let unique_class = definition.identity_class == IdentityClass::Unique
            || self
                .state
                .unique_agenda_keys
                .as_ref()
                .is_some_and(|keys| keys.contains(&definition.identity_key));
        if unique_class && self.state.used_unique.contains(&definition.identity_key) {
            return Ok(false);
        }
        if let Some(key) = personality_key.as_ref().filter(|key| !key.is_empty())
            && self.state.removed_personalities.contains(key)
        {
            return Ok(false);
        }
        if super::event_costs::is_zathras_character(definition)? {
            let mut count = 0usize;
            for card in &in_play {
                if super::event_costs::is_zathras_character(&*self.def(card)?)? {
                    count += 1;
                }
            }
            return Ok(count < 12);
        }
        let controller = controller_seat.filter(|seat| !seat.is_empty());
        if definition.identity_class == IdentityClass::Limited
            && definition.primary_type == CardType::Fleet
            && let Some(controller) = controller
        {
            let mut matching = Vec::new();
            for card in &in_play {
                if self.def(card)?.identity_key == definition.identity_key {
                    matching.push(*card);
                }
            }
            let seat = faction(&self.state, controller)?;
            let limit = if definition.printed_race.as_deref() == Some(seat.race.as_str()) {
                let mut limit = 1.0;
                for policy in self.reader().active_agenda_policies(controller)? {
                    limit = js::max(
                        limit,
                        policy.limited_fleet_copies.map_or(1.0, |copies| copies.0),
                    );
                }
                limit
            } else {
                1.0
            };
            if limit > 1.0 {
                return Ok(matching
                    .iter()
                    .all(|card| card.controller_seat == controller)
                    && (matching.len() as f64) < limit);
            }
        }
        if matches!(
            definition.identity_class,
            IdentityClass::Limited | IdentityClass::Unique
        ) {
            for card in self.state.instances.values() {
                if leaving == Some(card.id.as_str()) || matches!(
                    card.zone,
                    ZoneName::Deck
                        | ZoneName::Hand
                        | ZoneName::Discard
                        | ZoneName::Removed
                        | ZoneName::Submitted
                ) {
                    continue;
                }
                let other = self.def(card)?;
                if self
                    .context
                    .loyalty_sponsor_target
                    .borrow()
                    .as_ref()
                    .is_some_and(|target| {
                        target.id == card.id && target.generation == card.entry_generation
                    })
                    && other.identity_key == definition.identity_key
                {
                    continue;
                }
                if definition.primary_type == CardType::Character
                    && card.converted_card_type
                        == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
                    && (card
                        .entry_promotion_rumor
                        .as_ref()
                        .is_some_and(|rumor| rumor.generation == card.entry_generation)
                        || card
                            .leaders_world_hive
                            .as_ref()
                            .is_some_and(|hive| hive.generation == card.entry_generation))
                {
                    continue;
                }
                if self.context.entry_promotion_heart_identity.borrow().as_deref()
                    == Some(definition.identity_key.as_str())
                    && other.identity_key == definition.identity_key
                {
                    continue;
                }
                if other.identity_key == definition.identity_key
                    || (personality_key.is_some() && other.personality_key == personality_key)
                {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    // ts: Engine.eventPlayLegal
    /// `withReactionBudget` around the quote: with a nonzero reaction budget it quotes with the
    /// budget active, which needs the untranslated mark totals, so only the budget-free path runs.
    pub(crate) fn event_play_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        self.with_reaction_budget_read(actor, card, |engine| {
            engine.event_play_legal_with_budget_quote(actor, card)
        })
    }

    // ts: Engine.eventModes
    /// Each mode of the printed event is quoted on a copy of the card that has chosen it.
    pub(crate) fn event_modes(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Vec<EventBehaviorModes>> {
        let definition = self.def(card)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        let modes = super::content::get_behavior(reference)?
            .and_then(|behavior| behavior.event.as_ref()?.modes.clone());
        let mut legal = Vec::new();
        for mode in modes.into_iter().flatten() {
            let mut chosen = card.clone();
            chosen.event_mode = Some(mode.id.clone());
            if !self.event_play_legal(actor, &chosen)? {
                continue;
            }
            if mode.event.condition_event == Some(EventBehaviorConditionEvent::NightwatchPurge) {
                if self.any_nightwatch_majority()? {
                    legal.push(mode);
                }
                continue;
            }
            let name = super::monitored_contracts::wire(&mode.event.target)?;
            if name != "none" {
                let targets = self.targets_for(actor, &name)?;
                if !self.some_additional_target(actor, &mode.event, &targets)? {
                    continue;
                }
            }
            legal.push(mode);
        }
        Ok(legal)
    }

    // ts: Engine.eventActionLegal
    /// Shared live and recovery action quote; recovery never recursively quotes itself.
    pub(crate) fn event_action_legal(
        &self,
        seat_id: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let _reads = self.share_reads();
        let behavior = self.behavior(card)?;
        let Some(event) = behavior.as_ref().and_then(|b| b.event.as_ref()) else {
            return Ok(false);
        };
        if !self.event_play_legal(seat_id, card)? {
            return Ok(false);
        }
        Ok(event.target != EventBehaviorTarget::ReversibleEvent
            || !self.reversal_choices(seat_id, card)?.is_empty())
    }

    /// `targets.some(target => eventAdditionalTargetLegal(...))`.
    fn some_additional_target(
        &self,
        actor: &str,
        event: &EventBehavior,
        targets: &[&CardInstance],
    ) -> EngineResult<bool> {
        for target in targets {
            if self.event_additional_target_legal(actor, event, target, None)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `targets.some(target => eventAdditionalTargetLegal(...) && paymentSpendable >=
    /// eventInfluenceCost(...))`.
    fn some_affordable_target(
        &self,
        actor: &str,
        card: &CardInstance,
        event: &EventBehavior,
        targets: &[&CardInstance],
    ) -> EngineResult<bool> {
        for target in targets {
            if self.event_additional_target_legal(actor, event, target, None)?
                && self.actor_spendable(actor)?
                    >= self.event_influence_cost(actor, card, Some(&target.id))?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.ordinaryEventTargets
    pub(crate) fn ordinary_event_targets(
        &self,
        actor: &str,
        card: &CardInstance,
        event: &EventBehavior,
    ) -> EngineResult<Vec<&CardInstance>> {
        let definition = self.def(card)?;
        let character = matches!(
            event.target,
            EventBehaviorTarget::Character | EventBehaviorTarget::ControlledCharacter
        );
        let mut targets = Vec::new();
        for target in self.targets_for(actor, target_name(event.target))? {
            if !self.event_additional_target_legal(actor, event, target, Some(&definition.name))?
                || self.actor_spendable(actor)?
                    < self.event_influence_cost(actor, card, Some(&target.id))?
            {
                continue;
            }
            if let Some(maximum) = event.max_target_printed_military {
                let fleet = self.def(target)?;
                if fleet.primary_type != CardType::Fleet
                    || fleet
                        .printed_abilities
                        .military
                        .map_or(0.0, |value| value as f64)
                        > maximum.0
                {
                    continue;
                }
            }
            if event.require_supporting_location_conflict == Some(true)
                && !self.supports_location_conflict(target)?
            {
                continue;
            }
            if character && !self.event_character_target_legal(event, target)? {
                continue;
            }
            targets.push(target);
        }
        Ok(targets)
    }

    /// `paymentSpendable(faction(state, actor))`.
    pub(crate) fn actor_spendable(&self, actor: &str) -> EngineResult<f64> {
        self.payment_spendable(faction(&self.state, actor)?)
    }

    /// The ambassadors of the active seats, as `faction` targets list them. A seat naming a
    /// missing ambassador instance makes TypeScript read `undefined.id`; that is not translated.
    fn faction_target_ambassadors(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for seat in active_factions(&self.state) {
            if let Some(id) = seat
                .ambassador_instance_id
                .as_deref()
                .filter(|id| !id.is_empty())
            {
                targets.push(
                    self.state
                        .instances
                        .get(id)
                        // TypeScript passes the missing (undefined) ambassador on and then reads its fields.
                        .ok_or(EngineError::Invariant("an event target ambassador is missing"))?,
                );
            }
        }
        Ok(targets)
    }

    // ts: Engine.modifierTargetLegal
    pub(crate) fn modifier_target_legal(
        &self,
        actor: &str,
        kind: ConflictModifierKind,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if conflict.status != ConflictStateStatus::Initiated {
            return Ok(false);
        }
        let own = conflict.initiator_seat == actor;
        match kind {
            ConflictModifierKind::Duel => Ok(conflict.war && own),
            ConflictModifierKind::Allow => Ok(true),
            ConflictModifierKind::Change => {
                for entry in &conflict.commitments {
                    if !action_active(&self.state, entry.card_action_id.as_deref()) {
                        continue;
                    }
                    if let Some(card) = self.state.instances.get(&entry.instance_id)
                        && self.in_play(card)
                        && card.controller_seat == actor
                        && self.def(card)?.primary_type == CardType::Character
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == card.id
                                && entry.entry_generation.is_none_or(|generation| {
                                    generation == card.entry_generation
                                })
                        })
                    {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            ConflictModifierKind::Accommodations => Ok(!own && !conflict.multi_side),
            ConflictModifierKind::Momentum => {
                if !conflict.war {
                    return Ok(false);
                }
                let mut targets = Vec::new();
                for seat in active_factions(&self.state) {
                    if self.conflict_targets_controller(conflict, &seat.seat_id)? {
                        targets.push(seat.seat_id.as_str());
                    }
                }
                Ok(!targets.is_empty()
                    && !self.state.conflicts.iter().any(|other| {
                        other.initiated_turn == Some(self.state.turn)
                            && matches!(
                                other.status,
                                ConflictStateStatus::Initiated
                                    | ConflictStateStatus::Resolved
                                    | ConflictStateStatus::Canceled
                            )
                            && targets.contains(&other.initiator_seat.as_str())
                    }))
            }
            ConflictModifierKind::Demons => {
                if !own {
                    return Ok(false);
                }
                let eligible = |traits: &[String]| {
                    traits.iter().any(|title| {
                        let title = title.to_ascii_lowercase();
                        title.contains("crusade") || title.contains("legacy")
                    })
                };
                if let Some(traits) = conflict.initiating_card_traits.as_deref() {
                    return Ok(eligible(traits));
                }
                if let Some(card) = conflict
                    .card_instance_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| self.state.instances.get(id))
                {
                    return Ok(eligible(&self.def(card)?.bold_traits));
                }
                Ok(false)
            }
            ConflictModifierKind::Right => {
                let seat = faction(&self.state, actor)?;
                Ok(self.faction_mark_total(seat, MarkName::Destiny)?
                    + self.faction_mark_total(seat, MarkName::Vorlon)?
                    >= 3.0)
            }
            ConflictModifierKind::Strange | ConflictModifierKind::Cost => {
                Ok(!own && ability_named(&conflict.r#type).is_some())
            }
        }
    }

    pub(super) fn conflict_retarget_candidates(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let Some(target) = conflict.target_faction_seat.as_deref().and_then(|id| {
            self.state.factions.iter().find(|seat| seat.seat_id == id)
        }) else { return Ok(Vec::new()) };
        if conflict.status != ConflictStateStatus::Initiated
            || conflict.target_card_id.is_some() || conflict.target_location_id.is_some() || conflict.target_race.is_some()
        {
            return Ok(Vec::new());
        }
        let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
        let gate = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref()?.target_faction.as_ref());
        let declared = super::declare_admission::DeclaredKind {
            conflict_type: &conflict.r#type, behavior_id: &conflict.behavior_id,
        };
        let mut candidates = Vec::new();
        let war_enemies = if conflict.war { self.war_conflict_enemy_seats(&conflict.initiator_seat)? }
            else { Vec::new() };
        for seat in active_factions(&self.state) {
            let id = seat.seat_id.as_str();
            if id == target.seat_id || seat.race != target.race
                || self.corporate_protection(id, conflict.war_targets_race == Some(true))?
            {
                continue;
            }
            let allowed = if let Some(gate) = gate {
                self.faction_conflict_target_legal(&conflict.initiator_seat, seat, gate, &declared)?
            } else {
                id != conflict.initiator_seat && self.isa_declaration_allowed(
                    &conflict.initiator_seat, &conflict.r#type, &conflict.behavior_id, Some(id), None,
                )?
            };
            if allowed && (!conflict.war || war_enemies.contains(&seat.seat_id))
                && (conflict.r#type != "military" || !self.blocked_military(&conflict.initiator_seat, Some(id))?)
            {
                candidates.push(seat.seat_id.clone());
            }
        }
        Ok(candidates)
    }

    pub(super) fn reactive_conflict_targets(&self, conflict: &ConflictState, actor: &str) -> EngineResult<bool> {
        Ok(self.conflict_targets_controller(conflict, actor)?
            || conflict.target_race.as_deref() == Some(faction(&self.state, actor)?.race.as_str()))
    }

    pub(super) fn warning_roles(&self, actor: &str, conflict: &ConflictState) -> EngineResult<Vec<crate::model::SupportOrOppose>> {
        let mut roles = Vec::new();
        if !conflict.multi_side && self.reactive_conflict_targets(conflict, actor)? {
            roles.push(crate::model::SupportOrOppose::Oppose);
        }
        if conflict.initiator_seat == actor {
            let traits = match conflict.initiating_card_traits.as_ref() {
                Some(traits) => traits.clone(),
                None => match conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                    Some(card) => self.effective_bold_traits(card)?,
                    None => Vec::new(),
                },
            };
            if traits.iter().any(|entry| {
                js::contains_word_ignore_ascii_case(entry, "Crusade")
                    || js::contains_word_ignore_ascii_case(entry, "Legacy")
            }) {
                roles.push(crate::model::SupportOrOppose::Support);
            }
        }
        Ok(roles)
    }

    pub(super) fn ordinary_conflict_control_target_legal(
        &self, actor: &str, control: crate::model::EventBehaviorConflictControl,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        // ts: Engine.conflictControlTargetLegal
        if control == crate::model::EventBehaviorConflictControl::EarlyRacialCancel {
            return self.early_racial_cancel_target_legal(conflict);
        }
        if control == crate::model::EventBehaviorConflictControl::StrikeBack {
            // ts: Engine.reactionStrikeTarget
            return Ok(conflict.status == ConflictStateStatus::Initiated
                && !conflict.face_down
                && conflict.initiator_seat != actor
                && conflict.initiated_turn == Some(self.state.turn)
                && conflict.initiated_phase == Some(PhaseName::Action));
        }
        if control == crate::model::EventBehaviorConflictControl::TargetedWarning {
            return Ok(conflict.status == ConflictStateStatus::Initiated && !conflict.face_down
                && !self.warning_roles(actor, conflict)?.is_empty());
        }
        if control == crate::model::EventBehaviorConflictControl::PsiDiplomacy {
            return Ok(conflict.status == ConflictStateStatus::Initiated && !conflict.face_down
                && conflict.r#type == "psi" && !conflict.multi_side && self.reactive_conflict_targets(conflict, actor)?);
        }
        if control == crate::model::EventBehaviorConflictControl::RetargetFaction {
            return Ok(!conflict.face_down && !self.conflict_retarget_candidates(conflict)?.is_empty());
        }
        if control == crate::model::EventBehaviorConflictControl::EmptyMutualPeace {
            if conflict.status != ConflictStateStatus::Initiated || conflict.face_down
                || !self.reactive_conflict_targets(conflict, actor)?
                || self.tension_toward_seat(actor, &conflict.initiator_seat)? != 1.0
                || self.tension_toward_seat(&conflict.initiator_seat, actor)? != 1.0
            {
                return Ok(false);
            }
            if let Some(card) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
                && self.reader().card_irrevocable(card)?
            {
                return Ok(false);
            }
            return self.empty_conflict_score_preview(conflict);
        }
        if control != crate::model::EventBehaviorConflictControl::DiscardOwnEmpty {
            return Ok(self.costed_conflict_control_target_legal(control, conflict));
        }
        let Some(card) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        if conflict.status != ConflictStateStatus::Initiated || conflict.face_down
            || conflict.initiator_seat != actor || conflict.origin != crate::model::ConflictStateOrigin::Card
            || !self.in_play(card) || self.reader().card_irrevocable(card)?
        {
            return Ok(false);
        }
        self.empty_conflict_score_preview(conflict)
    }

    fn empty_conflict_score_preview(&self, conflict: &ConflictState) -> EngineResult<bool> {
        let mut preview = self.clone();
        // Without a command to pause, scoring declines optional rules instead of asking on this copy.
        preview.context.command_checkpoint = None;
        preview.score_conflict(&conflict.id)?;
        let scored = preview.conflict(&conflict.id)?;
        Ok(scored.support == 0 && scored.opposition == 0 && scored.sides.iter().all(|(_, amount)| *amount == 0))
    }

    pub(super) fn costed_conflict_control_target_legal(
        &self, control: crate::model::EventBehaviorConflictControl, conflict: &ConflictState,
    ) -> bool {
        conflict.status == ConflictStateStatus::Initiated && !conflict.face_down
            && conflict.initiation_influence_cost.is_some_and(|cost| cost >= 0)
            && conflict.generated_by_event != Some(true)
            && match control {
                crate::model::EventBehaviorConflictControl::AgendaNoGain => {
                    conflict.origin == crate::model::ConflictStateOrigin::Agenda
                }
                crate::model::EventBehaviorConflictControl::GeneratedCancel => {
                    !matches!(conflict.origin, crate::model::ConflictStateOrigin::Card | crate::model::ConflictStateOrigin::Event)
                }
                crate::model::EventBehaviorConflictControl::StrikeBack | crate::model::EventBehaviorConflictControl::RetargetFaction | crate::model::EventBehaviorConflictControl::DiscardOwnEmpty | crate::model::EventBehaviorConflictControl::EarlyRacialCancel | crate::model::EventBehaviorConflictControl::EmptyMutualPeace | crate::model::EventBehaviorConflictControl::TargetedWarning | crate::model::EventBehaviorConflictControl::PsiDiplomacy => false,
            }
    }

    pub(super) fn popular_war_pairs(&self) -> EngineResult<Vec<(String, String)>> {
        let mut pairs = Vec::new();
        let mut seen = Vec::new();
        for first in active_factions(&self.state).filter(|seat| seat.unrest >= 3) {
            for second in active_factions(&self.state) {
                let race = self.political_race(second);
                if self.political_race(first) == race
                    || self.tension_toward_seat(&first.seat_id, &second.seat_id)? != 5.0
                {
                    continue;
                }
                let mut at_war = false;
                for relation in &self.state.relations {
                    if relation.kind == "war" && self.relation_matches_pair(relation, [&first.seat_id, &second.seat_id])? {
                        at_war = true;
                        break;
                    }
                }
                let key = (first.seat_id.clone(), race);
                if !at_war && !seen.contains(&key) {
                    seen.push(key);
                    pairs.push((first.seat_id.clone(), second.seat_id.clone()));
                }
            }
        }
        Ok(pairs)
    }

    pub(super) fn truce_pairs(&self) -> EngineResult<Vec<(String, String)>> {
        let seats: Vec<_> = active_factions(&self.state).collect();
        let mut pairs = Vec::new();
        for (index, first) in seats.iter().enumerate() {
            for second in seats.iter().skip(index + 1) {
                for relation in &self.state.relations {
                    if relation.kind == "war" && self.relation_matches_pair(relation, [
                        first.seat_id.as_str(), second.seat_id.as_str()
                    ])? {
                        pairs.push((first.seat_id.clone(), second.seat_id.clone()));
                        break;
                    }
                }
            }
        }
        Ok(pairs)
    }

    /// Whether `politicalEventPairs` would offer at least one pair to this event.
    fn has_political_event_pair(
        &self,
        kind: EventBehaviorPoliticalIntervention,
    ) -> EngineResult<bool> {
        match kind {
            EventBehaviorPoliticalIntervention::Truce => Ok(!self.truce_pairs()?.is_empty()),
            EventBehaviorPoliticalIntervention::PopularWar => Ok(!self.popular_war_pairs()?.is_empty()),
            EventBehaviorPoliticalIntervention::Armistice | EventBehaviorPoliticalIntervention::SkipReady => Ok(false),
        }
    }

    fn early_racial_cancel_target_legal(&self, conflict: &ConflictState) -> EngineResult<bool> {
        if conflict.status != ConflictStateStatus::Initiated || conflict.face_down {
            return Ok(false);
        }
        let initiator = faction(&self.state, &conflict.initiator_seat)?;
        let card = conflict.card_instance_id.as_deref()
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id));
        let irrevocable = match card {
            Some(card) => self.reader().card_irrevocable(card)?,
            None => false,
        };
        Ok(!irrevocable
            && ((initiator.race == "Centauri" && conflict.r#type == "intrigue")
                || (initiator.race == "Narn" && conflict.r#type == "military"))
            && self.faction_mark_total(initiator, MarkName::Vorlon)? < 3.0)
    }

    // ts: Engine.vipConflictLegal
    pub(crate) fn vip_conflict_legal(&self, conflict: &ConflictState) -> EngineResult<bool> {
        if conflict.status != ConflictStateStatus::Initiated
            || conflict.multi_side
            || !self.conflict_participation_unrestricted(conflict)?
        {
            return Ok(false);
        }
        let mut supporters = BTreeSet::new();
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role != CommitmentRole::Support {
                continue;
            }
            let Some(card) = self.state.instances.get(&entry.instance_id) else {
                continue;
            };
            // ts: Engine.vipCharacter
            let definition = self.def(card)?;
            for name in ["Grey Council Member", "Senator", "General", "Lord", "Minister", "Kha'Ri", "Species Ambassador"] {
                if self.has_character_trait(Some(card), &definition, name)? {
                    supporters.insert(entry.instance_id.as_str());
                }
            }
        }
        Ok(supporters.len() >= 3)
    }

    // ts: Engine.remainingTacticsEventAllowed
    pub(crate) fn remaining_tactics_event_allowed(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        let kind = self
            .behavior(source)?
            .and_then(|b| b.event.as_ref()?.remaining_tactics)
            .map(serde_json::to_value)
            .transpose()
            .map_err(|_| EngineError::Invariant("a remaining-tactics kind"))?;
        match kind.as_ref().and_then(Value::as_str) {
            Some("isa") => Ok(!self.state.isa.exists
                && !faction(&self.state, actor)?.drakh
                && !self.isa_membership_blocked(actor)?),
            Some("expendable") => Ok(!self.expendable_candidates(actor)?.is_empty()),
            _ => Ok(true),
        }
    }

    // ts: Engine.conditionActionLegal
    pub(crate) fn condition_action_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: &str,
        target: Option<&CardInstance>,
        id: Option<&str>,
    ) -> EngineResult<bool> {
        let own = faction(&self.state, actor)?;
        let character = |card: &CardInstance| -> EngineResult<bool> {
            Ok(self.def(card)?.primary_type == CardType::Character)
        };
        Ok(match kind {
            "trace" => match target {
                Some(target) => {
                    target.controller_seat == actor
                        && target.zone == ZoneName::Support
                        && self.def(target)?.primary_type == CardType::Fleet
                        && !target.rotated
                        && !target.neutralized
                        && target.neutralized_at_turn != Some(self.state.turn)
                }
                None => false,
            },
            "psychopath-damage" | "psychopath-pay" => match target {
                Some(target) => {
                    self.in_play(target)
                        && character(target)?
                        && target.neutralized_at_turn == Some(self.state.turn)
                        && (kind != "psychopath-pay" || {
                            let definition = self.def(target)?;
                            definition.printed_cost.is_some()
                                && definition.undefined_influence_cost != Some(true)
                        })
                }
                None => false,
            },
            "isabelle-draw" => {
                let mut allies = 0;
                for card in controlled(&self.state.instances, actor) {
                    if self.in_play(card)
                        && character(card)?
                        && !self.loyal_to(card, Some(&own.race))?
                        && !self.loyal_to(card, Some("Neutral"))?
                        && self.def(card)?.printed_cost.unwrap_or(0) >= 5
                    {
                        allies += 1;
                    }
                }
                allies >= 2
            }
            "supremacy-tension" | "supremacy-unrest" => match id.filter(|id| !id.is_empty()) {
                Some(id) => {
                    let seat = self.target_seat(&[id], actor);
                    active_factions(&self.state).any(|other| {
                        other.seat_id == seat
                            && other.race == own.race
                            && (kind != "supremacy-tension" || other.seat_id != actor)
                    })
                }
                None => false,
            },
            "isabelle-deck" | "isabelle-crusade" => true,
            "quest" => match target {
                Some(target) => {
                    self.in_play(target)
                        && !target.neutralized
                        && character(target)?
                        && target.controller_seat == actor
                        && !self.is_techno_mage(target)?
                }
                None => false,
            },
            "krantz-return" | "krantz-damage" => match target {
                Some(target) => self.in_play(target) && self.is_current_zathras_character(target)?,
                None => false,
            },
            "kemmer" => match id.and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id)) {
                Some(conflict) => {
                    let mut location = false;
                    for card in controlled(&self.state.instances, actor) {
                        if self.in_play(card)
                            && self.def(card)?.primary_type == CardType::Location
                            && self.loyal_to(card, Some("Human"))?
                            && !card.rotated
                            && !card.neutralized
                        {
                            location = true;
                            break;
                        }
                    }
                    conflict.status == ConflictStateStatus::Initiated
                        && self.conflict_targets_controller(conflict, actor)?
                        && (conflict.r#type == "military"
                            || conflict.alternate_participation_abilities.contains(&crate::model::AbilityName::Military))
                        && location
                }
                None => false,
            },
            _ => {
                let _ = source;
                true
            }
        })
    }

    // ts: Engine.transformerSearchUsed
    pub(crate) fn transformer_search_used(&self, source: &CardInstance) -> bool {
        self.state.source_actions.iter().flatten().any(|action| {
            action.source_id == source.id
                && action.game_use_key.as_deref() == Some("delenn-transformer-search")
        })
    }

    // ts: Engine.findFocusLegal
    pub(crate) fn find_focus_legal(&self, actor: &str) -> EngineResult<bool> {
        if controlled(&self.state.instances, actor).any(|card| card.zone == ZoneName::Agenda) {
            return Ok(false);
        }
        match self.ambassador_card(faction(&self.state, actor)?) {
            Some(ambassador) => self.search_cost_character_ready(actor, ambassador),
            None => Ok(false),
        }
    }

    // ts: Engine.nightwatchMajority
    pub(crate) fn nightwatch_majority(&self, actor: &str) -> EngineResult<bool> {
        let (mut characters, mut members) = (0_usize, 0_usize);
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            characters += 1;
            if self.effective_bold_traits(card)?.iter().any(|name| {
                name.strip_suffix('.').unwrap_or(name).eq_ignore_ascii_case("Nightwatch")
            }) {
                members += 1;
            }
        }
        Ok(members * 2 > characters)
    }

    fn any_nightwatch_majority(&self) -> EngineResult<bool> {
        for seat in active_factions(&self.state) {
            if self.nightwatch_majority(&seat.seat_id)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.feintConflicts
    pub(crate) fn feint_conflicts(&self, actor: &str) -> EngineResult<Vec<&ConflictState>> {
        let mut found = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || conflict.initiator_seat != actor
                || self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
            {
                continue;
            }
            let irrevocable = match conflict.card_instance_id.as_deref() {
                Some(id) => match self.state.instances.get(id) {
                    Some(card) => self.reader().card_irrevocable(card)?,
                    None => false,
                },
                None => false,
            };
            if !irrevocable {
                found.push(conflict);
            }
        }
        Ok(found)
    }

    // ts: Engine.applyFeint
    pub(super) fn apply_feint(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut conflicts = Vec::new();
        let mut options = Vec::new();
        for conflict in self.feint_conflicts(actor)? {
            conflicts.push(conflict.id.clone());
            options.push(json!({"id":conflict.id,"label":self.conflict_title(conflict, actor)?}));
        }
        let generation = self.instance(source_id)?.entry_generation;
        let parts = vec![json!(generation), json!(self.state.turn)];
        let chosen = self.continuity_rule_decision(actor, source_id, "feint-conflict", parts, options, false)?;
        let Some(id) = chosen.filter(|id| conflicts.contains(id)) else {
            return Err(EngineError::Rejected("Choose a conflict you initiated which can be canceled.".to_owned()));
        };
        let before = self.state.conflicts.iter().find(|c| c.id == id).cloned()
            .ok_or(EngineError::Invariant("a feint conflict"))?;
        let saved = before.card_instance_id.as_deref().and_then(|card| self.state.instances.get(card)).cloned();
        self.cancel_effect_conflict(std::slice::from_ref(&id))?;
        if let Some(card) = saved.as_ref() {
            self.return_ranked_character(actor, &card.id, source_id)?;
            if let Some(conflict) = self.state.conflicts.iter_mut().find(|c| c.id == id) {
                conflict.card_instance_id = None;
            }
        }
        let mut cards = Vec::new();
        let mut keys = Vec::new();
        let mut options = Vec::new();
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Conflict
                && self.behavior(card)?.is_some_and(|b| b.conflict.is_some())
            {
                cards.push(card.id.clone());
                keys.push(json!([card.id, card.entry_generation]));
                options.push(json!({"id":card.id,"label":definition.name}));
            }
        }
        let parts = vec![json!(id), json!(keys)];
        let chosen = self.continuity_rule_decision(actor, source_id, "feint-reveal", parts, options, true)?;
        let Some(revealed) = chosen.filter(|card| cards.contains(card)) else {
            return Err(EngineError::Rejected("Reveal a conflict card from your hand.".to_owned()));
        };
        let fee = self.agenda_round_fee(actor)?;
        if fee != 0.0 && self.pay_influence(actor, fee)?.is_some() {
            return Err(EngineError::Rejected("The additional reveal requirement cannot be paid.".to_owned()));
        }
        let card = self.instance_mut(&revealed)?;
        card.revealed_hand_key = Some(card.secret_key.clone());
        let generation = card.entry_generation;
        let name = self.def(self.instance(&revealed)?)?.name.clone();
        self.log("public", &format!("{} reveals {name} for Feint.", self.name(actor)), None)?;
        let duty = format!("feint-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.feint_duties.get_or_insert_default().push(super::helpers::literal(
            json!({"id":duty,"actor":actor,"sourceId":source_id,"cardId":revealed,"generation":generation}),
        )?);
        let mut feint_before = json!({"conflict":before,"card":saved,"generationAfter":null});
        if let Some(fields) = feint_before.as_object_mut() {
            match saved.as_ref() {
                Some(card) => {
                    let after = self.instance(&card.id)?.entry_generation;
                    fields.insert("generationAfter".to_owned(), json!(after));
                }
                None => {
                    fields.remove("card");
                    fields.remove("generationAfter");
                }
            }
        }
        self.record_benefit(json!({"kind":"feint","ruleEffectId":duty,"seatId":actor,"amount":1,"feintBefore":feint_before}))
    }

    // ts: the hiddenAgent op of Engine.applyOps
    pub(super) fn apply_hidden_agent(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Err(EngineError::Rejected("Hidden Agent needs its aftermath conflict.".to_owned()));
        };
        let conflict_id = conflict.id.clone();
        let choices = self.hidden_agent_participants(actor, conflict);
        let options = choices.iter().map(|id| json!({"id":id,"label":self.name(id)})).collect();
        let parts = vec![json!(conflict_id), json!(choices)];
        let seat = self.continuity_rule_decision(actor, source_id, "hidden-agent-seat", parts, options, false)?;
        let Some(seat) = seat.filter(|seat| choices.contains(seat)) else {
            return Err(EngineError::Rejected("Choose another faction that participated.".to_owned()));
        };
        let others: Vec<String> = self
            .hidden_agent_sources(&seat)?
            .into_iter()
            .filter(|other| other.hidden_agent_target.as_deref() == Some(actor))
            .map(|other| other.id.clone())
            .collect();
        for other in others {
            self.remove_instance(&other, ZoneName::Discard)?;
        }
        self.instance_mut(source_id)?.hidden_agent_target = Some(seat);
        Ok(())
    }

    // ts: Engine.worldGoneMadRaces
    fn world_gone_mad_races(&self, target: &CardInstance) -> EngineResult<Vec<String>> {
        if !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Character
            || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str())
        {
            return Ok(Vec::new());
        }
        let mut races: Vec<String> = Vec::new();
        for other in active_factions(&self.state) {
            if other.seat_id != target.controller_seat
                && self.tension_toward_seat(&target.controller_seat, &other.seat_id)? == 5.0
            {
                let race = self.political_race(other);
                if !races.contains(&race) {
                    races.push(race);
                }
            }
        }
        Ok(races)
    }

    // ts: Engine.applyWorldGoneMad
    fn apply_world_gone_mad(&mut self, actor: &str, source_id: &str, target_id: Option<&String>) -> EngineResult<()> {
        let races = match target_id.and_then(|id| self.state.instances.get(id)) {
            Some(target) => self.world_gone_mad_races(target)?,
            None => Vec::new(),
        };
        let Some(target_id) = target_id.filter(|_| !races.is_empty()) else {
            return Err(EngineError::Rejected(
                "Choose a non-ambassador whose faction has directed tension five toward a race in play.".to_owned(),
            ));
        };
        let (generation, controller) = {
            let target = self.instance(target_id)?;
            (target.entry_generation, target.controller_seat.clone())
        };
        let options = races.iter().map(|id| json!({"id": id, "label": id})).collect();
        let parts = vec![json!(target_id), json!(generation), json!(races)];
        let race = self.continuity_rule_decision(actor, source_id, "world-race", parts, options, false)?;
        let Some(race) = race.filter(|race| races.contains(race)) else {
            return Err(EngineError::Rejected("Choose a qualifying race.".to_owned()));
        };
        let id = format!("world-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let due = self.state.turn + 1;
        self.state.world_gone_mad.get_or_insert_with(Vec::new).push(super::helpers::literal(json!({
            "id": id, "sourceId": source_id, "actor": actor, "controller": controller,
            "targetId": target_id, "generation": generation, "race": race, "due": due,
        }))?);
        self.record_benefit(json!({"kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": id}))
    }

    // ts: Engine.applyExpendable
    fn apply_expendable(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let candidates = self.expendable_candidates(actor)?;
        let old = self
            .ambassador_card(faction(&self.state, actor)?)
            .map(|card| (card.id.clone(), card.entry_generation));
        let Some((old_id, old_generation)) = old.filter(|_| !candidates.is_empty()) else {
            return Err(EngineError::Rejected("No eligible Drakh Ambassador can replace this ambassador.".to_owned()));
        };
        let generation = self.instance(source_id)?.entry_generation;
        let mut listed = Vec::new();
        let mut options = Vec::new();
        for id in &candidates {
            let card = self.instance(id)?;
            listed.push(json!([card.id, card.entry_generation, card.secret_key]));
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
        }
        let parts = vec![json!(generation), json!(old_id), json!(old_generation), json!(listed)];
        let chosen = self.continuity_rule_decision(actor, source_id, "expendable-search", parts, options, true)?;
        let Some(replacement) = chosen.filter(|id| candidates.contains(id)) else {
            return Err(EngineError::Rejected("Choose an eligible Drakh Ambassador from your deck.".to_owned()));
        };
        self.move_zone(&replacement, ZoneName::Hand)?;
        self.instance_mut(&replacement)?.face_down = false;
        let seat = self.faction_mut(actor)?;
        seat.drakh = true;
        seat.standard_victory_eligible = false;
        if !seat.designations.iter().any(|entry| entry == "drakh") {
            seat.designations.push("drakh".to_owned());
        }
        let opts = super::replacement::ReplaceOptions {
            free: true,
            transfer_marks: false,
            permission: Some(super::replacement::ReplacePermission::Expendable),
            expendable_source: Some(crate::model::IdGeneration { id: source_id.to_owned(), generation }),
            ..Default::default()
        };
        self.finish_replace(actor, &old_id, &replacement, &opts)
    }

    // ts: Engine.applyRemainingTactics, the ISA kind
    pub(super) fn apply_remaining_tactics(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        match op.get("kind").and_then(Value::as_str) {
            Some("world") => return self.apply_world_gone_mad(actor, source_id, targets.first()),
            Some("isa") => {}
            Some("expendable") => return self.apply_expendable(actor, source_id),
            _ => return Err(EngineError::Invariant("an applyRemainingTactics kind other than world, isa or expendable")),
        }
        if !self.remaining_tactics_event_allowed(actor, self.instance(source_id)?)? {
            return Err(EngineError::Rejected("The ISA already exists or this player cannot found it.".to_owned()));
        }
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            if !seat.drakh && !self.isa_membership_blocked(&seat.seat_id)? {
                seats.push(seat.seat_id.clone());
            }
        }
        let generation = self.instance(source_id)?.entry_generation;
        let mut asked: Vec<String> = Vec::new();
        let mut joined: Vec<String> = Vec::new();
        for _ in 0..seats.len() {
            let open: Vec<&String> = seats.iter().filter(|id| !asked.contains(id)).collect();
            let options = open.iter().map(|id| json!({"id":id,"label":format!("Ask {}", self.name(id))})).collect();
            let parts = vec![json!(generation), json!(asked), json!(joined)];
            let next = self.continuity_rule_decision(actor, source_id, "isa-invite-order", parts, options, false)?;
            let Some(next) = next.filter(|id| open.contains(&id)) else {
                return Err(EngineError::Rejected("Choose a remaining eligible faction.".to_owned()));
            };
            asked.push(next.clone());
            let parts = vec![json!(generation), json!(asked), json!(joined)];
            let options = vec![json!({"id":"yes","label":"Join the ISA"}), json!({"id":"no","label":"Decline membership"})];
            match self.continuity_rule_decision(&next, source_id, "isa-invite", parts, options, false)?.as_deref() {
                Some("yes") if !joined.contains(&next) => joined.push(next),
                Some("yes" | "no") => {}
                _ => return Err(EngineError::Rejected("Choose whether to join.".to_owned())),
            }
        }
        if joined.len() < 2 || !joined.iter().any(|id| id == actor) {
            return Ok(());
        }
        self.state.isa = super::helpers::literal(
            json!({"exists":true,"founderSeat":actor,"members":joined,"sourceId":source_id,"generation":generation}),
        )?;
        let source = self.instance_mut(source_id)?;
        source.converted_card_type = Some(super::helpers::literal(json!("aftermath"))?);
        source.converted_subtypes = Some(super::helpers::literal(json!(["Global"]))?);
        source.uncontrolled_global = Some(true);
        source.face_down = false;
        Ok(())
    }

    // ts: Engine.rebukeAttacks
    pub(crate) fn rebuke_attacks(
        &self,
        actor: &str,
        target: Option<&str>,
    ) -> EngineResult<Vec<&crate::model::AttackHistory>> {
        let seat = faction(&self.state, actor)?;
        let since = seat.last_substantive_sequence.max(seat.last_pass_sequence.unwrap_or(-1));
        Ok(self
            .state
            .attack_history
            .iter()
            .flatten()
            .filter(|attack| {
                attack.completed
                    && attack.target_ambassador
                    && attack.target_seat == actor
                    && attack.sequence > since
                    && target.is_none_or(|id| attack.attacker_id == id)
                    && self.state.instances.get(&attack.attacker_id).is_some_and(|card| {
                        self.in_play(card) && card.entry_generation == attack.attacker_generation
                    })
            })
            .collect())
    }

    // ts: Engine.eventPlayLegalWithBudgetQuote
    /// Whether `actor` may play the event `card` now: its behavior gates in order, its identity,
    /// round and response gates, and whether some target makes it affordable.
    pub(crate) fn event_play_legal_with_budget_quote(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let full = self.behavior(card)?;
        if full.as_ref().and_then(|b| b.final_event_copy_kind)
            == Some(CoincidenceOrPremonition::Coincidence)
        {
            return Ok(!self.coincidence_choices(actor, &card.id)?.is_empty());
        }
        let event = full.as_ref().and_then(|b| b.event.as_ref());
        if event.is_some_and(|e| e.loyalty_contest.unwrap_or(false))
            && !self.has_loyalty_candidate(actor)?
        {
            return Ok(false);
        }
        if let Some(event) = event
            && !self.faction_purge_effects_legal(actor, crate::model::ActorOrTarget::Actor, &event.ops)?
        {
            return Ok(false);
        }
        // R1 p. 38 Requirements; R1 p. 8: losing your own influence must be payable without going below 3.
        if let Some(event) = event {
            let loss: f64 = event
                .ops
                .iter()
                .filter_map(|op| {
                    let crate::model::EffectOp::Object129(lose) = op else { return None };
                    (lose.who == Some(crate::model::ActorOrTarget::Actor)
                        || (lose.who.is_none() && event.target == EventBehaviorTarget::NoneValue))
                        .then_some(lose.amount.0)
                })
                .sum();
            if loss > 0.0 && (faction(&self.state, actor)?.influence_rating as f64) - loss < 3.0 {
                return Ok(false);
            }
        }
        if event.is_some_and(|e| e.remaining_tactics.is_some())
            && !self.remaining_tactics_event_allowed(actor, card)?
        {
            return Ok(false);
        }
        if event.is_some_and(|e| e.entry_promotion_event.is_some())
            && self.entry_promotion_event_candidates(actor, card, false)?.is_empty()
        {
            return Ok(false);
        }
        if !self.round_event_legal(actor, card)? || !self.round_play_allowed(actor, card)? {
            return Ok(false);
        }
        if !self.response_event_legal(actor, card)? {
            return Ok(false);
        }
        if self.ongoing_kind(card)? == Some(OngoingCardPolicy::Portrait) {
            let host_id = self
                .state
                .crusade_host_id
                .get(actor)
                .and_then(|id| id.as_deref())
                .unwrap_or("");
            let host = self.state.instances.get(host_id);
            let Some(host) = host else {
                return Ok(false);
            };
            if !self.in_play(host)
                || !self.behavior(host)?.is_some_and(|b| b.crusade.is_some())
                || self
                    .state
                    .crusade_order
                    .get(actor)
                    .is_some_and(|order| !order.is_empty())
            {
                return Ok(false);
            }
        }
        if event.is_some_and(|e| e.ops.iter().any(|op| op.op() == "joinIsa"))
            && self.isa_membership_blocked(actor)?
        {
            return Ok(false);
        }
        let Some(behavior) = event else {
            return Ok(false);
        };
        if !self.identity_allows(&*self.def(card)?, Some(actor))? {
            return Ok(false);
        }
        if behavior.recovery_service == Some(EventBehaviorRecoveryService::Retribution)
            && card.event_mode.as_deref() == Some("damage")
            && self.retribution_targets(actor, 0)?.is_empty()
        {
            return Ok(false);
        }
        if behavior.condition_event == Some(EventBehaviorConditionEvent::NightwatchPurge)
            && !self.any_nightwatch_majority()?
        {
            return Ok(false);
        }
        match behavior.recovery_event {
            Some(crate::model::RecoveryEventKind::Heroic) => {
                if self.heroic_aid_plans(actor, card)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(crate::model::RecoveryEventKind::Ideals) => {
                if self.return_to_ideals_plans(actor)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(crate::model::RecoveryEventKind::Triple) => {
                if self.triple_cross_plans(actor)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(crate::model::RecoveryEventKind::NotDead) => {
                if self.not_dead_yet_plans(actor, card)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(crate::model::RecoveryEventKind::Position)
                if self.offer_a_position_plans(actor)?.is_empty() => {
                    return Ok(false);
                }
            Some(crate::model::RecoveryEventKind::Position) | None => {}
        }
        if behavior.combat_search_policy == Some(CombatSearchPolicy::FirstOne) {
            // ts: Engine.combatSearchFirstOneReady
            let seat = faction(&self.state, actor)?;
            if !self.state.shadow_war
                || self.faction_mark_total(seat, MarkName::Shadow)? != 0.0
                || self.faction_mark_total(seat, MarkName::Vorlon)? != 0.0
            {
                return Ok(false);
            }
        }
        if let Some(kind) = behavior.tactical_event
            && self.tactical_event_plans(actor, card, kind, false)?.is_empty()
        {
            return Ok(false);
        }
        if let Some(policy) = behavior.entry_policy_event
            && !self.entry_policy_event_legal(actor, policy)?
        {
            return Ok(false);
        }
        if behavior.faction_event == Some(FactionEventKind::AllCards) {
            for agenda in
                controlled(&self.state.instances, actor).filter(|c| c.zone == ZoneName::Agenda)
            {
                let definition = self.def(agenda)?;
                let text = definition
                    .effective_text_by_ruleset
                    .get(&self.state.manifest.ruleset_id)
                    .unwrap_or(&definition.printed_text);
                if js::contains_word_ignore_ascii_case(text, "transfer") {
                    return Ok(false);
                }
            }
        }
        if let Some(tactic) = behavior.participant_tactic
            && self.participant_tactic_plans(actor, tactic)?.is_empty()
        {
            return Ok(false);
        }
        if let Some(kind) = behavior.conflict_modifier {
            let mut legal_target = false;
            for conflict in &self.state.conflicts {
                if self.modifier_target_legal(actor, kind, conflict)?
                    && !self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
                {
                    legal_target = true;
                    break;
                }
            }
            if !legal_target {
                return Ok(false);
            }
        }
        match behavior.entry_economy {
            Some(kind @ (EventBehaviorEntryEconomy::Business | EventBehaviorEntryEconomy::Visitor)) => {
                if self.business_targets(actor, card, kind == EventBehaviorEntryEconomy::Visitor)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(EventBehaviorEntryEconomy::Soul) => {
                if self.soul_targets(actor)?.is_empty() {
                    return Ok(false);
                }
            }
            Some(EventBehaviorEntryEconomy::Liberating) => {
                let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
                let mut any = false;
                for seat in active_factions(&self.state) {
                    any |= self.liberating_amount(&seat.seat_id)? > 0
                        && self.event_influence_cost(actor, card, Some(&format!("seat:{}", seat.seat_id)))? <= spendable;
                }
                if !any {
                    return Ok(false);
                }
            }
            _ => {}
        }
        if behavior.chrysalis.unwrap_or(false) && self.chrysalis_pairs(actor)?.is_empty() {
            return Ok(false);
        }
        if let Some(kind) = behavior.assembly {
            let kind = serde_json::to_value(kind)
                .map_err(|_| EngineError::Invariant("an assembly kind"))?;
            if !self.assembly_playable(actor, kind.as_str().unwrap_or_default())? {
                return Ok(false);
            }
        }
        match behavior.participation_event {
            Some(EventBehaviorParticipationEvent::AboveItAll) => {
                // ts: Engine.aboveConflicts
                if !self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated && conflict.multi_side
                }) {
                    return Ok(false);
                }
            }
            Some(EventBehaviorParticipationEvent::Vip) => {
                let mut legal = false;
                for conflict in &self.state.conflicts {
                    legal = legal || self.vip_conflict_legal(conflict)?;
                }
                if !legal {
                    return Ok(false);
                }
            }
            Some(
                EventBehaviorParticipationEvent::SacrificePlay
                | EventBehaviorParticipationEvent::FightLegends,
            ) => {
                let targets = self.targets_for(actor, target_name(behavior.target))?;
                if !self.some_additional_target(actor, behavior, &targets)? {
                    return Ok(false);
                }
            }
            _ => {}
        }
        if behavior.purge_mark_cost == Some(MarkName::Vorlon) {
            let need = MarkAmount {
                mark: MarkName::Vorlon,
                amount: 1,
            };
            if self.faction_mark_total(faction(&self.state, actor)?, MarkName::Vorlon)?
                < self.required_play_marks(&need, 0.0)?
            {
                return Ok(false);
            }
        }
        if let Some(kind) = behavior.political_intervention
            && matches!(
                kind,
                EventBehaviorPoliticalIntervention::Truce
                    | EventBehaviorPoliticalIntervention::PopularWar
            ) && !self.has_political_event_pair(kind)?
            {
                return Ok(false);
            }

        for mark in behavior.forbid_actor_marks.iter().flatten() {
            if self.faction_mark_total(faction(&self.state, actor)?, *mark)? > 0.0 {
                return Ok(false);
            }
        }
        if behavior.racial_choice == Some(EventBehaviorRacialChoice::Reputation)
            && self.ambassador_card(faction(&self.state, actor)?).is_none()
        {
            return Ok(false);
        }
        let policy = behavior.ops.iter().find_map(|op| {
            if let crate::model::EffectOp::Object84(policy) = op {
                Some(policy)
            } else {
                None
            }
        });
        if let Some(policy) = policy {
            let affordable = if matches!(
                policy.kind,
                ParticipationPolicyKind::Highest | ParticipationPolicyKind::FullAbility
            ) {
                let targets = self.targets_for(actor, target_name(behavior.target))?;
                self.some_affordable_target(actor, card, behavior, &targets)?
            } else {
                self.actor_spendable(actor)? >= self.event_influence_cost(actor, card, None)?
            };
            if !affordable {
                return Ok(false);
            }
            if matches!(
                policy.kind,
                ParticipationPolicyKind::LeadershipRisk | ParticipationPolicyKind::RacialFleetBonus
            ) && !self.state.conflicts.iter().any(|conflict| {
                    policy_conflict_legal(actor, policy.kind, conflict)
                })
            {
                return Ok(false);
            }
            if policy.kind == ParticipationPolicyKind::Highest
                && !self
                    .state
                    .conflicts
                    .iter()
                    .any(|c| c.status == ConflictStateStatus::Initiated)
            {
                return Ok(false);
            }
            if policy.kind == ParticipationPolicyKind::FullAbility {
                let mut any = false;
                for candidate in self.state.instances.values() {
                    if self.not_in_vain_target(candidate)? {
                        any = true;
                        break;
                    }
                }
                if !any {
                    return Ok(false);
                }
            }
        }
        let outside_action =
            self.state.phase != PhaseName::Action || self.state.substep == "mercenary";
        if let Some(count) = behavior.first_action_count
            && (outside_action || self.action_chance_ordinal(actor) as f64 >= count.0)
        {
            return Ok(false);
        }
        if behavior.selection == Some(EventBehaviorSelection::CoordinatedFire)
            && self.coordinated_options(actor)?.is_empty()
        {
            return Ok(false);
        }
        if behavior.once_per_player_per_turn.unwrap_or(false)
            && self.state.event_plays.iter().any(|play| {
                play.player_seat == actor
                    && play.definition_id == card.definition_id
                    && play.turn == Some(self.state.turn)
            })
        {
            return Ok(false);
        }
        let first_action_only = behavior.first_action_only.unwrap_or(false);
        if first_action_only && (outside_action || self.action_chance_ordinal(actor) != 0) {
            return Ok(false);
        }
        if first_action_only && behavior.target == EventBehaviorTarget::Conflict {
            let mut open = false;
            for conflict in &self.state.conflicts {
                if conflict.status == ConflictStateStatus::Initiated
                    && !self.event_host_protected(
                        actor,
                        Some(&conflict.id),
                        Some("conflict"),
                        None,
                    )?
                {
                    open = true;
                    break;
                }
            }
            if !open {
                return Ok(false);
            }
        }
        if behavior.modes.is_some() {
            return Ok(!self.event_modes(actor, card)?.is_empty());
        }
        // Use the same effective cost as payment, retaining affordable target discounts.
        // Reversals quote their recorded event play rather than a card instance.
        if behavior.target != EventBehaviorTarget::ReversibleEvent
            && self.actor_spendable(actor)? < self.event_influence_cost(actor, card, None)?
        {
            let targets = if behavior.target == EventBehaviorTarget::Faction {
                self.faction_target_ambassadors()?
            } else {
                self.ordinary_event_targets(actor, card, behavior)?
            };
            let mut affordable = false;
            for target in targets {
                if self.event_influence_cost(actor, card, Some(&target.id))?
                    <= self.actor_spendable(actor)?
                {
                    affordable = true;
                    break;
                }
            }
            if !affordable {
                return Ok(false);
            }
        }
        if behavior.immediate_conflict_declaration.unwrap_or(false) {
            let turn = self.state.turn;
            if outside_action
                || self.state.conflicts.iter().any(|c| {
                    c.initiator_seat == actor
                        && (c.initiated_turn == Some(turn)
                            || (c.declared_turn.is_none_or(|declared| declared == turn)
                                && c.status != ConflictStateStatus::Declared))
                })
            {
                return Ok(false);
            }
            let card_only = self
                .state
                .immediate_declaration
                .as_ref()
                .and_then(|frame| frame.card_only)
                .unwrap_or(false);
            let mut declarable = false;
            for rotating in self.event_rotation_candidates(actor, behavior)? {
                let reserve = self.event_influence_cost(actor, card, None)?
                    + self.host_rotate_influence_cost(rotating)?;
                if !self
                    .immediate_declaration_entries_reserved(
                        actor,
                        reserve,
                        Some(&rotating.id),
                        card_only,
                        None,
                    )?
                    .is_empty()
                {
                    declarable = true;
                    break;
                }
            }
            if !declarable {
                return Ok(false);
            }
        }
        if behavior.damage_event.is_some()
            && self.ordinary_event_targets(actor, card, behavior)?.is_empty()
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        if behavior.forbid_actor_race.as_deref() == Some(seat.race.as_str()) {
            return Ok(false);
        }
        if behavior.forbid_actor_isa.unwrap_or(false)
            && self.active_isa_members().iter().any(|m| m == actor)
        {
            return Ok(false);
        }
        if behavior.rotate_ambassador_cost.unwrap_or(false) {
            let Some(ambassador) = self.ambassador_card(seat) else {
                return Ok(false);
            };
            if !self.search_cost_character_ready(actor, ambassador)?
                || !self.can_rotate_card_for_cost(ambassador)?
                || self.actor_spendable(actor)?
                    < self.event_influence_cost(actor, card, None)?
                        + self.host_rotate_influence_cost(ambassador)?
            {
                return Ok(false);
            }
        }
        if behavior.fleet_sponsor_by_race.unwrap_or(false)
            && self.arms_race_options(actor, card)?.is_empty()
        {
            return Ok(false);
        }
        if behavior.find_focus.unwrap_or(false) && !self.find_focus_legal(actor)? {
            return Ok(false);
        }
        if behavior.selection == Some(EventBehaviorSelection::SameConflictFleets) {
            if !self
                .state
                .conflicts
                .iter()
                .any(|c| c.status == ConflictStateStatus::Initiated)
            {
                return Ok(false);
            }
            let cards = self.event_selection_cards(actor, card)?;
            if !self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && cards
                        .iter()
                        .filter(|target| {
                            conflict.commitments.iter().any(|entry| {
                                entry.instance_id == target.id
                                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                            })
                        })
                        .count()
                        >= 2
            }) {
                return Ok(false);
            }
        }
        if behavior.ability_trade.is_some()
            && self.actor_spendable(actor)? < self.event_influence_cost(actor, card, None)?
        {
            return Ok(false);
        }
        if let Some(race) = behavior
            .require_actor_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && seat.race != race
        {
            return Ok(false);
        }
        if let Some(count) = behavior
            .require_discard_count
            .filter(|count| js::truthy_number(count.0))
        {
            let discards = self
                .state
                .instances
                .values()
                .filter(|c| c.owner_seat == actor && c.zone == ZoneName::Discard)
                .count();
            if (discards as f64) < count.0 {
                return Ok(false);
            }
        }
        if behavior.require_drakh_faction.unwrap_or(false) && !seat.drakh {
            return Ok(false);
        }
        let sponsor_mode = match behavior.sponsor_action {
            Some(EventBehaviorSponsorAction::AffirmAlliance) => {
                Some(CardInstanceSponsorActionMode::AffirmAlliance)
            }
            Some(EventBehaviorSponsorAction::Seductive) => {
                Some(CardInstanceSponsorActionMode::Seductive)
            }
            Some(
                EventBehaviorSponsorAction::CrawlingChaos | EventBehaviorSponsorAction::Hindsight,
            )
            | None => None,
        };
        if let Some(mode) = sponsor_mode
            && self.sponsor_action_targets(actor, mode, Some(card))?.is_empty()
        {
            return Ok(false);
        }
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
            && (full
                .as_ref()
                .is_some_and(|b| b.id == "event.news-of-galactic-import")
                || behavior.ops.iter().any(|op| op.op() == "generateConflict"))
        {
            return Ok(false);
        }
        if behavior.rotate_controlled_location.unwrap_or(false)
            || behavior.rotate_controlled_character.is_some()
            || js::truthy_str(behavior.rotate_ambassador_and_trait.as_deref())
            || js::truthy_str(behavior.rotate_controlled_trait.as_deref())
            || behavior.rotate_controlled_min_psi.is_some()
        {
            let ambassador = self
                .state
                .instances
                .get(seat.ambassador_instance_id.as_deref().unwrap_or(""));
            if js::truthy_str(behavior.rotate_ambassador_and_trait.as_deref()) {
                let ready = match ambassador {
                    Some(ambassador) => self.search_cost_character_ready(actor, ambassador)?,
                    None => false,
                };
                if !ready {
                    return Ok(false);
                }
            }
            if self.event_rotation_candidates(actor, behavior)?.is_empty() {
                return Ok(false);
            }
        }
        if behavior.target_own_participant_fleet.unwrap_or(false)
            || behavior.target_leaderless_opposing_fleet.unwrap_or(false)
        {
            let targets = self.targets_for(actor, "fleet")?;
            if !self.some_additional_target(actor, behavior, &targets)? {
                return Ok(false);
            }
        }
        if behavior.after_attack_participation.unwrap_or(false)
            && self.after_attack_choices(actor, None)?.is_empty()
        {
            return Ok(false);
        }
        if behavior.require_war_or_shadow_military.unwrap_or(false) {
            let mut legal = false;
            for conflict in &self.state.conflicts {
                legal = legal || eyes_conflict_legal(conflict)?;
            }
            if !legal {
                return Ok(false);
            }
        }
        if let Some(kind) = behavior.combat_history
            && self.combat_event_attacks(actor, kind, None)?.is_empty()
        {
            return Ok(false);
        }
        if behavior.ambassador_attack_rebuke.unwrap_or(false) && self.rebuke_attacks(actor, None)?.is_empty() {
            return Ok(false);
        }
        if behavior.move_attached_enhancement.unwrap_or(false) {
            let targets = self.targets_for(actor, "enhancement")?;
            if !self.some_additional_target(actor, behavior, &targets)? {
                return Ok(false);
            }
        }
        if js::truthy_str(behavior.target_neutral_teep_with_faction_trait.as_deref()) {
            let targets = self.targets_for(actor, "character")?;
            if !self.some_additional_target(actor, behavior, &targets)? {
                return Ok(false);
            }
        }
        if behavior.forbid_actor_psi_corps.unwrap_or(false) && seat.psi_corps {
            return Ok(false);
        }
        if behavior
            .target_turn_gain_cost
            .is_some_and(|m| js::truthy_number(m.0))
            || behavior.require_faction_enhancement.unwrap_or(false)
        {
            let gains = behavior
                .target_turn_gain_cost
                .is_some_and(|m| js::truthy_number(m.0));
            let mut found = false;
            for entry in &self.state.factions {
                let Some(ambassador) = entry
                    .ambassador_instance_id
                    .as_deref()
                    .filter(|id| !entry.eliminated && !id.is_empty())
                    .and_then(|id| self.state.instances.get(id))
                else {
                    continue;
                };
                if self.event_additional_target_legal(actor, behavior, ambassador, None)?
                    && (!gains
                        || self.actor_spendable(actor)?
                            >= self.event_influence_cost(actor, card, Some(&ambassador.id))?)
                {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if behavior.feint.unwrap_or(false) {
            let feints = self.feint_conflicts(actor)?;
            if feints.is_empty() {
                return Ok(false);
            }
            let mut holds_conflict = false;
            for card in self.hand(actor)? {
                holds_conflict = holds_conflict
                    || (self.def(card)?.primary_type == CardType::Conflict
                        && self.behavior(card)?.is_some_and(|b| b.conflict.is_some()));
            }
            if !holds_conflict
                && !feints.iter().any(|conflict| {
                    conflict.card_instance_id.as_deref().is_some_and(|id| !id.is_empty())
                })
            {
                return Ok(false);
            }
        }
        if behavior.not_alone.unwrap_or(false)
            && !self.not_alone_attackers_any(actor, self.event_influence_cost(actor, card, None)?)?
        {
            return Ok(false);
        }
        if behavior.doomed_expedition.unwrap_or(false) {
            let mut searched = false;
            for seat in active_factions(&self.state) {
                searched |= self.doomed_search_targets_any(actor, &seat.seat_id)?;
            }
            if !searched {
                return Ok(false);
            }
        }
        if behavior.ready_action.is_some() {
            let targets = self.targets_for(actor, target_name(behavior.target))?;
            if !self.some_affordable_target(actor, card, behavior, &targets)? {
                return Ok(false);
            }
        }
        if behavior.effect_text_cost == Some(EventBehaviorEffectTextCost::FleetRecovery) {
            let targets = self.targets_for(actor, "fleet")?;
            if !self.some_additional_target(actor, behavior, &targets)? {
                return Ok(false);
            }
        }
        if behavior.choose_influence == Some(EventBehaviorChooseInfluence::OverBrink) {
            let spare = self.actor_spendable(actor)? - self.event_influence_cost(actor, card, None)?;
            if !self.brink_payment_legal(js::max(0.0, spare.floor()))? {
                return Ok(false);
            }
        }
        if behavior.require_ready_own_fleet.unwrap_or(false) {
            let targets = self.targets_for(actor, "fleet")?;
            if !self.some_affordable_target(actor, card, behavior, &targets)? {
                return Ok(false);
            }
        }
        if behavior.target_current_ability_payment.is_some()
            || behavior.target_printed_cost_payment.is_some()
        {
            let targets = self.targets_for(actor, target_name(behavior.target))?;
            if !self.some_affordable_target(actor, card, behavior, &targets)? {
                return Ok(false);
            }
        }
        // ts: Engine.eventStrengthConflictLegal
        if let Some(strength) = behavior.conflict_strength.as_ref() {
            let oppose = serde_json::to_value(strength.mode).ok() == Some(Value::from("oppose"));
            let kind = behavior
                .conflict_type
                .as_deref()
                .filter(|kind| !kind.is_empty());
            if !self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && kind.is_none_or(|kind| conflict.r#type == kind)
                    && !(conflict.multi_side && oppose)
            }) {
                return Ok(false);
            }
        }
        if let Some(maximum) = behavior.max_target_printed_military {
            let mut found = false;
            for target in self.targets_for(actor, "fleet")? {
                if (self.def(target)?.printed_abilities.military.unwrap_or(0) as f64) <= maximum.0 {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if behavior
            .require_supporting_location_conflict
            .unwrap_or(false)
        {
            let mut found = false;
            for target in self.targets_for(actor, "fleet")? {
                if self.supports_location_conflict(target)? {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if behavior.purge_mark_cost.is_some()
            && self.event_mark_cost_sources(actor, behavior)?.is_empty()
        {
            return Ok(false);
        }
        if matches!(
            behavior.target,
            EventBehaviorTarget::DiscardEvent | EventBehaviorTarget::DiscardCharacter
        ) && self
            .targets_for(actor, target_name(behavior.target))?
            .is_empty()
        {
            return Ok(false);
        }
        if self
            .state
            .forbid_events_until_turn
            .is_some_and(|until| self.state.turn <= until)
        {
            return Ok(false);
        }
        if behavior.once_per_turn.unwrap_or(false)
            && self.state.event_plays.iter().any(|play| {
                play.definition_id == card.definition_id && play.turn == Some(self.state.turn)
            })
        {
            return Ok(false);
        }
        if behavior.once_per_player_per_game.unwrap_or(false)
            && self.state.event_plays.iter().any(|play| {
                play.definition_id == card.definition_id
                    && play.player_seat == actor
                    && !play.reversed
            })
        {
            return Ok(false);
        }
        if behavior.call_for_help.unwrap_or(false) && self.unique_fewest_inner_circle_seat()?.is_none() {
            return Ok(false);
        }
        if behavior.hidden_pressures.unwrap_or(false) {
            let mut redirectable = false;
            for target in self.targets_for(actor, "character")? {
                if !self.hidden_pressure_options(actor, target)?.is_empty() {
                    redirectable = true;
                    break;
                }
            }
            if !redirectable {
                return Ok(false);
            }
        }
        if behavior.require_free_trade.unwrap_or(false) && !self.has_free_trade(actor)? {
            return Ok(false);
        }
        if behavior.require_tension_toward_target.is_some() {
            let mut any = false;
            for seat in self.turn_order() {
                any = any || (seat != actor && self.event_tension_target_legal(actor, behavior, &seat)?);
            }
            if !any {
                return Ok(false);
            }
            match self.ambassador_card(faction(&self.state, actor)?) {
                Some(ambassador) if !ambassador.rotated && !ambassador.neutralized => {}
                _ => return Ok(false),
            }
        }
        if behavior.target == EventBehaviorTarget::Outside
            && self.targets_for(actor, "outside")?.is_empty()
        {
            return Ok(false);
        }
        if behavior
            .require_influence_above_shadow_vorlon
            .unwrap_or(false)
        {
            let floor = self.substituted_influence_floor(actor, card, MarkName::Shadow)?
                + self.substituted_influence_floor(actor, card, MarkName::Vorlon)?;
            if faction(&self.state, actor)?.influence_rating as f64 <= floor {
                return Ok(false);
            }
        }
        if behavior.require_opposable_conflict.unwrap_or(false)
            && !self
                .state
                .conflicts
                .iter()
                .any(|c| c.status == ConflictStateStatus::Initiated && !c.multi_side)
        {
            return Ok(false);
        }
        let truthy_flag = |flag: Option<bool>| flag.unwrap_or(false);
        let needs_target = behavior.state_treatment.is_some_and(|treatment| {
            serde_json::to_value(treatment).ok() != Some(Value::from("scapegoats"))
        }) || truthy_flag(behavior.require_opposing_own_conflict)
            || behavior.target_faction_mark.is_some()
            || truthy_flag(behavior.target_own_loyal_character)
            || truthy_flag(behavior.require_mundane_target)
            || truthy_flag(behavior.require_source_psi_participation)
            || behavior.rotation_target_comparison.is_some()
            || truthy_flag(behavior.require_conflict_target_character)
            || truthy_flag(behavior.require_target_positive_psi)
            || behavior.ready_target.is_some()
            || truthy_flag(behavior.require_ready_positive_psi_target)
            || truthy_flag(behavior.target_foreign_race)
            || behavior.variable_influence.is_some()
            || truthy_flag(behavior.require_target_ambassador)
            || behavior.require_unmarked_target_in_marked_faction.is_some()
            || behavior.target_mark_required.is_some()
            || behavior.controlled_fleet_military_per_unrest.is_some()
            || behavior.require_target_marks_all.is_some()
            || js::truthy_str(behavior.target_printed_race.as_deref())
            || behavior.ops.iter().any(|op| op.op() == "raceDrink");
        if needs_target {
            let targets = if behavior.target == EventBehaviorTarget::Faction {
                self.faction_target_ambassadors()?
            } else {
                self.targets_for(actor, target_name(behavior.target))?
            };
            if !self.some_additional_target(actor, behavior, &targets)? {
                return Ok(false);
            }
        }
        if let Some(treatment) = behavior.casualty_treatment {
            let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
            let mut playable = false;
            if treatment == crate::model::CasualtyTreatmentKind::Subversion {
                playable = !self.casualty_payers(actor, treatment)?.is_empty()
                    && spendable >= self.event_influence_cost(actor, card, None)?;
            } else {
                for target in self.targets_for(actor, "character")? {
                    if self.casualty_target_legal(actor, treatment, target)?
                        && spendable >= self.event_influence_cost(actor, card, Some(&target.id))?
                    {
                        playable = true;
                        break;
                    }
                }
            }
            if !playable {
                return Ok(false);
            }
        }
        if behavior.conflict_control.is_some() {
            if self.state.conflicts.is_empty() {
                return Ok(false);
            }
            let control = behavior.conflict_control;
            for conflict in &self.state.conflicts {
                let allowed = match control {
                    Some(control) => self.ordinary_conflict_control_target_legal(actor, control, conflict)?,
                    None => false,
                };
                if allowed
                    && !self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
                    && self.actor_spendable(actor)? >= self.event_influence_cost(actor, card, Some(&conflict.id))?
                {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        if behavior.require_conflict_card.unwrap_or(false) {
            let mut found = false;
            for conflict in &self.state.conflicts {
                if !matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Declared
                ) {
                    continue;
                }
                let Some(id) = conflict
                    .card_instance_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                else {
                    continue;
                };
                // A conflict naming a missing card makes TypeScript read `undefined.zone`.
                let card = self
                    .state
                    .instances
                    .get(id)
                    .ok_or(EngineError::Invariant("a conflict names a missing card"))?;
                if self.in_play(card) {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if behavior
            .require_all_major_agendas_before_shadow_war
            .unwrap_or(false)
        {
            if self.state.shadow_war {
                return Ok(false);
            }
            for seat in active_factions(&self.state) {
                let mut major = false;
                for agenda in controlled(&self.state.instances, &seat.seat_id)
                    .filter(|c| c.zone == ZoneName::Agenda)
                {
                    if !agenda.face_down
                        && self
                            .behavior(agenda)?
                            .is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major))
                    {
                        major = true;
                        break;
                    }
                }
                if !major {
                    return Ok(false);
                }
            }
        }
        if let Some(need) = behavior.require_faction_marks.as_ref()
            && !self.entry_mark_requirement_met(actor, need, None)?
        {
            return Ok(false);
        }
        if behavior.forbid_psi_corps_faction.unwrap_or(false)
            && self
                .state
                .factions
                .iter()
                .any(|entry| !entry.eliminated && entry.psi_corps)
        {
            return Ok(false);
        }
        if behavior.require_leading_fleet.unwrap_or(false) {
            let leaders = self.targets_for(actor, "controlled-character")?;
            let mut any = false;
            for target in leaders {
                if self.event_character_target_legal(behavior, target)? {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if behavior.target == EventBehaviorTarget::Conflict
            && let Some(kind) = behavior
                .conflict_type
                .as_deref()
                .filter(|kind| !kind.is_empty())
        {
            let oppose = behavior.anti_psi_training == Some(true);
            if !self.state.conflicts.iter().any(|conflict| {
                event_strength_conflict_legal(conflict, Some(kind), oppose)
            }) {
                return Ok(false);
            }
        }
        if behavior.anti_psi_training.unwrap_or(false)
            && self.actor_spendable(actor)? < self.event_influence_cost(actor, card, None)?
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.eventCharacterTargetLegal
    pub(crate) fn event_character_target_legal(
        &self,
        event: &EventBehavior,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if event.require_not_ambassador.unwrap_or(false)
            && self
                .state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(target.id.as_str()))
        {
            return Ok(false);
        }
        if let Some(minimum) = event.min_target_doom_marks
            && self.mark_total(target, MarkName::Doom)? < minimum.0
        {
            return Ok(false);
        }
        if event.require_leading_fleet.unwrap_or(false)
            && super::stat_reads::led_fleet_ids(&self.state, target).is_empty()
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.supportsLocationConflict
    pub(crate) fn supports_location_conflict(&self, target: &CardInstance) -> EngineResult<bool> {
        Ok(self.def(target)?.primary_type == CardType::Fleet
            && matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
            && self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && js::truthy_str(conflict.target_location_id.as_deref())
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && serde_json::to_value(entry.role).ok() == Some(Value::from("support"))
                    })
            }))
    }
}

// ts: Engine.eyesConflictLegal
pub(crate) fn eyes_conflict_legal(conflict: &ConflictState) -> EngineResult<bool> {
    if conflict.status != ConflictStateStatus::Initiated {
        return Ok(false);
    }
    if conflict.war || conflict.r#type != "military" {
        return Ok(conflict.war);
    }
    let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
    Ok(behavior
        .as_ref()
        .and_then(|behavior| behavior.conflict.as_ref()?.require_faction_marks.as_ref())
        .is_some_and(|need| need.mark == MarkName::Shadow && need.amount > 0))
}

// ts: Engine.policyConflictLegal
pub(crate) fn policy_conflict_legal(
    actor: &str,
    kind: ParticipationPolicyKind,
    conflict: &ConflictState,
) -> bool {
    !matches!(
        kind,
        ParticipationPolicyKind::LeadershipRisk | ParticipationPolicyKind::RacialFleetBonus
    ) || (conflict.status == ConflictStateStatus::Initiated
        && conflict.r#type == "military"
        && (kind != ParticipationPolicyKind::LeadershipRisk || conflict.initiator_seat == actor))
}

impl Engine {
    // ts: Engine.ongoingIrrelevantFee
    /// The extra influence a character pays to take part in a conflict while an Irrelevant source
    /// stands for the conflict's initiator and the character is not strong enough to ignore it.
    pub(super) fn ongoing_irrelevant_fee(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<f64> {
        if self.state.vorlon_influence <= 0 || self.def(card)?.primary_type != CardType::Character
        {
            return Ok(0.0);
        }
        let mut sources = 0usize;
        for source in self.ongoing_sources(OngoingCardPolicy::Irrelevant)? {
            if self.faction_enhancement_targets(source)?.contains(&conflict.initiator_seat) {
                sources += 1;
            }
        }
        if sources == 0 {
            return Ok(0.0);
        }
        for mark in [MarkName::Shadow, MarkName::Vorlon, MarkName::Destiny] {
            if self.mark_total(card, mark)? > 0.0 {
                return Ok(0.0);
            }
        }
        let definition = self.def(card)?;
        let mut strongest = f64::NEG_INFINITY;
        for ability in crate::model::ABILITIES {
            strongest = strongest
                .max(self.reader().current_ability(card, &definition, ability)?);
        }
        if strongest >= self.state.vorlon_influence as f64 / 2.0 {
            return Ok(0.0);
        }
        Ok(3.0 * sources as f64)
    }

    // ts: Engine.ongoingParticipationFee
    pub(super) fn ongoing_participation_fee(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<f64> {
        let mut fee = self.ongoing_irrelevant_fee(card, conflict)?;
        if self.def(card)?.primary_type == CardType::Fleet {
            for leader in super::stat_reads::leaders_for_fleet(&self.state, &card.id) {
                let committed = conflict.commitments.iter().any(|entry| {
                    entry.instance_id == leader.id
                        && entry.entry_generation == Some(leader.entry_generation)
                        && entry.role == CommitmentRole::Leader
                });
                if !committed {
                    fee += self.ongoing_irrelevant_fee(leader, conflict)?;
                }
            }
        }
        Ok(fee)
    }

    /// ts: `abilityUseAllowed`: the card can pay for its rotation and the Irrelevant fees.
    pub(super) fn participation_fee_affordable(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let fee = self.ongoing_participation_fee(card, conflict)?;
        Ok(fee <= 0.0
            || self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                >= self.host_rotate_influence_cost(card)? + fee)
    }

    // ts: Engine.notAlonePairCost
    pub(super) fn not_alone_pair_cost(
        &self,
        attacker: &CardInstance,
        conflict_ids: &[&str],
    ) -> EngineResult<f64> {
        let mut cost = self.host_rotate_influence_cost(attacker)?;
        let mut seen = BTreeSet::new();
        for id in conflict_ids {
            if !seen.insert(*id) {
                continue;
            }
            if let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == *id) {
                cost += self.ongoing_participation_fee(attacker, conflict)?;
            }
        }
        Ok(cost)
    }

    // ts: Engine.notAloneTargets
    /// (target id, conflict id) for every attack `attacker` may make in a conflict.
    pub(super) fn not_alone_targets(
        &self,
        actor: &str,
        attacker: &CardInstance,
    ) -> EngineResult<Vec<(String, String)>> {
        if attacker.controller_seat != actor
            || self.def(attacker)?.primary_type != CardType::Character
            || self.reader().card_irrevocable(attacker)?
            || self.event_host_protected(actor, Some(&attacker.id), Some("character"), None)?
        {
            return Ok(Vec::new());
        }
        let mut targets = Vec::new();
        for conflict in &self.state.conflicts {
            for target in self.attack_targets(attacker, conflict, actor)? {
                targets.push((target.id.clone(), conflict.id.clone()));
            }
        }
        Ok(targets)
    }

    // ts: Engine.notAloneAttackers
    /// Whether some controlled character can afford to attack two different targets.
    pub(crate) fn not_alone_attackers_any(&self, actor: &str, reserve: f64) -> EngineResult<bool> {
        let available = self.payment_spendable(faction(&self.state, actor)?)? - reserve;
        for attacker in controlled(&self.state.instances, actor) {
            if self.not_alone_affordable(actor, attacker, available)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Whether `attacker` has two different targets its faction can pay to attack together.
    pub(super) fn not_alone_affordable(
        &self,
        actor: &str,
        attacker: &CardInstance,
        available: f64,
    ) -> EngineResult<bool> {
        let targets = self.not_alone_targets(actor, attacker)?;
        for (first, first_conflict) in &targets {
            for (second, second_conflict) in &targets {
                if first != second
                    && self.not_alone_pair_cost(attacker, &[first_conflict, second_conflict])? <= available
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }
}

impl Engine {
    // ts: Engine.tacticalEventPlans
    /// Every attacker and target a tactical event could use now that the actor can still pay.
    pub(crate) fn tactical_event_plans(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: crate::model::TacticalEventKind,
        paid: bool,
    ) -> EngineResult<Vec<crate::model::TacticalAttackPlan>> {
        use crate::model::{
            CardInstanceGrantedSpecialAttack, SpecialAttackSpec, SpecialAttackSpecAbility,
            TacticalAttackPlan, TacticalAttackPlanKind as Plan, TacticalEventKind as Kind,
        };
        let plan_kind = match kind {
            Kind::Breach => Plan::Breach,
            Kind::Hostile => Plan::Hostile,
            Kind::Rampage => Plan::Rampage,
            Kind::Lashing => Plan::Lashing,
            Kind::Dragon => Plan::Dragon,
            Kind::ShotDark => Plan::ShotDark,
        };
        let plan = |attacker: &str, attacker_generation: i64, target: &CardInstance, conflict: Option<&str>| {
            TacticalAttackPlan {
                kind: plan_kind,
                attacker_id: attacker.to_owned(),
                attacker_generation,
                target_id: target.id.clone(),
                target_generation: target.entry_generation,
                conflict_id: conflict.map(str::to_owned),
                ability: None,
            }
        };
        let mut plans = Vec::new();
        if kind == Kind::Dragon {
            for seat in active_factions(&self.state) {
                if !self.event_host_protected(actor, Some(&format!("seat:{}", seat.seat_id)), Some("faction"), None)? {
                    plans.push(TacticalAttackPlan {
                        kind: plan_kind,
                        attacker_id: String::new(),
                        attacker_generation: 0,
                        target_id: seat.seat_id.clone(),
                        target_generation: 0,
                        conflict_id: None,
                        ability: None,
                    });
                }
            }
            return Ok(plans);
        }
        let shot_paid = source
            .combat_search_plan
            .as_ref()
            .and_then(|plan| plan.shot.as_ref())
            .is_some_and(|shot| shot.paid == Some(true));
        for attacker in controlled(&self.state.instances, actor) {
            if !self.in_play(attacker)
                || attacker.neutralized
                || attacker.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            if kind == Kind::ShotDark {
                if attacker.rotated || !self.can_rotate_to_attack(attacker, None, actor)? {
                    continue;
                }
                if !paid
                    && !shot_paid
                    && (self.purge_mark_blocked(MarkName::Conspiracy)?
                        || self.simple_purgeable_total(attacker, MarkName::Conspiracy)?
                            < self.required_purge(actor, 1.0)?)
                {
                    continue;
                }
            }
            let primary = self.def(attacker)?.primary_type;
            if kind != Kind::Rampage && primary != CardType::Character {
                continue;
            }
            if !matches!(primary, CardType::Character | CardType::Fleet)
                || self.event_host_protected(actor, Some(&attacker.id), Some("character-or-fleet"), None)?
            {
                continue;
            }
            if matches!(kind, Kind::Breach | Kind::Lashing) {
                if attacker.rotated || !self.can_rotate_to_attack(attacker, None, actor)? {
                    continue;
                }
                let mut virtual_attacker = attacker.clone();
                virtual_attacker.granted_special_attack = Some(Box::new(CardInstanceGrantedSpecialAttack {
                    generation: attacker.entry_generation,
                    until_turn: self.state.turn,
                    spec: SpecialAttackSpec {
                        ability: if kind == Kind::Breach {
                            SpecialAttackSpecAbility::Leadership
                        } else {
                            SpecialAttackSpecAbility::TargetHighest
                        },
                        cost: None,
                        target_races: None,
                        target_teep: None,
                        target_mark: None,
                        retaliation: None,
                        discard_after_attack: None,
                        discard_hand: None,
                        target_fleets: None,
                    },
                }));
                for target in self.outside_targets_of(&virtual_attacker, actor, Some(true))? {
                    if (kind != Kind::Breach || !super::stat_reads::led_fleet_ids(&self.state, target).is_empty())
                        && !self.event_host_protected(actor, Some(&target.id), Some("character"), None)?
                    {
                        plans.push(plan(&attacker.id, attacker.entry_generation, target, None));
                    }
                }
            } else {
                for conflict in &self.state.conflicts {
                    if kind == Kind::Hostile
                        && !conflict.commitments.iter().any(|entry| {
                            entry.instance_id == attacker.id
                                && entry.entry_generation.is_none_or(|g| g == attacker.entry_generation)
                        })
                    {
                        continue;
                    }
                    if kind == Kind::Rampage
                        && !self.state.attack_history.iter().flatten().any(|h| {
                            h.completed
                                && h.turn == self.state.turn
                                && h.attacker_id == attacker.id
                                && h.attacker_generation == attacker.entry_generation
                                && h.conflict_id.as_deref() == Some(conflict.id.as_str())
                        })
                    {
                        continue;
                    }
                    let mut unrotated = attacker.clone();
                    unrotated.rotated = false;
                    for target in self.calculate_attack_targets(&unrotated, conflict, actor, true, None)? {
                        if !self.event_host_protected(actor, Some(&target.id), Some("character-or-fleet"), None)? {
                            plans.push(plan(&attacker.id, attacker.entry_generation, target, Some(&conflict.id)));
                        }
                    }
                }
            }
        }
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let base = if paid { 0.0 } else { self.event_influence_cost(actor, source, None)? };
        let mut affordable = Vec::new();
        for entry in plans {
            let rotation = match self.state.instances.get(&entry.attacker_id) {
                Some(card) if !card.rotated => self.host_rotate_influence_cost(card)?,
                _ => 0.0,
            };
            if base + rotation <= spendable {
                affordable.push(entry);
            }
        }
        Ok(affordable)
    }
}

/// A pair of fleets that may attack one target in one conflict together.
pub(crate) struct CoordinatedOption {
    pub(crate) ids: [String; 2],
    pub(crate) target_id: String,
    pub(crate) conflict_id: String,
}

impl Engine {
    // ts: Engine.coordinatedPairFits
    fn coordinated_pair_fits(
        &self,
        first: &CardInstance,
        second: &CardInstance,
        target: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let mut ability = None;
        for candidate in self.attack_effective_abilities(target, conflict, first)? {
            if !self.attack_use_sources(first, candidate, target)?.is_empty() {
                ability = Some(candidate);
                break;
            }
        }
        let Some(ability) = ability else {
            return Ok(false);
        };
        let skirmish = conflict.declaration_blanked_at_reveal != Some(true)
            && super::content::get_behavior(Some(&conflict.behavior_id))?
                .and_then(|b| b.conflict.as_ref().and_then(|c| c.racial_fleet_skirmish))
                == Some(true)
            && self.skirmish_role_allowed(first, conflict, crate::model::SupportOrOppose::Support)?;
        let side_seat = if skirmish { &conflict.initiator_seat } else { &first.controller_seat };
        let source_ability = self
            .attack_use_sources(first, ability, target)?
            .first()
            .copied()
            .ok_or(EngineError::Invariant("a coordinated attack source"))?;
        let mut proposed = conflict.clone();
        let entry = |card: &CardInstance, role, source, as_ability, leading: Option<String>| {
            crate::model::Commitment {
                monitored_cause: None,
                unpaid_conflict_modifiers: None,
                used_own_psi: None,
                attacked_during_conflict: None,
                participation_change_id: None,
                contest_suppressed_by: None,
                highest_trait_ability: None,
                card_action_id: None,
                leading_fleet_id: leading,
                entry_generation: Some(card.entry_generation),
                instance_id: card.id.clone(),
                seat_id: card.controller_seat.clone(),
                side_seat: side_seat.clone(),
                role,
                source_ability: source,
                as_ability,
                half_contribution: None,
            }
        };
        proposed.commitments.push(entry(first, CommitmentRole::Attack, source_ability, ability, None));
        for leader in self.state.instances.values() {
            if self.in_play(leader)
                && !leader.neutralized
                && super::stat_reads::led_fleet_ids(&self.state, leader).contains(&first.id.as_str())
            {
                proposed.commitments.push(entry(
                    leader,
                    CommitmentRole::Leader,
                    crate::model::AbilityName::Leadership,
                    crate::model::AbilityName::Leadership,
                    Some(first.id.clone()),
                ));
            }
        }
        Ok(self
            .attack_targets(second, &proposed, &second.controller_seat)?
            .iter()
            .any(|t| t.id == target.id))
    }

    // ts: Engine.coordinatedOptions
    pub(crate) fn coordinated_options(&self, actor: &str) -> EngineResult<Vec<CoordinatedOption>> {
        let mut fleets = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet {
                fleets.push(card);
            }
        }
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut out = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            for target in self.participant_fleet_cards(conflict)? {
                let mut eligible = Vec::new();
                for fleet in &fleets {
                    if !self.event_host_protected(actor, Some(&fleet.id), Some("any-in-play"), None)?
                        && self
                            .attack_targets(fleet, conflict, &fleet.controller_seat)?
                            .iter()
                            .any(|t| t.id == target.id)
                    {
                        eligible.push(*fleet);
                    }
                }
                for (a, first) in eligible.iter().enumerate() {
                    for second in eligible.iter().skip(a + 1) {
                        if spendable
                            >= self.host_rotate_influence_cost(first)?
                                + self.host_rotate_influence_cost(second)?
                            && self.coordinated_pair_fits(first, second, target, conflict)?
                        {
                            out.push(CoordinatedOption {
                                ids: [first.id.clone(), second.id.clone()],
                                target_id: target.id.clone(),
                                conflict_id: conflict.id.clone(),
                            });
                        }
                    }
                }
            }
        }
        Ok(out)
    }
}

impl Engine {
    // ts: Engine.loyaltyCandidates, whether it finds any pair
    /// A limited character in hand whose identity another seat's non-ambassador character in play
    /// shares, when the copy could be sponsored in its place.
    fn has_loyalty_candidate(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        for copy in self.hand(actor)? {
            let copy_definition = self.def(copy)?;
            if copy_definition.primary_type != CardType::Character
                || copy_definition.identity_class != IdentityClass::Limited
            {
                continue;
            }
            for target in self.state.instances.values() {
                if !self.in_play(target)
                    || target.controller_seat == actor
                    || self.def(target)?.primary_type != CardType::Character
                    || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref()
                        == Some(target.id.as_str())
                    || self.def(target)?.identity_key != copy_definition.identity_key
                {
                    continue;
                }
                let prior = self.context.loyalty_sponsor_target.replace(Some(super::IdGeneration {
                    id: target.id.clone(),
                    generation: target.entry_generation,
                }));
                let sponsor = self.can_sponsor(seat, copy, false, true);
                self.context.loyalty_sponsor_target.replace(prior);
                if sponsor? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.retributionTargets
    pub(super) fn retribution_targets(&self, actor: &str, stage: i64) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || card.face_down {
                continue;
            }
            let primary = self.def(card)?.primary_type;
            let kind = if primary == CardType::Fleet { "fleet" } else { "character" };
            if self.event_host_protected(actor, Some(&card.id), Some(kind), None)? {
                continue;
            }
            let wanted = if stage == 0 {
                primary == CardType::Character
                    && card.controller_seat == actor
                    && self.effective_bold_traits(card)?.iter().any(|t| t.to_lowercase().contains("techno-mage"))
            } else {
                primary == CardType::Fleet
            };
            if wanted {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    // ts: Engine.retributionPrepared
    pub(crate) fn retribution_prepared(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        let Some(data) = source.recovery_data.as_ref() else {
            return Ok(false);
        };
        let entries = data.entries.as_deref().unwrap_or_default();
        if data.turn != Some(self.state.turn)
            || data.source_generation != Some(source.entry_generation)
            || data.amount.is_none()
            || entries.len() != 2
        {
            return Ok(false);
        }
        for (stage, entry) in (0_i64..).zip(entries) {
            if !self.retribution_targets(actor, stage)?.iter().any(|c| c.id == entry.id && c.entry_generation == entry.generation) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.prepareRetributive
    pub(crate) fn prepare_retributive(&mut self, actor: &str, source_id: &str, stage: i64) -> EngineResult<()> {
        let targets: Vec<(String, i64, String)> = self
            .retribution_targets(actor, stage)?
            .into_iter()
            .map(|c| Ok((c.id.clone(), c.entry_generation, self.def(c)?.name.clone())))
            .collect::<EngineResult<_>>()?;
        if targets.is_empty() {
            return Err(EngineError::Rejected("No legal damage target remains.".to_owned()));
        }
        let turn = self.state.turn;
        let source = self.instance_mut(source_id)?;
        let generation = source.entry_generation;
        if stage == 0 {
            source.recovery_data = Some(Box::new(super::helpers::literal(json!({
                "turn": turn, "sourceGeneration": generation, "entries": [],
            }))?));
        }
        let mut entries = serde_json::Map::new();
        for (id, entry_generation, _) in &targets {
            entries.insert(id.clone(), json!(entry_generation));
        }
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": if stage == 0 { "Choose your Techno-mage." } else { "Choose a fleet." },
            "publicPrompt": format!("{} is choosing Retributive Strike targets.", self.name(actor)),
            "options": targets.iter().map(|(id, _, name)| json!({"id": id, "label": name})).collect::<Vec<_>>(),
            "min": 1,
            "max": 1,
        });
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("retributive-prepare"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("stage".to_owned(), json!(stage));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishRetributivePreparation
    pub(crate) fn finish_retributive_preparation(
        &mut self,
        actor: &str,
        id: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let r = &pending.resume;
        let source_id = r.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = self.must_control_hand(actor, &source_id)?;
        if r.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || source.recovery_data.as_ref().and_then(|data| data.source_generation) != Some(source.entry_generation)
        {
            return Err(EngineError::Rejected("The event entry changed.".to_owned()));
        }
        // ts: `Number(r.stage)`
        let stage = r.get("stage").and_then(Value::as_i64).unwrap_or_default();
        if stage < 2 {
            let offered = r.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let target = self
                .retribution_targets(actor, stage)?
                .into_iter()
                .find(|c| c.id == id && Some(c.entry_generation) == offered)
                .map(|c| (c.id.clone(), c.entry_generation));
            let Some((target_id, target_generation)) = target else {
                return Err(EngineError::Rejected("That target entry changed.".to_owned()));
            };
            if let Some(data) = self.instance_mut(&source_id)?.recovery_data.as_mut() {
                data.entries.get_or_insert_default().push(crate::model::IdGenerationAmount {
                    id: target_id,
                    generation: target_generation,
                    amount: 0,
                });
            }
            if stage == 0 {
                return self.prepare_retributive(actor, &source_id, 1);
            }
            let source = self.instance(&source_id)?;
            let max = (self.payment_spendable(faction(&self.state, actor)?)? - self.event_influence_cost(actor, source, None)?).max(0.0);
            let mut options = Vec::new();
            let mut amount = 0.0;
            while amount < max + 1.0 {
                let label = js::number_to_string(amount);
                options.push(json!({"id": label, "label": label}));
                amount += 1.0;
            }
            let partial = json!({
                "questionSourceId": source_id,
                "chooserSeat": actor,
                "kind": "list",
                "optional": false,
                "visibility": "public",
                "prompt": "Choose influence to apply as damage to both targets.",
                "publicPrompt": format!("{} is choosing a damage payment.", self.name(actor)),
                "options": options,
                "min": 1,
                "max": 1,
            });
            let mut resume: serde_json::Map<String, Value> = r.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            resume.insert("stage".to_owned(), json!(2));
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(());
        }
        // ts: `Number(id)`
        let amount = id.parse::<f64>().unwrap_or(f64::NAN);
        if !amount.is_finite() || amount.fract() != 0.0 || amount.abs() > 9_007_199_254_740_991.0 || amount < 0.0 {
            return Err(EngineError::Rejected("Choose a whole nonnegative payment.".to_owned()));
        }
        if let Some(data) = self.instance_mut(&source_id)?.recovery_data.as_mut() {
            data.amount = Some(js::JsNumber(amount));
        }
        let source = self.instance(&source_id)?;
        if !self.retribution_prepared(actor, source)?
            || self.payment_spendable(faction(&self.state, actor)?)? < self.event_influence_cost(actor, source, None)?
        {
            return Err(EngineError::Rejected("The targets or affordable payment changed.".to_owned()));
        }
        self.begin_play(actor, &source_id)
    }

    // ts: Engine.applyRecoveryService, the retribution kind
    pub(crate) fn apply_retribution(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let Some(data) = source.recovery_data.as_ref().filter(|data| data.turn == Some(self.state.turn)) else {
            return Err(EngineError::Rejected("The selected event entry changed.".to_owned()));
        };
        let entries = data.entries.clone().unwrap_or_default();
        let amount = data.amount.map_or(0.0, |amount| amount.0);
        if entries.len() != 2
            || entries.iter().any(|e| self.state.instances.get(&e.id).map(|c| c.entry_generation) != Some(e.generation))
        {
            return Err(EngineError::Rejected("A selected damage target changed.".to_owned()));
        }
        for entry in entries {
            let op = super::helpers::literal(json!({"op": "dealDamage", "amount": js::JsNumber(amount), "attack": false}))?;
            self.apply_ops(actor, source_id, &[op], &[entry.id])?;
        }
        Ok(())
    }
}

/// One Arms Race choice: a target race (its political faction under civil war) and a fleet in hand.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ArmsRaceOption {
    pub(crate) id: String,
    pub(crate) race: String,
    pub(crate) political: String,
    pub(crate) fleet_id: String,
    pub(crate) generation: i64,
    pub(crate) cost: f64,
}

impl Engine {
    // ts: Engine.armsRaceOptions
    pub(crate) fn arms_race_options(
        &self,
        actor: &str,
        event: &CardInstance,
    ) -> EngineResult<Vec<ArmsRaceOption>> {
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(Vec::new());
        };
        if !self.in_play(ambassador)
            || ambassador.rotated
            || ambassador.neutralized
            || ambassador.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(ambassador, "sponsor")?
            || !self.can_rotate_card(
                ambassador,
                actor,
                super::sponsor_sources::RotationPurpose::Cost,
            )?
        {
            return Ok(Vec::new());
        }
        let mut targets: Vec<(String, String)> = Vec::new();
        for race in self.effect_race_choices() {
            if self.state.civil_war_races.contains(&race) {
                for other in active_factions(&self.state) {
                    if other.race == race && other.seat_id != actor {
                        targets.push((race.clone(), other.faction_id.clone()));
                    }
                }
            } else if race != seat.race {
                targets.push((race.clone(), race));
            }
        }
        let reserved = self.event_influence_cost(actor, event, None)?
            + self.host_rotate_influence_cost(ambassador)?;
        let civil_war = self.state.civil_war_races.contains(&seat.race);
        let mut result = Vec::new();
        for (race, political) in targets {
            let tension = self
                .state
                .tensions
                .get(&tension_key(&self.political_race(seat), &political))
                .or_else(|| self.state.tensions.get(&tension_key(&seat.race, &race)))
                .copied()
                .unwrap_or(2);
            if tension < 4 {
                continue;
            }
            let mut discount = 0.0;
            for card in self.state.instances.values() {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Fleet
                    && (self.loyal_to(card, Some(&race))?
                        || civil_war
                            && race != seat.race
                            && card.controller_seat == actor
                            && self.loyal_to(card, Some(&seat.race))?)
                {
                    discount += 1.0;
                }
            }
            for fleet in self.hand(actor)? {
                let definition = self.def(fleet)?;
                if definition.primary_type != CardType::Fleet
                    || !self.can_sponsor(seat, fleet, false, true)?
                {
                    continue;
                }
                let Some(base) = self
                    .sponsor_instance_cost(seat, fleet, None, Some(&ambassador.id), 0.0)?
                    .cost()
                else {
                    continue;
                };
                let aid = self.aid_entry_fee(actor, &definition, None)?;
                let cost = self.sponsor_payable(seat, &definition, (base - aid - discount).max(0.0))?
                    + aid;
                if self.incoming_entry_affordable_reserved(actor, fleet, cost, reserved)? {
                    result.push(ArmsRaceOption {
                        id: format!("{political}:{}", fleet.id),
                        race: race.clone(),
                        political: political.clone(),
                        fleet_id: fleet.id.clone(),
                        generation: fleet.entry_generation,
                        cost,
                    });
                }
            }
        }
        Ok(result)
    }

    // ts: Engine.incomingEntryAffordable, with an ordinary reservation
    fn incoming_entry_affordable_reserved(
        &self,
        actor: &str,
        card: &CardInstance,
        amount: f64,
        ordinary_reserved: f64,
    ) -> EngineResult<bool> {
        let mut seat = faction(&self.state, actor)?.clone();
        seat.reaction_budget_quote = None;
        let ordinary = self.payment_spendable(&seat)?;
        let budget = self.reaction_card_budget(actor, Some(card))?;
        let limit = seat
            .continuity_application
            .as_ref()
            .and_then(|applied| applied.limit.map(|limit| (limit - applied.applied).max(0) as f64))
            .unwrap_or(f64::INFINITY);
        Ok(ordinary_reserved <= ordinary
            && amount + ordinary_reserved <= (ordinary + budget).min(limit))
    }
}

/// One Change of Heart or Defector entry: the replaced or copied target, the incoming character
/// in hand, Change of Heart's sponsor and the entry price.
#[derive(Debug, Clone)]
pub(crate) struct EntryPromotionCandidate {
    pub(crate) id: String,
    pub(crate) target: (String, i64),
    pub(crate) incoming: (String, i64),
    pub(crate) sponsor: Option<(String, i64)>,
    pub(crate) cost: f64,
}

impl Engine {
    // ts: Engine.entryPromotionHeartScope
    fn entry_promotion_heart_scope<T>(
        &self,
        incoming: &CardInstance,
        run: impl FnOnce(&Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let key = self.def(incoming)?.identity_key.clone();
        let old = self.context.entry_promotion_heart_identity.replace(Some(key));
        let result = run(self);
        self.context.entry_promotion_heart_identity.replace(old);
        result
    }

    // ts: Engine.entryPromotionDefectorAllowed
    pub(super) fn entry_promotion_defector_allowed(
        &self,
        actor: &str,
        target: &CardInstance,
        incoming: &CardInstance,
    ) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let Some(race) = self
            .behavior(target)?
            .and_then(|b| b.character.as_ref()?.disaffected_sponsor_race.clone())
        else {
            return Ok(false);
        };
        let incoming_def = self.def(incoming)?;
        Ok(target.controller_seat == actor
            && self.in_play(target)
            && self.zone_seat(incoming) == actor
            && incoming.zone == ZoneName::Hand
            && incoming_def.primary_type == CardType::Character
            && self.def(target)?.printed_cost.is_some()
            && incoming_def.printed_cost.is_some()
            && !incoming_def.undefined_influence_cost.unwrap_or(false)
            && self.loyal_to(incoming, Some(&race))?
            && !(self.promotion_restriction(incoming)? && !self.promotion_permission(incoming)?)
            && self.can_sponsor(seat, incoming, false, true)?
            // ts: Engine.replacementIdentityAllows, without moving the target
            && self.identity_allows_without(&incoming_def, None, Some(&target.id))?)
    }

    // ts: Engine.entryPromotionEntryPrice
    pub(crate) fn entry_promotion_entry_price(
        &self,
        actor: &str,
        source: &CardInstance,
        target: &CardInstance,
        incoming: &CardInstance,
    ) -> EngineResult<f64> {
        let seat = faction(&self.state, actor)?;
        let kind = self.behavior(source)?.and_then(|b| b.event.as_ref()?.entry_promotion_event);
        let incoming_def = self.def(incoming)?;
        let price = if kind == Some(crate::model::EventBehaviorEntryPromotionEvent::Heart) {
            (1.5 * self.loyalty_substituted_cost(seat, &incoming_def, false)?).ceil()
        } else {
            let printed = incoming_def.printed_cost.unwrap_or(0) - self.def(target)?.printed_cost.unwrap_or(0);
            (printed.max(0) as f64) + self.shadow_card_surcharge(seat, &incoming_def)?
        };
        Ok(price + self.aid_entry_fee(actor, &incoming_def, None)? + self.agenda_round_fee(actor)?)
    }

    // ts: Engine.entryPromotionEventCandidates
    pub(crate) fn entry_promotion_event_candidates(
        &self,
        actor: &str,
        source: &CardInstance,
        event_paid: bool,
    ) -> EngineResult<Vec<EntryPromotionCandidate>> {
        use crate::model::EventBehaviorEntryPromotionEvent as Kind;
        let seat = faction(&self.state, actor)?;
        let kind = self.behavior(source)?.and_then(|b| b.event.as_ref()?.entry_promotion_event);
        let mut out = Vec::new();
        for incoming in self.hand(actor)? {
            let incoming_def = self.def(incoming)?;
            if incoming_def.primary_type != CardType::Character
                || incoming_def.printed_cost.is_none()
                || incoming_def.undefined_influence_cost.unwrap_or(false)
            {
                continue;
            }
            for target in self.state.instances.values() {
                let legal = match kind {
                    Some(Kind::Defector) => self.entry_promotion_defector_allowed(actor, target, incoming)?,
                    Some(Kind::Heart) => {
                        target.zone == ZoneName::Support
                            && target.controller_seat != actor
                            && self.def(target)?.identity_key == incoming_def.identity_key
                            && incoming_def.identity_class == IdentityClass::Limited
                            && self.loyal_to(incoming, Some(&seat.race))?
                            && self.entry_promotion_heart_scope(incoming, |engine| {
                                engine.can_sponsor(seat, incoming, false, true)
                            })?
                    }
                    None => false,
                };
                if !legal {
                    continue;
                }
                let cost = self.entry_promotion_entry_price(actor, source, target, incoming)?;
                let event_cost = if event_paid { 0.0 } else { self.event_influence_cost(actor, source, None)? };
                let mut unquoted = seat.clone();
                unquoted.reaction_budget_quote = None;
                let ordinary = self.payment_spendable(&unquoted)?;
                let budget = self.reaction_card_budget(actor, Some(incoming))?;
                let mut quoted = seat.clone();
                quoted.reaction_budget_quote = Some(crate::model::FactionStateReactionBudgetQuote {
                    card_id: incoming.id.clone(),
                    amount: js::JsNumber(budget),
                    active: true,
                });
                let total = self.payment_spendable(&quoted)?;
                let sponsors: Vec<Option<&CardInstance>> = if kind == Some(Kind::Heart) {
                    self.sponsorship_sponsors(seat, incoming)?.into_iter().map(Some).collect()
                } else {
                    vec![None]
                };
                for sponsor in sponsors {
                    let rotation = match sponsor {
                        Some(sponsor) => self.host_rotate_influence_cost(sponsor)?,
                        None => 0.0,
                    };
                    if ordinary >= event_cost + rotation && total >= event_cost + rotation + cost {
                        out.push(EntryPromotionCandidate {
                            id: format!(
                                "{}|{}|{}",
                                target.id,
                                incoming.id,
                                sponsor.map_or("replace", |s| s.id.as_str())
                            ),
                            target: (target.id.clone(), target.entry_generation),
                            incoming: (incoming.id.clone(), incoming.entry_generation),
                            sponsor: sponsor.map(|s| (s.id.clone(), s.entry_generation)),
                            cost,
                        });
                    }
                }
            }
        }
        Ok(out)
    }

    // ts: Engine.entryPromotionJaDocNegation
    /// The other copy negating Change of Heart: the declared incoming character is lost.
    pub(crate) fn entry_promotion_ja_doc_negation(&mut self, event_id: &str, negator_id: &str) -> EngineResult<()> {
        let event = self.instance(event_id)?;
        let negator = self.instance(negator_id)?;
        let heart = self.behavior(event)?.and_then(|b| b.event.as_ref()?.entry_promotion_event)
            == Some(crate::model::EventBehaviorEntryPromotionEvent::Heart);
        let Some(choice) = event.entry_promotion_choice.clone().filter(|p| {
            heart && p.target_id == negator.id && p.target_generation == negator.entry_generation
        }) else {
            return Ok(());
        };
        let controller = event.controller_seat.clone();
        let chosen = self.entry_promotion_event_candidates(&controller, event, true)?.into_iter().find(|c| {
            c.target == (choice.target_id.clone(), choice.target_generation)
                && c.incoming == (choice.incoming_id.clone(), choice.incoming_generation)
                && c.sponsor.as_ref().map(|s| &s.0) == choice.sponsor_id.as_ref()
                && c.sponsor.as_ref().map(|s| s.1) == choice.sponsor_generation
        });
        let Some(c) = chosen else {
            return Err(EngineError::Rejected("The declared Change of Heart sponsorship changed.".to_owned()));
        };
        if let Some(error) = self.reaction_card_payment(&controller, &c.incoming.0, c.cost)? {
            return Err(EngineError::Rejected(error));
        }
        // TypeScript reads `c.sponsor!`: a Change of Heart candidate always has a sponsor.
        let (sponsor_id, _) = c.sponsor.clone().ok_or(EngineError::Invariant("a Change of Heart candidate without its sponsor"))?;
        self.rotate_for_cost(&sponsor_id, &controller)?;
        self.begin_card_action(&sponsor_id, "sponsor")?;
        self.move_zone(&c.incoming.0, ZoneName::Discard)?;
        self.instance_mut(&c.incoming.0)?.face_down = false;
        self.instance_mut(event_id)?.entry_promotion_choice = None;
        let name = self.def(self.instance(&c.incoming.0)?)?.name.clone();
        self.log("public", &format!("{name} is lost when the other copy negates Change of Heart (R2:p57:e4)."), None)?;
        Ok(())
    }

    // ts: Engine.entryPromotionPrepareEvent
    pub(crate) fn entry_promotion_prepare_event(
        &mut self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let choices = self.entry_promotion_event_candidates(actor, source, false)?;
        if choices.is_empty() {
            return Err(EngineError::Rejected(
                "There is no eligible affordable character entry.".to_owned(),
            ));
        }
        let generation = source.entry_generation;
        let rows: Vec<Value> = choices
            .iter()
            .map(|c| json!([c.id, c.target.1, c.incoming.1, js::JsNumber(c.cost)]))
            .collect();
        let mut options = Vec::new();
        for c in &choices {
            let incoming = self.def(self.instance(&c.incoming.0)?)?.name.clone();
            let sponsor = match c.sponsor.as_ref() {
                Some((id, _)) => format!("; rotate {}", self.def(self.instance(id)?)?.name),
                None => String::new(),
            };
            options.push(json!({
                "id": c.id,
                "label": format!("{incoming}: apply {}{sponsor}", js::number_to_string(c.cost)),
            }));
        }
        let parts = vec![json!(generation), Value::Array(rows)];
        let Some(id) =
            self.continuity_rule_decision(actor, source_id, "entry-promotion-event", parts, options, true)?
        else {
            return Ok(());
        };
        let chosen = choices
            .into_iter()
            .find(|c| c.id == id)
            .ok_or(EngineError::Invariant("entryPromotionPrepareEvent: the chosen entry"))?;
        let (sponsor_id, sponsor_generation) = chosen.sponsor.map_or((None, None), |(id, g)| (Some(id), Some(g)));
        self.instance_mut(source_id)?.entry_promotion_choice =
            Some(Box::new(crate::model::CardInstanceEntryPromotionChoice {
                generation,
                target_id: chosen.target.0,
                target_generation: chosen.target.1,
                incoming_id: chosen.incoming.0,
                incoming_generation: chosen.incoming.1,
                sponsor_id,
                sponsor_generation,
            }));
        Ok(())
    }

    // ts: Engine.entryPromotionExecuteEvent
    pub(crate) fn entry_promotion_execute_event(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        use crate::model::EventBehaviorEntryPromotionEvent as Kind;
        let source = self.instance(source_id)?;
        let choice = source.entry_promotion_choice.clone();
        let chosen = self.entry_promotion_event_candidates(actor, source, true)?.into_iter().find(|c| {
            choice.as_ref().is_some_and(|p| {
                c.target == (p.target_id.clone(), p.target_generation)
                    && c.incoming == (p.incoming_id.clone(), p.incoming_generation)
                    && c.sponsor.as_ref().map(|s| &s.0) == p.sponsor_id.as_ref()
                    && c.sponsor.as_ref().map(|s| s.1) == p.sponsor_generation
            })
        });
        let (Some(_), Some(c)) = (choice.filter(|p| p.generation == source.entry_generation), chosen) else {
            return Err(EngineError::Rejected("That entry choice changed.".to_owned()));
        };
        let seat = faction(&self.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
        let kind = self.behavior(source)?.and_then(|b| b.event.as_ref()?.entry_promotion_event);
        let rotation = match (kind, c.sponsor.as_ref()) {
            (Some(Kind::Heart), Some((id, _))) => self.host_rotate_influence_cost(self.instance(id)?)?,
            _ => 0.0,
        };
        let applications = c.cost + rotation;
        if kind == Some(Kind::Defector) {
            let fee = c.cost - self.agenda_round_fee(actor)?;
            if let Some(error) = self.reaction_card_payment(actor, &c.incoming.0, fee)? {
                return Err(EngineError::Rejected(error));
            }
            let opts = super::replacement::ReplaceOptions {
                free: true,
                transfer_marks: false,
                permission: Some(super::replacement::ReplacePermission::Defector),
                ..Default::default()
            };
            self.finish_replace(actor, &c.target.0, &c.incoming.0, &opts)?;
            let source = self.instance_mut(source_id)?;
            source.event_irreversible_reason =
                Some("A Disaffected character was removed by replacement (R2:p29:e2-e4).".to_owned());
            source.entry_promotion_applications = Some(Box::new(crate::model::CardInstanceEntryPromotionApplications {
                generation: js::JsNumber(source.entry_generation as f64),
                amount: js::JsNumber(applications),
            }));
            source.entry_promotion_choice = None;
            return Ok(());
        }
        let incoming_id = c.incoming.0.clone();
        if let Some(error) = self.reaction_card_payment(actor, &incoming_id, c.cost)? {
            return Err(EngineError::Rejected(error));
        }
        let (sponsor_id, _) = c.sponsor.clone().ok_or(EngineError::Invariant("entryPromotionExecuteEvent: the sponsor"))?;
        self.rotate_for_cost(&sponsor_id, actor)?;
        self.begin_card_action(&sponsor_id, "sponsor")?;
        let preserved = std::mem::replace(&mut self.context.preserve_sponsor_discounts, true);
        let key = self.def(self.instance(&incoming_id)?)?.identity_key.clone();
        let old = self.context.entry_promotion_heart_identity.replace(Some(key));
        let entered = self.enter_play_sponsored(&incoming_id, ZoneName::Support, actor, actor, Some(&sponsor_id));
        self.context.entry_promotion_heart_identity.replace(old);
        self.context.preserve_sponsor_discounts = preserved;
        entered?;
        self.foreign_character_sponsored(actor, &incoming_id)?;
        self.ongoing_galen_sponsorship(&incoming_id, actor)?;
        let seat = faction(&self.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence - ordinary, temporary - seat.temporary_influence);
        let incoming = self.instance(&incoming_id)?;
        let sponsor = self.instance(&sponsor_id)?;
        let mut record = json!({
            "kind": "sponsorAction",
            "seatId": actor,
            "amount": js::JsNumber(c.cost),
            "ordinaryApplied": ordinary,
            "temporaryApplied": temporary,
            "sponsorActionReceipt": {
                "mode": "change-heart",
                "characterId": incoming.id,
                "characterGeneration": incoming.entry_generation,
                "fromZone": "hand",
                "toZone": "support",
                "ordinaryApplied": ordinary,
                "temporaryApplied": temporary,
                "rotations": [{
                    "id": sponsor.id,
                    "generation": sponsor.entry_generation,
                    "sequence": sponsor.rotation_sequence.unwrap_or(0),
                }],
                "discards": [],
            },
        });
        if let (Some(purse), Some(fields)) = (self.incoming_entry_purse(incoming), record.as_object_mut()) {
            fields.insert("reactionPurse".to_owned(), serde_json::to_value(purse).map_err(|error| {
                EngineError::Unrepresentable(format!("a Change of Heart reaction purse: {error}"))
            })?);
        }
        self.record_benefit(record)?;
        let identity = self.def(self.instance(&incoming_id)?)?.identity_key.clone();
        let mut others = Vec::new();
        for card in self.state.instances.values() {
            if card.id != incoming_id && self.in_play(card) && self.def(card)?.identity_key == identity {
                others.push((card.owner_seat.clone(), card.id.clone()));
            }
        }
        for (owner, id) in others {
            self.return_ranked_character(&owner, &id, source_id)?;
        }
        let source = self.instance_mut(source_id)?;
        source.entry_promotion_applications = Some(Box::new(crate::model::CardInstanceEntryPromotionApplications {
            generation: js::JsNumber(source.entry_generation as f64),
            amount: js::JsNumber(applications),
        }));
        source.entry_promotion_choice = None;
        Ok(())
    }
}

impl Engine {
    // ts: Engine.afterAttackChoices
    /// Each choice is its option id with the participation it selects.
    pub(crate) fn after_attack_choices(
        &self,
        actor: &str,
        target_id: Option<&str>,
    ) -> EngineResult<Vec<(String, crate::model::CardInstanceSelectedParticipation)>> {
        use crate::model::SupportOrOppose;
        let mut choices = Vec::new();
        for history in self.state.attack_history.iter().flatten() {
            let target = self.state.instances.get(&history.attacker_id);
            let conflict = self
                .state
                .conflicts
                .iter()
                .find(|c| Some(&c.id) == history.conflict_id.as_ref());
            let (Some(target), Some(conflict), Some(source), Some(as_ability)) =
                (target, conflict, history.source_ability, history.as_ability)
            else {
                continue;
            };
            if !history.completed
                || history.turn != self.state.turn
                || history.attacker_seat.as_deref() != Some(actor)
                || target_id.is_some_and(|id| !id.is_empty() && id != history.attacker_id)
                || !self.in_play(target)
                || target.controller_seat != actor
                || target.entry_generation != history.attacker_generation
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.commitments.iter().any(|e| {
                    e.instance_id == target.id
                        && matches!(e.role, CommitmentRole::Support | CommitmentRole::Oppose)
                })
            {
                continue;
            }
            let mut unrotated = target.clone();
            unrotated.rotated = false;
            for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
                if role == SupportOrOppose::Oppose && conflict.multi_side {
                    continue;
                }
                if !self.can_participate_with(&unrotated, conflict, role, actor, Some((source, as_ability)))? {
                    continue;
                }
                let name = if role == SupportOrOppose::Support { "support" } else { "oppose" };
                let side_seat = if role == SupportOrOppose::Support {
                    conflict.initiator_seat.clone()
                } else {
                    actor.to_owned()
                };
                choices.push((
                    format!("{}-{name}", history.id),
                    crate::model::CardInstanceSelectedParticipation {
                        history_id: history.id.clone(),
                        role,
                        side_seat,
                    },
                ));
            }
        }
        Ok(choices)
    }

    // ts: Engine.applyOps, the afterAttackParticipation op
    pub(crate) fn after_attack_participation(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        use crate::model::{Commitment, CommitmentMonitoredCause, SupportOrOppose, VoluntaryOrMandatoryOrReversal};
        let changed = || EngineError::Rejected("That attack participation changed.".to_owned());
        let choice = self.instance(source_id)?.selected_participation.clone().ok_or_else(changed)?;
        let target = targets
            .first()
            .and_then(|id| self.state.instances.get(id))
            .cloned()
            .ok_or_else(changed)?;
        let history = self
            .state
            .attack_history
            .iter()
            .flatten()
            .find(|h| h.id == choice.history_id)
            .cloned()
            .ok_or_else(changed)?;
        let index = self
            .state
            .conflicts
            .iter()
            .position(|c| Some(&c.id) == history.conflict_id.as_ref())
            .ok_or_else(changed)?;
        if !self
            .after_attack_choices(actor, Some(&target.id))?
            .iter()
            .any(|(_, c)| c.history_id == choice.history_id && c.role == choice.role)
        {
            return Err(changed());
        }
        let (Some(source_ability), Some(as_ability)) = (history.source_ability, history.as_ability) else {
            return Err(changed());
        };
        let conflict_id = self.state.conflicts.get(index).ok_or(EngineError::Invariant("the attacked conflict"))?.id.clone();
        if choice.role == SupportOrOppose::Oppose {
            self.monitored_opposition(actor, &conflict_id, VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        let commitments = &self.state.conflicts.get(index).ok_or(EngineError::Invariant("the attacked conflict"))?.commitments;
        let was_participant = commitments.iter().any(|e| e.instance_id == target.id);
        let mut prior = Vec::new();
        for entry in commitments
            .iter()
            .filter(|e| e.instance_id == target.id && e.role == CommitmentRole::Attack)
        {
            let entry = serde_json::to_value(entry)
                .map_err(|error| EngineError::Unrepresentable(format!("a commitment: {error}")))?;
            prior.push(json!({"conflictId": conflict_id, "entry": entry}));
        }
        let id = format!("participation-change-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let responsible = self.monitored_responsible_actor(actor, None);
        let role = match choice.role {
            SupportOrOppose::Support => CommitmentRole::Support,
            SupportOrOppose::Oppose => CommitmentRole::Oppose,
        };
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("the attacked conflict"))?;
        conflict
            .commitments
            .retain(|e| e.instance_id != target.id || e.role != CommitmentRole::Attack);
        let existing = conflict.commitments.len();
        conflict.commitments.push(Commitment {
            monitored_cause: Some(CommitmentMonitoredCause {
                actor: responsible,
                origin: VoluntaryOrMandatoryOrReversal::Voluntary,
            }),
            unpaid_conflict_modifiers: None,
            used_own_psi: None,
            attacked_during_conflict: Some(true),
            participation_change_id: Some(id.clone()),
            contest_suppressed_by: None,
            highest_trait_ability: None,
            card_action_id: None,
            leading_fleet_id: None,
            entry_generation: Some(target.entry_generation),
            instance_id: target.id.clone(),
            seat_id: actor.to_owned(),
            side_seat: choice.side_seat.clone(),
            role,
            source_ability,
            as_ability,
            half_contribution: None,
        });
        if !was_participant {
            self.apply_participation_entry(index, &target.id, false, None)?;
        } else {
            let action = self
                .latest_card_action(&target.id, target.entry_generation)
                .map(|action| action.id.clone());
            let conflict = self
                .state
                .conflicts
                .get_mut(index)
                .ok_or(EngineError::Invariant("the attacked conflict"))?;
            if let Some(entry) = conflict
                .commitments
                .iter_mut()
                .find(|e| e.participation_change_id.as_deref() == Some(id.as_str()))
            {
                entry.card_action_id = action;
            }
        }
        let supported = self.state.conflicts.get(index).ok_or(EngineError::Invariant("the attacked conflict"))?.commitments.iter().any(|e| {
            e.instance_id == target.id
                && e.role == CommitmentRole::Support
                && e.entry_generation.is_none_or(|g| g == target.entry_generation)
        });
        self.note_participation_history(&target.id, target.entry_generation, &conflict_id, supported)?;
        self.join_fleet_leaders(index, &target.id)?;
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("the attacked conflict"))?;
        for entry in conflict.commitments.iter_mut().skip(existing) {
            entry.participation_change_id = Some(id.clone());
        }
        let turn = self.state.turn;
        self.record_benefit(json!({
            "kind": "participationWithdrawal", "seatId": actor, "amount": 1, "targetInstanceId": target.id,
            "targetEntryGeneration": target.entry_generation, "effectTurn": turn,
            "withdrawnCommitments": prior, "addedParticipationId": id,
        }))?;
        self.instance_mut(source_id)?.selected_participation = None;
        Ok(())
    }

    // ts: Engine.applyOps, the moveEnhancement op
    pub(crate) fn prompt_move_enhancement(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let moved = targets.first().and_then(|id| self.state.instances.get(id)).cloned();
        let hosts = match &moved {
            Some(moved) => self.enhancement_move_hosts(actor, moved)?,
            None => Vec::new(),
        };
        let Some(moved) = moved.filter(|_| !hosts.is_empty()) else {
            return Err(EngineError::Rejected("Choose an attached enhancement with a valid new host.".to_owned()));
        };
        let old = self.instance(moved.attached_to.as_deref().unwrap_or_default())?;
        let (old_id, old_generation) = (old.id.clone(), old.entry_generation);
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for id in &hosts {
            let host = self.instance(id)?;
            options.push(json!({"id": host.id, "label": self.def(host)?.name}));
            entries.insert(host.id.clone(), json!(host.entry_generation));
        }
        let resume = json!({
            "flow": "move-enhancement", "sourceId": source_id, "movedId": moved.id,
            "generation": moved.entry_generation, "oldHostId": old_id, "oldHostGeneration": old_generation,
            "hosts": entries, "turn": self.state.turn,
        });
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "target", "optional": false,
                "visibility": "public", "prompt": "Choose the enhancement's new host.",
                "publicPrompt": format!("{} is moving an enhancement.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            super::helpers::literal(resume)?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the move-enhancement answer
    pub(crate) fn answer_move_enhancement(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let id = |key: &str| match data.get(key) {
            Some(Value::String(text)) => text.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let (source_id, moved_id, old_id) = (id("sourceId"), id("movedId"), id("oldHostId"));
        let changed = || EngineError::Rejected("That attachment move changed.".to_owned());
        let (Some(_), Some(moved), Some(old), Some(host)) = (
            self.state.instances.get(&source_id),
            self.state.instances.get(&moved_id),
            self.state.instances.get(&old_id),
            self.state.instances.get(option),
        ) else {
            return Err(changed());
        };
        if data.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || data.get("generation").and_then(Value::as_i64) != Some(moved.entry_generation)
            || data.get("oldHostGeneration").and_then(Value::as_i64) != Some(old.entry_generation)
            || moved.attached_to.as_deref() != Some(old.id.as_str())
            || data.get("hosts").and_then(|h| h.get(&host.id)).and_then(Value::as_i64) != Some(host.entry_generation)
            || !self.enhancement_move_hosts(actor, moved)?.contains(&host.id)
        {
            return Err(changed());
        }
        let (old_generation, host_id) = (old.entry_generation, host.id.clone());
        self.record_intervention(&source_id, |engine| {
            engine.attach_with_mark_gain(&moved_id, &host_id)?;
            let moved = engine.instance(&moved_id)?;
            let host = engine.instance(&host_id)?;
            let benefit = json!({
                "kind": "attachmentMove", "seatId": actor, "amount": 1,
                "targetInstanceId": moved.id, "targetEntryGeneration": moved.entry_generation,
                "attachmentMove": {"from": old_id, "fromGeneration": old_generation,
                    "to": host.id, "toGeneration": host.entry_generation},
            });
            engine.record_benefit(benefit)?;
            engine.reconcile_attached_mark_purges()?;
            engine.check_neutralization(&old_id)?;
            engine.check_neutralization(&host_id)
        })
    }
}
