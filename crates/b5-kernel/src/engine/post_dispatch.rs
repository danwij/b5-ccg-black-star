//! The reconciles `executeCommandBody` runs around `dispatch`. Each is translated with its exact
//! entry conditions; the work behind a condition that only gameplay states meet returns
//! `Unsupported` until the gameplay spine translates it.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::active_factions,
};
use crate::model::{
    CardInstance, CardInstanceProvidedHostMarksState as ProvidedMarks, CharacterBehaviorRoundCharacter,
    EventApplicationContext, FactionState, Isa, MarkName, PublicCardMarks, TurnRuleKind, ZoneName,
    js::JsRecord,
};
use super::{blanking::unstuck_placeholder, helpers::{faction, literal}};
use serde_json::json;

/// The marks a record holds, present keys only, in TypeScript's key order for these records.
fn mark_entries(marks: &PublicCardMarks) -> Vec<(MarkName, i64)> {
    [
        (MarkName::Conspiracy, marks.conspiracy),
        (MarkName::Destiny, marks.destiny),
        (MarkName::Doom, marks.doom),
        (MarkName::Strife, marks.strife),
        (MarkName::Shadow, marks.shadow),
        (MarkName::Vorlon, marks.vorlon),
    ]
    .into_iter()
    .filter_map(|(mark, amount)| amount.map(|amount| (mark, amount)))
    .collect()
}

fn set_mark(marks: &mut PublicCardMarks, mark: MarkName, amount: i64) {
    let slot = match mark {
        MarkName::Conspiracy => &mut marks.conspiracy,
        MarkName::Destiny => &mut marks.destiny,
        MarkName::Doom => &mut marks.doom,
        MarkName::Strife => &mut marks.strife,
        MarkName::Shadow => &mut marks.shadow,
        MarkName::Vorlon => &mut marks.vorlon,
    };
    *slot = Some(amount);
}

