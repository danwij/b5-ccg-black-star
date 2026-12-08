//! Heroic Aid's paired fleet and leader admission.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, CardInstance, CardInstanceRecoveryEventChoice, CardType, ConflictStateStatus,
    EffectOp, JsNumber, PendingChoice, RecoveryEventKind, RecoveryEventPlan,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.recoveryEventPlans, Return to Ideals.
    pub(super) fn return_to_ideals_plans(&self, actor: &str) -> EngineResult<Vec<RecoveryEventPlan>> {
        use crate::model::ZoneName;
        let mut agendas = controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Agenda);
        let occupied = agendas.next();
        let major = |card: &CardInstance| -> EngineResult<bool> {
            Ok(self.behavior(card)?.is_some_and(|behavior| {
                behavior.agenda.as_ref().is_some_and(|agenda| agenda.major)
            }))
        };
        if let Some(agenda) = occupied
            && (agendas.next().is_some() || !major(agenda)?)
        {
            return Ok(Vec::new());
        }
        let seat = faction(&self.state, actor)?;
        let mut plans = Vec::new();
        for card in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Discard) {
            if self.def(card)?.primary_type != CardType::Agenda || (occupied.is_some() && !major(card)?) {
                continue;
            }
            let mut hand = card.clone();
            hand.zone = ZoneName::Hand;
            if self.can_sponsor(seat, &hand, false, true)?
                && !self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
            {
                plans.push(RecoveryEventPlan {
                    kind: RecoveryEventKind::Ideals, mode: "agenda".to_owned(),
                    target_id: card.id.clone(), target_generation: card.entry_generation,
                    payer_id: None, payer_generation: None, marks: 0, conflict_id: None,
                });
            }
        }
        Ok(plans)
    }

    pub(super) fn prepare_return_to_ideals(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let plans = self.return_to_ideals_plans(actor)?;
        if plans.is_empty() {
            return rejected("No legal recovery event target remains.");
        }
        if let Some(saved) = source.recovery_event_choice.as_ref() {
            if saved.generation != generation || !plans.contains(&saved.plan) {
                return rejected("That recovery selection changed.");
            }
            let saved = self.instance_mut(source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("Return to Ideals: recovery plan"))?;
            match &saved.marks {
                None => saved.marks = Some(Vec::new()),
                Some(marks) if !marks.is_empty() => return rejected("The chosen mark payment changed."),
                Some(_) => {}
            }
            return Ok(false);
        }
        let mut options = Vec::with_capacity(plans.len());
        for (index, plan) in plans.iter().enumerate() {
            let agenda = self.instance(&plan.target_id)?;
            options.push(json!({"id":index.to_string(), "label":format!("agenda: {}", self.def(agenda)?.name)}));
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Choose the event's target and effect.",
            "publicPrompt": format!("{} is choosing a recovery effect.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "recovery-plan", "sourceId": source_id, "generation": generation, "plans": plans,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn apply_return_to_ideals(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        use crate::model::ZoneName;
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation
                && choice.plan.kind == RecoveryEventKind::Ideals && choice.plan.marks == 0
                && choice.return_paid.is_none() && choice.marks.as_ref().is_some_and(Vec::is_empty))
            .ok_or(EngineError::Invariant("Return to Ideals: committed recovery plan"))?;
        let target = self.instance(&saved.plan.target_id)?;
        if target.zone != ZoneName::Discard || target.owner_seat != actor
            || target.entry_generation != saved.plan.target_generation || self.def(target)?.primary_type != CardType::Agenda
        {
            return rejected("That recovery selection changed.");
        }
        let target_id = target.id.clone();
        let prior: Vec<_> = controlled(&self.state.instances, actor)
            .filter(|card| card.zone == ZoneName::Agenda).map(|card| card.id.clone()).collect();
        self.sponsor_recovered_agenda(actor, &target_id)?;
        self.record_benefit(json!({
            "kind": "eventEntry", "entryOrigin": "discard", "seatId": actor, "amount": 1,
            "targetInstanceId": target_id, "targetEntryGeneration": self.instance(&target_id)?.entry_generation,
            "sourceInstanceId": source_id,
        }))?;
        if prior.iter().any(|id| self.state.instances.get(id).is_some_and(|card| card.zone == ZoneName::Removed)) {
            self.instance_mut(source_id)?.event_irreversible_reason =
                Some("The old Major Agenda was removed by replacement (REV03).".to_owned());
        }
        Ok(())
    }

    // ts: Engine.recoveryEventPlans, Triple-cross.
    pub(super) fn triple_cross_plans(&self, actor: &str) -> EngineResult<Vec<RecoveryEventPlan>> {
        use crate::model::{CommitmentRole, MarkName};
        let mark = MarkName::Conspiracy;
        let mut plans = Vec::new();
        let mut capacity = None;
        for conflict in self.state.conflicts.iter().filter(|conflict| {
            conflict.initiator_seat == actor && conflict.status == ConflictStateStatus::Initiated
        }) {
            for entry in conflict.commitments.iter().filter(|entry| entry.role == CommitmentRole::Oppose) {
                let Some(card) = self.state.instances.get(&entry.instance_id) else {
                    continue;
                };
                if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character
                    || entry.entry_generation.is_some_and(|generation| generation != card.entry_generation)
                    || !super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                {
                    continue;
                }
                let marks = safe_integer((self.contribution_probe(entry, conflict)? / 3.0).ceil(),
                    "Triple-cross mark cost")?;
                let available = match capacity {
                    Some(value) => value,
                    None => {
                        let value = self.recovery_purge_capacity(actor, &[mark])?;
                        capacity = Some(value);
                        value
                    }
                };
                if marks as f64 <= available
                    && !self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
                {
                    plans.push(RecoveryEventPlan {
                        kind: RecoveryEventKind::Triple, mode: "support".to_owned(),
                        target_id: card.id.clone(), target_generation: card.entry_generation,
                        payer_id: None, payer_generation: None, marks,
                        conflict_id: Some(conflict.id.clone()),
                    });
                }
            }
        }
        Ok(plans)
    }

    // ts: Engine.recoveryEventPlans, Not Dead Yet.
    pub(super) fn not_dead_yet_plans(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<RecoveryEventPlan>> {
        use crate::model::{MarkName, ReadyActionSpec};
        let spec: ReadyActionSpec = literal(json!({"preserve": false, "own": true}))?;
        let mut plans = Vec::new();
        for card in controlled(&self.state.instances, actor).filter(|card| self.in_play(card)) {
            if self.def(card)?.primary_type == CardType::Character
                && self.state.source_actions.iter().flatten().any(|action| {
                    action.source_id == card.id && action.generation == card.entry_generation
                        && action.turn == self.state.turn
                        && matches!(action.key.as_str(), "sponsor" | "promote")
                })
                && self.ready_target_legal(actor, &spec, card)?
                && self.event_influence_cost(actor, source, None)? + self.host_ready_influence_cost(card)?
                    <= self.actor_spendable(actor)?
                && !self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
            {
                plans.push(RecoveryEventPlan {
                    kind: RecoveryEventKind::NotDead, mode: "ready".to_owned(),
                    target_id: card.id.clone(), target_generation: card.entry_generation,
                    payer_id: None, payer_generation: None, marks: 0, conflict_id: None,
                });
            }
        }
        let mut can_purge = None;
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            let Some(host) = card.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            if self.def(card)?.primary_type != CardType::Aftermath || host.controller_seat != actor
                || self.def(host)?.primary_type != CardType::Character
                || self.crusade_protected(card)? || self.effect_untargetable(card)?
                || self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
            {
                continue;
            }
            if can_purge.is_none() {
                let marks = [MarkName::Destiny, MarkName::Conspiracy, MarkName::Shadow, MarkName::Vorlon];
                can_purge = Some(self.recovery_purge_capacity(actor, &marks)? > 0.0);
            }
            if can_purge == Some(true) {
                plans.push(RecoveryEventPlan {
                    kind: RecoveryEventKind::NotDead, mode: "aftermath".to_owned(),
                    target_id: card.id.clone(), target_generation: card.entry_generation,
                    payer_id: None, payer_generation: None, marks: 1, conflict_id: None,
                });
            }
        }
        Ok(plans)
    }

    pub(super) fn prepare_not_dead_yet(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let plans = self.not_dead_yet_plans(actor, source)?;
        if plans.is_empty() {
            return rejected("No legal recovery event target remains.");
        }
        if let Some(saved) = source.recovery_event_choice.as_ref() {
            if saved.generation != generation || !plans.contains(&saved.plan) {
                return rejected("That recovery selection changed.");
            }
            let count = saved.plan.marks;
            if let Some(selected) = saved.marks.clone() {
                self.validate_recovery_marks(actor, &selected, count)?;
                return Ok(false);
            }
            if count == 0 {
                self.instance_mut(source_id)?.recovery_event_choice.as_mut()
                    .ok_or(EngineError::Invariant("Not Dead Yet: recovery plan"))?.marks = Some(Vec::new());
                return Ok(false);
            }
            let tokens = self.not_dead_yet_recycle_tokens(actor)?;
            return self.prompt_recovery_marks(actor, source_id, &tokens, count, false).map(|()| true);
        }
        let mut options = Vec::with_capacity(plans.len());
        for (index, plan) in plans.iter().enumerate() {
            let target = self.instance(&plan.target_id)?;
            let suffix = if plan.marks == 0 { String::new() } else { format!("; purge {} mark(s)", plan.marks) };
            options.push(json!({"id":index.to_string(), "label":format!("{}: {}{suffix}", plan.mode, self.def(target)?.name)}));
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Choose the event's target and effect.",
            "publicPrompt": format!("{} is choosing a recovery effect.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "recovery-plan", "sourceId": source_id, "generation": generation, "plans": plans,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.validateRecoveryMarks, for Not Dead Yet's marks
    fn validate_recovery_marks(
        &self, actor: &str, selected: &[crate::model::CardInstanceRecoveryEventChoiceMarks], count: i64,
    ) -> EngineResult<()> {
        use crate::model::MarkName;
        let tokens = self.not_dead_yet_recycle_tokens(actor)?;
        let mut legal = i64::try_from(selected.len()).ok() == Some(count)
            && !selected.iter().enumerate().any(|(index, token)| {
                selected.iter().take(index).any(|prior| prior.id == token.id && prior.mark == token.mark && prior.index == token.index)
                    || !tokens.contains(token)
            });
        for mark in [MarkName::Destiny, MarkName::Conspiracy, MarkName::Shadow, MarkName::Vorlon] {
            if !legal {
                break;
            }
            let base = selected.iter().filter(|token| token.mark == mark).count() as f64;
            let holders = self.purge_payment_holders(actor, mark)?;
            legal = self.purge_payment_available(actor, mark, base, &holders)?;
        }
        if !legal {
            return rejected("The chosen mark payment changed.");
        }
        Ok(())
    }

    // ts: Engine.promptRecoveryMarks
    fn prompt_recovery_marks(
        &mut self, actor: &str, source_id: &str, tokens: &[crate::model::CardInstanceRecoveryEventChoiceMarks],
        count: i64, recycle: bool,
    ) -> EngineResult<()> {
        let mut options = Vec::with_capacity(tokens.len());
        for (index, token) in tokens.iter().enumerate() {
            let mark = super::sponsor_costs::js_name(&token.mark)
                .ok_or(EngineError::Invariant("a recovery mark type"))?;
            let name = &self.def(self.instance(&token.id)?)?.name;
            let number = token.index + 1;
            options.push(json!({"id":index.to_string(), "label":format!("{name}: {mark} mark {number}")}));
        }
        let generation = self.instance(source_id)?.entry_generation;
        let choice = self.choice(json!({
            "questionSourceId":source_id, "chooserSeat":actor, "kind":"list", "optional":false,
            "visibility":"public", "prompt":format!("Choose {count} marks to purge."),
            "publicPrompt":format!("{} is choosing mark costs.", self.name(actor)),
            "options":options, "min":count, "max":count,
        }), literal(json!({
            "flow":"recovery-marks", "sourceId":source_id, "generation":generation,
            "tokens":tokens, "count":count, "recycle":recycle,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishRecoveryEventChoice, the recovery-marks answer of Not Dead Yet
    pub(super) fn finish_not_dead_yet_marks(
        &mut self, actor: &str, pending: &PendingChoice, answers: &[String],
    ) -> EngineResult<()> {
        use crate::model::CardInstanceRecoveryEventChoiceMarks;
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let generation = match self.state.instances.get(&source_id) {
            Some(source) if source.owner_seat == actor
                && pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation) =>
                source.entry_generation,
            _ => return rejected("That event entry changed."),
        };
        let tokens: Vec<CardInstanceRecoveryEventChoiceMarks> = literal(pending.resume.get("tokens").cloned()
            .ok_or(EngineError::Invariant("Not Dead Yet: the pending tokens"))?)?;
        let mut selected = Vec::with_capacity(answers.len());
        for answer in answers {
            let Some(token) = answer.parse::<usize>().ok().and_then(|index| tokens.get(index)) else {
                return rejected("The chosen mark payment changed.");
            };
            selected.push(token.clone());
        }
        let count = pending.resume.get("count").and_then(Value::as_i64).unwrap_or(0);
        self.validate_recovery_marks(actor, &selected, count)?;
        let choice = self.instance_mut(&source_id)?.recovery_event_choice.as_mut()
            .filter(|choice| choice.generation == generation)
            .ok_or(EngineError::Invariant("Not Dead Yet: the pending recovery plan"))?;
        choice.marks = Some(selected);
        self.finish_play_with(actor, &source_id, None, &super::play_command::PlayChoices::default())
    }

    // ts: Engine.payRecoveryMarks
    fn pay_recovery_marks(
        &mut self, actor: &str, source_id: &str, tokens: &[crate::model::CardInstanceRecoveryEventChoiceMarks],
    ) -> EngineResult<()> {
        use crate::model::MarkName;
        let mut allocation: Vec<(String, i64, MarkName, i64)> = Vec::new();
        for token in tokens {
            match allocation.iter_mut().find(|row| row.0 == token.id && row.2 == token.mark) {
                Some(row) => row.3 += 1,
                None => allocation.push((token.id.clone(), token.generation, token.mark, 1)),
            }
        }
        let mut marks: Vec<MarkName> = Vec::new();
        for token in tokens {
            if !marks.contains(&token.mark) {
                marks.push(token.mark);
            }
        }
        let source_generation = self.instance(source_id)?.entry_generation;
        for mark in marks {
            let base = tokens.iter().filter(|token| token.mark == mark).count();
            let required = self.required_purge(actor, base as f64)?;
            let holders = self.purge_payment_holders(actor, mark)?;
            if !self.purge_payment_available(actor, mark, base as f64, &holders)? {
                return rejected("A recovery purge payment changed.");
            }
            let mut n = base;
            while (n as f64) < required {
                let mut choices: Vec<(String, i64, String)> = Vec::new();
                for holder in self.purge_payment_holders(actor, mark)? {
                    let taken: i64 = allocation.iter().filter(|row| row.0 == holder.id && row.2 == mark).map(|row| row.3).sum();
                    if self.simple_purgeable_total(holder, mark)? > taken as f64 {
                        choices.push((holder.id.clone(), holder.entry_generation, self.def(holder)?.name.clone()));
                    }
                }
                let chosen = if let [(only, _, _)] = choices.as_slice() {
                    Some(only.clone())
                } else {
                    let label = super::sponsor_costs::js_name(&mark).ok_or(EngineError::Invariant("a recovery mark type"))?;
                    let options = choices.iter()
                        .map(|(id, _, name)| json!({"id": id, "label": format!("Purge {label} from {name}")}))
                        .collect();
                    let rows: Vec<Value> = allocation.iter()
                        .map(|(id, generation, mark, amount)| json!({"id": id, "generation": generation, "mark": mark, "amount": amount}))
                        .collect();
                    let parts = vec![json!(source_generation), json!(mark), json!(n), json!(rows)];
                    self.continuity_rule_decision(actor, source_id, "fate-recovery-cost", parts, options, false)?
                };
                let Some((id, generation, _)) = choices.into_iter().find(|choice| Some(&choice.0) == chosen.as_ref()) else {
                    return rejected("Choose an additional recovery payment.");
                };
                match allocation.iter_mut().find(|row| row.0 == id && row.2 == mark) {
                    Some(row) => row.3 += 1,
                    None => allocation.push((id, generation, mark, 1)),
                }
                n += 1;
            }
        }
        let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
        let result = allocation.into_iter().try_for_each(|(id, _, mark, amount)| {
            self.purge_mark(source_id, &json!({"op":"purgeMark","mark":mark,"amount":amount,"exactQuantity":true}), &[id])
        });
        self.context.recording_event_effects = recording;
        result
    }

    // ts: Engine.applyRecoveryEvent, the not-dead kind
    pub(super) fn apply_not_dead_yet(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let choice = source.recovery_event_choice.as_deref()
            .filter(|choice| choice.generation == source.entry_generation && choice.plan.kind == RecoveryEventKind::NotDead)
            .ok_or(EngineError::Invariant("Not Dead Yet: committed plan"))?;
        if choice.plan.mode == "ready" {
            return self.apply_not_dead_yet_ready(actor, source_id);
        }
        let (target, marks, generation) = (choice.plan.target_id.clone(), choice.marks.clone().unwrap_or_default(), source.entry_generation);
        self.pay_recovery_marks(actor, source_id, &marks)?;
        let discard = literal(json!({"op": "discardEnhancementReversibly"}))?;
        self.apply_ops(actor, source_id, &[discard], &[target])?;
        self.state.recovery_recycle = Some(crate::model::RecoveryRecycle {
            actor: actor.to_owned(), source_id: source_id.to_owned(), generation, play_id: None,
        });
        Ok(())
    }

    fn apply_not_dead_yet_ready(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        if self.state.event_ready_queue.is_some() || self.state.recovery_recycle.is_some() {
            return Err(EngineError::Unsupported("Not Dead Yet: another active recovery"));
        }
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation
                && choice.plan.kind == RecoveryEventKind::NotDead && choice.plan.marks == 0
                && choice.plan.mode == "ready" && choice.return_paid.is_none()
                && choice.marks.as_ref().is_some_and(Vec::is_empty))
            .ok_or(EngineError::Invariant("Not Dead Yet: committed ready plan"))?;
        let generation = source.entry_generation;
        let queue = literal(json!({
            "actor":actor, "sourceId":source_id, "sourceGeneration":generation,
            "turn":self.state.turn, "preserve":false,
            "entries":[{"id":saved.plan.target_id, "generation":saved.plan.target_generation}],
        }))?;
        self.state.event_ready_queue = Some(queue);
        self.state.recovery_recycle = Some(crate::model::RecoveryRecycle {
            actor: actor.to_owned(), source_id: source_id.to_owned(), generation, play_id: None,
        });
        Ok(())
    }

    // ts: Engine.continueEventReadies
    pub(super) fn continue_event_readies(&mut self) -> EngineResult<()> {
        if self.state.pending.is_some() {
            return Ok(());
        }
        let Some(queue) = self.state.event_ready_queue.as_ref() else { return Ok(()); };
        let (source_id, actor) = (queue.source_id.clone(), queue.actor.clone());
        let current = self.state.instances.get(&source_id).is_some_and(|source| {
            queue.source_generation.0 == source.entry_generation as f64
        }) && queue.turn.0 == self.state.turn as f64;
        if !current {
            self.state.event_ready_queue = None;
            return Ok(());
        }
        let spec: crate::model::ReadyActionSpec =
            literal(json!({"preserve": queue.preserve.unwrap_or(true), "own": true}))?;
        while self.state.pending.is_none() {
            let Some(queue) = self.state.event_ready_queue.as_mut() else { break; };
            if queue.entries.is_empty() {
                break;
            }
            let entry = queue.entries.remove(0);
            let Some(target) = self.state.instances.get(&entry.id) else { continue; };
            if target.entry_generation != entry.generation
                || !self.ready_target_legal(&actor, &spec, target)?
            {
                continue;
            }
            let play = self.state.event_plays.iter().rev().find(|play| {
                play.source_instance_id.as_deref() == Some(source_id.as_str())
                    && !play.reversed && play.turn == Some(self.state.turn)
            }).map(|play| play.id.clone());
            self.assembly_receipt(play.as_deref(), |engine| {
                engine.begin_ready_action(&actor, &source_id, &entry.id, &spec)
            })?;
        }
        if self.state.pending.is_none() {
            self.state.event_ready_queue = None;
        }
        Ok(())
    }

    // ts: Engine.recoveryPurgeCapacity
    fn recovery_purge_capacity(&self, actor: &str, marks: &[crate::model::MarkName]) -> EngineResult<f64> {
        let mut capacity = 0.0;
        for &mark in marks {
            let mut total = 0.0;
            for holder in self.purge_payment_holders(actor, mark)? {
                total += self.simple_purgeable_total(holder, mark)?;
            }
            capacity += (total / self.required_purge(actor, 1.0)?).floor();
        }
        Ok(capacity)
    }

    pub(super) fn offer_not_dead_yet_recycle(&mut self) -> EngineResult<bool> {
        use crate::model::{MarkName, ZoneName};
        let Some(recycle) = self.state.recovery_recycle.clone() else { return Ok(false); };
        let Some(source) = self.state.instances.get(&recycle.source_id) else {
            return Err(EngineError::Unsupported("offerRecoveryRecycle: a missing source"));
        };
        if !self.behavior(source)?.is_some_and(|b| b.id == "event.not-dead-yet") {
            return Err(EngineError::Unsupported("offerRecoveryRecycle"));
        }
        if source.entry_generation != recycle.generation || source.zone != ZoneName::Discard {
            self.state.recovery_recycle = None;
            return Ok(false);
        }
        let marks = [MarkName::Destiny, MarkName::Conspiracy, MarkName::Shadow, MarkName::Vorlon];
        if self.recovery_purge_capacity(&recycle.actor, &marks)? < 3.0 {
            self.state.recovery_recycle = None;
            return Ok(false);
        }
        let choice = self.choice(json!({
            "questionSourceId":recycle.source_id,"chooserSeat":recycle.actor,"kind":"list",
            "optional":true,"visibility":"public",
            "prompt":"Purge three marks other than Doom or Strife to return Not Dead Yet to hand?",
            "publicPrompt":format!("{} may recover Not Dead Yet.", self.name(&recycle.actor)),
            "options":[{"id":"decline","label":"Leave in discard"},{"id":"purge","label":"Purge three marks and return to hand"}],
            "min":1,"max":1,
        }), literal(json!({
            "flow":"recovery-recycle","sourceId":recycle.source_id,"generation":recycle.generation,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_not_dead_yet_recycle(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(source) = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else {
            return rejected("That event entry changed.");
        };
        if source.owner_seat != actor
            || Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
        {
            return rejected("That event entry changed.");
        }
        if !self.behavior(source)?.is_some_and(|b| b.id == "event.not-dead-yet") {
            return Err(EngineError::Unsupported("recovery-recycle: another source"));
        }
        if option == "decline" {
            self.state.recovery_recycle = None;
            return self.after_action(actor, true);
        }
        if option != "purge" {
            return rejected("Choose recovery or decline.");
        }
        let source_id = source.id.clone();
        let generation = source.entry_generation;
        let tokens = self.not_dead_yet_recycle_tokens(actor)?;
        let mut options = Vec::with_capacity(tokens.len());
        for (index, token) in tokens.iter().enumerate() {
            let mark = super::sponsor_costs::js_name(&token.mark)
                .ok_or(EngineError::Invariant("Not Dead Yet: mark type"))?;
            let name = &self.def(self.instance(&token.id)?)?.name;
            let number = token.index + 1;
            options.push(json!({"id":index.to_string(), "label":format!("{name}: {mark} mark {number}")}));
        }
        let choice = self.choice(json!({
            "questionSourceId":source_id, "chooserSeat":actor, "kind":"list", "optional":false,
            "visibility":"public", "prompt":"Choose 3 marks to purge.",
            "publicPrompt":format!("{} is choosing mark costs.", self.name(actor)),
            "options":options, "min":3, "max":3,
        }), literal(json!({
            "flow":"recovery-marks", "sourceId":source_id, "generation":generation,
            "tokens":tokens, "count":3, "recycle":true,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    fn not_dead_yet_recycle_tokens(&self, actor: &str) -> EngineResult<Vec<crate::model::CardInstanceRecoveryEventChoiceMarks>> {
        use crate::model::{CardInstanceRecoveryEventChoiceMarks, MarkName};
        let mut tokens = Vec::new();
        for holder in controlled(&self.state.instances, actor).filter(|card| self.in_play(card)) {
            if !matches!(self.def(holder)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location) {
                continue;
            }
            for mark in [MarkName::Destiny, MarkName::Conspiracy, MarkName::Shadow, MarkName::Vorlon] {
                if self.purge_mark_blocked(mark)? {
                    continue;
                }
                let amount = safe_integer(self.simple_purgeable_total(holder, mark)?.floor(), "recycle mark amount")?;
                for index in 0..amount {
                    tokens.push(CardInstanceRecoveryEventChoiceMarks {
                        id:holder.id.clone(), generation:holder.entry_generation, mark, index,
                    });
                }
            }
        }
        Ok(tokens)
    }

    pub(super) fn finish_not_dead_yet_recycle(
        &mut self, actor: &str, answers: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        use crate::model::{CardInstanceRecoveryEventChoiceMarks, MarkName, PremonitionReplaysResumeStackType, ZoneName};
        let changed = || EngineError::Rejected("That recovery offer changed.".to_owned());
        let Some(recycle) = self.state.recovery_recycle.as_ref() else { return Err(changed()); };
        let source = self.instance(&recycle.source_id)?;
        if recycle.actor != actor || source.owner_seat != actor || source.zone != ZoneName::Discard
            || pending.resume.get("sourceId").and_then(Value::as_str) != Some(source.id.as_str())
            || pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || recycle.generation != source.entry_generation
            || !self.behavior(source)?.is_some_and(|b| b.id == "event.not-dead-yet")
        {
            return Err(changed());
        }
        let play_id = recycle.play_id.clone().ok_or_else(changed)?;
        if !self.state.event_plays.iter().any(|play| play.id == play_id && !play.reversed) {
            return Err(changed());
        }
        let saved: Vec<CardInstanceRecoveryEventChoiceMarks> = literal(
            pending.resume.get("tokens").cloned().ok_or_else(changed)?
        )?;
        let available = self.not_dead_yet_recycle_tokens(actor)?;
        let mut chosen: Vec<CardInstanceRecoveryEventChoiceMarks> = Vec::with_capacity(3);
        if answers.len() != 3 {
            return rejected("The chosen mark payment changed.");
        }
        for answer in answers {
            let token = answer.parse::<usize>().ok().and_then(|index| saved.get(index)).cloned();
            let Some(token) = token.filter(|token| available.contains(token) && !chosen.contains(token)) else {
                return rejected("The chosen mark payment changed.");
            };
            chosen.push(token);
        }
        let source_id = source.id.clone();
        let generation = source.entry_generation;
        let name = self.def(source)?.name.clone();
        let mut allocation: Vec<(String,MarkName,i64)> = Vec::new();
        for token in chosen {
            if let Some((_, _, amount)) = allocation.iter_mut().find(|(id, mark, _)| id == &token.id && *mark == token.mark) {
                *amount += 1;
            } else {
                allocation.push((token.id, token.mark, 1));
            }
        }
        let mut settled = self.clone();
        let recording = std::mem::replace(&mut settled.context.recording_event_effects, false);
        for (id, mark, amount) in allocation {
            let op = json!({"op":"purgeMark", "mark":mark, "amount":amount, "exactQuantity":true});
            settled.purge_mark(&source_id, &op, &[id])?;
        }
        settled.context.recording_event_effects = recording;
        settled.state.recovery_recycle = None;
        settled.log("public", &format!("{} reveals {name} from discard.", settled.name(actor)), None)?;
        let serial = settled.state.next_serial;
        settled.state.next_serial += 1;
        let operation_id = format!("op-{serial}");
        settled.state.operations.push(literal(json!({
            "id":operation_id, "kind":"discardRetrieval", "seatId":actor, "amount":1,
            "reversible":true, "reversed":false, "targetInstanceId":source_id,
            "targetEntryGeneration":generation, "sourceInstanceId":source_id,
        }))?);
        settled.state.event_plays.iter_mut().find(|play| play.id == play_id)
            .ok_or_else(changed)?.operation_ids.push(operation_id.clone());
        settled.state.pending_discard_retrieval = Some(literal(json!({
            "cardId":source_id, "seatId":actor, "ownerSeat":actor, "generation":generation,
            "eventOperationId":operation_id,
        }))?);
        settled.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        settled.open_discard_retrieve_responses()?;
        *self = settled;
        Ok(())
    }

    pub(super) fn prepare_paid_recovery_event(
        &mut self, actor: &str, source_id: &str, kind: RecoveryEventKind,
    ) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let plans = match kind {
            RecoveryEventKind::Triple => self.triple_cross_plans(actor)?,
            RecoveryEventKind::Position => self.offer_a_position_plans(actor)?,
            RecoveryEventKind::Heroic | RecoveryEventKind::NotDead | RecoveryEventKind::Ideals => {
                return Err(EngineError::Unsupported("prepareRecoveryEvent: paid recovery"));
            }
        };
        if plans.is_empty() {
            return rejected("No legal recovery event target remains.");
        }
        let Some(saved) = source.recovery_event_choice.as_ref() else {
            let mut options = Vec::with_capacity(plans.len());
            for (index, plan) in plans.iter().enumerate() {
                let target = self.instance(&plan.target_id)?;
                let marks = if plan.marks == 0 { String::new() } else { format!("; purge {} mark(s)",plan.marks) };
                options.push(json!({"id":index.to_string(), "label":format!("{}: {}{marks}",plan.mode,self.def(target)?.name)}));
            }
            let choice = self.choice(json!({
                "questionSourceId":source_id,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":"Choose the event's target and effect.",
                "publicPrompt":format!("{} is choosing a recovery effect.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }), literal(json!({
                "flow":"recovery-plan","sourceId":source_id,"generation":generation,"plans":plans,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        };
        if saved.generation != generation || !plans.contains(&saved.plan) {
            return rejected("That recovery selection changed.");
        }
        if saved.return_paid.is_none() {
            let mut options = vec![json!({"id":"decline","label":"Do not pay"})];
            if self.actor_spendable(actor)? >= 5.0 + self.unrest_play_surcharge(actor)? + self.event_global_cost_surcharge() {
                options.push(json!({"id":"pay","label":"Apply 5 influence; return to hand at end of turn"}));
            }
            let choice = self.choice(json!({
                "questionSourceId":source_id,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":"Apply 5 influence to return this event to hand at the end of the turn?",
                "publicPrompt":format!("{} may pay for an event return.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }), literal(json!({
                "flow":"recovery-payment","sourceId":source_id,"generation":generation,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        let count = saved.plan.marks;
        let tokens = self.paid_recovery_conspiracy_tokens(actor)?;
        if let Some(selected) = saved.marks.as_deref() {
            Self::validate_paid_recovery_marks(selected, count, &tokens)?;
            return Ok(false);
        }
        if count == 0 {
            self.instance_mut(source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("paid recovery: the saved choice"))?.marks = Some(Vec::new());
            return Ok(false);
        }
        let mut options = Vec::with_capacity(tokens.len());
        for (index, token) in tokens.iter().enumerate() {
            let name = &self.def(self.instance(&token.id)?)?.name;
            let number = token.index + 1;
            options.push(json!({"id":index.to_string(),"label":format!("{name}: conspiracy mark {number}")}));
        }
        let choice = self.choice(json!({
            "questionSourceId":source_id,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"public","prompt":format!("Choose {count} marks to purge."),
            "publicPrompt":format!("{} is choosing mark costs.",self.name(actor)),
            "options":options,"min":count,"max":count,
        }), literal(json!({
            "flow":"recovery-marks","sourceId":source_id,"generation":generation,
            "tokens":tokens,"count":count,"recycle":false,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    fn paid_recovery_conspiracy_tokens(&self, actor: &str) -> EngineResult<Vec<crate::model::CardInstanceRecoveryEventChoiceMarks>> {
        use crate::model::{CardInstanceRecoveryEventChoiceMarks, MarkName};
        let mark = MarkName::Conspiracy;
        if self.purge_mark_blocked(mark)? {
            return Ok(Vec::new());
        }
        let mut tokens = Vec::new();
        for holder in controlled(&self.state.instances, actor).filter(|card| self.in_play(card)) {
            if !matches!(self.def(holder)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location) {
                continue;
            }
            let amount = safe_integer(self.simple_purgeable_total(holder, mark)?.floor(), "recovery conspiracy amount")?;
            for index in 0..amount {
                tokens.push(CardInstanceRecoveryEventChoiceMarks {
                    id:holder.id.clone(),generation:holder.entry_generation,mark,index,
                });
            }
        }
        Ok(tokens)
    }

    fn validate_paid_recovery_marks(
        selected: &[crate::model::CardInstanceRecoveryEventChoiceMarks], count: i64,
        tokens: &[crate::model::CardInstanceRecoveryEventChoiceMarks],
    ) -> EngineResult<()> {
        if i64::try_from(selected.len()).ok() != Some(count) || selected.iter().enumerate().any(|(index, token)| {
            selected.iter().take(index).any(|prior| prior == token) || !tokens.contains(token)
        }) {
            return rejected("The chosen mark payment changed.");
        }
        Ok(())
    }

    pub(super) fn finish_paid_recovery_selection(
        &mut self, actor: &str, pending: &PendingChoice, answers: &[String],
    ) -> EngineResult<()> {
        use crate::model::CardInstanceRecoveryEventChoiceMarks;
        let Some(source) = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else {
            return rejected("That event entry changed.");
        };
        if source.owner_seat != actor || pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation) {
            return rejected("That event entry changed.");
        }
        if !self.behavior(source)?.is_some_and(|b| {
            matches!(b.id.as_str(), "event.triple-cross" | "event.offer-a-position")
        }) {
            return Err(EngineError::Unsupported("paid recovery: another source"));
        }
        let source_id = source.id.clone();
        let choice = source.recovery_event_choice.as_ref().ok_or(EngineError::Invariant("paid recovery: pending choice"))?;
        if pending.flow() == Some("recovery-payment") {
            let paid = match answers.first().map(String::as_str) {
                Some("pay") => true,
                Some("decline") => false,
                _ => return rejected("Choose payment or decline."),
            };
            self.instance_mut(&source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("paid recovery: the pending payment"))?.return_paid = Some(paid);
        } else {
            let saved: Vec<CardInstanceRecoveryEventChoiceMarks> = literal(pending.resume.get("tokens").cloned()
                .ok_or(EngineError::Invariant("paid recovery: the pending tokens"))?)?;
            let mut selected = Vec::with_capacity(answers.len());
            for answer in answers {
                let Some(token) = answer.parse::<usize>().ok().and_then(|index| saved.get(index)) else {
                    return rejected("The chosen mark payment changed.");
                };
                selected.push(token.clone());
            }
            Self::validate_paid_recovery_marks(&selected, choice.plan.marks, &self.paid_recovery_conspiracy_tokens(actor)?)?;
            self.instance_mut(&source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("paid recovery: the pending marks"))?.marks = Some(selected);
        }
        self.finish_play_with(actor, &source_id, None, &super::play_command::PlayChoices::default())
    }

    fn pay_paid_recovery_marks(&mut self, source_id: &str, tokens: &[crate::model::CardInstanceRecoveryEventChoiceMarks]) -> EngineResult<()> {
        let mut allocations: Vec<(String, i64)> = Vec::new();
        for token in tokens {
            if let Some((_, amount)) = allocations.iter_mut().find(|(holder, _)| holder == &token.id) {
                *amount += 1;
            } else {
                allocations.push((token.id.clone(), 1));
            }
        }
        let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
        let result = allocations.into_iter().try_for_each(|(id, amount)| {
            self.purge_mark(source_id, &json!({"op":"purgeMark","mark":"conspiracy","amount":amount,"exactQuantity":true}), &[id])
        });
        self.context.recording_event_effects = recording;
        result
    }

    fn record_paid_recovery_return(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("event-return-{serial}");
        let generation = self.instance(source_id)?.entry_generation;
        let item = literal(json!({
            "id":id,"actor":actor,"sourceId":source_id,"generation":generation,
            "turn":self.state.turn,"resolved":false,"handOnly":true,
        }))?;
        self.state.end_turn_event_returns.get_or_insert_default().push(item);
        self.record_benefit(json!({"kind":"eventRecovery","ruleEffectId":id,"seatId":actor,"amount":1}))
    }

    // ts: Engine.recoveryEventPlans, Offer a Position.
    pub(super) fn offer_a_position_plans(&self, actor: &str) -> EngineResult<Vec<RecoveryEventPlan>> {
        use crate::model::ZoneName;
        let mut capacity = None;
        let mut plans = Vec::new();
        for card in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Support) {
            let definition = self.def(card)?;
            let Some(printed) = definition.printed_cost else { continue; };
            if definition.primary_type != CardType::Character || definition.undefined_influence_cost == Some(true)
                || card.rotated || card.neutralized || card.neutralized_at_turn == Some(self.state.turn)
                || self.promotion_restriction(card)? && !self.promotion_permission(card)?
                || self.event_host_protected(actor, Some(&card.id), Some("character"), None)?
            {
                continue;
            }
            let nightwatch = self.effective_bold_traits(card)?.iter().any(|text| {
                text.split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .any(|word| word.eq_ignore_ascii_case("Nightwatch"))
            });
            let marks = safe_integer(((printed as f64 / 3.0).ceil() - if nightwatch { 1.0 } else { 0.0 }).max(0.0),
                "Offer a Position mark cost")?;
            if marks > 0 {
                let available = match capacity {
                    Some(count) => count,
                    None => {
                        let count = self.paid_recovery_conspiracy_tokens(actor)?.len();
                        capacity = Some(count);
                        count
                    }
                };
                if usize::try_from(marks).ok().is_none_or(|required| required > available) {
                    continue;
                }
            }
            if !self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)? {
                plans.push(RecoveryEventPlan {
                    kind:RecoveryEventKind::Position, mode:"promote".to_owned(),
                    target_id:card.id.clone(), target_generation:card.entry_generation,
                    payer_id:None,payer_generation:None,marks,conflict_id:None,
                });
            }
        }
        Ok(plans)
    }

    pub(super) fn apply_offer_a_position(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation && choice.plan.kind == RecoveryEventKind::Position)
            .ok_or(EngineError::Invariant("Offer a Position: committed recovery plan"))?;
        if !self.offer_a_position_plans(actor)?.contains(&saved.plan) {
            return rejected("That recovery selection changed.");
        }
        let target = saved.plan.target_id.clone();
        let tokens = saved.marks.clone().ok_or(EngineError::Invariant("Offer a Position: committed marks"))?;
        let paid = saved.return_paid == Some(true);
        self.pay_paid_recovery_marks(source_id, &tokens)?;
        self.promote_reversibly(actor, &[target])?;
        if paid {
            self.record_paid_recovery_return(actor, source_id)?;
        }
        Ok(())
    }

    pub(super) fn apply_triple_cross(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        use crate::model::CommitmentRole;
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation && choice.plan.kind == RecoveryEventKind::Triple)
            .ok_or(EngineError::Invariant("Triple-cross: committed recovery plan"))?;
        if !self.triple_cross_plans(actor)?.contains(&saved.plan) {
            return rejected("That recovery selection changed.");
        }
        let plan = saved.plan.clone();
        let tokens = saved.marks.clone().ok_or(EngineError::Invariant("Triple-cross: committed marks"))?;
        let paid = saved.return_paid == Some(true);
        let conflict_id = plan.conflict_id.as_deref().ok_or(EngineError::Invariant("Triple-cross: committed conflict"))?;
        let conflict = self.conflict(conflict_id)?;
        let index = conflict.commitments.iter().position(|entry| {
            entry.instance_id == plan.target_id && entry.role == CommitmentRole::Oppose
            && entry.entry_generation.is_none_or(|generation| generation == plan.target_generation)
            && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
        }).ok_or(EngineError::Invariant("Triple-cross: committed opposition"))?;
        self.pay_paid_recovery_marks(source_id, &tokens)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("triple-{serial}");
        let entry = self.conflict_mut(conflict_id)?.commitments.get_mut(index)
            .ok_or(EngineError::Invariant("Triple-cross: the opposition entry"))?;
        let before = entry.clone();
        entry.role = CommitmentRole::Support;
        entry.side_seat = actor.to_owned();
        entry.participation_change_id = Some(id.clone());
        self.record_benefit(json!({
            "kind":"participationWithdrawal","seatId":actor,"amount":0,"addedParticipationId":id,
            "targetInstanceId":plan.target_id,"targetEntryGeneration":plan.target_generation,
            "effectTurn":self.state.turn,"withdrawnCommitments":[{"conflictId":conflict_id,"entry":before}],
        }))?;
        if paid {
            self.record_paid_recovery_return(actor, source_id)?;
        }
        Ok(())
    }

    // ts: Engine.recoveryEventPlans, Heroic Aid only.
    pub(super) fn heroic_aid_plans(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<RecoveryEventPlan>> {
        let controlled = || controlled(&self.state.instances, actor).filter(|card| self.in_play(card));
        let mut plans = Vec::new();
        for fleet in controlled() {
            if self.def(fleet)?.primary_type != CardType::Fleet
                || !fleet.neutralized
                || !leaders_for_fleet(&self.state, &fleet.id).is_empty()
                || self.fleet_damage_removal_blocked(fleet)?
            {
                continue;
            }
            for payer in controlled() {
                let definition = self.def(payer)?;
                if definition.primary_type != CardType::Character
                    || payer.rotated
                    || payer.neutralized
                    || payer.neutralized_at_turn == Some(self.state.turn)
                    || !led_fleet_ids(&self.state, payer).is_empty()
                    || self.action_banned(payer, "lead")?
                    || !self.can_rotate_card_for_cost(payer)?
                    || !self.fleet_leader_admission_allowed(payer, fleet)?
                    || self.reader().current_ability(payer, &definition, AbilityName::Leadership)?
                        <= fleet.severe_damage as f64
                    || self.host_rotate_influence_cost(payer)? + self.event_influence_cost(actor, source, None)?
                        > self.actor_spendable(actor)?
                {
                    continue;
                }
                plans.push(RecoveryEventPlan {
                    kind: RecoveryEventKind::Heroic,
                    mode: "lead".to_owned(),
                    target_id: fleet.id.clone(),
                    target_generation: fleet.entry_generation,
                    payer_id: Some(payer.id.clone()),
                    payer_generation: Some(JsNumber(payer.entry_generation as f64)),
                    conflict_id: None,
                    marks: 0,
                });
            }
        }
        let mut legal = Vec::with_capacity(plans.len());
        for plan in plans {
            if !self.event_host_protected(actor, Some(&plan.target_id), Some("any-in-play"), None)? {
                legal.push(plan);
            }
        }
        Ok(legal)
    }

    pub(super) fn prepare_heroic_aid(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let plans = self.heroic_aid_plans(actor, source)?;
        if plans.is_empty() {
            return rejected("No legal recovery event target remains.");
        }
        if let Some(saved) = source.recovery_event_choice.as_ref() {
            if saved.generation != generation || !plans.contains(&saved.plan) {
                return rejected("That recovery selection changed.");
            }
            if saved.return_paid.is_some() {
                return Err(EngineError::Unsupported("Heroic Aid: return payment"));
            }
            let saved = self.instance_mut(source_id)?.recovery_event_choice.as_mut()
                .ok_or(EngineError::Invariant("Heroic Aid: recovery plan"))?;
            match &saved.marks {
                None => saved.marks = Some(Vec::new()),
                Some(marks) if !marks.is_empty() => return rejected("The chosen mark payment changed."),
                Some(_) => {}
            }
            return Ok(false);
        }
        let mut options = Vec::with_capacity(plans.len());
        for (index, plan) in plans.iter().enumerate() {
            let fleet = self.instance(&plan.target_id)?;
            let payer = plan.payer_id.as_deref()
                .ok_or(EngineError::Invariant("Heroic Aid: plan payer"))?;
            let payer = self.instance(payer)?;
            options.push(json!({
                "id": index.to_string(),
                "label": format!("lead: {} led by {}", self.def(fleet)?.name, self.def(payer)?.name),
            }));
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Choose the event's target and effect.",
            "publicPrompt": format!("{} is choosing a recovery effect.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "recovery-plan", "sourceId": source_id, "generation": generation, "plans": plans,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn finish_recovery_plan(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| card.owner_seat == actor && pending.resume.get("generation")
                .and_then(Value::as_i64) == Some(card.entry_generation));
        let Some(source) = source else {
            return rejected("That event entry changed.");
        };
        let kind = match self.behavior(source)?.as_ref().map(|behavior| behavior.id.as_str()) {
            Some("event.heroic-aid") => RecoveryEventKind::Heroic,
            Some("event.not-dead-yet") => RecoveryEventKind::NotDead,
            Some("event.triple-cross") => RecoveryEventKind::Triple,
            Some("event.offer-a-position") => RecoveryEventKind::Position,
            Some("event.return-to-ideals") => RecoveryEventKind::Ideals,
            _ => return Err(EngineError::Unsupported("recovery-plan: another source")),
        };
        let plan = option.parse::<usize>().ok()
            .and_then(|index| pending.resume.get("plans").and_then(Value::as_array)
                .and_then(|plans| plans.get(index)));
        let Some(plan) = plan else {
            return rejected("Choose an offered plan.");
        };
        let plan = literal::<RecoveryEventPlan>(plan.clone())?;
        if plan.kind != kind {
            return rejected("Choose an offered plan.");
        }
        let source_id = source.id.clone();
        let generation = source.entry_generation;
        self.instance_mut(&source_id)?.recovery_event_choice = Some(Box::new(
            CardInstanceRecoveryEventChoice { generation, plan, marks: None, return_paid: None },
        ));
        self.finish_play_with(actor, &source_id, None, &super::play_command::PlayChoices::default())
    }

    pub(super) fn apply_heroic_aid(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let saved = source.recovery_event_choice.as_ref()
            .filter(|choice| choice.generation == source.entry_generation
                && choice.plan.kind == RecoveryEventKind::Heroic && choice.plan.marks == 0
                && choice.return_paid.is_none()
                && choice.marks.as_ref().is_some_and(Vec::is_empty))
            .ok_or(EngineError::Invariant("Heroic Aid: committed recovery plan"))?;
        let plan = saved.plan.clone();
        let leader = plan.payer_id.as_deref()
            .ok_or(EngineError::Invariant("Heroic Aid: committed leader"))?;
        let fleet_id = plan.target_id.as_str();
        let fleet = self.instance(fleet_id)?;
        let severe = fleet.severe_damage;
        let current_leader = self.instance(leader)?;
        if fleet.entry_generation != plan.target_generation
            || plan.payer_generation != Some(JsNumber(current_leader.entry_generation as f64))
        {
            return rejected("That recovery selection changed.");
        }
        let leader_generation = current_leader.entry_generation;
        let seat = faction(&self.state, actor)?;
        let (ordinary_before, temp_before) = (seat.applied_influence, seat.temporary_influence);
        self.rotate_for_cost(leader, actor)?;
        let seat = faction(&self.state, actor)?;
        let ordinary = seat.applied_influence - ordinary_before;
        let temporary = temp_before - seat.temporary_influence;
        let fee = ordinary + temporary;
        if fee > 0 {
            self.record_benefit(json!({
                "kind": "effectTextApplication", "seatId": actor, "amount": fee,
                "ordinaryApplied": ordinary, "temporaryApplied": temporary, "effectTurn": self.state.turn,
            }))?;
            let turn = self.state.turn;
            if let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                play.source_instance_id.as_deref() == Some(source_id) && play.turn == Some(turn)
            }) {
                play.influence_paid += fee;
            }
        }
        let action_id = self.begin_card_action(leader, "lead")?;
        let action = self.state.source_actions.iter_mut().flatten().find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("Heroic Aid: leader action"))?;
        action.leading_fleet_id = Some(fleet_id.to_owned());
        action.leading_fleet_generation = Some(plan.target_generation);
        self.instance_mut(leader)?.leader_of = Some(fleet_id.to_owned());
        self.record_benefit(json!({
            "kind": "heroicLeadership", "seatId": actor, "amount": 1, "targetInstanceId": leader,
            "targetEntryGeneration": leader_generation, "ruleEffectId": fleet_id,
            "effectSequence": plan.target_generation,
        }))?;
        let mut rotation = json!({
            "kind": "eventRotation", "rotationBefore": false, "seatId": actor, "amount": 1,
            "targetInstanceId": leader, "targetEntryGeneration": leader_generation, "effectTurn": self.state.turn,
        });
        if let Some(sequence) = self.instance(leader)?.rotation_sequence
            && let Some(fields) = rotation.as_object_mut() {
                    fields.insert("effectSequence".to_owned(), json!(sequence));
                }
        self.record_benefit(rotation)?;
        let op = literal::<EffectOp>(json!({
            "op": "removeDamage", "kind": "severe", "amount": crate::MAX_SAFE_INTEGER,
        }))?;
        self.apply_ops(actor, source_id, &[op], &[fleet_id.to_owned()])?;
        self.set_direct_neutralization(actor, source_id, fleet_id, false)?;
        let fleet = self.instance(fleet_id)?;
        let prior = fleet.normal_damage;
        let printed = self.reader().effective_printed_ability(fleet, &*self.def(fleet)?, AbilityName::Military)?;
        let damage = safe_integer(printed + severe as f64, "Heroic Aid: normal damage")?;
        self.instance_mut(fleet_id)?.normal_damage = damage;
        self.record_benefit(json!({
            "kind": "damage", "seatId": actor, "amount": damage - prior,
            "targetInstanceId": fleet_id, "targetEntryGeneration": plan.target_generation,
        }))?;
        for index in 0..self.state.conflicts.len() {
            if self.state.conflicts.get(index).is_some_and(|conflict| conflict.status == ConflictStateStatus::Initiated
                && conflict.commitments.iter().any(|entry| entry.instance_id == fleet_id))
            {
                self.join_fleet_leaders(index, fleet_id)?;
            }
        }
        self.check_neutralization(fleet_id)
    }
}
