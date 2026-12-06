//! The protection previews of a sponsored card: what it would shield, read from the current board.

use super::{
    Engine,
    error::EngineResult,
    helpers::{controlled, faction},
    participation::number,
    sponsor_costs::Price,
};
use crate::model::{CardInstance, CardType, ConflictStateStatus};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

impl Engine {
    // ts: Engine.personalProtectionPreviews and Engine.calculatePersonalProtectionPreviews
    /// `None` is `undefined`: the card has no personal protection, or the board is not public.
    pub(crate) fn personal_protection_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        host_id: Option<&str>,
        paid: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let behavior = self.behavior(source)?;
        let Some(enhancement) = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref())
            .filter(|enhancement| enhancement.personal_protection == Some(true))
        else {
            return Ok(None);
        };
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let mut characters = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && !card.face_down
                && !card.neutralized
            {
                characters.push(card);
            }
        }
        let protected_ids: Vec<String> = characters.iter().map(|card| card.id.clone()).collect();
        let conflict_type = enhancement.personal_protection_conflict_type.as_deref().unwrap_or("diplomacy");
        let mut threats: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for conflict in self
            .state
            .conflicts
            .iter()
            .filter(|c| c.status == ConflictStateStatus::Initiated && !c.face_down && c.r#type == conflict_type)
        {
            for enemy in self.state.instances.values().filter(|c| c.controller_seat != actor && self.in_play(c)) {
                for target in
                    self.calculate_attack_targets(enemy, conflict, &enemy.controller_seat, false, Some(protected_ids.as_slice()))?
                {
                    if target.controller_seat == actor {
                        threats.entry(target.id.clone()).or_default().insert(enemy.id.clone());
                    }
                }
            }
        }
        if threats.is_empty() {
            return Ok(Some(Vec::new()));
        }
        let mut capacities = BTreeMap::new();
        for card in &characters {
            capacities.insert(card.id.clone(), self.neutralization_threshold(card)? - card.normal_damage as f64);
        }
        let capacity = |id: &str| capacities.get(id).copied().unwrap_or(0.0);
        let definition = self.def(source)?;
        let mut result = Vec::new();
        for host in &characters {
            if host.rotated
                || host_id.is_some_and(|id| host.id != id)
                || !self.enhancement_attachment_legal(source, host)?
            {
                continue;
            }
            let mut candidate = source.clone();
            candidate.sponsorship_host_id = Some(host.id.clone());
            let mut prices: Vec<(f64, Option<String>)> = Vec::new();
            if paid {
                prices.push((0.0, None));
            } else {
                for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                    if sponsor.id == host.id || !self.enhancement_sponsor_legal(&candidate, sponsor)? {
                        continue;
                    }
                    let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some(&sponsor.id), 0.0)?;
                    if let Price::Cost(cost) = price
                        && self.sponsor_affordable(seat, &candidate, sponsor, Some(price))?
                    {
                        prices.push((cost, Some(sponsor.id.clone())));
                    }
                }
            }
            let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some("faction"), 0.0)?;
            if !paid
                && self.faction_may_sponsor(seat, &candidate)?
                && let Price::Cost(cost) = price
                && self.sponsor_payable(seat, &definition, cost)? <= self.payment_spendable(seat)?
            {
                prices.push((cost, None));
            }
            for target in &characters {
                let Some(enemies) = threats.get(&target.id).filter(|_| target.id != host.id) else {
                    continue;
                };
                let mut shielded = false;
                for card in self.state.instances.values() {
                    if card.attached_to.as_deref() == Some(host.id.as_str())
                        && card.protected_character.as_ref().is_some_and(|protection| {
                            protection.id == target.id
                                && protection.generation == target.entry_generation
                                && protection.host_generation == host.entry_generation
                        })
                        && self.in_play(card)
                        && !self.host_text_blanked(card)?
                    {
                        shielded = true;
                        break;
                    }
                }
                if shielded {
                    continue;
                }
                for (cost, rotation) in &prices {
                    let mut quote = Map::new();
                    quote.insert("influenceCost".to_owned(), number(*cost)?);
                    if let Some(rotation) = rotation {
                        quote.insert("rotationRef".to_owned(), json!(rotation));
                    }
                    quote.insert("hostRef".to_owned(), json!(host.id));
                    quote.insert("protectedRef".to_owned(), json!(target.id));
                    quote.insert("threats".to_owned(), json!(enemies.len()));
                    quote.insert("hostCapacity".to_owned(), number(capacity(&host.id))?);
                    quote.insert("protectedCapacity".to_owned(), number(capacity(&target.id))?);
                    result.push(Value::Object(quote));
                }
            }
        }
        Ok(Some(result))
    }
}
