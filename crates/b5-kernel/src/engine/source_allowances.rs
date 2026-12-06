//! `Engine.reconcileSourceAllowances`: the per-turn influence that cards such as People First,
//! Legacy, Free Trade and the rating-based enhancements schedule for their recipients.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, safe_integer},
};
use crate::model::{
    CardInstance, ContinuityCardPolicy, EnhancementOrContingencyOrAftermath,
    FactionStateScheduledInfluence, OngoingCardPolicy, ZoneName, js,
};

/// Which amount formula a source uses; the unported ones keep their own named stop.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AllowanceKind {
    PeopleFirst,
    Legacy,
    Monopoly,
    Species,
    Population,
    WarPair,
    PerRating,
    BeginningRating,
    PerTurn,
}

impl Engine {
    fn allowance_kind(&self, source: &CardInstance) -> EngineResult<Option<AllowanceKind>> {
        let behavior = self.behavior(source)?;
        let kind = self.continuity_kind(source)?;
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let agenda_face_up = source.zone == ZoneName::Agenda && !source.face_down;
        let truthy = |value: Option<&js::JsNumber>| value.is_some_and(|n| n.0 != 0.0 && !n.0.is_nan());
        Ok(if agenda_face_up && kind == Some(ContinuityCardPolicy::PeopleFirst) {
            Some(AllowanceKind::PeopleFirst)
        } else if kind == Some(ContinuityCardPolicy::Legacy) {
            Some(AllowanceKind::Legacy)
        } else if source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Enhancement)
            && self.ongoing_kind(source)? == Some(OngoingCardPolicy::Monopoly)
        {
            Some(AllowanceKind::Monopoly)
        } else if enhancement.is_some_and(|e| e.additional_influence_per_turn.is_some()) {
            Some(AllowanceKind::PerTurn)
        } else if enhancement
            .is_some_and(|e| truthy(e.additional_influence_per_rating.as_ref()))
        {
            Some(AllowanceKind::PerRating)
        } else if enhancement.is_some_and(|e| e.beginning_rating_allowance.is_some())
            && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Enhancement)
        {
            Some(AllowanceKind::BeginningRating)
        } else if behavior
            .as_ref()
            .and_then(|b| b.character.as_ref())
            .is_some_and(|c| c.additional_influence_per_war_pair.is_some())
        {
            Some(AllowanceKind::WarPair)
        } else if behavior
            .as_ref()
            .and_then(|b| b.group.as_ref())
            .is_some_and(|g| g.additional_influence_per_character_trait.is_some())
        {
            Some(AllowanceKind::Population)
        } else if agenda_face_up
            && behavior
                .as_ref()
                .and_then(|b| b.agenda.as_ref())
                .is_some_and(|a| a.species_inner_circle_allowance.is_some())
        {
            Some(AllowanceKind::Species)
        } else {
            None
        })
    }

    /// The allowance a source grants `seat_id` now.
    fn allowance_amount(
        &self,
        source: &CardInstance,
        kind: AllowanceKind,
        seat_id: &str,
    ) -> EngineResult<i64> {
        let behavior = self.behavior(source)?;
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let amount = match kind {
            AllowanceKind::Species => safe_integer(self.species_allowance(source)? as f64, "speciesAllowance")?,
            AllowanceKind::PeopleFirst => {
                return Err(EngineError::Unsupported("reconcileSourceAllowances: agendaVictoryPeopleAllowance"));
            }
            AllowanceKind::Legacy => {
                return Err(EngineError::Unsupported("reconcileSourceAllowances: continuityLegacyCharacters"));
            }
            AllowanceKind::Monopoly => {
                return Err(EngineError::Unsupported("reconcileSourceAllowances: ongoingFreeTradeCount"));
            }
            AllowanceKind::Population => {
                return Err(EngineError::Unsupported("reconcileSourceAllowances: populationAllowance"));
            }
            AllowanceKind::WarPair => {
                return Err(EngineError::Unsupported("reconcileSourceAllowances: warPairAllowance"));
            }
            AllowanceKind::PerRating => {
                let divisor = enhancement
                    .and_then(|e| e.additional_influence_per_rating.as_ref())
                    .map_or(1.0, |n| n.0);
                let rating = self.reader().effective_influence_rating(faction(&self.state, seat_id)?)?;
                safe_integer((rating / divisor).ceil(), "additionalInfluencePerRating")?
            }
            AllowanceKind::BeginningRating => {
                let seat = faction(&self.state, seat_id)?;
                let rating = match seat.beginning_turn_rating.as_ref() {
                    Some(r) if r.turn == self.state.turn => r.rating as f64,
                    _ => self.reader().effective_influence_rating(seat)?,
                };
                let divisor = enhancement
                    .and_then(|e| e.beginning_rating_allowance.as_ref())
                    .map_or(1.0, |n| n.0);
                safe_integer((rating / divisor).ceil(), "beginningRatingAllowance")?
            }
            AllowanceKind::PerTurn => safe_integer(
                enhancement
                    .and_then(|e| e.additional_influence_per_turn.as_ref())
                    .map_or(0.0, |n| n.0),
                "additionalInfluencePerTurn",
            )?,
        };
        Ok(amount)
    }

    // ts: Engine.reconcileSourceAllowances
    pub(super) fn reconcile_source_allowances(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut sources: Vec<(String, AllowanceKind)> = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let Some(kind) = self.allowance_kind(source)? else {
                continue;
            };
            let behavior = self.behavior(source)?;
            let attach_ok = !behavior
                .as_ref()
                .and_then(|b| b.enhancement.as_ref())
                .is_some_and(|e| e.attach_to.is_some())
                || source
                    .attached_to
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|host| self.in_play(host));
            if (!source.neutralized || kind == AllowanceKind::WarPair)
                && !self.host_text_blanked(source)?
                && attach_ok
            {
                sources.push((source.id.clone(), kind));
            }
        }
        let recipients = |engine: &Self, source: &CardInstance| -> EngineResult<Vec<String>> {
            if source.isa_enhancement_relay.is_some() || source.enhanced_faction_seat.is_some() {
                return engine.faction_enhancement_targets(source);
            }
            Ok(vec![match source.attached_to.as_deref().and_then(|id| engine.state.instances.get(id)) {
                Some(host) => host.controller_seat.clone(),
                None => source.controller_seat.clone(),
            }])
        };
        let seat_ids: Vec<String> = self.state.factions.iter().map(|f| f.seat_id.clone()).collect();
        for seat_id in &seat_ids {
            let grant_ids: Vec<String> = faction(&self.state, seat_id)?
                .scheduled_influence
                .iter()
                .flatten()
                .map(|g| g.id.clone())
                .collect();
            for grant_id in grant_ids {
                let Some(grant) = faction(&self.state, seat_id)?
                    .scheduled_influence
                    .iter()
                    .flatten()
                    .find(|g| g.id == grant_id)
                    .cloned()
                else {
                    continue;
                };
                let Some(source_id) = grant.source_id.clone().filter(|id| !id.is_empty()) else {
                    continue;
                };
                if grant.turn != turn {
                    continue;
                }
                let remaining = grant.remaining.unwrap_or(grant.amount);
                let found = sources.iter().find(|(id, _)| {
                    *id == source_id
                        && self.state.instances.get(id).map(|s| s.entry_generation)
                            == grant.source_generation
                });
                let (source, kind, targets) = match found {
                    Some((id, kind)) => {
                        let source = self.instance(id)?;
                        (Some(source), Some(*kind), recipients(self, source)?)
                    }
                    None => (None, None, Vec::new()),
                };
                let relay = source.is_some_and(|s| s.isa_enhancement_relay.is_some());
                if source.is_none() || targets.is_empty() || (relay && !targets.contains(seat_id)) {
                    if grant.suspended != Some(true) {
                        let seat = self.faction_mut(seat_id)?;
                        seat.temporary_influence = (seat.temporary_influence - remaining).max(0);
                        if let Some(own) = seat
                            .scheduled_influence
                            .iter_mut()
                            .flatten()
                            .find(|g| g.id == grant_id)
                        {
                            own.suspended = Some(true);
                        }
                    }
                    continue;
                }
                let (Some(source), Some(kind)) = (source, kind) else {
                    continue;
                };
                let Some(first) = targets.first() else {
                    continue;
                };
                let destination = if relay { seat_id.clone() } else { first.clone() };
                let mut available = remaining;
                let mut amount = None;
                if kind != AllowanceKind::PerTurn && kind != AllowanceKind::BeginningRating {
                    let total = self.allowance_amount(source, kind, &destination)?;
                    available = (total - grant.allowance_spent.unwrap_or(0)).max(0);
                    amount = Some(total);
                }
                let suspended = grant.suspended == Some(true);
                let seat = self.faction_mut(seat_id)?;
                if let (Some(own), Some(total)) = (
                    seat.scheduled_influence.iter_mut().flatten().find(|g| g.id == grant_id),
                    amount,
                ) {
                    own.amount = total;
                    own.remaining = Some(available);
                }
                if amount.is_some() && !suspended {
                    seat.temporary_influence += available - remaining;
                }
                if destination != *seat_id {
                    if !suspended {
                        seat.temporary_influence = (seat.temporary_influence - available).max(0);
                    }
                    let mut moved = None;
                    if let Some(list) = seat.scheduled_influence.as_mut()
                        && let Some(index) = list.iter().position(|g| g.id == grant_id)
                    {
                        moved = Some(list.remove(index));
                    }
                    if let Some(mut moved) = moved {
                        moved.suspended = Some(false);
                        let target = self.faction_mut(&destination)?;
                        target.scheduled_influence.get_or_insert_default().push(moved);
                        target.temporary_influence += available;
                    }
                } else if suspended {
                    seat.temporary_influence += available;
                    if let Some(own) = seat.scheduled_influence.iter_mut().flatten().find(|g| g.id == grant_id) {
                        own.suspended = Some(false);
                    }
                }
            }
        }
        for (source_id, kind) in sources {
            let source = self.instance(&source_id)?;
            let generation = source.entry_generation;
            for target in recipients(self, source)? {
                let has = faction(&self.state, &target)?.scheduled_influence.iter().flatten().any(|g| {
                    g.source_id.as_deref() == Some(source_id.as_str())
                        && g.source_generation == Some(generation)
                        && g.turn == turn
                });
                if has {
                    continue;
                }
                let amount = self.allowance_amount(self.instance(&source_id)?, kind, &target)?;
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let dynamic = !matches!(kind, AllowanceKind::PerTurn | AllowanceKind::BeginningRating);
                let seat = self.faction_mut(&target)?;
                seat.scheduled_influence.get_or_insert_default().push(FactionStateScheduledInfluence {
                    home_conquest: None,
                    neutralizations_at_end_turn: None,
                    end_turn: None,
                    extension_checked: None,
                    id: format!("allowance-{serial}"),
                    turn,
                    amount,
                    remaining: Some(amount),
                    allowance_spent: dynamic.then_some(0),
                    activated: Some(true),
                    counts_for_initiative: None,
                    purpose: None,
                    mark_at_activation: None,
                    rating_at_end_turn: None,
                    rating_from_seat: None,
                    rating_divisor: None,
                    source_id: Some(source_id.clone()),
                    source_generation: Some(generation),
                    suspended: None,
                });
                seat.temporary_influence += amount;
            }
        }
        Ok(())
    }
}
