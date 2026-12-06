//! Public previews of events that retrieve a card from the discard pile.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::{
    CardInstance, CardType, EventBehaviorTarget, FactionState, JsNumber, ZoneName, ABILITIES,
};
use serde_json::{Value, json};

impl Engine {
    /// ts: the `recruit` closure of `discardRetrievalPreviews`: the cheapest payable sponsorship
    /// price of the card as if it were in hand.
    fn retrieval_recruit_cost(&self, seat: &FactionState, card: &CardInstance) -> EngineResult<Option<f64>> {
        let mut virtual_card = card.clone();
        virtual_card.zone = ZoneName::Hand;
        if !self.can_sponsor(seat, &virtual_card, false, true)? {
            return Ok(None);
        }
        let definition = self.def(card)?;
        let mut prices: Vec<f64> = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, &virtual_card)? {
            if !self.enhancement_sponsor_legal(&virtual_card, sponsor)? {
                continue;
            }
            if let Some(cost) = self.sponsor_instance_cost(seat, card, None, Some(&sponsor.id), 0.0)?.cost() {
                prices.push(self.sponsor_payable(seat, &definition, cost)?);
            }
        }
        if let Some(cost) = self.sponsor_instance_cost(seat, card, None, Some("faction"), 0.0)?.cost()
            && self.faction_may_sponsor(seat, &virtual_card)?
        {
            prices.push(self.sponsor_payable(seat, &definition, cost)?);
        }
        Ok(prices.into_iter().reduce(crate::model::js::min))
    }

    // ts: Engine.discardRetrievalPreviews
    pub(crate) fn discard_retrieval_previews(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(event) = self.behavior(source)?.and_then(|behavior| behavior.event.clone()) else {
            return Ok(None);
        };
        let written = serde_json::to_value(&event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let plain = written.as_object().is_some_and(|fields| {
            fields.keys().all(|key| matches!(key.as_str(), "influenceCost" | "target" | "ops"))
        });
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || event.target != EventBehaviorTarget::DiscardCharacter
            || event.ops.len() != 1
            || event.ops.first().map(|op| op.op()) != Some("retrieveDiscardToHand")
            || !plain
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let ability_of = |definition: &crate::model::CardDefinition, name: &str| -> i64 {
            serde_json::to_value(&definition.printed_abilities)
                .ok()
                .and_then(|value| value.get(name).and_then(Value::as_i64))
                .unwrap_or(0)
        };
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, source, &event)? {
            let recruit = self.retrieval_recruit_cost(seat, target)?;
            let influence = self.event_influence_cost(actor, source, Some(&target.id))?;
            let target_definition = self.def(target)?;
            let mut held = false;
            if let Some(recruit_cost) = recruit {
                for card in self.hand(actor)? {
                    let definition = self.def(card)?;
                    if card.id == source.id
                        || definition.primary_type != CardType::Character
                        || !self.can_sponsor(seat, card, false, false)?
                        || self.retrieval_recruit_cost(seat, card)?.unwrap_or(f64::INFINITY) > recruit_cost
                    {
                        continue;
                    }
                    if ABILITIES.iter().all(|ability| {
                        let name = super::participation::ability_text(*ability);
                        ability_of(&definition, name) >= ability_of(&target_definition, name)
                    }) {
                        held = true;
                        break;
                    }
                }
            }
            let mut quote = json!({
                "targetRef": target.id,
                "definitionId": target.definition_id,
                "influenceCost": JsNumber(influence),
                "requirementsMet": recruit.is_some(),
                "abilities": target_definition.printed_abilities,
                "heldAlternative": held,
            });
            if let (Some(cost), Some(fields)) = (recruit, quote.as_object_mut()) {
                fields.insert("recruitCost".to_owned(), json!(JsNumber(cost)));
            }
            quotes.push(quote);
        }
        Ok(Some(quotes))
    }

    // ts: Engine.eventRetrievalPreviews
    /// Retrieval events that fetch an event from the discard pile: each of up to sixteen distinct
    /// public definitions is quoted with the follow-up option of playing the recovered event.
    pub(crate) fn event_retrieval_previews(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(event) = self.behavior(source)?.and_then(|behavior| behavior.event.clone()) else {
            return Ok(None);
        };
        let written = serde_json::to_value(&event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let plain = written.as_object().is_some_and(|fields| {
            fields.keys().all(|key| matches!(key.as_str(), "influenceCost" | "target" | "ops"))
        });
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || event.target != EventBehaviorTarget::DiscardEvent
            || event.ops.len() != 1
            || event.ops.first().map(|op| op.op()) != Some("retrieveDiscardToHand")
            || !plain
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let targets = self.ordinary_event_targets(actor, source, &event)?;
        let mut definitions: Vec<&str> = Vec::new();
        for target in &targets {
            if !definitions.contains(&target.definition_id.as_str()) && definitions.len() < 16 {
                definitions.push(target.definition_id.as_str());
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        let mut result = Vec::new();
        for target in targets {
            let id = target.definition_id.as_str();
            if !definitions.contains(&id) || seen.contains(&id) {
                continue;
            }
            seen.push(id);
            if self
                .behavior(target)?
                .and_then(|behavior| behavior.event.clone())
                .is_some_and(|inner| inner.target == EventBehaviorTarget::DiscardEvent)
            {
                continue;
            }
            let influence_cost = self.event_influence_cost(actor, source, Some(&target.id))?;
            let mut probe = self.clone();
            if probe.pay_influence(actor, influence_cost)?.is_some() {
                continue;
            }
            let seat = faction(&probe.state, actor)?.clone();
            {
                let played = probe.instance_mut(&source.id)?;
                played.zone = ZoneName::Discard;
                played.face_down = false;
                let recovered = probe.instance_mut(&target.id)?;
                recovered.zone = ZoneName::Hand;
                recovered.face_down = true;
            }
            probe.note_chance(actor, true)?;
            let recovered = probe.instance(&target.id)?;
            let recovered_behavior = probe.behavior(recovered)?;
            let recovered_event = recovered_behavior.as_ref().and_then(|behavior| behavior.event.clone());
            // Unreviewed future deck/hand/search continuations are rejected before legality.
            let safe = recovered_behavior.as_ref().is_some_and(|behavior| behavior.id == "event.shadow-strike")
                || match recovered_event {
                    Some(inner) => {
                        let fields = serde_json::to_value(&inner).map_err(|error| {
                            EngineError::Unrepresentable(format!("event behavior: {error}"))
                        })?;
                        let name = fields.get("target").and_then(Value::as_str).unwrap_or("");
                        fields.as_object().is_some_and(|fields| {
                            fields.keys().all(|key| {
                                matches!(
                                    key.as_str(),
                                    "influenceCost" | "target" | "ops" | "recordEffects" | "variableInfluence"
                                )
                            })
                        }) && matches!(
                            name,
                            "none" | "character" | "controlled-character" | "fleet"
                                | "character-or-fleet" | "reversible-event" | "discard-character"
                        ) && inner.ops.iter().all(|op| {
                            matches!(
                                op.op(),
                                "gainInfluence" | "powerBonus" | "drawCards" | "continuousAbility"
                                    | "removeDamage" | "removeNormalDamage" | "retrieveDiscardToHand"
                                    | "reverseEventPlay"
                            )
                        })
                    }
                    None => false,
                };
            let mut followup = if safe { probe.event_action_option(actor, recovered, false)? } else { None };
            if let Some(fields) = followup.as_mut().and_then(Value::as_object_mut)
                && let Some(preview) = probe.event_opportunity_preview(actor, recovered)?
            {
                fields.insert("eventOpportunity".to_owned(), preview);
            }
            let mut held = false;
            if safe {
                for card in self.hand(actor)? {
                    if card.id != source.id
                        && card.definition_id == target.definition_id
                        && probe.event_play_legal(actor, card)?
                    {
                        held = true;
                        break;
                    }
                }
            }
            let mut quote = json!({
                "targetRef": target.id,
                "influenceCost": JsNumber(influence_cost),
                "availableInfluence": JsNumber(self.payment_spendable(&seat)?),
                "appliedInfluence": seat.applied_influence,
                "temporaryInfluence": seat.temporary_influence,
                "heldAlternative": held,
            });
            if let (Some(option), Some(fields)) = (followup, quote.as_object_mut()) {
                fields.insert("followup".to_owned(), option);
            }
            result.push(quote);
        }
        Ok(Some(result))
    }
}
