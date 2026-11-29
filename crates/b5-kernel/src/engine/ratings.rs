//! Direct influence-rating bookkeeping: Omen-style rating sources, service attachments and the
//! rating bonuses the board grants each seat.

use super::{
    Engine,
    agenda::OmenDirectValue,
    blanking::Reader,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, at, at_mut, controlled, literal, safe_integer},
};
use crate::model::{
    AftermathBehaviorRecoveryService, AgendaBehavior, AgendaBehaviorFactionService, CardInstance,
    CardInstanceOmenDirectProviders, CardInstanceRecoveryData, CardType,
    EnhancementBehaviorRecoveryService, OpportunityOrRise, ZoneName, js,
};
use serde_json::json;
use std::borrow::Cow;

impl<'a> Reader<'a> {
    // ts: activeAgendaPolicies (stats.ts), the uncached read
    /// The agenda behaviors of the seat's face-up, unblanked agendas, in instance order.
    pub(crate) fn active_agenda_policies(
        &self,
        seat_id: &str,
    ) -> EngineResult<Vec<Cow<'static, AgendaBehavior>>> {
        let mut policies = Vec::new();
        for source in self.active_stat_sources() {
            if source.zone != ZoneName::Agenda
                || source.controller_seat != seat_id
                || source.face_down
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let Some(definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            match get_behavior(reference)? {
                Some(Cow::Borrowed(behavior)) => {
                    policies.extend(behavior.agenda.as_ref().map(Cow::Borrowed));
                }
                Some(Cow::Owned(behavior)) => policies.extend(behavior.agenda.map(Cow::Owned)),
                None => {}
            }
        }
        Ok(policies)
    }
}

/// What `omenDirectValues` returns, by ID, so the state can be changed while it is used.
struct OmenValue {
    source: String,
    seat: String,
    raw: i64,
}

fn owned_values(values: Vec<OmenDirectValue<'_>>) -> EngineResult<Vec<OmenValue>> {
    values
        .into_iter()
        .map(|value| {
            Ok(OmenValue {
                source: value.source.id.clone(),
                seat: value.seat.seat_id.clone(),
                raw: safe_integer(value.raw.0, "omenDirectProviders.raw")?,
            })
        })
        .collect()
}

