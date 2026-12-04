//! The Council conflict outcomes for allies and plague.

use serde_json::json;

use super::{
    Engine,
    error::EngineResult,
    helpers::{active_factions, literal},
};
use crate::model::{EffectOp, ZoneName};

impl Engine {
    // ts: Engine.applyCouncilOutcome, the allies kind
    pub(super) fn apply_allies_outcome(&mut self, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self
            .current_resolving()?
            .filter(|conflict| conflict.card_instance_id.as_deref() == Some(source_id))
        else {
            return Ok(());
        };
        let actor = conflict.initiator_seat.clone();
        let target = conflict.target_faction_seat.clone();
        let lose: EffectOp = literal(json!({"op": "loseInfluence", "amount": 1}))?;
        let targets: Vec<String> = target.iter().map(|seat| format!("seat:{seat}")).collect();
        self.apply_ops(&actor, source_id, &[lose], &targets)?;
        let gain: EffectOp = literal(json!({"op": "gainInfluence", "amount": 1}))?;
        self.apply_ops(&actor, source_id, &[gain], &[])?;
        let id = format!("allies-income-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let turn = self.state.turn + 1;
        let rule = literal(json!({
            "id": id, "kind": "allies-income-ban", "sourceId": source_id, "actorSeat": actor,
            "startTurn": turn, "endTurn": turn, "passedSeats": [],
        }))?;
        self.state.turn_rules.get_or_insert_default().push(rule);
        Ok(())
    }

    // ts: Engine.applyCouncilOutcome, the plague kind
    pub(super) fn apply_plague_outcome(&mut self, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self
            .current_resolving()?
            .filter(|conflict| conflict.card_instance_id.as_deref() == Some(source_id))
        else {
            return Ok(());
        };
        let Some(species) = conflict.council_species.clone().filter(|name| !name.is_empty()) else {
            return Ok(());
        };
        let originals: Vec<(String, i64)> = conflict
            .council_species_entries
            .iter()
            .flatten()
            .map(|entry| (entry.id.clone(), entry.generation))
            .collect();
        let plagued = self.state.plagued_species.get_or_insert_default();
        if !plagued.contains(&species) {
            plagued.push(species.clone());
        }
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(card) = self.state.instances.get(&id) else {
                continue;
            };
            if !self.in_play(card) || !self.is_species_member(card, &species)? {
                continue;
            }
            let original = originals
                .iter()
                .any(|(entry, generation)| *entry == id && *generation == card.entry_generation);
            let ambassador_of = active_factions(&self.state)
                .find(|seat| seat.ambassador_instance_id.as_deref() == Some(id.as_str()))
                .map(|seat| seat.seat_id.clone());
            // A new ambassador survives the plague.
            if !original && ambassador_of.is_some() {
                continue;
            }
            self.remove_instance(&id, ZoneName::Removed)?;
            if let Some(seat_id) = ambassador_of {
                let seat = self.faction_mut(&seat_id)?;
                seat.eliminated = true;
                seat.forfeit_cause = Some("ambassador-removed".to_owned());
                let summary = format!(
                    "{} is eliminated after Plague removes their ambassador.",
                    self.name(&seat_id)
                );
                self.log("public", &summary, None)?;
            }
        }
        Ok(())
    }
}
