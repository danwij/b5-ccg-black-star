//! The reconciles `executeCommandBody` runs around `dispatch`. Each is translated with its exact
//! entry conditions; the work behind a condition that only gameplay states meet returns
//! `Unsupported` until the gameplay spine translates it.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::active_factions,
};
use crate::model::{
    CardInstance, CharacterBehaviorRoundCharacter, EventApplicationContext, FactionState, Isa,
    ZoneName, js::JsRecord,
};

// ts: reconcileRestrictedInfluence (stats.ts)
/// Restored influence reserved for development cannot exceed the seat's unapplied rating; the
/// excess is lost from the earliest grants first.
pub(crate) fn reconcile_restricted_influence(entry: &mut FactionState) {
    let unapplied = (entry.influence_rating - entry.applied_influence).max(0);
    let reserved: i64 = entry
        .restricted_restorations
        .iter()
        .flatten()
        .map(|grant| grant.remaining)
        .sum();
    let mut excess = (reserved - unapplied).max(0);
    for grant in entry.restricted_restorations.iter_mut().flatten() {
        let lost = excess.min(grant.remaining);
        grant.remaining -= lost;
        excess -= lost;
    }
}

/// `/G['’]Quan/i`.
pub(crate) fn names_g_quan(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("g'quan") || lower.contains("g\u{2019}quan")
}

