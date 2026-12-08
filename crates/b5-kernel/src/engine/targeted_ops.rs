//! Card-targeted ops of `applyApplicableOps`: Alien Scum's tension damage, Garrison Duty, In
//! the Line of Duty, a cleared leadership and Evacuation's returned fleet.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal, safe_integer},
    participation::ABILITIES,
    sponsor_costs::tension_key,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, CardType, CommitmentRole, MarkName, ConflictStateStatus, EffectOp, SponsorshipIdentityBans, ZoneName,
};
use serde_json::{Value, json};

fn first_target<'t>(targets: &'t [String], missing: &str) -> EngineResult<&'t str> {
    targets.first().map(String::as_str).ok_or_else(|| EngineError::Rejected(missing.to_owned()))
}

impl Engine {
    // ts: Engine.applyApplicableOps damagePerActorTension
    pub(super) fn damage_per_actor_tension(
        &mut self, actor: &str, source_id: &str, targets: &[String],
    ) -> EngineResult<()> {
        let target = self.instance(first_target(targets, "Choose a character.")?)?;
        let own = faction(&self.state, actor)?.race.clone();
        let definition = self.def(target)?;
        let races: Vec<String> = self.reader().effective_loyalties(target, &definition)?.into_iter().flatten()
            .filter(|race| !race.is_empty() && race != "Neutral" && *race != own)
            .collect();
        let (id, generation) = (target.id.clone(), target.entry_generation);
        let selected = if races.len() > 1 {
            let options = races.iter()
                .map(|race| json!({"id": race, "label": format!("Target its {race} loyalty")}))
                .collect();
            let parts = vec![json!(id), json!(generation), json!(self.state.turn)];
            self.continuity_rule_decision(actor, source_id, "alien-scum-race", parts, options, false)?
        } else {
            None
        };
        let race = selected.or_else(|| races.first().cloned());
        // An unknown race has no recorded tension, so TypeScript's `?? 2` applies.
        let amount = race.and_then(|race| self.state.tensions.get(&tension_key(&own, &race)).copied()).unwrap_or(2);
        let damage: EffectOp = literal(json!({"op": "dealDamage", "amount": amount, "attack": false}))?;
        self.apply_ops(actor, source_id, &[damage], targets)
    }

