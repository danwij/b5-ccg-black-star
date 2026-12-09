//! Withdrawing an attacked fleet (gameplay spine, milestone 40): the offer made before an attack on
//! a fleet is resolved, and its answer. The `withdrawParticipation` op it applies is translated
//! here for this fleet source only.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::faction,
    response_window::AboutToAttack,
};
use crate::model::{
    CardInstance, CardType, CommitmentRole, ConflictStateStatus, PendingChoice,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn wire<T: serde::Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("a withdrawal record: {error}")))
}

impl Engine {
    // ts: Engine.fleetWithdrawalSources
    pub(crate) fn fleet_withdrawal_sources(&self) -> EngineResult<Vec<&CardInstance>> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(Vec::new());
        };
        let Some(target) = self.state.instances.get(&context.target_id) else {
            return Ok(Vec::new());
        };
        if !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Fleet
            || !self.state.conflicts.iter().any(|conflict| {
                conflict.id == context.conflict_id
                    && conflict.status == ConflictStateStatus::Initiated
            })
        {
            return Ok(Vec::new());
        }
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source)
                || source.rotated
                || source.neutralized
                || source.neutralized_at_turn == Some(self.state.turn)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(race) = self
                .behavior(source)?
                .and_then(|b| b.character.as_ref()?.withdraw_attacked_fleet_race.clone())
            else {
                continue;
            };
            let seat = source.controller_seat.as_str();
            if self.loyal_to(target, Some(&race))?
                && !context
                    .withdrawal_declined
                    .iter()
                    .flatten()
                    .any(|declined| declined == seat)
                && self.can_rotate_for_activation(source, seat)?
                && self.payment_spendable(faction(&self.state, seat)?)?
                    >= self.host_rotate_influence_cost(source)?
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.promptFleetWithdrawal
    /// Whether a seat was asked.
    pub(crate) fn prompt_fleet_withdrawal(&mut self) -> EngineResult<bool> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(false);
        };
        let target_id = context.target_id.clone();
        let sources = self.fleet_withdrawal_sources()?;
        let Some(actor) = self.turn_order().into_iter().find(|seat| {
            sources
                .iter()
                .any(|source| &source.controller_seat == seat)
        }) else {
            return Ok(false);
        };
        let mut options = vec![json!({ "id": "decline", "label": "Do not withdraw" })];
        let mut entries = Map::new();
        let mut ids = Vec::new();
        for source in sources.iter().filter(|s| s.controller_seat == actor) {
            options.push(json!({
                "id": source.id,
                "label": format!("Rotate {} and withdraw", self.def(source)?.name),
            }));
            entries.insert(source.id.clone(), json!(source.entry_generation));
            ids.push(source.id.clone());
        }
        let generation = self
            .state
            .instances
            .get(&target_id)
            .ok_or(EngineError::Invariant("the attacked fleet"))?
            .entry_generation;
        let mut partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": true,
            "visibility": "public",
            "prompt": "Rotate a character to withdraw the attacked Narn fleet and prevent the exchange?",
            "publicPrompt": format!("{} may withdraw the attacked fleet.", self.name(&actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        // `singleQuestionSource`
        if let [only] = ids.as_slice()
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), json!(only));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("fleet-withdrawal"));
        resume.insert("targetId".to_owned(), json!(target_id));
        resume.insert("targetGeneration".to_owned(), json!(generation));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishFleetWithdrawal
    pub(crate) fn finish_fleet_withdrawal(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        id: &str,
    ) -> EngineResult<()> {
        let resumed = |key: &str| pending.resume.get(key);
        let context = self.state.attack_context.clone();
        let target = context
            .as_ref()
            .and_then(|c| self.state.instances.get(&c.target_id))
            .filter(|target| {
                resumed("targetId").and_then(Value::as_str) == Some(target.id.as_str())
                    && resumed("targetGeneration").and_then(Value::as_i64)
                        == Some(target.entry_generation)
            })
            .map(|target| target.id.clone());
        let (Some(context), Some(target_id)) = (context, target) else {
            return rejected("That attacked fleet changed.");
        };
        let attacking_seat = context
            .actor
            .clone()
            .ok_or(EngineError::Invariant("an attack without an actor"))?;
        if id == "decline" {
            self.state
                .attack_context
                .as_mut()
                .ok_or(EngineError::Invariant("an attack context"))?
                .withdrawal_declined
                .get_or_insert_default()
                .push(actor.to_owned());
            if self.prompt_fleet_withdrawal()? {
                return Ok(());
            }
            let about = AboutToAttack {
                attacker: &context.attacker_id,
                target: &context.target_id,
                conflict: &context.conflict_id,
            };
            if self.any_pre_attack_response(&about)? {
                return self.open_pre_attack_responses();
            }
            let option = context
                .attack_option
                .as_deref()
                .ok_or(EngineError::Invariant("an attack without an option"))?;
            return self.resume_attack_damage(&attacking_seat, option);
        }
        let generation = resumed("entries")
            .and_then(|entries| entries.get(id))
            .and_then(Value::as_i64);
        let source = self
            .fleet_withdrawal_sources()?
            .into_iter()
            .find(|c| {
                c.id == id && c.controller_seat == actor && Some(c.entry_generation) == generation
            })
            .map(|c| c.id.clone());
        let Some(source) = source else {
            return rejected("That withdrawal source changed.");
        };
        self.rotate_for_cost(&source, actor)?;
        if let Some(index) = self
            .state
            .conflicts
            .iter()
            .position(|conflict| conflict.id == context.conflict_id)
        {
            let behavior = self
                .state
                .conflicts
                .get(index)
                .map(|conflict| conflict.behavior_id.clone())
                .ok_or(EngineError::Invariant("a withdrawal conflict"))?;
            self.withdraw_fleet(actor, &source, &target_id, &context.conflict_id)?;
            if get_behavior(Some(&behavior))?
                .and_then(|b| b.conflict.as_ref().and_then(|c| c.racial_fleet_skirmish))
                == Some(true)
            {
                self.withdraw_fleet(actor, &source, &context.attacker_id, &context.conflict_id)?;
            } else {
                let previous = context.prior_commitments.clone().unwrap_or_default();
                let commitments = &mut self
                    .state
                    .conflicts
                    .get_mut(index)
                    .ok_or(EngineError::Invariant("a withdrawal conflict"))?
                    .commitments;
                let attacker = context.attacker_id.as_str();
                commitments.retain(|e| {
                    e.instance_id != attacker
                        || previous
                            .iter()
                            .any(|p| p.instance_id == e.instance_id && p.role == e.role)
                });
                commitments.retain(|e| {
                    e.role != CommitmentRole::Leader
                        || e.leading_fleet_id.as_deref() != Some(attacker)
                        || previous.iter().any(|p| {
                            p.role == CommitmentRole::Leader && p.instance_id == e.instance_id
                        })
                });
            }
        }
        self.state.attack_context = None;
        self.note_chance(&attacking_seat, true)?;
        self.after_action(&attacking_seat, true)
    }

    // ts: Engine.applyOps with the one `withdrawParticipation` op a fleet withdrawal applies
    /// A fleet of either side leaves `conflict_id` with its leaders and stops contesting it.
    fn withdraw_fleet(
        &mut self,
        actor: &str,
        source_id: &str,
        fleet_id: &str,
        conflict_id: &str,
    ) -> EngineResult<()> {
        let targets = [fleet_id.to_owned()];
        if !self.card_targets_accept(actor, source_id, &[fleet_id], &targets)? {
            return Ok(());
        }
        let Some(fleet) = self.state.instances.get(fleet_id) else {
            return rejected("Choose an eligible card in play.");
        };
        if self.def(fleet)?.primary_type != CardType::Fleet || !self.in_play(fleet) {
            return rejected("Choose an eligible card in play.");
        }
        let generation = fleet.entry_generation;
        let leaves = |e: &crate::model::Commitment| {
            e.instance_id == fleet_id || e.leading_fleet_id.as_deref() == Some(fleet_id)
        };
        let touched = |c: &crate::model::ConflictState| {
            c.status == ConflictStateStatus::Initiated && c.id == conflict_id
        };
        let mut withdrawn = Vec::new();
        for conflict in self.state.conflicts.iter().filter(|c| touched(c)) {
            for entry in conflict.commitments.iter().filter(|e| leaves(e)) {
                withdrawn.push(json!({ "conflictId": conflict.id, "entry": wire(entry)? }));
            }
        }
        let suppression = format!("withdraw-contest-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.record_benefit(json!({
            "kind": "participationWithdrawal",
            "seatId": actor,
            "amount": withdrawn.len(),
            "targetInstanceId": fleet_id,
            "targetEntryGeneration": generation,
            "withdrawnCommitments": withdrawn,
            "effectTurn": self.state.turn,
            "contestSuppressionId": suppression,
        }))?;
        let contests = |e: &crate::model::Commitment| {
            e.attacked_during_conflict == Some(true)
                || matches!(e.role, CommitmentRole::Attack | CommitmentRole::Oppose)
        };
        for index in 0..self.state.conflicts.len() {
            let Some(conflict) = self.state.conflicts.get(index).filter(|c| touched(c)) else {
                continue;
            };
            let contested = conflict
                .commitments
                .iter()
                .any(|e| e.instance_id == fleet_id && contests(e));
            let mut kept = conflict.commitments.clone();
            kept.retain(|e| !leaves(e));
            let mut fleet_contests = false;
            for entry in kept.iter().filter(|e| contests(e)) {
                if let Some(card) = self.state.instances.get(&entry.instance_id) {
                    fleet_contests |= self.def(card)?.primary_type == CardType::Fleet;
                }
            }
            if contested && !fleet_contests {
                for entry in kept.iter_mut().filter(|e| contests(e)) {
                    entry
                        .contest_suppressed_by
                        .get_or_insert_default()
                        .push(suppression.clone());
                }
            }
            self.state
                .conflicts
                .get_mut(index)
                .ok_or(EngineError::Invariant("a withdrawal conflict"))?
                .commitments = kept;
        }
        self.record_babylon_milestone()
    }
}
