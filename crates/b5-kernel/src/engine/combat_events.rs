//! Combat events, tension and war, and neutralization by effect (gameplay spine, milestone 36).
//! A guard may refuse more than TypeScript would act on, never less.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal, safe_integer},
    sponsor_costs::tension_key,
    stat_reads::{led_fleet_ids, unique_strings},
};
use crate::model::{
    ActWarOrRamming, AttackHistory, CardType, ContinuityCardPolicy, DirectedChangeRecord,
    EffectOp, MarkName, OngoingCardPolicy, Relations, RelationsTreaty,
    TurnRuleKind, VoluntaryOrMandatoryOrReversal, ZoneName, js,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn first(targets: &[String]) -> &str {
    targets.first().map(String::as_str).unwrap_or_default()
}

impl Engine {
    // ts: Engine.combatEventAttacks
    /// Completed attacks on the actor's fleets that an act-of-war or a ramming event answers.
    pub(crate) fn combat_event_attacks(
        &self,
        actor: &str,
        kind: ActWarOrRamming,
        target_id: Option<&str>,
    ) -> EngineResult<Vec<&AttackHistory>> {
        let seat = faction(&self.state, actor)?;
        let since = seat
            .last_substantive_sequence
            .max(seat.last_pass_sequence.unwrap_or(-1));
        let target_id = target_id.filter(|id| !id.is_empty());
        let target_seat = target_id.map(|id| self.target_seat(&[id], actor));
        Ok(self
            .state
            .attack_history
            .iter()
            .flatten()
            .filter(|attack| {
                if !attack.completed
                    || attack.target_seat != actor
                    || attack.target_type.as_deref() != Some("fleet")
                {
                    return false;
                }
                if kind == ActWarOrRamming::ActWar {
                    return attack.sequence > since
                        && attack.attacker_seat.as_deref() != Some(actor)
                        && target_seat
                            .as_ref()
                            .is_none_or(|seat| attack.attacker_seat.as_ref() == Some(seat));
                }
                let current = |id: &str, generation: i64| {
                    self.state
                        .instances
                        .get(id)
                        .filter(|card| card.entry_generation == generation && self.in_play(card))
                };
                attack.neutralized == Some(true)
                    && current(&attack.target_id, attack.target_generation)
                        .is_some_and(|victim| victim.neutralized)
                    && current(&attack.attacker_id, attack.attacker_generation).is_some()
                    && target_id.is_none_or(|id| attack.target_id == id)
            })
            .collect())
    }

    // ts: the combatHistoryEvent op of Engine.applyApplicableOps
    pub(crate) fn apply_combat_history_event(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind: ActWarOrRamming = literal(op.get("kind").cloned().unwrap_or_default())?;
        let attacks = self.combat_event_attacks(actor, kind, Some(first(targets)))?;
        if attacks.is_empty() {
            return rejected("No eligible fleet attack remains.");
        }
        if kind == ActWarOrRamming::ActWar {
            let seat = self.target_seat(&[first(targets)], actor);
            self.raise_tension_toward(actor, &seat, 1.0, source_id)?;
            if self.tension_toward_seat(actor, &seat)? == 5.0 {
                let war: EffectOp = literal(json!({ "op": "declareWarState" }))?;
                self.apply_ops(actor, source_id, &[war], &[format!("seat:{seat}")])?;
            }
            return Ok(());
        }
        let selected = self.instance(source_id)?.selected_attack_id.as_deref();
        let Some(attack) = attacks.iter().find(|a| Some(a.id.as_str()) == selected) else {
            return rejected("Choose a current attack occurrence.");
        };
        let (victim, attacker) = (attack.target_id.clone(), attack.attacker_id.clone());
        let damage: EffectOp = literal(json!({
            "op": "dealDamage",
            "amount": safe_integer(self.repair_base_military(&victim)?, "a ramming's damage")?,
            "attack": false,
        }))?;
        self.apply_ops(actor, source_id, &[damage], &[attacker])
    }

    /// `setTension` on the actor's race toward `seat`'s, with `recordTensionChange`, as the
    /// combat events raise it.
    pub(crate) fn raise_tension_toward(
        &mut self,
        actor: &str,
        seat: &str,
        by: f64,
        source_id: &str,
    ) -> EngineResult<()> {
        let key = tension_key(
            &self.political_race(faction(&self.state, actor)?),
            &self.political_race(faction(&self.state, seat)?),
        );
        let before = self.tension_toward_seat(actor, seat)?;
        let causer = self.instance(source_id)?.controller_seat.clone();
        let after = self.set_tension(&key, before + by, Some(&causer))?;
        self.record_tension_change(&key, after as f64 - before)
    }

    // ts: Engine.setTension
    /// `causer` is the seat given, or else the controller of the effect's source.
    pub(crate) fn set_tension(
        &mut self,
        key: &str,
        proposed: f64,
        causer: Option<&str>,
    ) -> EngineResult<i64> {
        let proposed = if self
            .state
            .babylon_destroyed_count
            .is_some_and(|count| js::truthy_number(count.0))
        {
            proposed.max(2.0)
        } else {
            proposed
        };
        let before = self.state.tensions.get(key).copied().unwrap_or(2) as f64;
        let (from, to) = key
            .split_once("->")
            .ok_or(EngineError::Invariant("a tension key"))?;
        self.politics_tension_overflow(from, to, proposed)?;
        let causer = causer.map(str::to_owned).or_else(|| {
            let origin = self.state.instances.get(self.damage_source_id()?)?;
            Some(origin.controller_seat.clone())
        });
        let raises_by_causer = match causer.as_deref() {
            Some(causer) => {
                let causer = faction(&self.state, causer)?;
                let causer_race = self.political_race(causer);
                let distinct = match self.state.factions.iter().find(|f| f.faction_id == to) {
                    Some(destination) => self.political_race(destination) != causer_race,
                    None => to != causer_race,
                };
                distinct && (from == causer_race || from == causer.faction_id)
            }
            None => false,
        };
        if proposed > before && raises_by_causer && let Some(causer) = causer {
            // ts: Engine.pressureSources("tensionDiscard")
            let mut sources = Vec::new();
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && self.behavior(source)?.is_some_and(|b| {
                        b.enhancement
                            .as_ref()
                            .is_some_and(|e| e.tension_discard == Some(true))
                    })
                    && !self.host_text_blanked(source)?
                {
                    sources.push(source.id.clone());
                }
            }
            if !sources.is_empty() {
                let queue = self.state.tension_discards.get_or_insert_with(Vec::new);
                for source_id in sources {
                    queue.push(crate::model::JupharDraws { actor: causer.clone(), source_id });
                }
            }
        }
        let after = safe_integer(self.preview_tension(key, proposed)?, "setTension")?;
        self.state
            .tensions
            .insert(key.to_owned(), after)
            .map_err(|_| EngineError::Invariant("a tension key"))?;
        self.reconcile_air_tensions()?;
        self.expire_diplomatic_states()?;
        self.reconcile_defense_treaties()?;
        Ok(after)
    }

    // ts: Engine.previewTension
    pub(super) fn preview_tension(&self, key: &str, proposed: f64) -> EngineResult<f64> {
        let before = self.state.tensions.get(key).copied().unwrap_or(2) as f64;
        let (origin, target) = key
            .split_once("->")
            .ok_or(EngineError::Invariant("a tension key"))?;
        let race_of = |id: &str| {
            self.state
                .factions
                .iter()
                .find(|seat| seat.faction_id == id)
                .map_or_else(|| id.to_owned(), |seat| seat.race.clone())
        };
        let (from_race, race) = (race_of(origin), race_of(target));
        let averted = proposed > before
            && self
                .active_turn_rules(TurnRuleKind::AvertTension)
                .iter()
                .any(|rule| {
                    rule.race.as_deref() == Some(race.as_str())
                        && rule
                            .from_race
                            .as_deref()
                            .is_none_or(|from| from.is_empty() || from == from_race)
                });
        let after = if averted {
            before
        } else {
            proposed.clamp(1.0, 5.0)
        };
        if after <= before {
            return Ok(after);
        }
        let mut capped = after;
        for source in self.state.instances.values() {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            if let Some(cap) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref()?.tension_cap.clone())
                && cap.from == from_race
                && cap.toward == race
            {
                capped = capped.min(cap.max.0);
            }
        }
        Ok(capped.max(before))
    }

    // ts: Engine.recordTensionChange
    pub(super) fn record_tension_change(&mut self, key: &str, amount: f64) -> EngineResult<()> {
        if amount == 0.0 {
            return Ok(());
        }
        let amount = safe_integer(amount, "recordTensionChange")?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let record: DirectedChangeRecord = literal(json!({
            "id": format!("chg-{serial}"),
            "kind": "tension",
            "turn": self.state.turn,
            "before": self.state.tensions.get(key).copied().unwrap_or(2) - amount,
            "tensionKey": key,
            "amount": amount,
            "sequence": self.state.sequence,
            "reversed": false,
        }))?;
        self.state.change_log.push(record);
        Ok(())
    }

    // ts: Engine.reconcileAirTensions
    pub(crate) fn reconcile_air_tensions(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        self.with_discard_batch(|engine| {
            for id in &ids {
                let source = engine.instance(id)?;
                let Some(partner) = source.designated_player.as_deref() else {
                    continue;
                };
                if engine.in_play(source)
                    && engine.behavior(source)?.is_some_and(|b| {
                        b.enhancement
                            .as_ref()
                            .is_some_and(|e| e.something_in_air == Some(true))
                    })
                    && !engine.host_text_blanked(source)?
                    && partner.generation == source.entry_generation
                    && (engine.tension_toward_seat(&source.controller_seat, &partner.seat_id)? > 3.0
                        || engine
                            .tension_toward_seat(&partner.seat_id, &source.controller_seat)?
                            > 3.0)
                {
                    engine.remove_instance(id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })
    }

    // ts: Engine.politicsTensionOverflow
    /// Path of Conquest: a tension pushed above 5 is a war.
    fn politics_tension_overflow(&mut self, from: &str, to: &str, proposed: f64) -> EngineResult<()> {
        if proposed <= 5.0 {
            return Ok(());
        }
        let mut conqueror = None;
        for source in self.politics_sources(ContinuityCardPolicy::PathConquest)? {
            if self.political_race(faction(&self.state, &source.controller_seat)?) == from {
                conqueror = Some(source.controller_seat.clone());
                break;
            }
        }
        let target = active_factions(&self.state)
            .find(|seat| self.political_race(seat) == to)
            .map(|seat| seat.seat_id.clone());
        if let (Some(conqueror), Some(target)) = (conqueror, target)
            && !self.politics_endpoint_war(&conqueror, to)?
        {
            let source = self.damage_source_id().unwrap_or("").to_owned();
            self.declare_forced_war(&conqueror, &target, &conqueror, &source)?;
        }
        Ok(())
    }

    // ts: Engine.expireDiplomaticStates
    fn expire_diplomatic_states(&mut self) -> EngineResult<()> {
        let tense = |from: &str, to: &str| {
            self.state
                .tensions
                .get(&tension_key(from, to))
                .copied()
                .unwrap_or(2)
                >= 4
        };
        let mut removed = Vec::new();
        for relation in &self.state.relations {
            let expired = match (relation.kind.as_str(), relation.treaty.as_ref()) {
                ("non-aggression", Some(treaty)) => {
                    // ts: `const [left, right] = treaty.races`; a treaty always carries its two races.
                    let [left, right] = treaty.races.as_slice() else {
                        return Err(EngineError::Invariant("expireDiplomaticStates: a treaty without two races"));
                    };
                    tense(left, right) || tense(right, left)
                }
                ("officer-exchange", _) => match relation.parties.as_slice() {
                    [a, b] => {
                        self.tension_toward_seat(a, b)? >= 5.0
                            || self.tension_toward_seat(b, a)? >= 5.0
                    }
                    _ => false,
                },
                _ => false,
            };
            if expired {
                removed.push(relation.clone());
            }
        }
        for relation in &removed {
            if relation.kind == "officer-exchange" {
                self.release_exchange_leaders(&relation.parties)?;
            }
        }
        self.state
            .relations
            .retain(|relation| removed.iter().all(|gone| gone.id != relation.id));
        Ok(())
    }

    // ts: Engine.releaseExchangeLeaders
    fn release_exchange_leaders(&mut self, parties: &[String]) -> EngineResult<()> {
        let mut changes = Vec::new();
        for card in self.state.instances.values() {
            if !parties.contains(&card.controller_seat) {
                continue;
            }
            let ids: Vec<&String> = card
                .leader_of
                .iter()
                .chain(card.additional_leader_of.iter().flatten())
                .filter(|id| !id.is_empty())
                .collect();
            let kept: Vec<String> = ids
                .iter()
                .filter(|id| {
                    self.state.instances.get(**id).is_none_or(|fleet| {
                        fleet.controller_seat == card.controller_seat
                            || !parties.contains(&fleet.controller_seat)
                    })
                })
                .map(|id| (*id).clone())
                .collect();
            if kept.len() != ids.len() {
                changes.push((card.id.clone(), kept));
            }
        }
        for (id, kept) in changes {
            let card = self.instance_mut(&id)?;
            let mut kept = kept.into_iter();
            card.leader_of = kept.next();
            let rest: Vec<String> = kept.collect();
            card.additional_leader_of = (!rest.is_empty()).then_some(rest);
        }
        Ok(())
    }

    // ts: the declareWarState op of Engine.applyApplicableOps
    pub(crate) fn declare_war_state(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let target = self.target_seat(&[first(targets)], actor);
        let source = self.instance(source_id)?;
        let reference = self
            .def(source)?
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .cloned();
        if reference.as_deref() == Some("event.declaration-of-war")
            && self
                .ongoing_sources(OngoingCardPolicy::Manifest)?
                .iter()
                .any(|card| card.controller_seat == actor)
        {
            let a = self.political_race(faction(&self.state, actor)?);
            let z = self.political_race(faction(&self.state, &target)?);
            for key in [tension_key(&a, &z), tension_key(&z, &a)] {
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_tension(&key, 5.0, Some(actor))?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.record_tension_change(&key, (after - before) as f64)?;
            }
        }
        self.declare_own_war(actor, &target, source_id)
    }

    // ts: Engine.declareWar with the cause "self", and Engine.addRelation for a war
    /// `source_id` is the effect's source (ts: damageSourceId), which a civil war's unrest reads.
    pub(crate) fn declare_own_war(&mut self, from: &str, to: &str, source_id: &str) -> EngineResult<()> {
        for (a, b) in self.race_war_pairs(from, to)? {
            let responsible = self.monitored_responsible_actor(&a, None);
            self.declare_war_as(&a, &b, source_id, responsible, VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        let responsible = self.monitored_responsible_actor(from, None);
        self.declare_war_as(from, to, source_id, responsible, VoluntaryOrMandatoryOrReversal::Voluntary)
    }

    // ts: Engine.declareWar, the pairs before the named one
    /// R1 p. 29; R2:p12:e3: a war between races includes every faction of both, unless a race is in Civil War.
    /// The other pairs not yet at war; the caller declares them, then the named pair last.
    pub(crate) fn race_war_pairs(&self, from: &str, to: &str) -> EngineResult<Vec<(String, String)>> {
        let left = self.political_race(faction(&self.state, from)?);
        let right = self.political_race(faction(&self.state, to)?);
        let mut pairs = Vec::new();
        if left == right {
            return Ok(pairs);
        }
        for a in self.civic_members(&left) {
            for b in self.civic_members(&right) {
                let at_war = self.state.relations.iter().any(|relation| {
                    relation.kind == "war" && relation.parties.contains(&a) && relation.parties.contains(&b)
                });
                if (a != from || b != to) && !at_war {
                    pairs.push((a.clone(), b));
                }
            }
        }
        Ok(pairs)
    }

    /// `actor` and `origin` are the `semantic` argument: who answers to a monitored agreement.
    fn declare_war_as(
        &mut self,
        from: &str,
        to: &str,
        source_id: &str,
        actor: String,
        origin: VoluntaryOrMandatoryOrReversal,
    ) -> EngineResult<()> {
        let parties = [from.to_owned(), to.to_owned()];
        let mut ended = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "free-trade"
                && self.reader().diplomatic_state_active(relation)
                && parties.iter().all(|seat| relation.parties.contains(seat))
            {
                ended.push(relation.id.clone());
            }
        }
        self.state
            .relations
            .retain(|relation| !ended.contains(&relation.id));
        self.add_attributed_war(from, to, from, source_id, actor, origin)?;
        let race = faction(&self.state, from)?.race.clone();
        if self.state.isa.exists
            && self.state.isa.members.iter().any(|seat| seat == from)
            && self.state.isa.members.iter().any(|seat| seat == to)
        {
            self.expel_isa_race(&race);
            let name = self.name(from);
            self.log(
                "public",
                &format!("{name} is expelled from the ISA for starting a prohibited war."),
                None,
            )?;
        }
        let (from, to) = (self.name(from), self.name(to));
        self.log("public", &format!("{from} is at war with {to} (self)."), None)
    }

    // ts: Engine.civicWar, forced wars declared by Agitation
    pub(super) fn begin_agitation_war(&mut self, actor: &str, a: &str, b: &str) -> EngineResult<()> {
        let members = |endpoint: &str| active_factions(&self.state).filter(|seat| self.political_race(seat) == endpoint)
            .map(|seat| seat.seat_id.clone()).collect::<Vec<_>>();
        let left = members(a);
        let right = members(b);
        let both_isa = self.state.isa.exists
            && left.iter().any(|seat| self.state.isa.members.contains(seat))
            && right.iter().any(|seat| self.state.isa.members.contains(seat));
        let before: Vec<String> = self.state.relations.iter().map(|relation| relation.id.clone()).collect();
        for from in &left {
            for to in &right {
                if self.state.relations.iter().any(|r| r.kind == "war" && r.parties.contains(from) && r.parties.contains(to)) {
                    continue;
                }
                self.declare_forced_war(from, to, actor, "")?;
            }
        }
        let created: Vec<String> = self.state.relations.iter().filter(|relation| !before.contains(&relation.id))
            .map(|relation| relation.id.clone()).collect();
        if !created.is_empty() && both_isa && self.state.isa.members.iter().any(|seat| seat == actor) {
            let faction = faction(&self.state, actor)?;
            let endpoint = self.political_race(faction);
            if endpoint == a || endpoint == b {
                let race = faction.race.clone();
                self.expel_isa_race(&race);
            }
        }
        for id in created {
            self.record_benefit(json!({"kind":"relationCreation","seatId":actor,"amount":1,"ruleEffectId":id}))?;
        }
        Ok(())
    }

    // ts: Engine.declareWar with the cause "forced"
    pub(super) fn declare_forced_war(&mut self, from: &str, to: &str, actor: &str, source_id: &str) -> EngineResult<()> {
        for (a, b) in self.race_war_pairs(from, to)? {
            self.declare_forced_war_pair(&a, &b, actor, source_id)?;
        }
        self.declare_forced_war_pair(from, to, actor, source_id)
    }

    fn declare_forced_war_pair(&mut self, from: &str, to: &str, actor: &str, source_id: &str) -> EngineResult<()> {
        let free_trade = self.state.relations.iter().filter(|relation| {
            relation.kind == "free-trade" && self.reader().diplomatic_state_active(relation)
                && [from, to].iter().all(|seat| relation.parties.iter().any(|party| party == seat))
        }).map(|relation| relation.id.clone()).collect::<Vec<_>>();
        self.state.relations.retain(|relation| !free_trade.contains(&relation.id));
        let responsible = self.monitored_responsible_actor(from, None);
        self.add_attributed_war(from, to, actor, source_id, responsible, VoluntaryOrMandatoryOrReversal::Mandatory)?;
        self.log("public", &format!("{} is at war with {} (forced).", self.name(from), self.name(to)), None)
    }

    fn expel_isa_race(&mut self, race: &str) {
        let factions = &self.state.factions;
        self.state.isa.members.retain(|member| {
            factions.iter().any(|seat| seat.seat_id == *member && seat.race != race)
        });
    }

    /// `addRelation` with the attribution `declareWar` sets around it, a nested civil war included.
    pub(super) fn add_attributed_war(
        &mut self,
        from: &str,
        to: &str,
        actor: &str,
        source_id: &str,
        responsible: String,
        origin: VoluntaryOrMandatoryOrReversal,
    ) -> EngineResult<()> {
        let previous = self.context.monitored_war.replace(super::MonitoredWar {
            actor: responsible,
            origin,
            declaring_seat: from.to_owned(),
        });
        let result = self.add_native_war(from, to, actor, source_id);
        self.context.monitored_war = previous;
        result
    }

    // ts: Engine.addRelation, for a war
    pub(super) fn add_native_war(&mut self, from: &str, to: &str, actor: &str, source_id: &str) -> EngineResult<()> {
        let parties = [from.to_owned(), to.to_owned()];
        let at_war = self.state.relations.iter().any(|relation| {
            relation.kind == "war"
                && relation.parties.len() == parties.len()
                && parties.iter().all(|seat| relation.parties.contains(seat))
        });
        if !at_war {
            self.monitored_war(from, to)?;
        }
        let race = faction(&self.state, from)?.race.clone();
        let other_race = faction(&self.state, to)?.race.clone();
        if from != to && race == other_race && !self.state.civil_war_races.contains(&race) {
            return self.begin_civil_war(&race, actor, source_id);
        }
        self.state.war_observed_turn = Some(self.state.turn);
        self.end_treaties_for_war(from, to)?;
        let in_civil_war: Vec<&str> =
            unique_strings([race.as_str(), other_race.as_str()])
                .into_iter()
                .filter(|race| self.state.civil_war_races.iter().any(|entry| entry == race))
                .collect();
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let relation: Relations = literal(json!({
            "id": format!("rel-{serial}"),
            "kind": "war",
            "parties": parties,
            "duringCivilWar": !in_civil_war.is_empty(),
            "civilWarRacesAtCreation": in_civil_war,
        }))?;
        self.state.relations.push(relation);
        Ok(())
    }

    // ts: Engine.beginCivilWar
    /// War between two factions of a race starts civil war for the whole race.
    pub(crate) fn begin_civil_war(&mut self, race: &str, actor: &str, source_id: &str) -> EngineResult<()> {
        if self.state.civil_war_races.iter().any(|entry| entry == race) {
            return Ok(());
        }
        self.state.civil_war_races.push(race.to_owned());
        let members: Vec<String> = active_factions(&self.state)
            .filter(|seat| seat.race == race)
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat in &members {
            let unrest = faction(&self.state, seat)?.unrest;
            self.set_unrest(seat, (unrest + 1) as f64, source_id, actor)?;
        }
        for (index, from) in members.iter().enumerate() {
            for to in members.iter().skip(index + 1) {
                self.add_native_war(from, to, actor, source_id)?;
            }
        }
        self.log("public", &format!("{race} enters civil war."), None)
    }

    pub(super) fn apply_popular_war(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let card = self.instance(source)?;
        let Some(choice) = card.political_event_choice.as_ref() else {
            return rejected("Choose political targets first.");
        };
        let pair = choice.pair.clone();
        let (from, to) = (pair.0.as_str(), pair.1.as_str());
        let target_race = self.political_race(faction(&self.state, to)?);
        let source_race = self.political_race(faction(&self.state, from)?);
        let both_isa = self.state.isa.exists && [from, to].iter().all(|id| {
            self.state.isa.members.iter().any(|member| member.as_str() == *id)
        });
        let mut next = self.clone();
        let before: Vec<_> = next.state.relations.iter().map(|relation| relation.id.clone()).collect();
        let mut free_trade = Vec::new();
        for relation in &next.state.relations {
            if relation.kind == "free-trade" && next.reader().diplomatic_state_active(relation)
                && next.relation_matches_pair(relation, [from, to])?
            {
                free_trade.push(relation.id.clone());
            }
        }
        next.state.relations.retain(|relation| !free_trade.contains(&relation.id));
        let responsible = next.monitored_responsible_actor(actor, None);
        let origin = next.effect_origin();
        for (a, b) in next.race_war_pairs(from, to)? {
            next.declare_war_as(&a, &b, source, responsible.clone(), origin.clone())?;
        }
        next.declare_war_as(from, to, source, responsible, origin)?;
        let seats: Vec<_> = active_factions(&next.state).map(|seat| {
            (seat.seat_id.clone(), next.political_race(seat))
        }).collect();
        for (a, _) in seats.iter().filter(|(_, race)| race == &source_race) {
            for (b, _) in seats.iter().filter(|(_, race)| race == &target_race) {
                if !next.state.relations.iter().any(|relation| {
                    relation.kind == "war" && relation.parties.contains(a) && relation.parties.contains(b)
                }) {
                    next.add_native_war(a, b, actor, source)?;
                }
            }
        }
        let actor_faction = faction(&next.state, actor)?;
        if both_isa && next.political_race(actor_faction) == target_race {
            let race = actor_faction.race.clone();
            next.expel_isa_race(&race);
        }
        let created: Vec<_> = next.state.relations.iter().filter(|relation| !before.contains(&relation.id))
            .map(|relation| relation.id.clone()).collect();
        for id in created {
            next.record_benefit(json!({
                "kind": "relationCreation", "seatId": actor, "amount": 1, "ruleEffectId": id,
            }))?;
        }
        *self = next;
        Ok(())
    }

    // ts: Engine.endTreatiesForWar
    fn end_treaties_for_war(&mut self, from: &str, to: &str) -> EngineResult<()> {
        let mut canceled = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "officer-exchange"
                && self.reader().diplomatic_state_active(relation)
                && self.relation_matches_pair(relation, [from, to])?
            {
                canceled.push(relation.clone());
            }
        }
        for relation in &canceled {
            self.release_exchange_leaders(&relation.parties)?;
        }
        self.state
            .relations
            .retain(|relation| canceled.iter().all(|gone| gone.id != relation.id));
        let races = [
            faction(&self.state, from)?.race.as_str(),
            faction(&self.state, to)?.race.as_str(),
        ];
        let mut treaties: Vec<RelationsTreaty> = Vec::new();
        for relation in &self.state.relations {
            let ends = matches!(relation.kind.as_str(), "alliance" | "free-trade")
                || matches!(relation.kind.as_str(), "neutrality" | "non-aggression")
                    && self.reader().diplomatic_state_active(relation)
                    && self.relation_matches_pair(relation, [from, to])?;
            if ends
                && let Some(treaty) = relation.treaty.as_ref()
                && treaty.races.iter().all(|race| races.contains(&race.as_str()))
            {
                match treaties.iter_mut().find(|entry| entry.id == treaty.id) {
                    Some(entry) => entry.clone_from(treaty),
                    None => treaties.push(treaty.clone()),
                }
            }
        }
        for treaty in treaties {
            let of_treaty = |relation: &Relations| {
                relation.treaty.as_ref().is_some_and(|entry| entry.id == treaty.id)
            };
            let alliance = self.state.relations.iter().any(|entry| entry.kind == "alliance" && of_treaty(entry));
            self.state.relations.retain(|entry| !of_treaty(entry));
            self.reconcile_diplomatic_ratings()?;
            if !alliance || !self.state.instances.contains_key(&treaty.source_id) {
                continue;
            }
            let [a, b] = treaty.partners.as_slice() else {
                return Err(EngineError::Invariant("an alliance's partners"));
            };
            // Each partner loses a fifth of the other's rating, both read before either loss.
            let share = |seat: &str| -> EngineResult<f64> {
                Ok((self.reader().effective_influence_rating(faction(&self.state, seat)?)? / 5.0).floor())
            };
            let losses = [(a, share(b)?), (b, share(a)?)];
            for (seat, amount) in losses {
                let loss = literal(json!({
                    "op": "loseInfluence", "amount": safe_integer(amount, "endTreatiesForWar")?,
                }))?;
                self.apply_ops(seat, &treaty.source_id, &[loss], &[])?;
            }
        }
        self.reconcile_diplomatic_ratings()
    }

    // ts: the neutralizeTarget op of Engine.applyApplicableOps
    pub(crate) fn neutralize_target(&mut self, targets: &[String]) -> EngineResult<()> {
        let id = first(targets);
        let Some(target) = self.state.instances.get(id) else {
            return rejected("Choose a character to neutralize.");
        };
        if target.neutralized {
            return Ok(());
        }
        self.mark_neutralized(id)?;
        let turn = self.state.turn;
        self.instance_mut(id)?.neutralized_at_turn = Some(turn);
        if self.def(self.instance(id)?)?.primary_type == CardType::Fleet {
            self.neutralize_fleet_leaders(id)?;
        }
        Ok(())
    }

    // ts: the agendaRoundNeutralize op of Engine.applyApplicableOps
    pub(crate) fn agenda_round_neutralize(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = first(targets);
        let mut marks = 0.0;
        if let Some(target) = self.state.instances.get(id) {
            for name in [MarkName::Doom, MarkName::Shadow, MarkName::Vorlon] {
                marks += self.mark_total(target, name)?;
            }
        }
        if marks < 5.0 {
            return rejected("Five combined marks are required.");
        }
        self.set_direct_neutralization(actor, source_id, id, true)
    }

    // ts: the rescueNeutralizedFleetLeader op of Engine.applyApplicableOps
    pub(crate) fn rescue_fleet_leader(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(fleet) = self.state.instances.get(first(targets)) else {
            return rejected("Choose a neutralized participant fleet.");
        };
        if self.def(fleet)?.primary_type != CardType::Fleet || !fleet.neutralized {
            return rejected("Choose a neutralized participant fleet.");
        }
        let fleet_id = fleet.id.as_str();
        let Some(leader) = self
            .state
            .instances
            .values()
            .find(|card| led_fleet_ids(&self.state, card).contains(&fleet_id))
        else {
            return rejected("That fleet has no leader.");
        };
        let id = leader.id.clone();
        let floor = safe_integer(self.normal_damage_floor(leader)?, "a rescued leader's damage")?;
        let card = self.instance_mut(&id)?;
        card.normal_damage = floor;
        card.severe_damage = 0;
        card.neutralized = false;
        if card.medical_treatment.is_some() {
            self.check_neutralization(&id)?;
        }
        self.instance_mut(&id)?.neutralized_at_turn = None;
        if !self.instance(&id)?.rotated {
            self.mark_rotated(&id)?;
        }
        let doom: EffectOp = literal(json!({ "op": "addMark", "mark": "doom", "amount": 1 }))?;
        self.apply_ops(actor, source_id, &[doom], std::slice::from_ref(&id))?;
        let name = self.def(self.instance(&id)?)?.name.clone();
        self.log(
            "public",
            &format!("{name} is rescued (rotated, Doom Mark)."),
            None,
        )
    }

    // ts: Engine.neutralizeFleetLeaders
    /// Neutralize leaders after a fleet is neutralized, including a Starkiller leader's retaliation.
    pub(crate) fn neutralize_fleet_leaders(&mut self, fleet_id: &str) -> EngineResult<()> {
        let fleet = self.instance(fleet_id)?;
        let opponent = self.state.attack_context.as_ref().and_then(|context| {
            let other = if context.attacker_id == fleet_id {
                &context.target_id
            } else if context.target_id == fleet_id {
                &context.attacker_id
            } else {
                return None;
            };
            self.state.instances.get(other)
        });
        let combat = match opponent {
            Some(opponent) => {
                self.def(fleet)?.primary_type == CardType::Fleet
                    && self.def(opponent)?.primary_type == CardType::Fleet
            }
            None => false,
        };
        let leaders: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| led_fleet_ids(&self.state, card).contains(&fleet_id))
            .map(|card| card.id.clone())
            .collect();
        let retaliation_target = opponent
            .filter(|opponent| !opponent.neutralized)
            .map(|opponent| opponent.id.clone());
        if combat && let Some(opponent_id) = retaliation_target {
            let mut retaliates = false;
            for id in &leaders {
                let leader = self.instance(id)?;
                if self.in_play(leader)
                    && !self.host_text_blanked(leader)?
                    && self.behavior(leader)?.is_some_and(|behavior| {
                        behavior.character.as_ref()
                            .is_some_and(|character| character.starkiller_retaliation == Some(true))
                    })
                {
                    retaliates = true;
                    break;
                }
            }
            if retaliates {
                self.mark_neutralized(&opponent_id)?;
                let turn = self.state.turn;
                self.instance_mut(&opponent_id)?.neutralized_at_turn = Some(turn);
                self.neutralize_fleet_leaders(&opponent_id)?;
            }
        }
        if self
            .active_host_enhancements(self.instance(fleet_id)?)?
            .iter()
            .any(|effect| effect.protects_fleet_leaders == Some(true))
        {
            return Ok(());
        }
        for id in leaders {
            let leader = self.instance(&id)?;
            if combat
                && !self.host_text_blanked(leader)?
                && self.behavior(leader)?.is_some_and(|behavior| {
                    behavior.character.as_ref()
                        .is_some_and(|character| character.starkiller_retaliation == Some(true))
                })
            {
                continue;
            }
            if self.reader().action_grant_amount(
                leader,
                crate::model::ActionGrantKind::ProtectLeader,
                None,
            )? > 0
                || !self.host_text_blanked(leader)?
                    && self.behavior(leader)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.ignore_led_fleet_neutralization == Some(true))
                    })
            {
                continue;
            }
            self.mark_neutralized(&id)?;
            let turn = self.state.turn;
            self.instance_mut(&id)?.neutralized_at_turn = Some(turn);
        }
        Ok(())
    }
}
