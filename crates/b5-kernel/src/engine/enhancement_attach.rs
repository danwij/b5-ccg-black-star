//! The enhancement host choice of a sponsorship and the attachment that follows the entry
//! (gameplay spine milestone 28).
//!
//! Attachments with their own sub-prompts or card-specific entry effects are `Unsupported`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    sponsor_costs::{Price, js_name},
};
use crate::model::{
    AbilityName, CardInstanceSeasonsExclusions, ConflictStateStatus, IdGeneration,
    ImmediateActionBurst, JsNumber, ZoneName, CardInstanceHostAbilitySelection, CardType, ContinuityCardPolicy, EnhancementBehaviorAttachmentPolicy,
    OngoingCardPolicy, PendingChoice, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn yes(value: Option<bool>) -> bool {
    value == Some(true)
}

/// `/weapon/i`
fn names_weapon(name: &str) -> bool {
    name.to_ascii_lowercase().contains("weapon")
}

impl Engine {
    // ts: Engine.beginAttachmentAction
    pub(super) fn begin_quarantine_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':');
        let id = parts.next().unwrap_or_default();
        let generation = parts.next().and_then(|value| value.parse::<i64>().ok());
        let Some(source) = self
            .state
            .instances
            .get(id)
            .filter(|card| Some(card.entry_generation) == generation)
        else {
            return rejected("That enhancement action is unavailable.");
        };
        let Some(kind) = self.attachment_action_kind(source)? else {
            return rejected("That enhancement action is unavailable.");
        };
        if !self.attachment_action_legal(actor, source, kind)? {
            return rejected("That enhancement action is unavailable.");
        }
        let host = source
            .attached_to
            .as_deref()
            .and_then(|id| self.state.instances.get(id));
        if kind == EnhancementBehaviorAttachmentPolicy::Knowledge {
            let (Some(host), source_id) = (host, source.id.clone()) else {
                return rejected("That enhancement action is unavailable.");
            };
            let blocked = literal(json!({ "id": host.id, "generation": host.entry_generation }))?;
            let host_id = host.id.clone();
            return self.knowledge_action(actor, &source_id, &host_id, blocked);
        }
        let quarantine = kind == EnhancementBehaviorAttachmentPolicy::Quarantine;
        let mut options = Vec::new();
        let mut entries = Map::new();
        if quarantine {
            let Some(host) = host else {
                return rejected("That enhancement action is unavailable.");
            };
            for target in self.state.instances.values() {
                if target.id != host.id && self.enhancement_attachment_legal(source, target)? {
                    options.push(json!({ "id": target.id, "label": self.def(target)?.name }));
                    entries.insert(target.id.clone(), json!(target.entry_generation));
                }
            }
        } else {
            for conflict in &self.state.conflicts {
                if conflict.status == ConflictStateStatus::Initiated {
                    options.push(json!({ "id": conflict.id, "label": self.conflict_title(conflict, actor)? }));
                    entries.insert(conflict.id.clone(), json!(0));
                }
            }
        }
        let max = if quarantine { 1 } else { options.len() };
        let partial = json!({
            "questionSourceId": source.id,
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "public",
            "prompt": if quarantine {
                "Choose a new supporting character or fleet for Quarantine."
            } else {
                "Choose any conflicts that will ignore this enhancement's opposition."
            },
            "publicPrompt": format!("{} is choosing enhancement targets.", self.name(actor)),
            "options": options,
            "min": i32::from(quarantine),
            "max": max,
        });
        let mut resume = Map::from_iter([
            ("flow".to_owned(), json!("attachment-action")),
            ("sourceId".to_owned(), json!(source.id)),
            ("generation".to_owned(), json!(source.entry_generation)),
            ("kind".to_owned(), json!(if quarantine { "quarantine" } else { "seasons" })),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        if let Some(host) = host {
            resume.insert("hostId".to_owned(), json!(host.id));
            resume.insert("hostGeneration".to_owned(), json!(host.entry_generation));
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.beginAttachmentAction, the Knowledge branch
    fn knowledge_action(
        &mut self,
        actor: &str,
        source: &str,
        host: &str,
        blocked: IdGeneration,
    ) -> EngineResult<()> {
        self.rotate_for_cost(host, actor)?;
        self.begin_card_action(host, "knowledge")?;
        self.remove_instance(source, ZoneName::Discard)?;
        if self.in_play(self.instance(source)?) {
            return rejected("The enhancement could not be discarded.");
        }
        if let Some(burst) = &mut self.state.immediate_action_burst {
            burst.remaining += 2;
            burst.blocked.push(blocked);
        } else {
            self.state.immediate_action_burst = Some(ImmediateActionBurst {
                actor: actor.to_owned(),
                remaining: 2,
                fresh: Some(true),
                blocked: vec![blocked],
            });
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishAttachmentAction
    pub(super) fn finish_quarantine_action(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let generation = resume.get("generation").and_then(Value::as_i64);
        let source = resume
            .get("sourceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| Some(card.entry_generation) == generation);
        let Some(source) = source else {
            return rejected("That enhancement action changed.");
        };
        let Some(kind) = self.attachment_action_kind(source)? else {
            return rejected("That enhancement action changed.");
        };
        if !self.attachment_action_legal(actor, source, kind)? {
            return rejected("That enhancement action changed.");
        }
        if resume.get("kind").and_then(Value::as_str) != Some("quarantine") {
            let current = |id: &String| {
                resume.get("entries").and_then(|entries| entries.get(id)).is_some()
                    && self.state.conflicts.iter().any(|conflict| {
                        conflict.id == *id && conflict.status == ConflictStateStatus::Initiated
                    })
            };
            if !ids.iter().all(current) {
                return rejected("Choose current conflicts.");
            }
            let source_id = source.id.clone();
            self.rotate_for_cost(&source_id, actor)?;
            self.begin_card_action(&source_id, "attachment-action")?;
            let card = self.instance_mut(&source_id)?;
            let generation = card.entry_generation as f64;
            let exclusions = card.seasons_exclusions.get_or_insert_default();
            exclusions.extend(ids.iter().map(|id| CardInstanceSeasonsExclusions {
                generation: JsNumber(generation),
                conflict_id: id.clone(),
            }));
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let Some((host, cost)) = self.quarantine_action_terms(actor, source)? else {
            return rejected("That enhancement action changed.");
        };
        let [id] = ids else {
            return rejected("That Quarantine destination changed.");
        };
        let Some(target) = self.state.instances.get(id) else {
            return rejected("That Quarantine destination changed.");
        };
        if resume.get("hostId").and_then(Value::as_str) != Some(host.id.as_str())
            || resume.get("hostGeneration").and_then(Value::as_i64) != Some(host.entry_generation)
            || resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64)
                != Some(target.entry_generation)
            || target.id == host.id
            || !self.enhancement_attachment_legal(source, target)?
        {
            return rejected("That Quarantine destination changed.");
        }
        let source_id = source.id.clone();
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(error);
        }
        self.attach_with_mark_gain(&source_id, id)?;
        self.begin_card_action(&source_id, "attachment-action")?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginSponsorWithBudgetQuote, the enhancement host block
    /// Sets the card's sponsorship host from `chosen`, or opens the host choice. Returns whether
    /// it prompted.
    pub(crate) fn sponsorship_host_choice(
        &mut self,
        actor: &str,
        instance_id: &str,
        chosen: Option<&str>,
    ) -> EngineResult<bool> {
        let card = self.instance(instance_id)?;
        let behavior = self.behavior(card)?;
        let Some(effect) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) else {
            return Ok(false);
        };
        let shadow_tech = js_name(&effect.fleet_policy).as_deref() == Some("shadow-tech");
        let recalled = js_name(&effect.response_policy).as_deref() == Some("recalled");
        let named = effect.named_host_sponsor_discount.is_some();
        if !(js_name(&effect.attach_to).as_deref() == Some("character")
            || named
            || shadow_tech
            || recalled)
        {
            return Ok(false);
        }
        let mut hosts = Vec::new();
        for host in self.state.instances.values() {
            if self.enhancement_attachment_legal(card, host)? {
                hosts.push(host);
            }
        }
        if let Some(chosen) = chosen.filter(|id| !id.is_empty()) {
            let Some(host) = hosts.iter().find(|host| host.id == chosen) else {
                return rejected("That enhancement host is no longer legal.");
            };
            let (id, generation) = (host.id.clone(), host.entry_generation);
            let card = self.instance_mut(instance_id)?;
            card.sponsorship_host_id = Some(id);
            card.sponsorship_host_generation = Some(generation);
            return Ok(false);
        }
        let mut discounted = false;
        for host in &hosts {
            discounted |= self.enhancement_host_discount(actor, host)? > 0.0;
        }
        if !(discounted
            || named
            || yes(effect.sponsor_cost_from_host)
            || yes(effect.variable_sponsor_application)
            || shadow_tech
            || recalled)
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        let mut options = Vec::new();
        let mut generations = Map::new();
        let mut costs = Map::new();
        for host in hosts {
            let price = self.sponsor_instance_cost(seat, card, Some(&host.id), None, 0.0)?;
            let Price::Cost(cost) = price else {
                continue;
            };
            if self.payment_spendable(seat)? < cost {
                continue;
            }
            let name = if host.face_down {
                "Face-down card".to_owned()
            } else {
                self.def(host)?.name.clone()
            };
            let mut option = json!({
                "id": host.id,
                "label": format!("{name}: {} influence", js::number_to_string(cost)),
            });
            if !self.context.offers_only
                && let Some(eye) = self.eye_development_previews(actor, card, Some(&host.id), false)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("eyeDevelopment".to_owned(), json!(eye));
            }
            if let Some(quotes) = self.personal_protection_previews(actor, card, Some(&host.id), false)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("protectionChoices".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.support_asset_previews(actor, card, Some(&host.id), false)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("supportAssets".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.attached_mark_previews(actor, card, Some(&host.id), false)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("markDevelopmentChoices".to_owned(), json!(quotes));
            }
            options.push(option);
            generations.insert(host.id.clone(), json!(host.entry_generation));
            costs.insert(host.id.clone(), json!(JsNumber(cost)));
        }
        if options.is_empty() {
            return rejected("No affordable enhancement host.");
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the enhancement target and cost.",
            "publicPrompt": format!("{} is choosing an enhancement target.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("sponsor-enhancement-host"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
        resume.insert("hostGenerations".to_owned(), Value::Object(generations));
        resume.insert("hostCosts".to_owned(), Value::Object(costs));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the `sponsor-enhancement-host` flow
    pub(crate) fn finish_sponsor_host(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        option: &str,
    ) -> EngineResult<()> {
        let source = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        let host = self.state.instances.get(option);
        let legal = match (source, host) {
            (Some(source), Some(host)) => {
                let source_same = resume
                    .get("sourceGeneration")
                    .and_then(Value::as_i64)
                    .is_none_or(|at| source.entry_generation == at);
                let host_same = resume
                    .get("hostGenerations")
                    .and_then(Value::as_object)
                    .is_none_or(|entries| {
                        entries.get(option).and_then(Value::as_i64) == Some(host.entry_generation)
                    });
                let price_same = match resume.get("hostCosts").and_then(Value::as_object) {
                    None => true,
                    Some(costs) => {
                        let seat = faction(&self.state, actor)?;
                        let price = self.sponsor_instance_cost(
                            seat,
                            source,
                            Some(&host.id),
                            None,
                            0.0,
                        )?;
                        match (price, costs.get(option).and_then(Value::as_f64)) {
                            (Price::Cost(cost), Some(quoted)) => cost == quoted,
                            _ => false,
                        }
                    }
                };
                (source_same && host_same && price_same).then(|| source.id.clone())
            }
            _ => None,
        };
        let Some(source) = legal else {
            return rejected("That enhancement, host or quoted price changed.");
        };
        self.begin_sponsor_hosted(actor, &source, None, Some(option))
    }

    // ts: Engine.finishAttachEnhancement
    pub(crate) fn finish_attach_enhancement(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        host_id: &str,
    ) -> EngineResult<()> {
        let instance_id = resume
            .get("instanceId")
            .and_then(Value::as_str)
            // The attach question always writes its own `instanceId`.
            .ok_or(EngineError::Invariant("attach-enhancement: a resume field"))?;
        let changed = |saved: Option<&Value>, id: &str| {
            saved.and_then(Value::as_i64).is_some_and(|at| {
                self.state
                    .instances
                    .get(id)
                    .is_none_or(|card| card.entry_generation != at)
            })
        };
        let targets = resume.get("targetGenerations").and_then(Value::as_object);
        if changed(resume.get("sourceGeneration"), instance_id)
            || changed(targets.and_then(|map| map.get(host_id)), host_id)
        {
            return rejected("That attachment choice refers to an earlier card entry.");
        }
        let open = super::zones::js_truthy(resume.get("openResponses"));
        self.apply_attach_enhancement(actor, instance_id, host_id, open)
    }

    // ts: Engine.promptAttachEnhancement
    pub(crate) fn prompt_attach_to_fleet(
        &mut self,
        actor: &str,
        instance_id: &str,
        open_responses: bool,
    ) -> EngineResult<()> {
        let source = self.instance(instance_id)?;
        let squadron = self
            .behavior(source)?
            .is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| yes(e.squadron)));
        let mut fleets = Vec::new();
        for card in self.state.instances.values() {
            if (self.def(card)?.primary_type == CardType::Fleet
                || squadron && self.fighter_base_host(card)?)
                && self.enhancement_attachment_legal(source, card)?
            {
                fleets.push(card);
            }
        }
        match fleets.as_slice() {
            [] => return rejected("That enhancement needs a fleet to attach to."),
            [only]
                if !(only.controller_seat != actor
                    && self.in_play(only)
                    && !self.host_text_blanked(only)?
                    && self.ongoing_kind(only)? == Some(OngoingCardPolicy::Exodus)) =>
            {
                let only = only.id.clone();
                return self.apply_attach_enhancement(actor, instance_id, &only, open_responses);
            }
            _ => {}
        }
        let mut options = Vec::new();
        for fleet in fleets {
            options.push(json!({ "id": fleet.id, "label": self.def(fleet)?.name }));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "attach-enhancement",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a fleet for this enhancement.",
            "publicPrompt": format!("{} is attaching an enhancement.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("attach-enhancement"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("openResponses".to_owned(), json!(open_responses));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.promptAttachEnhancementToCharacter
    pub(crate) fn prompt_attach_to_host(
        &mut self,
        actor: &str,
        instance_id: &str,
        open_responses: bool,
    ) -> EngineResult<()> {
        let source = self.instance(instance_id)?;
        let attach = self
            .behavior(source)?
            .and_then(|b| b.enhancement.as_ref().and_then(|e| js_name(&e.attach_to)));
        let wanted = attach.as_deref().unwrap_or("character");
        let mut hosts = Vec::new();
        for card in self.state.instances.values() {
            if (wanted == "any-in-play"
                || js_name(&self.def(card)?.primary_type).as_deref() == Some(wanted))
                && self.enhancement_attachment_legal(source, card)?
            {
                hosts.push(card);
            }
        }
        match hosts.as_slice() {
            [] => return rejected("That enhancement needs a matching host to attach to."),
            [only] => {
                let only = only.id.clone();
                return self.apply_attach_enhancement(actor, instance_id, &only, open_responses);
            }
            _ => {}
        }
        let mut options = Vec::new();
        let mut generations = Map::new();
        for host in hosts {
            let label = if host.face_down {
                "Face-down card".to_owned()
            } else {
                self.def(host)?.name.clone()
            };
            let mut option = json!({ "id": host.id, "label": label });
            if !self.context.offers_only
                && let Some(eye) = self.eye_development_previews(actor, source, Some(&host.id), true)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("eyeDevelopment".to_owned(), json!(eye));
            }
            if let Some(quotes) = self.personal_protection_previews(actor, source, Some(&host.id), true)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("protectionChoices".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.support_asset_previews(actor, source, Some(&host.id), true)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("supportAssets".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.attached_mark_previews(actor, source, Some(&host.id), true)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("markDevelopmentChoices".to_owned(), json!(quotes));
            }
            options.push(option);
            generations.insert(host.id.clone(), json!(host.entry_generation));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "attach-enhancement",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a host for this enhancement.",
            "publicPrompt": format!("{} is attaching an enhancement.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("attach-enhancement"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("openResponses".to_owned(), json!(open_responses));
        resume.insert("sourceGeneration".to_owned(), json!(source.entry_generation));
        resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.applyAttachEnhancement, without its sub-prompts
    pub(crate) fn apply_attach_enhancement(
        &mut self,
        actor: &str,
        instance_id: &str,
        host_id: &str,
        open_responses: bool,
    ) -> EngineResult<()> {
        self.apply_attach_with_ability(actor, instance_id, host_id, open_responses, None, None)
    }

    fn apply_attach_with_ability(
        &mut self,
        actor: &str,
        instance_id: &str,
        host_id: &str,
        open_responses: bool,
        chosen: Option<AbilityName>,
        chosen_race: Option<&str>,
    ) -> EngineResult<()> {
        let (Some(card), Some(host)) = (
            self.state.instances.get(instance_id),
            self.state.instances.get(host_id),
        ) else {
            return rejected("That enhancement attachment is not legal.");
        };
        if card.controller_seat != actor || !self.enhancement_attachment_legal(card, host)? {
            return rejected("That enhancement attachment is not legal.");
        }
        let behavior = self.behavior(card)?;
        // A legal attachment has an enhancement behavior.
        let effect = behavior
            .as_ref()
            .and_then(|b| b.enhancement.as_ref())
            .ok_or(EngineError::Invariant("applyAttachEnhancement: the effect"))?;
        let attach = js_name(&effect.attach_to);
        let squadron = yes(effect.squadron);
        let want = attach
            .as_deref()
            .or_else(|| squadron.then_some("fleet"));
        let kind = self.def(host)?.primary_type;
        if want == Some("fleet")
            && kind != CardType::Fleet
            && !(squadron && self.fighter_base_host(host)?)
        {
            return rejected("That enhancement attaches to fleets.");
        }
        if want == Some("location") && kind != CardType::Location {
            return rejected("That enhancement attaches to locations.");
        }
        if want == Some("character") && kind != CardType::Character {
            return rejected("That enhancement attaches to characters.");
        }
        // `enhancementAttachmentLegal` has already judged the host itself.
        if effect.personal_protection.is_some() && card.protected_character.is_none() {
            let mut options = Vec::new();
            let mut generations = Map::new();
            for choice in self.state.instances.values() {
                if self.in_play(choice) && self.def(choice)?.primary_type == CardType::Character {
                    let label = if choice.face_down { "Face-down character".to_owned() } else { self.def(choice)?.name.clone() };
                    options.push(json!({"id": choice.id, "label": label}));
                    generations.insert(choice.id.clone(), json!(choice.entry_generation));
                }
            }
            let resume = literal(json!({
                "flow": "personal-protection", "instanceId": instance_id, "hostId": host_id,
                "sourceGeneration": card.entry_generation, "hostGeneration": host.entry_generation,
                "openResponses": open_responses, "generations": generations,
            }))?;
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the character to protect.",
                "publicPrompt": format!("{} is choosing a protected character.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        if effect.ambassador_race_sponsorship.is_some() {
            let races = self.working_race_choices(card, host)?;
            if let Some(race) = chosen_race {
                if !races.iter().any(|choice| choice == race) {
                    return rejected("That race already has a Working Relationship or is not foreign.");
                }
            } else {
                let options = races.iter().map(|race| json!({"id": race, "label": race})).collect::<Vec<_>>();
                let resume = literal(json!({
                    "flow": "sponsorship-race", "instanceId": instance_id, "hostId": host_id,
                    "sourceGeneration": card.entry_generation, "hostGeneration": host.entry_generation,
                    "openResponses": open_responses,
                }))?;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose a foreign race for this ambassador's sponsorship.",
                    "publicPrompt": format!("{} is choosing a race.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        if yes(effect.exclusive_weapon) {
            for other in self.state.instances.values() {
                if other.id != card.id
                    && other.attached_to.as_deref() == Some(host_id)
                    && !other.neutralized
                    && matches!(
                        other.zone,
                        ZoneName::Support | ZoneName::InnerCircle
                    )
                    && self.def(other)?.bold_traits.iter().any(|name| names_weapon(name))
                {
                    return rejected("May not be used with any other Weapon enhancement.");
                }
            }
        }
        let nonzero = effect.host_chosen_nonzero_ability_bonus.is_some_and(|n| js::truthy_number(n.0));
        let selection = if nonzero {
            let definition = self.def(host)?;
            let mut abilities = Vec::new();
            for ability in super::participation::ABILITIES {
                if self.reader().current_ability(host, &definition, ability)? > 0.0 {
                    abilities.push(ability);
                }
            }
            if let Some(ability) = chosen {
                if !abilities.contains(&ability) {
                    return rejected("Choose a current nonzero ability.");
                }
                Some(CardInstanceHostAbilitySelection { ability, host_generation: host.entry_generation })
            } else {
                let options = abilities.iter().map(|ability| json!({"id": ability, "label": ability}))
                    .collect::<Vec<_>>();
                let resume = literal(json!({
                    "flow": "enhancement-highest-ability", "instanceId": instance_id, "hostId": host_id,
                    "sourceGeneration": card.entry_generation, "hostGeneration": host.entry_generation,
                    "openResponses": open_responses,
                }))?;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose a nonzero ability to gain +2.",
                    "publicPrompt": format!("{} is choosing an enhanced ability.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            }
        } else if effect.host_highest_ability_bonus.is_some_and(|n| js::truthy_number(n.0)) {
            let definition = self.def(host)?;
            let mut values = Vec::new();
            for ability in [AbilityName::Diplomacy, AbilityName::Intrigue, AbilityName::Psi, AbilityName::Leadership] {
                let value = self.reader().current_ability(host, &definition, ability)?;
                if ability != AbilityName::Psi || value > 0.0 {
                    values.push((ability, value));
                }
            }
            let highest = js::max_of(values.iter().map(|(_, value)| *value));
            let choices: Vec<AbilityName> = values.iter().filter(|(_, value)| *value == highest)
                .map(|(ability, _)| *ability).collect();
            if chosen.is_none() && choices.len() > 1 {
                let options: Vec<Value> = choices.iter().map(|ability| json!({"id": ability, "label": ability})).collect();
                let resume = literal(json!({
                    "flow": "enhancement-highest-ability", "instanceId": instance_id, "hostId": host_id,
                    "sourceGeneration": card.entry_generation, "hostGeneration": host.entry_generation,
                    "openResponses": open_responses,
                }))?;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose a tied highest ability to enhance.",
                    "publicPrompt": format!("{} is choosing an ability.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            }
            let Some(ability) = chosen.or_else(|| choices.first().copied()).filter(|ability| choices.contains(ability)) else {
                return rejected("Choose a current highest ability.");
            };
            Some(CardInstanceHostAbilitySelection { ability, host_generation: host.entry_generation })
        } else {
            None
        };
        let mut first_weapon = !self.host_text_blanked(host)?
            && self.behavior(host)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| yes(c.on_first_weapon_gain_strife))
            })
            && self.effective_bold_traits(card)?.iter().any(|name| names_weapon(name));
        if first_weapon {
            for other in self.state.instances.values() {
                if other.attached_to.as_deref() == Some(host_id)
                    && self.in_play(other)
                    && self.def(other)?.primary_type == CardType::Enhancement
                    && self.def(other)?.bold_traits.iter().any(|name| names_weapon(name))
                {
                    first_weapon = false;
                    break;
                }
            }
        }
        let continuity = self.continuity_kind(card)?;
        let league = yes(effect.league_spokesbeing);
        let unrest = effect.host_controller_unrest_on_entry.filter(|amount| js::truthy_number(amount.0));
        let linked = yes(effect.require_linked_location);
        let council = effect.council_host_penalty.is_some();
        let elder = yes(effect.sponsored_elder_loss_choice);
        if let Some(selection) = selection {
            self.instance_mut(instance_id)?.host_ability_selection = Some(Box::new(selection));
        }
        if let Some(race) = chosen_race {
            self.instance_mut(instance_id)?.chosen_sponsorship_race = Some(race.to_owned());
        }
        self.attach_with_mark_gain(instance_id, host_id)?;
        let card = self.instance(instance_id)?;
        let generation = card.entry_generation;
        let counted = |name: &str| {
            card.effect_counters
                .as_ref()
                .and_then(|counters| counters.get(name))
                == Some(&generation)
        };
        let sponsored = js_name(&card.last_entry_method).as_deref() == Some("sponsor");
        let recalled = js_name(&self.response_kind(Some(card))?).as_deref() == Some("recalled")
            && sponsored
            && !counted("recalledEntry");
        let unrest = unrest.filter(|_| !counted("attachmentEntry"));
        let council_entry = open_responses && council && !counted("councilEntry");
        let elder_loss = open_responses && elder && !counted("elderLossEntry");
        let cyborg = open_responses
            && continuity == Some(ContinuityCardPolicy::Cyborg)
            && sponsored
            && !counted("cyborgEntry");
        if recalled {
            self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                .insert("recalledEntry".to_owned(), generation)?;
            self.apply_recalled(instance_id, host_id)?;
        }
        if league {
            self.assign_ambassador(actor, host_id)?;
        }
        if let Some(amount) = unrest {
            self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                .insert("attachmentEntry".to_owned(), generation)?;
            let op = literal(json!({"op": "adjustUnrest", "amount": amount, "who": "target"}))?;
            self.apply_ops(actor, instance_id, &[op], &[host_id.to_owned()])?;
        }
        let global = self.instance(host_id)?.uncontrolled_global;
        self.instance_mut(instance_id)?.uncontrolled_global = global;
        self.refresh_ability_snapshot(instance_id)?;
        if first_weapon {
            let controller = self.instance(host_id)?.controller_seat.clone();
            let op = literal(json!({"op": "addMark", "mark": "strife", "amount": 1}))?;
            self.apply_ops(&controller, instance_id, &[op], &[host_id.to_owned()])?;
        }
        self.reconcile_attached_mark_purges()?;
        let host = self.instance(host_id)?;
        let host_name = if host.face_down {
            "a face-down card".to_owned()
        } else {
            self.def(host)?.name.clone()
        };
        let summary = format!(
            "{} attaches to {host_name}.",
            self.def(self.instance(instance_id)?)?.name
        );
        self.log("public", &summary, None)?;
        if linked {
            return self.prompt_attach_linked_location(actor, instance_id, open_responses);
        }
        if council_entry {
            self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                .insert("councilEntry".to_owned(), generation)?;
            return self.open_council_host_vote(actor, instance_id, host_id);
        }
        if elder_loss {
            self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                .insert("elderLossEntry".to_owned(), generation)?;
            let host_generation = self.instance(host_id)?.entry_generation;
            let resume = literal(json!({
                "flow": "host-tool-elder-loss", "sourceId": instance_id, "generation": generation,
                "hostId": host_id, "hostGeneration": host_generation,
            }))?;
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose which influence loses 1.",
                "publicPrompt": format!("{} chooses a consequence of The Growing Conspiracy.", self.name(actor)),
                "options": [
                    {"id": "babylon", "label": "Babylon 5 loses 1 influence"},
                    {"id": "shadow", "label": "The Shadows lose 1 influence"},
                    {"id": "vorlon", "label": "The Vorlons lose 1 influence"}
                ],
                "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        if cyborg {
            self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                .insert("cyborgEntry".to_owned(), generation)?;
            self.begin_cyborg_reconstruction(actor, instance_id)?;
            if let Some(pending) = self.state.pending.as_mut() {
                pending.resume.insert("openResponses".to_owned(), json!(true))?;
            }
            return Ok(());
        }
        if open_responses {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }

    // ts: Engine.promptAttachLinkedLocation
    fn prompt_attach_linked_location(&mut self, actor: &str, instance_id: &str, open_responses: bool) -> EngineResult<()> {
        let mut locations = Vec::new();
        for card in super::helpers::controlled(&self.state.instances, actor) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Location
            {
                locations.push((card.id.clone(), self.def(card)?.name.clone()));
            }
        }
        match locations.as_slice() {
            [] => return rejected("That enhancement needs a location to link."),
            [(only, _)] => return self.apply_linked_location(actor, instance_id, only, open_responses),
            _ => {}
        }
        let options: Vec<Value> = locations.iter().map(|(id, name)| json!({"id": id, "label": name})).collect();
        let resume = literal(json!({
            "flow": "attach-linked-location", "instanceId": instance_id, "openResponses": open_responses,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "attach-linked-location", "optional": false, "visibility": "public",
            "prompt": "Choose a location to link.",
            "publicPrompt": format!("{} is linking a location.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.applyLinkedLocation
    pub(super) fn apply_linked_location(
        &mut self, actor: &str, instance_id: &str, location_id: &str, open_responses: bool,
    ) -> EngineResult<()> {
        let own = |id: &str| self.state.instances.get(id).filter(|card| card.controller_seat == actor);
        let (Some(card), Some(location)) = (own(instance_id), own(location_id)) else {
            return rejected("That location link is not legal.");
        };
        let place = self.def(location)?;
        if place.primary_type != CardType::Location {
            return rejected("Choose a location.");
        }
        let summary = format!("{} links to {}.", self.def(card)?.name, place.name);
        self.instance_mut(instance_id)?.linked_instance_id = Some(location_id.to_owned());
        self.log("public", &summary, None)?;
        if open_responses {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }

    // ts: Engine.applyContinuityCard, for Cyborg Reconstruction
    pub(super) fn begin_cyborg_reconstruction(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let host = self.instance(source_id)?.attached_to.as_deref()
            .and_then(|id| self.state.instances.get(id)).filter(|host| self.in_play(host));
        let Some(host) = host else {
            return rejected("Cyborg Reconstruction needs its character.");
        };
        let definition = self.def(host)?;
        let mut bases = Vec::new();
        for ability in super::participation::ABILITIES {
            bases.push((js_name(&Some(ability)).unwrap_or_default(), self.reader().base_ability(host, &definition, ability)?));
        }
        let mut options = vec![json!({"id": "decline", "label": "Do not redistribute base abilities"})];
        for (from, held) in &bases {
            for (to, base) in &bases {
                if from == to || *base <= 0.0 {
                    continue;
                }
                let mut n = 1;
                while f64::from(n) <= *held {
                    options.push(json!({"id": format!("{from}:{to}:{n}"), "label": format!("Move {n} base {from} to {to}")}));
                    n += 1;
                }
            }
        }
        let data = literal(json!({"hostId": host.id, "hostGeneration": host.entry_generation}))?;
        let turn = self.state.turn;
        self.instance_mut(source_id)?.effect_counters.get_or_insert_default().insert("cyborgReady".to_owned(), turn)?;
        self.continuity_prompt_with(actor, source_id, "cyborg-adjust", options, data, false)
    }

    // ts: Engine.finishContinuityCard, for cyborg-adjust
    pub(super) fn finish_cyborg_reconstruction(&mut self, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let card = |key: &str| resume.get(key).and_then(Value::as_str).and_then(|id| self.state.instances.get(id));
        let Some(source) = card("sourceId").filter(|source| {
            number("generation") == Some(source.entry_generation) && number("turn") == Some(self.state.turn)
        }) else {
            return rejected("That effect entry expired.");
        };
        let Some(host) = card("hostId").filter(|host| {
            number("hostGeneration") == Some(host.entry_generation)
                && source.attached_to.as_deref() == Some(host.id.as_str())
                && self.in_play(source)
                && self.in_play(host)
        }) else {
            return rejected("The reconstructed entry changed.");
        };
        if option != "decline" {
            let illegal = || EngineError::Rejected("Choose a legal base redistribution.".to_owned());
            let mut parts = option.split(':');
            let mut ability = || serde_json::from_value::<AbilityName>(json!(parts.next())).map_err(|_| illegal());
            let (from, to) = (ability()?, ability()?);
            let amount: i64 = parts.next().and_then(|n| n.parse().ok()).ok_or_else(illegal)?;
            let definition = self.def(host)?;
            let base = |ability| self.reader().base_ability(host, &definition, ability);
            if from == to || amount <= 0 || amount as f64 > base(from)? || base(to)? <= 0.0 {
                return Err(illegal());
            }
            let (source_id, host_id) = (source.id.clone(), host.id.clone());
            let moved = literal(json!({js_name(&Some(from)).unwrap_or_default(): -amount, js_name(&Some(to)).unwrap_or_default(): amount}))?;
            self.instance_mut(&source_id)?.cyborg_reconstruction = Some(Box::new(moved));
            self.check_neutralization(&host_id)?;
        }
        self.state.pending = None;
        if super::zones::js_truthy(resume.get("openResponses")) {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }

    pub(super) fn answer_enhancement_ability(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That enhancement or host has left play.".to_owned());
        let source = resume.get("instanceId").and_then(Value::as_str).ok_or_else(changed)?;
        let host = resume.get("hostId").and_then(Value::as_str).ok_or_else(changed)?;
        self.state.instances.get(source)
            .filter(|card| resume.get("sourceGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        self.state.instances.get(host)
            .filter(|card| resume.get("hostGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        let ability: AbilityName = serde_json::from_value(json!(option))
            .map_err(|_| EngineError::Rejected("Choose a current nonzero ability.".to_owned()))?;
        let responses = resume.get("openResponses").and_then(Value::as_bool) == Some(true);
        self.apply_attach_with_ability(actor, source, host, responses, Some(ability), None)
    }

    pub(super) fn answer_sponsorship_race(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That race choice refers to an earlier card entry.".to_owned());
        let source = resume.get("instanceId").and_then(Value::as_str).ok_or_else(changed)?;
        let host = resume.get("hostId").and_then(Value::as_str).ok_or_else(changed)?;
        self.state.instances.get(source)
            .filter(|card| resume.get("sourceGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        self.state.instances.get(host)
            .filter(|card| resume.get("hostGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        let responses = resume.get("openResponses").and_then(Value::as_bool) == Some(true);
        self.apply_attach_with_ability(actor, source, host, responses, None, Some(option))
    }

    pub(super) fn answer_growing_conspiracy(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That enhancement or host entry changed.".to_owned());
        let source_id = resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let host_id = resume.get("hostId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(source_id)
            .filter(|card| self.in_play(card) && card.attached_to.as_deref() == Some(host_id)
                && resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        self.state.instances.get(host_id)
            .filter(|card| self.in_play(card)
                && resume.get("hostGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        let name = match option {
            "babylon" => "loseBabylonInfluence",
            "shadow" => "loseShadowInfluence",
            "vorlon" => "loseVorlonInfluence",
            _ => return rejected("Choose which influence loses 1."),
        };
        if source.controller_seat != actor {
            return rejected("Choose which influence loses 1.");
        }
        self.apply_ops(actor, source_id, &[literal(json!({"op": name, "amount": 1}))?], &[])?;
        self.open_character_sponsored_responses()
    }
}

impl Engine {
    // ts: the personal-protection branch of Engine.resolveOptionNative
    pub(super) fn finish_personal_protection(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, host_id) = (text("instanceId"), text("hostId"));
        let generation = |id: &str| self.state.instances.get(id).map(|card| card.entry_generation);
        let unchanged = generation(&source_id).is_some()
            && generation(&source_id) == resume.get("sourceGeneration").and_then(Value::as_i64)
            && generation(&host_id).is_some()
            && generation(&host_id) == resume.get("hostGeneration").and_then(Value::as_i64)
            && self.state.instances.get(option).is_some_and(|target| self.in_play(target))
            && generation(option) == resume.get("generations").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
            && self.state.instances.get(option).map(|target| self.def(target).map(|d| d.primary_type))
                .transpose()? == Some(CardType::Character);
        if !unchanged {
            return rejected("That protection target changed.");
        }
        let host = self.instance(&host_id)?;
        let target = self.instance(option)?;
        let protected = crate::model::CardInstanceProtectedCharacter {
            id: target.id.clone(), generation: target.entry_generation, host_generation: host.entry_generation,
        };
        let host_name = if host.face_down { "A face-down character".to_owned() } else { self.def(host)?.name.clone() };
        let target_name = if target.face_down { "a face-down character".to_owned() } else { self.def(target)?.name.clone() };
        let source_name = self.def(self.instance(&source_id)?)?.name.clone();
        self.instance_mut(&source_id)?.protected_character = Some(Box::new(protected));
        self.log("public", &format!("{host_name} protects {target_name} with {source_name}."), None)?;
        let open = resume.get("openResponses").and_then(Value::as_bool) == Some(true);
        self.apply_attach_enhancement(actor, &source_id, &host_id, open)
    }
}
