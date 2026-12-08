//! `promptResponseParticipation`: the response window after a fleet joins a conflict, with
//! its `response-participation` trigger in `contingencyMatchesTrigger` and
//! `finishResponseWindow`. Revealing a card in this window is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, ContinuityCardPolicy, ResponseCardPolicy,
    ResponseParticipation, SupportOrOppose,
};
use serde_json::{Map, Value, json};

pub(crate) const TRIGGER: &str = "response-participation";

impl Engine {
    // ts: Engine.promptResponseParticipation
    /// Whether the window opened.
    pub(crate) fn prompt_response_participation(
        &mut self, actor: &str, card_id: &str, conflict_id: &str, role: SupportOrOppose,
    ) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        if self.def(card)?.primary_type != CardType::Fleet {
            return Ok(false);
        }
        let generation = card.entry_generation;
        self.state.response_participation = Some(ResponseParticipation {
            actor: actor.to_owned(),
            source_id: card_id.to_owned(),
            generation,
            conflict_id: conflict_id.to_owned(),
            role,
        });
        let conflict_card = self.state.conflicts.iter().find(|c| c.id == conflict_id)
            .and_then(|c| c.card_instance_id.clone());
        let ordinary = role == SupportOrOppose::Oppose
            && self.state.instances.values().any(|cot| {
                cot.face_down && self.in_play(cot) && conflict_card.is_some() && cot.attached_to == conflict_card
            });
        let mut no_return = false;
        for cot in self.state.instances.values() {
            if self.reaction_no_return_participant(cot)?.is_some() {
                no_return = true;
                break;
            }
        }
        if !ordinary && !no_return {
            self.state.response_participation = None;
            return Ok(false);
        }
        // ts: Engine.openResponses
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_participation_response()?;
        Ok(true)
    }

    // ts: Engine.reactionNoReturnFleet, for `response-participation`
    fn reaction_no_return_participant(&self, card: &CardInstance) -> EngineResult<Option<String>> {
        if self.continuity_kind(card)? != Some(ContinuityCardPolicy::NoReturn)
            || !card.face_down || !self.in_play(card) || self.host_text_blanked(card)?
        {
            return Ok(None);
        }
        let Some(host) = self.contingency_host_live(card) else { return Ok(None) };
        if self.def(host)?.primary_type != CardType::Location {
            return Ok(None);
        }
        let Some(pending) = self.state.response_participation.as_ref() else { return Ok(None) };
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == pending.conflict_id) else { return Ok(None) };
        let targets_host = conflict.target_location_id.as_deref() == Some(host.id.as_str())
            && conflict.target_location_generation.is_none_or(|at| at == host.entry_generation)
            || conflict.target_card_id.as_deref() == Some(host.id.as_str())
                && conflict.target_card_generation.is_none_or(|at| at == host.entry_generation);
        if pending.role != SupportOrOppose::Support || conflict.status != ConflictStateStatus::Initiated || !targets_host {
            return Ok(None);
        }
        let Some(fleet) = self.state.instances.get(&pending.source_id).filter(|f| f.entry_generation == pending.generation) else {
            return Ok(None);
        };
        Ok((self.in_play(fleet) && self.def(fleet)?.primary_type == CardType::Fleet).then(|| fleet.id.clone()))
    }

    // ts: Engine.contingencyMatchesTrigger, for `response-participation`
    fn matches_participation_response(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let contingency = behavior.as_ref().and_then(|b| b.contingency.as_ref());
        if self.bluff_reveal_banned(card) {
            return Ok(false);
        }
        match contingency.and_then(|c| c.continuity_policy) {
            Some(ContinuityCardPolicy::NoReturn) => return Ok(self.reaction_no_return_participant(card)?.is_some()),
            Some(_) => return Ok(false),
            None => {}
        }
        if contingency.is_some_and(|c| c.response_policy.is_some()) {
            // ts: Engine.responseContingencyEligible, for `response-participation`
            let Some(host) = self.contingency_host_live(card) else { return Ok(false) };
            if self.host_text_blanked(card)? {
                return Ok(false);
            }
            let Some(pending) = self.state.response_participation.as_ref() else { return Ok(false) };
            let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == pending.conflict_id) else { return Ok(false) };
            let source = self.instance(&pending.source_id)?;
            return Ok(self.response_kind(Some(card))? == Some(ResponseCardPolicy::TacticalError)
                && pending.role == SupportOrOppose::Oppose
                && conflict.r#type == "military"
                && conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                && self.def(source)?.primary_type == CardType::Fleet);
        }
        // An ordinary contingency's trigger is never `response-participation`.
        Ok(false)
    }

    // ts: Engine.promptResponse with Engine.finishResponseWindow, for `response-participation`
    pub(crate) fn prompt_participation_response(&mut self) -> EngineResult<()> {
        let index = usize::try_from(self.state.response_index)
            .map_err(|_| EngineError::Invariant("promptResponse: a negative index"))?;
        let Some(seat_id) = self.state.response_queue.get(index).cloned() else {
            self.state.response_queue = Vec::new();
            if let Some(pending) = self.state.response_participation.take() {
                self.after_action(&pending.actor, true)?;
            }
            return Ok(());
        };
        let mut options = vec![json!({ "id": "decline", "label": "Decline to reveal" })];
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat != seat_id || !card.face_down || card.attached_to.is_none()
                || !self.matches_participation_response(card)?
                || self.state.revealed_this_trigger.contains(&card.definition_id)
            {
                continue;
            }
            options.push(json!({ "id": format!("reveal:{}", card.id), "label": format!("Reveal {}", self.def(card)?.name) }));
            entries.insert(card.id.clone(), Value::from(card.entry_generation));
            revealable.push(card.id.clone());
        }
        self.prompt_response_choice(&seat_id, TRIGGER, options, entries, &revealable)
    }

    // ts: Engine.resolveResponse, for `response-participation`
    pub(crate) fn resolve_participation_response(&mut self, option: &str) -> EngineResult<()> {
        if option.starts_with("captain-search:") {
            return Err(EngineError::Rejected("Captain search requires an attack.".to_owned()));
        }
        if option.starts_with("reveal:") {
            return Err(EngineError::Unsupported("promptResponseParticipation: a reveal"));
        }
        self.state.response_index += 1;
        self.prompt_participation_response()
    }
}
