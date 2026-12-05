//! Granted and hosted character actions that rotate their payer.

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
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

    // The Pain follow-up previews are not translated.
    fn ability_preview_guard(&self, plan: &AbilityPlan) -> EngineResult<()> {
        if plan.spec.effect == AbilityActionSpecEffect::Rotate
            && plan.spec.compare.as_ref().is_some_and(|c| c.target == Compared::Highest)
            && self.public_development_quote_safe()
        {
            return Err(EngineError::Unsupported("contextualControlPreviews: pain action"));
        }
        Ok(())
    }

    // ts: Engine.collectActionOptions, the granted ability actions
    pub(super) fn ability_action_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for plan in self.ability_action_plans(actor)? {
            if self.ability_action_targets(actor, &plan)?.is_empty() {
                continue;
            }
            self.ability_preview_guard(&plan)?;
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
            let option = json!({
                "id": format!("ability-permission:{}:{}", plan.id, plan.payer),
                "label": format!("Rotate {}: {effect}{target}{tail}.", self.def(payer)?.name),
            });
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
        self.ability_preview_guard(&plan)?;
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
            options.push(json!({"id": target_id, "label": label}));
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
        let op: EffectOp = literal(match plan.spec.effect {
            AbilityActionSpecEffect::Damage => json!({"op": "dealDamage", "amount": 1, "attack": false}),
            AbilityActionSpecEffect::Rotate => json!({"op": "rotateTargetIfReady"}),
            AbilityActionSpecEffect::InspectContingency => {
                return Err(EngineError::Unsupported("finishAbilityAction: a contingency inspection"));
            }
            AbilityActionSpecEffect::InspectHandEventTop => {
                return Err(EngineError::Unsupported("finishAbilityAction: a hand inspection"));
            }
        })?;
        let cost = plan.spec.influence_cost.map_or(0.0, |cost| cost.0);
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.rotate_for_activation(&plan.payer, actor)?;
        let action = self.begin_card_action(&plan.payer, &format!("activate:{}", plan.id))?;
        let previous = self.context.current_source_action_id.replace(action);
        let result = self.apply_ops(actor, &plan.payer, &[op], &[target_id.to_owned()]);
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
