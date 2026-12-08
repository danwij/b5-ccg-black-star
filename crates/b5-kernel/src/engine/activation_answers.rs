//! The answers to the prompts an activation opens (gameplay spine, milestone 22): the ability
//! choice, the target, the aftermath copies, the kept draw and the damage restore.
//!
//! The ability a prompt resumes is run by `activation_command`, with its field and op lists.

use super::activation_command::StrengthChoice;
use super::{
    Engine,
    action_options::{activated_of, character_activated_choices},
    error::{EngineError, EngineResult},
    zones::{js_string, js_truthy},
};
use crate::model::{
    AbilityName, ActivatedBehavior, CardDefinition, CardInstance, CardType, ConflictState,
    ConflictStateStatus, PendingChoice, PremonitionReplaysResumeStackType, ZoneName,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

/// The prompts this module answers.
const ANSWERED_FLOWS: [&str; 6] = [
    "activate-choice",
    "activate-target",
    "aftermath-copies",
    "location-draw-keep",
    "location-damage-restore",
    "activated-conflict-strength",
];

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `choices.find((choice, index) => (choice.choiceId ?? `choice:${index}`) === key)`
fn choice_for<'a>(choices: &[&'a ActivatedBehavior], key: &str) -> Option<&'a ActivatedBehavior> {
    choices
        .iter()
        .enumerate()
        .find(|(index, choice)| match choice.choice_id.as_deref() {
            Some(id) => id == key,
            None => format!("choice:{index}") == key,
        })
        .map(|(_, choice)| *choice)
}

/// A card reference a prompt stored: `{id, generation, key}`.
struct DrawnRef {
    id: String,
    generation: Option<i64>,
    key: Option<String>,
}

impl Engine {
    pub(super) fn watch_healing_affordable(&self, actor: &str, target: &CardInstance) -> EngineResult<bool> {
        let normal = (target.normal_damage as f64 - self.normal_damage_floor(target)?).max(0.0);
        let points = normal + target.severe_damage as f64;
        let price = self.healing_influence_cost(target,1.0)?;
        Ok(price <= 0.0 || points <= (self.payment_spendable(super::helpers::faction(&self.state,actor)?)? / price)
            .floor().max(0.0))
    }

    pub(super) fn watch_attachments(&self, target: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut choices = Vec::new();
        for entry in self.state.instances.values() {
            if self.in_play(entry) && entry.attached_to.as_deref() == Some(target.id.as_str())
                && matches!(self.def(entry)?.primary_type, CardType::Aftermath | CardType::Enhancement)
            {
                choices.push(entry);
            }
        }
        Ok(choices)
    }

