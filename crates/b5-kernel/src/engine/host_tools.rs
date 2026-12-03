//! Past Victories: the host may sacrifice the enhancement to discard an attached penalty.

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::literal,
    participation::ABILITIES,
};
use crate::model::{
    CardInstance, CardType, EffectOp, EffectOpObject320, EffectOpObject320Op,
    EnhancementBehaviorHostTool, NativeCharacterActionKind, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

const KIND: EnhancementBehaviorHostTool = EnhancementBehaviorHostTool::PastVictories;

impl Engine {
    fn host_tool_kind(&self, source: &CardInstance) -> EngineResult<Option<EnhancementBehaviorHostTool>> {
        Ok(self.behavior(source)?.and_then(|b| b.enhancement.as_ref()?.host_tool))
    }

    fn past_victories_host<'a>(
        &'a self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<&'a CardInstance>> {
        let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
        else {
            return Ok(None);
        };
        if self.host_tool_kind(source)? != Some(KIND)
            || !self.in_play(source)
            || !self.in_play(host)
            || self.host_text_blanked(source)?
            || self.action_banned(host, &format!("activate:host-tool-{}", source.id))?
            || !self.character_action_authority(actor, host)?
            || host.neutralized
            || host.neutralized_at_turn == Some(self.state.turn)
        {
            return Ok(None);
        }
        Ok(Some(host))
    }

    // ts: Engine.attachmentLowersAbility
    fn attachment_lowers_ability(&self, host: &CardInstance, source: &CardInstance) -> EngineResult<bool> {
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

    pub(super) fn past_victories_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.state.instances.values() {
            if self.host_tool_kind(source)? != Some(KIND) {
                continue;
            }
            let Some(host) = self.past_victories_host(actor, source)? else {
                continue;
            };
            for target in self.reader().attached_cards(&host.id) {
                if target.id != source.id && self.attachment_lowers_ability(host, target)? {
                    self.character_action_offer(collected, host, json!({
                        "id": format!("host-tool:{}:{}", source.id, source.entry_generation),
                        "label": format!("Use {}.", self.def(source)?.name),
                    }), NativeCharacterActionKind::Effect, None)?;
                    break;
                }
            }
        }
        Ok(())
    }

    pub(super) fn begin_past_victories(&mut self, actor: &str, hosted: &str) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That hosted action is unavailable.".to_owned());
        let (source_id, generation) = hosted.split_once(':').ok_or_else(unavailable)?;
        let source = self.state.instances.get(source_id)
            .filter(|card| generation.parse::<i64>().ok() == Some(card.entry_generation))
            .ok_or_else(unavailable)?;
        if self.host_tool_kind(source)?.is_some_and(|kind| kind != KIND) {
            return Err(EngineError::Unsupported("host plans"));
        }
        let host = self.past_victories_host(actor, source)?.ok_or_else(unavailable)?;
        let mut entries = Map::new();
        let mut options = Vec::new();
        for target in self.reader().attached_cards(&host.id) {
            if target.id != source.id && self.attachment_lowers_ability(host, target)? {
                entries.insert(target.id.clone(), json!(target.entry_generation));
                options.push(json!({"id": target.id, "label": format!("Discard {}", self.def(target)?.name)}));
            }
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

    pub(super) fn finish_past_victories(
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
        if self.host_tool_kind(source)?.is_some_and(|kind| kind != KIND) {
            return Err(EngineError::Unsupported("host plans"));
        }
        let invalid = || EngineError::Rejected("That hosted action target is no longer legal.".to_owned());
        let target = self.state.instances.get(selected).filter(|card| {
            resume.get("entries").and_then(|entries| entries.get(selected)).and_then(Value::as_i64)
                == Some(card.entry_generation) && card.id != source_id
        }).ok_or_else(invalid)?;
        if resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || self.past_victories_host(actor, source)?.is_none()
            || !self.attachment_lowers_ability(host, target)?
        {
            return Err(invalid());
        }
        let action = self.begin_card_action(host_id, &format!("activate:host-tool-{source_id}"))?;
        let previous = self.context.current_source_action_id.replace(action);
        let result: EngineResult<()> = (|| {
            self.remove_instance(source_id, ZoneName::Discard)?;
            if self.effect_source_applies(self.instance(source_id)?, self.instance(selected)?, Some(actor), &[])? {
                self.apply_ops(actor, source_id, &[EffectOp::Object320(EffectOpObject320 {
                    op: EffectOpObject320Op::DiscardTarget,
                })], &[selected.to_owned()])?;
            }
            Ok(())
        })();
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
