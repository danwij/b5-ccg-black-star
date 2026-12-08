//! The cosmic conflicts' op (`applyCosmicConflict`): Attack Babylon 5, fusion, the database,
//! the coup and the arrogant ambassadors.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    stat_reads::led_fleet_ids,
};
use crate::model::{AbilityName, CardInstanceReadySkips, CardType, ConflictState, MarkName, PendingChoice};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.cosmicCoupTarget
    pub(crate) fn cosmic_coup_target(&self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let target = self.state.factions.iter()
            .find(|seat| Some(&seat.seat_id) == conflict.target_faction_seat.as_ref() && !seat.eliminated);
        Ok(match target {
            Some(target) => {
                self.war_enemy_seats(&conflict.initiator_seat).contains(&target.seat_id.as_str())
                    && self.reader().effective_influence_rating(target)? <= 5.0
            }
            None => false,
        })
    }

    fn cosmic_op(&mut self, actor: &str, source: &str, op: Value, targets: &[String]) -> EngineResult<()> {
        let op = literal(op)?;
        self.apply_ops(actor, source, &[op], targets)
    }

    // ts: Engine.conflictOutcomeMargin
    pub(crate) fn conflict_outcome_margin(conflict: &ConflictState) -> i64 {
        let rival = if conflict.multi_side {
            conflict.sides.iter()
                .filter(|(seat, _)| *seat != &conflict.initiator_seat)
                .fold(conflict.opposition, |most, (_, value)| most.max(*value))
        } else {
            conflict.opposition
        };
        conflict.support - rival
    }

    // ts: Engine.cosmicFusionFleets
    fn cosmic_fusion_fleets(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let mut ids: Vec<&str> = Vec::new();
        for entry in conflict.commitments.iter().filter(|entry| entry.seat_id == conflict.initiator_seat) {
            if !ids.contains(&entry.instance_id.as_str()) {
                ids.push(&entry.instance_id);
            }
        }
        let mut cards = Vec::new();
        for id in ids {
            let Some(card) = self.state.instances.get(id) else {
                continue;
            };
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                })
            {
                let definition = self.def(card)?;
                let military = self.reader().current_ability(card, &definition, AbilityName::Military)?;
                cards.push((card.id.clone(), military));
            }
        }
        let high = cards.iter().fold(0.0_f64, |high, (_, value)| high.max(*value));
        Ok(cards.into_iter().filter(|(_, value)| *value == high).map(|(id, _)| id).collect())
    }

    // ts: Engine.finishCosmicFusionLoss
    fn finish_cosmic_fusion_loss(&mut self, id: &str, fleet: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a fusion conflict's card"))?;
        let leaders: Vec<String> = self.state.instances.values()
            .filter(|card| self.in_play(card) && led_fleet_ids(&self.state, card).contains(&fleet))
            .map(|card| card.id.clone())
            .collect();
        self.with_conflict_benefit(id, |engine| {
            engine.cosmic_op(&actor, &source, json!({"op": "neutralizeTarget"}), &[fleet.to_owned()])?;
            for leader in leaders {
                let controller = engine.instance(&leader)?.controller_seat.clone();
                if faction(&engine.state, &controller)?.ambassador_instance_id.as_deref() != Some(leader.as_str()) {
                    engine.cosmic_op(&actor, &source, json!({"op": "discardTarget"}), &[leader])?;
                }
            }
            Ok(())
        })
    }

    // ts: Engine.applyCosmicConflict
    pub(super) fn apply_cosmic_conflict(&mut self, source: &str, kind: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        if conflict.card_instance_id.as_deref() != Some(source) {
            return Ok(());
        }
        let id = conflict.id.clone();
        let actor = conflict.initiator_seat.clone();
        match kind {
            "attack-babylon" => {
                let shadow = self.faction_mark_total(faction(&self.state, &actor)?, MarkName::Shadow)?;
                let loss = 1.0 + (shadow / 3.0).floor();
                self.cosmic_op(&actor, source, json!({"op": "loseBabylonInfluence", "amount": loss}), &[])?;
                self.cosmic_op(&actor, source, json!({"op": "gainInfluence", "amount": 1}), &[])
            }
            "fusion-win" => {
                let amount = self.state.babylon5_influence.min(1);
                self.cosmic_op(&actor, source, json!({"op": "loseBabylonInfluence", "amount": amount}), &[])?;
                self.cosmic_op(&actor, source, json!({"op": "gainInfluence", "amount": amount}), &[])
            }
            "fusion-loss" => {
                let cards = self.cosmic_fusion_fleets(self.conflict(&id)?)?;
                match cards.as_slice() {
                    [] => Ok(()),
                    [only] => self.finish_cosmic_fusion_loss(&id, only),
                    _ => {
                        let mut options = Vec::new();
                        let mut entries = serde_json::Map::new();
                        for card in &cards {
                            let card = self.instance(card)?;
                            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                            entries.insert(card.id.clone(), json!(card.entry_generation));
                        }
                        let choice = self.choice(json!({
                            "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                            "prompt": "Choose your highest-Military participating fleet to neutralize.",
                            "publicPrompt": format!("{} is choosing a participating fleet.", self.name(&actor)),
                            "options": options, "min": 1, "max": 1,
                        }), literal(json!({"flow": "cosmic-failure-fleet", "conflictId": id, "entries": entries}))?)?;
                        self.prompt(choice);
                        Ok(())
                    }
                }
            }
            "database" => {
                let mut seen: Vec<(String, String)> = Vec::new();
                for member in self.active_isa_members() {
                    let race = self.political_race(faction(&self.state, &member)?);
                    match seen.iter_mut().find(|(known, _)| *known == race) {
                        Some((_, seat)) => *seat = member,
                        None => seen.push((race, member)),
                    }
                }
                for (a, from) in &seen {
                    for (z, to) in &seen {
                        if a != z {
                            self.cosmic_op(from, source, json!({"op": "adjustTension", "amount": -1}), &[format!("seat:{to}")])?;
                        }
                    }
                }
                Ok(())
            }
            "coup" => {
                let due = self.cosmic_coup_target(&id)?;
                if due {
                    let target = self.conflict(&id)?.target_faction_seat.clone()
                        .ok_or(EngineError::Invariant("a coup target"))?;
                    self.apply_unconditional_surrender(&target, &actor, false)?;
                }
                Ok(())
            }
            "arrogant" => {
                for member in self.active_isa_members() {
                    self.cosmic_op(&member, source, json!({"op": "loseInfluence", "amount": 2}), &[])?;
                }
                let conflict = self.conflict(&id)?;
                let skips = Self::conflict_outcome_margin(conflict).div_euclid(15);
                let ambassadors = conflict.cosmic_ambassadors.clone().unwrap_or_default();
                for reference in ambassadors {
                    let live = self.state.instances.get(&reference.id)
                        .is_some_and(|card| self.in_play(card) && card.entry_generation == reference.generation);
                    if !live {
                        continue;
                    }
                    for n in 1..=skips {
                        let skip = CardInstanceReadySkips {
                            id: format!("arrogant-{}", self.state.next_serial),
                            turn: self.state.turn + n,
                            generation: reference.generation,
                        };
                        self.state.next_serial += 1;
                        self.instance_mut(&reference.id)?.ready_skips.get_or_insert_default().push(skip);
                    }
                }
                Ok(())
            }
            _ => Err(EngineError::unsupported_named("applyCosmicConflict", kind)),
        }
    }

    // ts: Engine.resolveOption, the cosmic-failure-fleet flow
    pub(super) fn answer_cosmic_failure_fleet(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let expected = pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
        let valid = match (self.state.conflicts.iter().find(|conflict| conflict.id == id), self.state.instances.get(option)) {
            (Some(conflict), Some(target)) => {
                conflict.initiator_seat == actor
                    && Some(target.entry_generation) == expected
                    && self.cosmic_fusion_fleets(conflict)?.iter().any(|fleet| fleet == option)
            }
            _ => false,
        };
        if !valid {
            return Err(EngineError::Rejected("That participating fleet changed.".to_owned()));
        }
        self.finish_cosmic_fusion_loss(&id, option)?;
        self.continue_resolved_conflict(&id)
    }
}