    pub(super) fn prompt_watch_restoration(&mut self, actor: &str, id: &str, target: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        let card = self.instance(target)?;
        let heal = self.watch_healing_affordable(actor,card)?;
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        if heal {
            options.push(json!({"id":"heal","label":"Fully heal"}));
        }
        for attached in self.watch_attachments(card)? {
            let name = &self.def(attached)?.name;
            let id = &attached.id;
            options.push(json!({"id":format!("discard:{id}"),"label":format!("Discard {name}")}));
            if heal {
                options.push(json!({"id":format!("both:{id}"),"label":format!("Fully heal and discard {name}")}));
            }
            entries.insert(id.clone(),json!(attached.entry_generation));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose healing, one attached card to discard, or both.",
            "publicPrompt":format!("{} is choosing the restoration effect.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(json!({
            "flow":"activated-restoration","instanceId":id,"generation":source.entry_generation,
            "targetId":target,"targetGeneration":card.entry_generation,"entries":entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_watch_restoration(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let id = js_string(pending.resume.get("instanceId"))?;
        let target = js_string(pending.resume.get("targetId"))?;
        if !self.entry_is(&id,pending.resume.get("generation"))
            || !self.entry_is(&target,pending.resume.get("targetGeneration"))
        {
            return rejected("That restoration entry changed.");
        }
        if let Some((_,attached)) = selected.split_once(':')
            && !self.entry_is(attached,pending.resume.get("entries").and_then(|entries| entries.get(attached)))
        {
            return rejected("That attachment entry changed.");
        }
        let behavior = self.behavior(self.instance(&id)?)?;
        let ability = behavior.as_deref().filter(|behavior| behavior.id == "conflict.watch-your-back")
            .and_then(|behavior| activated_of(behavior)).filter(|ability| super::activation_options::watch_your_back(ability))
            .ok_or(EngineError::Unsupported("activated-restoration: another ability"))?;
        self.finish_activate_with(actor,&id,Some(&target),ability,None,None,Some(selected))
    }

    pub(super) fn commit_watch_restoration(
        &mut self, actor: &str, id: &str, target: &str, selected: &str,
    ) -> EngineResult<()> {
        let card = self.instance(target)?;
        let (heal, attachment) = match selected {
            "heal" => (true,None),
            _ => match selected.split_once(':') {
                Some(("discard",attachment)) => (false,Some(attachment)),
                Some(("both",attachment)) => (true,Some(attachment)),
                _ => return rejected("Choose a legal restoration effect."),
            },
        };
        if heal && !self.watch_healing_affordable(actor,card)? {
            return rejected("The healing payment is no longer affordable.");
        }
        if let Some(attachment) = attachment
            && !self.watch_attachments(card)?.iter().any(|entry| entry.id == attachment)
        {
            return rejected("That attachment changed.");
        }
        let name = self.def(self.instance(id)?)?.name.clone();
        if self.action_banned(self.instance(id)?,"activate:default")? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        let action = self.begin_card_action(id,"activate:default")?;
        let previous = self.context.current_source_action_id.replace(action);
        let applied = (|| {
            if heal {
                let op = super::helpers::literal(json!({"op":"fullyHealCharacter"}))?;
                self.apply_ops(actor,id,&[op],&[target.to_owned()])?;
            }
            if let Some(attachment) = attachment {
                let op = super::helpers::literal(json!({"op":"discardEnhancementReversibly"}))?;
                self.apply_ops(actor,id,&[op],&[attachment.to_owned()])?;
            }
            self.remove_instance(id,ZoneName::Discard)
        })();
        self.context.current_source_action_id = previous;
        applied?;
        self.log("public",&format!("{} uses {name}'s ability.",self.name(actor)),None)?;
        self.note_chance(actor,true)?;
        if self.state.pending.is_some() {
            self.defer(actor,true,PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor,true)
        }
    }

    pub(super) fn mothership_chaos_holders(&self, actor: &str) -> Vec<&CardInstance> {
        super::helpers::controlled(&self.state.instances, actor)
            .filter(|card| self.in_play(card) && card.chaos > 0).collect()
    }

    pub(super) fn mothership_chaos_cost(
        &self, actor: &str, source: &CardInstance, target: &CardInstance,
    ) -> EngineResult<Option<i64>> {
        let definition = self.def(target)?;
        if self.ongoing_kind(source)? != Some(crate::model::OngoingCardPolicy::Mothership)
            || !self.in_play(target) || definition.primary_type != CardType::Fleet
            || target.controller_seat != actor || !self.loyal_to(target,Some("Drakh"))?
            || definition.undefined_influence_cost == Some(true)
        {
            return Ok(None);
        }
        let Some(cost) = definition.printed_cost else { return Ok(None); };
        let source_definition = self.def(source)?;
        let military = self.reader().current_ability(source,source_definition.as_ref(),AbilityName::Military)?;
        Ok(Some(super::helpers::safe_integer((cost as f64-military).max(0.0),"Mothership Chaos cost")?))
    }

    pub(super) fn prompt_mothership_payment(
        &mut self, actor: &str, id: &str, target: &str, remaining: i64, action: &str,
    ) -> EngineResult<()> {
        let generation = self.instance(id)?.entry_generation;
        let target_generation = self.instance(target)?.entry_generation;
        let turn = self.state.turn;
        if remaining == 0 {
            self.state.ongoing_admissions.get_or_insert_default().push(crate::model::OngoingAdmissions {
                actor:actor.to_owned(),source_id:id.to_owned(),source_generation:generation,
                target_id:target.to_owned(),generation:target_generation,turn,action_id:action.to_owned(),
            });
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        let mut holders = self.mothership_chaos_holders(actor);
        super::sponsor_acolyte::by_id(&mut holders)?;
        for payer in holders {
            let name = &self.def(payer)?.name;
            options.push(json!({"id":payer.id,"label":format!("Discard a Chaos Token from {name}")}));
            entries.insert(payer.id.clone(),json!(payer.entry_generation));
        }
        if options.is_empty() {
            return rejected("There is no legal choice for that ability.");
        }
        let name = self.def(self.instance(id)?)?.name.clone();
        let pending = self.choice(json!({
            "questionSourceId":id,"chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":format!("{name}: choose mothership-cost."),
            "publicPrompt":format!("{} is resolving {name}.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(json!({
            "flow":"ongoing-choice","kind":"mothership-cost","sourceId":id,"generation":generation,
            "turn":turn,"actionId":action,"targetId":target,"targetGeneration":target_generation,
            "remaining":remaining,"entries":entries,
        }))?)?;
        self.prompt(pending);
        Ok(())
    }

    pub(super) fn finish_mothership_payment(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let target_changed = || EngineError::Rejected("That Chaos payment changed.".to_owned());
        let text = |key| pending.resume.get(key).and_then(Value::as_str);
        let integer = |key| pending.resume.get(key).and_then(Value::as_i64);
        let id = text("sourceId").ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if integer("generation") != Some(source.entry_generation) || integer("turn") != Some(self.state.turn)
            || !self.in_play(source) || self.host_text_blanked(source)?
            || self.ongoing_kind(source)? != Some(crate::model::OngoingCardPolicy::Mothership)
        {
            return Err(changed());
        }
        let target = text("targetId").ok_or_else(target_changed)?;
        let fleet = self.state.instances.get(target).ok_or_else(target_changed)?;
        let payer = self.state.instances.get(selected).ok_or_else(target_changed)?;
        if pending.resume.get("entries").and_then(|entries| entries.get(selected))
            .and_then(Value::as_i64) != Some(payer.entry_generation)
        {
            return rejected("That selected entry changed.");
        }
        if fleet.entry_generation != integer("targetGeneration").ok_or_else(target_changed)?
            || !self.in_play(fleet) || fleet.controller_seat != actor || !self.loyal_to(fleet,Some("Drakh"))?
            || !self.mothership_chaos_holders(actor).iter().any(|entry| entry.id == payer.id)
        {
            return Err(target_changed());
        }
        let remaining = integer("remaining").filter(|number| *number > 0).ok_or_else(target_changed)?;
        let action = text("actionId").ok_or_else(target_changed)?;
        self.instance_mut(selected)?.chaos -= 1;
        self.prompt_mothership_payment(actor,id,target,remaining-1,action)?;
        if self.state.pending.is_some() {
            return Ok(());
        }
        self.after_action(actor,true)
    }

    // ts: Engine.galenStored
    fn galen_stored(&self, source: &CardInstance) -> Vec<String> {
        source
            .stored_instance_ids
            .iter()
            .filter(|id| {
                self.state.instances.get(id.as_str()).is_some_and(|card| {
                    card.zone == ZoneName::Outside
                        && card.stored_on_instance_id.as_deref() == Some(source.id.as_str())
                })
            })
            .cloned()
            .collect()
    }

    // ts: Engine.promptGalenBoost
    /// With a conflict, any seat's Galen may boost before scoring; without, the attacked one.
    pub(super) fn prompt_galen_boost(&mut self, conflict_id: Option<&str>) -> EngineResult<bool> {
        let (candidates, history): (Vec<String>, Option<String>) = match conflict_id {
            Some(id) => (
                self.turn_order()
                    .iter()
                    .flat_map(|seat| super::helpers::controlled(&self.state.instances, seat))
                    .map(|card| card.id.clone())
                    .collect(),
                Some(id.to_owned()),
            ),
            None => match &self.state.attack_context {
                Some(context) => (
                    vec![context.target_id.clone()],
                    context.history_id.clone(),
                ),
                None => (Vec::new(), None),
            },
        };
        let history = history.unwrap_or_default();
        for id in candidates {
            let Some(source) = self.state.instances.get(&id) else {
                continue;
            };
            if self.ongoing_kind(source)? != Some(crate::model::OngoingCardPolicy::Galen)
                || !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let stored = self.galen_stored(source).len();
            if stored == 0 {
                continue;
            }
            let key = format!("{id}:{}:{history}", source.entry_generation);
            if self.state.ongoing_galen_offers.iter().flatten().any(|offer| *offer == key) {
                continue;
            }
            let definition = self.def(source)?;
            let mut options = vec![json!({"id":"decline","label":"Keep stored cards"})];
            for (ability, label) in [
                (AbilityName::Diplomacy, "diplomacy"),
                (AbilityName::Intrigue, "intrigue"),
                (AbilityName::Leadership, "leadership"),
                (AbilityName::Psi, "psi"),
                (AbilityName::Military, "military"),
            ] {
                if (ability == AbilityName::Military
                    && definition.printed_abilities.military.is_none())
                    || (ability == AbilityName::Psi
                        && self.reader().pre_damage_ability(source, &definition, ability, &[])? <= 0.0)
                {
                    continue;
                }
                options.push(json!({"id":label,"label":format!(
                    "Discard all {stored} cards for +{} {label}", 2 * stored)}));
            }
            let name = definition.name.clone();
            let controller = source.controller_seat.clone();
            let mut resume = json!({
                "flow":"ongoing-choice","kind":"galen-boost","sourceId":id,
                "generation":source.entry_generation,"turn":self.state.turn,
                "actionId":self.context.current_source_action_id,"attack":conflict_id.is_none(),
            });
            if let (Some(conflict), Some(fields)) = (conflict_id, resume.as_object_mut()) {
                fields.insert("conflictId".to_owned(), json!(conflict));
            }
            self.state.ongoing_galen_offers.get_or_insert_default().push(key);
            let pending = self.choice(json!({
                "questionSourceId":id,"chooserSeat":controller,"kind":"list","optional":false,
                "visibility":"public","prompt":format!("{name}: choose galen-boost."),
                "publicPrompt":format!("{} is resolving {name}.",self.name(&controller)),
                "options":options,"min":1,"max":1,
            }),super::helpers::literal(resume)?)?;
            self.prompt(pending);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishOngoingChoice, galen-boost
    pub(super) fn finish_galen_boost(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        if selected != "decline" {
            let allowed = matches!(selected, "diplomacy" | "intrigue" | "leadership" | "psi" | "military")
                && (selected != "psi"
                    || self.reader().pre_damage_ability(source, &*self.def(source)?, AbilityName::Psi, &[])? > 0.0);
            if !allowed {
                return rejected("Choose an allowed ability.");
            }
            let cards = self.galen_stored(source);
            let amount = 2 * cards.len();
            for card in cards {
                self.move_zone(&card, ZoneName::Discard)?;
                let card = self.instance_mut(&card)?;
                card.face_down = false;
                card.stored_on_instance_id = None;
            }
            self.instance_mut(id)?.stored_instance_ids.clear();
            let op = super::helpers::literal(json!({"op":"continuousAbility","ability":selected,
                "amount":amount,"until":"endOfTurn","requiresExistingPsi":selected == "psi"}))?;
            self.apply_ops(actor, id, &[op], &[id.to_owned()])?;
        }
        if pending.resume.get("attack").and_then(Value::as_bool) != Some(true) {
            return self.resolve_next_conflict();
        }
        // ts: Engine.continuePreAttack
        let context = self
            .state
            .attack_context
            .as_ref()
            .ok_or(EngineError::Invariant("a pre-attack answer without an attack"))?;
        if context.force_half_on_target == Some(true) {
            return Err(EngineError::Unsupported("continuePreAttack: forced half"));
        }
        let attacker = context
            .actor
            .clone()
            .ok_or(EngineError::Invariant("an attack context without an actor"))?;
        let option = context
            .attack_option
            .clone()
            .ok_or(EngineError::Invariant("an attack context without an option"))?;
        self.resume_attack_damage(&attacker, &option)
    }

    pub(super) fn prompt_galen_store(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        let name = self.def(source)?.name.clone();
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for card in self.hand(actor)? {
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        if options.is_empty() {
            return rejected("There is no legal choice for that ability.");
        }
        let pending = self.choice(json!({
            "questionSourceId":id,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"chooser","prompt":format!("{name}: choose store."),
            "publicPrompt":format!("{} is resolving {name}.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(json!({
            "flow":"ongoing-choice","kind":"store","sourceId":id,"generation":source.entry_generation,
            "turn":self.state.turn,"actionId":self.context.current_source_action_id,"entries":entries,
        }))?)?;
        self.prompt(pending);
        Ok(())
    }

    pub(super) fn finish_galen_store(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let target_changed = || EngineError::Rejected("That selected entry changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.state.instances.get(id).ok_or_else(changed)?;
        let turn = self.state.turn;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(turn)
            || !self.in_play(card) || self.host_text_blanked(card)?
            || self.ongoing_kind(card)? != Some(crate::model::OngoingCardPolicy::Galen)
        {
            return Err(changed());
        }
        let target = self.state.instances.get(selected).ok_or_else(target_changed)?;
        if pending.resume.get("entries").and_then(|entries| entries.get(selected))
            .and_then(Value::as_i64) != Some(target.entry_generation)
        {
            return Err(target_changed());
        }
        if card.controller_seat != actor || target.zone != ZoneName::Hand || self.zone_seat(target) != actor
            || card.effect_counters.as_ref().and_then(|counters| counters.get("galenStored")) == Some(&turn)
        {
            return rejected("Choose a current card from your hand.");
        }
        self.move_zone(selected, ZoneName::Outside)?;
        let target = self.instance_mut(selected)?;
        target.face_down = true;
        target.stored_on_instance_id = Some(id.to_owned());
        let card = self.instance_mut(id)?;
        card.stored_instance_ids.push(selected.to_owned());
        card.effect_counters.get_or_insert_default().insert("galenStored".to_owned(),turn)?;
        self.after_action(actor,true)
    }

    /// The shadow probe of these answers: activate the card on the readied board, then answer up
    /// to three activation prompts, starting each list at option `pick`. With `stale`, the source
    /// changes entry before the first answer. Returns the flows answered, or the rejection.
    pub(crate) fn probe_activation_answer(
        &mut self,
        actor: &str,
        source_id: &str,
        pick: usize,
        stale: bool,
    ) -> EngineResult<Vec<String>> {
        self.probe_begin_activate(actor, source_id, true)?;
        if stale {
            self.state
                .instances
                .get_mut(source_id)
                .ok_or(EngineError::Invariant("a probed activation: the source"))?
                .entry_generation += 1;
        }
        let mut answered = Vec::new();
        for _ in 0..3 {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending.flow().filter(|flow| ANSWERED_FLOWS.contains(flow)) else {
                break;
            };
            let flow = flow.to_owned();
            let count = usize::try_from(pending.min)
                .map_err(|_| EngineError::Invariant("a probed activation: the minimum"))?;
            let listed = pending.options.len();
            if listed == 0 || listed < count {
                break;
            }
            let ids: Vec<String> = pending
                .options
                .iter()
                .cycle()
                .skip(pick % listed)
                .take(count)
                .map(|option| option.id.clone())
                .collect();
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), Value::from(ids))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(flow);
        }
        Ok(answered)
    }

    /// `this.state.instances[id]?.entryGeneration` compared with a stored value by `===`.
    fn entry_is(&self, id: &str, expected: Option<&Value>) -> bool {
        let generation = self
            .state
            .instances
            .get(id)
            .map(|card| card.entry_generation);
        match expected {
            // `undefined === undefined`
            None => generation.is_none(),
            Some(value) => generation.is_some_and(|generation| value.as_i64() == Some(generation)),
        }
    }

    // ts: the activate-choice branch of Engine.resolveOptionNative, then beginActivateWithChoice
    pub(crate) fn finish_activation_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        if let Some(expected) = pending.resume.get("sourceGeneration")
            && !self.entry_is(&instance_id, Some(expected))
        {
            return rejected("That ability source changed.");
        }
        let Some(card) = self.state.instances.get(&instance_id) else {
            return rejected("That ability is not available while its text is blanked.");
        };
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available while its text is blanked.");
        }
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activate-choice: a source without behavior",
        ))?;
        let choices = character_activated_choices(behavior);
        let Some(activated) = choice_for(&choices, option).or_else(|| activated_of(behavior))
        else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        self.begin_activate_with_choice(actor, &instance_id, activated)
    }

    // ts: the activate-target branch of Engine.resolveOptionNative, then finishActivate
    pub(crate) fn finish_activation_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let choice_id = match pending.resume.get("choiceId") {
            value if js_truthy(value) => Some(js_string(value)?),
            _ => None,
        };
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        let source_changed = pending
            .resume
            .get("sourceGeneration")
            .is_some_and(|expected| !self.entry_is(&instance_id, Some(expected)));
        let target_changed = pending
            .resume
            .get("targetGenerations")
            .and_then(|generations| generations.get(option))
            .is_some_and(|expected| !self.entry_is(option, Some(expected)));
        if source_changed || target_changed {
            return rejected("That ability choice refers to an earlier card entry.");
        }
        let card = self
            .state
            .instances
            .get(&instance_id)
            .ok_or(EngineError::Unsupported("activate-target: a missing source"))?;
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activate-target: a source without behavior",
        ))?;
        let choices = character_activated_choices(behavior);
        let selected = choice_id
            .as_deref()
            .and_then(|id| choice_for(&choices, id));
        let Some(activated) = selected.or_else(|| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        self.finish_activate(actor, &instance_id, Some(option), &activated, None)
    }

