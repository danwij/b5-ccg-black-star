//! The continuity-card reconcile every command runs (`reconcileContinuityCards`) with the
//! martial-law, reaction, politics and culture reconciles it calls, and the `stats.ts` continuity
//! reads behind them.

use super::{
    Engine,
    blanking::Reader,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, at, at_mut, faction, length_i64, safe_integer},
};
use crate::model::{MarkName, 
    Behavior, CardInstance, ConflictStateContinuityCompensationTarget, ConflictStateStatus,
    ContinuityCardPolicy, FactionState, FactionStateContinuityApplication, IdGeneration, JsNumber,
    JsRecord, TurnRuleKind, ZoneName,
    js,
};

/// `b?.agenda?.continuityPolicy ?? b?.fleet?.continuityPolicy ?? …`, the `stats.ts` order, which
/// differs from `Engine.continuityKind`'s.
fn printed_continuity_policy(behavior: &Behavior) -> Option<ContinuityCardPolicy> {
    behavior
        .agenda
        .as_ref()
        .and_then(|kind| kind.continuity_policy)
        .or_else(|| behavior.fleet.as_ref()?.continuity_policy)
        .or_else(|| behavior.conflict.as_ref()?.continuity_policy)
        .or_else(|| behavior.character.as_ref()?.continuity_policy)
        .or_else(|| behavior.enhancement.as_ref()?.continuity_policy)
        .or_else(|| behavior.aftermath.as_ref()?.continuity_policy)
        .or_else(|| behavior.group.as_ref()?.continuity_policy)
        .or_else(|| behavior.location.as_ref()?.continuity_policy)
        .or_else(|| behavior.event.as_ref()?.continuity_policy)
}

/// `(card.effectCounters ??= {})[key] = value`.
fn set_counter(card: &mut CardInstance, key: &str, value: i64) -> EngineResult<()> {
    card.effect_counters
        .get_or_insert_with(JsRecord::new)
        .insert(key.to_owned(), value)?;
    Ok(())
}

fn counter(card: &CardInstance, key: &str) -> Option<i64> {
    card.effect_counters.as_ref()?.get(key).copied()
}

