//! A character's once-a-turn restoration of a race's unrest or tension (`restore-race-stat:`).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::DirectedChangeRecordKind as Kind;
use std::collections::HashSet;

/// JavaScript `encodeURIComponent`.
fn encode_uri_component(text: &str) -> String {
    text.bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
                char::from(byte).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect()
}

pub(crate) struct RestoreRaceStatPlan {
    pub id: String,
    pub label: String,
    pub source: String,
    pub(crate) kind: Kind,
    pub(crate) key: String,
    pub(crate) before: i64,
}

impl Engine {
    // ts: Engine.restoreRaceStatPlans
    pub(crate) fn restore_race_stat_plans(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<RestoreRaceStatPlan>> {
        let mut plans = Vec::new();
        for source in self.character_action_sources(actor, None)? {
            let Some(race) = self
                .behavior(source)?
                .and_then(|b| b.character.as_ref()?.restore_race_turn_stats.clone())
                .filter(|race| !race.is_empty())
            else {
                continue;
            };
            if !self.character_service_ready(actor, source, "restore-race-stat")?
                || self.payment_spendable(faction(&self.state, actor)?)?
                    < self.host_rotate_influence_cost(source)?
            {
                continue;
            }
            // The earliest change of each stat this turn holds its value at the turn start.
            let mut seen = HashSet::new();
            for change in &self.state.change_log {
                let (Some(turn), Some(before)) = (change.turn, change.before) else {
                    continue;
                };
                let unrest = change.kind == Kind::Unrest;
                let key = if unrest {
                    &change.unrest_seat_id
                } else {
                    &change.tension_key
                };
                let Some(key) = key.as_deref().filter(|key| !key.is_empty()) else {
                    continue;
                };
                if turn != self.state.turn {
                    continue;
                }
                let matches = if unrest {
                    faction(&self.state, key)?.race == race
                } else {
                    let from = key.split("->").next().unwrap_or(key);
                    self.state
                        .factions
                        .iter()
                        .find(|seat| seat.faction_id == from)
                        .map_or(from, |seat| seat.race.as_str())
                        == race
                };
                if !matches || !seen.insert((unrest, key)) {
                    continue;
                }
                let current = if unrest {
                    faction(&self.state, key)?.unrest
                } else {
                    self.state.tensions.get(key).copied().unwrap_or(2)
                };
                if current == before {
                    continue;
                }
                let kind = if unrest { "unrest" } else { "tension" };
                let subject = if unrest {
                    format!("{} unrest", self.name(key))
                } else {
                    key.to_owned()
                };
                plans.push(RestoreRaceStatPlan {
                    id: format!(
                        "restore-race-stat:{}:{}:{kind}:{}:{current}:{before}",
                        source.id,
                        source.entry_generation,
                        encode_uri_component(key),
                    ),
                    label: format!(
                        "Rotate {}: restore {subject} from {current} to {before}",
                        self.def(source)?.name
                    ),
                    source: source.id.clone(),
                    kind: change.kind,
                    key: key.to_owned(),
                    before,
                });
            }
        }
        Ok(plans)
    }

    // ts: the restore-race-stat answer in Engine.resolveActionNative
    pub(crate) fn resolve_restore_race_stat(
        &mut self,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        let plan = self
            .restore_race_stat_plans(actor)?
            .into_iter()
            .find(|plan| plan.id == option)
            .ok_or_else(|| EngineError::Rejected("That restoration quote changed.".to_owned()))?;
        self.begin_card_action(&plan.source, "restore-race-stat")?;
        self.rotate_for_cost(&plan.source, actor)?;
        if plan.kind == Kind::Unrest {
            let before = faction(&self.state, &plan.key)?.unrest;
            self.set_unrest(&plan.key, plan.before as f64, "", actor)?;
            let after = faction(&self.state, &plan.key)?.unrest;
            self.record_unrest_change(&plan.key, after - before)?;
        } else {
            let before = self.state.tensions.get(&plan.key).copied().unwrap_or(2);
            let causer = self
                .state
                .instances
                .get(&plan.source)
                .map(|card| card.controller_seat.clone());
            let after = self.set_tension(&plan.key, plan.before as f64, causer.as_deref())?;
            self.record_tension_change(&plan.key, (after - before) as f64)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