fn no_marks() -> PublicCardMarks {
    PublicCardMarks { conspiracy: None, destiny: None, doom: None, strife: None, shadow: None, vorlon: None }
}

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
        for id in self.instance_ids() {
            let card = self.instance(&id)?;
            if self.in_play(card)
                && !card.face_down
                && !self.round_control_allowed(&card.controller_seat, card)?
                && !self
                    .state
                    .factions
                    .iter()
                    .any(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileRecoveryConstraints
    pub(crate) fn reconcile_recovery_constraints(&mut self) -> EngineResult<()> {
        for id in self.instance_ids() {
            let host = self.instance(&id)?;
            let row = host.zone;
            if host.medical_treatment.is_none() {
                continue;
            }
            self.settle_medical_treatment(&id)?;
            if self.instance(&id)?.zone != row {
                self.check_neutralization(&id)?;
            }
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
                self.move_zone(&source_id, ZoneName::Discard)?;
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
        if grant.mark != MarkName::Strife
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
    /// Marks an enhancement grants each eligible ambassador (virtual: counted from the record,
    /// never placed), or an aftermath its host, follow the source while it stays active.
    pub(crate) fn reconcile_provided_host_marks(&mut self) -> EngineResult<()> {
        for id in self.instance_ids() {
            let source = self.instance(&id)?;
            let behavior = self.behavior(source)?;
            let ambassador_policy = behavior.as_ref()
                .and_then(|b| b.enhancement.as_ref())
                .and_then(|e| e.ambassador_granted_marks.clone());
            let policy = behavior.as_ref()
                .and_then(|b| b.aftermath.as_ref())
                .and_then(|a| a.ongoing_host_marks.clone());
            if ambassador_policy.is_none()
                && source.provided_ambassador_marks.is_none()
                && policy.is_none()
                && source.provided_host_marks_state.is_none()
            {
                continue;
            }
            let active = self.in_play(source) && !self.host_text_blanked(source)?;
            if ambassador_policy.is_some() || source.provided_ambassador_marks.is_some() {
                let targets = if active && ambassador_policy.is_some() {
                    self.faction_enhancement_targets(source)?
                } else {
                    Vec::new()
                };
                let states = self.instance_mut(&id)?.provided_ambassador_marks.get_or_insert_with(JsRecord::new);
                let mut actors = targets.clone();
                for key in states.keys() {
                    if !actors.contains(key) {
                        actors.push(key.clone());
                    }
                }
                for actor in actors {
                    let host = self.state.factions.iter().find(|seat| seat.seat_id == actor)
                        .and_then(|seat| self.ambassador_card(seat))
                        .map(|card| card.id.clone());
                    let eligible = targets.contains(&actor);
                    self.reconcile_mark_provider(&id, ambassador_policy.as_ref(), host.as_deref(), eligible, Some(&actor))?;
                }
            }
            let source = self.instance(&id)?;
            if policy.is_some() || source.provided_host_marks_state.is_some() {
                let host = source.attached_to.as_deref()
                    .filter(|host| self.state.instances.contains_key(*host))
                    .map(str::to_owned);
                self.reconcile_mark_provider(&id, policy.as_ref(), host.as_deref(), active, None)?;
            }
        }
        Ok(())
    }

    /// The record a provider keeps: its host grant, or the grant to `ambassador`'s seat.
    fn provider_record(&self, source: &str, ambassador: Option<&str>) -> EngineResult<Option<ProvidedMarks>> {
        let card = self.instance(source)?;
        Ok(match ambassador {
            Some(seat) => card.provided_ambassador_marks.as_ref().and_then(|states| states.get(seat)).cloned(),
            None => card.provided_host_marks_state.as_deref().cloned(),
        })
    }

    fn save_provider_record(&mut self, source: &str, ambassador: Option<&str>, record: ProvidedMarks) -> EngineResult<()> {
        let card = self.instance_mut(source)?;
        match ambassador {
            Some(seat) => {
                card.provided_ambassador_marks.get_or_insert_with(JsRecord::new).insert(seat.to_owned(), record)
                    .map_err(|_| EngineError::Invariant("a seat ID used as an array index"))?;
            }
            None => card.provided_host_marks_state = Some(Box::new(record)),
        }
        Ok(())
    }

    // ts: Engine.reconcileMarkProvider
    /// `ambassador` names the seat of a virtual grant; `None` is the source's host grant.
    fn reconcile_mark_provider(
        &mut self,
        source_id: &str,
        policy: Option<&PublicCardMarks>,
        host_id: Option<&str>,
        eligible: bool,
        ambassador: Option<&str>,
    ) -> EngineResult<()> {
        let is_virtual = ambassador.is_some();
        let prior = self.provider_record(source_id, ambassador)?;
        let source = self.instance(source_id)?;
        let (generation, controller) = (source.entry_generation, source.controller_seat.clone());
        let same = prior.as_ref().is_none_or(|p| p.source_generation == generation);
        let host = host_id.and_then(|id| self.state.instances.get(id));
        let valid = policy.is_some()
            && eligible
            && host.is_some_and(|host| {
                !unstuck_placeholder(Some(host))
                    && self.in_play(host)
                    && prior.as_ref().is_none_or(|p| !same || p.host_id != host.id || p.host_generation == host.entry_generation)
            });
        let host = host.map(|host| (host.id.clone(), host.entry_generation, host.controller_seat.clone()));
        let mut prior_active = prior.as_ref().is_some_and(|p| p.active);
        if let Some(p) = prior.as_ref()
            && p.active
            && (!valid || !same || host.as_ref().is_none_or(|(id, generation, _)| *id != p.host_id || *generation != p.host_generation))
        {
            let mut record = p.clone();
            record.active = false;
            self.save_provider_record(source_id, ambassador, record)?;
            prior_active = false;
            let old = self.state.instances.get(&p.host_id);
            if !is_virtual && old.is_some_and(|old| self.in_play(old) && old.entry_generation == p.host_generation) {
                let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
                let context = self.context.conflict_reward_context_id.take();
                let mut result = Ok(());
                for (mark, amount) in mark_entries(&p.marks) {
                    if amount != 0 {
                        result = self.purge_mark(source_id, &json!({"op": "removeMark", "mark": mark, "amount": amount}), std::slice::from_ref(&p.host_id));
                        if result.is_err() {
                            break;
                        }
                    }
                }
                self.context.recording_event_effects = recording;
                self.context.conflict_reward_context_id = context;
                result?;
            }
        }
        let (Some(policy), Some((host_id, host_generation, host_controller))) = (policy, host) else {
            return Ok(());
        };
        if !valid || (prior_active && same) {
            return Ok(());
        }
        let mut record = ProvidedMarks {
            source_generation: generation,
            host_id: host_id.clone(),
            host_generation,
            active: !is_virtual,
            marks: no_marks(),
        };
        self.save_provider_record(source_id, ambassador, record.clone())?;
        let seat = faction(&self.state, &host_controller)?.clone();
        if is_virtual {
            let mut extras = Vec::new();
            for (mark, amount) in mark_entries(policy) {
                let host = self.instance(&host_id)?;
                if amount == 0 || !self.mark_compatible(&seat, mark)? || !self.mark_gain_allowed(host, mark)? {
                    continue;
                }
                self.unsung_route_guard(&host_id)?;
                let retained = amount;
                let extra = self.mark_gain_amount(host, mark, retained as f64)? - retained as f64;
                extras.push((mark, extra));
                set_mark(&mut record.marks, mark, retained);
                self.save_provider_record(source_id, ambassador, record.clone())?;
                self.aid_mark_gained(&host_controller, mark, retained)?;
            }
            record.active = true;
            self.save_provider_record(source_id, ambassador, record)?;
            for (mark, extra) in extras {
                if extra != 0.0 {
                    let op = literal(json!({"op": "addMark", "mark": mark, "amount": extra}))?;
                    self.apply_ops(&controller, source_id, &[op], std::slice::from_ref(&host_id))?;
                }
            }
            return Ok(());
        }
        let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
        let context = self.context.conflict_reward_context_id.take();
        let result = (|| -> EngineResult<()> {
            for (mark, amount) in mark_entries(policy) {
                let host = self.instance(&host_id)?;
                if amount == 0 || !self.mark_compatible(&seat, mark)? || !self.mark_gain_allowed(host, mark)? {
                    continue;
                }
                let op = literal(json!({"op": "addMark", "mark": mark, "amount": amount}))?;
                self.apply_ops(&controller, source_id, &[op], std::slice::from_ref(&host_id))?;
                // The addMark op stops at an Unsung Hero, so the whole amount is retained.
                set_mark(&mut record.marks, mark, amount);
                self.save_provider_record(source_id, ambassador, record.clone())?;
            }
            Ok(())
        })();
        self.context.recording_event_effects = recording;
        self.context.conflict_reward_context_id = context;
        result
    }

    /// `unsungRoute` diverts marks only with an Unsung Hero on the host: not translated here.
    fn unsung_route_guard(&self, host_id: &str) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(host_id)
                && self.continuity_kind(card)? == Some(crate::model::ContinuityCardPolicy::Unsung)
            {
                return Err(EngineError::Unsupported("reconcileMarkProvider: an Unsung Hero"));
            }
        }
        Ok(())
    }

    // ts: Engine.aidMarkGained
    fn aid_mark_gained(&mut self, controller: &str, mark: MarkName, amount: i64) -> EngineResult<()> {
        // ts: Engine.agendaRoundMarkGain
        if mark == MarkName::Doom && amount > 0 {
            self.agenda_round_seeds_occurrence(controller)?;
        }
        if amount <= 0 || !matches!(mark, MarkName::Shadow | MarkName::Vorlon) {
            return Ok(());
        }
        let rules: Vec<String> = self.active_turn_rules(TurnRuleKind::TemporaryAid).into_iter()
            .filter(|rule| rule.actor_seat.as_deref() == Some(controller))
            .map(|rule| rule.id.clone())
            .collect();
        for rule in self.state.turn_rules.iter_mut().flatten() {
            if rules.contains(&rule.id) {
                rule.aid_disabled = Some(true);
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileAttachedMarkPurges
    pub(crate) fn reconcile_attached_mark_purges(&mut self) -> EngineResult<()> {
        self.reconcile_isa_formation()?;
        self.observe_contextual_mark_gains()?;
        self.reconcile_provided_host_marks()?;
        for id in self.instance_ids() {
            let card = self.instance(&id)?;
            let Some(purged) = card.purged_attached_marks.as_deref() else { continue };
            let mut clamped = purged.clone();
            for (mark, amount) in mark_entries(purged) {
                let raw = self.attached_mark_total_raw(card, mark)?;
                let kept = (amount as f64).min(raw);
                if kept.fract() != 0.0 {
                    return Err(EngineError::Invariant("a fractional attached mark total"));
                }
                set_mark(&mut clamped, mark, super::helpers::safe_integer(kept, "a purged attached mark")?);
            }
            self.instance_mut(&id)?.purged_attached_marks = Some(Box::new(clamped));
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
            let ambassador = faction(&self.state, &seat_id)?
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
