//! Coordinated fire: two fleets attack one participant together. The target and return-damage
//! choices and the joint attack that runs both registered attacks through one exchange; the
//! quotes are in `coordinated_previews.rs`. Not Alone (`not_alone.rs`) shares the joint attack:
//! one character attacks two targets, each of which returns its own damage.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    events::CoordinatedOption,
    helpers::literal,
    response_window::AboutToAttack,
};
use crate::model::{
    AbilityName, AttackDamageBatch, AttackDamageStage, AttackInterruptionsContext, CardInstance,
    Commitment, CommitmentRole, ConflictState, ConflictStateStatus, CoordinatedAttack,
    CoordinatedAttackNotAloneTargets, CoordinatedAttackPhase, CoordinatedAttackStage, PendingChoice, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn attack_commitment<'a>(conflict: &'a ConflictState, id: &str) -> Option<&'a Commitment> {
    conflict
        .commitments
        .iter()
        .rev()
        .find(|entry| entry.instance_id == id && entry.role == CommitmentRole::Attack)
}

/// Not Alone's own target for the attack at `index`.
fn joint_pair(joint: &CoordinatedAttack, index: i64) -> Option<&CoordinatedAttackNotAloneTargets> {
    joint.not_alone.as_ref()?.targets.get(usize::try_from(index).ok()?)
}

fn joint_option(context: &AttackInterruptionsContext) -> EngineResult<String> {
    context
        .attack_option
        .clone()
        .ok_or(EngineError::Invariant("a joint attack without its option"))
}

/// A choice option with its joint attack quotes, when there are any to give.
pub(super) fn quoted_option(id: &str, label: &str, quotes: Option<Vec<Value>>) -> Value {
    let mut option = Map::new();
    option.insert("id".to_owned(), json!(id));
    if let Some(quotes) = quotes {
        option.insert("coordinatedFire".to_owned(), Value::Array(quotes));
    }
    option.insert("label".to_owned(), json!(label));
    Value::Object(option)
}

impl Engine {
    fn joint_mut(&mut self) -> EngineResult<&mut CoordinatedAttack> {
        self.state
            .coordinated_attack
            .as_mut()
            .ok_or(EngineError::Invariant("the joint attack"))
    }

    // ts: Engine.coordinatedRegistration
    pub(super) fn coordinated_registration(&self, attacker: &CardInstance, target: &CardInstance) -> bool {
        self.state.coordinated_attack.as_ref().is_some_and(|joint| {
            joint.phase == CoordinatedAttackPhase::Register
                && usize::try_from(joint.index - 1)
                    .ok()
                    .and_then(|index| joint.attackers.get(index))
                    .is_some_and(|entry| entry.id == attacker.id && entry.generation == attacker.entry_generation)
                && match joint_pair(joint, joint.index - 1) {
                    Some(pair) => {
                        pair.id == target.id && pair.generation.0 == target.entry_generation as f64
                    }
                    None => {
                        joint.target_id == target.id && joint.target_generation == target.entry_generation
                    }
                }
        })
    }

    // ts: Engine.coordinatedContextLive
    fn coordinated_context_live(&self, context: &AttackInterruptionsContext) -> bool {
        let live = |id: &str, generation: Option<i64>| {
            self.state.instances.get(id).is_some_and(|card| {
                self.in_play(card) && !card.neutralized && Some(card.entry_generation) == generation
            })
        };
        live(&context.attacker_id, context.attacker_generation)
            && live(&context.target_id, context.target_generation)
            && self.joint_target_committed(&context.conflict_id, &context.target_id)
    }

    /// Whether the conflict is still initiated with the target in it.
    fn joint_target_committed(&self, conflict_id: &str, target_id: &str) -> bool {
        self.state.conflicts.iter().any(|conflict| {
            conflict.id == conflict_id
                && conflict.status == ConflictStateStatus::Initiated
                && conflict
                    .commitments
                    .iter()
                    .any(|entry| entry.instance_id == target_id && entry.role != CommitmentRole::Leader)
        })
    }

