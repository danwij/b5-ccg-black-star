//! Starting the match: the opening selection that completes setup freezes the configuration,
//! ranks initiative and opens the first Conflict Round (gameplay spine, milestone 1).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, safe_integer},
    random::random_float,
};
use crate::model::{
    AbilityName, FactionStateBeginningTurnRating, PhaseName, Status, js::JsNumber,
};
use serde_json::{Value, json};
use std::cmp::Ordering;

/// One seat's initiative entry, in `calculateInitiative`'s ranking order.
struct Ranked {
    seat_id: String,
    rating: f64,
    abilities: [f64; 4],
    tie: f64,
}

const INITIATIVE_ABILITIES: [AbilityName; 4] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Leadership,
];

impl Engine {
    // ts: Engine.freezeAndStart
    pub(crate) fn freeze_and_start(&mut self) -> EngineResult<()> {
        self.state.config_frozen = true;
        self.state.status = Status::Playing;
        self.state.turn = 1;
        self.calculate_initiative()?;
        self.state.phase = PhaseName::Conflict;
        self.state.ready_resources_open = None;
        "declare".clone_into(&mut self.state.substep);
        self.state.cursor = 0;
        let turn = self.state.turn;
        for index in 0..self.state.factions.len() {
            let seat = super::helpers::at(&self.state.factions, index, "factions")?;
            if seat.beginning_turn_rating.as_ref().map(|rating| rating.turn) != Some(turn) {
                let rating = self.reader().effective_influence_rating(seat)?;
                let rating = safe_integer(rating, "beginningTurnRating.rating")?;
                super::helpers::at_mut(&mut self.state.factions, index, "factions")?
                    .beginning_turn_rating = Some(FactionStateBeginningTurnRating { turn, rating });
            }
        }
        self.log("public", "The first turn begins in the Conflict Round.", None)?;
        self.prompt_conflict()
    }

    // ts: Engine.refreshAbilitySnapshot
    /// Records half the host's `from` ability, read with the excluded behavior suppressed.
    pub(crate) fn refresh_ability_snapshot(&mut self, id: &str) -> EngineResult<()> {
        let Some(source) = self.state.instances.get(id) else {
            return Ok(());
        };
        let spec = self.behavior(source)?.and_then(|behavior| {
            behavior.enhancement.as_ref().and_then(|enhancement| enhancement.initiative_ability_snapshot.clone())
        });
        let has_spec = spec.is_some();
        let host = source
            .attached_to
            .as_deref()
            .filter(|host| !host.is_empty())
            .and_then(|host| self.state.instances.get(host));
        let Some(host) = host.filter(|_| has_spec) else {
            return Ok(());
        };
        if !self.in_play(source) || !self.in_play(host) || self.host_text_blanked(source)? {
            return Ok(());
        }
        let Some(spec) = spec else {
            return Ok(());
        };
        let (host_id, host_generation) = (host.id.clone(), host.entry_generation);
        let mut copy = self.state.clone();
        for member in self.state.instances.values() {
            if self.behavior(member)?.is_some_and(|behavior| behavior.id == spec.exclude_behavior)
                && let Some(entry) = copy.instances.get_mut(&member.id)
            {
                entry.suppressed = true;
            }
        }
        let read_host = copy
            .instances
            .get(&host_id)
            .ok_or(EngineError::Invariant("refreshAbilitySnapshot: the host"))?;
        let definition = self.def(read_host)?;
        let ability = self.reader_over(&copy).current_ability(read_host, definition.as_ref(), spec.from)?;
        let amount = safe_integer((ability / 2.0).ceil(), "an ability snapshot")?;
        self.instance_mut(id)?.host_ability_snapshot =
            Some(Box::new(crate::model::CardInstanceHostAbilitySnapshot { host_generation, amount }));
        Ok(())
    }

