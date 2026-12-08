//! Events whose play first collects a selection plan (`EventSelectionPlan`): the prompts,
//! their answers, the plan's validation and its application inside `finishPlay`, and the
//! public quotes of the ambassador offers.

use super::{
    Engine,
    coordinated_fire::quoted_option,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    participation::number,
};
use crate::model::{
    CardInstance, CardType, CommitmentRole, ConflictStateStatus, EventBehaviorSelection, MarkName,
    PendingChoice, ShadowOrVorlon, ZoneName,
};
use EventBehaviorSelection::{
    AboveItAll, AmbassadorOffers, CheatFate, CoordinatedFire, DiplomaticAdjustments, NewlySponsored,
    SameConflictFleets, SevereDamage, ThreeAreOne, Weapons,
};

/// `token.slice(0, token.lastIndexOf("#"))` and the index after it.
fn split_token(token: &str) -> (&str, &str) {
    token.rfind('#').map_or(("", token), |at| (token.get(..at).unwrap_or_default(), token.get(at + 1..).unwrap_or_default()))
}
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn whole(value: f64) -> EngineResult<i64> {
    super::helpers::safe_integer(value, "an event selection amount")
}

fn selection_resume(source_id: &str, plan: &Value, stage: &str) -> EngineResult<Map<String, Value>> {
    literal(json!({
        "flow": "event-selection", "instanceId": source_id, "plan": plan,
        "questionSourceAnnounced": false, "stage": stage,
    }))
}

fn mark_of(offer: ShadowOrVorlon) -> MarkName {
    match offer {
        ShadowOrVorlon::Shadow => MarkName::Shadow,
        ShadowOrVorlon::Vorlon => MarkName::Vorlon,
    }
}

fn mark_text(offer: ShadowOrVorlon) -> &'static str {
    match offer {
        ShadowOrVorlon::Shadow => "shadow",
        ShadowOrVorlon::Vorlon => "vorlon",
    }
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The plan's object, created when a prompt first needs one.
fn plan_fields(plan: &mut Value) -> EngineResult<&mut Map<String, Value>> {
    plan.as_object_mut()
        .ok_or(EngineError::Invariant("event selection: a plan object"))
}

/// `(plan.offeredSeats ??= []).push(seat)`
fn push_offered(plan: &mut Value, seat: &str) -> EngineResult<()> {
    let fields = plan_fields(plan)?;
    let offered = fields
        .entry("offeredSeats")
        .or_insert_with(|| Value::Array(Vec::new()));
    offered
        .as_array_mut()
        .ok_or(EngineError::Invariant("event selection: offeredSeats"))?
        .push(json!(seat));
    Ok(())
}