    // ts: Engine.applyApplicableOps boostNonzeroFromRotationPsi
    pub(super) fn boost_nonzero_from_rotation_psi(
        &mut self, actor: &str, source_id: &str, targets: &[String],
    ) -> EngineResult<()> {
        let card = |index: usize| targets.get(index).and_then(|id| self.state.instances.get(id));
        let (Some(target), Some(payer)) = (card(0), card(1)) else {
            return Err(EngineError::Rejected("Choose a different Psi character.".to_owned()));
        };
        if target.id == payer.id {
            return Err(EngineError::Rejected("Choose a different Psi character.".to_owned()));
        }
        let reader = self.reader();
        let psi = reader.current_ability(payer, self.def(payer)?.as_ref(), AbilityName::Psi)?;
        let amount = (psi / 2.0).ceil();
        let definition = self.def(target)?;
        let mut abilities = Vec::new();
        for ability in ABILITIES {
            if reader.current_ability(target, &definition, ability)? > 0.0 {
                abilities.push(ability);
            }
        }
        let target = target.id.clone();
        for ability in abilities {
            let boost: EffectOp = literal(json!({
                "op": "continuousAbility", "ability": ability, "amount": amount, "until": "endOfTurn",
                "createsPsi": ability == AbilityName::Psi,
            }))?;
            self.apply_ops(actor, source_id, &[boost], std::slice::from_ref(&target))?;
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps purgeAllMarksFromTarget
    pub(super) fn purge_all_marks_from_target(
        &mut self, actor: &str, source_id: &str, op: &Value, targets: &[String],
    ) -> EngineResult<()> {
        let name = op.get("mark").and_then(Value::as_str).unwrap_or_default();
        let mark: MarkName = literal(json!(name))?;
        if self.purge_mark_blocked(mark)? {
            return Err(EngineError::Rejected(format!("{name} marks cannot be purged while Ulkesh Kosh is in play.")));
        }
        let Some(host) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        let (host, amount) = (host.id.clone(), self.mark_total(host, mark)?);
        let purge: EffectOp = literal(json!({"op": "purgeMark", "mark": name, "amount": amount, "upTo": true}))?;
        self.apply_ops(actor, source_id, &[purge], &[host])
    }

    // ts: Engine.applyApplicableOps raiseIncomingTensions
    pub(super) fn raise_incoming_tensions(
        &mut self, actor: &str, source_id: &str, targets: &[String],
    ) -> EngineResult<()> {
        let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
        let victim = self.target_seat(&borrowed, actor);
        let identity = self.political_race(faction(&self.state, &victim)?);
        // A Map keyed by political race: the first position, the last seat.
        let mut origins: Vec<(String, String)> = Vec::new();
        for seat in active_factions(&self.state) {
            let from = self.political_race(seat);
            match origins.iter_mut().find(|(race, _)| *race == from) {
                Some(entry) => entry.1 = seat.seat_id.clone(),
                None => origins.push((from, seat.seat_id.clone())),
            }
        }
        let start = self.state.change_log.len();
        let mut already = false;
        for (from, seat) in origins {
            if from == identity {
                continue;
            }
            let key = tension_key(&from, &identity);
            let before = self.reader().faction_tension(faction(&self.state, &seat)?, faction(&self.state, &victim)?);
            if self.state.tensions.get(&key).is_none() {
                self.state.tensions.insert(key.clone(), safe_integer(before, "a tension")?)?;
            }
            already |= before >= 5.0;
            let after = self.set_tension(&key, before + 1.0, None)?;
            self.record_tension_change(&key, after as f64 - before)?;
        }
        let changes: Vec<_> = self.state.change_log.iter().skip(start)
            .map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({"kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id}))?;
        }
        if already {
            let seats: Vec<String> = active_factions(&self.state)
                .filter(|seat| self.political_race(seat) == identity)
                .map(|seat| format!("seat:{}", seat.seat_id)).collect();
            for seat in seats {
                let loss: EffectOp = literal(json!({"op": "loseInfluence", "amount": 1}))?;
                self.apply_ops(actor, source_id, &[loss], &[seat])?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps garrisonDuty
    pub(super) fn garrison_duty(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let id = first_target(targets, "Choose a fleet.")?.to_owned();
        self.instance(&id)?;
        self.mark_neutralized(&id)?;
        self.neutralize_fleet_leaders(&id)?;
        let before = faction(&self.state, actor)?.unrest;
        self.set_unrest(actor, before as f64 - 1.0, source_id, actor)?;
        let after = faction(&self.state, actor)?.unrest;
        self.record_unrest_change(actor, after - before)?;
        let target = self.instance(&id)?;
        self.record_benefit(json!({
            "kind": "garrisonDuty", "seatId": actor, "amount": after - before, "targetInstanceId": id,
            "targetEntryGeneration": target.entry_generation, "effectSequence": target.neutralized_at_sequence,
        }))
    }

    // ts: Engine.applyApplicableOps lineOfDutyRemoval
    pub(super) fn line_of_duty_removal(&mut self, targets: &[String]) -> EngineResult<()> {
        let invalid = || EngineError::Rejected(
            "Choose a Limited supporting character neutralized during an attack in this conflict.".to_owned(),
        );
        let conflict = self.current_resolving()?.ok_or_else(invalid)?;
        let id = targets.first().filter(|id| self.state.instances.contains_key(id.as_str())).ok_or_else(invalid)?;
        if !self.line_of_duty_targets(conflict)?.contains(id) {
            return Err(invalid());
        }
        let definition = self.def(self.instance(id)?)?.into_owned();
        self.ban_character_reentry(&definition)?;
        self.remove_instance(id, ZoneName::Removed)
    }

    // ts: Engine.applyApplicableOps clearLeadership
    pub(super) fn clear_leadership(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first().and_then(|id| self.state.instances.get(id))
            .ok_or_else(|| EngineError::Rejected("Choose a character leading a fleet.".to_owned()))?;
        let fleets: Vec<String> = led_fleet_ids(&self.state, target).into_iter().map(str::to_owned).collect();
        if fleets.is_empty() {
            return Err(EngineError::Rejected("Choose a character leading a fleet.".to_owned()));
        }
        let (id, generation, sustained) = (target.id.clone(), target.entry_generation, target.sustain_leadership);
        let leads = |entry: &crate::model::Commitment| {
            entry.instance_id == id && entry.role == CommitmentRole::Leader
                && entry.entry_generation.is_none_or(|entry| entry == generation)
        };
        for fleet_id in fleets {
            let fleet_generation = self.instance(&fleet_id)?.entry_generation;
            let commitments: Vec<Value> = self.state.conflicts.iter()
                .filter(|conflict| conflict.status == ConflictStateStatus::Initiated)
                .flat_map(|conflict| conflict.commitments.iter().filter(|entry| leads(entry))
                    .map(|entry| json!({"conflictId": conflict.id, "commitment": entry})))
                .collect();
            self.record_benefit(json!({
                "kind": "leadershipClear", "seatId": actor, "amount": 1, "targetInstanceId": id,
                "targetEntryGeneration": generation,
                "clearedLeadership": {
                    "fleetId": fleet_id, "fleetGeneration": fleet_generation, "sustained": sustained,
                    "commitments": commitments,
                },
            }))?;
        }
        for conflict in self.state.conflicts.iter_mut().filter(|conflict| conflict.status == ConflictStateStatus::Initiated) {
            conflict.commitments.retain(|entry| !leads(entry));
        }
        let target = self.instance_mut(&id)?;
        target.leader_of = None;
        target.additional_leader_of = None;
        target.sustain_leadership = false;
        Ok(())
    }

    // ts: Engine.applyApplicableOps returnConflictFleet
    pub(super) fn return_conflict_fleet(&mut self, source_id: &str, op: &Value) -> EngineResult<()> {
        let conflict = self.context.conflict_reward_context_id.as_deref()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        let Some(target) = conflict.and_then(|conflict| self.live_conflict_card_target(conflict)) else {
            return Ok(());
        };
        let definition = self.def(target)?;
        if definition.primary_type != CardType::Fleet {
            return Ok(());
        }
        let (definition_id, identity) = (definition.id.clone(), definition.identity_key.clone());
        let (id, owner, generation) = (target.id.clone(), target.owner_seat.clone(), target.entry_generation);
        for attached in self.attached_descendants(&id)? {
            self.remove_instance(&attached, ZoneName::Discard)?;
        }
        for leader in self.state.instances.values_mut() {
            if leader.leader_of.as_deref() == Some(id.as_str()) {
                leader.leader_of = None;
            }
            if let Some(led) = leader.additional_leader_of.as_mut() {
                led.retain(|fleet| *fleet != id);
            }
        }
        let leaders: Vec<(String, i64)> = self.state.instances.values()
            .map(|leader| (leader.id.clone(), leader.entry_generation)).collect();
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.leading_fleet_id.as_deref() == Some(id.as_str())
                && leaders.iter().any(|(leader, generation)| action.source_id == *leader && action.generation == *generation)
            {
                action.stopped = Some(true);
            }
        }
        self.release_mark_grants(&id)?;
        let fresh_id = self.make_instance(&owner, &definition_id, ZoneName::Hand)?;
        let mut fresh = self.state.instances.remove(&fresh_id)
            .ok_or(EngineError::Invariant("returnConflictFleet: the fresh card"))?;
        self.move_zone(&id, ZoneName::Hand)?;
        fresh.id = id.clone();
        fresh.entry_generation = generation + 1;
        *self.instance_mut(&id)? = fresh;
        if op.get("banNextTurn").and_then(Value::as_bool) == Some(true) {
            let ban = SponsorshipIdentityBans {
                seat_id: owner, identity_key: identity, turn: self.state.turn + 1,
                source_id: source_id.to_owned(),
            };
            self.state.sponsorship_identity_bans.get_or_insert_default().push(ban);
        }
        Ok(())
    }
}
