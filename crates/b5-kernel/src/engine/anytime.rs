//! Anytime payment actions that keep an otherwise forced choice open (`autoOption`'s first
//! check in play). Power restriction actions are guarded: the list is empty unless a card that can
//! offer one is present, and such a card is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
};
use crate::model::{CardInstance, CardType, ContinuityCardPolicy, Status, ZoneName};
use serde_json::Value;

impl Engine {
    /// The continuations that make both lists empty.
    pub(super) fn anytime_suspended(&self) -> bool {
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
    // ts: Engine.freeCharacterEntryActionsUncached
    /// Whether the list is non-empty; callers need no entry labels.
    pub(crate) fn free_character_entry_actions_any(&self, actor: &str) -> EngineResult<bool> {
        let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == actor) else {
            return Ok(false);
        };
        if seat.eliminated || self.anytime_suspended() {
            return Ok(false);
        }
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) {
                continue;
            }
            let Some(wanted) = self
                .behavior(source)?
                .and_then(|behavior| {
                    behavior.character.as_ref()?.free_sponsor_promote_trait.clone()
                })
                .filter(|wanted| !wanted.is_empty())
            else {
                continue;
            };
            if self.host_text_blanked(source)? {
                continue;
            }
            for card in controlled(&self.state.instances, actor) {
                if !matches!(card.zone, ZoneName::Hand | ZoneName::Support) {
                    continue;
                }
                let definition = &*self.def(card)?;
                if definition.primary_type != CardType::Character
                    || !self.reader().has_character_trait(Some(card), definition, &wanted)?
                    || card.sponsor_action_mode.is_some()
                    || card.alternate_price.is_some()
                    || card.sponsorship_location_use.is_some()
                    || card.promotion_fleet_choice.is_some()
                    || self.free_entry_announced(card, &["instanceId", "sourceId", "subjectId"])
                {
                    continue;
                }
                let sponsoring = card.zone == ZoneName::Hand;
                let eligible = if sponsoring {
                    self.can_sponsor(seat, card, false, true)?
                } else {
                    !(card.neutralized
                        || card.rotated
                        || card.neutralized_at_turn == Some(self.state.turn)
                        || definition.printed_cost.is_none()
                        || definition.undefined_influence_cost == Some(true)
                        || (self.promotion_restriction(card)? && !self.promotion_permission(card)?))
                };
                if !eligible {
                    continue;
                }
                let mut cost = self.unrest_play_surcharge(actor)?;
                if sponsoring {
                    cost += self.shadow_card_surcharge(seat, definition)?
                        + self.sponsor_text_application(definition)?;
                }
                if self.payment_spendable(seat)? >= cost {
                    return Ok(true);
                }
            }
        }
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Hand
                || !self.behavior(card)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        enhancement.free_sponsor_without_rotation == Some(true)
                    })
                })
                || !self.can_sponsor(seat, card, false, true)?
            {
                continue;
            }
            let definition = &*self.def(card)?;
            let cost = self.unrest_play_surcharge(actor)?
                + self.shadow_card_surcharge(seat, definition)?
                + self.sponsor_text_application(definition)?;
            if self.payment_spendable(seat)? >= cost
                && !self.free_entry_announced(card, &["instanceId"])
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// A character already reserved by an announced entry cannot enter a second time.
    pub(super) fn free_entry_announced(&self, card: &CardInstance, keys: &[&str]) -> bool {
        self.state
            .pending
            .iter()
            .chain(
                self.state
                    .free_character_entries
                    .iter()
                    .flatten()
                    .filter_map(|frame| frame.pending.as_ref()),
            )
            .any(|choice| {
                choice.flow().is_some_and(|flow| {
                    flow.starts_with("sponsor") || flow.starts_with("promotion")
                }) && keys.iter().any(|key| {
                    choice.resume.get(*key).and_then(Value::as_str) == Some(card.id.as_str())
                })
            })
    }
}