impl<'a> Reader<'a> {
    // ts: continuityPolicy (stats.ts)
    pub(crate) fn continuity_policy(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<ContinuityCardPolicy>> {
        let Some(definition) = self.effective_catalog_definition(card)? else {
            return Ok(None);
        };
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(get_behavior(reference)?.and_then(|behavior| printed_continuity_policy(&behavior)))
    }

    // ts: continuityCards (stats.ts)
    /// Face-up, unblanked cards in play with this printed continuity policy.
    pub(crate) fn continuity_cards(
        &self,
        kind: ContinuityCardPolicy,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let mut cards = Vec::new();
        for card in self.active_stat_sources() {
            if matches!(
                card.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            ) && !card.face_down
                && self.continuity_policy(card)? == Some(kind)
                && !self.card_text_blanked(card)?
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: continuityMarksSuppressed (stats.ts)
    /// A neutralized card under an active Injury continuity card has no marks.
    pub(crate) fn continuity_marks_suppressed(&self, card: &'a CardInstance) -> EngineResult<bool> {
        if !card.neutralized {
            return Ok(false);
        }
        for source in self.effect_attachments(Some(&card.id))? {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !source.face_down
                && self.continuity_policy(source)? == Some(ContinuityCardPolicy::Injury)
                && !self.card_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

impl Engine {
    // ts: Engine.reconcileContinuityCards, after the last Injury stops suppressing marks.
    fn reconcile_released_injury_marks(&mut self, id: &str) -> EngineResult<()> {
        use crate::model::MarkName::{Shadow, Vorlon};

        for (mark, opposite) in [(Shadow, Vorlon), (Vorlon, Shadow)] {
            let card = self.instance(id)?;
            let actor = &card.controller_seat;
            let mut opposed = false;
            for other in super::helpers::controlled(&self.state.instances, actor) {
                if other.id != id && self.in_play(other) && self.mark_total(other, opposite)? > 0.0 {
                    opposed = true;
                    break;
                }
            }
            if opposed {
                let amount = self.raw_mark_total(card, mark)?;
                if amount > 0.0 && self.effect_source_applies(card, card, Some(actor), &[])? {
                    let amount = safe_integer(amount, "Injury suppressed marks")?;
                    self.purge_mark(id, &serde_json::json!({
                        "op": "removeMark", "mark": mark, "amount": amount,
                    }), &[id.to_owned()])?;
                }
            }
        }
        Ok(())
    }

    pub(crate) fn instance(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    fn instance_mut_by_id(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    fn continuity_source_ids(
        &self,
        kind: ContinuityCardPolicy,
        include_blanked: bool,
    ) -> EngineResult<Vec<String>> {
        Ok(self
            .continuity_sources(kind, include_blanked)?
            .into_iter()
            .map(|card| card.id.clone())
            .collect())
    }

    // ts: refreshContinuityApplications (stats.ts)
    /// Each seat's Balance allowance starts afresh each turn; its limit is the lowest effective
    /// influence rating among non-eliminated factions while Balance is active.
    pub(crate) fn refresh_continuity_applications(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let active = self.state.turn_rules.iter().flatten().any(|rule| {
            rule.kind == TurnRuleKind::Balance
                && rule.start_turn <= turn
                && rule.end_turn >= turn
                && action_active(&self.state, rule.card_action_id.as_deref())
        });
        let limit = if active {
            let ratings = self
                .state
                .factions
                .iter()
                .filter(|entry| !entry.eliminated)
                .map(|entry| self.reader().effective_influence_rating(entry))
                .collect::<EngineResult<Vec<_>>>()?;
            let limit = js::min_of(ratings);
            if !limit.is_finite() {
                // TypeScript stores Infinity (no active seat) in `limit`, which the i64 model cannot hold.
                return Err(EngineError::Invariant(
                    "effectiveInfluenceRating: a Balance limit without an active seat",
                ));
            }
            Some(safe_integer(limit, "Balance continuity limit")?)
        } else {
            None
        };
        for entry in &mut self.state.factions {
            let current = entry
                .continuity_application
                .as_ref()
                .is_some_and(|application| application.turn == turn);
            if !current {
                entry.continuity_application = Some(FactionStateContinuityApplication {
                    turn,
                    applied: 0,
                    limit: None,
                });
            }
            if let Some(application) = entry.continuity_application.as_mut() {
                application.limit = limit;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileMartialLaw
    /// Martial law lowers unrest by the military of the seat's martial-law fleets. Without a
    /// martial-law action or retained reduction there is nothing to do.
    pub(crate) fn reconcile_martial_law(&mut self) -> EngineResult<()> {
        let acting = self
            .state
            .source_actions
            .iter()
            .flatten()
            .any(|action| action.martial_law.is_some());
        if !acting
            && !self
                .state
                .factions
                .iter()
                .any(|seat| seat.martial_law_state.is_some())
        {
            return Ok(());
        }
        let seats: Vec<String> = self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect();
        for seat_id in seats {
            let mut military = 0.0;
            for card in super::helpers::controlled(&self.state.instances, &seat_id) {
                let definition = self.def(card)?;
                if definition.primary_type == crate::model::CardType::Fleet && self.martial_law_record(card, None)?.is_some() {
                    military += self.reader().current_ability(card, &definition, crate::model::AbilityName::Military)?;
                }
            }
            let desired = safe_integer((military / 7.0).floor(), "martial law")?;
            let seat = faction(&self.state, &seat_id)?;
            let previous = seat.martial_law_state.clone();
            if previous.as_ref().map_or(desired == 0, |previous| previous.desired == desired) {
                continue;
            }
            let before = seat.unrest;
            let base = before + previous.map_or(0, |previous| previous.applied);
            self.set_unrest(&seat_id, (base - desired) as f64, "", &seat_id)?;
            let seat = self.faction_mut(&seat_id)?;
            let unrest = seat.unrest;
            seat.martial_law_state = (desired != 0).then(|| crate::model::FactionStateMartialLawState {
                desired,
                applied: desired.min((base - unrest).max(0)),
            });
            self.record_unrest_change(&seat_id, unrest - before)?;
        }
        Ok(())
    }

    // ts: Engine.reactionThomasGrants
    pub(crate) fn reaction_thomas_grants(&mut self) -> EngineResult<()> {
        let sources: Vec<(String, i64, String)> = self.continuity_sources(ContinuityCardPolicy::Thomas, false)?
            .into_iter()
            .map(|source| (source.id.clone(), source.entry_generation, source.controller_seat.clone()))
            .collect();
        for (source_id, source_generation, seat) in sources {
            let hosts: Vec<String> = super::helpers::controlled(&self.state.instances, &seat)
                .map(|host| host.id.clone())
                .collect();
            for host_id in hosts {
                let host = self.instance(&host_id)?;
                let definition = self.def(host)?;
                if self.in_play(host)
                    && definition.primary_type == crate::model::CardType::Character
                    && self.loyal_to(host, Some("Neutral"))?
                    && self.is_teep(host)?
                    && self.reader().effective_printed_ability(host, &definition, crate::model::AbilityName::Psi)? <= 8.0
                    && self.mark_gain_allowed(host, MarkName::Strife)?
                {
                    let generation = host.entry_generation;
                    self.add_attack_mark(&host_id, serde_json::json!({
                        "id": format!("thomas:{source_id}:{source_generation}:{host_id}:{generation}"),
                        "mark": "strife",
                        "amount": 1,
                        "source": {"id": source_id, "generation": source_generation},
                        "thomas": true,
                    }))?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.reactionReconcile
    /// Thomas grants, the Nexus rating (per three destiny marks) and Master Plan's ambassador check.
    pub(crate) fn reaction_reconcile(&mut self) -> EngineResult<()> {
        self.reaction_thomas_grants()?;
        let mut nexus_by_seat: Vec<(String, i64)> = Vec::new();
        for card in self.continuity_sources(ContinuityCardPolicy::Nexus, false)? {
            if card.zone != ZoneName::Agenda {
                continue;
            }
            match nexus_by_seat
                .iter_mut()
                .find(|(seat, _)| *seat == card.controller_seat)
            {
                Some((_, count)) => *count += 1,
                None => nexus_by_seat.push((card.controller_seat.clone(), 1)),
            }
        }
        let mut ratings = Vec::with_capacity(self.state.factions.len());
        for seat in &self.state.factions {
            let active = nexus_by_seat
                .iter()
                .find(|(id, _)| *id == seat.seat_id)
                .map_or(0, |(_, count)| *count);
            ratings.push(if active != 0 {
                active as f64 * (self.faction_mark_total(seat, MarkName::Destiny)? / 3.0).floor()
            } else {
                0.0
            });
        }
        for (seat, desired) in self.state.factions.iter_mut().zip(ratings) {
            let before = seat.reaction_nexus_rating.map_or(0.0, |rating| rating.0);
            if desired != before {
                let floor = if seat.eliminated { 0.0 } else { 3.0 };
                let rating = (seat.influence_rating as f64 + desired - before).max(floor);
                seat.influence_rating = safe_integer(rating, "influenceRating")?;
                seat.reaction_nexus_rating = Some(JsNumber(desired));
            }
        }
        // ts: the Master Plan loop: discarded without a Conspiracy mark on its ambassador.
        let plans: Vec<(String, String)> = self
            .continuity_sources(ContinuityCardPolicy::MasterPlan, false)?
            .iter()
            .filter(|source| source.enhanced_faction_seat.as_deref().is_some_and(|seat| !seat.is_empty()))
            .map(|source| (source.id.clone(), source.controller_seat.clone()))
            .collect();
        for (source, controller) in plans {
            let held = match self.ambassador_card(faction(&self.state, &controller)?) {
                Some(ambassador) => self.mark_total(ambassador, MarkName::Conspiracy)? != 0.0,
                None => false,
            };
            if !held {
                self.remove_instance(&source, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.politicsSources
    /// Face-up, unblanked cards in play with this continuity kind.
    pub(crate) fn politics_sources(
        &self,
        kind: ContinuityCardPolicy,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && self.continuity_kind(card)? == Some(kind)
                && !self.host_text_blanked(card)?
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.politicsMaximumUnrest
    /// 5, less one per rival race at war with this race while it holds Path of Conquest, and one
    /// per active Pacification boost for it; at least 1.
    pub(crate) fn politics_maximum_unrest(&self, seat: &FactionState) -> EngineResult<i64> {
        let race = self.political_race(seat);
        let mut reduction = 0;
        let mut conquest = false;
        for card in self.politics_sources(ContinuityCardPolicy::PathConquest)? {
            if self.political_race(faction(&self.state, &card.controller_seat)?) == race {
                conquest = true;
                break;
            }
        }
        if conquest {
            let mut races: Vec<String> = Vec::new();
            for relation in &self.state.relations {
                if relation.kind != "war" {
                    continue;
                }
                let mut involved = false;
                for party in &relation.parties {
                    if self.political_race(faction(&self.state, party)?) == race {
                        involved = true;
                        break;
                    }
                }
                if !involved {
                    continue;
                }
                for party in &relation.parties {
                    if !active_factions(&self.state).any(|active| active.seat_id == *party) {
                        continue;
                    }
                    let other = self.political_race(faction(&self.state, party)?);
                    if other != race && !races.contains(&other) {
                        races.push(other);
                    }
                }
            }
            reduction += length_i64(races.len(), "legacy race count")?;
        }
        for action in self.state.source_actions.iter().flatten() {
            let Some(spec) = action
                .boost
                .as_ref()
                .and_then(|boost| boost.spec.pacification.as_ref())
            else {
                continue;
            };
            let Some(host) = self.state.instances.get(&action.source_id) else {
                continue;
            };
            if spec.race == race
                && host.entry_generation == action.generation
                && host.rotated
                && !host.neutralized
                && self.in_play(host)
                && action_active(&self.state, Some(&action.id))
                && action.boost_until_turn.unwrap_or(-1) >= self.state.turn
            {
                reduction += 1;
            }
        }
        Ok((5 - reduction).max(1))
    }

    // ts: Engine.politicsEndpointTension
    pub(super) fn politics_endpoint_tension(&self, seat_id: &str, endpoint: &str) -> EngineResult<i64> {
        let from = self.political_race(faction(&self.state, seat_id)?);
        let key = super::sponsor_costs::tension_key(&from, endpoint);
        Ok(self.state.tensions.get(&key).copied().unwrap_or(2))
    }

    // ts: Engine.politicsEndpointWar
    // ts: Engine.politicsMilitaryInitiated (the caller checked the Military type)
    /// TypeScript's declareWar reads `this.damageSourceId` for a civil war's unrest; no source is
    /// set while a conflict is initiated here, so none is passed.
    pub(crate) fn politics_military_initiated(&mut self, conflict_id: &str) -> EngineResult<()> {
        let sources: Vec<String> = self.politics_sources(ContinuityCardPolicy::TakingSides)?
            .into_iter().map(|card| card.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let (Some(host), Some(race)) = (
                source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)),
                source.politics_side_race.clone(),
            ) else {
                continue;
            };
            let actor = host.controller_seat.clone();
            let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id)
                .ok_or(EngineError::Invariant("politicsMilitaryInitiated: the conflict"))?;
            let mut targeted = false;
            for seat in active_factions(&self.state) {
                if self.political_race(seat) == race && self.conflict_targets_controller(conflict, &seat.seat_id)? {
                    targeted = true;
                    break;
                }
            }
            if !targeted || actor == conflict.initiator_seat {
                continue;
            }
            let initiator = conflict.initiator_seat.clone();
            let options = vec![
                serde_json::json!({"id": "decline", "label": "Do not raise tension"}),
                serde_json::json!({"id": "raise", "label": "Raise tension toward the initiator"}),
            ];
            let answer = self.continuity_rule_decision(
                &actor, &source_id, "taking-sides-trigger", vec![serde_json::json!(conflict_id)], options, false,
            )?;
            if answer.as_deref() != Some("raise") {
                continue;
            }
            let from = self.political_race(faction(&self.state, &actor)?);
            let to = self.political_race(faction(&self.state, &initiator)?);
            let key = super::sponsor_costs::tension_key(&from, &to);
            let before = self.state.tensions.get(&key).copied().unwrap_or(2);
            self.set_tension(&key, before as f64 + 1.0, Some(&actor))?;
            let after = self.state.tensions.get(&key).copied().unwrap_or(before);
            self.record_tension_change(&key, (after - before) as f64)?;
            if before >= 5 && !self.politics_endpoint_war(&actor, &to)? {
                let options = vec![
                    serde_json::json!({"id": "decline", "label": "Remain at peace"}),
                    serde_json::json!({"id": "war", "label": "Declare war immediately"}),
                ];
                let war = self.continuity_rule_decision(
                    &actor, &source_id, "taking-sides-war", vec![serde_json::json!(conflict_id)], options, false,
                )?;
                if war.as_deref() == Some("war") {
                    self.declare_own_war(&actor, &initiator, "")?;
                }
            }
        }
        Ok(())
    }

    pub(super) fn politics_endpoint_war(&self, seat_id: &str, endpoint: &str) -> EngineResult<bool> {
        for enemy in self.war_enemy_seats(seat_id) {
            if self.political_race(faction(&self.state, enemy)?) == endpoint {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.politicsReconcile
    pub(crate) fn politics_reconcile(&mut self) -> EngineResult<()> {
        let mut discard = Vec::new();
        for source in self.politics_sources(ContinuityCardPolicy::TakingSides)? {
            let seat = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                .map(|host| host.controller_seat.as_str());
            let keep = match (seat, source.politics_side_race.as_deref().filter(|race| !race.is_empty())) {
                (Some(seat), Some(race)) => {
                    self.politics_endpoint_tension(seat, race)? < 4
                        && !self.politics_endpoint_war(seat, race)?
                }
                _ => false,
            };
            if !keep {
                discard.push(source.id.clone());
            }
        }
        for id in discard {
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        let seats: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        for seat_id in seats {
            let seat = faction(&self.state, &seat_id)?;
            let maximum = self.politics_maximum_unrest(seat)?;
            if seat.unrest > maximum {
                self.set_unrest(&seat_id, maximum as f64, "", &seat_id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileCultureUnrestFloors
    /// Each active Culture card enhancing a race raises that race's unrest floor (at most 5).
    pub(crate) fn reconcile_culture_unrest_floors(&mut self) -> EngineResult<()> {
        let mut culture_by_race: Vec<(String, i64)> = Vec::new();
        for source in self
            .reader()
            .continuity_cards(ContinuityCardPolicy::Culture)?
        {
            let Some(race) = self
                .state
                .factions
                .iter()
                .find(|seat| Some(seat.seat_id.as_str()) == source.enhanced_faction_seat.as_deref())
                .map(|seat| seat.race.clone())
            else {
                continue;
            };
            match culture_by_race.iter_mut().find(|(known, _)| *known == race) {
                Some((_, count)) => *count += 1,
                None => culture_by_race.push((race, 1)),
            }
        }
        for seat in &mut self.state.factions {
            let count = culture_by_race
                .iter()
                .find(|(race, _)| *race == seat.race)
                .map_or(0, |(_, count)| *count);
            if count != 0 {
                let floor = (1 + count).min(5);
                if seat.unrest < floor {
                    seat.unrest = floor;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.continuityEntry
    /// The counters a continuity card starts with when it is first seen face up.
    pub(crate) fn continuity_entry(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let kind = self.continuity_kind(card)?;
        if kind == Some(ContinuityCardPolicy::Inertia) {
            let agendas: Vec<String> = self
                .state
                .instances
                .values()
                .filter(|agenda| agenda.zone == ZoneName::Agenda && !agenda.face_down)
                .map(|agenda| agenda.id.clone())
                .collect();
            for agenda in agendas {
                let agenda = self.instance_mut_by_id(&agenda)?;
                let generation = agenda.entry_generation;
                set_counter(agenda, "inertiaObserved", generation)?;
            }
        }
        let card = self.instance(id)?;
        if card.zone == ZoneName::Agenda && !card.face_down {
            let sources: Vec<IdGeneration> = self
                .continuity_sources(ContinuityCardPolicy::Inertia, false)?
                .into_iter()
                .map(|source| IdGeneration {
                    id: source.id.clone(),
                    generation: source.entry_generation,
                })
                .collect();
            let turn = self.state.turn;
            let card = self.instance_mut_by_id(id)?;
            let generation = card.entry_generation;
            set_counter(card, "inertiaObserved", generation)?;
            if !sources.is_empty() {
                card.continuity_inertia = Some(Box::new(crate::model::CardInstanceContinuityInertia {
                    generation: JsNumber(generation as f64),
                    limit: JsNumber(1.0),
                    ready_turn: JsNumber(turn as f64),
                    sources,
                }));
            }
        }
        if kind == Some(ContinuityCardPolicy::Heavy) {
            let war = i64::from(self.state.shadow_war);
            set_counter(self.instance_mut_by_id(id)?, "heavyWar", war)?;
        }
        if kind == Some(ContinuityCardPolicy::Observers) {
            let card = self.instance_mut_by_id(id)?;
            if let Some(target) = card
                .continuity_observer_target
                .as_ref()
                .filter(|t| t.agreed)
            {
                card.enhanced_faction_seat = Some(target.seat.clone());
                card.continuity_observer_target = None;
            }
        }
        if kind == Some(ContinuityCardPolicy::Government) {
            let keys: Vec<String> = self
                .state
                .conflicts
                .iter()
                .map(|conflict| format!("government:{}", conflict.id))
                .collect();
            let card = self.instance_mut_by_id(id)?;
            for key in keys {
                set_counter(card, &key, 1)?;
            }
        }
        if kind == Some(ContinuityCardPolicy::Legacy) {
            let controller = self.instance(id)?.controller_seat.clone();
            let plays = self
                .state
                .aftermath_plays
                .iter()
                .filter(|play| play.player_seat == controller)
                .count();
            let plays = length_i64(plays, "aftermath play count")?;
            set_counter(self.instance_mut_by_id(id)?, "legacyObserved", plays)?;
        }
        Ok(())
    }

    // ts: Engine.reconcileContinuityCards
    pub(crate) fn reconcile_continuity_cards(&mut self) -> EngineResult<()> {
        self.reconcile_martial_law()?;
        self.reaction_reconcile()?;
        self.politics_reconcile()?;
        let presidents: Vec<String> = self
            .continuity_sources(ContinuityCardPolicy::IsaPresident, false)?
            .iter()
            .map(|source| source.id.clone())
            .collect();
        for id in presidents {
            let source = self.instance(&id)?;
            let Some(host_id) = source.attached_to.as_deref().filter(|id| !id.is_empty()) else {
                continue;
            };
            let controller = self
                .state
                .instances
                .get(host_id)
                .map_or("", |host| host.controller_seat.as_str());
            if !self
                .active_isa_members()
                .iter()
                .any(|seat| seat == controller)
            {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        let cyborgs: Vec<String> = self
            .continuity_sources(ContinuityCardPolicy::Cyborg, false)?
            .iter()
            .map(|source| source.id.clone())
            .collect();
        for id in cyborgs {
            let host = self
                .instance(&id)?
                .attached_to
                .clone()
                .and_then(|host| self.state.instances.get(&host))
                .filter(|host| self.in_play(host) && host.neutralized)
                .map(|host| host.id.clone());
            if let Some(host) = host {
                self.remove_instance(&host, ZoneName::Removed)?;
            }
        }
        self.refresh_continuity_applications()?;
        for index in 0..self.state.conflicts.len() {
            let conflict = at(
                &self.state.conflicts,
                index,
                "continuity compensation conflict",
            )?;
            let compensation = get_behavior(Some(&conflict.behavior_id))?.is_some_and(|behavior| {
                behavior
                    .conflict
                    .as_ref()
                    .and_then(|conflict| conflict.continuity_policy)
                    == Some(ContinuityCardPolicy::Compensation)
            });
            if !compensation || conflict.continuity_compensation_target.is_some() {
                continue;
            }
            let Some(target) = self
                .state
                .instances
                .get(conflict.target_card_id.as_deref().unwrap_or_default())
            else {
                continue;
            };
            let entry = ConflictStateContinuityCompensationTarget {
                id: target.id.clone(),
                generation: target.entry_generation,
                seat: target.controller_seat.clone(),
                identity_key: self.def(target)?.identity_key.clone(),
            };
            at_mut(
                &mut self.state.conflicts,
                index,
                "continuity compensation conflict",
            )?
            .continuity_compensation_target = Some(entry);
        }
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in &ids {
            let card = self.instance(id)?;
            if card.zone == ZoneName::Agenda
                && !card.face_down
                && counter(card, "inertiaObserved") != Some(card.entry_generation)
            {
                self.continuity_entry(id)?;
            }
            let card = self.instance(id)?;
            let covered = self.reader().continuity_marks_suppressed(card)?;
            if card.continuity_injury_covered == Some(true) && !covered && self.in_play(card) {
                let mut next = self.clone();
                next.reconcile_released_injury_marks(id)?;
                *self = next;
            }
            // `covered || undefined`: false leaves no key.
            self.instance_mut_by_id(id)?.continuity_injury_covered = covered.then_some(true);
            let card = self.instance(id)?;
            let kind = self.continuity_kind(card)?;
            if kind == Some(ContinuityCardPolicy::Injury)
                && self.in_play(card)
                && card
                    .attached_to
                    .as_deref()
                    .filter(|host| !host.is_empty())
                    .is_some_and(|host| {
                        !self
                            .state
                            .instances
                            .get(host)
                            .is_some_and(|host| host.neutralized)
                    })
            {
                self.remove_instance(id, ZoneName::Discard)?;
            }
            let card = self.instance(id)?;
            let kind = self.continuity_kind(card)?;
            if kind == Some(ContinuityCardPolicy::Heavy) && self.in_play(card) {
                let was = counter(card, "heavyWar");
                if was == Some(0) && self.state.shadow_war && !self.host_text_blanked(card)? {
                    self.context.continuity_discard_heavy = true;
                    let removed = self.remove_instance(id, ZoneName::Discard);
                    self.context.continuity_discard_heavy = false;
                    removed?;
                }
                let war = i64::from(self.state.shadow_war);
                set_counter(self.instance_mut_by_id(id)?, "heavyWar", war)?;
            }
        }
        self.reconcile_culture_unrest_floors()?;
        for source in self.continuity_source_ids(ContinuityCardPolicy::Government, true)? {
            let mut index = 0;
            while let Some(conflict) = self.state.conflicts.get(index) {
                index += 1;
                let key = format!("government:{}", conflict.id);
                let counted =
                    counter(self.instance(&source)?, &key).is_some_and(|count| count != 0);
                if conflict.status != ConflictStateStatus::Initiated || counted {
                    continue;
                }
                set_counter(self.instance_mut_by_id(&source)?, &key, 1)?;
                let card = self.instance(&source)?;
                let actor = match self.faction_enhancement_targets(card)?.into_iter().next() {
                    Some(seat) => seat,
                    None => card.controller_seat.clone(),
                };
                let conflict = at(&self.state.conflicts, index - 1, "a government conflict")?;
                let mut fleet = false;
                for controlled in self.state.instances.values() {
                    if controlled.controller_seat == actor && self.in_play(controlled)
                        && self.def(controlled)?.primary_type == crate::model::CardType::Fleet
                    {
                        fleet = true;
                        break;
                    }
                }
                if !conflict.war || !self.conflict_targets_controller(conflict, &actor)?
                    || self.host_text_blanked(self.instance(&source)?)? || faction(&self.state, &actor)?.unrest > 2 || fleet
                {
                    continue;
                }
                let candidates = self.continuity_search_candidates(&actor, &source, "government")?;
                if let Some(card) = self.deck(&actor).into_iter().find(|id| candidates.contains(id)) {
                    self.enter_play_by(&card, ZoneName::Support, &actor, &actor, super::entry::EntryMethod::PutIntoPlay)?;
                    let turn = self.state.turn;
                    let card = self.instance_mut_by_id(&card)?;
                    card.continuity_return = Some(Box::new(crate::model::CardInstanceContinuityReturn {
                        generation: JsNumber(card.entry_generation as f64),
                        turn: JsNumber(turn as f64),
                        kind: crate::model::CardInstanceContinuityReturnKind::Government,
                    }));
                }
                self.shuffle_owned_deck(&actor, "government-aid")?;
            }
        }
        for source in self.continuity_source_ids(ContinuityCardPolicy::Legacy, true)? {
            let card = self.instance(&source)?;
            let count = self
                .state
                .aftermath_plays
                .iter()
                .filter(|play| play.player_seat == card.controller_seat)
                .count();
            let count = length_i64(count, "aftermath play count")?;
            let old = counter(card, "legacyObserved").unwrap_or(count);
            set_counter(self.instance_mut_by_id(&source)?, "legacyObserved", count)?;
            let card = self.instance(&source)?;
            if self.host_text_blanked(card)? {
                continue;
            }
            let controller = card.controller_seat.clone();
            for n in old..count {
                if faction(&self.state, &controller)?.applied_influence > 0 {
                    let options = vec![serde_json::json!({"id": "decline", "label": "Do not restore influence"}),
                        serde_json::json!({"id": "restore", "label": "Restore 1 applied influence"})];
                    let parts = vec![serde_json::json!(n), serde_json::json!(self.state.turn)];
                    let result = self.continuity_rule_decision(&controller, &source, "legacy-restore", parts, options, false)?;
                    if result.as_deref() == Some("restore") {
                        let op = super::helpers::literal(serde_json::json!({"op": "restoreAppliedInfluence", "amount": 1}))?;
                        self.apply_ops(&controller, &source, &[op], &[])?;
                    }
                }
            }
        }
        Ok(())
    }
}
