//! The late conflict cards (`lateConflict*`): the race prompt of Errand of Mercy and Raid
//! Shipping, and the rewards of Acknowledge Legitimacy, Errand of Mercy, Tyranny Enthroned, Raid
//! Shipping, Sleeper Personality and The Great Machine.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    CardInstance, ConflictBehaviorLateConflictKind, ConflictState, ConflictStateStatus,
    ContinuityCardPolicy, EffectOp, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn op(value: Value) -> EngineResult<EffectOp> {
    literal(value)
}

impl Engine {
    // ts: Engine.lateConflictKind
    pub(crate) fn late_conflict_kind_of(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<ConflictBehaviorLateConflictKind>> {
        let definition = self.def(card)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(get_behavior(reference)?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|conflict| conflict.late_conflict_kind))
    }

    fn late_race_kind(&self, source: Option<&CardInstance>) -> EngineResult<Option<bool>> {
        let kind = match source {
            Some(source) => self.late_conflict_kind_of(source)?,
            None => None,
        };
        Ok(match kind {
            Some(ConflictBehaviorLateConflictKind::Raid) => Some(true),
            Some(ConflictBehaviorLateConflictKind::Mercy) => Some(false),
            _ => None,
        })
    }

    // ts: Engine.lateConflictRacePrompt
    pub(crate) fn late_conflict_race_prompt(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
    ) -> EngineResult<()> {
        let source = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        let Some(raid) = self.late_race_kind(source)? else {
            return Err(EngineError::Rejected("That conflict does not select a race.".to_owned()));
        };
        let generation = source.map(|source| source.entry_generation);
        let races = self.late_conflict_races(raid, actor)?;
        if races.is_empty() {
            return Err(EngineError::Rejected(
                "No race meets the printed conflict requirements.".to_owned(),
            ));
        }
        let options: Vec<Value> = races.iter().map(|id| json!({ "id": id, "label": id })).collect();
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("late-conflict-race"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        resume.insert("generation".to_owned(), json!(generation));
        let choice = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Choose a legal race for the conflict.",
            "publicPrompt": format!("{} is choosing a conflict target.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.lateConflictRaceFinish
    pub(crate) fn late_conflict_race_finish(
        &mut self,
        actor: &str,
        id: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(Value::Object(partial)) = pending
            .resume
            .get("partial")
            .map(serde_json::to_value)
            .transpose()
            .map_err(|error| EngineError::Unrepresentable(format!("a late conflict declaration: {error}")))?
        else {
            return Err(EngineError::Invariant("a late conflict race choice without a declaration"));
        };
        let source_id = partial.get("cardInstanceId").and_then(Value::as_str).unwrap_or("").to_owned();
        let source = self.state.instances.get(&source_id);
        let raid = self.late_race_kind(source)?;
        let live = source.is_some_and(|source| {
            source.zone == ZoneName::Support
                && source.controller_seat == actor
                && pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        });
        let eligible = match raid {
            Some(raid) if live => self.late_conflict_races(raid, actor)?.iter().any(|race| race == id),
            _ => false,
        };
        if !eligible {
            return Err(EngineError::Rejected("The selected race is no longer eligible.".to_owned()));
        }
        self.instance_mut(&source_id)?.designated_race = Some(id.to_owned());
        let conflict = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict)?.target_race = Some(id.to_owned());
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.lateConflictRaiseIncoming
    fn late_conflict_raise_incoming(&mut self, actor: &str, source_id: &str, race: &str) -> EngineResult<()> {
        let start = self.state.change_log.len();
        let mut froms: Vec<String> = Vec::new();
        for seat in active_factions(&self.state) {
            let from = self.political_race(seat);
            if !froms.contains(&from) {
                froms.push(from);
            }
        }
        for from in froms.into_iter().filter(|from| from != race) {
            let key = tension_key(&from, race);
            let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
            let after = self.set_tension(&key, before + 1.0, None)?;
            self.record_tension_change(&key, after as f64 - before)?;
        }
        let changes: Vec<_> = self.state.change_log.iter().skip(start)
            .map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({
                "kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id,
                "sourceInstanceId": source_id,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.lateConflictRecordAftermath
    fn late_conflict_record_aftermath(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let host_controller = source
            .attached_to
            .as_deref()
            .and_then(|host| self.state.instances.get(host))
            .map(|host| host.controller_seat.as_str());
        if source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
            && (self.late_conflict_kind_of(source)? != Some(ConflictBehaviorLateConflictKind::Legitimacy)
                || host_controller == Some(actor))
        {
            let generation = source.entry_generation;
            self.record_benefit(json!({
                "kind": "lateConflictAftermath", "seatId": actor, "amount": 1,
                "targetInstanceId": source_id, "targetEntryGeneration": generation,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.lateConflictMovePresident
    fn late_conflict_move_president(
        &mut self,
        initiator: &str,
        source_id: &str,
        president_id: &str,
        ambassador_id: &str,
    ) -> EngineResult<()> {
        let president = self.instance(president_id)?;
        let Some(host) = president.attached_to.as_deref().and_then(|host| self.state.instances.get(host)) else {
            return Ok(());
        };
        let before = json!({
            "host": host.id, "generation": host.entry_generation, "controller": president.controller_seat,
        });
        self.attach_with_mark_gain(president_id, ambassador_id)?;
        self.instance_mut(president_id)?.controller_seat = initiator.to_owned();
        let generation = self.instance(president_id)?.entry_generation;
        let ambassador_generation = self.instance(ambassador_id)?.entry_generation;
        self.record_benefit(json!({
            "kind": "lateConflictPresident", "seatId": initiator, "amount": 1,
            "targetInstanceId": president_id, "targetEntryGeneration": generation,
            "latePresidentBefore": before,
            "latePresidentAfter": { "host": ambassador_id, "generation": ambassador_generation },
        }))?;
        let source = self.instance_mut(source_id)?;
        source.linked_instance_id = Some(president_id.to_owned());
        source.effect_counters.get_or_insert_default().insert("president-generation".to_owned(), generation)?;
        Ok(())
    }

    // ts: Engine.lateConflictRewards, after controlConflictOutcome
    pub(super) fn late_conflict_kind_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let kind = get_behavior(Some(&conflict.behavior_id))?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|rule| rule.late_conflict_kind);
        let source_id = conflict.card_instance_id.clone().unwrap_or_default();
        let Some(kind) = kind else { return Ok(()) };
        if !self.state.instances.contains_key(&source_id)
            || conflict.late_conflict_reward_done == Some(true)
            || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.won.is_none()
        {
            return Ok(());
        }
        let owned = id.to_owned();
        self.with_conflict_benefit(id, |engine| engine.late_conflict_kind_body(&owned, kind, &source_id))?;
        self.conflict_mut(id)?.late_conflict_reward_done = Some(true);
        Ok(())
    }

    fn late_conflict_kind_body(
        &mut self,
        id: &str,
        kind: ConflictBehaviorLateConflictKind,
        source_id: &str,
    ) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let won = conflict.won == Some(true);
        let initiator = conflict.initiator_seat.clone();
        let target_race = conflict.target_race.clone();
        let kind_type = conflict.r#type.clone();
        match kind {
            ConflictBehaviorLateConflictKind::Legitimacy if won => {
                let target = self.live_conflict_card_target(self.conflict(id)?).map(|card| card.id.clone());
                if let Some(target) = target {
                    let race = self.race(self.instance(&target)?)?
                        .ok_or(EngineError::Invariant("a legitimacy target without a race"))?;
                    self.state.late_conflict_council_used_races.get_or_insert_with(Vec::new).push(race.clone());
                    self.instance_mut(source_id)?.designated_race = Some(race);
                    let convert = op(json!({"op":"convertConflict","cardType":"aftermath","target":"conflict-target","subtypes":[]}))?;
                    self.apply_ops(&initiator, source_id, &[convert], &[target])?;
                    self.late_conflict_record_aftermath(&initiator, source_id)?;
                }
            }
            ConflictBehaviorLateConflictKind::Mercy if won => {
                let Some(race) = target_race else { return Ok(()) };
                self.late_conflict_raise_incoming(&initiator, source_id, &race)?;
                let seats: Vec<String> = active_factions(&self.state)
                    .filter(|seat| self.political_race(seat) == race)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                for seat in seats {
                    let unrest = op(json!({"op":"adjustUnrest","amount":1,"who":"target"}))?;
                    self.apply_ops(&initiator, source_id, &[unrest], &[format!("seat:{seat}")])?;
                    let serial = self.state.next_serial;
                    self.state.next_serial += 1;
                    let sanction_id = format!("mercy-{serial}");
                    let generation = self.instance(source_id)?.entry_generation;
                    let until = self.state.turn + faction(&self.state, &seat)?.unrest;
                    let sanction = literal(json!({
                        "id": sanction_id, "seat": seat, "sourceId": source_id,
                        "sourceGeneration": generation, "untilTurn": until,
                    }))?;
                    self.state.late_conflict_sanctions.get_or_insert_with(Vec::new).push(sanction);
                    self.record_benefit(json!({
                        "kind": "lateConflictSanction", "seatId": seat, "amount": 1,
                        "ruleEffectId": sanction_id, "effectTurn": until,
                    }))?;
                }
            }
            ConflictBehaviorLateConflictKind::Tyranny if won => {
                let president = self
                    .continuity_sources(ContinuityCardPolicy::IsaPresident, false)?
                    .first()
                    .map(|card| card.id.clone());
                let ambassador = self
                    .ambassador_card(faction(&self.state, &initiator)?)
                    .map(|card| card.id.clone());
                if let (Some(president), Some(ambassador)) = (president, ambassador) {
                    self.late_conflict_move_president(&initiator, source_id, &president, &ambassador)?;
                }
                let convert = op(json!({"op":"convertConflict","cardType":"aftermath","target":"global","subtypes":["Global"]}))?;
                self.apply_ops(&initiator, source_id, &[convert], &[])?;
                self.late_conflict_record_aftermath(&initiator, source_id)?;
            }
            ConflictBehaviorLateConflictKind::Raid if kind_type == "military" && won => {
                let seats: Vec<String> = active_factions(&self.state)
                    .filter(|seat| Some(self.political_race(seat)) == target_race)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                for seat in seats {
                    let loss = op(json!({"op":"loseInfluence","amount":1}))?;
                    self.apply_ops(&initiator, source_id, &[loss], &[format!("seat:{seat}")])?;
                }
            }
            ConflictBehaviorLateConflictKind::Raid if kind_type == "intrigue" && !won => {
                let race = self.political_race(faction(&self.state, &initiator)?);
                self.late_conflict_raise_incoming(&initiator, source_id, &race)?;
            }
            ConflictBehaviorLateConflictKind::Sleeper => self.late_conflict_joint_reward(id, source_id, false)?,
            ConflictBehaviorLateConflictKind::Machine => self.late_conflict_joint_reward(id, source_id, true)?,
            ConflictBehaviorLateConflictKind::Legitimacy
            | ConflictBehaviorLateConflictKind::Mercy
            | ConflictBehaviorLateConflictKind::Raid
            | ConflictBehaviorLateConflictKind::Tyranny => {}
        }
        Ok(())
    }

    // ts: Engine.lateConflictPairs
    pub(crate) fn late_conflict_pairs(&self, conflict: &ConflictState) -> Vec<String> {
        match &conflict.late_conflict_root_id {
            Some(root) => self
                .state
                .conflicts
                .iter()
                .filter(|other| {
                    other.late_conflict_root_id.as_ref() == Some(root) && other.prolonged_successor.is_none()
                })
                .map(|other| other.id.clone())
                .collect(),
            None => vec![conflict.id.clone()],
        }
    }

    // ts: Engine.lateConflictJointReward
    fn late_conflict_joint_reward(&mut self, id: &str, source_id: &str, machine: bool) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let pair = self.late_conflict_pairs(conflict);
        let root = conflict.late_conflict_root_id.clone().unwrap_or_default();
        let initiator = conflict.initiator_seat.clone();
        if pair.len() != 2 {
            return Ok(());
        }
        let mut entries = Vec::new();
        for other in &pair {
            entries.push(self.conflict(other)?.clone());
        }
        if entries.iter().any(|other| other.won.is_none() && other.status != ConflictStateStatus::Canceled) {
            return Ok(());
        }
        let key = format!("joint:{root}");
        let source = self.instance_mut(source_id)?;
        if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|n| *n != 0) {
            return Ok(());
        }
        source.effect_counters.get_or_insert_default().insert(key, 1)?;
        if machine {
            let leaders: Vec<Option<String>> = entries
                .iter()
                .map(|other| {
                    if other.status == ConflictStateStatus::Canceled {
                        return None;
                    }
                    let high = other.sides.values().copied().fold(0, i64::max);
                    let best: Vec<&String> = other
                        .sides
                        .iter()
                        .filter(|(_, n)| **n == high && **n > 0)
                        .map(|(seat, _)| seat)
                        .collect();
                    match best.as_slice() {
                        [only] => Some((*only).clone()),
                        _ => None,
                    }
                })
                .collect();
            return match leaders.as_slice() {
                [Some(first), Some(second)] if first == second => {
                    let gain = op(json!({"op":"gainInfluence","amount":3}))?;
                    self.apply_ops(first, source_id, &[gain], &[])
                }
                _ => {
                    let gain = op(json!({"op":"gainBabylonInfluence","amount":3}))?;
                    self.apply_ops(&initiator, source_id, &[gain], &[])
                }
            };
        }
        if !entries.iter().all(|other| other.won == Some(true)) {
            return Ok(());
        }
        let Some(target) = self.live_conflict_card_target(self.conflict(id)?) else {
            return Ok(());
        };
        if target.zone != ZoneName::InnerCircle
            || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str())
        {
            return Ok(());
        }
        let target = target.id.clone();
        let demote = op(json!({"op":"demoteReversibly"}))?;
        self.apply_ops(&initiator, source_id, &[demote], std::slice::from_ref(&target))?;
        let psi = entries
            .iter()
            .find(|other| other.r#type == "psi")
            .ok_or(EngineError::Invariant("a Sleeper pair without its psi conflict"))?;
        if psi.support - psi.opposition >= 10 {
            let take = op(json!({"op":"takeSupportingControl"}))?;
            self.apply_ops(&initiator, source_id, &[take], std::slice::from_ref(&target))?;
            if self.instance(&target)?.neutralized {
                let discard = op(json!({"op":"discardTarget"}))?;
                self.apply_ops(&initiator, source_id, &[discard], &[target])?;
            }
        }
        Ok(())
    }

    // ts: Engine.lateConflictConverted
    pub(super) fn late_conflict_converted(&self, kind: ConflictBehaviorLateConflictKind) -> EngineResult<Vec<&CardInstance>> {
        let mut out = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && card.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self.late_conflict_kind_of(card)? == Some(kind)
            {
                out.push(card);
            }
        }
        Ok(out)
    }

    // ts: Engine.lateConflictLockedPresident, with lateConflictTyrant
    pub(crate) fn late_conflict_locked_president(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self
            .late_conflict_converted(ConflictBehaviorLateConflictKind::Tyranny)?
            .first()
            .is_some_and(|source| {
                source.linked_instance_id.as_deref() == Some(card.id.as_str())
                    && source.effect_counters.as_ref().and_then(|c| c.get("president-generation")).copied()
                        == Some(card.entry_generation)
            }))
    }

    // ts: Engine.lateConflictReconcileTyranny
    pub(crate) fn late_conflict_reconcile_tyranny(&mut self) -> EngineResult<()> {
        let sources: Vec<String> = self
            .late_conflict_converted(ConflictBehaviorLateConflictKind::Tyranny)?
            .iter()
            .map(|source| source.id.clone())
            .collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let controller = source.controller_seat.clone();
            let counter = source.effect_counters.as_ref().and_then(|c| c.get("president-generation")).copied();
            let Some(president) = source.linked_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            let Some(ambassador) = self.ambassador_card(faction(&self.state, &controller)?) else {
                continue;
            };
            if !self.in_play(president) || counter != Some(president.entry_generation) || !self.in_play(ambassador) {
                continue;
            }
            let (president_id, ambassador_id) = (president.id.clone(), ambassador.id.clone());
            if president.attached_to.as_deref() != Some(ambassador_id.as_str()) {
                self.attach_with_mark_gain(&president_id, &ambassador_id)?;
            }
            self.instance_mut(&president_id)?.controller_seat = controller;
        }
        Ok(())
    }

    // ts: Engine.cancelChosenConflict
    pub(crate) fn cancel_chosen_conflict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict_mut(id)?;
        conflict.status = ConflictStateStatus::Canceled;
        conflict.won = None;
        let conflict = self.conflict(id)?;
        let pair = self.late_conflict_pairs(conflict);
        let root = conflict.late_conflict_root_id.is_some();
        let mut sibling = None;
        for other in pair.iter().filter(|other| other.as_str() != id) {
            if self.conflict(other)?.won.is_some() {
                sibling = Some(other.clone());
                break;
            }
        }
        if let Some(sibling) = sibling {
            let entry = self.conflict(&sibling)?;
            let kind = get_behavior(Some(&entry.behavior_id))?
                .as_ref()
                .and_then(|behavior| behavior.conflict.as_ref())
                .and_then(|rule| rule.late_conflict_kind);
            let source = entry.card_instance_id.clone().filter(|source| self.state.instances.contains_key(source));
            let machine = match kind {
                Some(ConflictBehaviorLateConflictKind::Machine) => Some(true),
                Some(ConflictBehaviorLateConflictKind::Sleeper) => Some(false),
                _ => None,
            };
            if let (Some(source), Some(machine)) = (source, machine)
                && entry.declaration_blanked_at_reveal != Some(true)
            {
                let owned = sibling.clone();
                self.with_conflict_benefit(&sibling, |engine| engine.late_conflict_joint_reward(&owned, &source, machine))?;
            }
        }
        if root && self.state.phase == crate::model::PhaseName::Resolution {
            let current = self.current_resolving()?.map(|current| current.id.clone());
            let mut open = false;
            for other in &pair {
                let status = self.conflict(other)?.status;
                if matches!(status, ConflictStateStatus::Declared | ConflictStateStatus::Initiated)
                    || current.as_deref() == Some(other.as_str())
                {
                    open = true;
                }
            }
            if !open {
                self.cleanup_conflict(id)?;
            }
        }
        self.log("public", "The conflict is canceled.", None)
    }

    // ts: Engine.lateConflictMachineActions
    pub(crate) fn late_conflict_machine_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        for conflict in &self.state.conflicts {
            let Some(source) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            if conflict.r#type != "diplomacy"
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.declaration_blanked_at_reveal == Some(true)
                || self.late_conflict_kind_of(source)? != Some(ConflictBehaviorLateConflictKind::Machine)
                || conflict.late_conflict_machine_sacrifice_done == Some(true)
            {
                continue;
            }
            for card in super::helpers::controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::InnerCircle) {
                if self.def(card)?.primary_type == crate::model::CardType::Character
                    && !card.rotated
                    && !card.neutralized
                    && ambassador.as_deref() != Some(card.id.as_str())
                {
                    out.push(json!({
                        "id": format!("machine-sacrifice:{}:{}:{}", conflict.id, card.id, card.entry_generation),
                        "label": format!("Discard {} for +5 Diplomacy support", self.def(card)?.name),
                    }));
                }
            }
        }
        Ok(out)
    }

