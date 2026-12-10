//! Playing an aftermath (gameplay spine, milestone 25): the `aftermath:` answer of the aftermath
//! round, the target prompt and `finishAftermathPlay` for a card without a further choice. A
//! settlement, payment, recovery or other special effect is refused by name.

use super::{
    Engine,
    casualty_aftermath::CasualtyChoice,
    error::{EngineError, EngineResult},
    helpers::{faction, literal, safe_integer},
};
use crate::model::{
    AbilityName,
    AftermathBehaviorAttackMark as AttackMark,
    AftermathBehavior, AftermathBehaviorRecovery, CardType, ConflictStateStatus, EffectOp, IdGeneration,
    MarkName, OpportunityOrRise, PendingChoice, ResponseCardPolicy, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

/// `Number(text)` for a chosen option id.
fn js_number(text: &str) -> EngineResult<f64> {
    let text = text.trim();
    Ok(if text.is_empty() { 0.0 } else { text.parse::<f64>().unwrap_or(f64::NAN) })
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

/// The `chosenMark`, `reduceAbility` and `raiseAbility` answers of `finishAftermathPlay`.
#[derive(Clone, Copy, Default)]
pub(crate) struct AftermathPicks {
    pub(crate) mark: Option<MarkName>,
    pub(crate) reduce: Option<AbilityName>,
    pub(crate) raise: Option<AbilityName>,
}

fn text<T: serde::Serialize>(value: &T) -> EngineResult<String> {
    match serde_json::to_value(value) {
        Ok(Value::String(text)) => Ok(text),
        _ => Err(EngineError::Unrepresentable(
            "an aftermath field is not a string".to_owned(),
        )),
    }
}

/// The target kinds that reject a play with no target.
const TARGETED: [&str; 13] = [
    "character",
    "participant",
    "any-participant",
    "damaged-fleet",
    "participant-fleet",
    "other-faction",
    "any-faction",
    "own-supporting-with-mark",
    "aftermath-on-controlled",
    "aftermath-on-other",
    "own-ambassador",
    "any-ambassador",
    "any-inner-circle",
];

/// The target kinds that ask for the choice when there is one to make.
const CHOSEN: [&str; 11] = [
    "other-faction",
    "any-faction",
    "own-supporting-with-mark",
    "any-participant",
    "participant-fleet",
    "damaged-fleet",
    "aftermath-on-controlled",
    "aftermath-on-other",
    "own-ambassador",
    "any-ambassador",
    "any-inner-circle",
];

impl Engine {
    /// The `playAftermath` probes: on a copy whose conflict ended as asked, the aftermath is
    /// played and a target prompt answered with the picked option. `definition` replaces the
    /// card's, to reach a prompt the hand does not.
    pub(crate) fn probe_play_aftermath(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        (won, pick, readied): (bool, usize, bool),
        definition: Option<&str>,
    ) -> EngineResult<()> {
        if let Some(definition) = definition {
            self.instance_mut(card_id)?.definition_id = definition.to_owned();
        }
        self.probe_scored_conflict(conflict_id, won, readied)?;
        self.resolve_aftermath(actor, &format!("aftermath:{card_id}"))?;
        let Some(pending) = self
            .state
            .pending
            .clone()
            .filter(|pending| pending.flow() == Some("aftermath-target"))
        else {
            return Ok(());
        };
        let option = pick
            .checked_rem(pending.options.len())
            .and_then(|index| pending.options.get(index))
            .map(|option| option.id.clone())
            .ok_or(EngineError::Invariant("an aftermath target prompt without options"))?;
        self.state.pending = None;
        let chooser = pending.chooser_seat.clone();
        self.resolve_option_native(&chooser, &pending, &[option])
    }

    /// The `finishAftermathPlay` probe: the play itself, with the target given.
    pub(crate) fn probe_finish_aftermath_play(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        target: Option<&str>,
    ) -> EngineResult<()> {
        self.probe_scored_conflict(conflict_id, true, false)?;
        let targets: Vec<String> = target.into_iter().map(str::to_owned).collect();
        self.finish_aftermath_play(
            actor,
            card_id,
            conflict_id,
            &targets,
            CasualtyChoice::default(),
        )
    }

    fn probe_scored_conflict(
        &mut self,
        conflict_id: &str,
        won: bool,
        readied: bool,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if readied {
            self.probe_ready_board();
        }
        let conflict = self.conflict_mut(conflict_id)?;
        conflict.status = ConflictStateStatus::Resolved;
        conflict.won = Some(won);
        self.state.resolving_conflict_id = Some(conflict_id.to_owned());
        self.state.aftermath_marks = Vec::new();
        Ok(())
    }

    // ts: Engine.resolveAftermathWithBudgetQuote, from the `aftermath:` option
    pub(crate) fn play_aftermath(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
    ) -> EngineResult<()> {
        if !self.aftermath_legal(actor, card_id, conflict_id)? {
            return rejected("That aftermath is not legal.");
        }
        if self.prepare_response_toast(actor, card_id, conflict_id)? {
            return Ok(());
        }
        let card = self.instance(card_id)?;
        let behavior = self.behavior(card)?;
        let effect = behavior.as_ref().and_then(|b| b.aftermath.as_deref());
        let target = effect
            .and_then(|e| e.target.as_ref())
            .map(text)
            .transpose()?;
        let kind = target.as_deref().unwrap_or("none");
        let targets = self.aftermath_targets(
            actor,
            self.conflict(conflict_id)?,
            kind,
            effect.and_then(|e| e.require_bold_trait.as_deref()),
            effect,
        )?;
        let kind = target.as_deref().unwrap_or("");
        if TARGETED.contains(&kind) && targets.is_empty() {
            return rejected("That aftermath has no legal target.");
        }
        let chooses = CHOSEN.contains(&kind)
            || effect.is_some_and(|e| {
                truthy(e.target_all_controlled_characters)
                    || truthy(e.any_character_target)
                    || truthy(e.require_target_in_location_victim_faction)
                    || truthy(e.require_assisted_participating_ambassador)
            });
        let protected = match targets.as_slice() {
            [only] => self.ongoing_protected_from_aftermath(actor, only)?,
            _ => false,
        };
        if chooses && (targets.len() > 1 || protected) {
            let validate = effect.is_some_and(|e| {
                truthy(e.validate_target_entries)
                    || truthy(e.simple_ambassador_target)
                    || truthy(e.require_target_ambassador)
            }) || matches!(kind, "own-ambassador" | "any-ambassador");
            return self.prompt_aftermath_target(actor, card_id, conflict_id, &targets, validate);
        }
        self.finish_aftermath_play(
            actor,
            card_id,
            conflict_id,
            &targets,
            CasualtyChoice::default(),
        )
    }

    // ts: Engine.ongoingProtected, for an aftermath
    fn ongoing_protected_from_aftermath(&self, actor: &str, card_id: &str) -> EngineResult<bool> {
        let Some(card) = self.state.instances.get(card_id) else {
            return Ok(false);
        };
        Ok(card.controller_seat != actor
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && self.ongoing_kind(card)? == Some(crate::model::OngoingCardPolicy::Exodus))
    }

    fn prompt_aftermath_target(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        validate: bool,
    ) -> EngineResult<()> {
        let mut options = Vec::new();
        for id in targets {
            let label = match id.strip_prefix("seat:") {
                Some(seat) => self.name(seat),
                None => self.def(self.instance(id)?)?.name.clone(),
            };
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(id));
            option.extend(self.aftermath_option_previews(actor, card_id, conflict_id, Some(id))?);
            option.insert("label".to_owned(), json!(label));
            options.push(Value::Object(option));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "aftermath-target",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose an aftermath target.",
            "publicPrompt": format!("{} is choosing an aftermath target.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("aftermath-target"));
        resume.insert("instanceId".to_owned(), json!(card_id));
        resume.insert("conflictId".to_owned(), json!(conflict_id));
        if validate {
            resume.insert(
                "sourceGeneration".to_owned(),
                json!(self.instance(card_id)?.entry_generation),
            );
            let mut generations = Map::new();
            for id in targets {
                if let Some(card) = self.state.instances.get(id) {
                    generations.insert(id.clone(), json!(card.entry_generation));
                }
            }
            resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the aftermath-target branch of Engine.resolveOptionNative
    pub(crate) fn finish_aftermath_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const ILLEGAL: &str = "That aftermath target is not legal.";
        let conflict_id = pending
            .resume
            .get("conflictId")
            .and_then(Value::as_str)
            .filter(|id| self.state.conflicts.iter().any(|c| c.id == *id));
        let card_id = pending
            .resume
            .get("instanceId")
            .and_then(Value::as_str)
            .filter(|id| self.state.instances.contains_key(*id));
        let (Some(conflict_id), Some(card_id)) = (conflict_id, card_id) else {
            return rejected(ILLEGAL);
        };
        let (conflict_id, card_id) = (conflict_id.to_owned(), card_id.to_owned());
        if let Some(generation) = pending.resume.get("sourceGeneration") {
            let expected = pending
                .resume
                .get("targetGenerations")
                .and_then(|map| map.get(option))
                .and_then(Value::as_i64);
            let actual = self
                .state
                .instances
                .get(option)
                .map(|card| card.entry_generation);
            if generation.as_i64() != Some(self.instance(&card_id)?.entry_generation)
                || actual != expected
            {
                return rejected("That aftermath entry changed.");
            }
        }
        self.finish_aftermath_play(
            actor,
            &card_id,
            &conflict_id,
            &[option.to_owned()],
            CasualtyChoice::default(),
        )
    }

    // ts: Engine.resolveOptionNative, the aftermath-attack-mark choice
    pub(crate) fn finish_aftermath_attack_mark(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or("");
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let (card_id, host_id, conflict_id) = (text("instanceId"), text("targetId"), text("conflictId"));
        let card = self.state.instances.get(card_id);
        let host = self.state.instances.get(host_id);
        if !self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id)
            || card.is_none_or(|card| Some(card.entry_generation) != number("sourceGeneration"))
            || host.is_none_or(|host| Some(host.entry_generation) != number("hostGeneration"))
        {
            return rejected("That aftermath entry changed.");
        }
        let spec = self
            .behavior(self.instance(card_id)?)?
            .and_then(|b| b.aftermath.as_deref().and_then(|a| a.attack_mark));
        let choices = match spec {
            Some(spec) => self.attack_mark_choices(actor, conflict_id, spec)?,
            None => Vec::new(),
        };
        let offered = pending
            .resume
            .get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if !choices.iter().any(|choice| {
            choice.id == option && choice.entry.as_ref().map(|entry| entry.generation) == offered
        }) {
            return rejected("That attack destination changed.");
        }
        self.finish_aftermath_play_with_recovery(
            actor,
            card_id,
            conflict_id,
            &[host_id.to_owned()],
            CasualtyChoice::default(),
            None,
            Some(option),
            None,
            AftermathPicks::default(),
        )
    }

    // ts: Engine.finishAftermathPlay, the payer and Destiny choices of a benefit settlement
    /// True once it has asked for a choice.
    fn prepare_benefit_settlement(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        kind: OpportunityOrRise,
        choice: &CasualtyChoice,
    ) -> EngineResult<bool> {
        let payers: Vec<(String, i64, String)> = self
            .benefit_payers(actor, kind)?
            .into_iter()
            .map(|card| Ok((card.id.clone(), card.entry_generation, self.def(card)?.name.clone())))
            .collect::<EngineResult<_>>()?;
        let generation = self.instance(card_id)?.entry_generation;
        let choice_value = serde_json::to_value(choice)
            .map_err(|error| EngineError::Unrepresentable(format!("a settlement choice: {error}")))?;
        let Some(payer) = choice.payer.as_ref() else {
            let prompt = if kind == OpportunityOrRise::Opportunity {
                "Choose a Corporate character to rotate."
            } else {
                "Choose a different character with at least three Intrigue to rotate."
            };
            let options: Vec<Value> = payers.iter().map(|(id, _, name)| json!({"id": id, "label": name})).collect();
            let entries: Map<String, Value> = payers.iter().map(|(id, generation, _)| (id.clone(), json!(generation))).collect();
            let pending = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public", "prompt": prompt,
                    "publicPrompt": format!("{} is choosing an aftermath payment.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({
                    "flow": "aftermath-benefit", "kind": kind, "stage": "payer", "sourceId": card_id,
                    "generation": generation, "conflictId": conflict_id, "targets": targets, "choice": choice_value,
                    "entries": entries,
                }))?,
            )?;
            self.prompt(pending);
            return Ok(true);
        };
        if !payers.iter().any(|(id, generation, _)| *id == payer.id && *generation == payer.generation) {
            return rejected("That aftermath payer changed.");
        }
        if kind != OpportunityOrRise::Rise || choice.chosen.is_some() {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat).ok_or(EngineError::Invariant("Rise: the ambassador"))?;
        let maximum = if self.purge_mark_blocked(MarkName::Destiny)? {
            0.0
        } else {
            (self.simple_purgeable_total(ambassador, MarkName::Destiny)? / self.required_purge(actor, 1.0)?).floor()
        };
        let maximum = safe_integer(maximum.min(2.0), "a Destiny purge")?;
        let mut options = Vec::new();
        for n in 0..=maximum {
            let amount = crate::model::js::number_to_string(self.required_purge(actor, n as f64)?);
            options.push(json!({
                "id": n.to_string(),
                "label": format!("Purge {amount} Destiny; gain that much influence while this aftermath remains active"),
            }));
        }
        let (ambassador_id, ambassador_generation) = (ambassador.id.clone(), ambassador.entry_generation);
        let pending = self.choice(
            json!({
                "chooserSeat": actor, "kind": "amount", "optional": false, "visibility": "public",
                "prompt": "Choose zero, one or two Destiny marks to purge.",
                "publicPrompt": format!("{} is choosing a Destiny purge.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            literal(json!({
                "flow": "aftermath-benefit", "kind": kind, "stage": "amount", "sourceId": card_id,
                "generation": generation, "conflictId": conflict_id, "targets": targets, "choice": choice_value,
                "ambassadorId": ambassador_id, "ambassadorGeneration": ambassador_generation,
            }))?,
        )?;
        self.prompt(pending);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, aftermath-benefit
    pub(crate) fn finish_aftermath_benefit_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let source_id = super::zones::js_string(data.get("sourceId"))?;
        let conflict_id = data.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let current = self.state.instances.get(&source_id)
            .is_some_and(|source| Some(source.entry_generation) == data.get("generation").and_then(Value::as_i64))
            && self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id);
        if !current {
            return rejected("That aftermath changed.");
        }
        let mut choice: CasualtyChoice = literal(data.get("choice").cloned().unwrap_or_else(|| json!({})))?;
        if data.get("stage").and_then(Value::as_str) == Some("payer") {
            let kind: OpportunityOrRise = literal(data.get("kind").cloned().unwrap_or_default())?;
            let wanted = option_ids.first().map(String::as_str);
            let recorded = |id: &str| data.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let payer = self.benefit_payers(actor, kind)?.into_iter().find(|card| Some(card.id.as_str()) == wanted)
                .filter(|card| Some(card.entry_generation) == recorded(&card.id))
                .map(|card| IdGeneration { id: card.id.clone(), generation: card.entry_generation });
            let Some(payer) = payer else {
                return rejected("Choose a current eligible payer.");
            };
            choice.payer = Some(payer);
        } else {
            let ambassador_id = super::zones::js_string(data.get("ambassadorId"))?;
            let current = self.state.instances.get(&ambassador_id).is_some_and(|ambassador| {
                Some(ambassador.entry_generation) == data.get("ambassadorGeneration").and_then(Value::as_i64)
            }) && faction(&self.state, actor)?.ambassador_instance_id.as_deref() == Some(ambassador_id.as_str());
            if !current {
                return rejected("That ambassador entry changed.");
            }
            choice.chosen = option_ids.first().cloned();
        }
        let targets: Vec<String> = literal(data.get("targets").cloned().unwrap_or_else(|| json!([])))?;
        self.finish_aftermath_play(actor, &source_id, &conflict_id, &targets, choice)
    }

    // ts: Engine.applyOps, the aftermathBenefit op
    pub(crate) fn apply_aftermath_benefit(&mut self, actor: &str, source_id: &str, op: &Value) -> EngineResult<()> {
        const CHANGED: &str = "That aftermath payment changed.";
        let kind: OpportunityOrRise = literal(op.get("kind").cloned().unwrap_or_default())?;
        let conflict_id = op.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let payer_id = op.get("payerId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id);
        let eligible = self.benefit_payers(actor, kind)?.iter().any(|card| card.id == payer_id);
        let (Some(conflict), true) = (conflict, eligible && self.state.instances.contains_key(&payer_id)) else {
            return rejected(CHANGED);
        };
        if kind == OpportunityOrRise::Opportunity {
            let Some(recipient) = self.most_opposition(conflict)? else {
                return rejected("No unique opposition provider remains.");
            };
            let initiator = conflict.initiator_seat.clone();
            self.rotate_for_cost(&payer_id, actor)?;
            let sender = faction(&self.state, &initiator)?;
            if sender.influence_rating > 3 && self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty() {
                let applied = sender.applied_influence;
                let before = faction(&self.state, &recipient)?.influence_rating;
                self.transfer_rating(&initiator, &recipient, 1.0, None)?;
                let applied_after = faction(&self.state, &initiator)?.applied_influence;
                self.record_benefit(json!({
                    "kind": "loseInfluence", "seatId": initiator, "amount": 1, "ordinaryApplied": applied - applied_after,
                }))?;
                let gained = faction(&self.state, &recipient)?.influence_rating - before;
                if gained != 0 {
                    let turn = self.state.turn;
                    self.record_benefit(json!({
                        "kind": "gainInfluence", "seatId": recipient, "amount": gained, "sourceInstanceId": source_id,
                        "effectTurn": turn,
                    }))?;
                }
            }
            return Ok(());
        }
        let amount = op.get("amount").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return rejected("That ambassador payment changed.");
        };
        let maximum = if self.purge_mark_blocked(MarkName::Destiny)? {
            0.0
        } else {
            (self.simple_purgeable_total(ambassador, MarkName::Destiny)? / self.required_purge(actor, 1.0)?).floor()
        };
        if amount.fract() != 0.0
            || !amount.is_finite()
            || amount < 0.0
            || !self.can_rotate_card(ambassador, actor, super::sponsor_sources::RotationPurpose::Cost)?
            || !self.search_cost_character_ready(actor, ambassador)?
            || amount > maximum.min(2.0)
        {
            return rejected("That ambassador payment changed.");
        }
        let ambassador_id = ambassador.id.clone();
        self.rotate_for_cost(&ambassador_id, actor)?;
        self.rotate_for_cost(&payer_id, actor)?;
        let before = self.mark_total(self.instance(&ambassador_id)?, MarkName::Destiny)?;
        if amount > 0.0 {
            let purge = literal(json!({"op": "purgeMark", "mark": "destiny", "amount": crate::model::JsNumber(amount)}))?;
            self.apply_ops(actor, source_id, &[purge], std::slice::from_ref(&ambassador_id))?;
        }
        let after = self.mark_total(self.instance(&ambassador_id)?, MarkName::Destiny)?;
        self.instance_mut(source_id)?.aftermath_influence_amount = Some(safe_integer((before - after).max(0.0), "an aftermath influence amount")?);
        let doom = literal(json!({"op": "addMark", "mark": "doom", "amount": 1}))?;
        self.apply_ops(actor, source_id, &[doom], std::slice::from_ref(&ambassador_id))
    }

    // ts: Engine.promptSurrenderNegation
    fn prompt_surrender_negation(&mut self, actor: &str, card_id: &str, conflict_id: &str, queue: &[String]) -> EngineResult<()> {
        let babylon = self.effective_babylon_influence()?.0;
        let mut eligible = Vec::new();
        for seat in queue {
            if self.reader().effective_influence_rating(faction(&self.state, seat)?)? > babylon {
                eligible.push(seat.clone());
            }
        }
        let Some((chooser, rest)) = eligible.split_first() else {
            let choice = CasualtyChoice { chosen: Some("allow".to_owned()), ..CasualtyChoice::default() };
            return self.finish_aftermath_play(actor, card_id, conflict_id, &[], choice);
        };
        let generation = self.instance(card_id)?.entry_generation;
        let choice = self.choice(
            json!({
                "chooserSeat": chooser, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Negate Negotiated Surrender, or allow it?",
                "publicPrompt": format!("{} may negate Negotiated Surrender.", self.name(chooser)),
                "options": [{"id": "decline", "label": "Allow surrender"}, {"id": "negate", "label": "Negate surrender"}],
                "min": 1, "max": 1,
            }),
            literal(json!({
                "flow": "surrender-negation", "actor": actor, "sourceId": card_id, "generation": generation,
                "conflictId": conflict_id, "queue": rest,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, surrender-negation
    pub(crate) fn finish_surrender_negation(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let data = &pending.resume;
        let source_id = super::zones::js_string(data.get("sourceId"))?;
        let conflict_id = data.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let current = self.state.instances.get(&source_id)
            .is_some_and(|source| Some(source.entry_generation) == data.get("generation").and_then(Value::as_i64))
            && self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
                .is_some_and(|conflict| self.surrender_pair(conflict).is_some());
        if !current {
            return rejected("That surrender changed.");
        }
        let player = super::zones::js_string(data.get("actor"))?;
        match option {
            "negate" => {
                let rating = self.reader().effective_influence_rating(faction(&self.state, actor)?)?;
                if rating <= self.effective_babylon_influence()?.0 {
                    return rejected("Only a party above Babylon 5 may negate.");
                }
                let summary = format!("{} negates Negotiated Surrender.", self.name(actor));
                self.log("public", &summary, None)?;
                let choice = CasualtyChoice { chosen: Some("negated".to_owned()), ..CasualtyChoice::default() };
                self.finish_aftermath_play(&player, &source_id, &conflict_id, &[], choice)
            }
            "decline" => {
                let queue: Vec<String> = literal(data.get("queue").cloned().unwrap_or_else(|| json!([])))?;
                self.prompt_surrender_negation(&player, &source_id, &conflict_id, &queue)
            }
            _ => rejected("Choose a surrender response."),
        }
    }

    // ts: Engine.finishAftermathPlay, the payment choice of a resolution change
    fn prompt_aftermath_resolution(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        kind: &str,
        payers: &[(String, i64, String)],
    ) -> EngineResult<()> {
        let prompt = if kind == "better-place" {
            "Choose a limited Inner Circle participant teep to remove from the game."
        } else {
            "Choose Media cards to rotate (four grants success by ten for aftermaths)."
        };
        let options: Vec<Value> = payers.iter().map(|(id, _, name)| json!({"id": id, "label": name})).collect();
        let entries: Map<String, Value> = payers.iter().map(|(id, generation, _)| (id.clone(), json!(generation))).collect();
        let generation = self.instance(card_id)?.entry_generation;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public", "prompt": prompt,
                "publicPrompt": format!("{} is choosing an aftermath payment.", self.name(actor)),
                "options": options, "min": 1, "max": if kind == "better-place" { 1 } else { payers.len() },
            }),
            literal(json!({
                "flow": "aftermath-resolution", "sourceId": card_id, "generation": generation,
                "conflictId": conflict_id, "entries": entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, aftermath-resolution
    pub(crate) fn finish_aftermath_resolution_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let source_id = super::zones::js_string(data.get("sourceId"))?;
        let conflict_id = data.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let current = self.state.instances.get(&source_id)
            .is_some_and(|source| Some(source.entry_generation) == data.get("generation").and_then(Value::as_i64))
            && self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id);
        if !current || !self.aftermath_legal(actor, &source_id, &conflict_id)? {
            return rejected("That aftermath opportunity changed.");
        }
        let kind = self
            .behavior(self.instance(&source_id)?)?
            .and_then(|b| b.aftermath.as_deref().and_then(|a| a.resolution_change))
            .ok_or(EngineError::Invariant("aftermath-resolution: a resolution change"))?;
        let kind = text(&kind)?;
        let entries = data.get("entries").and_then(Value::as_object);
        let payers: Vec<(String, i64)> = self
            .resolution_aftermath_payers(actor, self.conflict(&conflict_id)?, &kind)?
            .into_iter()
            .map(|card| (card.id.clone(), card.entry_generation))
            .collect();
        let mut chosen = Vec::new();
        for id in option_ids {
            let recorded = entries.and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            match recorded.filter(|generation| payers.iter().any(|(payer, live)| payer == id && live == generation)) {
                Some(generation) => chosen.push(IdGeneration { id: id.clone(), generation }),
                None => return rejected("That aftermath payment changed."),
            }
        }
        let choice = CasualtyChoice { entries: Some(chosen), ..CasualtyChoice::default() };
        self.finish_aftermath_play(actor, &source_id, &conflict_id, &[], choice)
    }

    // ts: Engine.applyOps, the aftermathResolution op
    pub(crate) fn apply_aftermath_resolution(&mut self, actor: &str, op: &Value) -> EngineResult<()> {
        let conflict_id = op.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let Some(index) = self.state.conflicts.iter().position(|conflict| conflict.id == conflict_id) else {
            return rejected("Missing aftermath conflict.");
        };
        let conflict = self.state.conflicts.get(index).ok_or(EngineError::Invariant("the aftermath conflict"))?;
        match op.get("kind").and_then(Value::as_str) {
            Some("better-place") => {
                let receipts = self.direct_conflict_receipts(conflict)?;
                for receipt in receipts.iter().rev() {
                    self.reverse_benefit(receipt, false)?;
                }
            }
            Some("alone") => {
                let mut victims = Vec::new();
                for card in self.alone_victims(conflict) {
                    victims.push((card.id.clone(), faction(&self.state, &card.controller_seat)?.unrest));
                }
                for (id, amount) in &victims {
                    if *amount > 0 {
                        let before = self.instance(id)?.normal_damage;
                        self.add_direct_damage(id, *amount as f64)?;
                        let card = self.instance(id)?;
                        let record = json!({
                            "kind": "damage", "seatId": card.controller_seat, "amount": card.normal_damage - before,
                            "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                        });
                        self.record_benefit(record)?;
                    }
                }
                for (id, _) in &victims {
                    if self.state.instances.get(id).is_some_and(|card| self.in_play(card)) {
                        self.check_neutralization(id)?;
                    }
                }
            }
            _ => {
                let before = conflict.aftermath_outcome.clone();
                let id = format!("aftermath-outcome-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let payments = op.get("payments").and_then(Value::as_array).map_or(0, Vec::len);
                let outcome = literal(if payments >= 4 { json!({"id": id, "margin": 10}) } else { json!({"id": id}) })?;
                self.state.conflicts.get_mut(index).ok_or(EngineError::Invariant("the aftermath conflict"))?.aftermath_outcome = Some(outcome);
                let mut record = json!({
                    "kind": "aftermathOutcome", "seatId": actor, "amount": 1, "targetConflictId": conflict_id,
                    "ruleEffectId": id,
                });
                if let (Some(before), Some(fields)) = (before, record.as_object_mut()) {
                    fields.insert("aftermathOutcomeBefore".to_owned(), serde_json::to_value(before)
                        .map_err(|error| EngineError::Unrepresentable(format!("an aftermath outcome: {error}")))?);
                }
                self.record_benefit(record)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyUnstuckInTime
    pub(crate) fn apply_unstuck_in_time(&mut self, source_id: &str, target_id: &str) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let definition = self.def(target)?.into_owned();
        let legal = match self.current_resolving()? {
            Some(conflict) => self.conflict_is_babylon4(conflict)?
                && matches!(definition.primary_type, CardType::Character | CardType::Fleet)
                && !self.state.factions.iter().any(|f| f.ambassador_instance_id.as_deref() == Some(target_id))
                && conflict.commitments.iter().any(|c| {
                    c.instance_id == target_id && c.entry_generation.is_none_or(|g| g == target.entry_generation)
                }),
            None => false,
        };
        if !legal {
            return rejected("Unstuck in Time needs a non-ambassador participant in a Babylon 4 conflict.");
        }
        let controller = target.controller_seat.clone();
        let zone = target.zone;
        let owner = target.owner_seat.clone();
        let old_generation = target.entry_generation;
        let attachments: Vec<String> = self.reader().attached_cards(target_id).into_iter()
            .filter(|card| self.in_play(card)).map(|card| card.id.clone()).collect();
        let source_definition = self.instance(source_id)?.definition_id.clone();
        let raw = self.content.definition(&source_definition)
            .ok_or(EngineError::Invariant("Unstuck in Time: the printing"))?;
        let mut copy = super::copy_conflict::compose_full_copy(raw, &definition);
        copy.printed_abilities = literal(json!({}))?;
        copy.printed_text = String::new();
        let mut texts = crate::model::JsRecord::default();
        texts.insert(self.state.manifest.ruleset_id.clone(), String::new())?;
        copy.effective_text_by_ruleset = texts;
        copy.behavior_refs_by_ruleset = crate::model::JsRecord::default();
        self.move_zone(source_id, zone)?;
        let source = self.instance_mut(source_id)?;
        source.entry_generation += 1;
        let generation = source.entry_generation;
        source.copied_card = Some(literal::<crate::model::CardInstanceCopiedCard>(json!({
            "generation": generation, "scope": "all", "definition": copy,
        }))?.into());
        source.unstuck_in_time = Some(literal::<crate::model::CardInstanceUnstuckInTime>(json!({
            "generation": generation, "definitionId": definition.id, "zone": zone,
        }))?.into());
        source.controller_seat = controller.clone();
        source.face_down = false;
        source.attached_to = None;
        source.marks = literal(json!({}))?;
        source.continuous = Vec::new();
        source.printed_delta = literal(json!({}))?;
        for id in attachments {
            let contingency = self.def(self.instance(&id)?)?.primary_type == CardType::Contingency;
            let attachment = self.instance_mut(&id)?;
            attachment.attached_to = Some(source_id.to_owned());
            if contingency {
                attachment.contingency_host_generation = Some(generation);
            }
        }
        for leader in self.state.instances.values_mut() {
            if leader.leader_of.as_deref() == Some(target_id) {
                leader.leader_of = None;
            }
            if let Some(led) = leader.additional_leader_of.as_mut()
                && led.iter().any(|id| id == target_id)
            {
                led.retain(|id| id != target_id);
            }
        }
        let fresh_id = self.make_instance(&owner, &definition.id, ZoneName::Deck)?;
        let mut fresh = self.state.instances.remove(&fresh_id)
            .ok_or(EngineError::Invariant("Unstuck in Time: the fresh instance"))?;
        let custody = |generation| crate::model::GenerationSeatId { generation, seat_id: controller.clone() };
        if owner != controller {
            self.state.private_zone_custody.get_or_insert_default().insert(target_id.to_owned(), custody(old_generation))?;
        }
        self.move_zone(target_id, ZoneName::Deck)?;
        fresh.id = target_id.to_owned();
        fresh.entry_generation = old_generation + 1;
        fresh.face_down = true;
        *self.instance_mut(target_id)? = fresh;
        if owner != controller {
            self.state.private_zone_custody.get_or_insert_default().insert(target_id.to_owned(), custody(old_generation + 1))?;
        }
        let mut order: Vec<String> = self.state.deck_order.get(&controller).cloned().unwrap_or_default()
            .into_iter().filter(|key| key != target_id).collect();
        order.push(target_id.to_owned());
        self.set_deck_order(&controller, order)?;
        self.shuffle_owned_deck(&controller, "unstuck-in-time")?;
        let message = format!("{} shuffles the participant into their deck and keeps an Unstuck in Time placeholder.", self.name(&controller));
        self.log("public", &message, None)
    }

    // ts: Engine.finishAftermathPlay, the cultural-connection prompt
    fn prompt_cultural_connection(
        &mut self, actor: &str, source: &str, conflict: &str, targets: &[String], races: &[String],
    ) -> EngineResult<()> {
        let options: Vec<Value> = races.iter().map(|race| json!({"id": race, "label": race})).collect();
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("cultural-connection"));
        resume.insert("sourceId".to_owned(), json!(source));
        resume.insert("generation".to_owned(), json!(self.instance(source)?.entry_generation));
        if let Some(host) = targets.first() {
            resume.insert("hostId".to_owned(), json!(host));
            if let Some(card) = self.state.instances.get(host) {
                resume.insert("hostGeneration".to_owned(), json!(card.entry_generation));
            }
        }
        resume.insert("conflictId".to_owned(), json!(conflict));
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose the supporting race whose characters your ambassador may sponsor at two less influence.",
            "publicPrompt": format!("{} is choosing a cultural connection.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the cultural-connection flow of Engine.resolveChoice
    pub(super) fn finish_cultural_connection(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let word = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source, host, conflict) = (word("sourceId"), word("hostId"), word("conflictId"));
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let current = self.state.instances.get(&source).is_some_and(|card| Some(card.entry_generation) == number("generation"))
            && self.state.instances.get(&host).is_some_and(|card| Some(card.entry_generation) == number("hostGeneration"))
            && self.state.conflicts.iter().any(|c| c.id == conflict);
        if !current {
            return rejected("That cultural connection changed.");
        }
        let choice = CasualtyChoice { chosen: Some(option.to_owned()), ..CasualtyChoice::default() };
        self.finish_aftermath_play(actor, &source, &conflict, &[host], choice)
    }

    // ts: Engine.redTapePayers
    fn red_tape_payers(&self, actor: &str) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut payers = Vec::new();
        for card in super::helpers::controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Cost)?
                && (self.has_character_trait(Some(card), &definition, "Senator")?
                    || self.reader().current_ability(card, &definition, AbilityName::Diplomacy)? >= 7.0)
            {
                payers.push(card);
            }
        }
        Ok(payers)
    }

    // ts: Engine.promptRedTape
    fn prompt_red_tape(&mut self, actor: &str, source: &str, conflict: &str) -> EngineResult<()> {
        let mut options = vec![json!({"id": "discard", "label": "Discard Red Tape"})];
        if self.payment_spendable(faction(&self.state, actor)?)? >= 3.0 {
            options.push(json!({"id": "influence", "label": "Apply 3 influence and return Red Tape"}));
        }
        let mut entries = Map::new();
        for card in self.red_tape_payers(actor)? {
            options.push(json!({"id": card.id, "label": format!("Rotate {} and return Red Tape", self.def(card)?.name)}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let generation = self.instance(source)?.entry_generation;
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Return Red Tape to your hand by paying a cost, or discard it.",
            "publicPrompt": format!("{} may retain Red Tape.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "red-tape", "sourceId": source, "generation": generation, "conflictId": conflict, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the red-tape flow of Engine.resolveChoice
    pub(super) fn finish_red_tape(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let unchanged = self.state.instances.get(&source_id).is_some_and(|source| {
            Some(source.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
                && source.zone == ZoneName::Discard
                && source.owner_seat == actor
        });
        if !unchanged {
            return rejected("That Red Tape entry changed.");
        }
        if option != "discard" {
            if option == "influence" {
                if let Some(error) = self.pay_influence(actor, 3.0)? {
                    return Err(EngineError::Rejected(error));
                }
            } else {
                let offered = pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
                if !self.red_tape_payers(actor)?.iter().any(|card| card.id == option && Some(card.entry_generation) == offered) {
                    return rejected("That Red Tape payment changed.");
                }
                self.rotate_for_cost(option, actor)?;
            }
            self.move_zone(&source_id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let source = self.instance_mut(&source_id)?;
            source.face_down = true;
            source.secret_key = format!("hand-{source_id}-{serial}");
        }
        self.advance_aftermath_round()
    }

    // ts: Engine.resolveOptionNative, the purge-mark-aftermath, news-of-defeat-ability, focus-efforts-reduce and focus-efforts-raise answers
    pub(crate) fn answer_aftermath_pick(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let flow = pending.flow().unwrap_or_default().to_owned();
        let resume = |key: &str| pending.resume.get(key).and_then(Value::as_str).map(str::to_owned);
        let conflict = resume("conflictId").filter(|id| self.state.conflicts.iter().any(|conflict| &conflict.id == id));
        let card = resume("instanceId").filter(|id| self.state.instances.contains_key(id));
        let target = resume("targetId").filter(|id| !id.is_empty());
        let mark = flow == "purge-mark-aftermath";
        let prefix = if mark { "mark:" } else { "ability:" };
        let (Some(conflict), Some(card), Some(target), Some(picked)) = (conflict, card, target, option.strip_prefix(prefix)) else {
            return rejected(if mark { "That mark choice is not legal." } else { "That ability choice is not legal." });
        };
        let ability = |text: &str, message: &str| -> EngineResult<AbilityName> {
            serde_json::from_value(json!(text)).map_err(|_| EngineError::Rejected(message.to_owned()))
        };
        let picks = match flow.as_str() {
            "purge-mark-aftermath" => AftermathPicks {
                mark: Some(serde_json::from_value(json!(picked))
                    .map_err(|_| EngineError::Rejected("That mark is not on the target.".to_owned()))?),
                ..AftermathPicks::default()
            },
            "news-of-defeat-ability" => AftermathPicks {
                reduce: Some(ability(picked, "That ability choice is not legal.")?),
                ..AftermathPicks::default()
            },
            "focus-efforts-reduce" => AftermathPicks {
                reduce: Some(ability(picked, "That ability cannot be reduced.")?),
                ..AftermathPicks::default()
            },
            _ => AftermathPicks {
                reduce: resume("reduceAbility").map(|text| ability(&text, "That ability cannot be reduced.")).transpose()?,
                raise: Some(ability(picked, "That ability cannot be raised.")?),
                ..AftermathPicks::default()
            },
        };
        self.finish_aftermath_play_with_recovery(actor, &card, &conflict, &[target], CasualtyChoice::default(), None, None, None, picks)
    }

    // ts: Engine.prepareResponseToast
    fn prepare_response_toast(&mut self, actor: &str, card_id: &str, conflict_id: &str) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        if self.response_kind(Some(card))? != Some(ResponseCardPolicy::Toast) || card.response_selection.is_some() {
            return Ok(false);
        }
        let seats = self.response_toast_seats(self.conflict(conflict_id)?)?;
        if seats.len() < 2 {
            return rejected("Two players must have gained actual influence.");
        }
        let mut options = Vec::new();
        for (index, first) in seats.iter().enumerate() {
            for second in seats.iter().skip(index + 1) {
                options.push(json!({"id": format!("{first}|{second}"), "label": format!("{} and {}", self.name(first), self.name(second))}));
            }
        }
        let mut data = Map::new();
        data.insert("conflictId".to_owned(), json!(conflict_id));
        self.response_prompt(actor, card_id, "toast-seats", options, data, false, false)?;
        Ok(true)
    }

    // ts: Engine.responseToastCharacters
    fn response_toast_characters(&self, conflict: &crate::model::ConflictState, seat: &str) -> EngineResult<Vec<String>> {
        let mut found: Vec<String> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
            if !found.contains(&card.id)
                && card.zone == ZoneName::Support
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
                && card.controller_seat == seat
                && (!self.promotion_restriction(card)? || self.promotion_permission(card)?)
            {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    // ts: Engine.continueResponseToast
    fn continue_response_toast(&mut self, source_id: &str, conflict_id: &str, seats: &[String], index: usize) -> EngineResult<()> {
        for n in index..2 {
            let (Some(chooser), Some(other)) = (seats.get(n), seats.get(1 - n)) else {
                return Err(EngineError::Invariant("Toast: the chosen pair"));
            };
            let candidates = self.response_toast_characters(self.conflict(conflict_id)?, other)?;
            if candidates.is_empty() {
                continue;
            }
            let (mut options, mut entries) = (Vec::new(), Map::new());
            for id in &candidates {
                let card = self.instance(id)?;
                options.push(json!({"id": id, "label": format!("Promote {}", self.def(card)?.name)}));
                entries.insert(id.clone(), json!(card.entry_generation));
            }
            let mut data = Map::new();
            data.insert("conflictId".to_owned(), json!(conflict_id));
            data.insert("seats".to_owned(), json!(seats));
            data.insert("index".to_owned(), json!(n));
            data.insert("entries".to_owned(), Value::Object(entries));
            return self.response_prompt(chooser, source_id, "toast-character", options, data, false, false);
        }
        self.advance_aftermath_round()
    }

    // ts: Engine.applyResponseCard, the `toast` kind
    pub(crate) fn apply_response_toast(&mut self, source_id: &str) -> EngineResult<()> {
        let conflict = self.current_resolving()?.map(|conflict| conflict.id.clone());
        let seats = self.instance(source_id)?.response_selection.as_ref().map(|selection| selection.ids.clone());
        let (Some(conflict), Some(seats)) = (conflict, seats) else {
            return rejected("That Toast opportunity changed.");
        };
        self.continue_response_toast(source_id, &conflict, &seats, 0)?;
        self.instance_mut(source_id)?.response_selection = None;
        Ok(())
    }

    // ts: Engine.responseReceipt
    fn response_receipt(&mut self, source_id: &str, run: impl FnOnce(&mut Self) -> EngineResult<()>) -> EngineResult<()> {
        let start = self.state.operations.len();
        let record = std::mem::replace(&mut self.context.recording_event_effects, true);
        let result = run(self);
        self.context.recording_event_effects = record;
        result?;
        let ids: Vec<String> = self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect();
        let definition = self.instance(source_id)?.definition_id.clone();
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source_id))
        {
            play.operation_ids.extend(ids);
        } else if let Some(play) = self.state.aftermath_plays.iter_mut().rev().find(|play| play.definition_id == definition) {
            play.operation_ids.extend(ids);
        }
        Ok(())
    }

    // ts: Engine.finishResponseZone, for Toast to Victory
    pub(crate) fn finish_response_toast(&mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        match self.state.instances.get(&source_id) {
            Some(source) if number("generation") == Some(source.entry_generation)
                && number("turn") == Some(self.state.turn) => {}
            _ => return rejected("The selected card entry changed."),
        }
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let Some(conflict) = self.state.conflicts.iter()
            .find(|conflict| conflict.id == conflict_id && conflict.status == ConflictStateStatus::Resolved)
        else {
            return rejected("That aftermath window changed.");
        };
        if kind == "toast-seats" {
            let seats: Vec<String> = option.split('|').map(str::to_owned).collect();
            let eligible = self.response_toast_seats(conflict)?;
            if seats.len() != 2 || seats.first() == seats.get(1) || seats.iter().any(|seat| !eligible.contains(seat)) {
                return rejected("Choose two actual influence recipients.");
            }
            let generation = self.instance(&source_id)?.entry_generation;
            let selection = literal(json!({
                "kind": "toast", "turn": self.state.turn, "generation": generation, "ids": seats, "entries": {},
            }))?;
            self.instance_mut(&source_id)?.response_selection = Some(Box::new(selection));
            return self.finish_aftermath_play(actor, &source_id, &conflict_id, &[], CasualtyChoice::default());
        }
        let seats: Vec<String> = resume.get("seats").and_then(Value::as_array)
            .map(|seats| seats.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default();
        let index = resume.get("index").and_then(Value::as_u64).and_then(|index| usize::try_from(index).ok())
            .filter(|index| *index < 2 && seats.len() == 2)
            .ok_or(EngineError::Invariant("Toast: the promoting seat"))?;
        let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
        let card = match self.state.instances.get(option) {
            Some(card) if Some(card.entry_generation) == entry => card,
            _ => return rejected("That selected entry changed."),
        };
        let (Some(chooser), Some(other)) = (seats.get(index), seats.get(1 - index)) else {
            return Err(EngineError::Invariant("Toast: the promoting seat"));
        };
        if actor != chooser || !self.response_toast_characters(conflict, other)?.contains(&card.id) {
            return rejected("That supporting participant is not eligible.");
        }
        let (card_id, controller) = (card.id.clone(), card.controller_seat.clone());
        self.response_receipt(&source_id, |engine| {
            let promote = literal(json!({"op": "promoteReversibly"}))?;
            engine.apply_ops(&controller, &source_id, &[promote], &[card_id])
        })?;
        self.continue_response_toast(&source_id, &conflict_id, &seats, index + 1)
    }

    // ts: Engine.reconcileSanctuaries
    pub(super) fn reconcile_sanctuaries(&mut self) -> EngineResult<()> {
        let mut spent = Vec::new();
        for source in self.state.instances.values() {
            let Some(host) = source.attached_to.as_deref().filter(|host| !host.is_empty()) else { continue };
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| b.aftermath.as_deref().is_some_and(|a| a.sanctuary == Some(true)))
                && !self.host_text_blanked(source)?
                && self.state.instances.get(host)
                    .and_then(|host| host.effect_counters.as_ref())
                    .and_then(|counters| counters.get("sanctuary").copied())
                    .unwrap_or(0) <= 0
            {
                spent.push(source.id.clone());
            }
        }
        for id in spent {
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        Ok(())
    }

    // ts: Engine.declaredPlayTargets
    fn declared_play_seats(&self, targets: &[String]) -> Vec<String> {
        targets
            .iter()
            .filter_map(|id| match id.strip_prefix("seat:") {
                Some(seat) => Some(seat.to_owned()),
                None => self.state.instances.get(id).map(|card| {
                    card.enhanced_faction_seat
                        .clone()
                        .unwrap_or_else(|| card.controller_seat.clone())
                }),
            })
            .filter(|seat| !seat.is_empty())
            .collect()
    }

    // ts: Engine.finishAftermathPlay
    pub(crate) fn finish_aftermath_play(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        choice: CasualtyChoice,
    ) -> EngineResult<()> {
        self.finish_aftermath_play_with_recovery(actor, card_id, conflict_id, targets, choice, None, None, None, AftermathPicks::default())
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    pub(super) fn finish_aftermath_play_with_recovery(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        mut choice: CasualtyChoice,
        recovery: Option<Vec<IdGeneration>>,
        attack_mark: Option<&str>,
        development: Option<AbilityName>,
        picks: AftermathPicks,
    ) -> EngineResult<()> {
        // ts: Engine.aftermathConflictContext; a recorded outcome margin makes the conflict won by that margin.
        let context = super::aftermath::aftermath_conflict_context(self.conflict(conflict_id)?)?.into_owned();
        let card = self.instance(card_id)?;
        let behavior = self.behavior(card)?;
        let effect = behavior
            .as_ref()
            .and_then(|b| b.aftermath.as_deref())
            // ts: every finishAftermathPlay caller starts from an aftermath card; TS then reads `aftermath?.` without a behavior.
            .ok_or(EngineError::Invariant("finishAftermathPlay: a card without an aftermath behavior"))?
            .clone();
        let behavior_id = behavior.map(|b| b.id.clone()).unwrap_or_default();
        self.aftermath_protection(actor, conflict_id, targets, &effect)?;
        self.aftermath_target_recheck(actor, card_id, conflict_id, targets, &effect)?;
        if truthy(effect.cultural_connections) {
            let races = self.cultural_connection_races(actor, &context)?;
            let Some(chosen) = choice.chosen.as_deref() else {
                return self.prompt_cultural_connection(actor, card_id, conflict_id, targets, &races);
            };
            if !races.iter().any(|race| race == chosen) {
                return rejected("That supporting race is no longer eligible.");
            }
        }
        let universal_ability = if effect.condition_aftermath.as_ref().map(text).transpose()?.as_deref()
            == Some("universal")
        {
            let conflict = &context;
            let ability = targets.first()
                .and_then(|id| self.state.instances.get(id))
                .and_then(|host| self.universal_conflict_ability(host, conflict));
            let Some(ability) = ability else {
                return rejected("That aftermath target is no longer legal.");
            };
            Some(ability)
        } else {
            None
        };
        let deck_recovery = matches!(effect.recovery, Some(
            AftermathBehaviorRecovery::LoyalCharacter | AftermathBehaviorRecovery::ReplacementCharacter
        ));
        let recovery = if deck_recovery || matches!(effect.recovery, Some(
            AftermathBehaviorRecovery::Enhancements | AftermathBehaviorRecovery::ConflictCasualties))
        {
            if let Some(entries) = recovery {
                Some(entries)
            } else {
                let (entries, limit) = if deck_recovery {
                    (self.aftermath_deck_recovery_pool(actor, card_id, targets)?, 1)
                } else {
                    self.aftermath_discard_recovery_pool(actor, card_id, conflict_id)?
                };
                if !entries.is_empty() && limit > 0 {
                    return self.prompt_aftermath_recovery(actor, card_id, conflict_id, targets, &entries, limit, deck_recovery);
                }
                Some(Vec::new())
            }
        } else {
            None
        };
        let resolution = effect.resolution_change.as_ref().map(text).transpose()?;
        if let Some(kind) = resolution.as_deref() {
            if !self.aftermath_legal(actor, card_id, conflict_id)? {
                return rejected("That aftermath is no longer legal.");
            }
            let payers: Vec<(String, i64, String)> = self
                .resolution_aftermath_payers(actor, &context, kind)?
                .into_iter()
                .map(|card| Ok((card.id.clone(), card.entry_generation, self.def(card)?.name.clone())))
                .collect::<EngineResult<_>>()?;
            if kind != "alone" && choice.entries.is_none() {
                return self.prompt_aftermath_resolution(actor, card_id, conflict_id, kind, &payers);
            }
            let payments = choice.entries.clone().unwrap_or_default();
            let mut ids: Vec<&str> = payments.iter().map(|p| p.id.as_str()).collect();
            ids.sort_unstable();
            ids.dedup();
            if kind != "alone"
                && (payments.is_empty()
                    || kind == "better-place" && payments.len() != 1
                    || ids.len() != payments.len()
                    || payments.iter().any(|p| !payers.iter().any(|(id, generation, _)| *id == p.id && *generation == p.generation)))
            {
                return rejected("Choose current legal aftermath payments.");
            }
        }
        if truthy(effect.war_surrender) && choice.chosen.is_none() {
            let pair = self.surrender_pair(&context)
                .ok_or(EngineError::Invariant("a surrender without its pair"))?;
            let queue: Vec<String> = self.turn_order().into_iter().filter(|seat| pair.contains(seat)).collect();
            return self.prompt_surrender_negation(actor, card_id, conflict_id, &queue);
        }
        if let Some(kind) = effect.benefit_settlement
            && self.prepare_benefit_settlement(actor, card_id, conflict_id, targets, kind, &choice)?
        {
            return Ok(());
        }
        if let Some(kind) = effect.casualty_settlement
            && !self.prepare_casualty_aftermath(
                actor,
                card_id,
                conflict_id,
                targets,
                kind,
                &mut choice,
            )?
        {
            return Ok(());
        }
        let settlement = match &effect.settlement {
            Some(kind) => {
                let kind = text(kind)?;
                match self.prepare_settlement(actor, card_id, conflict_id, targets, &kind, &mut choice)? {
                    Some(settlement) => Some(settlement),
                    None => return Ok(()),
                }
            }
            None => None,
        };
        let attack_choice = match effect.attack_mark {
            Some(spec) => {
                let mut choices = self.attack_mark_choices(actor, conflict_id, spec)?;
                let host = targets.first().filter(|id| self.state.instances.contains_key(*id));
                let Some(host) = host.filter(|_| !choices.is_empty()) else {
                    return rejected("No legal attack-mark destination.");
                };
                let Some(wanted) = attack_mark.filter(|id| !id.is_empty()) else {
                    return self.prompt_attack_mark(actor, card_id, conflict_id, host, &choices);
                };
                let Some(index) = choices.iter().position(|choice| choice.id == wanted) else {
                    return rejected("That attack-mark destination is no longer legal.");
                };
                Some((spec, choices.swap_remove(index)))
            }
            None => None,
        };
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let play_id = format!("aftermath-play-{serial}");
        let mut start = self.state.operations.len();
        let mut ops: Vec<EffectOp> = if truthy(effect.war_surrender) && choice.chosen.as_deref() == Some("negated") {
            Vec::new()
        } else {
            effect.ops.clone()
        };
        let benefit_op = match effect.benefit_settlement {
            Some(kind) => {
                let payer = choice.payer.as_ref().ok_or(EngineError::Invariant("aftermathBenefit: the payer"))?;
                let amount = choice.chosen.as_deref().map_or(Ok(0.0), js_number)?;
                let op = json!({
                    "op": "aftermathBenefit", "kind": kind, "conflictId": conflict_id, "payerId": payer.id,
                    "amount": crate::model::JsNumber(amount),
                });
                ops.push(literal(op.clone())?);
                Some(op)
            }
            None => None,
        };
        let casualty = match effect.casualty_settlement {
            Some(kind) => {
                // The key order of the TypeScript literal, which `opsJson` keeps.
                let mut op = Map::new();
                op.insert("op".to_owned(), json!("casualtyAftermath"));
                op.insert("kind".to_owned(), json!(kind));
                op.insert("conflictId".to_owned(), json!(conflict_id));
                if let Some(payer) = &choice.payer {
                    op.insert("payerId".to_owned(), json!(payer.id));
                }
                if let Some(victims) = &choice.entries {
                    op.insert("victims".to_owned(), json!(victims));
                }
                op.insert("marks".to_owned(), json!(choice.marks()?));
                let op = Value::Object(op);
                ops.push(literal(op.clone())?);
                Some(op)
            }
            None => None,
        };
        let consequence = match &effect.combat_consequence {
            Some(kind) => {
                let mut op = Map::new();
                op.insert("op".to_owned(), json!("combatAftermath"));
                op.insert("kind".to_owned(), json!(kind));
                op.insert("conflictId".to_owned(), json!(conflict_id));
                let op = Value::Object(op);
                ops.push(literal(op.clone())?);
                Some(op)
            }
            None => None,
        };
        let mut attack_op = None;
        let mut designated_seat = None;
        if let Some((spec, chosen)) = &attack_choice {
            self.instance_mut(card_id)?.entry_generation += 1;
            let seat = chosen.id.strip_prefix("seat:").unwrap_or(&chosen.id);
            let attacking = match spec {
                AttackMark::FleetAttackerPlayer => {
                    designated_seat = Some(seat.to_owned());
                    None
                }
                AttackMark::OpposingPlayer => {
                    Some(json!({"kind": "seat", "seatId": seat, "characterOnly": true}))
                }
                AttackMark::NeutralizingAttacker => {
                    Some(json!({"kind": "card", "entry": chosen.entry}))
                }
            };
            if let Some(attacking) = attacking {
                let op = json!({"op": "contextualAttackMark", "attacking": attacking});
                ops.push(literal(op.clone())?);
                attack_op = Some(op);
            }
        }
        let resolution_op = match resolution.as_deref() {
            Some(kind) => {
                let payments = choice.entries.clone().unwrap_or_default();
                let op = json!({"op": "aftermathResolution", "kind": kind, "conflictId": conflict_id, "payments": payments});
                ops.push(literal(op.clone())?);
                Some(op)
            }
            None => None,
        };
        if let Some(settlement) = &settlement {
            ops.extend(Self::settlement_ops(settlement)?);
        }
        let mut effect_targets = settlement.as_ref().map_or_else(|| targets.to_vec(), |s| s.targets.clone());
        if ops.iter().any(|op| op.op() == "purgeChosenMarkFromTarget") {
            let Some(target) = targets.first().and_then(|id| self.state.instances.get(id)) else {
                return rejected("Choose a character.");
            };
            let mut marks = Vec::new();
            for mark in [MarkName::Conspiracy, MarkName::Destiny, MarkName::Doom, MarkName::Strife, MarkName::Shadow, MarkName::Vorlon] {
                if self.mark_total(target, mark)? > 0.0 {
                    marks.push(mark);
                }
            }
            if marks.is_empty() {
                return rejected("That character has no marks to purge.");
            }
            let Some(mark) = picks.mark.or_else(|| (marks.len() == 1).then(|| marks.first().copied()).flatten()) else {
                let options: Vec<Value> = marks.iter()
                    .map(|mark| Ok(json!({"id": format!("mark:{}", text(mark)?), "label": text(mark)?})))
                    .collect::<EngineResult<_>>()?;
                let target_id = target.id.clone();
                let name = self.def(target)?.name.clone();
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "purge-mark-aftermath", "optional": false, "visibility": "public",
                        "prompt": format!("Choose a mark to purge from {name}."),
                        "publicPrompt": format!("{} is choosing a mark to purge.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({"flow": "purge-mark-aftermath", "instanceId": card_id, "conflictId": conflict_id, "targetId": target_id}))?,
                )?;
                self.prompt(choice);
                return Ok(());
            };
            if !marks.contains(&mark) {
                return rejected("That mark is not on the target.");
            }
            let purge: EffectOp = literal(json!({"op": "purgeMark", "mark": mark, "amount": 1}))?;
            for op in &mut ops {
                if op.op() == "purgeChosenMarkFromTarget" {
                    *op = purge.clone();
                }
            }
        }
        if let Some(penalty) = ops.iter().find(|op| op.op() == "reduceAmbassadorPrintedAbilityChosen") {
            let token = effect_targets.first().cloned().unwrap_or_default();
            let seat_id = token.strip_prefix("seat:").unwrap_or(&token).to_owned();
            let Some(ambassador) = self.ambassador_card(faction(&self.state, &seat_id)?) else {
                return rejected("That faction has no ambassador.");
            };
            let amount = serde_json::to_value(penalty)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?
                .get("amount").and_then(Value::as_f64).map_or(-1.0, |amount| -amount.abs());
            let Some(ability) = picks.reduce else {
                let options: Vec<Value> = crate::model::ABILITIES.iter()
                    .map(|ability| Ok(json!({"id": format!("ability:{}", text(ability)?), "label": text(ability)?})))
                    .collect::<EngineResult<_>>()?;
                let name = self.def(ambassador)?.name.clone();
                let target = if token.starts_with("seat:") { token.clone() } else { format!("seat:{seat_id}") };
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "news-of-defeat-ability", "optional": false, "visibility": "public",
                        "prompt": format!("Choose an ability of {name} to reduce."),
                        "publicPrompt": format!("{} is choosing an ability to reduce.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({"flow": "news-of-defeat-ability", "instanceId": card_id, "conflictId": conflict_id, "targetId": target}))?,
                )?;
                self.prompt(choice);
                return Ok(());
            };
            let ambassador_id = ambassador.id.clone();
            let reduced: EffectOp = literal(json!({
                "op": "continuousAbility", "ability": ability, "amount": crate::model::JsNumber(amount),
                "until": "whileSourceInPlay", "requiresExistingPsi": ability == AbilityName::Psi,
            }))?;
            for op in &mut ops {
                if op.op() == "reduceAmbassadorPrintedAbilityChosen" {
                    *op = reduced.clone();
                }
            }
            effect_targets = vec![ambassador_id];
        }
        if ops.iter().any(|op| op.op() == "swapAbilitiesFocusEfforts") {
            let Some(target) = effect_targets.first().and_then(|id| self.state.instances.get(id)) else {
                return rejected("Choose a character.");
            };
            let definition = self.def(target)?.into_owned();
            let reader = self.reader();
            let mut reducible = Vec::new();
            for ability in crate::model::ABILITIES {
                if reader.current_ability(target, &definition, ability)? >= 2.0 {
                    reducible.push(ability);
                }
            }
            if reducible.is_empty() {
                return rejected("That character has no ability of 2 or more.");
            }
            let target_id = target.id.clone();
            let ability_options = |abilities: &[AbilityName]| -> EngineResult<Vec<Value>> {
                abilities.iter()
                    .map(|ability| Ok(json!({"id": format!("ability:{}", text(ability)?), "label": text(ability)?})))
                    .collect()
            };
            let Some(reduce) = picks.reduce.or_else(|| (reducible.len() == 1).then(|| reducible.first().copied()).flatten()) else {
                let options = ability_options(&reducible)?;
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "focus-efforts-reduce", "optional": false, "visibility": "public",
                        "prompt": format!("Choose an ability of {} to reduce by 2.", definition.name),
                        "publicPrompt": format!("{} is focusing efforts (reduce).", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({"flow": "focus-efforts-reduce", "instanceId": card_id, "conflictId": conflict_id, "targetId": target_id}))?,
                )?;
                self.prompt(choice);
                return Ok(());
            };
            if !reducible.contains(&reduce) {
                return rejected("That ability cannot be reduced.");
            }
            // Nothing raises Psi from zero unless it says so (R2:p43:e3).
            let psi = reader.current_ability(target, &definition, AbilityName::Psi)?;
            let raisable: Vec<AbilityName> = crate::model::ABILITIES.into_iter()
                .filter(|ability| *ability != reduce && (*ability != AbilityName::Psi || psi > 0.0))
                .collect();
            let Some(raise) = picks.raise.or_else(|| (raisable.len() == 1).then(|| raisable.first().copied()).flatten()) else {
                let options = ability_options(&raisable)?;
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "focus-efforts-raise", "optional": false, "visibility": "public",
                        "prompt": format!("Choose an ability of {} to raise by 2.", definition.name),
                        "publicPrompt": format!("{} is focusing efforts (raise).", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({
                        "flow": "focus-efforts-raise", "instanceId": card_id, "conflictId": conflict_id,
                        "targetId": target_id, "reduceAbility": reduce,
                    }))?,
                )?;
                self.prompt(choice);
                return Ok(());
            };
            if raise == reduce || !raisable.contains(&raise) {
                return rejected("That ability cannot be raised.");
            }
            let mut swapped = Vec::with_capacity(ops.len() + 1);
            for op in ops {
                if op.op() == "swapAbilitiesFocusEfforts" {
                    swapped.push(literal(json!({"op": "continuousAbility", "ability": reduce, "amount": -2,
                        "until": "whileSourceInPlay", "requiresExistingPsi": reduce == AbilityName::Psi}))?);
                    swapped.push(literal(json!({"op": "continuousAbility", "ability": raise, "amount": 2,
                        "until": "whileSourceInPlay", "requiresExistingPsi": raise == AbilityName::Psi}))?);
                } else {
                    swapped.push(op);
                }
            }
            ops = swapped;
        }
        let development = if truthy(effect.learned_participation) {
            match self.learned_participation_ability(actor, card_id, conflict_id, targets, development)? {
                Some(ability) => Some(ability),
                None => return Ok(()),
            }
        } else {
            development
        };
        if truthy(effect.choose_ability_per_supporting_faction)
            && !self.choose_aftermath_development(actor, card_id, conflict_id, targets, development)?
        {
            return Ok(());
        }
        if let Some(reduction) = effect.losing_led_fleet_threshold_reduction {
            let host = targets
                .first()
                .and_then(|id| self.state.instances.get(id))
                .ok_or_else(|| EngineError::Rejected("Missing aftermath host.".to_owned()))?;
            let won = context.won == Some(true);
            let losing = self.led_participant_commitments(host, &context).iter().any(|entry| {
                (entry.role == crate::model::CommitmentRole::Support && !won) || (entry.role == crate::model::CommitmentRole::Oppose && won)
            });
            let development = crate::model::CardInstanceAftermathDevelopment {
                host_generation: crate::model::JsNumber(host.entry_generation as f64),
                ability: None,
                amount: None,
                threshold_reduction: Some(if losing { reduction } else { crate::model::JsNumber(0.0) }),
            };
            self.instance_mut(card_id)?.aftermath_development = Some(Box::new(development));
        }
        let banned_seats = if !targets.is_empty() {
            self.declared_play_seats(targets)
        } else if resolution.as_deref() == Some("alone") {
            self.alone_victims(&context).iter().map(|card| card.controller_seat.clone()).collect()
        } else {
            vec![actor.to_owned()]
        };
        let name = self.def(self.instance(card_id)?)?.name.clone();
        if banned_seats
            .iter()
            .any(|seat| self.aftermath_name_banned(&name, seat))
        {
            return rejected("That aftermath cannot target this faction for the rest of the turn.");
        }
        let args = vec![
            json!(actor), json!(card_id), json!(conflict_id), json!(targets), json!(picks.mark), json!(picks.reduce), json!(picks.raise),
            json!(development), json!(attack_mark), json!(recovery),
            serde_json::to_value(&choice).map_err(|error| EngineError::Unrepresentable(format!("a settlement choice: {error}")))?,
        ];
        let definition = self.def(self.instance(card_id)?)?.into_owned();
        let seat = faction(&self.state, actor)?;
        let influence = crate::model::js::max(0.0,
            self.shadow_card_surcharge(seat, &definition)? - self.mark_required_play_discount(seat, &definition)?)
            + self.aid_entry_fee(actor, &definition, targets.first().map(String::as_str))?;
        let payer: Vec<String> = settlement.as_ref().and_then(|s| s.payer.clone()).into_iter().collect();
        if self.offer_aftermath_negation(actor, card_id, args, targets, influence, &payer)? {
            return Ok(());
        }
        if let Some(kind) = resolution.as_deref() {
            // Printed sacrifices and rotations are costs, kept out of the reversible receipts.
            let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
            let context = self.context.aftermath_play_context_id.take();
            let paid: EngineResult<()> = (|| {
                for entry in choice.entries.iter().flatten() {
                    if kind == "better-place" {
                        let definition = self.def(self.instance(&entry.id)?)?.into_owned();
                        self.ban_character_reentry(&definition)?;
                        self.remove_instance(&entry.id, ZoneName::Removed)?;
                    } else {
                        self.rotate_for_cost(&entry.id, actor)?;
                    }
                }
                Ok(())
            })();
            self.context.recording_event_effects = recording;
            self.context.aftermath_play_context_id = context;
            paid?;
            start = self.state.operations.len();
        }
        if let Some(payer) = settlement.as_ref().and_then(|s| s.payer.as_deref()) {
            self.rotate_for_cost(payer, actor)?;
            start = self.state.operations.len();
        }
        self.pay_shadow_card_surcharge(actor, card_id, targets.first().map(String::as_str))?;
        if text(&self.def(self.instance(card_id)?)?.identity_class)? == "unique" {
            self.consume_unique(card_id)?;
        }
        let record = !ops.iter().any(|op| {
            matches!(
                op.op(),
                "spotlightReplayAftermaths" | "stealInitiatorNonInfluenceBenefits"
            )
        });
        if record {
            self.context.aftermath_play_context_id = Some(play_id.clone());
        } else {
            let card = self.instance(card_id)?;
            let entry = literal(json!({
                "definitionId": card.definition_id,
                "instanceId": card.id,
                "generation": card.entry_generation,
                "playerSeat": actor,
                "turn": self.state.turn,
            }))?;
            self.state
                .special_card_play_history
                .get_or_insert_default()
                .push(entry);
        }
        if let Some(boost) = effect.boost_ability_used_in_conflict
            && let Some(host_id) = effect_targets.first().filter(|id| !id.is_empty()).cloned()
        {
            let conflict = self.conflict(conflict_id)?;
            let ability = conflict.commitments.iter()
                .find(|entry| entry.instance_id == host_id && entry.role != crate::model::CommitmentRole::Leader)
                .map(|entry| if self.resolution_psi_applies(entry, conflict) { AbilityName::Psi } else { entry.as_ability });
            if let (Some(ability), true) = (ability, self.state.instances.contains_key(&host_id)) {
                let modifier = serde_json::from_value(json!({
                    "ability": ability, "amount": boost, "until": "whileSourceInPlay", "sourceId": card_id, "createsPsi": false,
                }))
                .map_err(|error| EngineError::Unrepresentable(format!("a used ability boost: {error}")))?;
                self.instance_mut(&host_id)?.continuous.push(modifier);
                if ability == AbilityName::Diplomacy {
                    self.aftermath_diplomacy_gain(card_id, Some(&host_id), boost.0)?;
                }
                let seat = self.instance(&host_id)?.controller_seat.clone();
                self.record_benefit(json!({
                    "kind": "continuousAbility", "seatId": seat, "amount": boost, "ability": ability,
                    "targetInstanceId": host_id, "sourceInstanceId": card_id, "until": "whileSourceInPlay",
                    "createsPsi": false, "conflictId": conflict_id,
                }))?;
            }
        }
        if universal_ability.is_some() {
            self.instance_mut(card_id)?.universal_ability = universal_ability;
        }
        if effect.recovery_service == Some(crate::model::AftermathBehaviorRecoveryService::Reparations) {
            let index = i64::try_from(self.state.operations.len())
                .map_err(|_| EngineError::Unrepresentable("an operation index".to_owned()))?;
            self.instance_mut(card_id)?.recovery_data =
                Some(Box::new(literal(json!({"afterOperationIndex": index}))?));
        }
        let applied = self.apply_ops(actor, card_id, &ops, &effect_targets).and_then(|()| {
            if let Some(entries) = &recovery {
                if deck_recovery {
                    self.finish_recovery_deck_search(actor, entries)?;
                } else {
                    self.state.aftermath_recovery_queue = Some(crate::model::AftermathRecoveryQueue {
                        actor:actor.to_owned(), source_id:card_id.to_owned(), play_id:Some(play_id.clone()), entries:entries.clone(),
                    });
                }
            }
            if settlement.is_some() {
                for id in &effect_targets {
                    if self.state.instances.get(id).is_some_and(|target| self.in_play(target)) {
                        self.check_neutralization(id)?;
                    }
                }
            }
            Ok(())
        });
        self.context.aftermath_play_context_id = None;
        applied?;
        if record {
            let operation_ids: Vec<String> = self
                .state
                .operations
                .iter()
                .skip(start)
                .map(|entry| entry.id.clone())
                .collect();
            let mut ops_json = super::content::aftermath_ops_json(&behavior_id)?;
            let mut added: Vec<Value> = benefit_op.into_iter().chain(casualty).chain(consequence).collect();
            if let Some(entries) = &recovery {
                added.push(json!({"op":"recoverSelectedCards","from":if deck_recovery { "deck" } else { "discard" },"entries":entries}));
            }
            added.extend(attack_op);
            added.extend(resolution_op);
            added.extend(settlement.iter().flat_map(|s| s.ops.iter().cloned()));
            if !added.is_empty() {
                let mut listed: Vec<Value> = serde_json::from_str(&ops_json).map_err(|error| {
                    EngineError::Unrepresentable(format!("aftermath ops: {error}"))
                })?;
                listed.extend(added);
                ops_json = Value::Array(listed).to_string();
            }
            let play = literal(json!({
                "id": play_id,
                "definitionId": self.instance(card_id)?.definition_id,
                "playerSeat": actor,
                "conflictId": conflict_id,
                "sequence": self.state.sequence,
                "turn": self.state.turn,
                "operationIds": operation_ids,
                "targets": effect_targets,
                "opsJson": ops_json,
                "reversed": false,
            }))?;
            self.state.aftermath_plays.push(play);
        }
        self.settle_aftermath_card(actor, card_id, conflict_id, &effect_targets, &effect)?;
        if truthy(effect.learned_participation) {
            let host = effect_targets
                .first()
                .and_then(|id| self.state.instances.get(id))
                .ok_or(EngineError::Rejected("Missing aftermath host.".to_owned()))?;
            let conflict_type = self.conflict(conflict_id)?.r#type.clone();
            let control = literal(json!({
                "hostGeneration": host.entry_generation, "conflictType": conflict_type, "ability": development,
            }))?;
            self.instance_mut(card_id)?.aftermath_control = Some(Box::new(control));
        }
        if let Some(seat) = designated_seat {
            let host = effect_targets
                .first()
                .and_then(|id| self.state.instances.get(id))
                .ok_or(EngineError::Rejected("Missing aftermath host.".to_owned()))?;
            let control = literal(json!({"hostGeneration": host.entry_generation, "designatedSeat": seat}))?;
            self.instance_mut(card_id)?.aftermath_control = Some(Box::new(control));
        }
        self.state.aftermath_marks = Vec::new();
        if truthy(effect.cultural_connections) {
            self.instance_mut(card_id)?.designated_race = choice.chosen.clone();
        }
        if let Some(bonus) = effect
            .host_ability_bonuses
            .as_ref()
            .and_then(|bonuses| bonuses.get(AbilityName::Diplomacy))
            .filter(|bonus| *bonus != 0)
            && !effect_targets.is_empty()
        {
            self.aftermath_diplomacy_gain(card_id, effect_targets.first(), bonus as f64)?;
        }
        let name = self.def(self.instance(card_id)?)?.name.clone();
        self.log(
            "public",
            &format!("{} plays {name}.", self.name(actor)),
            None,
        )?;
        if truthy(effect.sanctuary) {
            let host = effect_targets.first().ok_or(EngineError::Invariant("a sanctuary without its host"))?;
            let influence = self.state.babylon5_influence;
            let counters = self.instance_mut(host)?.effect_counters.get_or_insert_default();
            let stored = counters.get("sanctuary").copied().unwrap_or(0) + influence;
            counters.insert("sanctuary".to_owned(), stored)?;
            if stored <= 0 {
                self.remove_instance(card_id, ZoneName::Discard)?;
            }
        }
        if truthy(effect.unauthorized_scan)
            && let Some(target) = effect_targets.first()
        {
            let strife = self.faction_mark_total(faction(&self.state, actor)?, MarkName::Strife)?;
            self.rule_damage(target, strife, Some(card_id), false)?;
        }
        if truthy(effect.red_tape) {
            return self.prompt_red_tape(actor, card_id, conflict_id);
        }
        if self.state.aftermath_recovery_queue.is_some() {
            return self.continue_aftermath_discard_recovery();
        }
        if self.state.pending.is_some() {
            return Ok(());
        }
        self.advance_aftermath_round()
    }

    // ts: Engine.resolveSpotlightReplayAftermaths
    pub(super) fn resolve_spotlight_replay_aftermaths(&mut self, actor: &str) -> EngineResult<()> {
        let conflict = self.current_resolving()?.or_else(|| {
            self.state.conflicts.iter().find(|conflict| conflict.status == ConflictStateStatus::Resolved)
        }).ok_or_else(|| EngineError::Rejected("There is no resolving conflict.".to_owned()))?;
        let initiator = conflict.initiator_seat.clone();
        let mut plays: Vec<_> = self.state.aftermath_plays.iter()
            .filter(|play| play.conflict_id == conflict.id && !play.reversed)
            .map(|play| (play.sequence, play.id.clone()))
            .collect();
        plays.sort_by_key(|(sequence, _)| *sequence);
        for (_, play_id) in plays {
            let Some(play) = self.state.aftermath_plays.iter().find(|play| play.id == play_id).cloned() else {
                continue;
            };
            let affected: Vec<String> = play.operation_ids.iter()
                .filter_map(|id| self.state.operations.iter().find(|op| &op.id == id && !op.reversed))
                .filter(|op| {
                    op.seat_id == initiator || op.target_instance_id.as_deref()
                        .and_then(|id| self.state.instances.get(id))
                        .is_some_and(|card| card.controller_seat == initiator)
                }).map(|op| op.id.clone()).collect();
            if affected.is_empty() {
                continue;
            }
            for id in &affected {
                self.reverse_benefit(id, false)?;
            }
            if let Some(record) = self.state.aftermath_plays.iter_mut().find(|record| record.id == play_id) {
                record.reversed = true;
            }
            // The TypeScript `try { ... } catch { log }`: a thrown error leaves earlier changes in place.
            match self.replay_aftermath_onto(actor, &initiator, &play) {
                Ok(()) => {}
                Err(EngineError::Rejected(_) | EngineError::Invariant(_)) => {
                    self.log("public", &format!("{} cannot replay an aftermath onto their faction.", self.name(actor)), None)?;
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    fn replay_aftermath_onto(
        &mut self, actor: &str, initiator: &str, play: &crate::model::AftermathPlayRecord,
    ) -> EngineResult<()> {
        let ops: Vec<EffectOp> = serde_json::from_str(&play.ops_json)
            .map_err(|_| EngineError::Rejected("Unreadable replay operations.".to_owned()))?;
        let raw: Vec<Value> = serde_json::from_str(&play.ops_json)
            .map_err(|_| EngineError::Rejected("Unreadable replay operations.".to_owned()))?;
        let attack_mark = raw.iter().any(|op| op.get("op").and_then(Value::as_str) == Some("contextualAttackMark"));
        let mut retargeted = Vec::with_capacity(play.targets.len());
        for target in &play.targets {
            let Some(original) = self.state.instances.get(target).filter(|card| card.controller_seat == initiator) else {
                retargeted.push(target.clone());
                continue;
            };
            if self.def(original)?.primary_type == CardType::Character {
                let ambassador = self.ambassador_card(faction(&self.state, actor)?).map(|card| card.id.clone());
                retargeted.push(ambassador.unwrap_or_else(|| target.clone()));
            } else {
                retargeted.push(target.clone());
            }
        }
        let mut source = None;
        for card in self.state.instances.values() {
            if card.definition_id == play.definition_id && (card.zone == ZoneName::Discard || (attack_mark && self.in_play(card))) {
                source = Some(card.id.clone());
                break;
            }
        }
        let source = match source {
            Some(id) => Some(id),
            None => match self.ambassador_card(faction(&self.state, actor)?) {
                Some(card) => Some(card.id.clone()),
                None => self.state.instances.values().find(|card| card.controller_seat == actor).map(|card| card.id.clone()),
            },
        }.ok_or_else(|| EngineError::Rejected("No source for spotlight replay.".to_owned()))?;
        let reference = self.content.definition(&play.definition_id)
            .and_then(|definition| definition.behavior_refs_by_ruleset.get(&self.state.manifest.ruleset_id).cloned());
        let replay_target = super::content::get_behavior(reference.as_deref())?
            .and_then(|behavior| behavior.aftermath.as_deref().and_then(|effect| effect.target));
        if replay_target == Some(crate::model::AftermathBehaviorTarget::InitiatorFaction) && actor != initiator {
            self.log("public", "The aftermath requires the conflict initiator as its target and cannot be replayed on this faction.", None)?;
            return Ok(());
        }
        self.apply_ops(actor, &source, &ops, &retargeted)?;
        self.log("public", &format!("{} replays aftermath effects onto their faction.", self.name(actor)), None)
    }

    // ts: Engine.crystalParticipant
    pub(super) fn crystal_participant(&self, actor: &str, conflict: &crate::model::ConflictState) -> EngineResult<bool> {
        use super::helpers::action_active;
        if conflict.recovery_participants.iter().flatten().any(|entry| {
            entry.seat_id == actor && action_active(&self.state, entry.action_id.as_deref())
        }) {
            return Ok(true);
        }
        for entry in &conflict.commitments {
            if entry.seat_id != actor || !action_active(&self.state, entry.card_action_id.as_deref()) {
                continue;
            }
            if let Some(card) = self.state.instances.get(&entry.instance_id)
                && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                && self.def(card)?.primary_type == CardType::Character
                && self.effective_bold_traits(card)?.iter().any(|text| {
                    text.split(|c: char| !c.is_ascii_alphanumeric() && c != '_').any(|word| {
                        ["Corporate", "Crusade", "Explorer", "Legacy"].iter()
                            .any(|trait_| word.eq_ignore_ascii_case(trait_))
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn aftermath_discard_recovery_pool(&self, actor: &str, source: &str, conflict: &str)
        -> EngineResult<(Vec<IdGeneration>, usize)>
    {
        let source = self.instance(source)?;
        let (cards, limit, _) = self.discard_recovery_spec(actor, source, self.conflict(conflict)?)?;
        Ok((cards.iter().map(|card| IdGeneration { id:card.id.clone(), generation:card.entry_generation }).collect(), limit))
    }

    fn discard_recovery_spec<'a>(
        &'a self, actor: &str, source: &crate::model::CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<(Vec<&'a crate::model::CardInstance>, usize, [usize; 2])> {
        let kind = self.aftermath_recovery_kind(source)?;
        if !matches!(kind, AftermathBehaviorRecovery::Enhancements | AftermathBehaviorRecovery::ConflictCasualties) {
            // ts: the discard pool is only asked for the two discard kinds.
            return Err(EngineError::Invariant("aftermathRecoverySpec: a deck kind asked for a discard pool"));
        }
        let [character_quota, fleet_quota] = Self::aftermath_recovery_quotas(actor, conflict);
        let mut cards = Vec::new();
        for card in self.state.instances.values().filter(|card| card.owner_seat == actor && card.zone == ZoneName::Discard) {
            let category = self.def(card)?.primary_type;
            if (kind == AftermathBehaviorRecovery::Enhancements && category == CardType::Enhancement)
                || (kind == AftermathBehaviorRecovery::ConflictCasualties
                    && (category == CardType::Character && character_quota > 0
                        || category == CardType::Fleet && fleet_quota > 0))
            {
                cards.push(card);
            }
        }
        let max = if kind == AftermathBehaviorRecovery::Enhancements { 2 } else { character_quota + fleet_quota };
        Ok((cards, max, [character_quota, fleet_quota]))
    }

    // ts: Engine.aftermathRecoverySpec (`behavior(source)!.aftermath!.recovery!`)
    fn aftermath_recovery_kind(&self, source: &crate::model::CardInstance) -> EngineResult<AftermathBehaviorRecovery> {
        self.behavior(source)?
            .and_then(|behavior| behavior.aftermath.as_deref().and_then(|effect| effect.recovery))
            .ok_or(EngineError::Invariant("aftermathRecoverySpec: a source without a recovery"))
    }

    fn aftermath_recovery_quotas(actor: &str, conflict: &crate::model::ConflictState) -> [usize; 2] {
        use crate::model::CharacterOrFleet;
        let mut character = 0;
        let mut fleet = 0;
        for entry in conflict.recovery_neutralizations.iter().flatten().filter(|entry| entry.seat_id != actor) {
            match entry.r#type {
                CharacterOrFleet::Character => character += 1,
                CharacterOrFleet::Fleet => fleet += 1,
            }
        }
        [character, fleet]
    }

    pub(super) fn probe_aftermath_deck_recovery_spec(
        &self, actor: &str, source: &crate::model::CardInstance, conflict: &crate::model::ConflictState,
        targets: &[String],
    ) -> EngineResult<Value> {
        let entries = if self.behavior(source)?.is_some_and(|b| b.id == "aftermath.personal-growth")
            && targets.first().is_none_or(|id| !self.state.instances.contains_key(id))
        {
            Vec::new()
        } else {
            self.aftermath_deck_recovery_pool(actor, &source.id, targets)?
        };
        let cards = entries.iter().map(|entry| self.instance(&entry.id)).collect::<EngineResult<Vec<_>>>()?;
        let [character, fleet] = Self::aftermath_recovery_quotas(actor, conflict);
        Ok(json!({
            "cards":cards,"from":"deck","quotas":{"character":character,"fleet":fleet},
            "min":usize::from(!cards.is_empty()),"max":1,
        }))
    }

    pub(super) fn probe_aftermath_discard_recovery_spec(
        &self, actor: &str, source: &crate::model::CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<Value> {
        let (cards, max, [character, fleet]) = self.discard_recovery_spec(actor, source, conflict)?;
        Ok(json!({"cards":cards,"from":"discard","quotas":{"character":character,"fleet":fleet},"min":0,"max":max}))
    }

    fn aftermath_deck_recovery_pool(&self, actor: &str, source: &str, targets: &[String]) -> EngineResult<Vec<IdGeneration>> {
        let host = match self.aftermath_recovery_kind(self.instance(source)?)? {
            AftermathBehaviorRecovery::LoyalCharacter => None,
            // A missing host leaves the pool empty, as in TypeScript.
            AftermathBehaviorRecovery::ReplacementCharacter => {
                let Some(host) = targets.first().and_then(|id| self.state.instances.get(id)) else {
                    return Ok(Vec::new());
                };
                Some(host)
            }
            AftermathBehaviorRecovery::Enhancements | AftermathBehaviorRecovery::ConflictCasualties => {
                return Err(EngineError::Invariant("aftermathRecoverySpec: a discard kind asked for a deck pool"));
            }
        };
        let race = &faction(&self.state, actor)?.race;
        let mut entries = Vec::new();
        for card in self.state.instances.values().filter(|card| card.owner_seat == actor && card.zone == ZoneName::Deck) {
            let eligible = if let Some(host) = host {
                self.recovery_replacement(host, card)?
            } else {
                self.def(card)?.primary_type == CardType::Character && self.loyal_to(card, Some(race))?
            };
            if eligible {
                entries.push(IdGeneration { id:card.id.clone(), generation:card.entry_generation });
            }
        }
        Ok(entries)
    }

    pub(super) fn finish_recovery_deck_search(&mut self, actor: &str, entries: &[IdGeneration]) -> EngineResult<()> {
        let mut count = 0;
        for entry in entries {
            if !self.state.instances.get(&entry.id).is_some_and(|card| {
                card.zone == ZoneName::Deck && card.entry_generation == entry.generation && card.owner_seat == actor
            }) {
                continue;
            }
            self.move_zone(&entry.id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&entry.id)?;
            card.face_down = true;
            card.secret_key = format!("hand-{actor}-{serial}");
            count += 1;
        }
        let remaining = self.deck(actor);
        let order = super::random::random_shuffle(&mut self.state, remaining, &format!("filtered-search:{actor}"))?;
        let order = self.set_deck_order(actor, order)?;
        for (index, id) in order.into_iter().enumerate() {
            self.move_zone(&id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&id)?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}-{index}");
        }
        self.log("public", &format!("{} takes {count} card(s) into hand and shuffles their deck.", self.name(actor)), None)
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn prompt_aftermath_recovery(
        &mut self, actor: &str, source: &str, conflict: &str, targets: &[String], entries: &[IdGeneration],
        limit: usize, deck_recovery: bool,
    ) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        let mut options = Vec::with_capacity(entries.len());
        let mut offered = Map::new();
        for entry in entries {
            let name = &self.def(self.instance(&entry.id)?)?.name;
            options.push(json!({"id":entry.id,"label":name}));
            offered.insert(entry.id.clone(),json!(entry.generation));
        }
        let mut target_generations = Map::new();
        for target in targets {
            target_generations.insert(target.clone(), json!(self.instance(target)?.entry_generation));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":!deck_recovery,
            "visibility":if deck_recovery { "chooser" } else { "public" },
            "prompt":"Choose cards to recover into your hand.",
            "publicPrompt":format!("{} is selecting recovered cards.",self.name(actor)),
            "options":options,"min":usize::from(deck_recovery),"max":limit.min(entries.len()),
        }), literal(json!({
            "flow":"aftermath-recovery","sourceId":source,"generation":generation,"conflictId":conflict,
            "targets":targets,"targetGenerations":target_generations,"entries":offered,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_aftermath_discard_recovery(
        &mut self, actor: &str, pending: &PendingChoice, choices: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That recovery source or target changed.".to_owned());
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)).ok_or_else(changed)?;
        let conflict = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        if source.zone != ZoneName::Hand
            || Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || !self.aftermath_legal(actor, &source.id, conflict)?
        {
            return Err(changed());
        }
        let id = source.id.clone();
        let targets: Vec<String> = literal(pending.resume.get("targets").cloned().ok_or_else(changed)?)?;
        let target_generations = pending.resume.get("targetGenerations").and_then(Value::as_object)
            .ok_or_else(changed)?;
        if targets.iter().any(|target| {
            self.state.instances.get(target).is_none_or(|card| {
                target_generations.get(target).and_then(Value::as_i64) != Some(card.entry_generation)
            })
        }) {
            return Err(changed());
        }
        let recovery_kind = self.aftermath_recovery_kind(source)?;
        let deck_recovery = matches!(
            recovery_kind,
            AftermathBehaviorRecovery::LoyalCharacter | AftermathBehaviorRecovery::ReplacementCharacter
        );
        let (pool, limit) = if deck_recovery {
            (self.aftermath_deck_recovery_pool(actor, &id, &targets)?, 1)
        } else {
            self.aftermath_discard_recovery_pool(actor, &id, conflict)?
        };
        let offered = pending.resume.get("entries").and_then(Value::as_object).ok_or_else(changed)?;
        if choices.len() > limit || (deck_recovery && !pool.is_empty() && choices.is_empty()) {
            return rejected("Choose eligible recovery entries.");
        }
        let mut entries: Vec<IdGeneration> = Vec::with_capacity(choices.len());
        for selected in choices {
            let generation = offered.get(selected).and_then(Value::as_i64);
            let Some(entry) = pool.iter().find(|entry| entry.id == *selected && Some(entry.generation) == generation)
                .cloned()
                .filter(|entry| !entries.contains(entry))
            else {
                return rejected("Choose eligible recovery entries.");
            };
            entries.push(entry);
        }
        if recovery_kind == AftermathBehaviorRecovery::ConflictCasualties {
            let (_, _, [character_quota, fleet_quota]) =
                self.discard_recovery_spec(actor, source, self.conflict(conflict)?)?;
            let (mut characters, mut fleets) = (0, 0);
            for entry in &entries {
                match self.def(self.instance(&entry.id)?)?.primary_type {
                    CardType::Character => characters += 1,
                    CardType::Fleet => fleets += 1,
                    CardType::Group | CardType::Location | CardType::Enhancement | CardType::Agenda
                    | CardType::Event | CardType::Contingency | CardType::Conflict | CardType::Aftermath => {
                        return rejected("Choose eligible recovery entries.");
                    }
                }
            }
            if characters > character_quota || fleets > fleet_quota {
                return rejected("Those recoveries exceed the conflict's type-specific limits.");
            }
        }
        self.finish_aftermath_play_with_recovery(actor, &id, conflict, &targets, CasualtyChoice::default(), Some(entries), None, None, AftermathPicks::default())
    }

    pub(super) fn continue_aftermath_discard_recovery(&mut self) -> EngineResult<()> {
        let Some(mut queue) = self.state.aftermath_recovery_queue.take() else { return Ok(()); };
        while !queue.entries.is_empty() {
            let entry = queue.entries.remove(0);
            let Some(card) = self.state.instances.get(&entry.id).filter(|card| {
                card.entry_generation == entry.generation && card.owner_seat == queue.actor && card.zone == ZoneName::Discard
            }) else { continue; };
            let name = self.def(card)?.name.clone();
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let id = format!("op-{serial}");
            let mut operation = json!({
                "id":id,"kind":"discardRetrieval","seatId":queue.actor,"sourceInstanceId":queue.source_id,
                "targetInstanceId":entry.id,"targetEntryGeneration":entry.generation,"amount":1,
                "reversible":true,"reversed":false,
            });
            if let Some(play_id) = &queue.play_id {
                let fields = operation.as_object_mut().ok_or(EngineError::Invariant("discard recovery operation"))?;
                fields.insert("aftermathPlayId".to_owned(),json!(play_id));
                if let Some(play) = self.state.aftermath_plays.iter_mut().find(|play| play.id == *play_id) {
                    play.operation_ids.push(id);
                }
            }
            self.state.operations.push(literal(operation)?);
            self.log("public", &format!("{} retrieves {name} from discard.",self.name(&queue.actor)), None)?;
            self.state.pending_discard_retrieval = Some(literal(json!({
                "cardId":entry.id,"seatId":queue.actor,"generation":entry.generation,"ownerSeat":queue.actor,
            }))?);
            self.state.aftermath_recovery_queue = Some(queue);
            return self.open_discard_retrieve_responses();
        }
        self.advance_aftermath_round()
    }

    /// The Status Quo refusal `finishAftermathPlay` opens with.
    fn aftermath_protection(
        &self,
        actor: &str,
        conflict_id: &str,
        targets: &[String],
        effect: &AftermathBehavior,
    ) -> EngineResult<()> {
        let protected = if truthy(effect.war_surrender) {
            let conflict = self.conflict(conflict_id)?;
            let pair = self.surrender_pair(conflict).ok_or(EngineError::Invariant("a surrender without its pair"))?;
            pair.iter().any(|seat| self.aftermath_protected(seat))
        } else if targets.is_empty() {
            self.aftermath_protected(actor)
                && effect
                    .resolution_change
                    .as_ref()
                    .map(text)
                    .transpose()?
                    .as_deref()
                    != Some("alone")
                && !effect.ops.iter().any(|op| op.op() == "offerDiscardedConflict")
        } else {
            targets.iter().any(|id| {
                let seat = self.target_seat(&[id.as_str()], actor);
                self.aftermath_protected(&seat)
            })
        };
        if protected {
            return rejected("Status Quo protects that aftermath target.");
        }
        Ok(())
    }

    fn aftermath_target_recheck(
        &self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        effect: &AftermathBehavior,
    ) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?;
        let target = effect.target.as_ref().map(text).transpose()?;
        let lost_on_won = conflict.won == Some(true) && {
            let expected = if effect.use_selected_filter {
                conflict.selected_filter.as_ref().map(|filter| filter.won)
            } else {
                effect
                    .outcomes_by_type
                    .iter()
                    .flatten()
                    .find(|option| option.r#type == conflict.r#type)
                    .and_then(|option| option.won)
                    .or(effect.needs_won)
            };
            expected == Some(false)
        };
        if !(truthy(effect.validate_target_entries)
            || truthy(effect.simple_ambassador_target)
            || matches!(
                target.as_deref(),
                Some("own-ambassador" | "any-ambassador")
            )
            || truthy(effect.require_target_ambassador)
            || lost_on_won)
        {
            return Ok(());
        }
        let current = self.aftermath_legal(actor, card_id, conflict_id)?
            && {
                let legal = self.aftermath_targets(
                    actor,
                    conflict,
                    target.as_deref().unwrap_or("none"),
                    effect.require_bold_trait.as_deref(),
                    Some(effect),
                )?;
                targets.iter().all(|id| legal.contains(id))
            };
        if !current {
            return rejected("That aftermath target is no longer legal.");
        }
        Ok(())
    }

    /// Where the played card goes, and what it leaves behind.
    fn settle_aftermath_card(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        effect: &AftermathBehavior,
    ) -> EngineResult<()> {
        let remains = truthy(effect.remains_in_play);
        if truthy(effect.unstuck_in_time) {
            // applyUnstuckInTime already installed the standalone protected body.
        } else if remains {
            self.attach_played_aftermath(actor, card_id, conflict_id, targets, effect)?;
        } else {
            self.move_zone(card_id, ZoneName::Discard)?;
            self.instance_mut(card_id)?.face_down = false;
        }
        if truthy(effect.choose_ability_per_supporting_faction)
            && let Some(development) = self.instance(card_id)?.aftermath_development.clone()
            && development.ability == Some(AbilityName::Diplomacy)
            && let Some(host) = targets.first().and_then(|id| self.state.instances.get(id))
            && !self.host_blocks_ability_increases(host)?
        {
            let amount = development.amount.map_or(0.0, |amount| amount.0);
            self.aftermath_diplomacy_gain(card_id, targets.first(), amount)?;
        }
        if effect.immediate {
            let key = format!("{}:{conflict_id}", self.instance(card_id)?.definition_id);
            self.conflict_mut(conflict_id)?.immediate_aftermaths.push(key);
        }
        let card = self.instance(card_id)?;
        let definition = self.def(card)?;
        if self.in_play(card) && definition.primary_type == CardType::Aftermath {
            let entry = literal(json!({
                "actor": actor,
                "turn": self.state.turn,
                "definitionId": card.definition_id,
                "name": definition.name,
            }))?;
            self.state
                .retained_aftermath_history
                .get_or_insert_default()
                .push(entry);
        }
        if remains {
            let generation = self.instance(card_id)?.entry_generation;
            let conflict = self.conflict(conflict_id)?.clone();
            let origin = literal(json!({
                "generation": generation,
                "actor": actor,
                "conflict": serde_json::to_value(conflict).map_err(|error| {
                    EngineError::Unrepresentable(format!("a conflict: {error}"))
                })?,
            }))?;
            self.instance_mut(card_id)?.aftermath_origin = Some(Box::new(origin));
        }
        if truthy(effect.unity_tokens) {
            self.count_unity_tokens(card_id, conflict_id)?;
        }
        if remains
            && let Some(host) = targets
                .first()
                .filter(|id| self.state.instances.contains_key(*id))
        {
            self.check_neutralization(host)?;
        }
        Ok(())
    }

    // ts: Engine.finishAftermathPlay, chooseAbilityPerSupportingFaction
    /// Prompts for the ability (false) or records the development: the chosen ability and one
    /// per supporting faction, the initiator and each provider of a live support strength bonus.
    fn choose_aftermath_development(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        development: Option<AbilityName>,
    ) -> EngineResult<bool> {
        let host = targets
            .first()
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(|| EngineError::Rejected("Missing aftermath host.".to_owned()))?;
        let definition = self.def(host)?;
        let mut abilities = Vec::new();
        for ability in [AbilityName::Diplomacy, AbilityName::Intrigue, AbilityName::Psi, AbilityName::Military, AbilityName::Leadership] {
            if self.reader().current_ability(host, &definition, ability)? > 0.0 {
                abilities.push(ability);
            }
        }
        let Some(ability) = development else {
            let card = self.instance(card_id)?;
            let options: Vec<Value> = abilities
                .iter()
                .map(|ability| {
                    let id = text(ability)?;
                    Ok(json!({ "id": id, "label": id }))
                })
                .collect::<EngineResult<_>>()?;
            let partial = json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a non-zero ability to improve.",
                "publicPrompt": format!("{} is choosing an ability.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            });
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("development-ability"));
            resume.insert("instanceId".to_owned(), json!(card.id));
            resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
            resume.insert("targetId".to_owned(), json!(host.id));
            resume.insert("hostGeneration".to_owned(), json!(host.entry_generation));
            resume.insert("conflictId".to_owned(), json!(conflict_id));
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(false);
        };
        if !abilities.contains(&ability) {
            return rejected("Choose a non-zero ability.");
        }
        let conflict = self.conflict(conflict_id)?;
        let mut seats: Vec<String> = Vec::new();
        let mut add = |seat: &str| {
            if !seats.iter().any(|known| known == seat) {
                seats.push(seat.to_owned());
            }
        };
        for entry in &conflict.commitments {
            if entry.role == crate::model::CommitmentRole::Support {
                add(&entry.seat_id);
            }
        }
        add(&conflict.initiator_seat);
        for (adjustment, amount) in self.active_strength_adjustments(conflict)? {
            if adjustment.role != crate::model::SupportOrOppose::Support || amount <= 0.0 {
                continue;
            }
            let operation = self.state.operations.iter().find(|op| {
                op.kind == crate::model::OperationKind::ConflictStrength
                    && op.rule_effect_id.as_deref() == Some(adjustment.id.as_str())
                    && !op.reversed
            });
            let provider = match operation {
                Some(operation) => Some(operation.seat_id.clone()),
                None => self
                    .state
                    .instances
                    .get(&adjustment.source_instance_id)
                    .map(|source| source.controller_seat.clone()),
            };
            if let Some(provider) = provider.filter(|seat| !seat.is_empty()) {
                add(&provider);
            }
        }
        let development = crate::model::CardInstanceAftermathDevelopment {
            host_generation: crate::model::JsNumber(host.entry_generation as f64),
            ability: Some(ability),
            amount: Some(crate::model::JsNumber(seats.len() as f64)),
            threshold_reduction: None,
        };
        self.instance_mut(card_id)?.aftermath_development = Some(Box::new(development));
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, flow development-ability
    // ts: Engine.finishAftermathPlay, the ability a learned participation remembers
    /// The chosen ability, or `None` after asking for it.
    fn learned_participation_ability(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        development: Option<AbilityName>,
    ) -> EngineResult<Option<AbilityName>> {
        let conflict = self.conflict(conflict_id)?;
        let host = targets.first().and_then(|id| self.state.instances.get(id));
        let mut used = Vec::new();
        for entry in &conflict.commitments {
            if host.is_some_and(|host| {
                entry.instance_id == host.id && entry.entry_generation.is_none_or(|generation| generation == host.entry_generation)
            }) && matches!(entry.role, crate::model::CommitmentRole::Support | crate::model::CommitmentRole::Oppose)
            {
                let ability = self.resolved_participation_source(entry, conflict);
                if !used.contains(&ability) {
                    used.push(ability);
                }
            }
        }
        let Some(host) = host.filter(|_| !used.is_empty()) else {
            return rejected("The character must have supported or opposed.");
        };
        if development.is_none() && used.len() > 1 {
            let options: Vec<Value> = used
                .iter()
                .map(|ability| Ok(json!({"id": format!("ability:{}", text(ability)?), "label": text(ability)?})))
                .collect::<EngineResult<_>>()?;
            let generation = self.instance(card_id)?.entry_generation;
            let (host_id, host_generation) = (host.id.clone(), host.entry_generation);
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose the ability used to remember.",
                    "publicPrompt": format!("{} is choosing a participation ability.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({
                    "flow": "aftermath-learn", "sourceId": card_id, "generation": generation, "hostId": host_id,
                    "hostGeneration": host_generation, "conflictId": conflict_id,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(None);
        }
        let ability = development.or_else(|| used.first().copied());
        match ability.filter(|ability| used.contains(ability)) {
            Some(ability) => Ok(Some(ability)),
            None => rejected("Choose an ability used in this conflict."),
        }
    }

    // ts: Engine.resolveOptionNative, aftermath-learn
    pub(crate) fn finish_aftermath_learn(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = super::zones::js_string(resume.get("sourceId"))?;
        let host_id = super::zones::js_string(resume.get("hostId"))?;
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let fresh = self.state.instances.get(&source_id)
            .is_some_and(|source| Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64))
            && self.state.instances.get(&host_id)
                .is_some_and(|host| Some(host.entry_generation) == resume.get("hostGeneration").and_then(Value::as_i64))
            && self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id);
        if !fresh {
            return rejected("That aftermath entry changed.");
        }
        let ability: Option<AbilityName> = serde_json::from_value(json!(option.get(8..).unwrap_or_default())).ok();
        let Some(ability) = ability else {
            return rejected("Choose an ability used in this conflict.");
        };
        self.finish_aftermath_play_with_recovery(
            actor, &source_id, &conflict_id, &[host_id], CasualtyChoice::default(), None, None, Some(ability),
            AftermathPicks::default(),
        )
    }

    pub(crate) fn finish_development_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text_of = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, host_id, conflict_id) = (text_of("instanceId"), text_of("targetId"), text_of("conflictId"));
        let source = self.state.instances.get(&source_id);
        let host = self.state.instances.get(&host_id);
        let fresh = source.is_some_and(|source| Some(source.entry_generation) == resume.get("sourceGeneration").and_then(Value::as_i64))
            && host.is_some_and(|host| Some(host.entry_generation) == resume.get("hostGeneration").and_then(Value::as_i64))
            && self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id);
        if !fresh {
            return rejected("That aftermath entry changed.");
        }
        // An unknown ability name reaches the non-zero check as TypeScript's does.
        let ability: Option<AbilityName> = serde_json::from_value(json!(option)).ok();
        let Some(ability) = ability else {
            return rejected("Choose a non-zero ability.");
        };
        self.finish_aftermath_play_with_recovery(
            actor, &source_id, &conflict_id, &[host_id], CasualtyChoice::default(), None, None, Some(ability),
            AftermathPicks::default(),
        )
    }

    // ts: Engine.finishAftermathPlay, unityTokens: one per supporting race and Non-Aligned species
    fn count_unity_tokens(&mut self, card_id: &str, conflict_id: &str) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?;
        let mut supporters = Vec::new();
        for entry in &conflict.commitments {
            if entry.role != crate::model::CommitmentRole::Support
                || !super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
            {
                continue;
            }
            if let Some(card) = self.state.instances.get(&entry.instance_id)
                && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
            {
                supporters.push(card);
            }
        }
        let mut races: Vec<String> = Vec::new();
        for card in &supporters {
            for race in self.reader().effective_loyalties(card, &*self.def(card)?)?.into_iter().flatten() {
                if !race.is_empty() && race != "Neutral" && !races.contains(&race) {
                    races.push(race);
                }
            }
        }
        let mut species = 0;
        for name in self.non_aligned_species() {
            let mut member = false;
            for card in &supporters {
                member |= self.is_species_member(card, name)?;
            }
            species += i64::from(member);
        }
        let count = super::helpers::length_i64(races.len(), "unity tokens")? + species;
        self.instance_mut(card_id)?.effect_counters.get_or_insert_default().insert("unity".to_owned(), count)?;
        Ok(())
    }

    /// The `remainsInPlay` branch: the card enters the supporting row on its host.
    fn attach_played_aftermath(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        targets: &[String],
        effect: &AftermathBehavior,
    ) -> EngineResult<()> {
        let faction_aftermath = truthy(effect.faction_aftermath);
        let host = if faction_aftermath {
            None
        } else {
            match targets.first() {
                Some(id) => Some(id.clone()),
                None => self
                    .ambassador_card(faction(&self.state, actor)?)
                    .map(|card| card.id.clone()),
            }
        };
        self.move_zone(card_id, ZoneName::Support)?;
        self.instance_mut(card_id)?.face_down = false;
        match host
            .as_deref()
            .filter(|id| !id.is_empty() && self.state.instances.contains_key(*id))
        {
            Some(id) => self.attach_with_mark_gain(card_id, id)?,
            None => self.instance_mut(card_id)?.attached_to = host.clone(),
        }
        if effect.ongoing_host_marks.is_some() {
            self.reconcile_provided_host_marks()?;
        }
        if faction_aftermath {
            let seat = if targets.is_empty() {
                actor.to_owned()
            } else {
                let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
                self.target_seat(&borrowed, actor)
            };
            self.instance_mut(card_id)?.enhanced_faction_seat = Some(seat);
        }
        if effect.outcomes_by_type.is_some() {
            let conflict = self.conflict(conflict_id)?;
            let mut subtypes = vec![conflict.r#type.clone()];
            if conflict.r#type == "intrigue" || conflict.won == Some(false) {
                subtypes.push("Lost".to_owned());
            }
            self.instance_mut(card_id)?.converted_subtypes = Some(subtypes);
        }
        self.instance_mut(card_id)?.controller_seat = actor.to_owned();
        let next_turn = self.state.turn + 1;
        // The opposing side's margin over the support, which Walkabout and Led Astray last by.
        let conflict = self.conflict(conflict_id)?;
        let rival = if conflict.multi_side {
            conflict.sides.iter().filter(|(seat, _)| *seat != &conflict.initiator_seat)
                .map(|(_, amount)| *amount).fold(0, i64::max)
        } else {
            conflict.opposition
        };
        let margin = rival - conflict.support;
        if truthy(effect.walkabout) {
            let host_id = host.as_deref().filter(|id| self.state.instances.contains_key(*id))
                .ok_or(EngineError::Rejected("Missing aftermath host.".to_owned()))?;
            let host_card = self.instance(host_id)?;
            let generation = host_card.entry_generation;
            let mut control = json!({"hostGeneration": generation});
            if margin >= 5 {
                let doom = safe_integer(self.mark_total(host_card, MarkName::Doom)?, "Walkabout's Doom")?;
                let duration = margin.div_euclid(5) + doom;
                control = json!({"hostGeneration": generation, "startTurn": next_turn, "readyUntil": self.state.turn + duration});
                self.instance_mut(card_id)?.aftermath_control = Some(Box::new(literal(control)?));
                self.instance_mut(card_id)?.discard_at_end_of_turn_number = Some(Some(self.state.turn + duration));
            } else {
                self.instance_mut(card_id)?.aftermath_control = Some(Box::new(literal(control)?));
                self.remove_instance(card_id, ZoneName::Discard)?;
                self.instance_mut(card_id)?.face_down = false;
            }
        }
        if truthy(effect.led_astray) {
            let card = self.instance_mut(card_id)?;
            card.effect_counters.get_or_insert_default().insert("ledAstrayStart".to_owned(), next_turn)?;
            card.discard_at_end_of_turn_number = Some(Some(next_turn + margin.max(0).div_euclid(5)));
        }
        if truthy(effect.disrupt_host_faction_agenda) {
            self.instance_mut(card_id)?.discard_at_end_of_turn_number = Some(Some(next_turn));
        }
        if truthy(effect.host_cannot_heal_next_turn)
            && let Some(host) = host.as_deref().filter(|id| !id.is_empty())
        {
            if let Some(host) = self.state.instances.get_mut(host) {
                host.cannot_heal_until_turn = Some(Some(next_turn));
            }
            self.instance_mut(card_id)?.discard_at_end_of_turn_number = Some(Some(next_turn));
        }
        if truthy(effect.discard_at_start_of_next_aftermath_round) {
            self.instance_mut(card_id)?.discard_at_next_aftermath_open = Some(true);
        }
        Ok(())
    }

    // ts: Engine.aftermathDiplomacyGain
    pub(crate) fn aftermath_diplomacy_gain(
        &mut self,
        card_id: &str,
        host_id: Option<&String>,
        amount: f64,
    ) -> EngineResult<()> {
        if amount <= 0.0 {
            return Ok(());
        }
        let Some(host_id) = host_id.cloned() else {
            return Ok(());
        };
        let source = self.instance(card_id)?;
        let Some(host) = self.state.instances.get(&host_id) else {
            return Ok(());
        };
        let aftermath = match &source.converted_card_type {
            Some(kind) => text(kind)? == "aftermath",
            None => self.def(source)?.primary_type == CardType::Aftermath,
        };
        if !aftermath
            || self.host_blocks_ability_increases(host)?
            || self.host_text_blanked(host)?
            || !self.behavior(host)?.is_some_and(|behavior| {
                behavior.character.as_deref().is_some_and(|character| {
                    truthy(character.aftermath_permanent_diplomacy_to_intrigue)
                })
            })
        {
            return Ok(());
        }
        let name = self.def(host)?.name.clone();
        let amount = safe_integer(amount, "aftermath Diplomacy gain")?;
        let current = self.instance(&host_id)?.printed_delta.intrigue.unwrap_or(0);
        let updated = current.checked_add(amount).ok_or_else(|| {
            EngineError::Unrepresentable("aftermath Intrigue gain exceeds the supported range".to_owned())
        })?;
        self.instance_mut(&host_id)?.printed_delta.intrigue = Some(updated);
        self.log(
            "public",
            &format!(
                "{name} permanently gains {amount} Intrigue from the aftermath's Diplomacy increase."
            ),
            None,
        )?;
        Ok(())
    }
}
