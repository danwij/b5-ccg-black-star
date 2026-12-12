//! Rewards a conflict asks for after it resolves: Limited Strike, Gunboat Diplomacy and
//! Knowledge Is Power, with the two answers they can prompt.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    CardType, ConflictBehaviorRacialTreaty, ConflictStateStatus, EffectOp, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    /// ts: Engine.raiseSkirmishTensions
    fn raise_skirmish_tensions(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let initiator = conflict.initiator_seat.clone();
        let target = conflict
            .target_faction_seat
            .clone()
            .ok_or(EngineError::Invariant("raiseSkirmishTensions: no target faction"))?;
        let (a, b) = (faction(&self.state, &initiator)?, faction(&self.state, &target)?);
        let same = a.race == b.race;
        let identity = |engine: &Self, seat: &crate::model::FactionState| {
            if same { seat.faction_id.clone() } else { engine.political_race(seat) }
        };
        let keys = [
            tension_key(&identity(self, a), &identity(self, b)),
            tension_key(&identity(self, b), &identity(self, a)),
        ];
        for key in keys {
            let before = self.state.tensions.get(&key).copied().unwrap_or(2);
            let after = self.set_tension(&key, (before + 1) as f64, Some(&initiator))?;
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        Ok(())
    }

    /// ts: Engine.applyGunboatTensions
    fn apply_gunboat_tensions(&mut self, to: &str, causer: &str) -> EngineResult<()> {
        let froms: Vec<String> =
            active_factions(&self.state).map(|seat| self.political_race(seat)).collect();
        for from in froms {
            if from == to {
                continue;
            }
            let key = tension_key(&from, to);
            let before = self.state.tensions.get(&key).copied().unwrap_or(2);
            let after = self.set_tension(&key, (before + 1) as f64, Some(causer))?;
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        Ok(())
    }

    // ts: Engine.applyRequestedConflictRewards
    pub(crate) fn apply_requested_conflict_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(rule) = get_behavior(Some(&conflict.behavior_id))?.and_then(|b| b.conflict.clone())
        else {
            return Ok(());
        };
        let limited = rule.limited_strike == Some(true);
        let gunboat = rule.gunboat_diplomacy == Some(true);
        let knowledge = rule.knowledge_power_choice == Some(true);
        if !(limited || gunboat || knowledge)
            || conflict.requested_reward_done == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
            || conflict.declaration_blanked_at_reveal == Some(true)
        {
            return Ok(());
        }
        let Some(won) = conflict.won else {
            return Ok(());
        };
        let actor = conflict.initiator_seat.clone();
        let contested = conflict.contested == Some(true);
        let margin = conflict.support - conflict.opposition;
        let (card, target_seat, target_race) =
            (conflict.card_instance_id.clone(), conflict.target_faction_seat.clone(), conflict.target_race.clone());
        self.conflict_mut(id)?.requested_reward_done = Some(true);
        let source = match card.filter(|card| self.state.instances.contains_key(card)) {
            Some(card) => card,
            None => match self.ambassador_card(faction(&self.state, &actor)?) {
                Some(card) => card.id.clone(),
                None => return Ok(()),
            },
        };
        let Some(target) = target_seat else {
            return Ok(());
        };
        let op = |value: Value| -> EngineResult<EffectOp> { literal(value) };
        let race_seats = |engine: &Self, race: &str| -> Vec<String> {
            active_factions(&engine.state)
                .filter(|seat| {
                    seat.race == race
                        && (!engine.state.civil_war_races.iter().any(|war| war == race) || seat.seat_id == target)
                })
                .map(|seat| seat.seat_id.clone())
                .collect()
        };
        let target_race = match target_race {
            Some(race) => race,
            None => faction(&self.state, &target)?.race.clone(),
        };
        self.with_conflict_benefit(id, |engine| {
            if limited {
                engine.raise_skirmish_tensions(id)?;
                engine.apply_ops(&actor, &source, &[op(json!({"op":"loseBabylonInfluence","amount":1}))?], &[])?;
                if !contested {
                    for seat in race_seats(engine, &target_race) {
                        engine.apply_ops(
                            &actor, &source, &[op(json!({"op":"loseInfluence","amount":2}))?],
                            &[format!("seat:{seat}")],
                        )?;
                    }
                }
                if won && margin >= 10 {
                    engine.apply_ops(&actor, &source, &[op(json!({"op":"gainInfluence","amount":1}))?], &[])?;
                }
            }
            if gunboat {
                let targets = race_seats(engine, &target_race);
                let gain = if margin.abs() >= 10 { 2 } else if margin.abs() >= 5 { 1 } else { 0 };
                if won {
                    for seat in &targets {
                        engine.apply_ops(
                            &actor, &source, &[op(json!({"op":"loseInfluence","amount":1}))?],
                            &[format!("seat:{seat}")],
                        )?;
                    }
                    if gain != 0 {
                        engine.apply_ops(&actor, &source, &[op(json!({"op":"gainInfluence","amount":gain}))?], &[])?;
                    }
                } else {
                    engine.apply_ops(
                        &actor, &source, &[op(json!({"op":"loseInfluence","amount":1}))?],
                        &[format!("seat:{actor}")],
                    )?;
                    if gain != 0 {
                        for seat in &targets {
                            engine.apply_ops(seat, &source, &[op(json!({"op":"gainInfluence","amount":gain}))?], &[])?;
                        }
                    }
                }
                let mut fleet_race = None;
                for attack in engine.state.attack_history.iter().flatten() {
                    if attack.completed
                        && attack.conflict_id.as_deref() == Some(id)
                        && let Some(attacker) = engine.state.instances.get(&attack.attacker_id)
                        && engine.def(attacker)?.primary_type == CardType::Fleet
                    {
                        fleet_race = Some(attack.attacker_race.clone().flatten());
                        break;
                    }
                }
                if let Some(race) = fleet_race {
                    engine.apply_ops(&actor, &source, &[op(json!({"op":"loseBabylonInfluence","amount":1}))?], &[])?;
                    if let Some(race) = race {
                        if engine.state.civil_war_races.contains(&race) {
                            let factions: Vec<(String, String)> = active_factions(&engine.state)
                                .filter(|seat| seat.race == race)
                                .map(|seat| (seat.seat_id.clone(), engine.name(&seat.seat_id)))
                                .collect();
                            if !factions.is_empty() {
                                let options: Vec<Value> =
                                    factions.iter().map(|(seat, name)| json!({"id":seat,"label":name})).collect();
                                let choice = engine.choice(
                                    json!({
                                        "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
                                        "visibility":"public",
                                        "prompt":"Choose the civil-war faction toward which all players raise tension.",
                                        "publicPrompt":format!("{} is choosing the fleet race's civil-war faction.", engine.name(&actor)),
                                        "options":options,"min":1,"max":1,
                                    }),
                                    literal(json!({"flow":"gunboat-attack-race","conflictId":id,"race":race}))?,
                                )?;
                                engine.prompt(choice);
                            }
                        } else {
                            engine.apply_gunboat_tensions(&race, &actor)?;
                        }
                    }
                }
            }
            if knowledge && won && margin >= 5 {
                let ambassador = faction(&engine.state, &target)?.ambassador_instance_id.clone();
                let mut cards = Vec::new();
                for card in super::helpers::controlled(&engine.state.instances, &target) {
                    if card.zone == ZoneName::InnerCircle
                        && engine.def(card)?.primary_type == CardType::Character
                        && ambassador.as_deref() != Some(card.id.as_str())
                    {
                        cards.push((card.id.clone(), card.entry_generation, engine.def(card)?.name.clone()));
                    }
                }
                let mut options = vec![json!({"id":"influence","label":"Lose 1 influence; initiator gains 1"})];
                options.extend(cards.iter().map(|(card, _, name)| json!({"id":card,"label":format!("Discard {name}")})));
                let entries: Map<String, Value> =
                    cards.iter().map(|(card, generation, _)| (card.clone(), json!(generation))).collect();
                let choice = engine.choice(
                    json!({
                        "questionSourceId":source,"chooserSeat":target,"kind":"list","optional":false,
                        "visibility":"public","prompt":"Discard an Inner Circle character, or exchange one influence.",
                        "publicPrompt":format!("{} is choosing the conflict penalty.", engine.name(&target)),
                        "options":options,"min":1,"max":1,
                    }),
                    literal(json!({"flow":"knowledge-power-outcome","conflictId":id,"entries":entries}))?,
                )?;
                engine.prompt(choice);
            }
            Ok(())
        })
    }

    // ts: Engine.addRelation
    pub(super) fn add_relation(&mut self, kind: &str, parties: [&str; 2], source: Option<&str>) -> EngineResult<()> {
        if kind == "war" {
            // A civil war's unrest reads the attribution context, which `add_native_war` takes as arguments.
            return self.add_native_war(parties[0], parties[1], "", source.unwrap_or_default());
        }
        let mut civil: Vec<String> = Vec::new();
        for id in parties {
            let race = &faction(&self.state, id)?.race;
            if self.state.civil_war_races.contains(race) && !civil.contains(race) {
                civil.push(race.clone());
            }
        }
        let mut relation = json!({
            "id":format!("rel-{}", self.state.next_serial),"kind":kind,"parties":parties,
            "duringCivilWar":!civil.is_empty(),"civilWarRacesAtCreation":civil,
        });
        if let (Some(source), Some(fields)) = (source, relation.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        self.state.next_serial += 1;
        self.state.relations.push(literal(relation)?);
        Ok(())
    }

    // ts: Engine.createRacialTreaty
    pub(crate) fn create_racial_treaty(
        &mut self,
        id: &str,
        source: &str,
        kind: ConflictBehaviorRacialTreaty,
    ) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let initiator = conflict.initiator_seat.clone();
        let target = conflict
            .target_faction_seat
            .clone()
            .ok_or(EngineError::Invariant("createRacialTreaty: no target faction"))?;
        let gain = |amount: f64| -> EngineResult<EffectOp> { literal(json!({"op":"gainInfluence","amount":amount})) };
        if kind == ConflictBehaviorRacialTreaty::OfficerExchange {
            let held = self.state.relations.iter().any(|relation| {
                relation.kind == "officer-exchange"
                    && relation.parties.contains(&initiator)
                    && relation.parties.contains(&target)
            });
            if !held {
                self.add_relation("officer-exchange", [&initiator, &target], Some(source))?;
            }
            return self.apply_ops(&initiator, source, &[gain(1.0)?], &[]);
        }
        let kind_name = match kind {
            ConflictBehaviorRacialTreaty::Alliance => "alliance",
            ConflictBehaviorRacialTreaty::FreeTrade => "free-trade",
            ConflictBehaviorRacialTreaty::Neutrality | ConflictBehaviorRacialTreaty::OfficerExchange => "neutrality",
        };
        let (actor_seat, target_seat) = (faction(&self.state, &initiator)?, faction(&self.state, &target)?);
        let races = [actor_seat.race.clone(), target_seat.race.clone()];
        // R2:p7:e4: the two partners use ratings immediately before either gain.
        let gains = [
            (self.reader().effective_influence_rating(target_seat)? / 5.0).floor(),
            (self.reader().effective_influence_rating(actor_seat)? / 5.0).floor(),
        ];
        if kind == ConflictBehaviorRacialTreaty::Alliance {
            for (partner, amount) in [&initiator, &target].into_iter().zip(gains) {
                self.apply_ops(partner, source, &[gain(amount)?], &[])?;
            }
        }
        let treaty = json!({
            "id":format!("treaty-{}", self.state.next_serial),"races":races,
            "partners":[initiator, target],"sourceId":source,
        });
        self.state.next_serial += 1;
        let seats = |race: &str| -> Vec<String> {
            active_factions(&self.state).filter(|seat| seat.race == race).map(|seat| seat.seat_id.clone()).collect()
        };
        let (lefts, rights) = (seats(&races[0]), seats(&races[1]));
        for left in &lefts {
            for right in &rights {
                let held = self.state.relations.iter().any(|relation| {
                    relation.kind == kind_name && relation.parties.contains(left) && relation.parties.contains(right)
                });
                if held {
                    continue;
                }
                self.add_relation(kind_name, [left, right], None)?;
                if let Some(relation) = self.state.relations.last_mut() {
                    relation.treaty = Some(literal(treaty.clone())?);
                    if kind_name == "free-trade" {
                        relation.rating_bonus = Some(1);
                    }
                }
            }
        }
        self.reconcile_diplomatic_ratings()
    }

    // ts: Engine.reconcileDiplomaticRatings
    pub(crate) fn reconcile_diplomatic_ratings(&mut self) -> EngineResult<()> {
        if !self.state.isa.exists
            && !self.state.relations.iter().any(|r| r.rating_bonus.is_some_and(|bonus| bonus != 0) || r.kind == "free-trade")
            && !self.state.factions.iter().any(|f| f.diplomatic_rating_bonus.is_some_and(|bonus| bonus != 0))
        {
            return Ok(());
        }
        for index in 0..self.state.factions.len() {
            let entry = self.state.factions.get(index).ok_or(EngineError::Invariant("reconcileDiplomaticRatings: a seat"))?;
            let desired = super::helpers::safe_integer(self.reader().diplomatic_rating_bonus_for(entry)?, "diplomaticRatingBonus")?;
            let seat = self.state.factions.get_mut(index).ok_or(EngineError::Invariant("reconcileDiplomaticRatings: a seat"))?;
            let prior = seat.diplomatic_rating_bonus.unwrap_or(0);
            if desired != prior {
                seat.influence_rating = (seat.influence_rating + desired - prior).max(if seat.eliminated { 0 } else { 3 });
                seat.diplomatic_rating_bonus = (desired != 0).then_some(desired);
            }
        }
        Ok(())
    }

    // ts: Engine.finishGunboatRace
    pub(crate) fn finish_gunboat_race(
        &mut self,
        actor: &str,
        selected: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or("");
        let race = pending.resume.get("race").and_then(Value::as_str).unwrap_or("");
        let changed = || {
            EngineError::Rejected("Choose a current faction of the first attacking fleet's race.".to_owned())
        };
        let initiator_ok = self.conflict(id).is_ok_and(|conflict| conflict.initiator_seat == actor);
        let Some(seat) = active_factions(&self.state).find(|seat| seat.seat_id == selected && seat.race == race)
        else {
            return Err(changed());
        };
        if !initiator_ok {
            return Err(changed());
        }
        let to = self.political_race(seat);
        let actor = actor.to_owned();
        self.with_conflict_benefit(id, |engine| engine.apply_gunboat_tensions(&to, &actor))?;
        self.continue_resolved_conflict(id)
    }

    // ts: Engine.finishKnowledgePower
    pub(crate) fn finish_knowledge_power(
        &mut self,
        actor: &str,
        selected: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or("").to_owned();
        let outcome = || EngineError::Rejected("This conflict outcome changed.".to_owned());
        let conflict = self.conflict(&id).map_err(|_| outcome())?;
        if conflict.target_faction_seat.as_deref() != Some(actor)
            || conflict.requested_reward_done != Some(true)
            || conflict.won != Some(true)
        {
            return Err(outcome());
        }
        let initiator = conflict.initiator_seat.clone();
        let Some(source) = self.ambassador_card(faction(&self.state, &initiator)?).map(|card| card.id.clone())
        else {
            return rejected("The initiating faction has no ambassador.");
        };
        let actor = actor.to_owned();
        if selected == "influence" {
            let ops = [
                literal(json!({"op":"gainInfluence","amount":1}))?,
                literal(json!({"op":"loseInfluence","amount":1}))?,
            ];
            self.with_conflict_benefit(&id, |engine| {
                engine.apply_ops(&initiator, &source, &ops, &[format!("seat:{actor}")])
            })?;
        } else {
            let generation = pending.resume.get("entries").and_then(|entries| entries.get(selected)).and_then(Value::as_i64);
            let legal = match self.state.instances.get(selected) {
                Some(card) => {
                    Some(card.entry_generation) == generation
                        && card.controller_seat == actor
                        && card.zone == ZoneName::InnerCircle
                        && self.def(card)?.primary_type == CardType::Character
                        && faction(&self.state, &actor)?.ambassador_instance_id.as_deref() != Some(selected)
                }
                None => false,
            };
            if !legal {
                return rejected("Choose a current discardable Inner Circle character.");
            }
            self.with_conflict_benefit(&id, |engine| engine.remove_instance(selected, ZoneName::Discard))?;
        }
        self.continue_resolved_conflict(&id)
    }
}