impl Engine {
    fn card_mut(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.omenPrimeDirectProviders
    /// Record each direct rating source's first value for its seat, so later changes are deltas.
    pub(crate) fn omen_prime_direct_providers(&mut self) -> EngineResult<()> {
        for value in owned_values(self.omen_direct_values(None)?)? {
            let source = self.card_mut(&value.source)?;
            let generation = source.entry_generation;
            let grants = source.omen_direct_providers.get_or_insert_with(Vec::new);
            if !grants
                .iter()
                .any(|grant| grant.seat == value.seat && grant.generation == generation)
            {
                grants.push(CardInstanceOmenDirectProviders {
                    seat: value.seat,
                    generation,
                    raw: value.raw,
                    canceled: 0,
                });
            }
        }
        Ok(())
    }

    // ts: Engine.omenDirectCanceled
    /// The part of the direct ratings that Outfoxed cancelled. A rise asks `omenBeforeGain`,
    /// which is not translated yet.
    fn omen_direct_canceled(&mut self, values: Vec<OmenValue>) -> EngineResult<i64> {
        let mut canceled = 0;
        for value in values {
            let source = self.card_mut(&value.source)?;
            let generation = source.entry_generation;
            let grants = source.omen_direct_providers.get_or_insert_with(Vec::new);
            let index = match grants
                .iter()
                .position(|grant| grant.seat == value.seat && grant.generation == generation)
            {
                Some(index) => index,
                None => {
                    grants.push(CardInstanceOmenDirectProviders {
                        seat: value.seat.clone(),
                        generation,
                        raw: 0,
                        canceled: 0,
                    });
                    grants.len() - 1
                }
            };
            let grant = at_mut(grants, index, "scheduled influence grant")?;
            let change = value.raw - grant.raw;
            if change < 0 {
                grant.canceled = (grant.canceled + change).max(0);
            } else if change > 0 {
                return Err(EngineError::Unsupported("omenBeforeGain"));
            }
            grant.raw = value.raw;
            canceled += grant.canceled;
        }
        Ok(canceled)
    }

    // ts: Engine.reconcileServiceAttachments
    /// A Cult aftermath leaves a neutralized host; a Luxuries enhancement tracks its host's
    /// recovery goal and leaves once the host recovers from it.
    pub(crate) fn reconcile_service_attachments(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(source) = self.state.instances.get(&id) else {
                continue;
            };
            let Some(host_id) = source
                .attached_to
                .as_deref()
                .filter(|host| !host.is_empty())
            else {
                continue;
            };
            if !self.in_play(source) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let enhancement = behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_ref()?.recovery_service);
            let aftermath = behavior
                .as_ref()
                .and_then(|behavior| behavior.aftermath.as_ref()?.recovery_service);
            let Some(host) = self.state.instances.get(host_id) else {
                continue;
            };
            if !self.in_play(host) {
                continue;
            }
            let cult =
                enhancement.is_none() && aftermath == Some(AftermathBehaviorRecoveryService::Cult);
            if cult && host.neutralized {
                return Err(EngineError::Unsupported("removeInstance"));
            }
            if enhancement != Some(EnhancementBehaviorRecoveryService::Luxuries) {
                continue;
            }
            let blanked = self.host_text_blanked(source)?;
            let (host_generation, host_neutralized) = (host.entry_generation, host.neutralized);
            let source = self.card_mut(&id)?;
            if source
                .recovery_data
                .as_ref()
                .and_then(|data| data.host_generation)
                != Some(host_generation)
            {
                let goal = if host_neutralized { "missed" } else { "acting" };
                source.recovery_data = Some(Box::new(literal::<CardInstanceRecoveryData>(
                    json!({ "hostGeneration": host_generation, "goal": goal }),
                )?));
            }
            if let Some(data) = source.recovery_data.as_mut() {
                if host_neutralized && data.goal.as_deref() == Some("acting") {
                    data.goal = Some(if blanked { "missed" } else { "healing" }.to_owned());
                }
                if !host_neutralized && matches!(data.goal.as_deref(), Some("healing" | "missed")) {
                    return Err(EngineError::Unsupported("removeInstance"));
                }
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileDirectRating
    /// Bring each seat's influence rating in line with the direct rating bonuses the board grants
    /// (character and Eye bonuses, host-controller influence, Rise aftermaths, sponsor bonuses
    /// and per-location agendas), less what Outfoxed cancelled.
    pub(crate) fn reconcile_direct_rating(&mut self) -> EngineResult<()> {
        // The declaration is suspended; its captured root command will reconcile on replay.
        let suspended = self
            .state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.flow() == Some("continuity-rule-choice"))
            && self
                .state
                .continuity_rule_choice
                .as_ref()
                .is_some_and(|choice| choice.kind.starts_with("omen-outfoxed"));
        if suspended {
            return Ok(());
        }
        self.reconcile_service_attachments()?;
        self.reconcile_finite_influence()?;
        // Rating reconciliation changes faction fields, never membership of this board list.
        let board: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|source| self.in_play(source))
            .map(|source| source.id.clone())
            .collect();
        for seat_index in 0..self.state.factions.len() {
            let (seat_id, race) = {
                let seat = at(&self.state.factions, seat_index, "direct rating seat")?;
                (seat.seat_id.clone(), seat.race.clone())
            };
            // `retained` (Rise aftermaths) only grows through the untranslated branch below.
            let (mut character_bonus, mut host_bonus, mut sponsor_bonus) = (0.0, 0.0, 0.0);
            for id in &board {
                let source = self
                    .state
                    .instances
                    .get(id)
                    .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
                let behavior = self.behavior(source)?;
                let own = source.controller_seat == seat_id;
                let eye = if own
                    && behavior
                        .as_ref()
                        .and_then(|behavior| behavior.agenda.as_ref()?.faction_service)
                        == Some(AgendaBehaviorFactionService::Eye)
                {
                    active_factions(&self.state)
                        .filter(|rival| rival.seat_id != seat_id && rival.unrest >= 4)
                        .count() as f64
                } else {
                    0.0
                };
                // `(own && !uncontrolledGlobal && bonus) || eye`: a falsy bonus gives the Eye count.
                let direct = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.character.as_ref()?.direct_influence_rating_bonus)
                    .map_or(0.0, |bonus| bonus.0);
                let character =
                    if own && source.uncontrolled_global != Some(true) && js::truthy_number(direct)
                    {
                        direct
                    } else {
                        eye
                    };
                let host_influence = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.enhancement.as_ref()?.host_controller_influence)
                    .map_or(0.0, |amount| amount.0);
                let host = source
                    .attached_to
                    .as_deref()
                    .filter(|host| !host.is_empty())
                    .and_then(|host| self.state.instances.get(host));
                let attached = !source.neutralized
                    && js::truthy_number(host_influence)
                    && host
                        .is_some_and(|host| host.controller_seat == seat_id && self.in_play(host));
                let rise = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.aftermath.as_ref()?.benefit_settlement)
                    == Some(OpportunityOrRise::Rise);
                let sponsored = if own {
                    behavior
                        .as_ref()
                        .and_then(|behavior| {
                            behavior.enhancement.as_ref()?.direct_sponsor_rating_bonus
                        })
                        .map_or(0.0, |bonus| bonus.0)
                } else {
                    0.0
                };
                if !(js::truthy_number(character)
                    || attached
                    || rise
                    || js::truthy_number(sponsored))
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                character_bonus += character;
                if attached {
                    host_bonus += host_influence;
                }
                if rise {
                    return Err(EngineError::Unsupported("factionEnhancementTargets"));
                }
                sponsor_bonus += sponsored;
            }
            let per_location: f64 = self
                .reader()
                .active_agenda_policies(&seat_id)?
                .iter()
                .map(|policy| {
                    policy
                        .direct_rating_per_own_race_location
                        .map_or(0.0, |n| n.0)
                })
                .sum();
            let locations = if per_location == 0.0 {
                0.0
            } else {
                let mut count = 0_u32;
                for card in controlled(&self.state.instances, &seat_id) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Location
                        && self.loyal_to(card, Some(&race))?
                    {
                        count += 1;
                    }
                }
                per_location * f64::from(count)
            };
            let omen = owned_values(self.omen_direct_values(Some(&seat_id))?)?;
            let suppressed = self.omen_direct_canceled(omen)? as f64;
            let desired = character_bonus + host_bonus;
            let total = desired + sponsor_bonus + locations - suppressed;
            let seat = at_mut(&mut self.state.factions, seat_index, "direct rating seat")?;
            let delta = total - seat.direct_rating_bonus_applied.unwrap_or(0) as f64;
            if js::truthy_number(delta) {
                let rating = js::max(3.0, seat.influence_rating as f64 + delta);
                seat.influence_rating = safe_integer(rating, "influenceRating")?;
                seat.applied_influence = seat.applied_influence.min(seat.influence_rating);
            }
            seat.direct_rating_bonus_applied =
                Some(safe_integer(total, "directRatingBonusApplied")?);
        }
        Ok(())
    }
}
