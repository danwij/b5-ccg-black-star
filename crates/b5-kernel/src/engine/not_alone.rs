//! Not Alone: one character attacks two targets with a single rotation. The choices that start
//! the attack and the reversible records of it; the attack itself is the joint attack of
//! `coordinated_fire.rs`. With it, Master Manipulation's permission to join a conflict.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
    stat_reads::leaders_for_fleet,
};
use crate::model::{CardInstance, CardType, ConflictState, ContinuityCardPolicy, MarkName};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.beginNotAlone
    pub(super) fn begin_not_alone(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let available = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut options = Vec::new();
        for attacker in controlled(&self.state.instances, actor) {
            if self.not_alone_affordable(actor, attacker, available)? {
                options.push(json!({"id": attacker.id, "label": self.def(attacker)?.name}));
            }
        }
        if options.is_empty() {
            return rejected("Not Alone requires an affordable pair of legal targets.");
        }
        let parts = vec![json!(self.instance(source_id)?.entry_generation), json!(self.state.turn)];
        let Some(attacker_id) =
            self.continuity_rule_decision(actor, source_id, "not-alone-attacker", parts, options, false)?
        else {
            return rejected("Choose your character with two legal attack targets.");
        };
        let generation = self.instance(&attacker_id)?.entry_generation;
        let mut targets: Vec<(String, String)> = Vec::new();
        let mut chosen: Vec<Value> = Vec::new();
        for step in 0..2 {
            let attacker = self.instance(&attacker_id)?;
            let all = self.not_alone_targets(actor, attacker)?;
            let mut eligible = Vec::new();
            for (id, conflict) in &all {
                let partners = if targets.is_empty() { &all } else { &targets };
                let mut affordable = false;
                for (other, other_conflict) in partners {
                    affordable |= other != id
                        && self.not_alone_pair_cost(attacker, &[conflict, other_conflict])? <= available;
                }
                if affordable {
                    eligible.push((id.clone(), conflict.clone()));
                }
            }
            let mut options = Vec::new();
            for (id, conflict) in &eligible {
                let entry = self.state.conflicts.iter().find(|entry| entry.id == *conflict)
                    .ok_or(EngineError::Invariant("Not Alone: a conflict"))?;
                let label = format!("{} — {}", self.def(self.instance(id)?)?.name, self.conflict_title(entry, actor)?);
                options.push(json!({"id": format!("{conflict}|{id}"), "label": label}));
            }
            let parts = vec![json!(attacker_id), json!(generation), json!(step), json!(chosen)];
            let key = self.continuity_rule_decision(actor, source_id, "not-alone-target", parts, options, false)?;
            let Some((id, conflict)) =
                eligible.into_iter().find(|(id, conflict)| Some(format!("{conflict}|{id}")) == key)
            else {
                return rejected("Choose a distinct legal attack target.");
            };
            chosen.push(json!({
                "id": id, "generation": self.instance(&id)?.entry_generation, "conflictId": conflict,
            }));
            targets.push((id, conflict));
        }
        let [(target_id, conflict_id), (_, other_conflict)] = targets.as_slice() else {
            return Err(EngineError::Invariant("Not Alone: two targets"));
        };
        if available < self.not_alone_pair_cost(self.instance(&attacker_id)?, &[conflict_id, other_conflict])? {
            return rejected("Both attacks and the single rotation must be affordable.");
        }
        let seat = faction(&self.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
        self.rotate_to_joint_attack(&attacker_id, actor, conflict_id)?;
        let turn = self.state.turn;
        self.record_benefit(json!({
            "kind": "forcedRotation", "seatId": actor, "amount": 1, "targetInstanceId": attacker_id,
            "targetEntryGeneration": generation, "effectSequence": self.instance(&attacker_id)?.rotation_sequence,
            "effectTurn": turn,
        }))?;
        let seat = faction(&self.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence - ordinary, temporary - seat.temporary_influence);
        self.record_benefit(json!({
            "kind": "effectTextApplication", "seatId": actor, "amount": ordinary + temporary,
            "ordinaryApplied": ordinary, "temporaryApplied": temporary, "effectTurn": turn,
        }))?;
        let attacker = json!({"id": attacker_id, "generation": generation});
        self.state.coordinated_attack = Some(literal(json!({
            "actor": actor, "sourceId": source_id, "conflictId": conflict_id, "targetId": target_id,
            "targetGeneration": self.instance(target_id)?.entry_generation, "notAlone": {"targets": chosen},
            "attackers": [attacker.clone(), attacker], "phase": "event", "index": 0, "stage": "prelude",
            "contexts": [],
        }))?);
        Ok(())
    }

    /// Whether the current joint attack is Not Alone's.
    pub(super) fn not_alone_attack(&self) -> bool {
        self.state.coordinated_attack.as_ref().is_some_and(|joint| joint.not_alone.is_some())
    }

    /// The one card action both of Not Alone's attacks share, once the first has begun.
    pub(super) fn not_alone_action(&self) -> Option<&str> {
        self.state.coordinated_attack.as_ref()?.not_alone.as_ref()?.action_id.as_deref()
    }

    // ts: Engine.jointAttackReceipt
    pub(super) fn joint_attack_receipt(
        &mut self,
        effect: impl FnOnce(&mut Self) -> EngineResult<()>,
    ) -> EngineResult<()> {
        let source = self.state.coordinated_attack.as_ref()
            .filter(|joint| joint.not_alone.is_some())
            .map(|joint| joint.source_id.clone())
            .filter(|id| self.state.instances.contains_key(id));
        let Some(source) = source else {
            return effect(self);
        };
        let play = self.state.event_plays.iter().rev()
            .find(|play| play.source_instance_id.as_ref() == Some(&source) && !play.reversed)
            .map(|play| play.id.clone());
        self.assembly_receipt(play.as_deref(), effect)
    }

    // ts: Engine.recordTacticalDamage
    pub(super) fn record_joint_damage(&mut self, target_id: &str, amount: i64) -> EngineResult<()> {
        if amount <= 0 {
            return Ok(());
        }
        if self.not_alone_attack() {
            self.record_not_alone_damage(target_id, amount)?;
        }
        let Some(tactical) = self.state.tactical_attack.clone().filter(|attack| attack.started) else {
            return Ok(());
        };
        let target = self.instance(target_id)?;
        let record = json!({
            "kind": "damage", "seatId": target.controller_seat, "amount": amount, "targetInstanceId": target_id,
            "targetEntryGeneration": target.entry_generation, "sourceInstanceId": tactical.source_id,
        });
        self.assembly_receipt(tactical.play_id.as_deref(), |engine| engine.record_benefit(record))
    }

    fn record_not_alone_damage(&mut self, target_id: &str, amount: i64) -> EngineResult<()> {
        let source = self.state.coordinated_attack.as_ref().map(|joint| joint.source_id.clone());
        let target = self.instance(target_id)?;
        let record = json!({
            "kind": "damage", "seatId": target.controller_seat, "amount": amount, "targetInstanceId": target_id,
            "targetEntryGeneration": target.entry_generation, "sourceInstanceId": source,
        });
        self.joint_attack_receipt(|engine| engine.record_benefit(record))
    }

    /// ts: `beginAttackDamage`: the attack's card action, which Not Alone's second attack shares.
    pub(super) fn attack_action(&mut self, actor: &str, attacker_id: &str) -> EngineResult<String> {
        if let Some(action) = self.not_alone_action() {
            return Ok(action.to_owned());
        }
        let action = self.begin_card_action(attacker_id, "attack")?;
        let Some(pair) = self.state.coordinated_attack.as_mut().and_then(|joint| joint.not_alone.as_mut()) else {
            return Ok(action);
        };
        pair.action_id = Some(action.clone());
        let attacker = self.instance(attacker_id)?;
        let record = json!({
            "kind": "tacticalAction", "seatId": actor, "amount": 1, "ruleEffectId": action,
            "targetInstanceId": attacker_id, "targetEntryGeneration": attacker.entry_generation,
            "effectSequence": attacker.rotation_sequence, "effectTurn": self.state.turn,
        });
        self.joint_attack_receipt(|engine| engine.record_benefit(record))?;
        Ok(action)
    }

    /// ts: `beginAttackDamage`: the Irrelevant fees of an attack in a conflict.
    pub(super) fn pay_attack_fee(&mut self, attacker_id: &str, index: usize) -> EngineResult<()> {
        let attacker = self.instance(attacker_id)?;
        let conflict = self.state.conflicts.get(index).ok_or(EngineError::Invariant("the attack's conflict"))?;
        let joined = self.not_alone_action().is_some_and(|action| {
            conflict.commitments.iter().any(|entry| {
                entry.instance_id == attacker_id && entry.card_action_id.as_deref() == Some(action)
            })
        });
        let fee = if joined { 0.0 } else { self.ongoing_participation_fee(attacker, conflict)? };
        if fee == 0.0 {
            return Ok(());
        }
        let payer = attacker.controller_seat.clone();
        let seat = faction(&self.state, &payer)?;
        let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
        if let Some(error) = self.pay_influence(&payer, fee)? {
            return Err(EngineError::Rejected(error));
        }
        if !self.not_alone_attack() {
            return Ok(());
        }
        let seat = faction(&self.state, &payer)?;
        let record = json!({
            "kind": "effectTextApplication", "seatId": payer,
            "amount": safe_integer(fee, "an Irrelevant fee")?,
            "ordinaryApplied": seat.applied_influence - ordinary,
            "temporaryApplied": temporary - seat.temporary_influence, "effectTurn": self.state.turn,
        });
        self.joint_attack_receipt(|engine| engine.record_benefit(record))
    }

    /// ts: `beginAttackDamage`: the participation Not Alone added, from `first` on, can be withdrawn.
    pub(super) fn record_not_alone_entry(
        &mut self,
        actor: &str,
        attacker_id: &str,
        index: usize,
        first: usize,
    ) -> EngineResult<()> {
        let serial = self.state.next_serial;
        let added = self.state.conflicts.get_mut(index)
            .and_then(|conflict| conflict.commitments.get_mut(first..))
            .unwrap_or_default();
        if added.is_empty() {
            return Ok(());
        }
        let id = format!("not-alone-entry-{serial}");
        for entry in added {
            entry.participation_change_id = Some(id.clone());
        }
        self.state.next_serial += 1;
        let record = json!({
            "kind": "participationWithdrawal", "seatId": actor, "amount": 1, "addedParticipationId": id,
            "targetInstanceId": attacker_id, "targetEntryGeneration": self.instance(attacker_id)?.entry_generation,
            "effectTurn": self.state.turn, "withdrawnCommitments": [],
        });
        self.joint_attack_receipt(|engine| engine.record_benefit(record))
    }

    // ts: Engine.masterHolders
    fn master_holders(&self, card: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut holders = Vec::new();
        if self.purge_mark_blocked(MarkName::Conspiracy)? {
            return Ok(holders);
        }
        let candidates = match self.def(card)?.primary_type {
            CardType::Character => vec![self.instance(&card.id)?],
            CardType::Fleet => leaders_for_fleet(&self.state, &card.id),
            CardType::Group | CardType::Location | CardType::Enhancement | CardType::Agenda | CardType::Event
            | CardType::Contingency | CardType::Conflict | CardType::Aftermath => Vec::new(),
        };
        for holder in candidates {
            if self.in_play(holder)
                && holder.controller_seat == card.controller_seat
                && self.simple_purgeable_total(holder, MarkName::Conspiracy)? >= self.required_purge(&holder.controller_seat, 1.0)?
            {
                holders.push(holder);
            }
        }
        Ok(holders)
    }

    // ts: Engine.masterPermission
    /// Whether the card ignores the race and faction restrictions of the conflict.
    pub(super) fn master_permission(&self, card: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        if self.citizen_permission(card)?
            || card.master_race_permission.iter().flatten().any(|grant| {
                grant.conflict_id == conflict.id
                    && grant.generation.0 == card.entry_generation as f64
                    && grant.turn.0 == self.state.turn as f64
            })
        {
            return Ok(true);
        }
        Ok(!self.context.master_strict
            && self.continuity_sources(ContinuityCardPolicy::MasterManipulation, false)?
                .iter().any(|source| source.controller_seat == card.controller_seat)
            && !self.master_holders(card)?.is_empty())
    }

    // ts: Engine.ensureMasterPermission
    /// A card that may join only by Master Manipulation purges a Conspiracy Mark for it first.
    pub(super) fn ensure_master_permission(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        joining_as_leader: bool,
    ) -> EngineResult<()> {
        if self.citizen_permission(self.instance(card_id)?)? {
            return Ok(());
        }
        let prior = std::mem::replace(&mut self.context.master_strict, true);
        let legal = self.joins_without_purge(card_id, conflict_id, joining_as_leader);
        self.context.master_strict = prior;
        if legal? {
            return Ok(());
        }
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        let source = self.continuity_sources(ContinuityCardPolicy::MasterManipulation, false)?.into_iter()
            .find(|source| source.controller_seat == card.controller_seat)
            .map(|source| (source.id.clone(), source.entry_generation));
        let mut options = Vec::new();
        for holder in self.master_holders(card)? {
            options.push(json!({
                "id": holder.id,
                "label": format!("Purge a Conspiracy Mark from {} to permit this participation", self.def(holder)?.name),
            }));
        }
        let (Some((source_id, source_generation)), false) = (source, options.is_empty()) else {
            return rejected("That racial or faction participation restriction still applies.");
        };
        let turn = self.state.turn;
        let parts = vec![json!(card_id), json!(generation), json!(conflict_id), json!(turn)];
        let Some(holder) =
            self.continuity_rule_decision(actor, &source_id, "master-participation", parts, options, false)?
        else {
            return Ok(());
        };
        let purge = literal(json!({"op": "purgeMark", "mark": "conspiracy", "amount": 1}))?;
        self.apply_ops(actor, &source_id, &[purge], &[holder])?;
        let grant = literal(json!({
            "conflictId": conflict_id, "generation": generation, "turn": turn,
            "sourceId": source_id, "sourceGeneration": source_generation,
        }))?;
        self.instance_mut(card_id)?.master_race_permission.get_or_insert_default().push(grant);
        Ok(())
    }

    fn joins_without_purge(&self, card_id: &str, conflict_id: &str, joining_as_leader: bool) -> EngineResult<bool> {
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("ensureMasterPermission: the conflict"))?;
        self.participation_text_allows(self.instance(card_id)?, conflict, joining_as_leader)
    }
}
