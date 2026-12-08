//! Play legality and the effects behind it (gameplay spine, milestone 42): Pushed to War,
//! Over the Brink, free trade, ready actions and the Monitored Deal's paid rotation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{CardInstance, CardType, ReadyActionSpec, ShadowOrVorlon, ZoneName, js};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.pushedWarLegal
    pub(crate) fn pushed_war_legal(&self, actor: &str, target: &str) -> EngineResult<bool> {
        if actor == target || !active_factions(&self.state).any(|f| f.seat_id == target) {
            return Ok(false);
        }
        let ours = faction(&self.state, actor)?;
        let theirs = faction(&self.state, target)?;
        let mut threshold = 5.0;
        if self.faction_mark_total(ours, crate::model::MarkName::Vorlon)? > 0.0 {
            let shadow = self.faction_mark_total(theirs, crate::model::MarkName::Shadow)?;
            threshold -= (shadow / 2.0).floor();
        }
        if self.faction_mark_total(ours, crate::model::MarkName::Shadow)? > 0.0 {
            let vorlon = self.faction_mark_total(theirs, crate::model::MarkName::Vorlon)?;
            threshold -= (vorlon / 2.0).floor();
        }
        Ok(self.tension_toward_seat(actor, target)? >= threshold)
    }

    // ts: Engine.brinkPaymentLegal
    pub(crate) fn brink_payment_legal(&self, amount: f64) -> EngineResult<bool> {
        if self.state.shadow_vorlon_influence_locked
            || self.state.shadow_war
            || amount.fract() != 0.0
            || amount < 0.0
        {
            return Ok(false);
        }
        let elder = self
            .permanent_elder(ShadowOrVorlon::Shadow)
            .max(self.permanent_elder(ShadowOrVorlon::Vorlon));
        Ok(elder as f64 + (amount / 4.0).floor() >= self.reader().shadow_war_threshold()?)
    }

    /// A seat is a party to an active state of Free Trade (`activeFreeTrade`).
    pub(crate) fn has_free_trade(&self, actor: &str) -> EngineResult<bool> {
        for relation in &self.state.relations {
            if self.reader().active_free_trade(relation)?
                && relation.parties.iter().any(|party| party == actor)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.readyTargetLegal
    pub(crate) fn ready_target_legal(
        &self,
        actor: &str,
        spec: &ReadyActionSpec,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let own = target.controller_seat == actor;
        // `preserve` keeps the leading action, so the led fleet retains its ability.
        if !self.in_play(target)
            || self.ready_target_blocked_except_led_fleet(target)?
            || (!spec.preserve && self.led_fleet_would_neutralize_on_ready(target)?)
            || !target.rotated
            || (spec.own == Some(true) && !own)
            || (spec.other_controller == Some(true) && own)
            || (spec.inner_circle == Some(true) && target.zone != ZoneName::InnerCircle)
            || (self.def(target)?.primary_type != CardType::Character && target.neutralized)
        {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(target.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.host_ready_double_printed_cost_and_discard == Some(true)
                    })
                })
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.readyActionCost
    pub(crate) fn ready_action_cost(
        &self,
        spec: &ReadyActionSpec,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        let Some(cost) = spec.cost else {
            return Ok(0.0);
        };
        let definition = self.def(target)?;
        let cost = serde_json::to_value(cost).map_err(|error| {
            EngineError::Unrepresentable(format!("a ready cost did not serialize: {error}"))
        })?;
        match cost.as_str() {
            Some("highestAbility") => {
                let mut highest: f64 = 0.0;
                for ability in crate::model::ABILITIES {
                    highest = highest.max(self.reader().current_ability(
                        target,
                        &definition,
                        ability,
                    )?);
                }
                Ok(highest)
            }
            Some("halfPrintedCost") => Ok(definition
                .printed_cost
                .map_or(f64::INFINITY, |printed| (printed as f64 / 2.0).ceil())),
            _ => Ok(0.0),
        }
    }

    // ts: Engine.beginReadyAction and Engine.finishReadyAction
    /// The fixed Hunted cost has an ordinary controller-paid choice.
    pub(crate) fn begin_ready_action(
        &mut self,
        actor: &str,
        source: &str,
        target_id: &str,
        spec: &ReadyActionSpec,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        if !self.ready_target_legal(actor, spec, target)? {
            return rejected("That card cannot be readied.");
        }
        let generation = target.entry_generation;
        let rotation = target.rotation_sequence;
        let cost = self.hunted_ready_cost(target)?;
        let controller = target.controller_seat.clone();
        let name = self.def(target)?.name.clone();
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let mut receipt = Map::new();
        let only = spec.withdraw_only_conflict.as_deref();
        receipt.insert(
            "withdrawn".to_owned(),
            Value::from(spec.withdraw == Some(true) || js::truthy_str(only)),
        );
        receipt.insert("targetId".to_owned(), Value::from(target_id));
        receipt.insert("generation".to_owned(), Value::from(generation));
        receipt.insert("turn".to_owned(), Value::from(self.state.turn));
        if let Some(rotation) = rotation {
            receipt.insert("rotationSequence".to_owned(), Value::from(rotation));
        }
        receipt.insert("dispositions".to_owned(), json!([]));
        receipt.insert("applied".to_owned(), Value::from(false));
        let operation = literal(json!({
            "id": format!("op-{serial}"),
            "kind": "readyAction",
            "seatId": actor,
            "amount": 1,
            "targetInstanceId": target_id,
            "targetEntryGeneration": generation,
            "reversible": true,
            "reversed": false,
            "readyReceipt": receipt,
        }))?;
        self.state.operations.push(operation);
        let index = self.state.operations.len().saturating_sub(1);
        if cost <= 0.0 {
            return self.finish_ready_action(index, target_id, spec);
        }
        let mut options = Vec::new();
        if self.payment_spendable(faction(&self.state, &controller)?)? >= cost {
            options.push(json!({"id": "pay", "label": format!("Apply {cost} influence")}));
        }
        options.push(json!({"id": "decline", "label": "Leave rotated"}));
        let resume = literal(json!({
            "flow": "ready-action-cost", "operationId": format!("op-{serial}"),
            "spec": spec, "cost": crate::model::JsNumber(cost), "controller": controller,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": controller, "kind": "list",
            "optional": false, "visibility": "public", "options": options, "min": 1, "max": 1,
            "prompt": format!("Apply {cost} influence to ready {name}?"),
            "publicPrompt": "A player is deciding whether to pay a ready cost.",
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn hunted_ready_cost(&self, target: &CardInstance) -> EngineResult<f64> {
        if self.reader().has_active_group_suppression(target) {
            return Err(EngineError::Unsupported("hostReadyInfluenceCost: group suppression"));
        }
        let mut cost = 0.0;
        for attached in self.reader().attached_cards(&target.id) {
            if attached.attached_to.as_deref() != Some(target.id.as_str()) {
                continue;
            }
            let Some(behavior) = self.behavior(attached)? else {
                continue;
            };
            if behavior.enhancement.as_ref().is_some_and(|e| e.host_ready_round_cost.is_some())
                || behavior.aftermath.as_ref().is_some_and(|a| {
                    a.recovery_constraint == Some(crate::model::AftermathBehaviorRecoveryConstraint::Fame)
                        || a.host_ready_double_printed_cost_and_discard == Some(true)
                        || a.host_ready_influence_cost.is_some() && behavior.id != "aftermath.hunted"
                })
            {
                return Err(EngineError::Unsupported("finishReady: a ready cost"));
            }
            if behavior.id == "aftermath.hunted" && !attached.neutralized
                && matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                cost += behavior.aftermath.as_ref().and_then(|a| a.host_ready_influence_cost)
                    .map_or(0.0, |amount| amount.0);
            }
        }
        Ok(cost)
    }

    pub(super) fn answer_hunted_ready_cost(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let psi = resume.get("monitoredPsi").is_some_and(|flag| flag.as_bool() == Some(true));
        let getaway = resume.get("responseGetaway");
        if !psi && getaway.is_none() && self.state.event_ready_queue.is_some() {
            return Err(EngineError::Unsupported("ready-action-cost: a nested ready effect"));
        }
        let changed = || EngineError::Rejected("That ready-cost choice changed.".to_owned());
        let index = self.state.operations.iter().position(|op| {
            resume.get("operationId").and_then(Value::as_str) == Some(op.id.as_str())
                && op.kind == crate::model::OperationKind::ReadyAction && !op.reversed
        }).ok_or_else(changed)?;
        let receipt = self.state.operations.get(index).and_then(|op| op.ready_receipt.as_ref())
            .filter(|receipt| !receipt.applied).ok_or_else(changed)?;
        let target_id = receipt.target_id.clone();
        let target = self.instance(&target_id)?;
        let spec: ReadyActionSpec = literal(resume.get("spec").cloned().ok_or_else(changed)?)?;
        let mut legal_spec = spec.clone();
        legal_spec.own = Some(false);
        legal_spec.other_controller = Some(false);
        if target.entry_generation != receipt.generation || target.controller_seat != actor
            || resume.get("controller").and_then(Value::as_str) != Some(actor)
            || !self.ready_target_legal(actor, &legal_spec, target)?
        {
            return Err(changed());
        }
        if option == "pay" {
            let cost = self.hunted_ready_cost(target)?;
            if resume.get("cost").and_then(Value::as_f64) != Some(cost) {
                return rejected("That ready cost changed.");
            }
            if let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.finish_ready_action(index, &target_id, &spec)?;
        }
        if psi && let Some(queue) = self.state.monitored_psi.as_mut() {
            queue.readying = Some(false);
            if !queue.entries.is_empty() {
                queue.entries.remove(0);
            }
            return self.prompt_monitored_psi();
        }
        if let Some(getaway) = getaway.filter(|_| !psi) {
            return self.finish_card_effect_choice(actor, "leave", &literal(getaway.clone())?);
        }
        Ok(())
    }

    // ts: setActionDisposition (action-lifetime.ts).
    pub(super) fn set_action_disposition(
        &mut self, source: &str, generation: i64, preserve: bool,
    ) -> Option<Value> {
        let action = self.state.source_actions.iter_mut().flatten().rev()
            .find(|action| action.source_id == source && action.generation == generation)?;
        let before = json!({ "canceled": action.canceled, "preserved": action.preserved });
        let revision = action.disposition_revision.unwrap_or(0) + 1;
        action.disposition_revision = Some(revision);
        action.canceled = !preserve;
        action.preserved = preserve;
        Some(json!({
            "actionId":action.id,"sourceId":source,"generation":generation,"revision":revision,
            "before":before,"after":{"canceled":!preserve,"preserved":preserve},
        }))
    }

    fn finish_ready_action(
        &mut self,
        index: usize,
        target_id: &str,
        spec: &ReadyActionSpec,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?.clone();
        let generation = target.entry_generation;
        if !target.rotated {
            return rejected("That ready target changed.");
        }
        let committed = |entry: &crate::model::Commitment| {
            entry.instance_id == target_id
                && entry.entry_generation.is_none_or(|g| g == generation)
        };
        // Migrate pre-ledger participation before adding the guard.
        let joined: Vec<(String, bool)> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| conflict.commitments.iter().any(committed))
            .map(|conflict| {
                let supported = conflict.commitments.iter().any(|entry| {
                    committed(entry) && entry.role == crate::model::CommitmentRole::Support
                });
                (conflict.id.clone(), supported)
            })
            .collect();
        for (conflict_id, supported) in joined {
            self.note_participation_history(target_id, generation, &conflict_id, supported)?;
        }
        let action_id = match self.latest_card_action(target_id, generation) {
            Some(action) => action.id.clone(),
            None => {
                guard_sustained(&target)?;
                let role = self
                    .state
                    .conflicts
                    .iter()
                    .flat_map(|conflict| &conflict.commitments)
                    .find(|entry| entry.instance_id == target_id)
                    .map(|entry| entry.role);
                let key = match (target.leader_of.as_deref(), role) {
                    (Some(leader), _) if !leader.is_empty() => "lead".to_owned(),
                    (_, Some(role)) => super::monitored_contracts::wire(&role)?,
                    _ => "rotation".to_owned(),
                };
                let id = self.begin_card_action(target_id, &key)?;
                let fleet = target.leader_of.clone().filter(|fleet| !fleet.is_empty());
                let fleet_generation = fleet
                    .as_ref()
                    .and_then(|fleet| self.state.instances.get(fleet))
                    .map(|fleet| fleet.entry_generation);
                for action in self.state.source_actions.iter_mut().flatten() {
                    if action.id == id {
                        action.leading_fleet_id = fleet.clone();
                        action.leading_fleet_generation = fleet_generation;
                    }
                }
                for conflict in &mut self.state.conflicts {
                    for entry in &mut conflict.commitments {
                        if entry.instance_id == target_id
                            && entry.card_action_id.as_deref().is_none_or(str::is_empty)
                        {
                            entry.card_action_id = Some(id.clone());
                        }
                    }
                }
                id
            }
        };
        let disposition = self.set_action_disposition(target_id, generation, spec.preserve);
        let withdraw = spec.withdraw == Some(true);
        let mut canceled = None;
        if !spec.preserve || withdraw {
            let mut entries = Vec::new();
            for conflict in &mut self.state.conflicts {
                if withdraw && conflict.status != crate::model::ConflictStateStatus::Initiated {
                    continue;
                }
                let only = spec.withdraw_only_conflict.as_deref() == Some(conflict.id.as_str());
                let leaves = |entry: &crate::model::Commitment| {
                    if withdraw || only {
                        entry.instance_id == target_id
                            || entry.leading_fleet_id.as_deref() == Some(target_id)
                    } else {
                        entry.card_action_id.as_deref() == Some(action_id.as_str())
                    }
                };
                for entry in conflict.commitments.iter().filter(|entry| leaves(entry)) {
                    entries.push(json!({ "conflictId": conflict.id, "entry": entry }));
                }
                conflict.commitments.retain(|entry| !leaves(entry));
            }
            canceled = Some(entries);
        }
        let target = self.instance(target_id)?;
        let blocked = if spec.preserve {
            self.ready_target_blocked_except_led_fleet(target)?
        } else {
            self.host_readying_blocked(target)?
        };
        let mut guard_id = None;
        let mut ban_id = None;
        if !blocked {
            self.instance_mut(target_id)?.rotated = false;
            let only = spec
                .no_repeat_only_conflict
                .clone()
                .filter(|id| !id.is_empty());
            if spec.no_repeat_conflict == Some(true) || only.is_some() {
                let id = format!("ready-guard-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let mut value = Map::new();
                value.insert("id".to_owned(), Value::from(id.as_str()));
                value.insert("turn".to_owned(), Value::from(self.state.turn));
                value.insert("generation".to_owned(), Value::from(generation));
                if let Some(conflict) = &spec.no_repeat_only_conflict {
                    value.insert("conflictId".to_owned(), Value::from(conflict.as_str()));
                }
                let entry = literal(Value::Object(value))?;
                self.instance_mut(target_id)?
                    .participation_guards
                    .get_or_insert_default()
                    .push(entry);
                guard_id = Some(id);
            }
            if spec.ban_previous_action == Some(true) {
                let id = format!("action-ban-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let key = self
                    .latest_card_action(target_id, generation)
                    .map(|action| action.key.clone())
                    .ok_or(EngineError::Invariant("a banned action is missing"))?;
                let entry = literal(json!({
                    "id": id,
                    "sourceId": target_id,
                    "generation": generation,
                    "turn": self.state.turn,
                    "key": key,
                }))?;
                self.state.action_bans.get_or_insert_default().push(entry);
                ban_id = Some(id);
            }
        }
        let operation = self
            .state
            .operations
            .get_mut(index)
            .ok_or(EngineError::Invariant("the ready operation is gone"))?;
        let mut receipt = serde_json::to_value(&operation.ready_receipt).map_err(|error| {
            EngineError::Unrepresentable(format!("a ready receipt did not serialize: {error}"))
        })?;
        let fields = receipt
            .as_object_mut()
            .ok_or(EngineError::Invariant("a ready receipt is missing"))?;
        fields.insert("latestActionId".to_owned(), Value::from(action_id));
        if let Some(disposition) = disposition {
            fields.insert("dispositions".to_owned(), json!([disposition]));
        }
        if let Some(canceled) = canceled {
            fields.insert("canceledCommitments".to_owned(), Value::from(canceled));
        }
        if !blocked {
            fields.insert("applied".to_owned(), Value::from(true));
        }
        if let Some(id) = guard_id {
            fields.insert("guardId".to_owned(), Value::from(id));
        }
        if let Some(id) = ban_id {
            fields.insert("banId".to_owned(), Value::from(id));
        }
        operation.ready_receipt = Some(literal(receipt)?);
        Ok(())
    }

    // ts: Engine.rotateMonitoredCost
    pub(crate) fn rotate_monitored_cost(
        &mut self,
        actor: &str,
        source_id: &str,
        monitor_id: &str,
    ) -> EngineResult<()> {
        let monitor = self.instance(monitor_id)?;
        let generation = monitor.entry_generation;
        let before = monitor.rotation_sequence;
        let action = self
            .latest_card_action(monitor_id, generation)
            .map(|action| action.id.clone());
        self.rotate_for_cost(monitor_id, actor)?;
        let sequence = match self.instance(monitor_id)?.rotation_sequence {
            Some(sequence) if Some(sequence) != before => sequence,
            _ => return rejected("Monitored Deal requires a fresh paid character rotation."),
        };
        let mut opening = Map::new();
        opening.insert("actor".to_owned(), Value::from(actor));
        opening.insert("sourceId".to_owned(), Value::from(source_id));
        opening.insert(
            "sourceGeneration".to_owned(),
            Value::from(self.instance(source_id)?.entry_generation),
        );
        opening.insert(
            "monitor".to_owned(),
            json!({ "id": monitor_id, "generation": generation }),
        );
        opening.insert("rotationSequence".to_owned(), Value::from(sequence));
        if let Some(action) = action {
            opening.insert("rotationActionId".to_owned(), Value::from(action));
        }
        opening.insert("operationIds".to_owned(), json!([]));
        self.state.monitored_opening = Some(literal(Value::Object(opening))?);
        self.queue_monitored_psi(monitor_id)
    }

    // ts: Engine.beginMonitoredOpening
    pub(crate) fn begin_monitored_opening(
        &self,
        actor: &str,
        source_id: &str,
        monitor_id: Option<&str>,
    ) -> EngineResult<()> {
        let paid = self.state.monitored_opening.as_ref().is_some_and(|receipt| {
            receipt.actor == actor
                && receipt.source_id == source_id
                && Some(receipt.monitor.id.as_str()) == monitor_id
        });
        if !paid {
            return rejected("Monitored Deal requires its actual paid character rotation receipt.");
        }
        Ok(())
    }

    // ts: Engine.promptMonitoredOpening
    pub(crate) fn prompt_monitored_opening(&mut self) -> EngineResult<()> {
        let Some(mut opening) = self.state.monitored_opening.clone() else {
            return Ok(());
        };
        let source = self.state.instances.get(&opening.source_id);
        let play = self
            .state
            .event_plays
            .iter()
            .rev()
            .find(|play| play.source_instance_id.as_deref() == Some(opening.source_id.as_str()) && !play.reversed);
        let (Some(source), Some(play)) = (source, play) else {
            return rejected("The Monitored Deal source event has not completed.");
        };
        opening.source_generation = source.entry_generation;
        let play_id = play.id.clone();
        if opening.operation_ids.is_empty() {
            let start = self.state.operations.len();
            let prior = self.context.recording_event_effects;
            self.context.recording_event_effects = true;
            let recorded = self.record_benefit(json!({
                "kind": "monitoredSource",
                "seatId": opening.actor,
                "amount": 1,
                "sourceInstanceId": opening.source_id,
                "monitoredSource": {
                    "sourcePlayId": play_id,
                    "toReversed": true,
                    "monitor": opening.monitor,
                    "rotationSequence": opening.rotation_sequence,
                    "rotationTurn": self.state.turn,
                },
            }));
            self.context.recording_event_effects = prior;
            recorded?;
            // `rotationActionId` is absent when the monitor had no earlier action.
            if let Some(action) = opening.rotation_action_id.clone()
                && let Some(operation) = self.state.operations.get_mut(start)
                && let Some(receipt) = operation.monitored_source.as_mut()
            {
                receipt.rotation_action_id = Some(action);
            }
            let added: Vec<String> = self
                .state
                .operations
                .iter()
                .skip(start)
                .filter(|operation| operation.causal_rule_id.is_none())
                .map(|operation| operation.id.clone())
                .collect();
            let operations = &self.state.operations;
            let play = self
                .state
                .event_plays
                .iter_mut()
                .find(|play| play.id == play_id)
                .ok_or(EngineError::Invariant("the Monitored Deal play is gone"))?;
            play.operation_ids.extend(added);
            opening.operation_ids = play
                .operation_ids
                .iter()
                .filter(|id| {
                    operations.iter().any(|operation| {
                        operation.id == **id
                            && super::monitored_contracts::wire(&operation.kind)
                                .is_ok_and(|kind| kind == "monitoredSource")
                    })
                })
                .cloned()
                .collect();
        }
        let actor = opening.actor.clone();
        let source_id = opening.source_id.clone();
        let source_generation = opening.source_generation;
        self.state.monitored_opening = Some(opening);
        let name = self.name(&actor);
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Authorize a private structured deal with another player this Action Round?",
            "publicPrompt": format!("{name} is deciding whether to negotiate."),
            "options": [
                { "id": "no", "label": "No deal; keep the completed play and rotation" },
                { "id": "yes", "label": "Yes; open the private deal composer" },
            ],
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("monitored-deal-start"));
        resume.insert("sourceId".to_owned(), Value::from(source_id));
        resume.insert(
            "sourceGeneration".to_owned(),
            Value::from(source_generation),
        );
        resume.insert("playId".to_owned(), Value::from(play_id));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }
}

/// A sustained ability would travel with the new action record, which is not translated.
fn guard_sustained(target: &CardInstance) -> EngineResult<()> {
    if target.sustained_ability.is_some() {
        return Err(EngineError::Unsupported("finishReadyAction: a sustained ability"));
    }
    Ok(())
}