impl Engine {
    // ts: Engine.finalizeEventApplications
    /// Every event play is finalized once with its effective definition and application context.
    pub(crate) fn finalize_event_applications(&mut self) -> EngineResult<()> {
        if self
            .state
            .event_plays
            .iter()
            .all(|play| play.effective_definition.is_some() && play.application_context.is_some())
        {
            return Ok(());
        }
        for index in 0..self.state.event_plays.len() {
            let play = super::helpers::at(&self.state.event_plays, index, "eventPlays")?;
            if play.effective_definition.is_some() && play.application_context.is_some() {
                continue;
            }
            let source = play
                .source_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|source| {
                    source
                        .event_application_start
                        .as_ref()
                        .is_some_and(|start| play.sequence > start.sequence)
                });
            let definition = source
                .and_then(|source| source.event_definition_snapshot.as_deref().cloned())
                .or_else(|| self.content.definition(&play.definition_id).cloned());
            let paid = source
                .and_then(|source| source.event_application_actual.as_ref())
                .map_or(play.influence_paid, |actual| actual.amount);
            let mut context = source
                .and_then(|source| source.event_application_draft.as_deref().cloned())
                .unwrap_or(EventApplicationContext {
                    amount: paid,
                    effect_text_paid: None,
                    printed_paid: None,
                    variable_amount: None,
                    mode: None,
                    copied_from: None,
                });
            context.amount = paid;
            let play = super::helpers::at_mut(&mut self.state.event_plays, index, "eventPlays")?;
            if definition.is_some() {
                play.effective_definition = definition;
            }
            play.influence_paid = paid;
            play.application_context = Some(context);
        }
        Ok(())
    }

    // ts: Engine.roundSources
    /// Cards in play whose round character is `kind`, unblanked, optionally of one controller.
    pub(crate) fn round_sources(
        &self,
        kind: CharacterBehaviorRoundCharacter,
        actor: Option<&str>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let round = self
                .behavior(card)?
                .and_then(|behavior| behavior.character.as_ref()?.round_character);
            if round == Some(kind)
                && !self.host_text_blanked(card)?
                && actor.is_none_or(|actor| card.controller_seat == actor)
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.roundControlAllowed
    /// Whether `actor` may control `card`: the Chosen agenda round, and the Forsaken round that
    /// keeps G'Quan cards out of a second Forsaken's control. The card is judged as it would be
    /// under `actor`'s control in Support (a copy, as TypeScript spreads it).
    pub(crate) fn round_control_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let incoming;
        let judged = if card.controller_seat == actor && self.in_play(card) {
            card
        } else {
            let mut copy = card.clone();
            copy.controller_seat = actor.to_owned();
            copy.zone = ZoneName::Support;
            incoming = copy;
            &incoming
        };
        if !self.agenda_round_control_allowed(actor, judged)? {
            return Ok(false);
        }
        let forsaken = self
            .round_sources(CharacterBehaviorRoundCharacter::Forsaken, Some(actor))?
            .iter()
            .any(|source| source.id != card.id);
        if !forsaken {
            return Ok(true);
        }
        let definition = self.def(card)?;
        let text = definition
            .effective_text_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map_or("undefined", String::as_str);
        Ok(!names_g_quan(&format!("{} {}", definition.name, text)))
    }

    // ts: Engine.reconcileRootControl
    /// A card in play that its controller may no longer control (and that is not an ambassador)
    /// is discarded.
    pub(crate) fn reconcile_root_control(&mut self) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !self.round_control_allowed(&card.controller_seat, card)?
                && !self
                    .state
                    .factions
                    .iter()
                    .any(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
            {
                return Err(EngineError::Unsupported("removeInstance"));
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileRecoveryConstraints
    pub(crate) fn reconcile_recovery_constraints(&mut self) -> EngineResult<()> {
        if self
            .state
            .instances
            .values()
            .any(|host| host.medical_treatment.is_some())
        {
            return Err(EngineError::Unsupported("settleMedicalTreatment"));
        }
        Ok(())
    }

    // ts: Engine.reconcileIsaFormation
    /// The ISA dissolves when fewer than two active members remain or its source left play.
    pub(crate) fn reconcile_isa_formation(&mut self) -> EngineResult<()> {
        let Some(source_id) = self
            .state
            .isa
            .source_id
            .clone()
            .filter(|id| self.state.isa.exists && !id.is_empty())
        else {
            return Ok(());
        };
        let members: Vec<String> = self
            .state
            .isa
            .members
            .iter()
            .filter(|id| active_factions(&self.state).any(|seat| seat.seat_id == **id))
            .cloned()
            .collect();
        self.state.isa.members = members;
        let source = self.state.instances.get(&source_id);
        let source_in_play = source.is_some_and(|source| self.in_play(source));
        if self.state.isa.members.len() <= 1
            || !source_in_play
            || source.map(|source| source.entry_generation) != self.state.isa.generation
        {
            if source_in_play {
                return Err(EngineError::Unsupported("moveZone"));
            }
            self.state.isa = Isa {
                exists: false,
                founder_seat: None,
                members: Vec::new(),
                source_id: None,
                generation: None,
            };
        }
        Ok(())
    }

    // ts: Engine.observeContextualMarkGains
    pub(crate) fn observe_contextual_mark_gains(&mut self) -> EngineResult<()> {
        for host in self.instance_ids() {
            let count = self.instance(&host)?.contextual_mark_grants.as_ref().map_or(0, Vec::len);
            for index in 0..count {
                self.observe_conflict_strife_gain(&host, index)?;
            }
        }
        Ok(())
    }

    pub(super) fn observe_conflict_strife_gain(&mut self, host_id: &str, index: usize) -> EngineResult<()> {
        let host = self.instance(host_id)?;
        let grant = host.contextual_mark_grants.as_ref().and_then(|grants| grants.get(index))
            .ok_or(EngineError::Invariant("a contextual mark grant is missing"))?;
        let entry_mark = grant.source.as_ref().is_some_and(|source| {
            grant.participating_in.is_none() && grant.id == format!(
                "entry-mark:{}:{}:{host_id}:{}", source.id, source.generation, grant.recipient_generation,
            )
        });
        let attack_mark = grant.attacking.is_some()
            && (grant.id.starts_with("attack-mark-") || grant.id.starts_with("fleet-attack:"));
        if grant.mark != crate::model::MarkName::Strife
            || (!attack_mark && (grant.attacking.is_some() || grant.shared_controller.is_some()))
            || grant.thomas.is_some() || grant.until_turn.is_some()
            || grant.max_printed_military.is_some() || grant.origin_id.is_some()
            || !attack_mark && !entry_mark && (grant.source.is_some() || !grant.participating_in.as_deref().is_some_and(|id| {
                self.state.conflicts.iter().find(|conflict| conflict.id == id)
                    .is_some_and(|conflict| conflict.participation_mark_grants.iter().flatten().any(|source| {
                        source.id == grant.id && source.mark == grant.mark && source.amount == grant.amount
                    }))
            }))
        {
            return Err(EngineError::Unsupported("observeContextualMarkGain"));
        }
        let active = self.reader().contextual_mark_active(host, grant)?;
        let gained = active && grant.gain_was_active != Some(true)
            && (grant.gain_was_active.is_some() || grant.gain_pending == Some(true));
        let mut purge = 0;
        if gained {
            let amount = (grant.amount - grant.purged).max(0);
            if !self.mark_gain_allowed(host, grant.mark)? {
                purge = amount;
            } else if amount > 0 && self.continuity_sources(crate::model::ContinuityCardPolicy::Unsung, false)?
                .iter().any(|source| source.attached_to.as_deref() == Some(host_id))
            {
                return Err(EngineError::Unsupported("observeContextualMarkGain: Unsung Hero"));
            }
        }
        let grant = self.instance_mut(host_id)?.contextual_mark_grants.as_mut()
            .and_then(|grants| grants.get_mut(index))
            .ok_or(EngineError::Invariant("a contextual mark grant is missing"))?;
        grant.gain_was_active = Some(active);
        if gained {
            grant.gain_pending = Some(false);
            grant.purged += purge;
        }
        Ok(())
    }

    // ts: Engine.reconcileProvidedHostMarks
    /// Marks an enhancement grants its faction's ambassador, or an aftermath its host, follow the
    /// source while it stays active. A card with no such policy or record is skipped.
    ///
    /// Translated for inactive sources, the case setup reaches: no seat is eligible, so
    /// `reconcileMarkProvider` only deactivates prior grants (the ambassador ones are virtual and
    /// remove nothing) and an ambassador policy leaves an empty `providedAmbassadorMarks` behind.
    /// An active source, or a prior host grant whose marks would be removed, is `Unsupported`.
    pub(crate) fn reconcile_provided_host_marks(&mut self) -> EngineResult<()> {
        let mut ids = Vec::new();
        for source in self.state.instances.values() {
            let behavior = self.behavior(source)?;
            let ambassador_policy = behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|enhancement| enhancement.ambassador_granted_marks.is_some())
            });
            let host_policy = behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|aftermath| aftermath.ongoing_host_marks.is_some())
            });
            if !ambassador_policy
                && source.provided_ambassador_marks.is_none()
                && !host_policy
                && source.provided_host_marks_state.is_none()
            {
                continue;
            }
            if self.in_play(source) && !self.host_text_blanked(source)? {
                return Err(EngineError::unsupported_named(
                    "reconcileMarkProvider: active source",
                    &self.def(source)?.name,
                ));
            }
            if let Some(prior) = source
                .provided_host_marks_state
                .as_ref()
                .filter(|p| p.active)
            {
                // The deactivation removes the marks from a host still in play in the same entry.
                let old = self.state.instances.get(&prior.host_id);
                if old.is_some_and(|old| {
                    self.in_play(old) && old.entry_generation == prior.host_generation
                }) {
                    return Err(EngineError::Unsupported(
                        "reconcileMarkProvider: removeMark",
                    ));
                }
            }
            ids.push((source.id.clone(), ambassador_policy));
        }
        for (id, ambassador_policy) in ids {
            let source = self
                .state
                .instances
                .get_mut(&id)
                .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
            if ambassador_policy || source.provided_ambassador_marks.is_some() {
                // `source.providedAmbassadorMarks ??= {}`; with no eligible seat each prior
                // grant only deactivates.
                let states = source
                    .provided_ambassador_marks
                    .get_or_insert_with(JsRecord::new);
                for prior in states.values_mut() {
                    prior.active = false;
                }
            }
            if let Some(prior) = source.provided_host_marks_state.as_mut() {
                prior.active = false;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileAttachedMarkPurges
    pub(crate) fn reconcile_attached_mark_purges(&mut self) -> EngineResult<()> {
        self.reconcile_isa_formation()?;
        self.observe_contextual_mark_gains()?;
        self.reconcile_provided_host_marks()?;
        // An empty record is truthy in TypeScript but has no marks to visit.
        if self.state.instances.values().any(|card| {
            card.purged_attached_marks.as_ref().is_some_and(|marks| {
                serde_json::to_value(marks)
                    .is_ok_and(|value| value.as_object().is_some_and(|marks| !marks.is_empty()))
            })
        }) {
            return Err(EngineError::Unsupported("attachedMarkTotal"));
        }
        Ok(())
    }

    // ts: Engine.reconcileDamageFloors
    /// Team Player keeps its seat's ambassador checked, and an aftermath damage floor holds its
    /// host's damage up; both need cards in play.
    pub(crate) fn reconcile_damage_floors(&mut self) -> EngineResult<()> {
        // ts: Engine.reconcileDamageFloors, Team Player seats first
        let mut team_seats: Vec<String> = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| e.team_player == Some(true))
                })
                && self
                    .state
                    .instances
                    .get(source.attached_to.as_deref().unwrap_or_default())
                    .is_some_and(|host| host.zone == ZoneName::Agenda)
                && !self.host_text_blanked(source)?
                && !team_seats.contains(&source.controller_seat)
            {
                team_seats.push(source.controller_seat.clone());
            }
        }
        for seat_id in team_seats {
            let ambassador = super::helpers::faction(&self.state, &seat_id)?
                .ambassador_instance_id
                .clone()
                .filter(|id| self.state.instances.contains_key(id));
            if let Some(id) = ambassador {
                self.check_neutralization(&id)?;
            }
        }
        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let Some(source) = self.state.instances.get(&source_id) else {
                continue;
            };
            let Some(host_id) = source.attached_to.clone().filter(|id| !id.is_empty()) else {
                continue;
            };
            if !self.in_play(source)
                || !self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.host_normal_damage_floor
                            .is_some_and(|floor| crate::model::js::truthy_number(floor.0))
                    })
                })
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = self.state.instances.get(&host_id) else {
                continue;
            };
            if !self.in_play(host) {
                continue;
            }
            let floor = self.normal_damage_floor(host)?;
            let turn = self.state.turn;
            let host = self.instance_mut(&host_id)?;
            if (host.normal_damage as f64) < floor {
                host.last_damage_turn = Some(turn);
                host.last_normal_damage_turn = Some(turn);
            }
            host.normal_damage = host.normal_damage.max(crate::engine::helpers::safe_integer(floor, "normalDamageFloor")?);
            self.check_neutralization_with(&host_id, None, true)?;
            let floor = crate::engine::helpers::safe_integer(self.normal_damage_floor(self.instance(&host_id)?)?, "normalDamageFloor")?;
            let host = self.instance_mut(&host_id)?;
            host.normal_damage = host.normal_damage.max(floor);
        }
        Ok(())
    }
}