    // ts: Engine.lateConflictMachineAction, after its option matched
    pub(crate) fn late_conflict_machine_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.late_conflict_machine_actions(actor)?.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That sacrifice is not available.".to_owned()));
        }
        let mut parts = option.split(':').skip(1);
        let (Some(conflict_id), Some(card_id)) = (parts.next(), parts.next()) else {
            return Err(EngineError::Rejected("That sacrifice is not available.".to_owned()));
        };
        let source_id = self
            .conflict(conflict_id)?
            .card_instance_id
            .clone()
            .ok_or(EngineError::Invariant("a Great Machine conflict without its card"))?;
        self.remove_instance(card_id, ZoneName::Discard)?;
        if self.instance(card_id)?.zone != ZoneName::Discard {
            return Err(EngineError::Rejected(
                "The selected Inner Circle character cannot be discarded.".to_owned(),
            ));
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let adjustment = literal(json!({
            "id": format!("machine-support-{serial}"), "sourceInstanceId": source_id,
            "role": "support", "sideSeat": actor, "amount": 5,
        }))?;
        let conflict = self.conflict_mut(conflict_id)?;
        conflict.late_conflict_machine_sacrifice_done = Some(true);
        conflict.strength_adjustments.get_or_insert_with(Vec::new).push(adjustment);
        self.after_action(actor, true)
    }
}
