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
}
