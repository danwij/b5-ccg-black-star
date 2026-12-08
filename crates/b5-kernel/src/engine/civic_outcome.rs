//! `applyCivicOutcome` for Genocide, Opposition and The Children, with `civicRemoveStates`.
//! Agitation and Euphrates Treaty are in conflict_rewards.rs.
use super::{
    Engine,
    error::EngineResult,
    helpers::{faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    AbilityName, CardType, ConflictBehaviorCivicOutcome as Civic, ConflictStateStatus, EffectOp, TurnRuleEffect,
};
use serde_json::json;

fn op(value: serde_json::Value) -> EngineResult<EffectOp> {
    literal(value)
}

impl Engine {
    // ts: Engine.removeDiplomaticRelations
    pub(super) fn remove_diplomatic_relations(&mut self, ids: &[String]) -> EngineResult<()> {
        for id in ids {
            let Some(index) = self.state.relations.iter().position(|relation| relation.id == *id) else {
                continue;
            };
            let relation = self.state.relations.remove(index);
            let seat = relation.parties.first().cloned().unwrap_or_default();
            self.record_benefit(json!({
                "kind": "relationRemoval", "seatId": seat, "amount": 1, "removedRelation": relation,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.civicRemoveStates
    pub(super) fn civic_remove_states(&mut self, endpoints: &[&str]) -> EngineResult<()> {
        let mut ids = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "war" || !self.reader().diplomatic_state_active(relation) {
                continue;
            }
            let mut races = Vec::new();
            for seat in &relation.parties {
                races.push(self.political_race(faction(&self.state, seat)?));
            }
            let selected = if endpoints.len() == 1 {
                races.iter().any(|race| endpoints.contains(&race.as_str()))
            } else {
                endpoints.iter().all(|endpoint| races.iter().any(|race| race == endpoint))
            };
            if selected {
                ids.push(relation.id.clone());
            }
        }
        self.remove_diplomatic_relations(&ids)
    }

    // ts: Engine.applyCivicOutcome
    pub(super) fn apply_civic_outcome(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let kind = super::content::get_behavior(Some(&conflict.behavior_id))?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.civic_outcome));
        match kind {
            Some(Civic::Agitation) => return self.settle_agitation(id),
            Some(Civic::Euphrates) => return self.settle_euphrates(id),
            None => return Ok(()),
            Some(Civic::Genocide | Civic::Opposition | Civic::Children) => {}
        }
        let source = conflict.card_instance_id.clone().filter(|source| self.state.instances.contains_key(source));
        let Some(source) = source else { return Ok(()) };
        if conflict.civic_reward_done == Some(true) || conflict.won.is_none()
            || conflict.status == ConflictStateStatus::Canceled || conflict.declaration_blanked_at_reveal == Some(true)
        {
            return Ok(());
        }
        self.conflict_mut(id)?.civic_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let (actor, won, margin) = (conflict.initiator_seat.clone(), conflict.won == Some(true), conflict.support - conflict.opposition);
        let targets = conflict.civic_targets.clone().unwrap_or_default();
        self.with_conflict_benefit(id, |engine| match kind {
            Some(Civic::Genocide) => engine.civic_genocide(&actor, &source, won, targets.first()),
            Some(Civic::Opposition) => engine.civic_opposition(&actor, &source, margin),
            _ => engine.civic_children(id, &actor, &source, won),
        })
    }

    fn civic_genocide(&mut self, actor: &str, source: &str, won: bool, target: Option<&String>) -> EngineResult<()> {
        let Some(target) = target.filter(|_| won) else { return Ok(()) };
        if self.civic_members(target).is_empty() {
            return Ok(());
        }
        for from in self.civic_endpoints() {
            if from == *target {
                continue;
            }
            let overflow = self.state.tensions.get(&tension_key(&from, target)).copied().unwrap_or(2) + 2 > 5;
            self.civic_tension(&from, target, 2, actor)?;
            if overflow {
                self.begin_agitation_war(actor, target, &from)?;
            }
        }
        self.civic_remove_states(&[target.as_str()])?;
        let Some(member) = self.civic_members(target).into_iter().next() else { return Ok(()) };
        let race = faction(&self.state, &member)?.race.clone();
        let mut victims = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character && card.neutralized
                && self.loyal_to(card, Some(&race))?
            {
                victims.push(card.id.clone());
            }
        }
        self.with_discard_batch(|engine| {
            for victim in victims {
                engine.apply_ops(actor, source, &[op(json!({"op": "dealSevereDamage", "amount": 3}))?], &[victim])?;
            }
            Ok(())
        })
    }

    fn civic_opposition(&mut self, actor: &str, source: &str, margin: i64) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let (unrest, race) = (seat.unrest, seat.race.clone());
        let desired = if margin >= unrest * 5 { 1 } else { 5 };
        self.apply_ops(actor, source, &[op(json!({"op": "adjustUnrest", "amount": desired - unrest, "who": "actor"}))?], &[])?;
        let id = format!("opposition-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let rule: TurnRuleEffect = literal(json!({
            "id": id, "kind": "opposition-sponsor-discount", "sourceId": source, "actorSeat": actor, "race": race,
            "startTurn": self.state.turn, "endTurn": 9_007_199_254_740_991_i64, "passedSeats": [],
        }))?;
        self.state.turn_rules.get_or_insert_default().push(rule);
        self.record_benefit(json!({"kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": id}))
    }

    fn civic_children(&mut self, id: &str, actor: &str, source: &str, won: bool) -> EngineResult<()> {
        if won {
            let own = self.political_race(faction(&self.state, actor)?);
            for other in self.civic_endpoints() {
                if other != own {
                    self.civic_tension(&own, &other, -1, actor)?;
                    self.civic_tension(&other, &own, -1, actor)?;
                }
            }
            self.apply_ops(actor, source, &[op(json!({"op": "adjustUnrest", "amount": -1, "who": "actor"}))?], &[])?;
            let calm = |engine: &Self, from: &str, to: &str| engine.state.tensions.get(&tension_key(from, to)).copied().unwrap_or(2) == 1;
            if faction(&self.state, actor)?.unrest == 1
                && self.civic_endpoints().iter().filter(|endpoint| **endpoint != own)
                    .all(|endpoint| calm(self, &own, endpoint) && calm(self, endpoint, &own))
            {
                self.apply_ops(actor, source, &[op(json!({"op": "gainInfluence", "amount": 1}))?], &[])?;
            }
        }
        let conflict = self.conflict(id)?;
        let mut cards: Vec<String> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let ability = if self.resolution_psi_applies(entry, conflict) { AbilityName::Psi } else { entry.as_ability };
            if ability == AbilityName::Diplomacy || cards.contains(&entry.instance_id) {
                continue;
            }
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
            if self.in_play(card) && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet) {
                cards.push(card.id.clone());
            }
        }
        self.with_discard_batch(|engine| {
            for card in cards {
                engine.apply_ops(actor, source, &[op(json!({"op": "neutralizeReversibly"}))?], &[card])?;
            }
            Ok(())
        })
    }
}
