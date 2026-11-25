//! Whether a faction may sponsor without a sponsoring character (`Engine.factionMaySponsor`), and
//! the turn-scoped rules it reads (`Engine.activeTurnRules`).

use super::{
    Engine,
    error::EngineResult,
    helpers::{action_active, controlled},
};
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardInstance, CardType, CharacterBehaviorCharacterPolicy,
    CoincidenceOrPremonition, FactionState, OngoingCardPolicy, ResponseCardPolicy, TurnRuleEffect,
    TurnRuleKind, ZoneName, js,
};

impl Engine {
    // ts: Engine.activeTurnRules
    /// This turn's rules of one kind whose action is active. `sourceAppliesToRecipientScope` holds
    /// for every rule here: engine reads run without an effect recipient.
    pub(crate) fn active_turn_rules(&self, kind: TurnRuleKind) -> Vec<&TurnRuleEffect> {
        let state = &self.state;
        state
            .turn_rules
            .iter()
            .flatten()
            .filter(|effect| {
                effect.kind == kind
                    && action_active(state, effect.card_action_id.as_deref())
                    && effect.start_turn <= state.turn
                    && effect.end_turn >= state.turn
            })
            .collect()
    }

    // ts: Engine.factionMaySponsor
    /// The faction itself may sponsor the card (no sponsoring character rotates).
    pub(crate) fn faction_may_sponsor(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let turn = self.state.turn;
        if self.context.native_character_selection.is_some() {
            return Ok(false);
        }
        let definition = self.def(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let group = behavior.as_ref().and_then(|b| b.group.as_ref());
        let agenda = behavior.as_ref().and_then(|b| b.agenda.as_ref());
        let flag = |value: Option<bool>| value.unwrap_or(false);
        let sprach = character
            .is_some_and(|c| c.character_policy == Some(CharacterBehaviorCharacterPolicy::Sprach));
        let ambassador_only = flag(enhancement.and_then(|e| e.ambassador_only_sponsor));
        if !self
            .agenda_round_sources(
                AgendaBehaviorAgendaRoundPolicy::Mobilization,
                Some(&seat.seat_id),
            )?
            .is_empty()
        {
            if behavior.as_ref().and_then(|b| b.final_event_copy_kind)
                == Some(CoincidenceOrPremonition::Premonition)
            {
                return Ok(false);
            }
            if sprach {
                for source in self.sprach_sponsors(&seat.seat_id)? {
                    if source.neutralized
                        || source.neutralized_at_turn == Some(turn)
                        || self.action_banned(source, "sponsor")?
                    {
                        return Ok(false);
                    }
                }
                return Ok(true);
            }
            let blocked = ambassador_only
                || flag(enhancement.and_then(|e| e.drakh_sponsorship_only))
                || js::truthy_str(enhancement.and_then(|e| e.require_sponsor_race.as_deref()))
                || js::truthy_str(enhancement.and_then(|e| e.require_sponsor_trait.as_deref()))
                || (definition.primary_type == CardType::Enhancement && definition.race_restricted)
                || flag(agenda.and_then(|a| a.home_ambassador_sponsor_only))
                || flag(group.and_then(|g| g.family_zathras))
                || js::truthy_str(group.and_then(|g| g.require_sponsor_trait.as_deref()))
                || self.response_kind(Some(card))? == Some(ResponseCardPolicy::WhyHere)
                || matches!(
                    self.ongoing_kind(card)?,
                    Some(OngoingCardPolicy::Exodus | OngoingCardPolicy::GalenShip)
                );
            return Ok(!blocked);
        }
        if sprach {
            let sources = self.sprach_sponsors(&seat.seat_id)?;
            if sources.is_empty() {
                return Ok(false);
            }
            for source in sources {
                if !self.can_rotate_card_for_cost(source)?
                    || source.rotated
                    || source.neutralized
                    || source.neutralized_at_turn == Some(turn)
                    || self.action_banned(source, "sponsor")?
                {
                    return Ok(false);
                }
            }
            return Ok(true);
        }
        if ambassador_only {
            return Ok(false);
        }
        if definition.primary_type == CardType::Location
            && self
                .active_turn_rules(TurnRuleKind::LocationSponsorship)
                .iter()
                .any(|effect| effect.actor_seat.as_deref() == Some(seat.seat_id.as_str()))
        {
            return Ok(true);
        }
        if definition.primary_type == CardType::Group
            && definition.race_restricted
            && definition
                .printed_race
                .as_deref()
                .is_some_and(|race| !race.is_empty() && race != "Neutral" && race != seat.race)
        {
            return Ok(false);
        }
        if definition.primary_type == CardType::Group
            && flag(group.and_then(|g| g.sponsor_without_rotation))
        {
            return Ok(true);
        }
        if definition.primary_type == CardType::Agenda {
            return Ok(flag(agenda.and_then(|a| a.sponsor_without_rotation))
                && (!controlled(&self.state.instances, &seat.seat_id)
                    .any(|card| card.zone == ZoneName::Agenda)
                    || flag(agenda.and_then(|a| a.replace_without_rotation))));
        }
        Ok(definition.primary_type == CardType::Character
            && !definition.subtypes.iter().any(|kind| kind == "Drakh")
            && self
                .active_agenda(seat)?
                .is_some_and(|agenda| flag(agenda.character_entry_without_rotation)))
    }
}
