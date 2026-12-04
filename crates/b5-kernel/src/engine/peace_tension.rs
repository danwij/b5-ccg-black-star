//! The directed tension reduction of a `peaceTension` activation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{CardType, JsNumber, PendingChoice};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.peaceTensionPairs
    pub(super) fn peace_tension_pairs(&self) -> EngineResult<Vec<(String, String)>> {
        let seats: Vec<_> = active_factions(&self.state)
            .map(|seat| (seat.seat_id.as_str(), self.political_race(seat)))
            .collect();
        let mut races: Vec<&str> = Vec::new();
        for (_, race) in &seats {
            if !races.contains(&race.as_str()) {
                races.push(race);
            }
        }
        let mut pairs = Vec::new();
        for &from in &races {
            for &to in races.iter().filter(|&&to| to != from) {
                let mut tense = false;
                for (a, _) in seats.iter().filter(|(_, race)| race == from) {
                    for (b, _) in seats.iter().filter(|(_, race)| race == to) {
                        tense = tense || self.tension_toward_seat(a, b)? > 1.0;
                    }
                }
                if tense {
                    pairs.push((from.to_owned(), to.to_owned()));
                }
            }
        }
        Ok(pairs)
    }

    // ts: Engine.peaceTensionCost
    pub(super) fn peace_tension_cost(&self, from: &str) -> EngineResult<f64> {
        let race = active_factions(&self.state)
            .find(|seat| self.political_race(seat) == from)
            .map_or(from, |seat| seat.race.as_str());
        let mut cost = 10.0;
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
                && self.loyal_to(card, Some(race))?
            {
                cost += 1.0;
            }
        }
        Ok(cost)
    }

    /// The pairs the actor can pay for, with their prices.
    pub(super) fn affordable_peace_tensions(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<(String, String, f64)>> {
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut affordable = Vec::new();
        for (from, to) in self.peace_tension_pairs()? {
            let cost = self.peace_tension_cost(&from)?;
            if spendable >= cost {
                affordable.push((from, to, cost));
            }
        }
        Ok(affordable)
    }

    // ts: Engine.preparePeaceTension
    /// `true` when the command waits for the choice of races.
    pub(super) fn prepare_peace_tension(
        &mut self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<bool> {
        let pairs = self.affordable_peace_tensions(actor)?;
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        if let Some(selected) = source.peace_tension_choice.as_ref() {
            if selected.generation.0 != generation as f64
                || !pairs
                    .iter()
                    .any(|(from, to, _)| *from == selected.from && *to == selected.to)
            {
                return Err(EngineError::Rejected(
                    "That tension choice changed.".to_owned(),
                ));
            }
            return Ok(false);
        }
        if pairs.is_empty() {
            return Err(EngineError::Rejected(
                "There is no affordable tension reduction.".to_owned(),
            ));
        }
        let options: Vec<Value> = pairs
            .iter()
            .map(|(from, to, cost)| {
                json!({
                    "id": json!([from, to]).to_string(),
                    "label": format!("{from} toward {to}: {cost} influence"),
                })
            })
            .collect();
        let resume = literal(json!({
            "flow": "peace-tension-pair", "sourceId": source_id, "generation": generation,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a race and the race toward which its tension decreases.",
                "publicPrompt": format!("{} is choosing directed tensions.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishPeaceTension
    pub(super) fn finish_peace_tension(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That tension source changed.".to_owned());
        let source_id = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .ok_or_else(changed)?;
        let source = self.state.instances.get(source_id).ok_or_else(changed)?;
        let generation = source.entry_generation;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(generation)
            || source.controller_seat != actor
            || !pending.options.iter().any(|offered| offered.id == option)
        {
            return Err(changed());
        }
        let ability = self
            .behavior(source)?
            .as_deref()
            .and_then(|behavior| super::action_options::activated_of(behavior))
            .cloned()
            .ok_or_else(changed)?;
        let (from, to): (String, String) = serde_json::from_str(option).map_err(|_| changed())?;
        self.instance_mut(source_id)?.peace_tension_choice =
            Some(Box::new(crate::model::CardInstancePeaceTensionChoice {
                generation: JsNumber(generation as f64),
                from,
                to,
            }));
        self.finish_activate(actor, source_id, None, &ability, None)
    }

    // ts: Engine.applyPeaceTension
    pub(super) fn apply_peace_tension(&mut self, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let selected = source
            .peace_tension_choice
            .clone()
            .filter(|selected| selected.generation.0 == source.entry_generation as f64)
            .ok_or_else(|| {
                EngineError::Rejected("Choose directed tensions first.".to_owned())
            })?;
        let seats: Vec<(String, String)> = active_factions(&self.state)
            .map(|seat| (seat.seat_id.clone(), self.political_race(seat)))
            .collect();
        let mut seen: Vec<String> = Vec::new();
        for (a, from) in seats.iter().filter(|(_, race)| *race == selected.from) {
            for (b, to) in seats.iter().filter(|(_, race)| *race == selected.to) {
                let key = tension_key(from, to);
                if seen.contains(&key) {
                    continue;
                }
                seen.push(key.clone());
                let before = self.tension_toward_seat(a, b)?;
                let after = self.set_tension(&key, before - 1.0, None)?;
                self.record_tension_change(&key, after as f64 - before)?;
            }
        }
        self.instance_mut(source_id)?.peace_tension_choice = None;
        Ok(())
    }
}
