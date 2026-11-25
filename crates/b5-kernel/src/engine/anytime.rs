//! Anytime payment actions that keep an otherwise forced choice open (`autoOption`'s first
//! check in play). Both lists are guarded: they are empty unless a card that can offer one is
//! present, and such a card is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
};
use crate::model::{ContinuityCardPolicy, Status, ZoneName};

impl Engine {
    /// The continuations that make both lists empty.
    fn anytime_suspended(&self) -> bool {
        self.state.status != Status::Playing
            || self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
    }

    // ts: Engine.powerRestrictionActions
    /// Whether the list is non-empty. Every entry comes from a Death of Culture enhancement, a
    /// sponsorship-investment enhancement or an unrest-multiple enhancement in play.
    pub(crate) fn power_restriction_actions_any(&self, _actor: &str) -> EngineResult<bool> {
        if self.anytime_suspended() {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Culture) {
                return Err(EngineError::Unsupported("powerRestrictionActions: Death of Culture"));
            }
            let offers = self.behavior(source)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|enhancement| {
                    enhancement.remove_for_investment.is_some()
                        || enhancement.discard_for_unrest_multiple.is_some()
                })
            });
            if offers {
                return Err(EngineError::Unsupported("powerRestrictionActions"));
            }
        }
        Ok(false)
    }

    // ts: Engine.freeCharacterEntryActions
    /// Whether the list is non-empty. Entries need a controlled in-play source with a free
    /// sponsor-or-promote trait, or a hand card that sponsors itself without rotation.
    pub(crate) fn free_character_entry_actions_any(&self, actor: &str) -> EngineResult<bool> {
        let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == actor) else {
            return Ok(false);
        };
        if seat.eliminated || self.anytime_suspended() {
            return Ok(false);
        }
        for source in controlled(&self.state.instances, actor) {
            let behavior = self.behavior(source)?;
            let Some(behavior) = behavior else {
                continue;
            };
            let promotes = self.in_play(source)
                && behavior
                    .character
                    .as_ref()
                    .is_some_and(|character| character.free_sponsor_promote_trait.is_some());
            let self_sponsor = source.zone == ZoneName::Hand
                && behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|enhancement| enhancement.free_sponsor_without_rotation == Some(true));
            if promotes || self_sponsor {
                return Err(EngineError::Unsupported("freeCharacterEntryActions"));
            }
        }
        Ok(false)
    }
}
