//! The policy actions You Have a Destiny and Racial Cooperation: their target legality, the
//! payment prompt and its answer, and their effects.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction, literal},
    stat_reads::conflict_targets_seat,
};
use crate::model::{
    ActivatedBehaviorPolicyAction as Policy, CardInstance, CardType, CommitmentRole, ConflictStateStatus, MarkName,
    PendingChoice,
};
use serde_json::{Map, Value, json};

/// ts: an entry of Engine.destinyPolicyPairs.
struct DestinyPair {
    holder: String,
    generation: i64,
    mark: MarkName,
    conflict: String,
}

impl DestinyPair {
    fn mark_name(&self) -> &'static str {
        if self.mark == MarkName::Destiny { "destiny" } else { "conspiracy" }
    }

    fn to_json(&self) -> Value {
        json!({"holder": self.holder, "generation": self.generation, "mark": self.mark_name(), "conflict": self.conflict})
    }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// The answered selection, carried as JSON text through the activation's destination argument.
fn parse_selection(text: &str) -> EngineResult<Value> {
    serde_json::from_str(text).map_err(|error| EngineError::Unrepresentable(format!("a policy selection: {error}")))
}

impl Engine {
    fn policy_mark_holders(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut holders = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                holders.push(card);
            }
        }
        Ok(holders)
    }

    // ts: Engine.purgePaymentAvailable, for a base of 1
    fn policy_purge_available(&self, mark: MarkName, holders: &[&CardInstance]) -> EngineResult<bool> {
        if self.purge_mark_blocked(mark)? {
            return Ok(false);
        }
        // ts: Engine.requiredPurgeAmount: a base of 1 without Fate Awaits.
        self.fate_awaits_guard()?;
        let mut total = 0.0;
        for holder in holders {
            total += self.simple_purgeable_total(holder, mark)?;
        }
        Ok(total >= 1.0)
    }

    // ts: Engine.destinyPolicyPairs
    fn destiny_policy_pairs(&self, actor: &str, target: &CardInstance) -> EngineResult<Vec<DestinyPair>> {
        let holders = self.policy_mark_holders(actor)?;
        let mut pairs = Vec::new();
        for conflict in &self.state.conflicts {
            let supported = conflict.status == ConflictStateStatus::Initiated
                && !conflict.face_down
                && conflict_targets_seat(&self.state, conflict, actor)
                && conflict.commitments.iter().chain(conflict.supplied_strength.iter().flatten()).any(|entry| {
                    entry.instance_id == target.id
                        && entry.role == CommitmentRole::Support
                        && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                        && action_active(&self.state, entry.card_action_id.as_deref())
                });
            if !supported {
                continue;
            }
            for holder in &holders {
                for mark in [MarkName::Destiny, MarkName::Conspiracy] {
                    if !self.purge_mark_blocked(mark)?
                        && self.simple_purgeable_total(holder, mark)? > 0.0
                        && self.policy_purge_available(mark, &holders)?
                    {
                        pairs.push(DestinyPair {
                            holder: holder.id.clone(),
                            generation: holder.entry_generation,
                            mark,
                            conflict: conflict.id.clone(),
                        });
                    }
                }
            }
        }
        Ok(pairs)
    }

    // ts: Engine.policyTargetLegal, destiny and racial-cooperation
    pub(super) fn policy_target_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: Policy,
        target: Option<&CardInstance>,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        if kind == Policy::RacialCooperation {
            let race = match self.faction_enhancement_targets(source)?.first() {
                Some(beneficiary) => faction(&self.state, beneficiary)?.race.clone(),
                None => String::new(),
            };
            let wanted = target
                .map(|card| card.controller_seat.clone())
                .or_else(|| target_id.map(|id| id.strip_prefix("seat:").unwrap_or(id).to_owned()));
            return Ok(!race.is_empty()
                && faction(&self.state, actor)?.race == race
                && active_factions(&self.state).any(|seat| {
                    Some(&seat.seat_id) == wanted.as_ref() && seat.seat_id != actor && seat.race == race
                })
                && self.payment_spendable(faction(&self.state, actor)?)? >= 2.0);
        }
        let Some(target) = target.filter(|target| self.in_play(target)) else {
            return Ok(false);
        };
        Ok(!self.destiny_policy_pairs(actor, target)?.is_empty())
    }

    // ts: Engine.preparePolicyAction, destiny and racial-cooperation
    /// `Ok(true)` when the payment prompt is shown and the activation waits for it.
    pub(super) fn prepare_policy_action(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: Policy,
        target_id: Option<&str>,
        selection: Option<&str>,
    ) -> EngineResult<bool> {
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let pairs = match target {
            Some(target) if kind == Policy::Destiny => self.destiny_policy_pairs(actor, target)?,
            _ => Vec::new(),
        };
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        if let Some(selection) = selection {
            let selection = parse_selection(selection)?;
            if kind == Policy::Destiny {
                if !pairs.iter().any(|pair| {
                    let pair = pair.to_json();
                    ["holder", "generation", "mark", "conflict"].iter().all(|key| pair.get(key) == selection.get(key))
                }) {
                    return rejected("That mark payment or conflict changed.");
                }
            } else {
                let amount = selection.get("amount").and_then(Value::as_f64);
                if !amount.is_some_and(|amount| amount.fract() == 0.0 && amount >= 2.0 && amount <= spendable) {
                    return rejected("Choose an affordable influence payment.");
                }
            }
            return Ok(false);
        }
        let mut selections = Map::new();
        let mut options = Vec::new();
        if kind == Policy::Destiny {
            for (index, pair) in pairs.iter().enumerate() {
                let id = index.to_string();
                let holder = self.def(self.instance(&pair.holder)?)?.name.clone();
                let title = self.conflict_title(self.conflict(&pair.conflict)?, actor)?;
                options.push(json!({
                    "id": id,
                    "label": format!("Purge {} from {holder}; suppress support in {title}", pair.mark_name()),
                }));
                selections.insert(id, pair.to_json());
            }
        } else {
            let mut amount = 2_i64;
            while amount as f64 <= spendable {
                let id = amount.to_string();
                options.push(json!({
                    "id": id, "influenceCost": amount,
                    "label": format!("Apply {amount} influence; grant {} extra influence", amount.div_euclid(2)),
                }));
                selections.insert(id, json!({"amount": amount}));
                amount += 1;
            }
        }
        let source = self.instance(source_id)?;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("policy-action"));
        resume.insert("sourceId".to_owned(), json!(source.id));
        resume.insert("generation".to_owned(), json!(source.entry_generation));
        resume.insert("targetId".to_owned(), json!(target_id));
        if let Some(target) = target {
            resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
        }
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("selections".to_owned(), Value::Object(selections));
        let prompt = if kind == Policy::Destiny {
            "Choose a mark to purge and the conflict whose support is suppressed."
        } else {
            "Choose influence to apply for racial cooperation."
        };
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": prompt, "publicPrompt": format!("{} is choosing a policy payment.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, flow "policy-action"
    pub(crate) fn finish_policy_action(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).map(str::to_owned);
        let source_id = text("sourceId").unwrap_or_default();
        let target_id = text("targetId");
        let source = self.state.instances.get(&source_id);
        let target = target_id.as_deref().and_then(|id| self.state.instances.get(id));
        let target_changed = resume.get("targetGeneration").is_some_and(|generation| {
            target.is_none_or(|target| generation.as_i64() != Some(target.entry_generation))
        });
        let Some(source) = source.filter(|source| {
            resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
                && !target_changed
        }) else {
            return rejected("That action changed.");
        };
        let activated = self
            .behavior(source)?
            .as_ref()
            .and_then(|behavior| super::action_options::activated_of(behavior).cloned())
            .filter(|activated| activated.policy_action.is_some())
            .ok_or_else(|| EngineError::Rejected("That policy action changed.".to_owned()))?;
        let selection = resume
            .get("selections")
            .and_then(|selections| selections.get(option))
            .ok_or_else(|| EngineError::Rejected("Choose an offered payment.".to_owned()))?
            .to_string();
        self.finish_activate_with_destination(
            actor, &source_id, target_id.as_deref(), &activated, None, None, None, Some(&selection),
        )
    }

    // ts: Engine.finishActivate, the racial-cooperation payment
    pub(super) fn pay_policy_selection(&mut self, actor: &str, selection: Option<&str>) -> EngineResult<()> {
        let amount = parse_selection(selection.ok_or(EngineError::Invariant("Racial Cooperation: a payment"))?)?
            .get("amount")
            .and_then(Value::as_f64)
            .ok_or(EngineError::Invariant("Racial Cooperation: an amount"))?;
        match self.pay_influence(actor, amount)? {
            Some(error) => rejected(&error),
            None => Ok(()),
        }
    }

    // ts: Engine.applyPolicyAction, destiny and racial-cooperation
    pub(super) fn apply_policy_action(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: Policy,
        target_id: Option<&str>,
        selection: Option<&str>,
    ) -> EngineResult<()> {
        let selection = parse_selection(selection.ok_or(EngineError::Invariant("a policy action: its selection"))?)?;
        if kind == Policy::Destiny {
            let field = |key: &str| selection.get(key).and_then(Value::as_str).map(str::to_owned);
            let holder = field("holder").ok_or(EngineError::Invariant("You Have a Destiny: a mark holder"))?;
            let conflict = field("conflict").ok_or(EngineError::Invariant("You Have a Destiny: a conflict"))?;
            let mark: MarkName = serde_json::from_value(selection.get("mark").cloned().unwrap_or(Value::Null))
                .map_err(|error| EngineError::Unrepresentable(format!("a destiny payment mark: {error}")))?;
            // ts: Engine.payPurgeCost, of one mark from the chosen holder
            {
                let holders = self.policy_mark_holders(actor)?;
                if !self.policy_purge_available(mark, &holders)? {
                    return rejected(&format!("Not enough {} marks for this payment.", if mark == MarkName::Destiny { "destiny" } else { "conspiracy" }));
                }
                let mut legal = false;
                for card in &holders {
                    legal |= card.id == holder && self.simple_purgeable_total(card, mark)? > 0.0;
                }
                if !legal {
                    return rejected("Choose a current legal mark payment.");
                }
            }
            let op = literal(json!({"op": "purgeMark", "mark": mark, "amount": 1, "exactQuantity": true}))?;
            self.apply_ops(actor, source_id, &[op], &[holder])?;
            let target = self.instance(target_id.ok_or(EngineError::Invariant("You Have a Destiny: a target"))?)?;
            let (target, generation) = (target.id.clone(), target.entry_generation);
            let source_generation = self.instance(source_id)?.entry_generation;
            let id = format!("participation-effect-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let mut effect = Map::new();
            effect.insert("id".to_owned(), json!(id));
            effect.insert("sourceId".to_owned(), json!(source_id));
            effect.insert("sourceGeneration".to_owned(), json!(source_generation));
            effect.insert("kind".to_owned(), json!("suppress-support"));
            effect.insert("turn".to_owned(), json!(self.state.turn));
            effect.insert("sourceSeat".to_owned(), json!(actor));
            effect.insert("targetId".to_owned(), json!(target));
            effect.insert("generation".to_owned(), json!(generation));
            effect.insert("conflictId".to_owned(), json!(conflict));
            if let Some(action) = self.context.current_source_action_id.as_ref() {
                effect.insert("actionId".to_owned(), json!(action));
            }
            let effect = literal(Value::Object(effect))?;
            self.state.participation_effects.get_or_insert_default().push(effect);
            return self.record_benefit(json!({
                "kind": "participationEffect", "ruleEffectId": id, "sourceInstanceId": source_id,
                "seatId": actor, "amount": 1, "conflictId": conflict,
            }));
        }
        let seat = self.target_seat(&[target_id.unwrap_or_default()], actor);
        let paid = selection.get("amount").and_then(Value::as_i64).ok_or(EngineError::Invariant("Racial Cooperation: an amount"))?;
        let amount = paid.div_euclid(2);
        let id = format!("scheduled-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({"id": id, "turn": self.state.turn, "amount": amount, "remaining": amount, "activated": true}))?;
        let entry = self.faction_mut(&seat)?;
        entry.scheduled_influence.get_or_insert_default().push(grant);
        entry.temporary_influence += amount;
        self.record_benefit(json!({"kind": "scheduledInfluence", "seatId": seat, "amount": amount, "ruleEffectId": id}))
    }
}
