//! The anytime actions a seat's view lists beside the decision's options (ts:
//! Engine.powerRestrictionActions and Engine.freeCharacterEntryActions). `anytime.rs` only asks
//! whether either list is empty; the view needs the entries.
//! shortcut: the free-entry rules repeat `free_character_entry_actions_any`; merge them when
//! lane 3 next edits anytime.rs.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
};
use crate::model::{
    CardType, ContinuityCardPolicy, FreeCharacterEntries, PremonitionReplaysResumeStack,
    PremonitionReplaysResumeStackType, ZoneName, js::number_to_string,
};
use serde_json::{Value, json};

fn action(id: String, label: String, explanation: &str) -> Value {
    json!({"id": id, "label": label, "explanation": explanation})
}

impl Engine {
    /// `[...powerRestrictionActions(actor), ...freeCharacterEntryActions(actor)]`.
    pub(crate) fn anytime_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut actions = self.power_restriction_actions(actor)?;
        actions.extend(self.free_character_entry_actions(actor)?);
        Ok(actions)
    }

    // ts: Engine.powerRestrictionActions
    pub(super) fn power_restriction_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut actions = Vec::new();
        if self.anytime_suspended() {
            return Ok(actions);
        }
        let seat = self.state.factions.iter().find(|seat| seat.seat_id == actor);
        for source in self.state.instances.values() {
            let id = format!("anytime-discard:{}:{}", source.id, source.entry_generation);
            if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Culture)
                && source.enhanced_faction_seat.as_deref() == Some(actor)
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.hand(actor)?.len() >= 15
            {
                actions.push(action(
                    id,
                    "Discard 15 hand cards to permanently blank Death of Culture".to_owned(),
                    "This is not an ordinary action.",
                ));
                continue;
            }
            let Some(enhancement) = self.behavior(source)?.and_then(|b| b.enhancement.clone()) else {
                continue;
            };
            let Some(seat) = seat else { continue };
            let name = self.def(source)?.name.clone();
            if enhancement.remove_for_investment == Some(true)
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && let Some(investment) = source.sponsorship_investment
            {
                let cost = investment as f64 + 1.0;
                if self.payment_spendable(seat)? >= cost {
                    let label = format!("Apply {} influence to discard {name}", number_to_string(cost));
                    actions.push(action(id, label.clone(), &label));
                }
                continue;
            }
            let Some(multiple) = enhancement.discard_for_unrest_multiple else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.reader().strict_faction_enhancement_seats(source)?.contains(&actor)
            {
                continue;
            }
            let cost = multiple.0 * (seat.unrest.max(0) as f64);
            if self.payment_spendable(seat)? >= cost {
                let label = format!("Apply {} influence to discard {name}", number_to_string(cost));
                actions.push(action(id, label.clone(), &label));
            }
        }
        Ok(actions)
    }

    // ts: Engine.freeCharacterEntryActionsUncached
    pub(super) fn free_character_entry_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut actions = Vec::new();
        let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == actor) else {
            return Ok(actions);
        };
        if seat.eliminated || self.anytime_suspended() {
            return Ok(actions);
        }
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) {
                continue;
            }
            let Some(wanted) = self
                .behavior(source)?
                .and_then(|behavior| behavior.character.as_ref()?.free_sponsor_promote_trait.clone())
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
                if self.payment_spendable(seat)? < cost {
                    continue;
                }
                let mode = if sponsoring { "sponsor" } else { "promote" };
                let extra = if cost == 0.0 {
                    String::new()
                } else {
                    format!("; {} additional required influence", number_to_string(cost))
                };
                let label = format!(
                    "{} {} for free via {}{extra}; no sponsor rotates",
                    if sponsoring { "Sponsor" } else { "Promote" },
                    definition.name,
                    self.def(source)?.name
                );
                actions.push(action(
                    format!(
                        "anytime-free:{mode}:{}:{}:{}:{}",
                        source.id, source.entry_generation, card.id, card.entry_generation
                    ),
                    label.clone(),
                    &label,
                ));
            }
        }
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Hand
                || !self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.free_sponsor_without_rotation == Some(true))
                })
                || !self.can_sponsor(seat, card, false, true)?
            {
                continue;
            }
            let definition = &*self.def(card)?;
            let cost = self.unrest_play_surcharge(actor)?
                + self.shadow_card_surcharge(seat, definition)?
                + self.sponsor_text_application(definition)?;
            if self.payment_spendable(seat)? < cost || self.free_entry_announced(card, &["instanceId"]) {
                continue;
            }
            let extra = if cost == 0.0 {
                String::new()
            } else {
                format!("; {} additional required influence", number_to_string(cost))
            };
            actions.push(action(
                format!(
                    "anytime-free:sponsor:{}:{}:{}:{}",
                    card.id, card.entry_generation, card.id, card.entry_generation
                ),
                format!("Sponsor {} for free{extra}; no character rotates", definition.name),
                "Immediate optional free sponsorship; all other requirements still apply.",
            ));
        }
        Ok(actions)
    }

    // ts: Engine.freeCharacterEntry
    /// Sponsor or promote a character for free; the interrupted decision resumes afterwards.
    pub(crate) fn free_character_entry(&mut self, actor: &str, action_id: &str) -> EngineResult<()> {
        if !self.anytime_actions(actor)?.iter().any(|action| {
            action.get("id").and_then(Value::as_str) == Some(action_id)
        }) {
            return Err(EngineError::Rejected("That free entry is not currently legal.".to_owned()));
        }
        let mut parts = action_id.split(':').skip(1);
        let (mode, source_id) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let card_id = parts.nth(1).unwrap_or_default().to_owned();
        let frame = FreeCharacterEntries {
            combat_search_valen: None,
            after_conflict_id: None,
            card_id: card_id.clone(),
            pending: self.state.pending.take(),
            active_seat: self.state.active_seat.clone(),
            response_queue: self.state.response_queue.clone(),
            response_index: self.state.response_index,
            revealed_this_trigger: self.state.revealed_this_trigger.clone(),
            trigger_serial: self.state.trigger_serial,
            acolyte_uses: self.state.acolyte_uses.take(),
        };
        self.state.free_character_entries.get_or_insert_with(Vec::new).push(frame);
        self.state.resume_stack.push(PremonitionReplaysResumeStack {
            r#type: PremonitionReplaysResumeStackType::AfterFreeEntry,
            actor: actor.to_owned(),
            substantive: false,
        });
        if mode == "sponsor" {
            return self.finish_sponsor(actor, &card_id, source_id, actor);
        }
        let surcharge = self.unrest_play_surcharge(actor)?;
        if let Some(error) = self.pay_influence(actor, surcharge)? {
            return Err(EngineError::Rejected(error));
        }
        self.move_zone(&card_id, ZoneName::InnerCircle)?;
        let summary = format!("{} promotes {} for free.", self.name(actor), self.def(self.instance(&card_id)?)?.name);
        self.log("public", &summary, None)
    }
}
