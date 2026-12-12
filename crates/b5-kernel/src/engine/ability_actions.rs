//! Granted and hosted character actions that rotate their payer.

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    protection_previews::{integral, measured_control_delta},
};
use crate::model::{
    ABILITIES, AbilityActionSpec, AbilityActionSpecCompareTarget as Compared, AbilityActionSpecEffect,
    AbilityName, CardInstance, CardType, EffectOp, IdGeneration, NativeCharacterActionKind,
    PendingChoice,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

struct AbilityPlan {
    id: String,
    payer: String,
    source: Option<String>,
    question_source: Option<String>,
    spec: AbilityActionSpec,
    target: Option<IdGeneration>,
}

impl Engine {
    fn ability_payer_ready(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.character_action_authority(actor, card)?
            && self.search_cost_character_ready(actor, card)?
            && card.neutralized_at_turn != Some(self.state.turn)
            && self.payment_spendable(faction(&self.state, actor)?)?
                >= self.host_rotate_influence_cost(card)?)
    }

    // ts: Engine.abilityActionPlans
    fn ability_action_plans(&self, actor: &str) -> EngineResult<Vec<AbilityPlan>> {
        let mut plans = Vec::new();
        for grant in self.state.granted_ability_actions.iter().flatten() {
            if grant.seat_id != actor || grant.turn != self.state.turn {
                continue;
            }
            for payer in self.character_action_sources(actor, None)? {
                if !self.ability_payer_ready(actor, payer)? {
                    continue;
                }
                if let Some(source) = grant
                    .question_source_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    && !self.effect_source_applies(source, payer, Some(actor), &[])?
                {
                    continue;
                }
                if self.action_banned(payer, &format!("activate:{}", grant.id))?
                    || (grant.spec.teep_payer == Some(true) && !self.is_teep(payer)?)
                {
                    continue;
                }
                plans.push(AbilityPlan {
                    id: grant.id.clone(),
                    payer: payer.id.clone(),
                    source: None,
                    question_source: grant.question_source_id.clone(),
                    spec: grant.spec.clone(),
                    target: grant.target.clone(),
                });
            }
        }
        for source in self.state.instances.values() {
            let Some(spec) = self
                .behavior(source)?
                .and_then(|behavior| behavior.enhancement.as_ref()?.host_ability_action.clone())
            else {
                continue;
            };
            let Some(payer) = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            if !self.effect_source_applies(source, payer, Some(actor), &[])?
                || !self.in_play(source)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let ready = if spec.source_controller_acts == Some(true) {
                source.controller_seat == actor
                    && self.in_play(payer)
                    && self.def(payer)?.primary_type == CardType::Character
                    && !self.character_action_rotated(payer)?
                    && !payer.neutralized
                    && payer.neutralized_at_turn != Some(self.state.turn)
                    && self.can_rotate_for_activation(payer, actor)?
            } else {
                self.ability_payer_ready(actor, payer)?
            };
            let id = format!("host-{}-{}", source.id, source.entry_generation);
            if ready
                && self.payment_spendable(faction(&self.state, actor)?)?
                    >= spec.influence_cost.map_or(0.0, |cost| cost.0)
                        + self.host_rotate_influence_cost(payer)?
                && !self.action_banned(payer, &format!("activate:{id}"))?
            {
                plans.push(AbilityPlan {
                    id,
                    payer: payer.id.clone(),
                    source: Some(source.id.clone()),
                    question_source: None,
                    spec,
                    target: None,
                });
            }
        }
        Ok(plans)
    }

    /// The plans as the TypeScript method returns them, with their cards inlined.
    pub(super) fn probe_ability_action_plans(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        for plan in self.ability_action_plans(actor)? {
            let mut row = Map::from_iter([
                ("actor".to_owned(), json!(actor)),
                ("id".to_owned(), json!(plan.id)),
                ("payer".to_owned(), json!(self.instance(&plan.payer)?)),
                ("spec".to_owned(), json!(plan.spec)),
            ]);
            if let Some(source) = &plan.source {
                row.insert("source".to_owned(), json!(self.instance(source)?));
            }
            if let Some(question) = &plan.question_source {
                row.insert("questionSourceId".to_owned(), json!(question));
            }
            if let Some(target) = &plan.target {
                row.insert("target".to_owned(), json!(target));
            }
            out.push(Value::Object(row));
        }
        Ok(out)
    }

    // shortcut: the case harness passes a `$ref` plan by its id alone, so the first plan with
    // that id is read; a case that needs another payer's plan passes the whole object.
    pub(super) fn probe_ability_action_targets(&self, plan: &Value) -> EngineResult<Vec<&CardInstance>> {
        let id = plan.as_str().or_else(|| plan.get("id").and_then(Value::as_str));
        let payer = plan.get("payer").and_then(|payer| payer.get("id")).and_then(Value::as_str);
        for seat in active_factions(&self.state) {
            if let Some(plan) = self.ability_action_plans(&seat.seat_id)?.into_iter().find(|plan| {
                Some(plan.id.as_str()) == id && payer.is_none_or(|payer| plan.payer == payer)
            }) {
                return self
                    .ability_action_targets(&seat.seat_id, &plan)?
                    .iter()
                    .map(|target| self.instance(target))
                    .collect();
            }
        }
        rejected("That granted action is unavailable.")
    }

    // ts: Engine.abilityActionTargets
    fn ability_action_targets(&self, actor: &str, plan: &AbilityPlan) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for target in self.state.instances.values() {
            let legal = match plan.spec.effect {
                AbilityActionSpecEffect::InspectHandEventTop => active_factions(&self.state)
                    .any(|seat| {
                        seat.seat_id != actor
                            && seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())
                    }),
                AbilityActionSpecEffect::InspectContingency => {
                    self.in_play(target)
                        && target.face_down
                        && self.def(target)?.primary_type == CardType::Contingency
                }
                AbilityActionSpecEffect::Damage | AbilityActionSpecEffect::Rotate => {
                    self.ability_target_compares(plan, target)?
                }
            };
            if legal {
                targets.push(target.id.clone());
            }
        }
        Ok(targets)
    }

    fn ability_target_compares(&self, plan: &AbilityPlan, target: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Character
            || target.neutralized
            || plan.target.as_ref().is_some_and(|wanted| {
                target.id != wanted.id || target.entry_generation != wanted.generation
            })
            || (plan.spec.effect == AbilityActionSpecEffect::Rotate && target.rotated)
        {
            return Ok(false);
        }
        let Some(compare) = &plan.spec.compare else {
            return Ok(true);
        };
        let reader = self.reader();
        let definition = self.def(target)?;
        let one = |ability: AbilityName| reader.current_ability(target, &definition, ability);
        let value = match compare.target {
            Compared::Highest => {
                let mut highest = f64::NEG_INFINITY;
                for ability in ABILITIES {
                    highest = crate::model::js::max(highest, one(ability)?);
                }
                highest
            }
            Compared::Diplomacy => one(AbilityName::Diplomacy)?,
            Compared::Intrigue => one(AbilityName::Intrigue)?,
            Compared::Military => one(AbilityName::Military)?,
            Compared::Psi => one(AbilityName::Psi)?,
            Compared::Leadership => one(AbilityName::Leadership)?,
        };
        let payer = self.instance(&plan.payer)?;
        Ok((compare.target_positive != Some(true) || value > 0.0)
            && value < reader.current_ability(payer, &*self.def(payer)?, compare.source)?)
    }

    // ts: Engine.collectActionOptions, the granted ability actions
    pub(super) fn ability_action_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for plan in self.ability_action_plans(actor)? {
            if self.ability_action_targets(actor, &plan)?.is_empty() {
                continue;
            }
            let contextual = if self.context.offers_only {
                None
            } else {
                self.pain_action_control_previews(actor, &plan.payer, &plan.id, None, None)?
            };
            let payer = self.instance(&plan.payer)?;
            let effect = match plan.spec.effect {
                AbilityActionSpecEffect::Damage => "deal 1 damage".to_owned(),
                AbilityActionSpecEffect::InspectContingency => "inspect a face-down contingency".to_owned(),
                AbilityActionSpecEffect::InspectHandEventTop => format!(
                    "apply {} influence to inspect another hand",
                    plan.spec.influence_cost.map_or(0.0, |cost| cost.0)
                        + self.host_rotate_influence_cost(payer)?
                ),
                AbilityActionSpecEffect::Rotate => "rotate a character".to_owned(),
            };
            let target = match &plan.target {
                Some(target) => format!(" to {}", self.def(self.instance(&target.id)?)?.name),
                None => String::new(),
            };
            let tail = if let Some(source) = &plan.source {
                format!(" ({})", self.def(self.instance(source)?)?.name)
            } else if plan.spec.compare.as_ref().is_some_and(|c| c.target == Compared::Highest) {
                " (lower highest ability)".to_owned()
            } else {
                String::new()
            };
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(format!("ability-permission:{}:{}", plan.id, plan.payer)));
            if let Some(quotes) = contextual {
                option.insert("contextualControl".to_owned(), json!(quotes));
            }
            option.insert("label".to_owned(), json!(format!("Rotate {}: {effect}{target}{tail}.", self.def(payer)?.name)));
            let option = Value::Object(option);
            self.character_action_offer(collected, payer, option, NativeCharacterActionKind::Effect, None)?;
        }
        Ok(())
    }

    fn ability_plan(&self, actor: &str, id: &str, payer: &str) -> EngineResult<AbilityPlan> {
        self.ability_action_plans(actor)?
            .into_iter()
            .find(|plan| plan.id == id && plan.payer == payer)
            .ok_or_else(|| EngineError::Rejected("That granted action is unavailable.".to_owned()))
    }

    // ts: Engine.beginAbilityAction
    pub(super) fn begin_ability_action(&mut self, actor: &str, id: &str, payer_id: &str) -> EngineResult<()> {
        let plan = self.ability_plan(actor, id, payer_id)?;
        let targets = self.ability_action_targets(actor, &plan)?;
        if targets.is_empty() {
            return rejected("No legal target for that action.");
        }
        let contextual = self.pain_action_control_previews(actor, payer_id, id, None, Some(targets.len()))?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for target_id in &targets {
            let target = self.instance(target_id)?;
            let label = if plan.spec.effect == AbilityActionSpecEffect::InspectContingency {
                let on = match target.attached_to.as_deref().filter(|id| !id.is_empty()) {
                    Some(host) => self.def(self.instance(host)?)?.name.clone(),
                    None => self.name(&target.controller_seat),
                };
                format!("Face-down contingency on {on}")
            } else {
                self.def(target)?.name.clone()
            };
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(target_id));
            if let Some(quotes) = &contextual {
                let mine: Vec<&Value> = quotes.iter()
                    .filter(|quote| quote.get("targetRef").and_then(Value::as_str) == Some(target_id.as_str()))
                    .collect();
                option.insert("contextualControl".to_owned(), json!(mine));
            }
            option.insert("label".to_owned(), json!(label));
            options.push(Value::Object(option));
            entries.insert(target_id.clone(), json!(target.entry_generation));
        }
        let question = plan.question_source.clone().or_else(|| plan.source.clone())
            .unwrap_or_else(|| plan.payer.clone());
        let mut resume = Map::from_iter([
            ("flow".to_owned(), json!("ability-permission-target")),
            ("grantId".to_owned(), json!(id)),
            ("payerId".to_owned(), json!(payer_id)),
            ("payerGeneration".to_owned(), json!(self.instance(&plan.payer)?.entry_generation)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        if let Some(source) = &plan.source {
            resume.insert("sourceGeneration".to_owned(), json!(self.instance(source)?.entry_generation));
        }
        let partial = json!({
            "questionSourceId": question, "chooserSeat": actor, "kind": "ability-permission-target",
            "optional": false, "visibility": "public",
            "prompt": "Choose the target for this character's action.",
            "publicPrompt": format!("{} is choosing an action target.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOption, ability-permission-target
    pub(super) fn finish_ability_action_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or("");
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let plan = self
            .ability_action_plans(actor)?
            .into_iter()
            .find(|plan| plan.id == text("grantId") && plan.payer == text("payerId"));
        let stale = "That action source or target entry changed.";
        let Some(plan) = plan else {
            return rejected(stale);
        };
        let source_generation = plan
            .source
            .as_deref()
            .map(|id| self.instance(id).map(|card| card.entry_generation))
            .transpose()?;
        let offered = pending
            .resume
            .get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if Some(self.instance(&plan.payer)?.entry_generation) != number("payerGeneration")
            || source_generation != number("sourceGeneration")
            || self.state.instances.get(option).map(|card| card.entry_generation) != offered
        {
            return rejected(stale);
        }
        self.finish_ability_action(actor, &plan, option)
    }

    // ts: Engine.finishAbilityAction
    fn finish_ability_action(&mut self, actor: &str, plan: &AbilityPlan, target_id: &str) -> EngineResult<()> {
        let permission = plan.source.as_deref().or(plan.question_source.as_deref());
        if let Some(permission) = permission.and_then(|id| self.state.instances.get(id))
            && !self.effect_source_applies(permission, self.instance(&plan.payer)?, Some(actor), &[])?
        {
            return rejected("That permission no longer applies to this character.");
        }
        if !self.ability_action_targets(actor, plan)?.iter().any(|id| id == target_id) {
            return rejected("That ability target is no longer legal.");
        }
        let op: Option<EffectOp> = match plan.spec.effect {
            AbilityActionSpecEffect::Damage => Some(literal(json!({"op": "dealDamage", "amount": 1, "attack": false}))?),
            AbilityActionSpecEffect::Rotate => Some(literal(json!({"op": "rotateTargetIfReady"}))?),
            AbilityActionSpecEffect::InspectContingency | AbilityActionSpecEffect::InspectHandEventTop => None,
        };
        let cost = plan.spec.influence_cost.map_or(0.0, |cost| cost.0);
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.rotate_for_activation(&plan.payer, actor)?;
        let action = self.begin_card_action(&plan.payer, &format!("activate:{}", plan.id))?;
        let previous = self.context.current_source_action_id.replace(action);
        let result = match op {
            Some(op) => self.apply_ops(actor, &plan.payer, &[op], &[target_id.to_owned()]),
            None => {
                let source = plan.source.clone()
                    .ok_or(EngineError::Invariant("a hand inspection without its permission source"))?;
                if plan.spec.effect == AbilityActionSpecEffect::InspectContingency {
                    self.begin_contingency_inspection(actor, &source, target_id)
                } else {
                    self.begin_truth_inspection(actor, &source, target_id)
                }
            }
        };
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}

impl Engine {
    // ts: Engine.controlMeasure's recruitments: the cheapest sponsorship of each hand character
    pub(super) fn control_recruits(&self, actor: &str) -> EngineResult<Vec<Value>> {
        use super::sponsor_costs::Price;
        let seat = faction(&self.state, actor)?;
        let mut out = Vec::new();
        let mut characters = Vec::new();
        for card in self.hand(actor)? {
            if self.def(card)?.primary_type == CardType::Character {
                characters.push(card);
            }
        }
        for card in characters.into_iter().take(8) {
            let definition = self.def(card)?;
            let mut costs = Vec::new();
            for sponsor in self.sponsorship_sponsors(seat, card)? {
                let quote = self.sponsor_instance_cost(seat, card, None, Some(&sponsor.id), 0.0)?;
                if let Price::Cost(price) = quote
                    && self.sponsor_affordable(seat, card, sponsor, Some(quote))?
                {
                    costs.push(self.sponsor_payable(seat, &definition, price)? + self.host_rotate_influence_cost(sponsor)?);
                }
            }
            if let Price::Cost(price) = self.sponsor_instance_cost(seat, card, None, Some("faction"), 0.0)?
                && self.faction_may_sponsor(seat, card)?
                && self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)?
            {
                costs.push(self.sponsor_payable(seat, &definition, price)?);
            }
            let mut row = Map::new();
            row.insert("cardRef".to_owned(), json!(card.id));
            if let Some(cost) = costs.into_iter().reduce(f64::min) {
                row.insert("cost".to_owned(), json!(cost));
            }
            out.push(Value::Object(row));
        }
        Ok(out)
    }

    /// `controlMeasure(actor, true)` with its recruitments.
    fn pain_control_measure(&mut self, actor: &str) -> EngineResult<Value> {
        self.measured_with_recruits(actor, true)
    }

    /// `controlMeasure(actor, attacks)` with its recruitments.
    pub(crate) fn measured_with_recruits(&mut self, actor: &str, attacks: bool) -> EngineResult<Value> {
        let mut measured = self.control_measure(actor, attacks)?;
        let recruits = self.control_recruits(actor)?;
        if let Some(fields) = measured.as_object_mut() {
            fields.insert("recruits".to_owned(), Value::Array(recruits));
        }
        Ok(measured)
    }

    // ts: Engine.contextualControlPreviews, its pain-action mode
    /// `None` is `undefined`; a measured read may be an empty list, as in TypeScript.
    pub(super) fn pain_action_control_previews(
        &self,
        actor: &str,
        payer: &str,
        grant: &str,
        target_id: Option<&str>,
        plan_limit: Option<usize>,
    ) -> EngineResult<Option<Vec<Value>>> {
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if !self.ability_action_plans(actor)?.iter().any(|plan| plan.id == grant && plan.payer == payer && painful(plan)) {
            return Ok(None);
        }
        let mode = ControlMode::PainAction { payer, grant };
        match self.measure_control(actor, payer, &mode, target_id, plan_limit) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other.map(Some),
        }
    }

    // ts: Engine.contextualControlPreviews for Pain and Gestalt played from the hand. The
    // Drakh Entire keeps a named stop.
    pub(crate) fn event_control_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let mode = match id.as_deref() {
            Some("event.pain") => ControlMode::PainEvent,
            Some("event.gestalt") => ControlMode::Gestalt,
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        match self.measure_control(actor, &source.id, &mode, target_id, None) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other.map(Some),
        }
    }

    fn measure_control(
        &self,
        actor: &str,
        source: &str,
        mode: &ControlMode<'_>,
        target_id: Option<&str>,
        plan_limit: Option<usize>,
    ) -> EngineResult<Vec<Value>> {
        let pain = !matches!(mode, ControlMode::Gestalt);
        let mut initial = self.planning_world(actor)?;
        initial.context.planning_actor = None;
        let before = initial.pain_control_measure(actor)?;
        let mut prepared = initial.what_if_world(actor);
        let spent = prepared.paid_influence(actor)?;
        let old: Vec<String> = prepared.state.granted_ability_actions.iter().flatten().map(|grant| grant.id.clone()).collect();
        if matches!(mode, ControlMode::PainEvent) {
            prepared.planned(|prepared| prepared.finish_play(actor, source, None))?;
        }
        if prepared.state.pending.is_some() {
            return Ok(Vec::new());
        }
        // (targetRef, payerRef, grantId)
        let mut plans: Vec<ControlPlan> = Vec::new();
        if pain {
            for plan in prepared.ability_action_plans(actor)? {
                let wanted = match mode {
                    ControlMode::PainAction { payer, grant } => plan.id == *grant && plan.payer == *payer,
                    ControlMode::PainEvent | ControlMode::Gestalt => !old.contains(&plan.id),
                };
                if !painful(&plan) || !wanted {
                    continue;
                }
                let mut targets = Vec::new();
                for id in prepared.ability_action_targets(actor, &plan)? {
                    if target_id.is_some_and(|wanted| wanted != id) {
                        continue;
                    }
                    let own = prepared.instance(&id)?.controller_seat == actor;
                    targets.push((own, id));
                }
                targets.sort_by_key(|(own, _)| *own);
                plans.extend(targets.into_iter().map(|(_, id)| (id, Some(plan.payer.clone()), Some(plan.id.clone()))));
            }
        } else {
            for conflict in &prepared.state.conflicts {
                if conflict.status == crate::model::ConflictStateStatus::Initiated
                    && !conflict.face_down
                    && !conflict.multi_side
                    && target_id.is_none_or(|wanted| wanted == conflict.id)
                    && !prepared.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
                {
                    plans.push((conflict.id.clone(), None, None));
                }
            }
        }
        let list = |value: &Value, key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
        let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        let float = |value: &Value, key: &str| value.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        if pain && plan_limit.is_none() && target_id.is_none() {
            let victory = self.state.manifest.victory_power as f64;
            let mut best: Vec<(Option<String>, ControlPlan, f64)> = Vec::new();
            for plan in &plans {
                let (target, payer_ref, _) = plan;
                let (mut gain, mut lost) = (0.0_f64, 0.0_f64);
                for margin in list(&before, "margins") {
                    let id = text(&margin, "conflictId");
                    let Some(conflict) = initial.state.conflicts.iter().find(|c| Some(&c.id) == id.as_ref()) else {
                        return Err(EngineError::Invariant("contextualControlPreviews: a measured conflict"));
                    };
                    let own = conflict.initiator_seat == actor;
                    let near = list(&before, "features").iter().any(|f| {
                        text(f, "seatId").as_deref() == Some(conflict.initiator_seat.as_str()) && float(f, "power") >= victory - 2.0
                    });
                    if !own && !near {
                        continue;
                    }
                    for person in list(&margin, "people") {
                        let seat = text(&person, "seatId");
                        let role = text(&person, "role");
                        let beneficial = if own {
                            seat.as_deref() != Some(actor) && role.as_deref() == Some("oppose")
                        } else {
                            seat.as_deref() == Some(conflict.initiator_seat.as_str()) && role.as_deref() == Some("support")
                        };
                        let strength = float(&person, "strength");
                        if text(&person, "ref").as_deref() == Some(target.as_str()) {
                            gain = gain.max(if beneficial { strength } else { -strength });
                        }
                        if text(&person, "ref") == *payer_ref && seat.as_deref() == Some(actor) {
                            lost = lost.max(strength);
                        }
                    }
                }
                let saved = list(&before, "threats").iter()
                    .filter(|t| text(t, "attackerRef").as_deref() == Some(target.as_str()) && text(t, "seatId").as_deref() == Some(actor))
                    .map(|t| float(t, "damage") + if t.get("neutralized") == Some(&json!(true)) { 20.0 } else { 0.0 })
                    .fold(0.0_f64, f64::max);
                let payer_card = prepared.instance(payer_ref.as_deref().unwrap_or_default())?;
                let impact = gain + saved - lost - prepared.host_rotate_influence_cost(payer_card)? * 5.0;
                match best.iter_mut().find(|(key, _, _)| key == payer_ref) {
                    Some(entry) if impact > entry.2 => { entry.1 = plan.clone(); entry.2 = impact; }
                    Some(_) => {}
                    None => best.push((payer_ref.clone(), plan.clone(), impact)),
                }
            }
            best.sort_by(|a, b| b.2.total_cmp(&a.2));
            plans = best.into_iter().take(3).map(|(_, plan, _)| plan).collect();
        }
        let mut out = Vec::new();
        let mut visited = 0;
        for (target, payer_ref, grant_id) in plans {
            visited += 1;
            if visited > plan_limit.unwrap_or(12) {
                break;
            }
            let mut q = prepared.what_if_world(actor);
            let chaos = |world: &Engine| -> i64 {
                controlled(&world.state.instances, actor).filter(|c| world.in_play(c)).map(|c| c.chaos).sum()
            };
            let chaos_before = chaos(&q);
            let mut rotations = Vec::new();
            let started = match (&payer_ref, &grant_id) {
                (Some(payer_id), Some(grant)) => {
                    let Some(native) = q.ability_action_plans(actor)?.into_iter().find(|p| p.id == *grant && p.payer == *payer_id) else {
                        continue;
                    };
                    rotations.push(payer_id.clone());
                    q.planned(|q| q.finish_ability_action(actor, &native, &target))
                }
                _ => q.planned(|q| q.finish_play(actor, source, Some(&target))),
            };
            let walked = started.and_then(|()| {
                q.replacement_followup_branches(actor, 3, &mut |settled, followups| {
                    let after = settled.pain_control_measure(actor)?;
                    let seat = faction(&settled.state, actor)?;
                    let mut entry = Map::new();
                    entry.insert("kind".to_owned(), json!(if pain { "pain" } else { "gestalt" }));
                    entry.insert("targetRef".to_owned(), json!(target));
                    if let Some(payer_id) = &payer_ref {
                        entry.insert("payerRef".to_owned(), json!(payer_id));
                    }
                    if let Some(grant) = &grant_id {
                        entry.insert("grantId".to_owned(), json!(grant));
                    }
                    entry.insert("sourceRef".to_owned(), json!(source));
                    entry.insert("paymentIds".to_owned(), json!([]));
                    entry.insert("influenceCost".to_owned(), json!((seat.applied_influence - seat.temporary_influence - spent).max(0)));
                    entry.insert("chaosCost".to_owned(), json!((chaos_before - chaos(settled)).max(0)));
                    entry.insert("rotationRefs".to_owned(), json!(rotations));
                    entry.insert("recurring".to_owned(), json!(false));
                    let next = list(&after, "features");
                    let power: Vec<Value> = list(&before, "features").iter().map(|row| {
                        let now = next.iter().find(|entry| entry.get("seatId") == row.get("seatId"));
                        json!({"seatId": row.get("seatId"), "before": row.get("power"), "after": now.and_then(|n| n.get("power")),
                            "blockedBefore": row.get("blocked"), "blockedAfter": now.and_then(|n| n.get("blocked"))})
                    }).collect();
                    let mut outcome = Map::new();
                    outcome.insert("power".to_owned(), json!(power));
                    if !followups.is_empty() {
                        outcome.insert("followups".to_owned(), json!(followups));
                    }
                    entry.insert("outcome".to_owned(), Value::Object(outcome));
                    for (key, value) in measured_control_delta(&before, &after, &target) {
                        entry.insert(key, value);
                    }
                    let next_recruits = list(&after, "recruits");
                    let recruits: Vec<Value> = list(&before, "recruits").iter().map(|row| {
                        let mut quote = Map::new();
                        quote.insert("cardRef".to_owned(), row.get("cardRef").cloned().unwrap_or(Value::Null));
                        if let Some(cost) = row.get("cost") {
                            quote.insert("beforeCost".to_owned(), cost.clone());
                        }
                        if let Some(cost) = next_recruits.iter().find(|n| n.get("cardRef") == row.get("cardRef")).and_then(|n| n.get("cost")) {
                            quote.insert("afterCost".to_owned(), cost.clone());
                        }
                        Value::Object(quote)
                    }).collect();
                    entry.insert("recruits".to_owned(), json!(recruits));
                    out.push(integral(Value::Object(entry)));
                    Ok(())
                })
            });
            match walked {
                Ok(()) | Err(EngineError::Rejected(_)) => {}
                Err(other) => return Err(other),
            }
        }
        Ok(out)
    }
}

/// A contextual control plan: (targetRef, payerRef, grantId).
type ControlPlan = (String, Option<String>, Option<String>);

/// Which `contextualControlPreviews` walk a quote takes.
enum ControlMode<'a> {
    PainAction { payer: &'a str, grant: &'a str },
    PainEvent,
    Gestalt,
}

/// A Pain grant: rotate a character whose highest ability is lower than the payer's Psi.
fn painful(plan: &AbilityPlan) -> bool {
    plan.spec.effect == AbilityActionSpecEffect::Rotate
        && plan.spec.compare.as_ref().is_some_and(|c| c.target == Compared::Highest)
}