    /// ts: `validateEventSelection` for coordinated fire.
    pub(super) fn validate_coordinated_fire(&self, actor: &str, plan: &Value, ids: &[String]) -> EngineResult<()> {
        let mut options = Vec::new();
        for option in self.coordinated_options(actor)? {
            let mut current = ids.len() == 2;
            for id in &option.ids {
                current = current
                    && ids.contains(id)
                    && plan.get("generations").and_then(|all| all.get(id)).and_then(Value::as_i64)
                        == Some(self.instance(id)?.entry_generation);
            }
            if current {
                options.push(option);
            }
        }
        if options.is_empty() {
            return rejected("Choose two eligible fleets in one conflict.");
        }
        let Some(target) = plan.get("coordinatedTarget") else {
            return Ok(());
        };
        let field = |key: &str| target.get(key).and_then(Value::as_str);
        for option in &options {
            if field("conflictId") == Some(option.conflict_id.as_str())
                && field("id") == Some(option.target_id.as_str())
                && target.get("generation").and_then(Value::as_i64)
                    == Some(self.instance(&option.target_id)?.entry_generation)
            {
                return Ok(());
            }
        }
        rejected("That coordinated attack target changed.")
    }

    /// ts: `finishPlay`, the target of a coordinated attack.
    pub(super) fn prompt_coordinated_target(&mut self, actor: &str, card_id: &str, plan: &Value) -> EngineResult<()> {
        let ids: Vec<String> = plan
            .get("ids")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        let mut unique: Vec<CoordinatedOption> = Vec::new();
        for option in self.coordinated_options(actor)? {
            if option.ids.iter().all(|id| ids.contains(id))
                && !unique
                    .iter()
                    .any(|seen| seen.conflict_id == option.conflict_id && seen.target_id == option.target_id)
            {
                unique.push(option);
            }
        }
        let source = self.instance(card_id)?.clone();
        let mut targets = Vec::new();
        let mut options = Vec::new();
        for option in &unique {
            let key = format!("{}|{}", option.conflict_id, option.target_id);
            let target = self.instance(&option.target_id)?;
            targets.push(json!({
                "id": option.target_id, "generation": target.entry_generation, "conflictId": option.conflict_id,
            }));
            let label = format!("{} ({})", self.def(target)?.name, option.conflict_id);
            let quotes = self.coordinated_fire_previews(actor, &source, Some(&ids), Some(&key), None)?;
            options.push(quoted_option(&key, &label, quotes));
        }
        let resume = literal(json!({
            "flow": "coordinated-target", "sourceId": card_id, "plan": plan, "targets": targets,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": "Choose the participant fleet and conflict for both attacks.",
                "publicPrompt": format!("{} is choosing a coordinated attack target.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOption, the coordinated-target flow
    pub(super) fn finish_coordinated_target(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let source_id = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        self.must_control_hand(actor, &source_id)?;
        let pick = pending
            .resume
            .get("targets")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .find(|target| {
                let field = |key: &str| target.get(key).and_then(Value::as_str).unwrap_or_default();
                format!("{}|{}", field("conflictId"), field("id")) == option
            })
            .cloned();
        let Some(pick) = pick else {
            return rejected("Choose a legal coordinated target.");
        };
        let mut plan = pending.resume.get("plan").cloned().unwrap_or(Value::Null);
        plan.as_object_mut()
            .ok_or(EngineError::Invariant("coordinated-target: a plan object"))?
            .insert("coordinatedTarget".to_owned(), pick);
        self.finish_play_with(actor, &source_id, None, &super::play_command::PlayChoices {
            selection: Some(plan),
            ..Default::default()
        })
    }

    // ts: Engine.resolveOption, the coordinated-return flow
    pub(super) fn finish_coordinated_return(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let current = self.state.coordinated_attack.as_ref().is_some_and(|joint| {
            self.state.instances.get(&joint.target_id).is_some_and(|target| {
                target.controller_seat == actor && target.entry_generation == joint.target_generation
            }) && joint.attackers.iter().any(|entry| {
                entry.id == option
                    && self
                        .state
                        .instances
                        .get(&entry.id)
                        .is_some_and(|card| card.entry_generation == entry.generation)
            })
        });
        if !current {
            return rejected("That return-damage recipient changed.");
        }
        self.joint_mut()?.return_id = Some(option.to_owned());
        self.continue_coordinated_attack()
    }

    /// ts: `applyEventSelection` for coordinated fire: both fleets rotate, then attack together.
    pub(super) fn begin_coordinated_fire(
        &mut self,
        actor: &str,
        source_id: &str,
        plan: &Value,
        ids: &[String],
    ) -> EngineResult<()> {
        let target = plan
            .get("coordinatedTarget")
            .cloned()
            .ok_or(EngineError::Invariant("coordinated fire: a target"))?;
        let conflict_id = target
            .get("conflictId")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("coordinated fire: a conflict"))?
            .to_owned();
        let mut attackers = Vec::new();
        for id in ids {
            self.rotate_to_joint_attack(id, actor, &conflict_id)?;
            attackers.push(json!({
                "id": id,
                "generation": plan.get("generations").and_then(|all| all.get(id)),
            }));
        }
        self.state.coordinated_attack = Some(literal(json!({
            "actor": actor, "sourceId": source_id, "conflictId": conflict_id,
            "targetId": target.get("id"), "targetGeneration": target.get("generation"),
            "attackers": attackers, "phase": "event", "index": 0, "stage": "prelude", "contexts": [],
        }))?);
        Ok(())
    }

    /// ts: `rotateCard(attacker, actor, "attack", conflict)`
    pub(super) fn rotate_to_joint_attack(&mut self, id: &str, actor: &str, conflict_id: &str) -> EngineResult<()> {
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id).cloned();
        self.rotate_into_conflict(id, actor, conflict.as_ref(), |engine, card| {
            engine.can_rotate_to_attack(card, Some(conflict_id), actor)
        })
    }

    // ts: Engine.applyFleetEntryHazards
    pub(super) fn apply_fleet_entry_hazards(&mut self, conflict: &ConflictState, id: &str) -> EngineResult<()> {
        self.apply_gravity_wells(conflict, id)?;
        if conflict.war {
            self.apply_participation_minefields(conflict, id)?;
        }
        Ok(())
    }

    // ts: Engine.beginAttackDamage, its registration with a joint attack
    /// Whether the attack just recorded went to the joint attack.
    pub(super) fn register_joint_attack(&mut self) -> EngineResult<bool> {
        let Some(joint) = self
            .state
            .coordinated_attack
            .as_mut()
            .filter(|joint| joint.phase == CoordinatedAttackPhase::Register)
        else {
            return Ok(false);
        };
        let context = self
            .state
            .attack_context
            .take()
            .ok_or(EngineError::Invariant("a joint attack without a context"))?;
        joint.contexts.push(context);
        self.continue_coordinated_attack()?;
        Ok(true)
    }

    // ts: Engine.resolveAttackDamage, in the joint attack's `pre` phase
    /// Whether the attack, its reactions answered, went back to the joint attack.
    pub(super) fn store_joint_context(&mut self) -> EngineResult<bool> {
        let Some(joint) = self
            .state
            .coordinated_attack
            .as_mut()
            .filter(|joint| joint.phase == CoordinatedAttackPhase::Pre)
        else {
            return Ok(false);
        };
        let context = self
            .state
            .attack_context
            .take()
            .ok_or(EngineError::Invariant("a joint attack without a context"))?;
        *usize::try_from(joint.index - 1)
            .ok()
            .and_then(|index| joint.contexts.get_mut(index))
            .ok_or(EngineError::Invariant("the joint attack's context"))? = context;
        self.continue_coordinated_attack()?;
        Ok(true)
    }

    /// The joint context at the cursor, which then moves past it.
    fn next_joint_context(&mut self) -> EngineResult<Option<AttackInterruptionsContext>> {
        let joint = self.joint_mut()?;
        let context = usize::try_from(joint.index)
            .ok()
            .and_then(|index| joint.contexts.get(index))
            .cloned();
        if context.is_some() {
            joint.index += 1;
        }
        Ok(context)
    }

    // ts: Engine.continueCoordinatedAttack
    pub(super) fn continue_coordinated_attack(&mut self) -> EngineResult<()> {
        let Some(joint) = self.state.coordinated_attack.as_ref() else {
            return Ok(());
        };
        if self.state.pending.is_some() {
            return Ok(());
        }
        let actor = joint.actor.clone();
        if joint.phase == CoordinatedAttackPhase::Event {
            let joint = self.joint_mut()?;
            joint.phase = CoordinatedAttackPhase::Register;
            joint.index = 0;
        }
        if self.joint_mut()?.phase == CoordinatedAttackPhase::Register {
            if let Some(option) = self.next_joint_registration()? {
                return self.attack_with(&actor, &option, None);
            }
            let joint = self.joint_mut()?;
            joint.phase = CoordinatedAttackPhase::Pre;
            joint.index = 0;
        }
        if self.joint_mut()?.phase == CoordinatedAttackPhase::Pre && self.joint_attack_waits(&actor)? {
            return Ok(());
        }
        if self.joint_mut()?.phase == CoordinatedAttackPhase::Damage && self.joint_exchange(&actor)? {
            return Ok(());
        }
        while let Some(context) = self.next_joint_context()? {
            let entered = |id: &str, generation: Option<i64>| {
                self.state.instances.get(id).map(|card| card.entry_generation) == generation
            };
            if !entered(&context.attacker_id, context.attacker_generation)
                || !entered(&context.target_id, context.target_generation)
            {
                continue;
            }
            let option = joint_option(&context)?;
            self.state.attack_context = Some(context);
            return self.finish_attack_damage(&actor, &option);
        }
        let joint = self.joint_mut()?.clone();
        if joint.not_alone.is_some()
            && let Some(entry) = joint.attackers.first()
            && self.state.instances.get(&entry.id).is_some_and(|card| {
                self.in_play(card) && card.entry_generation == entry.generation
            })
        {
            let discard = literal(json!({"op": "discardEnhancementReversibly"}))?;
            self.joint_attack_receipt(|engine| {
                engine.apply_ops(&actor, &joint.source_id, &[discard], std::slice::from_ref(&entry.id))
            })?;
        }
        self.state.coordinated_attack = None;
        self.state.attack_context = None;
        self.after_action(&actor, true)
    }

    /// The next fleet that can still attack the shared target, as an `attack:` option.
    fn next_joint_registration(&mut self) -> EngineResult<Option<String>> {
        loop {
            let joint = self.joint_mut()?;
            let Some(entry) = usize::try_from(joint.index)
                .ok()
                .and_then(|index| joint.attackers.get(index))
                .cloned()
            else {
                return Ok(None);
            };
            let (target_id, generation, conflict_id) = match joint_pair(joint, joint.index) {
                Some(pair) => (pair.id.clone(), pair.generation.0, pair.conflict_id.clone()),
                None => (joint.target_id.clone(), joint.target_generation as f64, joint.conflict_id.clone()),
            };
            let actor = joint.actor.clone();
            joint.index += 1;
            let (Some(attacker), Some(target), Some(conflict)) = (
                self.state.instances.get(&entry.id),
                self.state.instances.get(&target_id),
                self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id),
            ) else {
                continue;
            };
            if attacker.entry_generation == entry.generation
                && target.entry_generation as f64 == generation
                && self
                    .calculate_attack_targets(attacker, conflict, &actor, true, None)?
                    .iter()
                    .any(|card| card.id == target_id)
            {
                return Ok(Some(format!("attack:{}:{target_id}:{conflict_id}", entry.id)));
            }
        }
    }

    /// The reactions to each attack, then the recipient of the return damage. Whether the joint
    /// attack waits or has gone on by itself; otherwise its damage follows.
    fn joint_attack_waits(&mut self, actor: &str) -> EngineResult<bool> {
        while let Some(context) = self.next_joint_context()? {
            if !self.coordinated_context_live(&context) {
                continue;
            }
            let option = joint_option(&context)?;
            self.state.attack_context = Some(context.clone());
            if self.prompt_fleet_withdrawal()? {
                return Ok(true);
            }
            let about = AboutToAttack {
                attacker: &context.attacker_id,
                target: &context.target_id,
                conflict: &context.conflict_id,
            };
            if self.any_pre_attack_response(&about)? {
                self.open_pre_attack_responses()?;
            } else {
                self.resume_attack_damage(actor, &option)?;
            }
            return Ok(true);
        }
        let mut joint = self.joint_mut()?.clone();
        if joint.not_alone.is_some() {
            joint.contexts.retain(|context| self.coordinated_context_live(context));
            joint.return_id = joint.attackers.first().map(|entry| entry.id.clone());
            self.state.coordinated_attack = Some(joint.clone());
        }
        if joint.contexts.is_empty()
            || joint.not_alone.is_none() && !self.joint_target_committed(&joint.conflict_id, &joint.target_id)
        {
            self.state.coordinated_attack = None;
            self.after_action(actor, true)?;
            return Ok(true);
        }
        if joint.return_id.as_deref().is_none_or(str::is_empty) {
            let chooser = self.instance(&joint.target_id)?.controller_seat.clone();
            let source = self.instance(&joint.source_id)?.clone();
            let mut options = Vec::new();
            for entry in &joint.attackers {
                let quotes = self.coordinated_fire_previews(&chooser, &source, None, None, Some(&entry.id))?;
                options.push(quoted_option(&entry.id, &self.def(self.instance(&entry.id)?)?.name, quotes));
            }
            let resume = literal(json!({"flow": "coordinated-return"}))?;
            let choice = self.choice(
                json!({
                    "questionSourceId": joint.source_id, "chooserSeat": chooser, "kind": "target",
                    "optional": false, "visibility": "public",
                    "prompt": "Choose which attacking fleet receives return damage.",
                    "publicPrompt": format!("{} is choosing the return-damage recipient.", self.name(&chooser)),
                    "options": options, "min": 1, "max": 1,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        let joint = self.joint_mut()?;
        joint.phase = CoordinatedAttackPhase::Damage;
        joint.stage = CoordinatedAttackStage::Prelude;
        Ok(false)
    }

    /// One stage of the shared exchange. Whether a damage batch was started; otherwise the
    /// attacks are finished one by one.
    fn joint_exchange(&mut self, actor: &str) -> EngineResult<bool> {
        // TypeScript's current attack is one of the stored contexts, so a change to it is kept.
        if let Some(current) = self.state.attack_context.clone()
            && let Some(stored) = self
                .joint_mut()?
                .contexts
                .iter_mut()
                .find(|context| context.history_id == current.history_id)
        {
            *stored = current;
        }
        let joint = self.joint_mut()?.clone();
        for conflict in &mut self.state.conflicts {
            if joint.contexts.iter().any(|context| context.conflict_id == conflict.id) {
                conflict.attack_occurred = Some(true);
            }
        }
        let returned = joint
            .return_id
            .clone()
            .ok_or(EngineError::Invariant("a joint attack without a return recipient"))?;
        let chosen = joint
            .contexts
            .iter()
            .find(|context| context.attacker_id == returned)
            .or_else(|| joint.contexts.first())
            .cloned()
            .ok_or(EngineError::Invariant("a joint attack without attacks"))?;
        self.state.attack_context = Some(chosen.clone());
        let (mut early_ids, mut return_early) = (joint.early_ids.clone(), joint.return_early);
        let mut early_returns =
            joint.not_alone.as_ref().and_then(|pair| pair.early_returns.clone()).unwrap_or_default();
        if joint.stage == CoordinatedAttackStage::Early && early_ids.is_none() {
            let mut early = Vec::new();
            for context in &joint.contexts {
                if self.coordinated_context_live(context)
                    && self.applies_first_strike(
                        self.instance(&context.attacker_id)?,
                        self.instance(&context.target_id)?,
                        false,
                    )?
                {
                    early.push(match &context.history_id {
                        Some(history) if joint.not_alone.is_some() => history.clone(),
                        _ => context.attacker_id.clone(),
                    });
                }
            }
            early_ids = Some(early);
            if joint.not_alone.is_some() {
                for context in &joint.contexts {
                    let (attacker, target) =
                        (self.instance(&context.attacker_id)?, self.instance(&context.target_id)?);
                    if self.applies_first_strike(target, attacker, true)? {
                        early_returns.extend(context.history_id.clone());
                    }
                }
            } else {
                return_early = Some(self.applies_first_strike(
                    self.instance(&joint.target_id)?,
                    self.instance(&returned)?,
                    true,
                )?);
            }
            let stored = self.joint_mut()?;
            stored.early_ids.clone_from(&early_ids);
            stored.return_early = return_early;
            if let Some(pair) = stored.not_alone.as_mut() {
                pair.early_returns = Some(early_returns.clone());
            }
        }
        let mut proposals = Vec::new();
        for context in &joint.contexts {
            if joint.stage == CoordinatedAttackStage::Finish || !self.coordinated_context_live(context) {
                continue;
            }
            let (attacker_id, target_id) = (context.attacker_id.as_str(), context.target_id.as_str());
            let (attacker, target) = (self.instance(attacker_id)?, self.instance(target_id)?);
            let conflict = self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == context.conflict_id)
                .ok_or(EngineError::Invariant("the joint attack's conflict"))?;
            let own = attack_commitment(conflict, attacker_id);
            let ability = context
                .attack_ability
                .or_else(|| own.map(|entry| entry.as_ability))
                .unwrap_or(AbilityName::Military);
            if joint.stage == CoordinatedAttackStage::Prelude {
                let from_target = self.fleet_prelude_damage(target, attacker)?;
                let from_attacker = self.fleet_prelude_damage(attacker, target)?;
                for (source, recipient, amount, attacked) in [
                    (target_id, attacker_id, from_target, false),
                    (attacker_id, target_id, from_attacker, true),
                ] {
                    let mut proposal =
                        self.attack_damage_proposal(source, recipient, amount, ability, attacked, false)?;
                    proposal.ignore_resistance = Some(true);
                    proposals.push(proposal);
                }
                continue;
            }
            let early = joint.stage == CoordinatedAttackStage::Early;
            let pair = joint.not_alone.is_some();
            let key = if pair { context.history_id.as_deref() } else { Some(attacker_id) };
            let attacker_early = early_ids.iter().flatten().any(|id| Some(id.as_str()) == key);
            let target_early = if pair {
                early_returns.iter().any(|id| Some(id.as_str()) == key)
            } else {
                return_early.unwrap_or(false)
            };
            let prevented = context.prevent_damage == Some(true);
            let mut outgoing = None;
            if early == attacker_early {
                let source = if pair { context.source_ability } else { own.map(|entry| entry.source_ability) }
                    .unwrap_or(ability);
                let amount = self.joint_outgoing(context, attacker, target, source)?;
                outgoing = Some(if prevented { 0.0 } else { amount });
            }
            let mut back = None;
            if (pair || attacker_id == returned.as_str()) && early == target_early {
                let commitment = conflict
                    .commitments
                    .iter()
                    .find(|entry| entry.instance_id == target_id && entry.role != CommitmentRole::Leader);
                if let Some(commitment) = commitment {
                    let amount = self.joint_return(context, attacker, target, commitment)?;
                    back = Some(if prevented { 0.0 } else { amount });
                }
            }
            if let Some(amount) = outgoing {
                let half = context.force_half_on_target == Some(true);
                proposals.push(self.attack_damage_proposal(attacker_id, target_id, amount, ability, true, half)?);
            }
            if let Some(amount) = back {
                proposals.push(self.attack_damage_proposal(target_id, attacker_id, amount, ability, false, false)?);
            }
        }
        let stored = self.joint_mut()?;
        stored.stage = match joint.stage {
            CoordinatedAttackStage::Prelude => CoordinatedAttackStage::Early,
            CoordinatedAttackStage::Early => CoordinatedAttackStage::Late,
            CoordinatedAttackStage::Late | CoordinatedAttackStage::Finish => CoordinatedAttackStage::Finish,
        };
        if joint.stage == CoordinatedAttackStage::Finish {
            stored.phase = CoordinatedAttackPhase::Post;
            stored.index = 0;
            self.state.attack_context = None;
            return Ok(false);
        }
        self.start_joint_damage_batch(AttackDamageBatch {
            actor: actor.to_owned(),
            option: joint_option(&chosen)?,
            force_half_on_target: false,
            next_stage: AttackDamageStage::Coordinated,
            attacker_generation: chosen
                .attacker_generation
                .ok_or(EngineError::Invariant("a joint attack without a generation"))?,
            target_generation: joint.target_generation,
            proposals,
            index: 0,
            rotations: Vec::new(),
        })?;
        Ok(true)
    }

    /// One fleet's damage to the shared target.
    fn joint_outgoing(
        &self,
        context: &AttackInterruptionsContext,
        attacker: &CardInstance,
        target: &CardInstance,
        source: AbilityName,
    ) -> EngineResult<f64> {
        self.untranslated_attack_bonuses(attacker, target)?;
        let mut amount = self.outgoing_damage(attacker, source)?
            + self.strife_attack_damage(attacker, Some(target))?
            + self.attack_outgoing_bonus(attacker)?
            + self.united_fleet_attack_bonus(attacker, target)?
            + self.same_race_attack_bonus(attacker, target)?;
        for effect in self.active_host_enhancements(attacker)? {
            amount += effect.host_attack_outgoing_bonus.map_or(0.0, |n| n.0);
        }
        if context.entrap == Some(true) {
            let printed = self.def(attacker)?.printed_abilities.military.unwrap_or(0);
            amount = js::max(0.0, (printed - attacker.normal_damage) as f64);
        }
        Ok(amount + context.attack_bonus.map_or(0.0, |n| n.0))
    }

    /// The shared target's damage to the fleet its controller chose.
    fn joint_return(
        &self,
        context: &AttackInterruptionsContext,
        attacker: &CardInstance,
        target: &CardInstance,
        commitment: &Commitment,
    ) -> EngineResult<f64> {
        let value = self.outgoing_damage(target, context.return_source.unwrap_or(commitment.source_ability))?;
        let mut amount = if commitment.half_contribution == Some(true) { (value / 2.0).ceil() } else { value };
        amount += self.strife_attack_damage(target, Some(attacker))? + self.attack_outgoing_bonus(target)?;
        if context.revenge == Some(true) {
            amount += (self.outgoing_damage(target, AbilityName::Psi)? / 2.0).ceil();
        }
        self.race_fleet_damage_guard()?;
        Ok(amount)
    }

    /// Whether the shared exchange is dealing damage.
    pub(super) fn joint_damage(&self) -> bool {
        self.state
            .coordinated_attack
            .as_ref()
            .is_some_and(|joint| joint.phase == CoordinatedAttackPhase::Damage)
    }

    /// The history a packet belongs to: during the shared exchange, that of its own attack.
    pub(super) fn packet_history_id(&self, source: Option<&str>, target: &str) -> Option<String> {
        if !self.joint_damage() {
            return self.state.attack_context.as_ref().and_then(|context| context.history_id.clone());
        }
        self.state
            .coordinated_attack
            .iter()
            .flat_map(|joint| &joint.contexts)
            .find(|context| Some(context.attacker_id.as_str()) == source && context.target_id == target)
            .and_then(|context| context.history_id.clone())
    }

    /// ts: `continueAttackDamageBatch`: each joint attack that hit a card neutralized in the
    /// shared exchange is credited with it. `hits` are the attackers that damaged it.
    pub(super) fn credit_joint_neutralization(&mut self, card_id: &str, hits: &[String]) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        let entry = json!({
            "id": card.id, "generation": generation, "seatId": card.controller_seat,
            "type": self.def(card)?.primary_type,
        });
        let ids: Vec<Option<String>> = self
            .state
            .coordinated_attack
            .iter()
            .flat_map(|joint| &joint.contexts)
            .map(|context| context.history_id.clone())
            .collect();
        for id in ids {
            let Some((index, attacker_id)) = self
                .state
                .attack_history
                .iter()
                .flatten()
                .enumerate()
                .find(|(_, history)| {
                    Some(&history.id) == id.as_ref()
                        && history.target_id == card_id
                        && history.target_generation == generation
                        && hits.contains(&history.attacker_id)
                })
                .map(|(index, history)| (index, history.attacker_id.clone()))
            else {
                continue;
            };
            if let Some(attacker) = self.state.instances.get(&attacker_id)
                && self.in_play(attacker)
                && !self.host_text_blanked(attacker)?
                && self.behavior(attacker)?.is_some_and(|b| {
                    b.fleet.as_ref().is_some_and(|f| f.chaos_per_neutralized_printed_military.is_some())
                })
            {
                return Err(EngineError::Unsupported("chaosPerNeutralizedPrintedMilitary"));
            }
            if let Some(history) = self.state.attack_history.as_mut().and_then(|all| all.get_mut(index)) {
                history.neutralized = Some(true);
                let targets = history.neutralized_targets.get_or_insert_default();
                if !targets.iter().any(|target| target.id == card_id && target.generation == generation) {
                    targets.push(literal(entry.clone())?);
                }
            }
        }
        Ok(())
    }
}
