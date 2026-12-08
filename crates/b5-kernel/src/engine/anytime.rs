//! Anytime payment actions that keep an otherwise forced choice open (`autoOption`'s first
//! check in play), and the power restriction discard command.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
};
use crate::model::js::number_to_string;
use crate::model::{CardInstance, CardType, ContinuityCardPolicy, Pending, PendingChoice, Status, ZoneName};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

impl Engine {
    /// The continuations that make both lists empty.
    pub(super) fn anytime_suspended(&self) -> bool {
        self.state.status != Status::Playing
            || self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
    }

    // ts: Engine.powerRestrictionActions
    /// Whether the list is non-empty.
    pub(crate) fn power_restriction_actions_any(&self, actor: &str) -> EngineResult<bool> {
        Ok(!self.power_restriction_actions(actor)?.is_empty())
    }

    // ts: Engine.discardPowerRestriction
    pub(crate) fn discard_power_restriction(&mut self, actor: &str, id: &str, generation: i64) -> EngineResult<()> {
        let wanted = format!("anytime-discard:{id}:{generation}");
        if !self.power_restriction_actions(actor)?.iter().any(|a| a.get("id").and_then(Value::as_str) == Some(wanted.as_str())) {
            return Err(EngineError::Rejected("That removal is not currently legal.".to_owned()));
        }
        let source = self.instance(id)?;
        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Culture) {
            return self.prompt_culture_blank(actor, id);
        }
        let enhancement = self.behavior(source)?.and_then(|b| b.enhancement.clone())
            .ok_or(EngineError::Invariant("discardPowerRestriction: a listed source without enhancement"))?;
        let cost = if enhancement.remove_for_investment == Some(true) {
            source.sponsorship_investment.unwrap_or(0) as f64 + 1.0
        } else {
            let multiple = enhancement.discard_for_unrest_multiple.map_or(f64::NAN, |n| n.0);
            multiple * (faction(&self.state, actor)?.unrest.max(0) as f64)
        };
        let name = self.def(source)?.name.clone();
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.remove_instance(id, ZoneName::Discard)?;
        let summary = format!("{} applies {} influence to discard {name}.", self.name(actor), number_to_string(cost));
        self.log("public", &summary, None)?;
        if self.pending_flow() == Some("find-focus-agenda") {
            let pending = self.state.pending.take()
                .ok_or(EngineError::Invariant("discardPowerRestriction: the agenda search"))?;
            return self.prompt_find_focus_selection(&pending.chooser_seat, pending.question_source_id.as_deref());
        }
        Ok(())
    }

    fn prompt_culture_blank(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let (mut options, mut entries) = (Vec::new(), Map::new());
        for card in self.hand(actor)? {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        self.state.continuity_anytime_resume = Some(Pending { pending: self.state.pending.clone() });
        let data = literal(json!({"entries": entries}))?;
        self.continuity_prompt_with(actor, id, "culture-blank", options, data, true)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.min = 15;
            pending.max = 15;
        }
        Ok(())
    }

    // ts: Engine.finishContinuityCard, culture-blank
    pub(super) fn answer_culture_blank(
        &mut self,
        actor: &str,
        ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        let Some(source) = self.state.instances.get(source_id).filter(|source| {
            resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
        }) else {
            return Err(EngineError::Rejected("That effect entry expired.".to_owned()));
        };
        let entries = resume.get("entries");
        if source.enhanced_faction_seat.as_deref() != Some(actor)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || ids.iter().collect::<BTreeSet<_>>().len() != 15
            || ids.iter().any(|id| {
                self.state.instances.get(id).is_none_or(|card| {
                    self.zone_seat(card) != actor
                        || card.zone != ZoneName::Hand
                        || entries.and_then(|entries| entries.get(id)).and_then(Value::as_i64)
                            != Some(card.entry_generation)
                })
            })
        {
            return Err(EngineError::Rejected("Discard fifteen current hand cards.".to_owned()));
        }
        self.with_discard_batch(|engine| {
            for id in ids {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        self.instance_mut(source_id)?.suppressed = true;
        self.state.pending = self.state.continuity_anytime_resume.take().and_then(|resume| resume.pending);
        Ok(())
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