    // ts: Engine.calculateInitiative
    pub(crate) fn calculate_initiative(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in &ids {
            self.refresh_ability_snapshot(id)?;
        }
        // Hosts of live snapshot sources.
        let mut snapshot_hosts: Vec<String> = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let snapshot = self.behavior(source)?.is_some_and(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|enhancement| enhancement.initiative_ability_snapshot.is_some())
            });
            if let Some(host) = source.attached_to.as_deref().filter(|host| !host.is_empty())
                && snapshot
                && !snapshot_hosts.iter().any(|known| known == host)
            {
                snapshot_hosts.push(host.to_owned());
            }
        }
        for id in &snapshot_hosts {
            if self.state.instances.get(id).is_some_and(|host| self.in_play(host)) {
                self.check_neutralization(id)?;
            }
        }
        let turn = self.state.turn;
        let seats: Vec<String> = active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        let mut ranked = Vec::with_capacity(seats.len());
        for seat_id in seats {
            let seat = super::helpers::faction(&self.state, &seat_id)?;
            let scheduled: f64 = seat
                .scheduled_influence
                .iter()
                .flatten()
                .filter(|grant| {
                    let end = grant.end_turn.map_or(grant.turn as f64, f64::from);
                    grant.turn <= turn
                        && end >= turn as f64
                        && !crate::model::js::truthy_str(grant.source_id.as_deref())
                        && grant.counts_for_initiative != Some(false)
                })
                .map(|grant| grant.amount as f64)
                .sum();
            let mut bonus = 0.0;
            for card in controlled(&self.state.instances, &seat_id) {
                bonus += if self.in_play(card) && !card.neutralized && !self.host_text_blanked(card)? {
                    self.behavior(card)?
                        .and_then(|behavior| {
                            behavior
                                .group
                                .as_ref()
                                .and_then(|group| group.initiative_influence_bonus)
                        })
                        .map_or(0.0, f64::from)
                } else {
                    0.0
                };
            }
            let rating = seat.influence_rating as f64 + scheduled + bonus;
            let mut abilities = [0.0; 4];
            for (slot, ability) in abilities.iter_mut().zip(INITIATIVE_ABILITIES) {
                *slot = self.ambassador_ability(seat, ability)?;
            }
            let tie = random_float(&mut self.state, &format!("initiative:{seat_id}"))?;
            ranked.push(Ranked { seat_id, rating, abilities, tie });
        }
        // `a.rating - b.rating || a.abilities[0] - b.abilities[0] || … || a.tie - b.tie`: the
        // first nonzero difference decides; every value is finite.
        ranked.sort_by(|a, b| {
            let keys = |entry: &Ranked| {
                [
                    entry.rating,
                    entry.abilities[0],
                    entry.abilities[1],
                    entry.abilities[2],
                    entry.abilities[3],
                    entry.tie,
                ]
            };
            keys(a)
                .iter()
                .zip(keys(b))
                .map(|(left, right)| left - right)
                .find(|difference| *difference != 0.0)
                .map_or(Ordering::Equal, |difference| {
                    if difference < 0.0 { Ordering::Less } else { Ordering::Greater }
                })
        });
        self.state.initiative = ranked.iter().map(|entry| entry.seat_id.clone()).collect();
        let names: Vec<String> = self
            .state
            .initiative
            .iter()
            .map(|seat_id| self.name(seat_id))
            .collect();
        self.log("public", &format!("Initiative: {}.", names.join(", ")), None)?;
        let summary: Vec<Value> = ranked
            .iter()
            .map(|entry| {
                json!({
                    "seatId": entry.seat_id,
                    "rating": JsNumber::from(entry.rating),
                    "abilities": entry.abilities.map(JsNumber::from),
                })
            })
            .collect();
        let determined = self
            .state
            .events
            .last_mut()
            .ok_or(EngineError::Invariant("calculateInitiative logs an event"))?;
        let data = determined.data.get_or_insert_with(crate::model::js::JsRecord::new);
        data.insert(
            "initiative".to_owned(),
            json!({ "turn": turn, "ranked": summary }),
        )
        .map_err(|_| EngineError::Invariant("initiative is not an array index"))?;
        Ok(())
    }
}
