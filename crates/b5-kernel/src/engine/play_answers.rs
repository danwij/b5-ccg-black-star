//! The answers to the prompts a play opens (gameplay spine, milestone 27): the card target, the
//! chosen influence, the side of an applied strength and the player interventions, with the
//! effects only they reach. A guard may refuse more than TypeScript would act on, never less.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    play_command::{PlayChoices, StrengthChoice},
};
use crate::model::{
    ActWarOrRamming, CardInstance, CardType, ConflictState, ConflictStateStatus, JsRecord, PendingChoice,
    SupportOrOppose,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn text<'a>(resume: &'a JsRecord<Value>, key: &str) -> &'a str {
    resume.get(key).and_then(Value::as_str).unwrap_or_default()
}

impl Engine {
    /// The instance a resume names, whose entry must still be the one the choice recorded. A
    /// missing key records no entry.
    fn same_entry(&self, id: &str, recorded: Option<&Value>) -> bool {
        recorded.is_none_or(|recorded| {
            self.state
                .instances
                .get(id)
                .is_some_and(|card| Some(card.entry_generation) == recorded.as_i64())
        })
    }

    // ts: Engine.resolveOptionNative, the `combat-history-choice` flow
    pub(crate) fn finish_combat_history_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = text(&pending.resume, "sourceId");
        let target = text(&pending.resume, "targetId");
        let current = |id: &str, recorded: Option<&Value>| {
            self.state
                .instances
                .get(id)
                .is_some_and(|card| Some(card.entry_generation) == recorded.and_then(Value::as_i64))
        };
        if !current(source, pending.resume.get("generation"))
            || !current(target, pending.resume.get("targetGeneration"))
            || !self
                .combat_event_attacks(actor, ActWarOrRamming::Ramming, Some(target))?
                .iter()
                .any(|attack| attack.id == option)
        {
            return rejected("That historical fleet attack changed.");
        }
        self.instance_mut(source)?.selected_attack_id = Some(option.to_owned());
        self.finish_play(actor, source, Some(target))
    }

    // ts: Engine.finishSearchOutcome, the `event-mark-cost` flow
    pub(crate) fn finish_event_mark_cost(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let instance = text(resume, "instanceId");
        let target = text(resume, "targetId");
        let changed = |id: &str, recorded: Option<&Value>| {
            recorded.is_some_and(|recorded| {
                self.state.instances.get(id).map(|card| card.entry_generation) != recorded.as_i64()
            })
        };
        if changed(instance, resume.get("sourceGeneration"))
            || changed(target, resume.get("targetGeneration"))
            || resume.get("entries").is_some_and(|entries| {
                self.state.instances.get(option).map(|card| card.entry_generation)
                    != entries.get(option).and_then(Value::as_i64)
            })
        {
            return rejected("That event payment or target entry changed.");
        }
        let choices = PlayChoices {
            mark_source_id: Some(option.to_owned()),
            ..PlayChoices::default()
        };
        let target = (!target.is_empty()).then_some(target);
        self.finish_play_with(actor, instance, target, &choices)
    }

    /// The `playAnswer` probe: a play on a readied copy, then answers to its prompts at option
    /// `pick`. A play that went through first, with `reverse`, so that a reversal has one.
    pub(crate) fn probe_play_answer(
        &mut self,
        actor: &str,
        instance_id: &str,
        pick: usize,
        steps: usize,
    ) -> EngineResult<Vec<String>> {
        self.state.pending = None;
        self.probe_ready_board();
        self.begin_play(actor, instance_id)?;
        let mut answered = Vec::new();
        for _ in 0..steps {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending.flow().filter(|flow| {
                matches!(
                    *flow,
                    "target"
                        | "event-chosen-influence"
                        | "event-strength-choice"
                        | "event-rotation-cost"
                        | "player-intervention-prevent"
                        | "player-intervention-discard"
                        | "combat-history-choice"
                        | "event-mark-cost"
                )
            }) else {
                break;
            };
            let flow = flow.to_owned();
            let listed = pending.options.len();
            if listed == 0 {
                break;
            }
            let option = pending
                .options
                .get(pick % listed)
                .ok_or(EngineError::Invariant("a probed play: an option"))?;
            let chooser = pending.chooser_seat.clone();
            let mut args = JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), json!([option.id]))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(flow);
        }
        if let Some(flow) = self.state.pending.as_ref().and_then(|p| p.flow()) {
            answered.push(format!("open:{flow}"));
        }
        Ok(answered)
    }

    // ts: Engine.resolveTarget
    pub(crate) fn finish_play_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let instance = text(resume, "instanceId");
        if !self.same_entry(instance, resume.get("sourceGeneration")) {
            return rejected("That event source changed.");
        }
        let recorded = resume
            .get("targetGenerations")
            .and_then(|generations| generations.get(option));
        if !self.same_entry(option, recorded) {
            return rejected("That event target entry changed.");
        }
        if text(resume, "mode") != "event" {
            return rejected("Unknown target choice.");
        }
        self.finish_play(actor, instance, Some(option))
    }

    // ts: Engine.resolveOptionNative, event-chosen-influence
    pub(crate) fn finish_event_chosen_influence(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let instance = text(resume, "instanceId");
        let target = text(resume, "targetId");
        let source = self.state.instances.get(instance);
        if source.map(|card| card.entry_generation)
            != resume.get("sourceGeneration").and_then(Value::as_i64)
            || !self.same_entry(target, resume.get("targetGeneration"))
        {
            return rejected("That payment choice refers to an earlier entry.");
        }
        let rotation = resume.get("rotationCostId").and_then(Value::as_str);
        if let Some(id) = rotation.filter(|id| !id.is_empty())
            && self.state.instances.get(id).map(|c| c.entry_generation)
                != resume.get("rotationGeneration").and_then(Value::as_i64)
        {
            return rejected("That payment character changed entry.");
        }
        // `Number(option)`: the offered options are whole numbers.
        let amount = option
            .parse::<f64>()
            .map_err(|_| EngineError::Unsupported("event-chosen-influence: not a number"))?;
        let choices = PlayChoices {
            rotation_cost_id: rotation.map(str::to_owned),
            variable_amount: Some(amount),
            strength: None,
            mark_source_id: None,
            selected_conflict_id: None,
            selection: None,
            ..PlayChoices::default()
        };
        let target = (!target.is_empty()).then_some(target);
        self.finish_play_with(actor, instance, target, &choices)
    }

    // ts: Engine.resolveOptionNative, event-rotation-cost and event-strength-choice
    pub(crate) fn finish_event_strength_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let instance = text(resume, "instanceId");
        let target = text(resume, "targetId");
        let paying = pending.flow() == Some("event-rotation-cost");
        let rotation = if paying {
            option
        } else {
            text(resume, "rotationCostId")
        };
        let recorded = resume
            .get("rotationGenerations")
            .and_then(|generations| generations.get(rotation));
        if !self.state.instances.contains_key(instance)
            || !self.same_entry(instance, resume.get("sourceGeneration"))
            || !self.same_entry(rotation, recorded)
            || !self.same_entry(target, resume.get("targetGeneration"))
        {
            return rejected("The event payment or target entry changed.");
        }
        let strength = if paying {
            None
        } else if option == "oppose" {
            Some(StrengthChoice {
                role: SupportOrOppose::Oppose,
                side_seat: None,
                ability: None,
                recycle_id: None,
            })
        } else {
            Some(StrengthChoice {
                role: SupportOrOppose::Support,
                side_seat: Some(option.get(8..).unwrap_or_default().to_owned()),
                ability: None,
                recycle_id: None,
            })
        };
        let choices = PlayChoices {
            rotation_cost_id: Some(rotation.to_owned()),
            variable_amount: resume.get("variableAmount").and_then(Value::as_f64),
            strength,
            mark_source_id: None,
            selected_conflict_id: None,
            selection: None,
            ..PlayChoices::default()
        };
        let target = (!target.is_empty()).then_some(target);
        self.finish_play_with(actor, instance, target, &choices)
    }

    // ts: Engine.recordIntervention
    pub(super) fn record_intervention(
        &mut self,
        source_id: &str,
        perform: impl FnOnce(&mut Self) -> EngineResult<()>,
    ) -> EngineResult<()> {
        let start = self.state.operations.len();
        let recording = self.context.recording_event_effects;
        self.context.recording_event_effects = true;
        let performed = perform(self);
        self.context.recording_event_effects = recording;
        performed?;
        if recording {
            return Ok(());
        }
        let ids: Vec<String> = self
            .state
            .operations
            .iter()
            .skip(start)
            .map(|op| op.id.clone())
            .collect();
        if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| {
            play.source_instance_id.as_deref() == Some(source_id)
                && !play.reversed
                && play.prevented != Some(true)
        }) {
            play.operation_ids.extend(ids);
        }
        Ok(())
    }

    /// `interventionDiscardCharacters` of a seat.
    pub(crate) fn intervention_discard_characters(&self, seat: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut characters = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && !self.is_ambassador(&card.id)
            {
                characters.push(card);
            }
        }
        Ok(characters)
    }

    /// `playerEnhancements` of a seat.
    pub(crate) fn player_enhancements(&self, seat: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut enhancements = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            if !self.in_play(card)
                || !self.is_effective_enhancement(card)?
                || self.is_ambassador(&card.id)
                || card.uncontrolled_global == Some(true)
                || self
                    .behavior(card)?
                    .is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.global == Some(true)))
            {
                continue;
            }
            enhancements.push(card);
        }
        Ok(enhancements)
    }

    pub(super) fn is_ambassador(&self, id: &str) -> bool {
        self.state
            .factions
            .iter()
            .any(|seat| seat.ambassador_instance_id.as_deref() == Some(id))
    }

    /// The names of `cards` as options, and their entry generations.
    fn option_entries(
        &self,
        cards: &[&CardInstance],
        prefix: &str,
    ) -> EngineResult<(Vec<Value>, Map<String, Value>)> {
        let mut options = Vec::with_capacity(cards.len());
        let mut entries = Map::new();
        for card in cards {
            options.push(json!({
                "id": card.id,
                "label": format!("{prefix}{}", self.def(card)?.name),
            }));
            entries.insert(card.id.clone(), Value::from(card.entry_generation));
        }
        Ok((options, entries))
    }

    /// A mandatory public list choice of one.
    fn prompt_intervention(
        &mut self,
        chooser: &str,
        prompt: String,
        public_prompt: String,
        options: Vec<Value>,
        resume: Map<String, Value>,
    ) -> EngineResult<()> {
        let partial = json!({
            "chooserSeat": chooser,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public_prompt,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.beginPlayerIntervention
    pub(crate) fn begin_player_intervention(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        target_id: &str,
    ) -> EngineResult<()> {
        let target = self.state.instances.get(target_id);
        let seat = target.map_or_else(
            || target_id.strip_prefix("seat:").unwrap_or(target_id).to_owned(),
            |card| card.controller_seat.clone(),
        );
        if kind == "discard-or-no-income" {
            let candidates = self.intervention_discard_characters(&seat)?;
            let (mut options, entries) = self.option_entries(&candidates, "Discard ")?;
            options.insert(
                0,
                json!({
                    "id": "no-income",
                    "label": "Gain no influence from conflicts this turn",
                }),
            );
            let mut resume = Map::new();
            for (key, value) in [
                ("flow", Value::from("player-intervention-discard")),
                ("actor", Value::from(actor)),
                ("sourceId", Value::from(source_id)),
                ("kind", Value::from(kind)),
                ("seatId", Value::from(seat.as_str())),
                ("turn", Value::from(self.state.turn)),
                ("entries", Value::Object(entries)),
            ] {
                resume.insert(key.to_owned(), value);
            }
            let public = format!("{} is choosing the price of power.", self.name(&seat));
            return self.prompt_intervention(
                &seat,
                "Discard a character you control, or gain no influence from conflicts this turn."
                    .to_owned(),
                public,
                options,
                resume,
            );
        }
        let (cost, order, generation) = if kind == "rotate-character" {
            let target = target.ok_or(EngineError::Unsupported("an intervention: no target"))?;
            let definition = self.def(target)?;
            let cost = if definition.undefined_influence_cost == Some(true) {
                None
            } else {
                Some(
                    definition
                        .printed_cost
                        .ok_or(EngineError::Unsupported("an intervention: no printed cost"))?,
                )
            };
            (
                cost,
                vec![target.owner_seat.clone()],
                Some(target.entry_generation),
            )
        } else {
            let cost = 3 * faction(&self.state, &seat)?.unrest;
            (
                Some(cost),
                self.turn_order(),
                target.map(|card| card.entry_generation),
            )
        };
        let mut data = Map::new();
        data.insert("actor".to_owned(), Value::from(actor));
        data.insert("sourceId".to_owned(), Value::from(source_id));
        data.insert("kind".to_owned(), Value::from(kind));
        data.insert("seatId".to_owned(), Value::from(seat));
        data.insert("targetId".to_owned(), Value::from(target_id));
        if let Some(generation) = generation {
            data.insert("targetGeneration".to_owned(), Value::from(generation));
        }
        data.insert(
            "cost".to_owned(),
            cost.map_or(Value::Null, |cost| Value::from(cost.max(0))),
        );
        data.insert("order".to_owned(), Value::from(order));
        data.insert("turn".to_owned(), Value::from(self.state.turn));
        self.offer_intervention_prevention(data)
    }

    // ts: Engine.offerInterventionPrevention
    fn offer_intervention_prevention(&mut self, data: Map<String, Value>) -> EngineResult<()> {
        let word = |key: &str| data.get(key).and_then(Value::as_str).unwrap_or_default();
        let order: Vec<String> = data
            .get("order")
            .and_then(Value::as_array)
            .map(|order| {
                order
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let cost = data.get("cost").and_then(Value::as_i64);
        if let Some(chooser) = order.first() {
            let spendable = self.payment_spendable(faction(&self.state, chooser)?)?;
            let mut options = vec![json!({ "id": "decline", "label": "Allow the event" })];
            if let Some(cost) = cost
                && spendable >= cost as f64
            {
                options.push(json!({
                    "id": "pay",
                    "label": format!("Apply {cost} influence; prevent the event"),
                }));
            }
            let prompt = match cost {
                Some(cost) => format!("Apply {cost} influence to prevent this event?"),
                None => {
                    "This character has no defined cost; prevention cannot be paid.".to_owned()
                }
            };
            let public = format!("{} may prevent the event.", self.name(chooser));
            let mut resume = data.clone();
            resume.insert(
                "flow".to_owned(),
                Value::from("player-intervention-prevent"),
            );
            return self.prompt_intervention(chooser, prompt, public, options, resume);
        }
        let (source, actor) = (word("sourceId").to_owned(), word("actor").to_owned());
        if word("kind") == "rotate-character" {
            let target = word("targetId").to_owned();
            if self.state.instances.get(&target).is_some_and(|card| {
                self.in_play(card)
                    && Some(card.entry_generation)
                        == data.get("targetGeneration").and_then(Value::as_i64)
            }) {
                let op = super::helpers::literal::<crate::model::EffectOp>(json!({ "op": "rotateTargetIfReady", "record": true }))?;
                self.record_intervention(&source.clone(), |engine| {
                    engine.apply_ops(&actor, &source, &[op], &[target])
                })?;
            }
            return Ok(());
        }
        let candidates = self.player_enhancements(word("seatId"))?;
        if candidates.is_empty() {
            return Ok(());
        }
        let (options, entries) = self.option_entries(&candidates, "")?;
        let public = format!("{} is choosing an enhancement.", self.name(&actor));
        let mut resume = data.clone();
        resume.insert(
            "flow".to_owned(),
            Value::from("player-intervention-discard"),
        );
        resume.insert("entries".to_owned(), Value::Object(entries));
        self.prompt_intervention(
            &actor,
            "Choose one of the target player's enhancements to discard.".to_owned(),
            public,
            options,
            resume,
        )
    }

    // ts: Engine.resolveOptionNative, player-intervention-prevent
    pub(crate) fn finish_intervention_prevent(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        if resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn) {
            return rejected("That prevention window expired.");
        }
        let source_id = text(resume, "sourceId").to_owned();
        let order = resume.get("order").and_then(Value::as_array);
        if order.and_then(|order| order.first()).and_then(Value::as_str) != Some(actor)
            || !self.state.instances.contains_key(&source_id)
        {
            return rejected("That prevention choice changed.");
        }
        if option != "pay" {
            let mut data: Map<String, Value> = resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            if let Some(Value::Array(order)) = data.get_mut("order")
                && !order.is_empty()
            {
                order.remove(0);
            }
            return self.offer_intervention_prevention(data);
        }
        let Some(cost) = resume.get("cost").and_then(Value::as_f64) else {
            return rejected("That cost is undefined.");
        };
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(error);
        }
        if let Some(play) = self
            .state
            .event_plays
            .iter_mut()
            .rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source_id.as_str()))
        {
            play.prevented = Some(true);
            play.irreversible_reason =
                Some("The event was prevented by its printed payment.".to_owned());
        }
        let source = self.instance(&source_id)?;
        let summary = format!("{} prevents {}.", self.name(actor), self.def(source)?.name);
        self.log("public", &summary, None)
    }

    // ts: Engine.resolveOptionNative, player-intervention-discard
    pub(crate) fn finish_intervention_discard(
        &mut self,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = text(resume, "sourceId").to_owned();
        let seat = text(resume, "seatId").to_owned();
        let event_actor = text(resume, "actor").to_owned();
        let kind = text(resume, "kind").to_owned();
        if !self.state.instances.contains_key(&source_id)
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected("That intervention expired.");
        }
        if option == "no-income" && kind == "discard-or-no-income" {
            let op = super::helpers::literal::<crate::model::EffectOp>(json!({ "op": "turnRule", "kind": "no-conflict-income" }))?;
            return self.record_intervention(&source_id.clone(), |engine| {
                engine.apply_ops(&event_actor, &source_id, &[op], &[format!("seat:{seat}")])
            });
        }
        let candidates = if kind == "discard-enhancement" {
            self.player_enhancements(&seat)?
        } else {
            self.intervention_discard_characters(&seat)?
        };
        let recorded = resume
            .get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        // The candidates are the seat's cards in play.
        if !candidates
            .iter()
            .any(|card| card.id == option && Some(card.entry_generation) == recorded)
        {
            return rejected("That selected card changed.");
        }
        let target = option.to_owned();
        let op = super::helpers::literal::<crate::model::EffectOp>(json!({ "op": "discardEnhancementReversibly" }))?;
        self.record_intervention(&source_id.clone(), |engine| {
            engine.apply_ops(&event_actor, &source_id, &[op], &[target])
        })
    }

    // ts: Engine.applyApplicableOps, conflictStrength
    pub(crate) fn add_conflict_strength(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let index = targets
            .first()
            .and_then(|id| self.state.conflicts.iter().position(|c| c.id == *id));
        let Some(index) = index.filter(|index| {
            self.state
                .conflicts
                .get(*index)
                .is_some_and(|c| c.status == ConflictStateStatus::Initiated)
        }) else {
            return rejected("Choose an initiated conflict.");
        };
        let role = op
            .get("role")
            .and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("conflictStrength: no role"))?;
        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Unsupported("conflictStrength: no amount"))?;
        let conflict: &ConflictState = self
            .state
            .conflicts
            .get(index)
            .ok_or(EngineError::Invariant("a conflict is missing"))?;
        let conflict_id = conflict.id.clone();
        let oppose = role == "oppose";
        if oppose
            && self
                .state
                .favor_obligations
                .iter()
                .flatten()
                .any(|duty| duty.recipient == actor && duty.conflict_id.as_deref() == Some(conflict_id.as_str()))
        {
            return Ok(());
        }
        if oppose && amount > 0 && self.state.monitored_deals.is_some() {
            let voluntary = self.context.current_source_action_id.is_some()
                || self.state.phase == crate::model::PhaseName::Action
                    && self.behavior(self.instance(source_id)?)?.is_some_and(|behavior| behavior.event.is_some());
            let origin = if voluntary {
                crate::model::VoluntaryOrMandatoryOrReversal::Voluntary
            } else {
                crate::model::VoluntaryOrMandatoryOrReversal::Mandatory
            };
            self.monitored_opposition(actor, &conflict_id, origin)?;
        }
        let source = self.instance(source_id)?;
        let legacy = self.continuity_kind(source)?
            == Some(crate::model::ContinuityCardPolicy::Legacy);
        if amount <= 0 && !legacy {
            return Ok(());
        }
        let generation = source.entry_generation;
        let action = self.ongoing_action_id(source_id)?;
        let id = format!("strength-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut entry = Map::new();
        entry.insert("id".to_owned(), Value::from(id.as_str()));
        entry.insert("sourceInstanceId".to_owned(), Value::from(source_id));
        entry.insert("actorSeat".to_owned(), Value::from(actor));
        entry.insert("sourceGeneration".to_owned(), Value::from(generation));
        entry.insert("amount".to_owned(), Value::from(amount));
        entry.insert("role".to_owned(), Value::from(role));
        if let Some(side) = op.get("sideSeat").and_then(Value::as_str) {
            entry.insert("sideSeat".to_owned(), Value::from(side));
        }
        if let Some(action) = action {
            entry.insert("cardActionId".to_owned(), Value::from(action));
            entry.insert("turn".to_owned(), Value::from(self.state.turn));
        }
        let entry = super::helpers::literal(Value::Object(entry))?;
        self.state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("a conflict is missing"))?
            .strength_adjustments
            .get_or_insert_default()
            .push(entry);
        self.record_benefit(json!({
            "kind": "conflictStrength",
            "ruleEffectId": id,
            "targetConflictId": conflict_id,
            "seatId": actor,
            "amount": amount,
        }))
    }

    // ts: Engine.eventStrengthAmount
    pub(crate) fn event_strength_amount(
        &self,
        actor: &str,
        card: &CardInstance,
        amount: &crate::model::EventBehaviorConflictStrengthAmount,
        variable_amount: Option<f64>,
        rotation_cost_id: Option<&str>,
        ability: Option<&str>,
    ) -> EngineResult<f64> {
        let amount = serde_json::to_value(amount)
            .map_err(|error| EngineError::Unrepresentable(format!("a strength: {error}")))?;
        Ok(match amount.as_str() {
            Some("vorlon-influence") => self.play_vorlon_influence(actor, card)?,
            Some("paid-half") => (variable_amount.unwrap_or(0.0) / 2.0).floor(),
            Some("techno-mages") => 3.0 * self.techno_mage_count(actor)?,
            Some("rotated-ability") => {
                let card = rotation_cost_id.and_then(|id| self.state.instances.get(id));
                let ability = match ability {
                    Some("diplomacy") => Some(crate::model::AbilityName::Diplomacy),
                    Some("intrigue") => Some(crate::model::AbilityName::Intrigue),
                    Some("leadership") => Some(crate::model::AbilityName::Leadership),
                    Some("half-psi") => Some(crate::model::AbilityName::Psi),
                    _ => None,
                };
                let (Some(card), Some(name)) = (card, ability) else {
                    return Err(EngineError::Rejected("Choose an ability for the applied opposition.".to_owned()));
                };
                let definition = self.def(card)?;
                let value = self.reader().current_ability(card, &definition, name)?;
                if name == crate::model::AbilityName::Psi { (value / 2.0).ceil() } else { value }
            }
            _ => amount.as_f64().unwrap_or(0.0),
        })
    }

    /// The sides `finishPlay` offers for an applied strength.
    pub(crate) fn event_strength_options(
        &self,
        actor: &str,
        conflict: &ConflictState,
        oppose_only: bool,
    ) -> EngineResult<Vec<(String, String)>> {
        let title = self.conflict_title(conflict, actor)?;
        let support = |side: &str| -> EngineResult<(String, String)> {
            let name = self.name(side);
            let faction_name = if name
                .get(..3)
                .is_some_and(|start| start.eq_ignore_ascii_case("the"))
                && name.chars().nth(3).is_some_and(char::is_whitespace)
            {
                name
            } else {
                format!("the {name}")
            };
            Ok((
                format!("support:{side}"),
                format!(
                    "Support {faction_name} in {title} — {}",
                    self.side_standing_phrase(
                        conflict,
                        if conflict.multi_side { side } else { &conflict.initiator_seat }
                    )?
                ),
            ))
        };
        let opposition = || -> EngineResult<(String, String)> {
            Ok((
                "oppose".to_owned(),
                format!(
                    "Oppose {title} — {}",
                    self.side_standing_phrase(conflict, "oppose")?
                ),
            ))
        };
        if oppose_only {
            Ok(vec![opposition()?])
        } else if conflict.multi_side {
            active_factions(&self.state)
                .map(|seat| support(&seat.seat_id))
                .collect()
        } else {
            Ok(vec![support(&conflict.initiator_seat)?, opposition()?])
        }
    }
}
