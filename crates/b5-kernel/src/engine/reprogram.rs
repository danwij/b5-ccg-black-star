//! Reprogramming Team: move an aftermath from one of your characters to another valid one.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{
    CardInstance, CardType, ConflictState, EffectOp, EffectOpObject11Target, EnhancementOrAftermath, PendingChoice,
};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.reprogramHosts
    pub(crate) fn reprogram_hosts(&self, actor: &str, moved: &CardInstance) -> EngineResult<Vec<String>> {
        let old = moved.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        let behavior = self.behavior(moved)?;
        let effect = behavior.as_ref().and_then(|b| b.aftermath.as_ref());
        let primary = match &moved.converted_card_type {
            Some(kind) => js_name(kind),
            None => js_name(&self.def(moved)?.primary_type),
        };
        let (Some(old), Some(effect), Some(origin)) = (old, effect, moved.aftermath_origin.as_deref()) else {
            return Ok(Vec::new());
        };
        if !self.in_play(moved)
            || primary.as_deref() != Some("aftermath")
            || !self.in_play(old)
            || old.controller_seat != actor
            || self.def(old)?.primary_type != CardType::Character
            || origin.generation != moved.entry_generation
        {
            return Ok(Vec::new());
        }
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character && card.id != old.id {
                candidates.push(card);
            }
        }
        if effect.conflict_conversion_only == Some(true) {
            let Some(conflict) = behavior.as_ref().and_then(|b| b.conflict.as_ref()) else {
                return Ok(Vec::new());
            };
            let conversion = conflict.on_win.iter().flatten().find_map(|op| {
                if let EffectOp::Object11(op) = op {
                    Some(op).filter(|op| op.card_type == EnhancementOrAftermath::Aftermath)
                } else {
                    None
                }
            });
            let Some(conversion) = conversion else { return Ok(Vec::new()) };
            let ids = match conversion.target {
                EffectOpObject11Target::Ambassador => {
                    faction(&self.state, &moved.controller_seat)?.ambassador_instance_id.iter().cloned().collect()
                }
                EffectOpObject11Target::ConflictTarget => {
                    self.character_conflict_targets(&moved.controller_seat, conflict)?
                }
                EffectOpObject11Target::Agenda | EffectOpObject11Target::Faction
                | EffectOpObject11Target::TargetFaction | EffectOpObject11Target::Global => Vec::new(),
            };
            let identity = self.def(moved)?.identity_key.clone();
            let mut hosts = Vec::new();
            for card in candidates {
                if !ids.contains(&card.id)
                    || self.crusade_protected(card)?
                    || self.aftermath_protected(&card.controller_seat)
                {
                    continue;
                }
                let mut attached = false;
                for other in self.state.instances.values() {
                    if other.id != moved.id && self.in_play(other)
                        && other.attached_to.as_deref() == Some(card.id.as_str())
                        && self.def(other)?.identity_key == identity
                    {
                        attached = true;
                        break;
                    }
                }
                if !attached {
                    hosts.push(card.id.clone());
                }
            }
            return Ok(hosts);
        }
        let Some(target) = effect.target.as_ref().and_then(js_name) else {
            return Ok(Vec::new());
        };
        let mut context: ConflictState = (*origin.conflict).clone();
        context.id = format!("reprogram-{}", moved.id);
        context.commitments = Vec::new();
        for card in &candidates {
            context.commitments.push(literal(json!({
                "instanceId": card.id, "entryGeneration": card.entry_generation, "seatId": card.controller_seat,
                "sideSeat": origin.conflict.initiator_seat, "role": "support",
                "sourceAbility": "diplomacy", "asAbility": "diplomacy",
            }))?);
        }
        let mut spec = effect.clone();
        spec.negation_printing_name = Some(self.def(moved)?.name.clone());
        spec.unique_per_host = Some(true);
        spec.require_target_supporting = Some(false);
        spec.require_support_or_oppose = Some(false);
        spec.require_led_participant_fleet = Some(false);
        spec.require_target_led_attacking_fleet = Some(false);
        spec.require_target_supported_elder_conflict = Some(false);
        let legal = self.aftermath_targets(
            &moved.controller_seat, &context, &target, effect.require_bold_trait.as_deref(), Some(&spec),
        )?;
        let mut hosts = Vec::new();
        for card in candidates {
            if !legal.contains(&card.id) {
                continue;
            }
            if spec.ongoing_promotion == Some(true) {
                let entil_zha = spec.promotion_buyout == Some(true)
                    && self.def(card)?.name == "Jeffrey Sinclair"
                    && card.free_replace_with_name.as_deref() == Some("Entil'zha");
                if self.promotion_restriction_allow_starting(card, entil_zha)? && !self.promotion_permission(card)? {
                    continue;
                }
            }
            hosts.push(card.id.clone());
        }
        Ok(hosts)
    }

    // ts: Engine.finishActivate, deckService "reprogram" (the host prompt)
    /// `Ok(true)` when the host prompt is shown and the activation waits for it.
    pub(super) fn reprogram_destination_pending(
        &mut self,
        actor: &str,
        source_id: &str,
        moved_id: Option<&str>,
        destination: Option<&str>,
    ) -> EngineResult<bool> {
        let moved = moved_id.and_then(|id| self.state.instances.get(id)).cloned();
        let hosts = match &moved {
            Some(moved) => self.reprogram_hosts(actor, moved)?,
            None => Vec::new(),
        };
        let Some(moved) = moved.filter(|_| !hosts.is_empty()) else {
            return Err(EngineError::Rejected("Choose an aftermath on your character with a legal new host.".to_owned()));
        };
        if let Some(destination) = destination {
            if !hosts.iter().any(|id| id == destination) {
                return Err(EngineError::Rejected("That aftermath destination is no longer legal.".to_owned()));
            }
            return Ok(false);
        }
        let source = self.instance(source_id)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &hosts {
            let card = self.instance(id)?;
            options.push(json!({ "id": id, "label": self.def(card)?.name }));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let partial = json!({
            "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
            "prompt": "Move the aftermath to another valid character you control.",
            "publicPrompt": format!("{} is reprogramming an aftermath.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("reprogram-host"));
        resume.insert("sourceId".to_owned(), json!(source.id));
        resume.insert("sourceGeneration".to_owned(), json!(source.entry_generation));
        resume.insert("movedId".to_owned(), json!(moved.id));
        resume.insert("movedGeneration".to_owned(), json!(moved.entry_generation));
        resume.insert("oldHostId".to_owned(), json!(moved.attached_to));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, flow "reprogram-host"
    pub(crate) fn finish_reprogram_host(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That aftermath move changed.".to_owned());
        let field = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let (source_id, moved_id) = (field("sourceId"), field("movedId"));
        let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
        let moved = self.state.instances.get(&moved_id).ok_or_else(changed)?;
        let host = self.state.instances.get(option).ok_or_else(changed)?;
        if Some(source.entry_generation) != number("sourceGeneration")
            || Some(moved.entry_generation) != number("movedGeneration")
            || moved.attached_to.as_ref().map(|id| Value::from(id.as_str())).unwrap_or(Value::Null)
                != resume.get("oldHostId").cloned().unwrap_or(Value::Null)
            || Some(self.state.turn) != number("turn")
            || Some(host.entry_generation) != resume.get("entries").and_then(|e| e.get(option)).and_then(Value::as_i64)
            || !self.reprogram_hosts(actor, moved)?.iter().any(|id| id == option)
        {
            return Err(changed());
        }
        let activated = self
            .behavior(source)?
            .as_ref()
            .and_then(|behavior| super::action_options::activated_of(behavior).cloned())
            .ok_or_else(|| EngineError::Rejected("That ability is not available.".to_owned()))?;
        self.finish_activate_with_destination(actor, &source_id, Some(&moved_id), &activated, None, None, None, Some(option))
    }

    // ts: Engine.finishActivate, deckService "reprogram" (the move)
    pub(super) fn apply_reprogram(&mut self, moved_id: &str, host_id: &str) -> EngineResult<()> {
        let (host_generation, host_seat) = {
            let host = self.instance(host_id)?;
            (host.entry_generation, host.controller_seat.clone())
        };
        if self.instance(moved_id)?.ongoing_promotion.is_some() {
            self.instance_mut(moved_id)?.attached_to = None;
            self.reconcile_ongoing_promotions()?;
            if let Some(promotion) = self.instance_mut(moved_id)?.ongoing_promotion.as_deref_mut() {
                promotion.host_id = host_id.to_owned();
                promotion.host_generation = host_generation;
                promotion.controller_seat = host_seat;
            }
        }
        self.attach_with_mark_gain(moved_id, host_id)?;
        self.reconcile_ongoing_promotions()?;
        self.reconcile_attached_mark_purges()?;
        self.check_neutralization(host_id)
    }
}
