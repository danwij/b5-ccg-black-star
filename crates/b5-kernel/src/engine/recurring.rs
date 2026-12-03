//! Recurring conflict rewards (gameplay spine, milestone 6): `recurringRewards` and
//! `recurringSchedule`. A Nanotech Plague victory and an elimination are guarded: they stop
//! by name.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, literal},
};
use crate::model::{ConflictStateRecurringKind, ConflictStateStatus, ZoneName};
use serde_json::json;

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

impl Engine {
    // ts: Engine.recurringRewards
    pub(crate) fn recurring_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(kind) = conflict.recurring_kind else {
            return Ok(());
        };
        let Some(source_id) = conflict
            .card_instance_id
            .clone()
            .filter(|source| self.state.instances.contains_key(source))
        else {
            return Ok(());
        };
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if conflict.recurring_reward_done == Some(true)
            || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        match kind {
            ConflictStateRecurringKind::Cloud | ConflictStateRecurringKind::Killer => {
                if won {
                    let target = conflict
                        .target_location_id
                        .as_deref()
                        .and_then(|target| self.state.instances.get(target))
                        .filter(|target| {
                            self.in_play(target)
                                && Some(target.entry_generation)
                                    == conflict.target_location_generation
                        })
                        .map(|target| target.id.clone());
                    if let Some(target) = target {
                        self.with_conflict_benefit(id, |engine| {
                            engine.remove_instance(&target, ZoneName::Removed)
                        })?;
                    }
                    self.recurring_schedule(id)?;
                } else {
                    let (key, before) = if kind == ConflictStateRecurringKind::Cloud {
                        ("shadowInfluence", self.state.shadow_influence)
                    } else {
                        ("vorlonInfluence", self.state.vorlon_influence)
                    };
                    // `ceil(before / 4)` of the safe integer the pool holds.
                    let quarter = before.div_euclid(4) + i64::from(before.rem_euclid(4) != 0);
                    let next = (before - quarter).max(0);
                    if kind == ConflictStateRecurringKind::Cloud {
                        self.state.shadow_influence = next;
                    } else {
                        self.state.vorlon_influence = next;
                    }
                    self.with_conflict_benefit(id, |engine| {
                        engine.record_benefit(json!({
                            "kind": key,
                            "seatId": initiator,
                            "amount": next - before,
                        }))
                    })?;
                }
            }
            ConflictStateRecurringKind::Thirdspace => {
                if won {
                    let players: Vec<String> = active_factions(&self.state)
                        .map(|entry| entry.seat_id.clone())
                        .collect();
                    for seat in &players {
                        self.with_conflict_benefit(id, |engine| {
                            engine.lose_rating(seat, 1.0, 3.0).map(|_| ())
                        })?;
                    }
                    let active = super::helpers::length_i64(
                        active_factions(&self.state).count(),
                        "the active factions",
                    )?;
                    let source = self
                        .state
                        .instances
                        .get_mut(&source_id)
                        .ok_or(EngineError::Invariant("a recurring source is missing"))?;
                    let counters = source.effect_counters.get_or_insert_with(Default::default);
                    let tokens = counters
                        .get("thirdspace-tokens")
                        .map_or(0, |tokens| *tokens);
                    counters.insert("thirdspace-tokens".to_owned(), tokens + active)?;
                    self.recurring_thirdspace_guard()?;
                    self.recurring_schedule(id)?;
                }
            }
            ConflictStateRecurringKind::Plague => {
                if won {
                    return unsupported("recurringRewards: a Nanotech Plague victory");
                }
                self.remove_instance(&source_id, ZoneName::Removed)?;
            }
        }
        self.conflict_mut(id)?.recurring_reward_done = Some(true);
        Ok(())
    }

    // ts: Engine.recurringSchedule
    fn recurring_schedule(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(kind) = conflict.recurring_kind else {
            return Ok(());
        };
        let Some(source) = conflict
            .card_instance_id
            .as_deref()
            .and_then(|source| self.state.instances.get(source))
        else {
            return Ok(());
        };
        if !self.in_play(source) || kind == ConflictStateRecurringKind::Plague {
            return Ok(());
        }
        let serial = self.state.next_serial;
        let due = self.state.turn + 1;
        let record = literal(json!({
            "id": format!("recurring-{serial}"),
            "kind": kind,
            "dueTurn": due,
            "sourceId": source.id,
            "generation": source.entry_generation,
            "actor": conflict.initiator_seat,
            "behaviorId": conflict.behavior_id,
            "type": conflict.r#type,
            "priorConflictId": conflict.id,
        }))?;
        self.state.next_serial += 1;
        self.state
            .recurring_conflicts
            .get_or_insert_with(Vec::new)
            .push(record);
        Ok(())
    }

    // ts: Engine.withConflictBenefit
    /// Run `operation` as the conflict's reward, restoring the previous context afterwards.
    pub(super) fn with_conflict_benefit<T>(
        &mut self,
        id: &str,
        operation: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let previous = self
            .context
            .conflict_reward_context_id
            .replace(id.to_owned());
        let result = operation(self);
        self.context.conflict_reward_context_id = previous;
        result
    }
}
