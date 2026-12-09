//! The top-discard recovery printed on You Have No Power Here.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    CardInstance, CardType, DiscardRecoveryAction, DiscardRecoveryActionKind, DiscardRecoveryActionSelection,
    MarkName, PendingChoice, PremonitionReplaysResumeStackType, ZoneName,
};
use serde_json::{Value, json};

const RECOVERY_ACTION: &str = "recovery:recover";

pub(super) fn self_discard_recovery(behavior_id: &str, action: &DiscardRecoveryAction) -> bool {
    behavior_id == "event.you-have-no-power-here"
        && action.id == "recover"
        && action.kind == DiscardRecoveryActionKind::Recover
        && action.selection.unwrap_or(DiscardRecoveryActionSelection::Top)
            == DiscardRecoveryActionSelection::Top
        && action.from_discard == Some(true)
        && action.lose_influence.is_some_and(|cost| cost.0 == 2.0)
        && action.types.is_none()
        && action.names.is_none()
        && action.filter.is_none()
        && action.rotate != Some(true)
        && action.rotate_ambassador != Some(true)
        && action.influence.is_none()
        && action.printed_military.is_none()
        && action.discard_hand.is_none()
        && action.purge.is_none()
}

impl Engine {
    fn self_discard_recovery_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if card.owner_seat != actor
            || card.zone != ZoneName::Discard
            || self.action_banned(card, RECOVERY_ACTION)?
            || faction(&self.state, actor)?.influence_rating < 5
            || self.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(actor))
                .is_some_and(|tail| !tail.is_empty())
        {
            return Ok(false);
        }
        Ok(self.checked_discard_pile(actor, &[])?.first() == Some(&card.id))
    }

    pub(super) fn self_discard_recovery_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat != actor || card.zone != ZoneName::Discard {
                continue;
            }
            if let Some(behavior) = self.behavior(card)?
                && let Some(action) = behavior.discard_recovery_actions.iter().flatten()
                    .find(|action| self_discard_recovery(&behavior.id, action))
                && self.self_discard_recovery_legal(actor, card)?
            {
                options.push(json!({
                    "id": format!("recovery:{}:{}", card.id, action.id),
                    "label": format!("{}: {}", self.def(card)?.name, action.label),
                }));
            }
        }
        Ok(options)
    }

    pub(super) fn begin_self_discard_recovery(
        &mut self,
        actor: &str,
        recovery: &str,
    ) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That recovery action is unavailable.".to_owned());
        let mut parts = recovery.split(':');
        let id = parts.next().ok_or_else(unavailable)?;
        let action_id = parts.next().ok_or_else(unavailable)?;
        let card = self.state.instances.get(id).ok_or_else(unavailable)?;
        let behavior = self.behavior(card)?.ok_or_else(unavailable)?;
        let action = behavior.discard_recovery_actions.iter().flatten()
            .find(|action| action.id == action_id).ok_or_else(unavailable)?;
        if mark_discard_recovery_action(&behavior.id, action) {
            return self.begin_mark_discard_recovery(actor, id);
        }
        if mother_ship_action(&behavior.id, action) {
            return self.begin_mother_ship_action(actor, id, action_id);
        }
        if empire_builder_action(&behavior.id, action) {
            return self.begin_empire_builder_action(actor, id, action_id);
        }
        if !self_discard_recovery(&behavior.id, action) {
            return Err(EngineError::Invariant("recoveryActionLegal: no card data defines another discard-recovery action"));
        }
        if !self.self_discard_recovery_legal(actor, card)? {
            return Err(unavailable());
        }
        let generation = card.entry_generation;
        let owner = card.owner_seat.clone();
        let name = self.def(card)?.name.clone();
        let resume = literal(json!({
            "flow": "discard-recovery-payment", "sourceId": id, "sourceGeneration": generation,
            "actionId": action_id, "plan": {
                "ownerSeat": owner, "instanceId": id, "definitionId": card.definition_id,
                "generation": generation, "query": {"selection": "top"},
            },
        }))?;
        // The reference allocates a zero-answer decision and resolves it inline.
        self.choice(json!({
            "questionSourceId": id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Recovery",
            "publicPrompt": "Recovery", "options": [], "min": 0, "max": 0,
        }), resume)?;
        self.lose_rating(actor, 2.0, 3.0)?;
        self.begin_card_action(id, RECOVERY_ACTION)?;
        self.finish_paid_discard_retrieval(actor, id, generation, &owner, &name)
    }

    fn finish_paid_discard_retrieval(
        &mut self, actor: &str, id: &str, generation: i64, owner: &str, name: &str,
    ) -> EngineResult<()> {
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        self.log("public", &format!("{} retrieves {name} from discard.", self.name(actor)), None)?;
        self.state.pending_discard_retrieval = Some(literal(json!({
            "cardId": id, "seatId": actor, "generation": generation, "ownerSeat": owner,
        }))?);
        self.open_discard_retrieve_responses()
    }

    fn live_discard_recovery_source(&self, actor: &str, source: &CardInstance, key: &str) -> EngineResult<bool> {
        Ok(source.controller_seat == actor && self.in_play(source) && !source.face_down
            && !source.neutralized && source.neutralized_at_turn != Some(self.state.turn)
            && !self.host_text_blanked(source)? && !self.action_banned(source, key)?)
    }

    fn exact_top_discard(&self, actor: &str) -> EngineResult<Option<&CardInstance>> {
        if self.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(actor))
            .is_some_and(|tail| !tail.is_empty())
        {
            return Ok(None);
        }
        self.checked_discard_pile(actor, &[])?.first()
            .map(|id| self.instance(id)).transpose()
    }

    fn empire_builder_discard(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        if !self.live_discard_recovery_source(actor, source, RECOVERY_ACTION)? || source.rotated
            || !self.can_rotate_card_for_cost(source)? || self.actor_spendable(actor)? < 7.0
        {
            return Ok(None);
        }
        let Some(card) = self.exact_top_discard(actor)? else { return Ok(None) };
        if self.def(card)?.primary_type == CardType::Conflict
            && self.behavior(card)?.is_some_and(|behavior| {
                behavior.conflict.as_ref().is_some_and(|conflict| {
                    conflict.conflict_type == "military"
                        && conflict.unrestricted_participation == Some(true)
                })
            })
        {
            return Ok(Some(card));
        }
        Ok(None)
    }

    fn empire_builder_war(&self, actor: &str, source: &CardInstance)
        -> EngineResult<Option<(&CardInstance, Vec<String>)>>
    {
        if !self.live_discard_recovery_source(actor, source, "recovery:war")? {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat).filter(|card| {
            self.in_play(card) && !card.rotated && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
        }) else { return Ok(None) };
        let opponents: Vec<_> = active_factions(&self.state).filter(|other| {
            other.seat_id != actor && other.race != seat.race
                && self.state.tensions.get(&tension_key(&seat.race, &other.race)) == Some(&5)
                && !self.races_at_war(Some(&seat.race), Some(&other.race))
        }).map(|other| other.seat_id.clone()).collect();
        Ok((!opponents.is_empty()).then_some((ambassador, opponents)))
    }

    pub(super) fn empire_builder_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values().filter(|source| source.controller_seat == actor && self.in_play(source)) {
            let Some(behavior) = self.behavior(source)? else { continue };
            for action in behavior.discard_recovery_actions.iter().flatten()
                .filter(|action| empire_builder_action(&behavior.id, action))
            {
                let legal = if action.id == "war" {
                    self.empire_builder_war(actor, source)?.is_some()
                } else {
                    self.empire_builder_discard(actor, source)?.is_some()
                };
                if legal {
                    options.push(json!({"id": format!("recovery:{}:{}", source.id, action.id),
                        "label": format!("{}: {}", self.def(source)?.name, action.label)
                    }));
                }
            }
        }
        Ok(options)
    }

    fn begin_empire_builder_action(&mut self, actor: &str, id: &str, action_id: &str) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That recovery action is unavailable.".to_owned());
        let source = self.instance(id)?;
        let generation = source.entry_generation;
        if action_id == "recover" {
            let target = self.empire_builder_discard(actor, source)?.ok_or_else(unavailable)?;
            let target_id = target.id.clone();
            let target_generation = target.entry_generation;
            let owner = target.owner_seat.clone();
            let name = self.def(target)?.name.clone();
            let resume = literal(json!({
                "flow":"discard-recovery-payment", "sourceId":id, "sourceGeneration":generation,
                "actionId":action_id, "plan":{"instanceId":target_id, "generation":target_generation,
                    "definitionId":target.definition_id, "ownerSeat":owner,
                    "query":{"selection":"top", "types":["conflict"]}},
            }))?;
            self.choice(json!({"questionSourceId":id, "chooserSeat":actor, "kind":"list",
                "optional":false, "visibility":"public", "prompt":"Recovery", "publicPrompt":"Recovery",
                "options":[], "min":0, "max":0}), resume)?;
            if let Some(error) = self.pay_influence(actor, 7.0)? {
                return Err(EngineError::Rejected(error));
            }
            self.rotate_for_cost(id, actor)?;
            self.begin_card_action(id, RECOVERY_ACTION)?;
            return self.finish_paid_discard_retrieval(actor, &target_id, target_generation, &owner, &name);
        }
        let (ambassador, targets) = self.empire_builder_war(actor, source)?.ok_or_else(unavailable)?;
        let options: Vec<_> = targets.iter().map(|seat| {
            json!({"id":seat, "label":format!("Declare war against {}", self.name(seat))})
        }).collect();
        let resume = literal(json!({"flow":"discard-recovery-payment", "sourceId":id,
            "sourceGeneration":generation, "actionId":action_id, "ambassadorId":ambassador.id,
            "ambassadorGeneration":ambassador.entry_generation, "marks":[], "hand":[], "targets":targets
        }))?;
        let public = format!("{} is choosing a payment or target for {}.", self.name(actor), self.def(source)?.name);
        let choice = self.choice(json!({"questionSourceId":id, "chooserSeat":actor, "kind":"list",
            "optional":false, "visibility":"public", "prompt":"Rotate your ambassador to declare war at tension 5",
            "publicPrompt":public, "options":options, "min":1, "max":1}), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_empire_builder_war(
        &mut self, actor: &str, target: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That recovery source or payment changed.".to_owned());
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| Some(card.entry_generation) == pending.resume.get("sourceGeneration").and_then(Value::as_i64))
            .ok_or_else(changed)?;
        if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "agenda.empire-builder")
            || pending.resume.get("actionId").and_then(Value::as_str) != Some("war")
        {
            return Err(EngineError::Invariant("discard-recovery-payment: no card data defines another action"));
        }
        let (ambassador, targets) = self.empire_builder_war(actor, source)?.ok_or_else(changed)?;
        if pending.resume.get("ambassadorId").and_then(Value::as_str) != Some(ambassador.id.as_str())
            || pending.resume.get("ambassadorGeneration").and_then(Value::as_i64) != Some(ambassador.entry_generation)
        {
            return Err(EngineError::Rejected("The ambassador changed.".to_owned()));
        }
        if !targets.iter().any(|entry| entry == target)
            || !pending.resume.get("targets").and_then(Value::as_array)
                .is_some_and(|targets| targets.iter().any(|entry| entry.as_str() == Some(target)))
        {
            return Err(EngineError::Rejected("That war target changed.".to_owned()));
        }
        let source_id = source.id.clone();
        let ambassador_id = ambassador.id.clone();
        self.rotate_for_cost(&ambassador_id, actor)?;
        self.begin_card_action(&source_id, "recovery:war")?;
        self.declare_war_state(actor, &source_id, &[format!("seat:{target}")])?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
    }
}

