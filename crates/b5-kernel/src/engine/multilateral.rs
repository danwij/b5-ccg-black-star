//! The multilateral conflicts' outcomes (`resolveMultilateral`): elections, internecine fighting,
//! exploration, the Immortality Serum and a fight.
use super::{
    Engine,
    content::get_behavior,
    error::EngineResult,
    helpers::{controlled, faction, literal},
};
use crate::model::{AbilityName, CardType, ConflictBehaviorMultilateralOutcome, MarkName, ZoneName};
use serde_json::{Value, json};

impl Engine {
    fn multilateral_op(&mut self, actor: &str, source: &str, op: Value, targets: &[String]) -> EngineResult<()> {
        let op = literal(op)?;
        self.apply_ops(actor, source, &[op], targets)
    }

    // ts: Engine.resolveMultilateral
    pub(super) fn resolve_multilateral(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(kind) = get_behavior(Some(&conflict.behavior_id))?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|rule| rule.multilateral_outcome)
        else {
            return Ok(());
        };
        let Some(source) = conflict.card_instance_id.clone().filter(|card| self.state.instances.contains_key(card)) else {
            return Ok(());
        };
        if conflict.declaration_blanked_at_reveal == Some(true) {
            return Ok(());
        }
        let seats = self.multilateral_sides(conflict)?;
        let values: Vec<(String, i64)> = seats.iter()
            .map(|seat| (seat.clone(), conflict.sides.get(seat).copied().unwrap_or(0)))
            .collect();
        let value = |seat: &str| values.iter().find(|(id, _)| id == seat).map_or(0, |(_, amount)| *amount);
        let high = values.iter().fold(0, |high, (_, amount)| high.max(*amount));
        let leaders: Vec<String> = values.iter()
            .filter(|(_, amount)| *amount == high && high > 0)
            .map(|(seat, _)| seat.clone())
            .collect();
        let initiator = conflict.initiator_seat.clone();
        let neutralizations = conflict.multilateral_neutralizations.as_ref().is_some_and(|list| !list.is_empty());
        // Internecine: distinct neutralized participants per seat, from the commitments.
        let mut neutralized: Vec<(String, Vec<String>)> = Vec::new();
        for entry in &conflict.commitments {
            let live = self.state.instances.get(&entry.instance_id).is_some_and(|card| {
                card.neutralized && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
            });
            if live {
                match neutralized.iter_mut().find(|(seat, _)| seat == &entry.seat_id) {
                    Some((_, cards)) => {
                        if !cards.contains(&entry.instance_id) {
                            cards.push(entry.instance_id.clone());
                        }
                    }
                    None => neutralized.push((entry.seat_id.clone(), vec![entry.instance_id.clone()])),
                }
            }
        }
        let count = |seat: &str| neutralized.iter().find(|(id, _)| id == seat).map_or(0, |(_, cards)| cards.len());
        self.conflict_mut(id)?.reward_threshold_met = Some(false);
        self.with_conflict_benefit(id, |engine| {
            use ConflictBehaviorMultilateralOutcome as Outcome;
            match kind {
                Outcome::Elections => {
                    if let [winner] = leaders.as_slice() {
                        let second = seats.iter().filter(|seat| *seat != winner).fold(0, |most, seat| most.max(value(seat)));
                        let amount = (high - second).div_euclid(10);
                        if amount > 0 {
                            for payer in seats.iter().filter(|seat| *seat != winner) {
                                let rating = faction(&engine.state, payer)?.influence_rating;
                                let transferable = amount.min((rating - 3).max(0));
                                if transferable != 0 {
                                    engine.multilateral_op(winner, &source,
                                        json!({"op": "transferInfluenceFromTarget", "amount": transferable}),
                                        &[format!("seat:{payer}")])?;
                                }
                            }
                        }
                    }
                }
                Outcome::Internecine => {
                    for seat in &seats {
                        let own = value(seat);
                        let gain = seats.iter().filter(|other| value(other) < own).count();
                        let loss = seats.iter().filter(|other| value(other) > own).count();
                        if gain != 0 {
                            engine.multilateral_op(seat, &source, json!({"op": "gainInfluence", "amount": gain}), &[])?;
                        }
                        if loss != 0 {
                            engine.multilateral_op(seat, &source, json!({"op": "loseInfluence", "amount": loss}), &[])?;
                        }
                    }
                    let most = seats.iter().map(|seat| count(seat)).max().unwrap_or(0);
                    if most > 0 {
                        for seat in seats.iter().filter(|seat| count(seat) == most) {
                            engine.multilateral_op(seat, &source, json!({"op": "loseInfluence", "amount": 1}), &[])?;
                        }
                    }
                }
                Outcome::Explore => {
                    for seat in engine.turn_order() {
                        let entry = faction(&engine.state, &seat)?;
                        if !entry.drakh && engine.faction_mark_total(entry, MarkName::Shadow)? >= 3.0 {
                            engine.multilateral_op(&seat, &source, json!({"op": "loseInfluence", "amount": 1}), &[])?;
                        }
                        if value(&seat) > 0 {
                            engine.multilateral_op(&seat, &source, json!({"op": "gainInfluence", "amount": 1}), &[])?;
                        }
                    }
                    if let [leader] = leaders.as_slice() {
                        engine.multilateral_op(leader, &source, json!({"op": "gainInfluence", "amount": 2}), &[])?;
                        let mut leaders_cards = Vec::new();
                        for card in controlled(&engine.state.instances, leader).filter(|card| card.zone == ZoneName::InnerCircle) {
                            let definition = engine.def(card)?;
                            if definition.primary_type == CardType::Character
                                && engine.reader().current_ability(card, &definition, AbilityName::Leadership)? > 0.0
                            {
                                leaders_cards.push(card.id.clone());
                            }
                        }
                        for card in leaders_cards {
                            engine.multilateral_op(leader, &source,
                                json!({"op": "addMark", "mark": "destiny", "amount": 1}), &[card])?;
                        }
                        engine.consume_unique(&source)?;
                    }
                }
                Outcome::Serum => {
                    if let [leader] = leaders.as_slice() {
                        engine.multilateral_op(leader, &source, json!({"op": "gainInfluence", "amount": 2}), &[])?;
                        engine.multilateral_incoming_tension(leader, &source)?;
                    }
                }
                Outcome::Fight => {
                    if let [leader] = leaders.as_slice() {
                        for seat in &seats {
                            let op = if seat == leader { "gainInfluence" } else { "loseInfluence" };
                            engine.multilateral_op(seat, &source, json!({"op": op, "amount": 1}), &[])?;
                        }
                    }
                    if neutralizations {
                        engine.multilateral_op(&initiator, &source, json!({"op": "gainInfluence", "amount": 1}), &[])?;
                    }
                    engine.conflict_mut(id)?.won = Some(false);
                }
            }
            Ok(())
        })
    }
}
