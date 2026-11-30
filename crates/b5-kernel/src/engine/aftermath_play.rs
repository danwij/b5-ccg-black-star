//! Playing an aftermath (gameplay spine, milestone 25): the `aftermath:` answer of the aftermath
//! round, the target prompt and `finishAftermathPlay` for a card without a further choice. A
//! settlement, payment, recovery or other special effect is refused by name.

use super::{
    Engine,
    casualty_aftermath::CasualtyChoice,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    AftermathBehavior, CardType, ConflictStateStatus, EffectOp, ResponseCardPolicy, ZoneName,
};
use serde_json::{Map, Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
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
        let card = self.instance(card_id)?;
        let behavior = self.behavior(card)?;
        let effect = behavior.as_ref().and_then(|b| b.aftermath.as_ref());
        // ts: Engine.prepareResponseToast
        guard(
            self.response_kind(Some(card))? == Some(ResponseCardPolicy::Toast),
            "prepareResponseToast",
        )?;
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
        // The elder, development and mark previews of the options.
        self.aftermath_preview_guards(card_id)?;
        let mut options = Vec::new();
        for id in targets {
            let label = match id.strip_prefix("seat:") {
                Some(seat) => self.name(seat),
                None => self.def(self.instance(id)?)?.name.clone(),
            };
            options.push(json!({ "id": id, "label": label }));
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
        pending: &crate::model::PendingChoice,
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

    /// The clauses of `finishAftermathPlay` that need a further choice or a special effect.
    fn aftermath_play_guards(effect: &AftermathBehavior) -> EngineResult<()> {
        guard(truthy(effect.cultural_connections), "culturalConnectionRaces")?;
        guard(
            effect.resolution_change.is_some(),
            "finishAftermathPlay: a resolution change",
        )?;
        guard(truthy(effect.war_surrender), "finishAftermathPlay: a surrender")?;
        guard(
            effect.benefit_settlement.is_some(),
            "finishAftermathPlay: a benefit settlement",
        )?;
        guard(effect.recovery.is_some(), "finishAftermathPlay: a recovery")?;
        guard(effect.settlement.is_some(), "prepareSettlement")?;
        guard(effect.attack_mark.is_some(), "attackMarkChoices")?;
        guard(
            effect.ops.iter().any(|op| {
                matches!(
                    op.op(),
                    "purgeChosenMarkFromTarget"
                        | "reduceAmbassadorPrintedAbilityChosen"
                        | "swapAbilitiesFocusEfforts"
                )
            }),
            "finishAftermathPlay: a chosen mark or ability",
        )?;
        guard(
            truthy(effect.learned_participation),
            "finishAftermathPlay: learned participation",
        )?;
        guard(
            truthy(effect.choose_ability_per_supporting_faction),
            "finishAftermathPlay: a chosen development",
        )?;
        guard(
            effect.losing_led_fleet_threshold_reduction.is_some(),
            "finishAftermathPlay: a threshold reduction",
        )?;
        guard(
            effect.boost_ability_used_in_conflict.is_some(),
            "finishAftermathPlay: a used ability boost",
        )?;
        guard(
            effect
                .condition_aftermath
                .as_ref()
                .map(text)
                .transpose()?
                .as_deref()
                == Some("universal"),
            "universalConflictAbility",
        )?;
        guard(
            effect.recovery_service.is_some(),
            "finishAftermathPlay: a recovery service",
        )?;
        guard(truthy(effect.unstuck_in_time), "applyUnstuckInTime")?;
        guard(
            truthy(effect.walkabout)
                || truthy(effect.led_astray)
                || truthy(effect.unity_tokens)
                || truthy(effect.sanctuary)
                || truthy(effect.unauthorized_scan)
                || truthy(effect.red_tape),
            "finishAftermathPlay: a special lifetime",
        )
    }

    // ts: Engine.offerCardPlayNegation, for an aftermath
    /// Only a premonition, an observers enhancement or a face-down contingency answers one.
    fn aftermath_negation_guard(&self, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if self.def(card)?.irrevocable.unwrap_or(false)
            || self.reader().card_irrevocable(card)?
        {
            return Ok(());
        }
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let negates = behavior
                .as_ref()
                .is_some_and(|b| b.final_event_copy_kind.is_some())
                || self.continuity_kind(source)?
                    == Some(crate::model::ContinuityCardPolicy::Observers);
            let contingency = source.face_down
                && (self.def(source)?.primary_type == CardType::Contingency
                    || behavior.as_ref().is_some_and(|b| b.contingency.is_some()));
            guard(negates || contingency, "offerCardPlayNegation")?;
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
        mut choice: CasualtyChoice,
    ) -> EngineResult<()> {
        // ts: Engine.aftermathConflictContext; a recorded outcome change is not translated.
        guard(
            self.conflict(conflict_id)?
                .aftermath_outcome
                .as_ref()
                .is_some_and(|outcome| outcome.margin.is_some()),
            "aftermathConflictContext",
        )?;
        let card = self.instance(card_id)?;
        let behavior = self.behavior(card)?;
        let effect = behavior
            .as_ref()
            .and_then(|b| b.aftermath.as_ref())
            .ok_or(EngineError::Unsupported(
                "finishAftermathPlay: a card without an aftermath behavior",
            ))?
            .clone();
        let behavior_id = behavior.map(|b| b.id.clone()).unwrap_or_default();
        self.aftermath_protection(actor, targets, &effect)?;
        self.aftermath_target_recheck(actor, card_id, conflict_id, targets, &effect)?;
        Self::aftermath_play_guards(&effect)?;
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
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let play_id = format!("aftermath-play-{serial}");
        let start = self.state.operations.len();
        let mut ops: Vec<EffectOp> = effect.ops.clone();
        let settlement = match effect.casualty_settlement {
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
        let effect_targets = targets.to_vec();
        let banned_seats = if targets.is_empty() {
            vec![actor.to_owned()]
        } else {
            self.declared_play_seats(targets)
        };
        let name = self.def(self.instance(card_id)?)?.name.clone();
        if banned_seats
            .iter()
            .any(|seat| self.aftermath_name_banned(&name, seat))
        {
            return rejected("That aftermath cannot target this faction for the rest of the turn.");
        }
        self.aftermath_negation_guard(card_id)?;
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
        let applied = self.apply_ops(actor, card_id, &ops, &effect_targets);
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
            let added: Vec<Value> = settlement.into_iter().chain(consequence).collect();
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
        self.state.aftermath_marks = Vec::new();
        if let Some(bonus) = effect
            .host_ability_bonuses
            .as_ref()
            .and_then(|bonuses| bonuses.get(crate::model::AbilityName::Diplomacy))
            .filter(|bonus| *bonus != 0)
            && !effect_targets.is_empty()
        {
            self.aftermath_diplomacy_guard(card_id, effect_targets.first(), bonus as f64)?;
        }
        let name = self.def(self.instance(card_id)?)?.name.clone();
        self.log(
            "public",
            &format!("{} plays {name}.", self.name(actor)),
            None,
        )?;
        guard(
            self.state.aftermath_recovery_queue.is_some(),
            "continueAftermathRecovery",
        )?;
        if self.state.pending.is_some() {
            return Ok(());
        }
        self.advance_aftermath_round()
    }

    /// The Status Quo refusal `finishAftermathPlay` opens with.
    fn aftermath_protection(
        &self,
        actor: &str,
        targets: &[String],
        effect: &AftermathBehavior,
    ) -> EngineResult<()> {
        guard(truthy(effect.war_surrender), "finishAftermathPlay: a surrender")?;
        let protected = if targets.is_empty() {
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
        if remains {
            self.attach_played_aftermath(actor, card_id, conflict_id, targets, effect)?;
        } else {
            self.move_zone(card_id, ZoneName::Discard)?;
            self.instance_mut(card_id)?.face_down = false;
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
            if let Some(host) = targets
                .first()
                .filter(|id| self.state.instances.contains_key(*id))
            {
                self.check_neutralization(host)?;
            }
        }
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
            Some(id) => self.attach_aftermath_with_marks(card_id, id)?,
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

    // ts: Engine.attachWithMarkGain, for a card played onto its host
    /// A hole conversion, an unsung diversion, temporary aid and a first-mark bonus are not
    /// translated.
    fn attach_aftermath_with_marks(&mut self, card_id: &str, host_id: &str) -> EngineResult<()> {
        guard(
            !self
                .continuity_sources(crate::model::ContinuityCardPolicy::Unsung, true)?
                .is_empty(),
            "unsungAttachedGain",
        )?;
        guard(
            !self
                .active_turn_rules(crate::model::TurnRuleKind::TemporaryAid)
                .is_empty(),
            "aidMarkGained",
        )?;
        let host = self.instance(host_id)?;
        let generation = host.entry_generation;
        guard(
            self.behavior(host)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.first_new_mark_extra.is_some())
            }),
            "attachWithMarkGain: a first new mark",
        )?;
        let card = self.instance_mut(card_id)?;
        if card.attached_to.as_deref() != Some(host_id)
            || card
                .unsung_host_diversions
                .as_ref()
                .is_none_or(|d| d.host_generation != generation)
        {
            card.unsung_host_diversions = None;
        }
        if let Some(protected) = card.protected_character.as_mut() {
            protected.host_generation = generation;
        }
        card.attached_to = Some(host_id.to_owned());
        Ok(())
    }

    // ts: Engine.aftermathDiplomacyGain; a character that turns the gain into Intrigue is not
    // translated.
    pub(crate) fn aftermath_diplomacy_guard(
        &self,
        card_id: &str,
        host_id: Option<&String>,
        amount: f64,
    ) -> EngineResult<()> {
        let source = self.instance(card_id)?;
        let Some(host) = host_id.and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        let aftermath = match &source.converted_card_type {
            Some(kind) => text(kind)? == "aftermath",
            None => self.def(source)?.primary_type == CardType::Aftermath,
        };
        guard(
            amount > 0.0
                && aftermath
                && !self.host_blocks_ability_increases(host)?
                && !self.host_text_blanked(host)?
                && self.behavior(host)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        truthy(c.aftermath_permanent_diplomacy_to_intrigue)
                    })
                }),
            "aftermathDiplomacyGain",
        )
    }
}