impl Engine {
    fn selection_mode(&self, source: &CardInstance) -> EngineResult<Option<EventBehaviorSelection>> {
        Ok(self
            .behavior(source)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.selection)))
    }

    fn ambassador_offer_mark(&self, source: &CardInstance) -> EngineResult<ShadowOrVorlon> {
        self.behavior(source)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.ambassador_mark_offer))
            .ok_or(EngineError::Invariant("ambassador offers without a mark"))
    }

    /// The seat's ambassador when it can rotate and pay for the offer.
    fn ready_offer_ambassador(&self, seat_id: &str) -> EngineResult<Option<String>> {
        let seat = faction(&self.state, seat_id)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(None);
        };
        Ok((self.in_play(ambassador)
            && self.search_cost_character_ready(seat_id, ambassador)?
            && self.payment_spendable(seat)? >= self.host_rotate_influence_cost(ambassador)?)
            .then(|| ambassador.id.clone()))
    }

    // ts: Engine.promptEventSelection
    pub(crate) fn prompt_event_selection(
        &mut self,
        actor: &str,
        source_id: &str,
        existing: Option<Value>,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let mode = self
            .selection_mode(source)?
            .ok_or(EngineError::Invariant("promptEventSelection: a selection mode"))?;
        if mode == ThreeAreOne && self.event_selection_cards(actor, source)?.len() < 3 {
            return rejected("Three legal controlled characters are required.");
        }
        if !self.event_play_legal(actor, source)? {
            return rejected("That event is no longer legal.");
        }
        let available = (self.payment_spendable(faction(&self.state, actor)?)?
            - self.event_influence_cost(actor, source, None)?)
            .floor();
        if available < 0.0 {
            return rejected("There is not enough influence to play that event.");
        }
        let mut plan = match existing {
            Some(plan) => plan,
            None => {
                let generations: Map<String, Value> = self
                    .event_selection_cards(actor, source)?
                    .into_iter()
                    .map(|card| (card.id.clone(), json!(card.entry_generation)))
                    .collect();
                json!({"sourceGeneration": source.entry_generation, "ids": [], "generations": generations})
            }
        };
        plan_fields(&mut plan)?
            .entry("actor")
            .or_insert_with(|| json!(actor));
        let announced = mode == AmbassadorOffers;
        match mode {
            CheatFate => return self.prompt_cheat_fate(actor, source_id, plan),
            DiplomaticAdjustments => return self.prompt_diplomatic_adjustments(actor, source_id, plan),
            AboveItAll if plan.get("conflictId").is_none() => {
                let options: Vec<Value> = self
                    .above_conflicts()
                    .into_iter()
                    .map(|conflict| Ok(json!({"id": conflict.id, "label": self.conflict_title(conflict, actor)?})))
                    .collect::<EngineResult<_>>()?;
                let resume = selection_resume(source_id, &plan, "above-conflict")?;
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                        "prompt": "Choose a conflict you may support.",
                        "publicPrompt": format!("{} is choosing a conflict.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    resume,
                )?;
                self.prompt(choice);
                return Ok(());
            }
            AboveItAll => {
                let id = plan.get("conflictId").and_then(Value::as_str).unwrap_or_default();
                if !self.above_conflicts().iter().any(|conflict| conflict.id == id) {
                    return rejected("That conflict is no longer eligible.");
                }
                return self.prompt_selection_targets(actor, source_id, mode, plan, available);
            }
            AmbassadorOffers => {}
            CoordinatedFire | NewlySponsored | SameConflictFleets | SevereDamage | ThreeAreOne | Weapons => {
                return self.prompt_selection_targets(actor, source_id, mode, plan, available);
            }
        }
        let offered = strings(plan.get("offeredSeats"));
        let next = active_factions(&self.state)
            .find(|seat| !offered.contains(&seat.seat_id))
            .map(|seat| seat.seat_id.clone());
        let Some(next) = next else {
            return self.finish_play_with(actor, source_id, None, &super::play_command::PlayChoices {
                selection: Some(plan),
                ..Default::default()
            });
        };
        let Some(ambassador_id) = self.ready_offer_ambassador(&next)? else {
            push_offered(&mut plan, &next)?;
            return self.prompt_event_selection(actor, source_id, Some(plan));
        };
        let ambassador = self.instance(&ambassador_id)?;
        let generation = ambassador.entry_generation;
        let cost = self.host_rotate_influence_cost(ambassador)?;
        let name = self.def(ambassador)?.name.clone();
        if let Some(generations) = plan_fields(&mut plan)?
            .get_mut("generations")
            .and_then(Value::as_object_mut)
        {
            generations.insert(ambassador_id.clone(), json!(generation));
        }
        let source = self.instance(source_id)?.clone();
        let offer = mark_text(self.ambassador_offer_mark(&source)?);
        let option = |id: &str, preview: Option<Value>, label: String| {
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(id));
            if let Some(preview) = preview {
                option.insert("ambassadorOffer".to_owned(), preview);
            }
            option.insert("label".to_owned(), json!(label));
            Value::Object(option)
        };
        let decline = self.ambassador_offer_previews(&next, &source, Some(&plan), Some(false))?;
        let accept = self.ambassador_offer_previews(&next, &source, Some(&plan), Some(true))?;
        let label = if cost != 0.0 {
            format!("Rotate {name} and apply {} influence", crate::model::js::number_to_string(cost))
        } else {
            format!("Rotate {name}")
        };
        let options = vec![
            option("decline", decline, "Decline".to_owned()),
            option("accept", accept, label),
        ];
        let resume = literal(json!({
            "flow": "event-selection", "instanceId": source_id, "plan": plan,
            "questionSourceAnnounced": announced,
            "stage": "ambassador-offer", "offeredSeat": next, "ambassadorId": ambassador_id,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": next, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Rotate your faction ambassador to gain a {offer} mark?"),
                "publicPrompt": format!("{} is considering an ambassador offer.", self.name(&next)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    /// ts: the rest of `promptEventSelection`: a payment, then the targets.
    fn prompt_selection_targets(
        &mut self,
        actor: &str,
        source_id: &str,
        mode: EventBehaviorSelection,
        plan: Value,
        available: f64,
    ) -> EngineResult<()> {
        let resume = |stage: &str| selection_resume(source_id, &plan, stage);
        if mode == SevereDamage && plan.get("amount").is_none() {
            let options: Vec<Value> = (0..=whole(available)?)
                .map(|amount| json!({"id": amount.to_string(), "label": format!("Apply {amount} influence")}))
                .collect();
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose influence to apply, then allocate severe damage removal.",
                    "publicPrompt": format!("{} is choosing a payment.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                resume("payment")?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        let source = self.instance(source_id)?;
        let source_name = self.def(source)?.name.clone();
        let quotes = self.coordinated_fire_previews(actor, source, None, None, None)?;
        let mut options = Vec::new();
        let above = plan.get("conflictId").and_then(Value::as_str)
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        for card in self.event_selection_cards(actor, source)? {
            if mode == AboveItAll && !above.is_some_and(|conflict| self.supports_side(card, conflict, actor)) {
                continue;
            }
            let label = if card.face_down { "Face-down card".to_owned() } else { self.def(card)?.name.clone() };
            if mode == SevereDamage {
                for index in 1..=card.severe_damage {
                    options.push(json!({"id": format!("{}#{index}", card.id), "label": format!("{label}: severe damage token {index}")}));
                }
                continue;
            }
            let suffix = if mode == AboveItAll {
                ": apply 1 influence".to_owned()
            } else if mode == NewlySponsored {
                ": apply 4 influence".to_owned()
            } else if mode == Weapons {
                format!(
                    ": apply {} influence",
                    self.def(card)?.printed_cost.map_or_else(|| "undefined".to_owned(), |cost| cost.to_string())
                )
            } else {
                String::new()
            };
            let quotes = quotes.as_ref().map(|all| {
                all.iter()
                    .filter(|quote| strings(quote.get("selectionRefs")).contains(&card.id))
                    .cloned()
                    .collect()
            });
            options.push(quoted_option(&card.id, &format!("{label}{suffix}"), quotes));
        }
        let amount = plan.get("amount").and_then(Value::as_i64).unwrap_or(0);
        let count = if mode == ThreeAreOne {
            Some(3)
        } else if mode == SevereDamage {
            Some(usize::try_from(amount).unwrap_or(0).min(options.len()))
        } else {
            None
        };
        let min = count.unwrap_or(if matches!(mode, SameConflictFleets | CoordinatedFire) { 2 } else { 0 });
        let max = count.unwrap_or(if mode == AboveItAll {
            options.len().min(usize::try_from(whole(available)?).unwrap_or(0))
        } else if mode == CoordinatedFire {
            2
        } else if mode == NewlySponsored {
            options.len().min(usize::try_from(whole((available / 4.0).floor())?).unwrap_or(0))
        } else {
            options.len()
        });
        let prompt = if mode == CoordinatedFire {
            "Choose exactly two ready fleets to attack together.".to_owned()
        } else if mode == SameConflictFleets {
            "Choose at least two of your fleets supporting or opposing the same conflict.".to_owned()
        } else if mode == SevereDamage {
            format!("Choose {} severe damage tokens to remove.", count.unwrap_or(0))
        } else {
            "Choose any number of targets; the listed payments are added together.".to_owned()
        };
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": prompt,
                "publicPrompt": format!("{} is choosing {source_name} recipients.", self.name(actor)),
                "options": options, "min": min, "max": max,
            }),
            resume("targets")?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOption, the event-selection flow
    pub(crate) fn finish_event_selection(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let mut plan = resume.get("plan").cloned().unwrap_or(Value::Null);
        let event_actor = plan
            .get("actor")
            .and_then(Value::as_str)
            .unwrap_or(actor)
            .to_owned();
        let instance_id = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let source = self.must_control_hand(&event_actor, &instance_id)?;
        if Some(source.entry_generation) != plan.get("sourceGeneration").and_then(Value::as_i64) {
            return rejected("That event entry changed.");
        }
        let mut unique = option_ids.to_vec();
        unique.sort();
        unique.dedup();
        if unique.len() != option_ids.len() {
            return rejected("Choose each option only once.");
        }
        match resume.get("stage").and_then(Value::as_str) {
            Some("ambassador-offer") => {
                if resume.get("offeredSeat").and_then(Value::as_str) != Some(actor) {
                    return rejected("That offer belongs to another player.");
                }
                if option_ids.first().map(String::as_str) == Some("accept") {
                    let ambassador = resume
                        .get("ambassadorId")
                        .map(|id| id.as_str().map_or_else(|| id.to_string(), str::to_owned))
                        .unwrap_or_else(|| "undefined".to_owned());
                    plan_fields(&mut plan)?
                        .get_mut("ids")
                        .and_then(Value::as_array_mut)
                        .ok_or(EngineError::Invariant("event selection: plan ids"))?
                        .push(json!(ambassador));
                }
                push_offered(&mut plan, actor)?;
                self.prompt_event_selection(&event_actor, &instance_id, Some(plan))
            }
            Some("above-conflict") => {
                let id = option_ids.first().cloned().unwrap_or_default();
                plan_fields(&mut plan)?.insert("conflictId".to_owned(), json!(id));
                self.prompt_event_selection(&event_actor, &instance_id, Some(plan))
            }
            Some("destiny-source") => {
                let id = option_ids.first().cloned().unwrap_or_default();
                plan_fields(&mut plan)?.insert("destinyId".to_owned(), json!(id));
                self.prompt_event_selection(&event_actor, &instance_id, Some(plan))
            }
            Some("destiny-amount") => {
                let amount: f64 = option_ids.first().and_then(|id| id.parse().ok()).unwrap_or(f64::NAN);
                plan_fields(&mut plan)?.insert("destinyAmount".to_owned(), number(amount)?);
                self.prompt_event_selection(&event_actor, &instance_id, Some(plan))
            }
            Some("diplomacy") => {
                let key = resume.get("field").and_then(Value::as_str).unwrap_or("undefined").to_owned();
                if !self.event_diplomatic_fields(actor)?.contains(&key) {
                    return rejected("That tension rating changed.");
                }
                let amount: f64 = option_ids.first().and_then(|id| id.parse().ok()).unwrap_or(f64::NAN);
                let fields = plan_fields(&mut plan)?;
                let deltas = fields.entry("deltas").or_insert_with(|| json!({}));
                deltas
                    .as_object_mut()
                    .ok_or(EngineError::Invariant("event selection: deltas"))?
                    .insert(key, number(amount)?);
                self.prompt_event_selection(actor, &instance_id, Some(plan))
            }
            Some("payment") => {
                let amount: f64 = option_ids
                    .first()
                    .and_then(|id| id.parse().ok())
                    .unwrap_or(f64::NAN);
                plan_fields(&mut plan)?.insert("amount".to_owned(), number(amount)?);
                self.prompt_event_selection(actor, &instance_id, Some(plan))
            }
            Some(stage) if stage != "targets" => {
                Err(EngineError::unsupported_named("event-selection answer", stage))
            }
            _ => {
                plan_fields(&mut plan)?.insert("ids".to_owned(), json!(option_ids));
                self.finish_play_with(&event_actor, &instance_id, None, &super::play_command::PlayChoices {
                    selection: Some(plan),
                    ..Default::default()
                })
            }
        }
    }

    // ts: Engine.validateEventSelection
    /// The influence the selection adds to the event's effect-text payment.
    pub(crate) fn validate_event_selection(
        &self,
        actor: &str,
        source: &CardInstance,
        plan: &Value,
    ) -> EngineResult<f64> {
        let ids = strings(plan.get("ids"));
        let mut unique = ids.clone();
        unique.sort();
        unique.dedup();
        if Some(source.entry_generation) != plan.get("sourceGeneration").and_then(Value::as_i64)
            || unique.len() != ids.len()
        {
            return rejected("That event selection changed.");
        }
        let mode = self
            .selection_mode(source)?
            .ok_or(EngineError::Invariant("validateEventSelection: a selection mode"))?;
        if mode == DiplomaticAdjustments {
            let fields = self.event_diplomatic_fields(actor)?;
            let deltas = plan.get("deltas").and_then(Value::as_object);
            if deltas.map_or(0, Map::len) != fields.len()
                || fields.iter().any(|key| {
                    !deltas.and_then(|d| d.get(key)).and_then(Value::as_f64).is_some_and(|v| v == -1.0 || v == 0.0 || v == 1.0)
                })
            {
                return rejected("Complete each diplomatic adjustment.");
            }
            return Ok(0.0);
        }
        if mode == CheatFate {
            return self.validate_cheat_fate(actor, plan, &ids);
        }
        if mode != AmbassadorOffers {
            return self.validate_selection_targets(actor, source, plan, mode, &ids);
        }
        let offered = strings(plan.get("offeredSeats"));
        if active_factions(&self.state).any(|seat| !offered.contains(&seat.seat_id)) {
            return rejected("Complete every player's offer.");
        }
        for id in &ids {
            let Some(card) = self.state.instances.get(id) else {
                return rejected("An accepted ambassador offer changed.");
            };
            let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == card.controller_seat) else {
                return rejected("An accepted ambassador offer changed.");
            };
            let generation = plan.get("generations").and_then(|g| g.get(id)).and_then(Value::as_i64);
            if seat.eliminated
                || seat.ambassador_instance_id.as_deref() != Some(id.as_str())
                || Some(card.entry_generation) != generation
                || !self.in_play(card)
                || !self.search_cost_character_ready(&seat.seat_id, card)?
                || self.payment_spendable(seat)? < self.host_rotate_influence_cost(card)?
            {
                return rejected("An accepted ambassador offer changed.");
            }
        }
        Ok(0.0)
    }

    /// ts: `validateEventSelection` for the card-target modes.
    fn validate_selection_targets(
        &self,
        actor: &str,
        source: &CardInstance,
        plan: &Value,
        mode: EventBehaviorSelection,
        tokens: &[String],
    ) -> EngineResult<f64> {
        let cards = self.event_selection_cards(actor, source)?;
        let ids: Vec<&str> = tokens
            .iter()
            .map(|token| if mode == SevereDamage { split_token(token).0 } else { token.as_str() })
            .collect();
        for id in &ids {
            let generation = plan.get("generations").and_then(|g| g.get(*id)).and_then(Value::as_i64);
            if !cards.iter().any(|card| card.id == *id && Some(card.entry_generation) == generation) {
                return rejected("A selected card is no longer eligible.");
            }
        }
        match mode {
            AboveItAll => {
                let conflict = plan.get("conflictId").and_then(Value::as_str)
                    .and_then(|id| self.above_conflicts().into_iter().find(|conflict| conflict.id == id));
                let Some(conflict) = conflict else {
                    return rejected("Choose your supporters in the selected conflict.");
                };
                for id in &ids {
                    if !self.supports_side(self.instance(id)?, conflict, actor) {
                        return rejected("Choose your supporters in the selected conflict.");
                    }
                }
                Ok(ids.len() as f64)
            }
            ThreeAreOne => {
                if ids.len() != 3 {
                    return rejected("Choose exactly three of your characters.");
                }
                Ok(0.0)
            }
            SameConflictFleets => {
                let together = self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated
                        && ids.iter().all(|id| {
                            conflict.commitments.iter().any(|entry| {
                                entry.instance_id == *id
                                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                            })
                        })
                });
                if ids.len() < 2 || !together {
                    return rejected("Choose at least two fleets in the same conflict.");
                }
                Ok(0.0)
            }
            NewlySponsored => Ok(4.0 * ids.len() as f64),
            Weapons => {
                let mut total = 0.0;
                for id in &ids {
                    let cost = self.def(self.instance(id)?)?.printed_cost
                        .ok_or(EngineError::Invariant("a Weapon without a printed cost"))?;
                    total += cost as f64;
                }
                Ok(total)
            }
            CoordinatedFire => {
                self.validate_coordinated_fire(actor, plan, tokens)?;
                Ok(0.0)
            }
            AmbassadorOffers | SevereDamage | DiplomaticAdjustments | CheatFate => {
                let amount = plan.get("amount").and_then(Value::as_f64).unwrap_or(f64::NAN);
                let available: i64 = cards.iter().map(|card| card.severe_damage).sum();
                if amount.fract() != 0.0 || amount < 0.0
                    || tokens.len() as f64 != amount.min(available as f64)
                {
                    return rejected("Choose the paid number of available severe damage tokens.");
                }
                for token in tokens {
                    let (id, index) = split_token(token);
                    let severe = self.instance(id)?.severe_damage;
                    if !index.parse::<i64>().is_ok_and(|index| index >= 1 && index <= severe) {
                        return rejected("That severe damage token changed.");
                    }
                }
                Ok(amount)
            }
        }
    }

    /// ts: `applyEventSelection` for the card-target modes.
    fn apply_selection_targets(
        &mut self,
        actor: &str,
        source_id: &str,
        mode: EventBehaviorSelection,
        ids: Vec<String>,
    ) -> EngineResult<()> {
        if mode == ThreeAreOne {
            let id = format!("three-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let mut members = Vec::new();
            for member in &ids {
                let card = self.instance(member)?;
                if !card.neutralized {
                    members.push(json!({"id": card.id, "generation": card.entry_generation,
                        "neutralizationSequence": card.neutralized_at_sequence.unwrap_or(0)}));
                }
            }
            let grant = literal(json!({"id": id, "actor": actor, "sourceId": source_id,
                "turn": self.state.turn, "members": members}))?;
            self.state.tactics_three.get_or_insert_default().push(grant);
            return self.record_benefit(json!({"kind": "tacticsThree", "ruleEffectId": id, "seatId": actor, "amount": 1}));
        }
        if mode == SevereDamage {
            let mut amounts: Vec<(String, i64)> = Vec::new();
            for token in &ids {
                let id = split_token(token).0;
                match amounts.iter_mut().find(|(seen, _)| seen == id) {
                    Some((_, amount)) => *amount += 1,
                    None => amounts.push((id.to_owned(), 1)),
                }
            }
            for (id, amount) in amounts {
                let op = literal(json!({"op": "removeDamage", "kind": "severe", "amount": amount}))?;
                self.apply_ops(actor, source_id, &[op], &[id])?;
            }
            return Ok(());
        }
        for id in ids {
            match mode {
                SameConflictFleets => {
                    let op = literal(json!({"op": "continuousAbility", "ability": "military", "amount": 2, "until": "endOfTurn"}))?;
                    self.apply_ops(actor, source_id, &[op], &[id])?;
                }
                Weapons => {
                    let op = literal(json!({"op": "discardEnhancementReversibly"}))?;
                    self.apply_ops(actor, source_id, &[op], &[id])?;
                }
                AmbassadorOffers | NewlySponsored | SevereDamage | ThreeAreOne | AboveItAll | CoordinatedFire
                | DiplomaticAdjustments | CheatFate => {
                    let target = self.instance(&id)?;
                    if target.rotated || target.neutralized {
                        continue;
                    }
                    if self.def(target)?.primary_type == CardType::Fleet {
                        return Err(EngineError::Unsupported("applyEventSelection: newly-sponsored fleet rotation"));
                    }
                    if !self.can_rotate_card_for_cost(target)? {
                        continue;
                    }
                    self.rotate_location_for_effect(&id, actor)?;
                    let target = self.instance(&id)?;
                    let (seat, generation, sequence) = (target.controller_seat.clone(), target.entry_generation, target.rotation_sequence);
                    self.record_benefit(json!({
                        "kind": "forcedRotation", "seatId": seat, "amount": 1, "targetInstanceId": id,
                        "targetEntryGeneration": generation, "effectSequence": sequence, "effectTurn": self.state.turn,
                    }))?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.applyEventSelection
    pub(crate) fn apply_event_selection(
        &mut self,
        actor: &str,
        source_id: &str,
        plan: &Value,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?.clone();
        let mode = self
            .selection_mode(&source)?
            .ok_or(EngineError::Invariant("applyEventSelection: a selection mode"))?;
        match mode {
            AboveItAll => {
                let conflict = plan.get("conflictId").and_then(Value::as_str).map(str::to_owned);
                for id in strings(plan.get("ids")) {
                    self.add_above_policy(actor, source_id, &id, conflict.as_deref())?;
                }
                return Ok(());
            }
            CheatFate => return self.apply_cheat_fate(actor, source_id, plan),
            DiplomaticAdjustments => return self.apply_diplomatic_adjustments(actor, source_id, plan),
            CoordinatedFire => {
                return self.begin_coordinated_fire(actor, source_id, plan, &strings(plan.get("ids")));
            }
            AmbassadorOffers => {}
            NewlySponsored | SameConflictFleets | SevereDamage | ThreeAreOne | Weapons => {
                return self.apply_selection_targets(actor, source_id, mode, strings(plan.get("ids")));
            }
        }
        let offer = self.ambassador_offer_mark(&source)?;
        let mark = mark_of(offer);
        for id in strings(plan.get("ids")) {
            let ambassador = self.instance(&id)?;
            let seat_id = ambassador.controller_seat.clone();
            let cost = self.host_rotate_influence_cost(ambassador)?;
            let seat = faction(&self.state, &seat_id)?;
            let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
            self.rotate_for_cost(&id, &seat_id)?;
            let seat = faction(&self.state, &seat_id)?;
            let (ordinary_applied, temporary_applied) =
                (seat.applied_influence - ordinary, temporary - seat.temporary_influence);
            self.record_benefit(json!({
                "kind": "effectTextApplication", "seatId": seat_id, "amount": number(cost)?,
                "ordinaryApplied": ordinary_applied, "temporaryApplied": temporary_applied,
                "effectTurn": self.state.turn,
            }))?;
            let ambassador = self.instance(&id)?;
            let (generation, sequence) = (ambassador.entry_generation, ambassador.rotation_sequence);
            self.record_benefit(json!({
                "kind": "forcedRotation", "seatId": seat_id, "amount": 1, "targetInstanceId": id,
                "targetEntryGeneration": generation, "effectSequence": sequence,
                "effectTurn": self.state.turn,
            }))?;
            let before = self.mark_total(self.instance(&id)?, mark)?;
            let add = literal(json!({"op": "addMark", "mark": mark_text(offer), "amount": 1}))?;
            self.apply_ops(actor, source_id, &[add], std::slice::from_ref(&id))?;
            let gained = self.mark_total(self.instance(&id)?, mark)? - before;
            if gained != 0.0 {
                let op = if offer == ShadowOrVorlon::Shadow { "gainShadowInfluence" } else { "gainVorlonInfluence" };
                let gain = literal(json!({"op": op, "amount": number(gained)?}))?;
                self.apply_ops(actor, source_id, &[gain], &[])?;
            }
        }
        Ok(())
    }

    // ts: Engine.aboveConflicts
    fn above_conflicts(&self) -> Vec<&crate::model::ConflictState> {
        self.state.conflicts.iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated && conflict.multi_side)
            .collect()
    }

    // ts: Engine.supportsSide
    fn supports_side(&self, card: &CardInstance, conflict: &crate::model::ConflictState, seat: &str) -> bool {
        self.resolution_participant_entries(conflict).iter().any(|entry| {
            entry.instance_id == card.id
                && entry.role == CommitmentRole::Support
                && (if entry.side_seat.is_empty() { conflict.initiator_seat.as_str() } else { entry.side_seat.as_str() }) == seat
        })
    }

    // ts: Engine.addParticipationEventPolicy, for Above It All
    fn add_above_policy(&mut self, actor: &str, source_id: &str, target_id: &str, conflict_id: Option<&str>) -> EngineResult<()> {
        self.add_participation_event_policy(actor, source_id, "above-it-all", Some(target_id), conflict_id)
    }

    // ts: Engine.addParticipationEventPolicy
    pub(crate) fn add_participation_event_policy(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        target_id: Option<&str>,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let id = format!("participation-policy-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let generation = target_id.and_then(|target| self.state.instances.get(target)).map(|card| card.entry_generation);
        let mut policy = json!({"id": id, "kind": kind, "actorSeat": actor, "turn": self.state.turn,
            "sourceId": source_id});
        if let Some(fields) = policy.as_object_mut() {
            if let Some(target) = target_id {
                fields.insert("targetId".to_owned(), json!(target));
            }
            if let Some(generation) = generation {
                fields.insert("generation".to_owned(), json!(generation));
            }
            if let Some(conflict) = conflict_id {
                fields.insert("conflictId".to_owned(), json!(conflict));
            }
        }
        self.state.participation_policies.get_or_insert_default().push(literal(policy)?);
        self.record_benefit(json!({"kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": id}))
    }

    // ts: Engine.requiredPurgeAmount
    pub(super) fn required_purge(&self, base: f64) -> EngineResult<f64> {
        self.fate_awaits_guard()?;
        Ok(base.max(0.0))
    }

    // ts: Engine.eventDiplomaticFields
    fn event_diplomatic_fields(&self, actor: &str) -> EngineResult<Vec<String>> {
        let seat = faction(&self.state, actor)?;
        let (race, id) = (format!("{}->", seat.race), format!("{}->", seat.faction_id));
        let mut keys: Vec<String> = self.state.tensions.keys()
            .filter(|key| key.starts_with(&race) || key.starts_with(&id))
            .cloned()
            .collect();
        keys.sort();
        Ok(std::iter::once("unrest".to_owned()).chain(keys).collect())
    }

    fn own_characters(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut ids = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                ids.push(card.id.clone());
            }
        }
        Ok(ids)
    }

    /// ts: the cheat-fate branch of `promptEventSelection`.
    fn prompt_cheat_fate(&mut self, actor: &str, source_id: &str, mut plan: Value) -> EngineResult<()> {
        let characters = self.own_characters(actor)?;
        let required = self.required_purge(1.0)?;
        let Some(destiny) = plan.get("destinyId").and_then(Value::as_str).map(str::to_owned) else {
            let mut options = vec![json!({"id": "none", "label": "Purge no marks"})];
            for id in &characters {
                let card = self.instance(id)?;
                if let Some(generations) = plan_fields(&mut plan)?.get_mut("generations").and_then(Value::as_object_mut) {
                    generations.insert(id.clone(), json!(card.entry_generation));
                }
                if self.simple_purgeable_total(card, MarkName::Destiny)? >= required && !self.purge_mark_blocked(MarkName::Destiny)? {
                    options.push(json!({"id": id, "label": self.def(card)?.name}));
                }
            }
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                    "prompt": "Choose your character whose Destiny marks may be purged, or purge none.",
                    "publicPrompt": format!("{} is choosing a Destiny source.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                selection_resume(source_id, &plan, "destiny-source")?,
            )?;
            self.prompt(choice);
            return Ok(());
        };
        let Some(amount) = plan.get("destinyAmount").and_then(Value::as_f64) else {
            let host = self.state.instances.get(&destiny).filter(|host| {
                characters.contains(&host.id)
                    && plan.get("generations").and_then(|g| g.get(&host.id)).and_then(Value::as_i64) == Some(host.entry_generation)
            });
            let maximum = match host {
                Some(host) if !self.purge_mark_blocked(MarkName::Destiny)? => self.mark_total(host, MarkName::Destiny)?,
                _ => 0.0,
            };
            let steps = whole((maximum / required).floor())?;
            let options: Vec<Value> = (0..=steps)
                .map(|n| {
                    let amount = n as f64 * required;
                    Ok(json!({"id": crate::model::js::number_to_string(amount),
                        "label": format!("Purge {} Destiny marks; up to {} Doom marks",
                            crate::model::js::number_to_string(amount), crate::model::js::number_to_string(2.0 * amount))}))
                })
                .collect::<EngineResult<_>>()?;
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "How many Destiny marks will you purge?",
                    "publicPrompt": format!("{} is choosing a purge quantity.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                selection_resume(source_id, &plan, "destiny-amount")?,
            )?;
            self.prompt(choice);
            return Ok(());
        };
        let mut options = Vec::new();
        if !self.purge_mark_blocked(MarkName::Doom)? {
            for id in &characters {
                let card = self.instance(id)?;
                let name = self.def(card)?.name.clone();
                for index in 1..=whole(self.mark_total(card, MarkName::Doom)?)? {
                    options.push(json!({"id": format!("{id}#{index}"), "label": format!("{name}: Doom mark {index}")}));
                }
            }
        }
        let max = options.len().min(usize::try_from(whole(2.0 * amount)?).unwrap_or(0));
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": format!("Choose up to {} Doom marks to purge.", crate::model::js::number_to_string(2.0 * amount)),
                "publicPrompt": format!("{} is allocating Doom purges.", self.name(actor)),
                "options": options, "min": 0, "max": max,
            }),
            selection_resume(source_id, &plan, "targets")?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    /// ts: the cheat-fate branch of `validateEventSelection`.
    fn validate_cheat_fate(&self, actor: &str, plan: &Value, ids: &[String]) -> EngineResult<f64> {
        let own = |id: &str| -> EngineResult<Option<&CardInstance>> {
            let Some(card) = self.state.instances.get(id) else { return Ok(None) };
            Ok((card.controller_seat == actor && self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && plan.get("generations").and_then(|g| g.get(id)).and_then(Value::as_i64) == Some(card.entry_generation))
                .then_some(card))
        };
        let count = plan.get("destinyAmount").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let host = own(plan.get("destinyId").and_then(Value::as_str).unwrap_or_default())?;
        let destiny_short = match host {
            Some(host) => self.purge_mark_blocked(MarkName::Destiny)? || self.mark_total(host, MarkName::Destiny)? < count,
            None => true,
        };
        let destiny_required = self.required_purge(1.0)?;
        let doom_required = self.required_purge(1.0)?;
        if count.fract() != 0.0 || count < 0.0
            || (count > 0.0 && destiny_short)
            || count % destiny_required != 0.0
            || ids.len() as f64 % doom_required != 0.0
            || ids.len() as f64 > 2.0 * count
        {
            return rejected("That Destiny payment changed.");
        }
        if !ids.is_empty() && self.purge_mark_blocked(MarkName::Doom)? {
            return rejected("Doom marks cannot be purged.");
        }
        for token in ids {
            let (id, index) = split_token(token);
            let Some(card) = own(id)? else { return rejected("That Doom mark changed.") };
            let doom = self.mark_total(card, MarkName::Doom)?;
            if !index.parse::<i64>().is_ok_and(|n| n >= 1 && n as f64 <= doom) {
                return rejected("That Doom mark changed.");
            }
        }
        Ok(0.0)
    }

    /// ts: the cheat-fate branch of `applyEventSelection`.
    fn apply_cheat_fate(&mut self, actor: &str, source_id: &str, plan: &Value) -> EngineResult<()> {
        let amount = plan.get("destinyAmount").and_then(Value::as_f64).unwrap_or(0.0);
        if amount != 0.0 {
            let destiny = plan.get("destinyId").and_then(Value::as_str).unwrap_or_default().to_owned();
            let op = literal(json!({"op": "purgeMark", "mark": "destiny", "amount": number(amount)?, "exactQuantity": true}))?;
            self.apply_ops(actor, source_id, &[op], &[destiny])?;
        }
        let mut amounts: Vec<(String, i64)> = Vec::new();
        for token in strings(plan.get("ids")) {
            let id = split_token(&token).0.to_owned();
            match amounts.iter_mut().find(|(seen, _)| *seen == id) {
                Some((_, amount)) => *amount += 1,
                None => amounts.push((id, 1)),
            }
        }
        for (id, amount) in amounts {
            let op = literal(json!({"op": "purgeMark", "mark": "doom", "amount": amount, "exactQuantity": true}))?;
            self.apply_ops(actor, source_id, &[op], &[id])?;
        }
        Ok(())
    }

    /// ts: the diplomatic-adjustments branch of `promptEventSelection`.
    fn prompt_diplomatic_adjustments(&mut self, actor: &str, source_id: &str, plan: Value) -> EngineResult<()> {
        let field = self.event_diplomatic_fields(actor)?.into_iter()
            .find(|key| plan.get("deltas").and_then(|d| d.get(key)).is_none());
        let Some(field) = field else {
            return self.finish_play_with(actor, source_id, None, &super::play_command::PlayChoices {
                selection: Some(plan),
                ..Default::default()
            });
        };
        let current = if field == "unrest" {
            faction(&self.state, actor)?.unrest.to_string()
        } else {
            self.state.tensions.get(&field).map_or_else(|| "undefined".to_owned(), ToString::to_string)
        };
        let options: Vec<Value> = [-1, 0, 1].iter().map(|amount: &i64| {
            let label = match amount {
                0 => "Leave unchanged".to_owned(),
                1 => "+1".to_owned(),
                other => other.to_string(),
            };
            json!({"id": amount.to_string(), "label": label})
        }).collect();
        let mut resume = selection_resume(source_id, &plan, "diplomacy")?;
        resume.insert("field".to_owned(), json!(field));
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Adjust {field} (currently {current})."),
                "publicPrompt": format!("{} is choosing diplomatic adjustments.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    /// ts: the diplomatic-adjustments branch of `applyEventSelection`.
    fn apply_diplomatic_adjustments(&mut self, actor: &str, source_id: &str, plan: &Value) -> EngineResult<()> {
        let deltas: Vec<(String, f64)> = plan.get("deltas").and_then(Value::as_object)
            .map(|d| d.iter().map(|(k, v)| (k.clone(), v.as_f64().unwrap_or(0.0))).collect())
            .unwrap_or_default();
        let controller = self.instance(source_id)?.controller_seat.clone();
        for (key, amount) in deltas {
            let start = self.state.change_log.len();
            if key == "unrest" {
                let op = literal(json!({"op": "adjustUnrest", "amount": number(amount)?, "who": "actor"}))?;
                self.apply_ops(actor, source_id, &[op], &[])?;
            } else {
                let before = self.state.tensions.get(&key).copied().unwrap_or(0);
                self.set_tension(&key, before as f64 + amount, Some(&controller))?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(0);
                self.record_tension_change(&key, (after - before) as f64)?;
            }
            let changes: Vec<(String, i64)> = self.state.change_log.iter().skip(start)
                .map(|change| (change.id.clone(), change.amount))
                .collect();
            for (id, amount) in changes {
                self.record_benefit(json!({"kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id}))?;
            }
        }
        Ok(())
    }

    // ts: Engine.planningWinners
    pub(crate) fn planning_winners(&self, actor: &str, world: &Engine) -> EngineResult<Vec<String>> {
        let mut probe = world.what_if_world(actor);
        if probe.offer_paid_recovery_returns()? {
            return rejected("Unsupported victory return choice");
        }
        probe.check_shadow_war_threshold()?;
        Ok(probe
            .current_victory_candidates()?
            .into_iter()
            .map(|winner| winner.seat_id)
            .collect())
    }

    // ts: Engine.ambassadorOfferPreviews
    pub(crate) fn ambassador_offer_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        existing: Option<&Value>,
        choice: Option<bool>,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        let offer = behavior
            .as_ref()
            .and_then(|b| b.event.as_ref().and_then(|event| event.ambassador_mark_offer));
        let Some(offer) = offer else { return Ok(None) };
        if !matches!(
            behavior.as_ref().map(|b| b.id.as_str()),
            Some("event.what-do-you-want" | "event.who-are-you")
        ) || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        match self.measure_ambassador_offers(actor, source, existing, choice, offer) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    fn measure_ambassador_offers(
        &self,
        actor: &str,
        source: &CardInstance,
        existing: Option<&Value>,
        choice: Option<bool>,
        offer: ShadowOrVorlon,
    ) -> EngineResult<Option<Value>> {
        let mark = mark_of(offer);
        let event_actor = existing
            .and_then(|plan| plan.get("actor"))
            .and_then(Value::as_str)
            .unwrap_or(actor)
            .to_owned();
        // ts: Engine.ambassadorOfferContext
        let mut initial = self.planning_world(actor)?;
        let announced = if initial.state.instances.contains_key(&source.id) {
            source.id.clone()
        } else if event_actor != actor {
            // A foreign announcement discloses only the event identity and actor.
            initial.make_instance(&event_actor, &source.definition_id, ZoneName::Hand)?
        } else {
            return rejected("Unknown announced event");
        };
        let assets: Vec<(String, i64, bool)> = controlled(&initial.state.instances, actor)
            .filter(|card| initial.in_play(card))
            .map(|card| (card.id.clone(), card.normal_damage, card.neutralized))
            .collect();
        let power = initial.opportunity_power()?;
        let paid = initial.paid_influence(actor)?;
        let before_winners = self.planning_winners(actor, &initial)?;
        let announced = if event_actor == actor { source.id.clone() } else { announced };
        if !initial.state.instances.contains_key(&announced) {
            return Ok(None);
        }
        let seats: Vec<String> = active_factions(&initial.state).map(|seat| seat.seat_id.clone()).collect();
        let offered = strings(existing.and_then(|plan| plan.get("offeredSeats")));
        let existing_ids = strings(existing.and_then(|plan| plan.get("ids")));
        let mut fixed = Vec::new();
        for id in &existing_ids {
            let Some(card) = initial.state.instances.get(id) else { return Ok(None) };
            fixed.push(card.controller_seat.clone());
        }
        let mut eligible: Vec<(String, String)> = Vec::new();
        for seat in &seats {
            if offered.contains(seat) {
                continue;
            }
            if let Some(id) = initial.ready_offer_ambassador(seat)? {
                eligible.push((id, seat.clone()));
            }
        }
        if eligible.len() > 4 {
            // Every remaining subset is required; never omit an adverse response.
            return Ok(None);
        }
        let marks_before = number(initial.faction_mark_total(faction(&initial.state, actor)?, mark)?)?;
        let elder_before = initial.permanent_elder(offer);
        let previous: Vec<String> = initial.state.event_plays.iter().map(|play| play.id.clone()).collect();
        let mut cases = Vec::new();
        let nodes = std::cell::Cell::new(0);
        for mask in 0..(1_usize << eligible.len()) {
            let selected: Vec<&(String, String)> = eligible
                .iter()
                .enumerate()
                .filter(|(index, _)| mask & (1 << index) != 0)
                .map(|(_, entry)| entry)
                .collect();
            let accept = selected.iter().any(|(_, seat)| seat == actor);
            if choice.is_some_and(|choice| choice != accept) {
                continue;
            }
            let mut q = initial.what_if_world(actor);
            let Some(card) = q.state.instances.get(&announced) else { return Ok(None) };
            let card_generation = card.entry_generation;
            let ids: Vec<String> = existing_ids.iter().cloned().chain(selected.iter().map(|(id, _)| id.clone())).collect();
            let mut generations = Map::new();
            for id in &ids {
                let generation = q
                    .state
                    .instances
                    .get(id)
                    .map(|card| card.entry_generation)
                    .ok_or_else(|| EngineError::Rejected("An offered ambassador left play.".to_owned()))?;
                generations.insert(id.clone(), json!(generation));
            }
            let plan = json!({
                "actor": event_actor, "sourceGeneration": card_generation, "ids": ids,
                "offeredSeats": seats, "generations": generations,
            });
            q.planned(|q| q.finish_play_with(&event_actor, &announced, None, &super::play_command::PlayChoices {
                selection: Some(plan),
                ..Default::default()
            }))?;
            let accepted: Vec<String> = fixed.iter().cloned().chain(selected.iter().map(|(_, seat)| seat.clone())).collect();
            let rotation = selected.iter().find(|(_, seat)| seat == actor).map(|(id, _)| id.clone());
            let mut measure = |query: &mut Engine| -> EngineResult<Option<Value>> {
                let mut settled: Option<Engine> = None;
                query.replacement_followup_branches(&event_actor, 1, &mut |done, steps| {
                    if steps.iter().all(|step| {
                        step.get("flow").and_then(Value::as_str) == Some("response")
                            && step.get("optionId").and_then(Value::as_str) == Some("decline")
                    }) {
                        settled = Some(done.clone());
                    }
                    Ok(())
                })?;
                let Some(done) = settled else { return Ok(None) };
                for seat in &seats {
                    if faction(&done.state, seat)?.eliminated {
                        return Ok(None);
                    }
                }
                let applied = done
                    .state
                    .event_plays
                    .iter()
                    .any(|play| !previous.contains(&play.id) && play.source_instance_id.as_deref() == Some(announced.as_str()));
                // ts: Engine.ambassadorOfferMeasures
                let seat = faction(&done.state, actor)?;
                let cost = (seat.applied_influence - seat.temporary_influence - paid).max(0);
                let mut losses = Vec::new();
                for (id, damage, neutralized) in &assets {
                    let card = done.state.instances.get(id);
                    let removed = card.is_none_or(|c| !done.in_play(c));
                    let dealt = (card.map_or(*damage, |c| c.normal_damage) - damage).max(0);
                    let newly = !neutralized && card.is_some_and(|c| c.neutralized);
                    if removed || dealt != 0 || newly {
                        losses.push(json!({"ref": id, "damage": dealt, "neutralized": newly, "removed": removed}));
                    }
                }
                let mut quote = Map::new();
                quote.insert("accept".to_owned(), json!(accept));
                quote.insert("acceptedSeats".to_owned(), json!(if applied { accepted.clone() } else { Vec::new() }));
                quote.insert("power".to_owned(), json!(done.opportunity_power_delta(&power)?));
                quote.insert("rating".to_owned(), json!(done.opportunity_rating_delta(&power)?));
                quote.insert("influenceCost".to_owned(), json!(cost));
                quote.insert("marksAfter".to_owned(), number(done.faction_mark_total(seat, mark)?)?);
                quote.insert("elderAfter".to_owned(), json!(done.permanent_elder(offer)));
                quote.insert("losses".to_owned(), Value::Array(losses));
                quote.insert("winners".to_owned(), json!(self.planning_winners(actor, &done)?));
                if applied && let Some(rotation) = &rotation {
                    quote.insert("rotationRef".to_owned(), json!(rotation));
                }
                quote.insert("marksBefore".to_owned(), marks_before.clone());
                quote.insert("elderBefore".to_owned(), json!(elder_before));
                Ok(Some(Value::Object(quote)))
            };
            let combine = |responses: Value, _: &[Value]| json!({
                "accept": accept, "acceptedSeats": [], "power": [], "rating": [], "winners": [],
                "influenceCost": 0, "marksBefore": marks_before, "marksAfter": marks_before,
                "elderBefore": elder_before, "elderAfter": elder_before, "losses": [],
                "responses": responses,
            });
            let Some(outcome) = self.public_play_response_walk(actor, q, &nodes, &mut measure, &combine)? else {
                return Ok(None);
            };
            cases.push(outcome);
        }
        if cases.is_empty() {
            return Ok(None);
        }
        Ok(Some(json!({
            "mark": mark_text(offer), "stage": if existing.is_some() { "response" } else { "play" },
            "beforeWinners": before_winners, "cases": cases,
        })))
    }
}
