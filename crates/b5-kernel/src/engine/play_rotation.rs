//! The rotation costs of events and the sources of the damage events that sacrifice a card
//! (gameplay spine, milestone 27). A guard may refuse more than TypeScript would act on.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictStateStatus, EventBehavior,
    EventBehaviorDamageEvent, OngoingCardPolicy, ZoneName, js,
};

impl Engine {
    // ts: Engine.searchCostCharacterReady
    /// A foreign action's authority over another seat's character is not translated.
    pub(crate) fn search_cost_character_ready(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        if self.foreign_seat_frame() {
            return Err(EngineError::Unsupported(
                "characterActionAuthority: a foreign frame",
            ));
        }
        Ok(!super::blanking::unstuck_placeholder(Some(card))
            && card.controller_seat == actor
            && self.in_play(card)
            && self.def(card)?.primary_type == CardType::Character
            && !self.character_action_rotated(card)?
            && !card.neutralized
            && card.neutralized_at_turn != Some(self.state.turn))
    }

    // ts: Engine.damageEventSources
    pub(crate) fn damage_event_sources(
        &self,
        actor: &str,
        event: &EventBehavior,
    ) -> EngineResult<Vec<&CardInstance>> {
        let fleets = event.damage_event == Some(EventBehaviorDamageEvent::KillThemAll);
        let seat = faction(&self.state, actor)?;
        let mut sources = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            let legal = if fleets {
                kind == CardType::Fleet
                    && !leaders_for_fleet(&self.state, &card.id).iter().any(|leader| {
                        seat.ambassador_instance_id.as_deref() == Some(leader.id.as_str())
                    })
            } else {
                kind == CardType::Character
                    && !card.neutralized
                    && self.is_teep(card)?
                    && self.loyal_to(card, Some(&seat.race))?
                    && !self.is_any_ambassador(&card.id)
            };
            if legal {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    pub(crate) fn is_any_ambassador(&self, id: &str) -> bool {
        self.state
            .factions
            .iter()
            .any(|seat| seat.ambassador_instance_id.as_deref() == Some(id))
    }

    // ts: Engine.damageEventPairLegal
    pub(crate) fn damage_event_pair_legal(
        &self,
        event: &EventBehavior,
        target: Option<&CardInstance>,
        payer: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(target) = target else {
            return Ok(false);
        };
        Ok(
            event.damage_event != Some(EventBehaviorDamageEvent::ChosenOnes)
                || self.def(target)?.printed_abilities.psi.unwrap_or(0)
                    < self.def(payer)?.printed_abilities.psi.unwrap_or(0),
        )
    }

    // ts: Engine.damageEventTargetLegal
    pub(crate) fn damage_event_target_legal(
        &self,
        actor: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let Some(target) = target_id.and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        if !self.in_play(target) {
            return Ok(false);
        }
        let kind = self.def(target)?.primary_type;
        let initiated = self
            .state
            .conflicts
            .iter()
            .any(|c| c.status == ConflictStateStatus::Initiated);
        Ok(match event.damage_event {
            Some(EventBehaviorDamageEvent::JunkFood) => kind == CardType::Character,
            Some(EventBehaviorDamageEvent::Fireball) => {
                kind == CardType::Character && target.controller_seat != actor
            }
            Some(EventBehaviorDamageEvent::ChosenOnes) => {
                if kind != CardType::Character
                    || !self.is_teep(target)?
                    || self.loyal_to(target, Some(&faction(&self.state, actor)?.race))?
                    || self.is_any_ambassador(&target.id)
                {
                    return Ok(false);
                }
                for source in self.damage_event_sources(actor, event)? {
                    if self.damage_event_pair_legal(event, Some(target), source)? {
                        return Ok(true);
                    }
                }
                false
            }
            Some(EventBehaviorDamageEvent::KillThemAll) => {
                if kind != CardType::Fleet || self.damage_event_sources(actor, event)?.is_empty() {
                    return Ok(false);
                }
                for c in &self.state.conflicts {
                    if c.status == ConflictStateStatus::Initiated
                        && (c.war && c.initiator_seat == actor || self.conflict_targets_controller(c, actor)?)
                        && c.commitments.iter().any(|p| p.instance_id == target.id)
                    {
                        return Ok(true);
                    }
                }
                false
            }
            _ => {
                if kind != CardType::Fleet
                    || target.controller_seat == actor
                    || !initiated
                {
                    return Ok(false);
                }
                let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) else {
                    return Ok(false);
                };
                led_fleet_ids(&self.state, ambassador).iter().any(|led| {
                    self.state.conflicts.iter().any(|c| {
                        c.status == ConflictStateStatus::Initiated
                            && c.commitments.iter().any(|p| p.instance_id == *led)
                            && c.commitments.iter().any(|p| p.instance_id == target.id)
                    })
                })
            }
        })
    }

    // ts: Engine.eventRotationCandidates
    /// The Techno-mage and Soul Hunter clauses read bold traits; a trait cost of another kind
    /// (`searchRotationCandidates`) follows them.
    pub(crate) fn event_rotation_candidates(
        &self,
        actor: &str,
        event: &EventBehavior,
    ) -> EngineResult<Vec<&CardInstance>> {
        if matches!(
            event.damage_event,
            Some(EventBehaviorDamageEvent::KillThemAll | EventBehaviorDamageEvent::ChosenOnes)
        ) {
            return self.damage_event_sources(actor, event);
        }
        let mut candidates = Vec::new();
        if event.rotation_selection_only == Some(true) {
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Character
                    && self.is_teep(card)?
                {
                    candidates.push(card);
                }
            }
        } else if event.rotate_controlled_location == Some(true) {
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Location
                    && !card.rotated
                    && !card.neutralized
                    && self.can_rotate_card_for_cost(card)?
                {
                    candidates.push(card);
                }
            }
        } else if let Some(spec) = event.rotate_controlled_character.as_ref() {
            let seat = faction(&self.state, actor)?;
            for card in self.state.instances.values() {
                if !self.search_cost_character_ready(actor, card)? {
                    continue;
                }
                if spec.soul_hunter == Some(true) {
                    let soul = !self.host_text_blanked(card)?
                        && (self.behavior(card)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.soul_hunter == Some(true))
                        }) || self
                            .effective_bold_traits(card)?
                            .iter()
                            .any(|t| js::contains_word_ignore_ascii_case(t, "soul hunter")));
                    if !soul {
                        continue;
                    }
                }
                if let Some(name) = spec.name.as_deref().filter(|n| !n.is_empty())
                    && self.def(card)?.name != name
                {
                    continue;
                }
                if event.ongoing_policy == Some(OngoingCardPolicy::Bureaucratic)
                    && !self.loyal_to(card, Some(&seat.race))?
                {
                    continue;
                }
                if spec.ambassador == Some(true)
                    && seat.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                {
                    continue;
                }
                if spec.inner_circle == Some(true) && card.zone != ZoneName::InnerCircle {
                    continue;
                }
                if let Some(above) = spec.ability_above.as_ref()
                    && self
                        .reader()
                        .current_ability(card, &*self.def(card)?, above.ability)?
                        <= above.value.0
                {
                    continue;
                }
                if let Some(wanted) = spec.r#trait.as_deref().filter(|t| !t.is_empty()) {
                    let wanted = wanted.to_lowercase();
                    if self.host_text_blanked(card)?
                        || !self
                            .effective_bold_traits(card)?
                            .iter()
                            .any(|t| t.to_lowercase().contains(&wanted))
                    {
                        continue;
                    }
                }
                if let Some(mark) = spec.mark
                    && self.mark_total(card, mark)? < spec.marks.map_or(1.0, |value| value.0)
                {
                    continue;
                }
                candidates.push(card);
            }
        } else if let Some(minimum) = event.rotate_controlled_min_psi {
            for card in self.state.instances.values() {
                if self.search_cost_character_ready(actor, card)?
                    && self.reader().current_ability(card, &*self.def(card)?, AbilityName::Psi)? >= minimum.0
                {
                    candidates.push(card);
                }
            }
        } else {
            let wanted = event
                .rotate_ambassador_and_trait
                .as_deref()
                .or(event.rotate_controlled_trait.as_deref())
                .ok_or(EngineError::Unsupported("searchRotationCandidates: no trait"))?
                .to_lowercase();
            let excluded = event
                .rotate_ambassador_and_trait
                .as_deref()
                .filter(|t| !t.is_empty())
                .and_then(|_| faction(&self.state, actor).ok())
                .and_then(|seat| seat.ambassador_instance_id.clone());
            for card in self.state.instances.values() {
                if excluded.as_deref() != Some(card.id.as_str())
                    && self.search_cost_character_ready(actor, card)?
                    && self
                        .effective_bold_traits(card)?
                        .iter()
                        .any(|t| t.to_lowercase().contains(&wanted))
                {
                    candidates.push(card);
                }
            }
        }
        Ok(candidates)
    }
}