    pub(super) fn finish_silent_majority(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("instanceId"))?;
        let payer_generation = pending.resume.get("entries").and_then(|entries| entries.get(option));
        if pending.resume.get("targetId").is_some_and(Value::is_null) {
            if !self.entry_is(&source, pending.resume.get("generation")) || !self.entry_is(option, payer_generation) {
                return rejected("The additional rotation source changed.");
            }
            let behavior = self.behavior(self.instance(&source)?)?;
            let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "group.heralds-of-the-grey")
                .and_then(|behavior| activated_of(behavior))
                .filter(|ability| super::activation_options::heralds_boost(ability))
                .cloned()
            else { return rejected("That ability is not available."); };
            return self.finish_activate_with(actor, &source, None, &ability, None, None, Some(option));
        }
        let target = js_string(pending.resume.get("targetId"))?;
        if !self.entry_is(&source, pending.resume.get("generation"))
            || !self.entry_is(&target, pending.resume.get("targetGeneration"))
            || !self.entry_is(option, payer_generation)
        {
            return rejected("The additional rotation source changed.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        if let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "character.jacob-redway")
            .and_then(|behavior| activated_of(behavior))
            .filter(|ability| super::activation_options::jacob_version_search(ability))
            .cloned()
        {
            return self.finish_activate_with(actor, &source, Some(&target), &ability, None, None, Some(option));
        }
        let Some(ability) = behavior.as_deref()
            .filter(|behavior| behavior.id == "enhancement.silent-majority")
            .and_then(|behavior| activated_of(behavior))
            .filter(|ability| super::activation_options::silent_majority_activation(ability))
            .cloned()
        else {
            return rejected("That ability is not available.");
        };
        self.finish_activate_with(actor, &source, Some(&target), &ability, None, None, Some(option))
    }

    // ts: the activated-healing-amount branch, for Stephen's exact descriptor.
    pub(super) fn finish_stephen_healing(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("sourceId"))?;
        let target = js_string(pending.resume.get("targetId"))?;
        if !self.entry_is(&source, pending.resume.get("generation"))
            || !self.entry_is(&target, pending.resume.get("targetGeneration"))
        {
            return rejected("That healing entry changed.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "character.stephen-franklin")
            .and_then(|behavior| character_activated_choices(behavior).into_iter().find(|ability| {
                ability.choice_id.as_deref() == pending.resume.get("choiceId").and_then(Value::as_str)
                    && super::activation_options::stephen_healing(ability)
            })).cloned()
        else {
            return Err(EngineError::Unsupported("activated-healing-amount: a different source"));
        };
        let amount = option.parse::<i64>()
            .map_err(|_| EngineError::Rejected("That healing amount is no longer legal.".to_owned()))?;
        self.finish_activate(actor, &source, Some(&target), &ability, Some(amount as f64))
    }

    pub(super) fn finish_hobbs_payment(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("instanceId"))?;
        let target = js_string(pending.resume.get("targetId"))?;
        // A missing target is the source itself, as TypeScript's `?? source`.
        let held = if self.state.instances.contains_key(&target) { target.as_str() } else { source.as_str() };
        if !self.entry_is(&source, pending.resume.get("sourceGeneration"))
            || !self.entry_is(held, pending.resume.get("targetGeneration"))
        {
            return rejected("That payment's source or target has left play.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        let amount = option.parse::<i64>()
            .map_err(|_| EngineError::Rejected("Choose an influence amount.".to_owned()))?;
        if target.is_empty()
            && let Some(ability) = behavior.as_deref().and_then(|behavior| activated_of(behavior))
                .filter(|ability| super::activation_options::variable_ability_gain(ability).is_some()).cloned()
        {
            return self.finish_activate(actor, &source, None, &ability, Some(amount as f64));
        }
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "character.lilian-hobbs")
            .and_then(|behavior| activated_of(behavior)).filter(|ability| super::activation_options::hobbs_variable_healing(ability)).cloned()
        else {
            return Err(EngineError::Unsupported("variable-influence: a different activation"));
        };
        self.finish_activate(actor, &source, Some(&target), &ability, Some(amount as f64))
    }

    pub(super) fn finish_resupply_recovery(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("sourceId"))?;
        let generation = pending.resume.get("entries").and_then(|entries| entries.get(option));
        if !self.entry_is(&source, pending.resume.get("generation")) || !self.entry_is(option, generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || pending.resume.get("choiceId").and_then(Value::as_str) != Some("recover-support")
        {
            return rejected("Those service recipients are no longer legal.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "group.resupply-network")
            .and_then(|behavior| character_activated_choices(behavior).into_iter()
                .find(|ability| super::activation_options::resupply_recovery(ability)))
            .cloned()
        else {
            return Err(EngineError::Unsupported("activated-service-entries: a different service"));
        };
        self.finish_activate(actor, &source, Some(option), &ability, None)
    }

    pub(super) fn finish_servants_mark_payment(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("sourceId"))?;
        let (holder, _) = option.rsplit_once('|')
            .ok_or_else(|| EngineError::Rejected("Choose offered marks.".to_owned()))?;
        let generation = pending.resume.get("entries").and_then(|entries| entries.get(option));
        if let Some(target) = pending.resume.get("targetId").and_then(Value::as_str)
            && self.state.instances.get(&source).is_some_and(|card| self.behavior(card).is_ok_and(|behavior| {
                behavior.is_some_and(|behavior| behavior.id == "enhancement.master-manipulation")
            }))
        {
            if !self.entry_is(&source,pending.resume.get("generation"))
                || !self.entry_is(target,pending.resume.get("targetGeneration"))
                || !self.entry_is(holder,generation)
                || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            {
                return rejected("That mark payment target changed.");
            }
            let behavior = self.behavior(self.instance(&source)?)?;
            let ability = behavior.as_deref().and_then(|value| activated_of(value))
                .filter(|ability| super::activation_options::master_lost_rotation(ability))
                .ok_or(EngineError::Unsupported("activated-mark-payment: changed source"))?;
            let checkpoint = self.context.command_checkpoint.as_deref().cloned()
                .unwrap_or_else(|| (*self.state).clone());
            let result = self.finish_activate_with(actor,&source,Some(target),ability,None,None,Some(holder));
            if matches!(&result,Err(EngineError::Unsupported(_))) {
                *self.state = checkpoint;
            }
            return result;
        }
        if !self.entry_is(&source, pending.resume.get("generation")) || !self.entry_is(holder, generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || pending.resume.get("targetId").is_some_and(|id| !id.is_null())
        {
            return rejected("That mark payment target changed.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "agenda.servants-of-order")
            .and_then(|behavior| activated_of(behavior))
            .filter(|ability| super::activation_options::servants_mark_search(ability)).cloned()
        else {
            return Err(EngineError::Unsupported("activated-mark-payment: a different source"));
        };
        self.finish_activate(actor, &source, Some(holder), &ability, None)
    }

    // ts: the normal-heal-amount branch of Engine.resolveOptionNative
    pub(super) fn finish_service_restore(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = js_string(pending.resume.get("sourceId"))?;
        let behavior = self.behavior(self.instance(&source_id)?)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| {
            super::action_options::activation_choices(behavior).into_iter().find(|ability| {
                ability.choice_id.as_deref().unwrap_or("")
                    == pending.resume.get("choiceId").and_then(Value::as_str).unwrap_or("")
                    && ability.optional_restore_up_to.is_some()
            })
        }).cloned() else {
            return rejected("That ability changed.");
        };
        let amount = option.parse::<i64>()
            .map_err(|_| EngineError::Rejected("That restoration quantity changed.".to_owned()))?;
        let target = pending.resume.get("targetId").and_then(Value::as_str).map(str::to_owned);
        self.finish_activate(actor, &source_id, target.as_deref(), &ability, Some(amount as f64))
    }

    pub(super) fn finish_purge_mark_activation(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = js_string(pending.resume.get("instanceId"))?;
        let behavior = self.behavior(self.instance(&source_id)?)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| {
            super::action_options::activation_choices(behavior).into_iter().find(|ability| {
                ability.choice_id.as_deref().unwrap_or("")
                    == pending.resume.get("choiceId").and_then(Value::as_str).unwrap_or("")
                    && ability.rotate_target_and_purge_mark == Some(true)
            })
        }).cloned() else {
            return rejected("That ability changed.");
        };
        let target = js_string(pending.resume.get("targetId"))?;
        self.finish_activate_with(actor, &source_id, Some(&target), &ability, None, None, Some(option))
    }

    pub(super) fn finish_activation_mark_cost(
        &mut self, actor: &str, options: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = js_string(pending.resume.get("sourceId"))?;
        let behavior = self.behavior(self.instance(&source_id)?)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| {
            super::action_options::activation_choices(behavior).into_iter().find(|ability| {
                ability.choice_id.as_deref().unwrap_or("")
                    == pending.resume.get("choiceId").and_then(Value::as_str).unwrap_or("")
                    && super::activation_options::generic_mark_cost(ability).is_some()
            })
        }).cloned() else {
            return rejected("That ability changed.");
        };
        if !self.entry_is(&source_id, pending.resume.get("generation"))
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected("That mark payment target changed.");
        }
        let target = pending.resume.get("targetId").and_then(Value::as_str).map(str::to_owned);
        let mut holders = Vec::new();
        for option in options {
            if pending.resume.get("entries").and_then(|entries| entries.get(option)).is_none() {
                return rejected("Choose offered marks.");
            }
            holders.push(option.split('|').next().unwrap_or_default().to_owned());
        }
        self.finish_activate_with(actor, &source_id, target.as_deref(), &ability, None, None, Some(&holders.join(",")))
    }

    /// Whether a mark payment is for a `purgeFactionMarkCost`, not a card's own search cost.
    pub(super) fn activation_has_mark_cost(&self, pending: &PendingChoice) -> EngineResult<bool> {
        let Some(source) = pending.resume.get("sourceId").and_then(Value::as_str) else {
            return Ok(false);
        };
        Ok(self.behavior(self.instance(source)?)?.is_some_and(|behavior| {
            super::action_options::activation_choices(&behavior)
                .into_iter()
                .any(|ability| super::activation_options::generic_mark_cost(ability).is_some())
        }))
    }

    pub(super) fn activation_selects_ready(&self, pending: &PendingChoice) -> EngineResult<bool> {
        let Some(source) = pending.resume.get("sourceId").and_then(Value::as_str) else {
            return Ok(false);
        };
        Ok(self.behavior(self.instance(source)?)?.is_some_and(|behavior| {
            super::action_options::activation_choices(&behavior).into_iter().any(|ability| {
                ability.ready_character_selection.is_some()
                    && ability.choice_id.as_deref().unwrap_or("")
                        == pending.resume.get("choiceId").and_then(Value::as_str).unwrap_or("")
            })
        }))
    }

    pub(super) fn finish_group_ready_selection(
        &mut self, actor: &str, options: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = js_string(pending.resume.get("sourceId"))?;
        if !self.entry_is(&source_id, pending.resume.get("generation"))
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected("Those service recipients are no longer legal.");
        }
        for option in options {
            let offered = pending.resume.get("entries").and_then(|entries| entries.get(option));
            if offered.is_none() || !self.entry_is(option, offered) {
                return rejected("Those service recipients are no longer legal.");
            }
        }
        let behavior = self.behavior(self.instance(&source_id)?)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| {
            super::action_options::activation_choices(behavior).into_iter()
                .find(|ability| ability.ready_character_selection.is_some())
        }).cloned() else {
            return rejected("That ability changed.");
        };
        self.finish_activate_with(actor, &source_id, None, &ability, None, None, Some(&options.join(",")))
    }

    pub(super) fn finish_matheson_healing(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = js_string(pending.resume.get("sourceId"))?;
        let target = js_string(pending.resume.get("targetId"))?;
        if !self.entry_is(&source, pending.resume.get("sourceGeneration"))
            || !self.entry_is(&target, pending.resume.get("targetGeneration"))
        {
            return rejected("That healing entry changed.");
        }
        let behavior = self.behavior(self.instance(&source)?)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "character.john-matheson")
            .and_then(|behavior| character_activated_choices(behavior).into_iter().find(|ability| {
                ability.choice_id.as_deref() == pending.resume.get("choiceId").and_then(Value::as_str)
                    && super::activation_options::matheson_healing(ability)
            })).cloned()
        else {
            return rejected("That healing ability changed.");
        };
        let amount = option.parse::<i64>()
            .map_err(|_| EngineError::Rejected("That healing amount is no longer legal.".to_owned()))?;
        self.finish_activate(actor, &source, Some(&target), &ability, Some(amount as f64))
    }

    fn brakiri_abilities(
        &self, definition: &CardDefinition, conflict: &ConflictState,
    ) -> EngineResult<Vec<AbilityName>> {
        let mut abilities = Vec::new();
        for ability in super::participation::ability_named(&conflict.r#type).into_iter()
            .chain(conflict.alternate_participation_abilities.iter().copied())
            .chain(self.opposition_abilities(conflict)?)
        {
            if matches!(ability, AbilityName::Diplomacy | AbilityName::Intrigue | AbilityName::Psi | AbilityName::Leadership)
                && definition.printed_abilities.get(ability).unwrap_or(0) > 0
                && !abilities.contains(&ability)
            {
                abilities.push(ability);
            }
        }
        Ok(abilities)
    }

    pub(super) fn brakiri_hand_candidates(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character || definition.printed_race.as_deref() != Some("Non-Aligned") {
                continue;
            }
            let mut in_play = false;
            if let Some(personality) = definition.personality_key.as_ref() {
                for other in self.state.instances.values() {
                    if other.id != card.id && self.in_play(other) {
                        let other_def = self.def(other)?;
                        if other_def.primary_type == CardType::Character
                            && other_def.personality_key.as_ref() == Some(personality)
                        {
                            in_play = true;
                            break;
                        }
                    }
                }
            }
            if in_play {
                continue;
            }
            if !self.brakiri_conflicts(&definition)?.is_empty() {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    fn brakiri_conflicts(&self, definition: &CardDefinition) -> EngineResult<Vec<&ConflictState>> {
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Initiated
                && !self.brakiri_abilities(definition, conflict)?.is_empty()
            {
                if conflict.multi_side {
                    return Err(EngineError::Unsupported("Brakiri Priest: a multilateral side"));
                }
                conflicts.push(conflict);
            }
        }
        Ok(conflicts)
    }

    pub(super) fn begin_brakiri_activation(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        let cards = self.brakiri_hand_candidates(actor)?;
        if cards.is_empty() {
            return rejected("No Non-Aligned character card can be discarded.");
        }
        let mut entries = serde_json::Map::new();
        let mut options = Vec::new();
        for card in cards {
            entries.insert(card.id.clone(), json!(card.entry_generation));
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"Discard a Non-Aligned character card.","publicPrompt":format!("{} is discarding a character card.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(json!({
            "flow":"brakiri-card","instanceId":id,"sourceGeneration":source.entry_generation,"entries":entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_brakiri_activation(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let flow = pending.flow();
        let resume = &pending.resume;
        let source = js_string(resume.get("instanceId"))?;
        let card = self.instance(&source)?;
        if !self.entry_is(&source, resume.get("sourceGeneration")) || card.controller_seat != actor
            || !self.in_play(card) || card.rotated || card.neutralized
            || !self.behavior(card)?.is_some_and(|behavior| behavior.id == "character.brakiri-priest")
        {
            return rejected("Brakiri Priest can no longer act.");
        }
        let source_generation = card.entry_generation;
        let first = flow == Some("brakiri-card");
        let discarded = if first { option.to_owned() } else { js_string(resume.get("discardedId"))? };
        let printed = self.instance(&discarded)?;
        let reference = if first { resume.get("entries").and_then(|entries| entries.get(&discarded)) }
            else { resume.get("discardedGeneration") };
        if !self.entry_is(&discarded, reference) || printed.zone != ZoneName::Hand
            || (first && !self.brakiri_hand_candidates(actor)?.iter().any(|entry| entry.id == discarded))
        {
            return rejected("That character card changed.");
        }
        let generation = printed.entry_generation;
        let definition = self.def(printed)?;
        let mut options = Vec::new();
        let mut next = serde_json::Map::new();
        next.insert("instanceId".to_owned(), json!(source));
        next.insert("sourceGeneration".to_owned(), json!(source_generation));
        next.insert("discardedId".to_owned(), json!(discarded));
        next.insert("discardedGeneration".to_owned(), json!(generation));
        let (next_flow, prompt, activity) = if first {
            for conflict in self.brakiri_conflicts(&definition)? {
                options.push(json!({"id":conflict.id,"label":self.conflict_title(conflict,actor)?}));
            }
            ("brakiri-conflict","Choose the conflict that receives the printed ability.","a conflict")
        } else {
            let conflict_id = if flow == Some("brakiri-conflict") { option.to_owned() }
                else { js_string(resume.get("conflictId"))? };
            let conflict = self.conflict(&conflict_id)?;
            if conflict.multi_side {
                return Err(EngineError::Unsupported("Brakiri Priest: a multilateral side"));
            }
            let abilities = self.brakiri_abilities(&definition, conflict)?;
            if abilities.is_empty() {
                return rejected("That Brakiri Priest choice changed.");
            }
            next.insert("conflictId".to_owned(), json!(conflict_id));
            if flow == Some("brakiri-conflict") {
                for ability in abilities {
                    let name = super::sponsor_costs::js_name(&ability)
                        .ok_or(EngineError::Invariant("a Brakiri printed ability"))?;
                    let mut chars = name.chars();
                    let lead = chars.next().ok_or(EngineError::Invariant("an empty Brakiri ability"))?;
                    options.push(json!({
                        "id":name,
                        "label":format!("{}{} ({})",lead.to_ascii_uppercase(),chars.as_str(),definition.printed_abilities.get(ability).unwrap_or(0)),
                    }));
                }
                ("brakiri-ability","Choose a printed ability the discarded character could have used.","a printed ability")
            } else {
                let key = if flow == Some("brakiri-ability") { option.to_owned() } else { js_string(resume.get("ability"))? };
                let ability = super::participation::ability_named(&key)
                    .filter(|ability| abilities.contains(ability))
                    .ok_or_else(|| EngineError::Rejected("That ability could not have been used.".to_owned()))?;
                if flow == Some("brakiri-role") {
                    let (role, side) = match option {
                        "support" => ("support", Some(conflict.initiator_seat.clone())),
                        "oppose" => ("oppose", None),
                        _ => return rejected("Choose support or opposition."),
                    };
                    let amount = definition.printed_abilities.get(ability).unwrap_or(0);
                    self.rotate_for_activation(&source, actor)?;
                    let action = self.begin_card_action(&source, "activate:default")?;
                    let previous = self.context.current_source_action_id.replace(action);
                    let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
                    let applied = (|| {
                        self.move_zone(&discarded, ZoneName::Discard)?;
                        let card = self.instance_mut(&discarded)?;
                        card.face_down = false;
                        card.controller_seat.clone_from(&card.owner_seat);
                        let generation = card.entry_generation;
                        self.record_benefit(json!({
                            "kind":"handDiscard","seatId":actor,"amount":1,"targetInstanceId":discarded,
                            "targetEntryGeneration":generation,"conflictId":conflict_id,
                        }))?;
                        let mut op = json!({"op":"conflictStrength","role":role,"amount":amount});
                        if let Some(side) = side
                            && let Some(fields) = op.as_object_mut()
                        {
                            fields.insert("sideSeat".to_owned(),json!(side));
                        }
                        self.apply_ops(actor, &source, &[super::helpers::literal(op)?], &[conflict_id])
                    })();
                    self.context.recording_event_effects = recording;
                    self.context.current_source_action_id = previous;
                    applied?;
                    self.note_chance(actor,true)?;
                    return self.after_action(actor,true);
                }
                next.insert("ability".to_owned(), json!(ability));
                for (id, label) in self.event_strength_options(actor, conflict, false)? {
                    options.push(json!({"id":if id.starts_with("support:") { "support" } else { &id },
                        "label":label,"conflictId":conflict_id}));
                }
                ("brakiri-role","Choose support or opposition.","a side")
            }
        };
        next.insert("flow".to_owned(), json!(next_flow));
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":prompt,"publicPrompt":format!("{} is choosing {activity}.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(Value::Object(next))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the activated-conflict-strength branch of Engine.resolveOptionNative
    pub(crate) fn finish_conflict_strength(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That activation source changed.";
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        if !self.entry_is(&instance_id, pending.resume.get("generation")) {
            return rejected(CHANGED);
        }
        let Some(source) = self.state.instances.get(&instance_id) else {
            return rejected(CHANGED);
        };
        // `role:amount`, or `support:seat:amount`.
        let (role, rest) = option
            .split_once(':')
            .ok_or(EngineError::Unsupported("activated-conflict-strength: a role"))?;
        let (side, paid) = rest.rsplit_once(':').unwrap_or(("", rest));
        let choice = StrengthChoice {
            paid: paid
                .parse::<f64>()
                .map_err(|_| EngineError::Unsupported("activated-conflict-strength: an amount"))?,
            role: role.to_owned(),
            side_seat: (role == "support").then(|| side.to_owned()),
        };
        let behavior = self.behavior(source)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activated-conflict-strength: a source without behavior",
        ))?;
        let wanted = pending.resume.get("choiceId").and_then(Value::as_str);
        let selected = character_activated_choices(behavior)
            .into_iter()
            .find(|choice| choice.choice_id.as_deref() == wanted);
        let Some(activated) = selected.or_else(|| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        let conflict_id = js_string(pending.resume.get("conflictId"))?;
        self.finish_activate_with(
            actor,
            &instance_id,
            Some(&conflict_id),
            &activated,
            None,
            Some(&choice),
            None,
        )
    }

    // ts: the activate-group-support-side branch of Engine.resolveOptionNative
    pub(crate) fn finish_group_support_side(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        if !self.entry_is(&instance_id, pending.resume.get("generation")) {
            return rejected("That ability source changed.");
        }
        let Some(source) = self.state.instances.get(&instance_id) else {
            return rejected("That ability source changed.");
        };
        let behavior = self.behavior(source)?;
        let wanted = pending.resume.get("choiceId").and_then(Value::as_str);
        let activated = behavior.as_deref().and_then(|behavior| {
            character_activated_choices(behavior).into_iter()
                .find(|choice| choice.choice_id.as_deref() == wanted)
                .or_else(|| activated_of(behavior))
                .cloned()
        });
        let Some(activated) = activated else {
            return rejected("That ability changed.");
        };
        let target = js_string(pending.resume.get("targetId"))?;
        let choice = StrengthChoice { paid: 0.0, role: "support".to_owned(), side_seat: Some(option.to_owned()) };
        self.finish_activate_with(actor, &instance_id, Some(&target), &activated, None, Some(&choice), None)
    }

    // ts: the location-damage-restore branch of Engine.resolveOptionNative
    pub(crate) fn finish_damage_restore(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That location entry changed.";
        let source_id = js_string(pending.resume.get("sourceId"))?;
        let Some(source) = self.state.instances.get(&source_id) else {
            return rejected(CHANGED);
        };
        if !self.entry_is(&source_id, pending.resume.get("generation"))
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected(CHANGED);
        }
        // finishActivate without a preselected ability: `activatedOf(behavior)`.
        let behavior = self.behavior(source)?;
        let Some(activated) = behavior.as_deref().and_then(|behavior| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        // The listed options are the decimal amounts.
        let amount = option
            .parse::<f64>()
            .map_err(|_| EngineError::Unsupported("location-damage-restore: an amount"))?;
        self.finish_activate(actor, &source_id, None, &activated, Some(amount))
    }

    // ts: the aftermath-copies branch of Engine.resolveOptionNative
    pub(crate) fn finish_aftermath_copies(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "Those aftermath copies changed.";
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        let Some(source) = self.state.instances.get(&instance_id) else {
            return rejected(CHANGED);
        };
        let behavior = self.behavior(source)?;
        let ability = behavior
            .as_deref()
            .and_then(|behavior| behavior.aftermath.as_ref())
            .and_then(|aftermath| aftermath.activated.as_ref());
        let Some(ability) = ability else {
            return rejected(CHANGED);
        };
        let count = ability.discard_matching_aftermaths.map_or(0.0, |n| n.0);
        // A safe set size converts to f64 exactly.
        let chosen = option_ids.iter().collect::<BTreeSet<_>>().len() as f64;
        if !crate::model::js::truthy_number(count)
            || !self.entry_is(&instance_id, pending.resume.get("generation"))
            || source.controller_seat != actor
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || source.neutralized
            || chosen != count
        {
            return rejected(CHANGED);
        }
        // ts: Engine.aftermathCopyCandidates
        let identity = self.def(source)?.identity_key.clone();
        let generations = pending.resume.get("generations");
        for id in option_ids {
            let Some(copy) = self.state.instances.get(id) else {
                return rejected(CHANGED);
            };
            let definition = self.def(copy)?;
            let candidate = copy.uncontrolled_global != Some(true)
                && copy.controller_seat == actor
                && self.in_play(copy)
                && definition.primary_type == CardType::Aftermath
                && definition.identity_key == identity;
            let expected = generations.and_then(|generations| generations.get(id));
            if !candidate || !self.entry_is(id, expected) {
                return rejected(CHANGED);
            }
        }
        let mut unblanked = false;
        for id in option_ids {
            let copy = self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("an aftermath copy"))?;
            if !self.host_text_blanked(copy)? {
                unblanked = true;
                break;
            }
        }
        if !unblanked {
            return rejected(CHANGED);
        }
        if source.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(source, "activate:default")?
        {
            return rejected("That aftermath cannot act.");
        }
        super::activation_command::command_ops(ability)?;
        let ops = ability.ops.clone();
        let action_id = self.begin_card_action(&instance_id, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action_id);
        let applied = self.discard_aftermath_copies(actor, &instance_id, option_ids, &ops);
        self.context.current_source_action_id = previous;
        applied?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    /// The effects inside the aftermath's card action.
    fn discard_aftermath_copies(
        &mut self,
        actor: &str,
        source_id: &str,
        option_ids: &[String],
        ops: &[crate::model::EffectOp],
    ) -> EngineResult<()> {
        self.with_discard_batch(|engine| {
            for id in option_ids {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        self.apply_ops(actor, source_id, ops, &[])
    }

    // ts: the location-draw-keep branch of Engine.resolveOptionNative
    pub(crate) fn finish_draw_keep(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn) {
            return rejected("That drawn-card choice expired.");
        }
        let drawn: Vec<DrawnRef> = pending
            .resume
            .get("drawn")
            .and_then(Value::as_array)
            .ok_or(EngineError::Unsupported("location-draw-keep: no drawn list"))?
            .iter()
            .map(|entry| {
                Ok(DrawnRef {
                    id: js_string(entry.get("id"))?,
                    generation: entry.get("generation").and_then(Value::as_i64),
                    key: entry
                        .get("key")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                })
            })
            .collect::<EngineResult<_>>()?;
        // The stored entry is still in a hand, under the same entry and secret key.
        let held = |engine: &Engine, drawn: &DrawnRef| {
            engine.state.instances.get(&drawn.id).is_some_and(|card| {
                Some(card.entry_generation) == drawn.generation
                    && Some(card.secret_key.as_str()) == drawn.key.as_deref()
                    && card.zone == ZoneName::Hand
            })
        };
        for id in option_ids {
            let owned = drawn.iter().any(|entry| {
                &entry.id == id
                    && held(self, entry)
                    && self
                        .state
                        .instances
                        .get(id)
                        .is_some_and(|card| card.owner_seat == actor)
            });
            if !owned {
                return rejected("Choose a card from that draw.");
            }
        }
        let returned: Vec<String> = drawn
            .iter()
            .filter(|entry| !option_ids.contains(&entry.id) && held(self, entry))
            .map(|entry| entry.id.clone())
            .collect();
        for id in &returned {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(id)
                .ok_or(EngineError::Invariant("a returned card"))?;
            card.face_down = true;
            card.secret_key = format!("deck-return-{actor}-{serial}");
        }
        let mut order = returned.clone();
        order.extend(
            self.state
                .deck_order
                .get(actor)
                .ok_or(EngineError::Invariant("a returned card: the deck order"))?
                .iter()
                .cloned(),
        );
        self.set_deck_order(actor, order)?;
        let mut positions = Vec::new();
        for (position, id) in returned.iter().enumerate() {
            let card = self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("a returned card"))?;
            let position = super::helpers::length_i64(position, "a deck position")?;
            positions.push((position, card.definition_id.clone()));
        }
        self.remember_deck_positions(actor, actor, &positions)
    }
}
