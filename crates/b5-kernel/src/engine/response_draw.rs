//! The response window at the start of the Draw round (the `search-draw` trigger). Only Meddling
//! With the Unknown answers it.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, literal},
};
use crate::model::{
    CardInstance, ConflictStateStatus, ContinuityCardPolicy, DeferredPoliticalRulesKind, PendingChoice, PhaseName,
    SearchMeddleTargets, ZoneName,
};
use serde_json::{Map, Value, json};

pub(crate) const TRIGGER: &str = "search-draw";

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.searchReactionMeddleTargets
    /// The players whose play this turn skips a round of the next turn.
    pub(super) fn search_reaction_meddle_targets(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        if self.state.phase != PhaseName::Draw
            || !source.face_down
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || self.contingency_host_live(source).is_none()
        {
            return Ok(Vec::new());
        }
        let turn = self.state.turn;
        let mut targets: Vec<String> = Vec::new();
        for rule in self.state.deferred_political_rules.iter().flatten() {
            if rule.kind == DeferredPoliticalRulesKind::SkipReady
                && rule.turn == turn + 1
                && rule.settled != Some(true)
                && self.state.event_plays.iter().any(|play| {
                    Some(&play.id) == rule.event_play_id.as_ref()
                        && play.source_instance_id.as_deref() == Some(rule.source_id.as_str())
                        && play.player_seat == rule.actor
                        && play.turn == Some(turn)
                        && !play.reversed
                })
            {
                targets.push(rule.actor.clone());
            }
        }
        if self.state.skip_action_round_until_turn == Some(turn + 1) {
            for conflict in &self.state.conflicts {
                if conflict.won == Some(true)
                    && conflict.status == ConflictStateStatus::Resolved
                    && conflict.declared_turn == Some(turn)
                    && conflict.card_instance_id.as_deref().is_some_and(|id| !id.is_empty())
                    && super::content::get_behavior(Some(&conflict.behavior_id))?.is_some_and(|behavior| {
                        behavior.conflict.as_ref().is_some_and(|rule| rule.skip_action_round_if_won == Some(true))
                    })
                {
                    targets.push(conflict.initiator_seat.clone());
                }
            }
        }
        let mut result: Vec<String> = Vec::new();
        for actor in targets {
            if !result.contains(&actor)
                && active_factions(&self.state).any(|seat| seat.seat_id == actor)
                && !self.state.search_meddle_targets.iter().flatten().any(|used| used.target == actor && used.turn == turn)
            {
                result.push(actor);
            }
        }
        Ok(result)
    }

    // ts: Engine.contingencyMatchesTrigger, for `search-draw`
    fn matches_draw_response(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            behavior.contingency.as_ref().and_then(|c| c.continuity_policy) == Some(ContinuityCardPolicy::MeddleUnknown)
        }) && self.reveal_affordable(card)?
            && !self.bluff_reveal_banned(card)
            && !self.search_reaction_meddle_targets(card)?.is_empty())
    }

    /// Open the window when a card can answer it; whether it opened.
    pub(super) fn open_draw_responses(&mut self) -> EngineResult<bool> {
        let mut matches = false;
        for card in self.state.instances.values() {
            if card.face_down
                && crate::model::js::truthy_str(card.attached_to.as_deref())
                && self.matches_draw_response(card)?
            {
                matches = true;
                break;
            }
        }
        if matches {
            // ts: Engine.openResponses
            self.state.trigger_serial += 1;
            self.state.revealed_this_trigger = Vec::new();
            self.state.response_queue = self.turn_order();
            self.state.response_index = 0;
            self.prompt_draw_response()?;
        }
        Ok(matches)
    }

    // ts: Engine.promptResponse with Engine.finishResponseWindow, for `search-draw`
    fn prompt_draw_response(&mut self) -> EngineResult<()> {
        let index = usize::try_from(self.state.response_index)
            .map_err(|_| EngineError::Invariant("promptResponse: a negative index"))?;
        let Some(seat_id) = self.state.response_queue.get(index).cloned() else {
            self.state.response_queue = Vec::new();
            return self.search_reaction_finish_draw_start();
        };
        let mut options = vec![json!({ "id": "decline", "label": "Decline to reveal" })];
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat != seat_id
                || !card.face_down
                || !crate::model::js::truthy_str(card.attached_to.as_deref())
                || !self.matches_draw_response(card)?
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

    // ts: Engine.resolveResponse, for `search-draw`
    pub(super) fn resolve_draw_response(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        if option.starts_with("captain-search:") {
            return rejected("Captain search requires an attack.");
        }
        let Some(id) = option.strip_prefix("reveal:") else {
            self.state.response_index += 1;
            return self.prompt_draw_response();
        };
        let generation = pending.resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let Some(card) = self.state.instances.get(id)
            .filter(|card| card.controller_seat == actor && generation == Some(card.entry_generation))
        else {
            return rejected("That contingency cannot be revealed.");
        };
        if !self.matches_draw_response(card)? {
            return rejected("That contingency cannot be revealed now.");
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return rejected("That contingency already answered this occurrence.");
        }
        let options = self.search_reaction_meddle_targets(card)?.into_iter()
            .map(|seat| json!({ "id": seat, "label": self.name(&seat) })).collect();
        let definition = card.definition_id.clone();
        self.state.revealed_this_trigger.push(definition);
        self.continuity_prompt_with(actor, id, "search-meddle-target", options, Map::new(), false)
    }

    // ts: Engine.searchReactionChoice, search-meddle-target and search-meddle-draw
    pub(super) fn finish_search_meddle(
        &mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        self.continuity_entry_current(pending)?;
        if kind == "search-meddle-target" {
            let source = self.instance(source_id)?;
            if !self.search_reaction_meddle_targets(source)?.iter().any(|seat| seat == option) {
                return rejected("That player no longer qualifies for Meddling With the Unknown.");
            }
            let controller = source.controller_seat.clone();
            let turn = self.state.turn;
            self.state.search_meddle_targets.get_or_insert_default()
                .push(SearchMeddleTargets { target: option.to_owned(), turn });
            self.agenda_round_reveal(source_id, &controller)?;
            self.instance_mut(source_id)?.face_down = false;
            self.remove_instance(source_id, ZoneName::Discard)?;
            let loss = literal(json!({ "op": "loseInfluence", "amount": 2 }))?;
            self.apply_ops(actor, source_id, &[loss], &[format!("seat:{option}")])?;
            let options = vec![
                json!({ "id": "decline", "label": "Do not draw" }),
                json!({ "id": "draw", "label": "Draw four cards" }),
            ];
            return self.continuity_prompt_with(actor, source_id, "search-meddle-draw", options, Map::new(), true);
        }
        match option {
            "draw" => {
                let draw = literal(json!({ "op": "drawCards", "amount": 4 }))?;
                self.apply_ops(actor, source_id, &[draw], &[])?;
            }
            "decline" => {}
            _ => return rejected("Choose whether to draw four cards."),
        }
        self.state.pending = None;
        self.prompt_draw_response()
    }

    /// The check every `continuity-card` answer starts with: its source has not re-entered, and the turn is the same.
    pub(super) fn continuity_entry_current(&self, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id));
        if source.is_none_or(|source| resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation))
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected("That effect entry expired.");
        }
        Ok(())
    }
}