pub(super) fn mark_discard_recovery_action(behavior_id: &str, action: &DiscardRecoveryAction) -> bool {
    matches!(behavior_id, "character.shai-alyt-neroon" | "agenda.as-it-was-meant-to-be")
        && action.id == "recover" && action.kind == DiscardRecoveryActionKind::Recover
}

impl Engine {
    fn mark_discard_recovery_spec(
        &self, actor: &str, source: &CardInstance, behavior_id: &str,
    ) -> EngineResult<Option<(Value, Vec<Value>)>> {
        if !self.live_discard_recovery_source(actor, source, RECOVERY_ACTION)? {
            return Ok(None);
        }
        if self.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(actor))
            .is_some_and(|tail| !tail.is_empty())
        {
            return Ok(None);
        }
        let (types, first_matching) = match behavior_id {
            "character.shai-alyt-neroon" => (vec![CardType::Fleet], true),
            "agenda.as-it-was-meant-to-be" => (
                vec![CardType::Character, CardType::Enhancement, CardType::Group, CardType::Fleet], false,
            ),
            _ => return Err(EngineError::Invariant("recoveryActionLegal: no card data defines another mark source")),
        };
        let mut target = None;
        for id in self.checked_discard_pile(actor, &[])? {
            let card = self.instance(&id)?;
            if types.contains(&self.def(card)?.primary_type) {
                target = Some(card);
                break;
            }
            if !first_matching {
                break;
            }
        }
        let Some(target) = target else { return Ok(None) };
        let marks = self.mark_discard_recovery_holders(actor, source, behavior_id)?;
        if marks.is_empty() {
            return Ok(None);
        }
        Ok(Some((json!({
            "ownerSeat":target.owner_seat, "instanceId":target.id, "definitionId":target.definition_id,
            "generation":target.entry_generation,
            "query":{"selection":if first_matching {"first-matching"} else {"top"}, "types":types},
        }), marks)))
    }

    fn mark_discard_recovery_holders(&self, actor: &str, source: &CardInstance, behavior_id: &str)
        -> EngineResult<Vec<Value>>
    {
        let mut options = Vec::new();
        let (payers, marks): (Vec<_>, &[MarkName]) = match behavior_id {
            "character.shai-alyt-neroon" => (vec![source],
                &[MarkName::Strife, MarkName::Conspiracy, MarkName::Destiny, MarkName::Shadow, MarkName::Vorlon]),
            "agenda.as-it-was-meant-to-be" => {
                let mut characters = Vec::new();
                for card in controlled(&self.state.instances, actor).filter(|card| self.in_play(card)) {
                    if self.def(card)?.primary_type == CardType::Character {
                        characters.push(card);
                    }
                }
                (characters, &[MarkName::Destiny])
            }
            _ => return Err(EngineError::Invariant("recoveryActionLegal: no card data defines another mark source")),
        };
        for payer in &payers {
            for mark in marks {
                // ts: `purgePaymentAvailable(actor, mark, 1, payers)`, which Fate Awaits doubles.
                if self.simple_purgeable_total(payer, *mark)? < 1.0
                    || !self.purge_payment_available(actor, *mark, 1.0, &payers)?
                {
                    continue;
                }
                let mark_text = super::sponsor_costs::js_name(mark)
                    .ok_or(EngineError::Invariant("discard recovery: mark name"))?;
                options.push(json!({"id":format!("{}|{mark_text}", payer.id),
                    "label":format!("Purge {mark_text} from {}", self.def(payer)?.name),
                    "generation":payer.entry_generation}));
            }
        }
        Ok(options)
    }

    pub(super) fn mark_discard_recovery_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values().filter(|source| source.controller_seat == actor && self.in_play(source)) {
            let Some(behavior) = self.behavior(source)? else { continue };
            if let Some(action) = behavior.discard_recovery_actions.iter().flatten()
                .find(|action| mark_discard_recovery_action(&behavior.id, action))
                && self.mark_discard_recovery_spec(actor, source, &behavior.id)?.is_some()
            {
                options.push(json!({"id":format!("recovery:{}:{}", source.id, action.id),
                    "label":format!("{}: {}", self.def(source)?.name, action.label)
                }));
            }
        }
        Ok(options)
    }

    fn begin_mark_discard_recovery(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That recovery action is unavailable.".to_owned());
        let source = self.instance(id)?;
        let behavior = self.behavior(source)?.ok_or_else(unavailable)?;
        let action = behavior.discard_recovery_actions.iter().flatten()
            .find(|action| mark_discard_recovery_action(&behavior.id, action)).ok_or_else(unavailable)?;
        let (plan, marks) = self.mark_discard_recovery_spec(actor, source, &behavior.id)?.ok_or_else(unavailable)?;
        let options: Vec<_> = marks.iter().map(|mark| json!({"id":mark["id"], "label":mark["label"]})).collect();
        let resume = literal(json!({"flow":"discard-recovery-payment", "sourceId":id,
            "sourceGeneration":source.entry_generation, "actionId":action.id,
            "plan":plan, "marks":marks, "hand":[], "targets":[]
        }))?;
        let public = format!("{} is choosing a payment or target for {}.", self.name(actor), self.def(source)?.name);
        let choice = self.choice(json!({"questionSourceId":id, "chooserSeat":actor, "kind":"list",
            "optional":false, "visibility":"public", "prompt":action.label,
            "publicPrompt":public, "options":options, "min":1, "max":1}), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_mark_discard_recovery(&mut self, actor: &str, option: &str, pending: &PendingChoice)
        -> EngineResult<()>
    {
        let changed = || EngineError::Rejected("That recovery source or payment changed.".to_owned());
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| Some(card.entry_generation) == pending.resume.get("sourceGeneration").and_then(Value::as_i64))
            .ok_or_else(changed)?;
        let behavior = self.behavior(source)?.ok_or_else(changed)?;
        if !behavior.discard_recovery_actions.iter().flatten().any(|action| mark_discard_recovery_action(&behavior.id, action)) {
            return Err(EngineError::Invariant("discard-recovery-payment: no card data defines another recovery action"));
        }
        let (plan, marks) = self.mark_discard_recovery_spec(actor, source, &behavior.id)?.ok_or_else(changed)?;
        if pending.resume.get("plan") != Some(&plan) {
            return Err(EngineError::Rejected("The eligible discard card changed.".to_owned()));
        }
        let selected = marks.iter().find(|mark| mark["id"].as_str() == Some(option))
            .filter(|mark| pending.resume.get("marks").and_then(Value::as_array).is_some_and(|saved| {
                saved.iter().any(|entry| entry["id"] == mark["id"] && entry["generation"] == mark["generation"])
            }));
        let Some((payer, mark)) = selected.and_then(|_| option.split_once('|')) else {
            return Err(EngineError::Rejected("That mark payment changed.".to_owned()));
        };
        let target_id = plan.get("instanceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("discard recovery: plan target"))?;
        let target = self.instance(target_id)?;
        let generation = target.entry_generation;
        let owner = target.owner_seat.clone();
        let name = self.def(target)?.name.clone();
        let source_id = source.id.clone();
        self.purge_mark(&source_id, &json!({"op":"purgeMark", "mark":mark, "amount":1, "exactQuantity":true}),
            &[payer.to_owned()])?;
        self.begin_card_action(&source_id, RECOVERY_ACTION)?;
        self.finish_paid_discard_retrieval(actor, target_id, generation, &owner, &name)
    }
}

const BLACK_OMEGA: [&str; 3] = ["Black Omega Auxiliary", "Black Omega Fighters", "Elite Black Omega"];

pub(super) fn mother_ship_action(behavior_id: &str, action: &DiscardRecoveryAction) -> bool {
    behavior_id == "fleet.mother-ship-alpha"
        && matches!((action.id.as_str(), action.kind),
            ("recover", DiscardRecoveryActionKind::Recover) | ("grow", DiscardRecoveryActionKind::GrowMilitary))
}

impl Engine {
    fn mother_ship_ready(&self, actor: &str, source: &CardInstance, key: &str) -> EngineResult<bool> {
        Ok(self.live_discard_recovery_source(actor, source, key)? && !source.rotated
            && self.can_rotate_card_for_cost(source)?)
    }

    fn mother_ship_discard(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        if !self.mother_ship_ready(actor, source, RECOVERY_ACTION)?
            || self.def(source)?.printed_abilities.military.unwrap_or_default()
                + source.printed_delta.military.unwrap_or_default() < 1
        {
            return Ok(None);
        }
        let Some(card) = self.exact_top_discard(actor)? else { return Ok(None) };
        let definition = self.def(card)?;
        Ok((definition.primary_type == CardType::Fleet && BLACK_OMEGA.contains(&definition.name.as_str()))
            .then_some(card))
    }

    pub(super) fn mother_ship_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values().filter(|source| source.controller_seat == actor && self.in_play(source)) {
            let Some(behavior) = self.behavior(source)? else { continue };
            for action in behavior.discard_recovery_actions.iter().flatten()
                .filter(|action| mother_ship_action(&behavior.id, action))
            {
                let legal = if action.id == "grow" {
                    self.mother_ship_ready(actor, source, "recovery:grow")? && self.hand(actor)?.len() >= 5
                } else {
                    self.mother_ship_discard(actor, source)?.is_some()
                };
                if legal {
                    options.push(json!({"id": format!("recovery:{}:{}", source.id, action.id),
                        "label": format!("{}: {}", self.def(source)?.name, action.label)
                    }));
                }
            }
        }
        Ok(options)
    }

    fn begin_mother_ship_action(&mut self, actor: &str, id: &str, action_id: &str) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That recovery action is unavailable.".to_owned());
        let source = self.instance(id)?;
        let generation = source.entry_generation;
        if action_id == "recover" {
            let target = self.mother_ship_discard(actor, source)?.ok_or_else(unavailable)?;
            let target_id = target.id.clone();
            let target_generation = target.entry_generation;
            let owner = target.owner_seat.clone();
            let name = self.def(target)?.name.clone();
            let resume = literal(json!({
                "flow":"discard-recovery-payment", "sourceId":id, "sourceGeneration":generation,
                "actionId":action_id, "plan":{"instanceId":target_id, "generation":target_generation,
                    "definitionId":target.definition_id, "ownerSeat":owner,
                    "query":{"selection":"top", "types":["fleet"], "names":BLACK_OMEGA}},
            }))?;
            self.choice(json!({"questionSourceId":id, "chooserSeat":actor, "kind":"list",
                "optional":false, "visibility":"public", "prompt":"Recovery", "publicPrompt":"Recovery",
                "options":[], "min":0, "max":0}), resume)?;
            let fleet = self.instance_mut(id)?;
            fleet.printed_delta.military = Some(fleet.printed_delta.military.unwrap_or_default() - 1);
            self.rotate_for_cost(id, actor)?;
            self.begin_card_action(id, RECOVERY_ACTION)?;
            self.finish_paid_discard_retrieval(actor, &target_id, target_generation, &owner, &name)?;
            return self.check_neutralization(id);
        }
        let hand = self.hand(actor)?;
        if !self.mother_ship_ready(actor, source, "recovery:grow")? || hand.len() < 5 {
            return Err(unavailable());
        }
        let mut options = Vec::new();
        let mut saved = Vec::new();
        for card in hand {
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            saved.push(json!({"id":card.id,"generation":card.entry_generation,"key":card.secret_key}));
        }
        let resume = literal(json!({"flow":"discard-recovery-payment", "sourceId":id,
            "sourceGeneration":generation, "actionId":action_id, "marks":[], "hand":saved, "targets":[]
        }))?;
        let public = format!("{} is choosing a payment or target for {}.", self.name(actor), self.def(source)?.name);
        let choice = self.choice(json!({"questionSourceId":id, "chooserSeat":actor, "kind":"list",
            "optional":false, "visibility":"chooser", "prompt":"Rotate and discard 5 hand cards for +1 printed Military",
            "publicPrompt":public, "options":options, "min":5, "max":5}), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_mother_ship_growth(&mut self, actor: &str, answers: &[String], pending: &PendingChoice)
        -> EngineResult<()>
    {
        let changed = || EngineError::Rejected("That recovery source or payment changed.".to_owned());
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| Some(card.entry_generation) == pending.resume.get("sourceGeneration").and_then(Value::as_i64))
            .ok_or_else(changed)?;
        if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "fleet.mother-ship-alpha") {
            return Err(EngineError::Invariant("discard-recovery-payment: no card data defines another grow action"));
        }
        if !self.mother_ship_ready(actor, source, "recovery:grow")? || self.hand(actor)?.len() < 5 {
            return Err(changed());
        }
        let offered = pending.resume.get("hand").and_then(Value::as_array)
            .ok_or(EngineError::Invariant("Mother Ship Alpha: pending hand entries"))?;
        if answers.len() != 5 || answers.iter().collect::<std::collections::BTreeSet<_>>().len() != 5
            || answers.iter().any(|id| {
                !self.state.instances.get(id).is_some_and(|card| {
                    self.zone_seat(card) == actor && card.zone == ZoneName::Hand
                        && offered.iter().any(|saved| {
                            saved["id"].as_str() == Some(id.as_str())
                                && saved["generation"].as_i64() == Some(card.entry_generation)
                                && saved["key"].as_str() == Some(card.secret_key.as_str())
                        })
                })
            })
        {
            return Err(EngineError::Rejected("Choose the required current hand cards.".to_owned()));
        }
        let id = source.id.clone();
        self.rotate_for_cost(&id, actor)?;
        self.begin_card_action(&id, "recovery:grow")?;
        self.with_discard_batch(|engine| {
            for card in answers {
                engine.remove_instance(card, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        let fleet = self.instance_mut(&id)?;
        fleet.printed_delta.military = Some(fleet.printed_delta.military.unwrap_or_default() + 1);
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        self.check_neutralization(&id)
    }
}

pub(super) fn empire_builder_action(behavior_id: &str, action: &DiscardRecoveryAction) -> bool {
    behavior_id == "agenda.empire-builder"
        && matches!((action.id.as_str(), action.kind),
            ("recover", DiscardRecoveryActionKind::Recover) | ("war", DiscardRecoveryActionKind::DeclareWar))
}
