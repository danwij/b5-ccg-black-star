//! Native hosted actions for Past Victories, Planetary Defenses, Fifth Column and Seat of Power.

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal},
    participation::ABILITIES,
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CommitmentRole, ConflictStateStatus, EffectOp, EffectOpObject320, EffectOpObject320Op,
    EnhancementBehaviorHostTool, MarkName, NativeCharacterActionKind, OrganelleHealing, OrganelleHealingMode, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

use EnhancementBehaviorHostTool::{Doomsday, Organelle, PairedPurge, PastVictories, PlanetaryDefenses};

struct HostBoostPlan<'a> {
    id: String,
    source: &'a CardInstance,
    host: &'a CardInstance,
    spec: crate::model::HostBoostSpec,
    ability: AbilityName,
}

struct HostToolTarget<'a> {
    card: &'a CardInstance,
    option: String,
    label: String,
    mark: Option<MarkName>,
}

impl Engine {
    // ts: Engine.actionOptionsNative, the Seat of Power opposition
    pub(super) fn seat_oppose_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for enhancement in controlled(&self.state.instances, actor) {
            if !matches!(enhancement.zone, ZoneName::Support | ZoneName::InnerCircle)
                || enhancement.rotated
                || enhancement.neutralized
                || !self.opposes_with_linked_military(enhancement)?
            {
                continue;
            }
            let held = |id: &Option<String>| id.as_deref().and_then(|id| self.state.instances.get(id));
            let (Some(host), Some(location)) = (held(&enhancement.attached_to), held(&enhancement.linked_instance_id)) else {
                continue;
            };
            for conflict in self.state.conflicts.iter().filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated && conflict.target_card_id.as_ref() == Some(&host.id)
            }) {
                collected.options.push(json!({
                    "id": format!("seat-oppose:{}:{}", enhancement.id, conflict.id),
                    "label": format!("Apply {} opposition from {} ({}).", self.linked_military(location)?,
                        self.def(location)?.name, self.def(enhancement)?.name),
                }));
            }
        }
        Ok(())
    }

    fn opposes_with_linked_military(&self, enhancement: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(enhancement)?.as_ref().and_then(|behavior| behavior.enhancement.as_ref())
            .is_some_and(|rule| rule.oppose_conflict_targeting_host_with_linked_military == Some(true)))
    }

    fn linked_military(&self, location: &CardInstance) -> EngineResult<f64> {
        self.reader().current_ability(location, &*self.def(location)?, AbilityName::Military)
    }

    // ts: Engine.finishSeatOppose
    pub(super) fn finish_seat_oppose(&mut self, actor: &str, enhancement_id: &str, conflict_id: &str) -> EngineResult<()> {
        let refused = |message: &str| EngineError::Rejected(message.to_owned());
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id);
        let (Some(enhancement), Some(conflict)) = (
            self.state.instances.get(enhancement_id).filter(|card| card.controller_seat == actor), conflict,
        ) else {
            return Err(refused("That opposition is not legal."));
        };
        if enhancement.rotated || enhancement.neutralized {
            return Err(refused("That enhancement cannot act."));
        }
        if !self.opposes_with_linked_military(enhancement)? {
            return Err(refused("That enhancement cannot oppose."));
        }
        let held = |id: &Option<String>| id.as_deref().and_then(|id| self.state.instances.get(id));
        if held(&enhancement.attached_to).is_none_or(|host| conflict.target_card_id.as_ref() != Some(&host.id)) {
            return Err(refused("That conflict does not target the host."));
        }
        let location = held(&enhancement.linked_instance_id).filter(|location| location.controller_seat == actor)
            .ok_or_else(|| refused("Linked location missing."))?;
        let military = self.linked_military(location)?;
        let name = self.def(location)?.name.clone();
        self.monitored_opposition(actor, conflict_id, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        self.mark_rotated(enhancement_id)?;
        let amount = super::helpers::safe_integer(military, "linked opposition")?;
        self.state.conflicts.iter_mut().find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("finishSeatOppose: the conflict is gone"))?
            .opposition += amount;
        self.log("public", &format!("{} applies {military} opposition from {name}.", self.name(actor)), None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    fn host_tool_kind(&self, source: &CardInstance) -> EngineResult<Option<EnhancementBehaviorHostTool>> {
        Ok(self.behavior(source)?.and_then(|b| b.enhancement.as_ref()?.host_tool))
    }

    fn host_tool_host<'a>(
        &'a self,
        actor: &str,
        source: &CardInstance,
        kind: EnhancementBehaviorHostTool,
    ) -> EngineResult<Option<&'a CardInstance>> {
        let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
        else {
            return Ok(None);
        };
        let performer = if kind == PairedPurge { source } else { host };
        if !self.in_play(source)
            || !self.in_play(host)
            || self.host_text_blanked(source)?
            || self.action_banned(performer, &format!("activate:host-tool-{}", source.id))?
            || !self.character_action_authority(actor, host)?
        {
            return Ok(None);
        }
        match kind {
            PairedPurge if source.controller_seat == actor => {}
            Organelle | PastVictories if !host.neutralized && host.neutralized_at_turn != Some(self.state.turn) => {}
            Doomsday if !host.neutralized && host.neutralized_at_turn != Some(self.state.turn) => {
                if self.character_action_rotated(host)? || !self.can_rotate_card(host, actor, RotationPurpose::Cost)?
                    || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(host)?
                {
                    return Ok(None);
                }
            }
            PlanetaryDefenses if source.controller_seat == actor => {
                if host.neutralized || self.character_action_rotated(host)?
                    || !self.can_rotate_card(host, actor, RotationPurpose::Cost)?
                    || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(host)?
                    || self.host_military(host)? <= 0.0
                {
                    return Ok(None);
                }
            }
            PairedPurge | PastVictories | PlanetaryDefenses | Doomsday | Organelle => return Ok(None),
        }
        Ok(Some(host))
    }

    // ts: Engine.attachmentLowersAbility
    pub(super) fn attachment_lowers_ability(&self, host: &CardInstance, source: &CardInstance) -> EngineResult<bool> {
        if source.attached_to.as_deref() != Some(host.id.as_str())
            || !self.in_play(source)
            || !matches!(self.def(source)?.primary_type, CardType::Enhancement | CardType::Aftermath)
            || self.reader().card_irrevocable(source)?
        {
            return Ok(false);
        }
        let behavior = self.behavior(source)?;
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let aftermath = behavior.as_ref().and_then(|b| b.aftermath.as_ref());
        if host.continuous.iter().any(|modifier| modifier.source_id == source.id && modifier.amount < 0)
            || enhancement.and_then(|e| e.host_ability.as_ref()).is_some_and(|modifier| modifier.amount < 0)
            || aftermath.and_then(|a| a.host_ability_bonus.as_ref()).is_some_and(|modifier| modifier.amount < 0)
            || source.aftermath_development.as_ref().is_some_and(|development| {
                development.host_generation.0 == host.entry_generation as f64
                    && development.amount.is_some_and(|amount| amount.0 < 0.0)
            })
        {
            return Ok(true);
        }
        if enhancement.is_some_and(|e| e.blank_host_while_attached == Some(true)) {
            return Ok(false);
        }
        let mut without = self.clone();
        let card = without.instance_mut(&source.id)?;
        card.zone = ZoneName::Discard;
        card.attached_to = None;
        let alternate_host = without.instance(&host.id)?;
        let definition = self.def(host)?;
        for ability in ABILITIES {
            if without.reader().pre_damage_ability(alternate_host, &definition, ability, &[])?
                > self.reader().pre_damage_ability(host, &definition, ability, &[])?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(super) fn probe_host_tool_plans(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut plans = Vec::new();
        for source in self.state.instances.values() {
            let Some(kind) = self.host_tool_kind(source)? else {
                continue;
            };
            if let Some(host) = self.host_tool_host(actor, source, kind)? {
                plans.push(json!({"source": source, "host": host, "kind": kind}));
            }
        }
        Ok(plans)
    }

    pub(super) fn probe_host_tool_targets(
        &self,
        source: &CardInstance,
        host: &CardInstance,
        kind: EnhancementBehaviorHostTool,
    ) -> EngineResult<Vec<Value>> {
        let changed = || EngineError::Rejected("That hosted action plan changed.".to_owned());
        let live_source = self.state.instances.get(&source.id).filter(|card| {
            card.entry_generation == source.entry_generation && self.in_play(card)
                && card.attached_to.as_deref() == Some(host.id.as_str())
        }).ok_or_else(changed)?;
        let live_host = self.state.instances.get(&host.id).filter(|card| {
            card.entry_generation == host.entry_generation && self.in_play(card)
        }).ok_or_else(changed)?;
        if self.host_tool_kind(live_source)? != Some(kind) {
            return Err(changed());
        }
        self.host_tool_targets(live_source, live_host, kind)?.into_iter().map(|row| {
            let mut value: Map<String, Value> = literal(json!({
                "id": row.option, "label": row.label, "targetId": row.card.id,
            }))?;
            if let Some(mark) = row.mark {
                value.insert("mark".to_owned(), json!(mark));
            }
            Ok(Value::Object(value))
        }).collect()
    }

    fn host_military(&self, host: &CardInstance) -> EngineResult<f64> {
        self.reader().current_ability(host, self.def(host)?.as_ref(), AbilityName::Military)
    }

    fn host_tool_targets<'a>(
        &'a self,
        source: &CardInstance,
        host: &'a CardInstance,
        kind: EnhancementBehaviorHostTool,
    ) -> EngineResult<Vec<HostToolTarget<'a>>> {
        let mut targets = Vec::new();
        if kind == PastVictories {
            for card in self.reader().attached_cards(&host.id) {
                if card.id != source.id && self.attachment_lowers_ability(host, card)? {
                    targets.push(HostToolTarget {
                        card,
                        option: card.id.clone(),
                        label: format!("Discard {}", self.def(card)?.name),
                        mark: None,
                    });
                }
            }
            return Ok(targets);
        }
        if kind == Doomsday {
            return Ok(vec![HostToolTarget {
                card: host,
                option: host.id.clone(),
                label: "Rotate the host to rotate unprotected characters with base Psi zero".to_owned(),
                mark: None,
            }]);
        }
        if kind == Organelle {
            for card in controlled(&self.state.instances, &host.controller_seat) {
                if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character
                    || self.effect_untargetable(card)?
                {
                    continue;
                }
                let definition = self.def(card)?;
                let name = &definition.name;
                let (mode, label) = match card.zone {
                    ZoneName::Support if card.neutralized && !host.rotated
                        && self.can_rotate_card_for_cost(host)?
                        && self.payment_spendable(faction(&self.state, &host.controller_seat)?)?
                            >= self.host_rotate_influence_cost(host)? => (
                        "inner", format!("Rotate the host: {name} heals as Inner Circle this turn"),
                    ),
                    ZoneName::InnerCircle => (
                        "ambassador", format!("Discard Organelle Transfer: {name} heals as ambassador this turn"),
                    ),
                    ZoneName::Support | ZoneName::Agenda | ZoneName::Submitted | ZoneName::Deck | ZoneName::Hand | ZoneName::Discard | ZoneName::Removed | ZoneName::Outside | ZoneName::Crusade => continue,
                };
                targets.push(HostToolTarget {
                    card, option: format!("{mode}|{}", card.id), label, mark: None,
                });
            }
            return Ok(targets);
        }
        if kind == PairedPurge {
            let unit = self.required_purge(&host.controller_seat, 1.0)?;
            for (mark, label) in [
                (MarkName::Destiny, "destiny"),
                (MarkName::Strife, "strife"),
                (MarkName::Shadow, "shadow"),
                (MarkName::Vorlon, "vorlon"),
                (MarkName::Conspiracy, "conspiracy"),
            ] {
                if self.purge_mark_blocked(mark)? || self.simple_purgeable_total(host, mark)? < unit
                {
                    continue;
                }
                for card in self.state.instances.values() {
                    let required = if card.id == host.id {
                        2.0 * unit
                    } else {
                        self.required_purge(&card.controller_seat, 1.0)?
                    };
                    if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character
                        || self.simple_purgeable_total(card, mark)? < required
                    {
                        continue;
                    }
                    targets.push(HostToolTarget {
                        card,
                        option: format!("{label}|{}", card.id),
                        label: format!("Purge {label} from {}, then {}", self.def(host)?.name, self.def(card)?.name),
                        mark: Some(mark),
                    });
                }
            }
            return Ok(targets);
        }
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated || conflict.r#type != "military"
                || !self.conflict_targets_controller(conflict, &source.controller_seat)?
            {
                continue;
            }
            let historical = conflict.fleet_role_entries.iter().flatten()
                .map(|entry| (entry.id.as_str(), Some(entry.generation), entry.card_action_id.as_deref()));
            let current = conflict.commitments.iter()
                .filter(|entry| matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose))
                .map(|entry| (entry.instance_id.as_str(), entry.entry_generation, entry.card_action_id.as_deref()));
            for (id, generation, action) in historical.chain(current) {
                let Some(card) = self.state.instances.get(id) else {
                    continue;
                };
                if !self.in_play(card) || self.def(card)?.primary_type != CardType::Fleet
                    || generation.is_some_and(|generation| generation != card.entry_generation)
                    || !action_active(&self.state, action)
                    || targets.iter().any(|target| target.card.id == card.id)
                {
                    continue;
                }
                targets.push(HostToolTarget {
                    card,
                    option: card.id.clone(),
                    label: format!("Give {} half the location's Military", self.def(card)?.name),
                    mark: None,
                });
            }
        }
        Ok(targets)
    }

    // ts: Engine.hostBoostPlans
    fn host_boost_plans(&self, actor: &str) -> EngineResult<Vec<HostBoostPlan<'_>>> {
        let mut plans = Vec::new();
        for source in self.state.instances.values() {
            let behavior = self.behavior(source)?;
            let behavior = behavior.as_deref();
            let spec = behavior.and_then(|behavior| {
                behavior.enhancement.as_ref().and_then(|effect| effect.host_boost.as_ref())
                    .or_else(|| behavior.aftermath.as_ref().and_then(|effect| effect.host_boost.as_ref()))
            }).cloned();
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            let (Some(spec), Some(host)) = (spec, host) else {
                continue;
            };
            if !self.effect_source_applies(source, host, Some(actor), &[])?
                || !self.in_play(source) || source.face_down || self.host_text_blanked(source)?
                || !self.in_play(host) || self.def(host)?.primary_type != CardType::Character
                || !self.character_action_authority(actor, host)?
                || self.host_blocks_ability_increases(host)?
            {
                continue;
            }
            if let Some(required) = behavior.and_then(|behavior| behavior.enhancement.as_ref()?.discard_unless_host_mark)
                && self.mark_total(host, required)? < 1.0
            {
                continue;
            }
            let key = format!("activate:host-boost-{}", source.id);
            if spec.host_acts == Some(true)
                && (host.neutralized || host.neutralized_at_turn == Some(self.state.turn) || self.action_banned(host, &key)?)
            {
                continue;
            }
            let rotate_source = spec.rotate_source == Some(true);
            if rotate_source
                && (source.rotated || source.neutralized || source.neutralized_at_turn == Some(self.state.turn)
                    || self.action_banned(source, &key)?
                    || !self.can_rotate_card(source, actor, RotationPurpose::Cost)?)
            {
                continue;
            }
            let rotate_cost = if rotate_source { self.host_rotate_influence_cost(source)? } else { 0.0 };
            if self.actor_spendable(actor)? < spec.influence_cost.map_or(0.0, |cost| cost.0) + rotate_cost {
                continue;
            }
            if spec.once_per_turn == Some(true)
                && self.state.host_boost_uses.iter().flatten().any(|entry| {
                    entry.id == source.id && entry.generation == source.entry_generation && entry.turn == self.state.turn
                })
            {
                continue;
            }
            for &ability in &spec.abilities {
                if ability == AbilityName::Psi && !self.is_teep(host)? {
                    continue;
                }
                let name = super::sponsor_costs::js_name(&ability)
                    .ok_or(EngineError::Invariant("host boost: an ability name"))?;
                let id = format!("host-boost:{}:{}:{}:{}:{name}",
                    source.id, source.entry_generation, host.id, host.entry_generation);
                plans.push(HostBoostPlan { id, source, host, spec: spec.clone(), ability });
            }
        }
        Ok(plans)
    }

    pub(super) fn host_boost_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for plan in self.host_boost_plans(actor)? {
            let spec = &plan.spec;
            let name = super::sponsor_costs::js_name(&plan.ability)
                .ok_or(EngineError::Invariant("host boost: an ability name"))?;
            let mut costs = String::new();
            if let Some(cost) = spec.influence_cost.filter(|cost| cost.0 != 0.0) {
                costs.push_str(&format!(", apply {} influence", crate::model::js::number_to_string(cost.0)));
            }
            if spec.rotate_source == Some(true) {
                costs.push_str(", rotate enhancement");
            }
            if let Some(damage) = spec.end_damage.filter(|damage| damage.0 != 0.0) {
                costs.push_str(&format!(", suffer {} damage at turn end", crate::model::js::number_to_string(damage.0)));
            }
            let label = format!("{}: +{} {name} this turn ({}{costs}).",
                self.def(plan.host)?.name, crate::model::js::number_to_string(spec.amount.0), self.def(plan.source)?.name);
            let performer = if spec.host_acts == Some(true) { plan.host } else { plan.source };
            self.character_action_offer(collected, performer, json!({"id": plan.id, "label": label}),
                NativeCharacterActionKind::Effect, None)?;
        }
        Ok(())
    }

    // ts: Engine.resolveActionNative, the host-boost option
    pub(super) fn use_host_boost(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let Some(plan) = self.host_boost_plans(actor)?.into_iter().find(|plan| plan.id == option) else {
            return Err(EngineError::Rejected("That hosted ability is unavailable.".to_owned()));
        };
        let spec = &plan.spec;
        let (ability, source_id, host_id) = (plan.ability, plan.source.id.clone(), plan.host.id.clone());
        let (generation, host_generation) = (plan.source.entry_generation, plan.host.entry_generation);
        let amount = spec.amount.0;
        let (influence, once, end_damage) = (spec.influence_cost.map_or(0.0, |cost| cost.0),
            spec.once_per_turn == Some(true), spec.end_damage.map(|damage| damage.0).filter(|damage| *damage != 0.0));
        let (rotate_source, host_acts) = (spec.rotate_source == Some(true), spec.host_acts == Some(true));
        let turn = self.state.turn;
        if influence != 0.0 && let Some(error) = self.pay_influence(actor, influence)? {
            return Err(EngineError::Rejected(error));
        }
        if rotate_source {
            self.rotate_card(&source_id, actor, |engine, card| engine.can_rotate_card(card, actor, RotationPurpose::Cost))?;
        }
        let action_source = if host_acts { host_id.clone() } else { source_id.clone() };
        let op = literal(json!({
            "op": "continuousAbility", "ability": ability, "amount": amount,
            "until": "endOfTurn", "requiresExistingPsi": ability == AbilityName::Psi,
        }))?;
        let action = self.begin_card_action(&action_source, &format!("activate:host-boost-{source_id}"))?;
        let previous = self.context.current_source_action_id.replace(action);
        let applied = self.apply_ops(actor, &action_source, &[op], std::slice::from_ref(&host_id));
        self.context.current_source_action_id = previous;
        applied?;
        if once {
            self.state.host_boost_uses.get_or_insert_default().push(crate::model::IdGenerationTurn {
                id: source_id, generation, turn,
            });
        }
        if let Some(damage) = end_damage {
            self.state.delayed_character_damage.get_or_insert_default().push(crate::model::DelayedCharacterDamage {
                id: host_id.clone(), generation: crate::model::JsNumber(host_generation as f64),
                turn: crate::model::JsNumber(turn as f64), amount: crate::model::JsNumber(damage),
                source_id: action_source,
            });
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    pub(super) fn host_tool_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.state.instances.values() {
            let Some(kind) = self.host_tool_kind(source)? else {
                continue;
            };
            let Some(host) = self.host_tool_host(actor, source, kind)? else {
                continue;
            };
            if self.host_tool_targets(source, host, kind)?.is_empty() {
                continue;
            }
            let name = self.def(source)?.name.clone();
            let label = if kind == PlanetaryDefenses {
                format!("Use {name}: rotate {}.", self.def(host)?.name)
            } else {
                format!("Use {name}.")
            };
            let performer = if kind == PairedPurge { source } else { host };
            self.character_action_offer(collected, performer, json!({
                "id": format!("host-tool:{}:{}", source.id, source.entry_generation),
                "label": label,
            }), NativeCharacterActionKind::Effect, None)?;
        }
        Ok(())
    }

    pub(super) fn begin_host_tool(&mut self, actor: &str, hosted: &str) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That hosted action is unavailable.".to_owned());
        let (source_id, generation) = hosted.split_once(':').ok_or_else(unavailable)?;
        let source = self.state.instances.get(source_id)
            .filter(|card| generation.parse::<i64>().ok() == Some(card.entry_generation))
            .ok_or_else(unavailable)?;
        let kind = self.host_tool_kind(source)?.ok_or_else(unavailable)?;
        let host = self.host_tool_host(actor, source, kind)?.ok_or_else(unavailable)?;
        let targets = self.host_tool_targets(source, host, kind)?;
        let mut entries = Map::new();
        let mut options = Vec::new();
        for target in targets {
            entries.insert(target.card.id.clone(), json!(target.card.entry_generation));
            options.push(json!({"id": target.option, "label": target.label}));
        }
        if options.is_empty() {
            return Err(EngineError::Rejected("No legal target for this hosted action.".to_owned()));
        }
        let resume = literal(json!({
            "flow": "host-tool-choice", "sourceId": source.id, "generation": source.entry_generation,
            "hostId": host.id, "hostGeneration": host.entry_generation, "turn": self.state.turn,
            "entries": entries,
        }))?;
        let prompt = format!("Choose a target for {}.", self.def(source)?.name);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": prompt, "publicPrompt": format!("{} is choosing a hosted action target.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_host_tool(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That enhancement or host entry changed.".to_owned());
        let source_id = resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let host_id = resume.get("hostId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(source_id).filter(|card| {
            resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                && card.attached_to.as_deref() == Some(host_id) && self.in_play(card)
        }).ok_or_else(changed)?;
        let host = self.state.instances.get(host_id).filter(|card| {
            resume.get("hostGeneration").and_then(Value::as_i64) == Some(card.entry_generation)
                && self.in_play(card)
        }).ok_or_else(changed)?;
        let invalid = || EngineError::Rejected("That hosted action target is no longer legal.".to_owned());
        let kind = self.host_tool_kind(source)?.ok_or_else(invalid)?;
        if resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || self.host_tool_host(actor, source, kind)?.is_none()
        {
            return Err(invalid());
        }
        let row = self.host_tool_targets(source, host, kind)?.into_iter()
            .find(|row| row.option == selected
                && resume.get("entries").and_then(|entries| entries.get(&row.card.id)).and_then(Value::as_i64)
                    == Some(row.card.entry_generation))
            .ok_or_else(invalid)?;
        let target = row.card.id.clone();
        let mark = row.mark;
        let organelle = (kind == Organelle).then(|| OrganelleHealing {
            id: target.clone(),
            generation: row.card.entry_generation,
            turn: self.state.turn,
            mode: if row.option.starts_with("ambassador|") {
                OrganelleHealingMode::Ambassador
            } else {
                OrganelleHealingMode::Inner
            },
        });
        let discard_organelle = organelle.as_ref().is_some_and(|grant| grant.mode == OrganelleHealingMode::Ambassador);
        if matches!(kind, Doomsday | PlanetaryDefenses) || (organelle.is_some() && !discard_organelle) {
            self.rotate_for_cost(host_id, actor)?;
        }
        let performer = if kind == PairedPurge || discard_organelle { source_id } else { host_id };
        let action = self.begin_card_action(performer, &format!("activate:host-tool-{source_id}"))?;
        let previous = self.context.current_source_action_id.replace(action);
        let result: EngineResult<()> = (|| {
            if let Some(mark) = mark {
                let purge = literal(json!({"op": "purgeMark", "mark": mark, "amount": 1}))?;
                for id in [host_id, target.as_str()] {
                    if self.effect_source_applies(self.instance(source_id)?, self.instance(id)?, Some(actor), &[])? {
                        self.apply_ops(actor, source_id, std::slice::from_ref(&purge), &[id.to_owned()])?;
                    }
                }
            } else if let Some(grant) = organelle {
                self.state.organelle_healing.get_or_insert_default().push(grant);
                if discard_organelle {
                    self.remove_instance(source_id, ZoneName::Discard)?;
                }
            } else if kind == Doomsday {
                self.apply_doomsday_weapon(actor, host_id)?;
            } else if kind == PlanetaryDefenses {
                let amount = (self.host_military(self.instance(host_id)?)? / 2.0).ceil();
                if self.effect_source_applies(self.instance(host_id)?, self.instance(&target)?, Some(actor), &[])? {
                    let boost = literal(json!({
                        "op": "continuousAbility", "ability": "military", "amount": amount,
                        "until": "endOfTurn",
                    }))?;
                    self.apply_ops(actor, host_id, &[boost], std::slice::from_ref(&target))?;
                }
            } else {
                self.remove_instance(source_id, ZoneName::Discard)?;
                if self.effect_source_applies(self.instance(source_id)?, self.instance(&target)?, Some(actor), &[])? {
                    self.apply_ops(actor, source_id, &[EffectOp::Object320(EffectOpObject320 {
                        op: EffectOpObject320Op::DiscardTarget,
                    })], std::slice::from_ref(&target))?;
                }
            }
            Ok(())
        })();
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishHostTool, Doomsday Weapon's rotateTarget effects.
    fn apply_doomsday_weapon(&mut self, actor: &str, host_id: &str) -> EngineResult<()> {
        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if !self.in_play(card) || definition.primary_type != CardType::Character
                || self.reader().base_ability(card, &definition, AbilityName::Psi)? != 0.0
                || self.state.factions.iter().any(|seat| seat.ambassador_instance_id.as_deref() == Some(id.as_str()))
                || self.effective_bold_traits(card)?.iter().any(|trait_text| {
                    let text = trait_text.to_lowercase();
                    text.match_indices("ambassador").any(|(index, prefix)| {
                        let after = text.get(index + prefix.len()..).unwrap_or_default();
                        after.char_indices().nth(1).is_some_and(|(next, _)| {
                            after.get(next..).is_some_and(|rest| rest.starts_with("s assistant"))
                                && after.get(..next).is_some_and(|gap| !gap.contains(['\r', '\n', '\u{2028}', '\u{2029}']))
                        })
                    })
                })
                || self.mark_total(card, MarkName::Destiny)? != 0.0
                || !self.effect_source_applies(self.instance(host_id)?, card, Some(actor), &[])?
            {
                continue;
            }
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                return Err(EngineError::Rejected("Target must be in play.".to_owned()));
            }
            if card.rotated || card.neutralized {
                return Err(EngineError::Rejected("That character cannot be rotated.".to_owned()));
            }
            if !self.can_rotate_card_for_cost(card)? {
                return Err(EngineError::Rejected("That card cannot rotate for this action.".to_owned()));
            }
            let cost = self.host_rotate_influence_cost(card)?;
            if cost > 0.0 && let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.mark_rotated_for_cost(&id)?;
            self.check_shadow_war_threshold()?;
        }
        Ok(())
    }
}
