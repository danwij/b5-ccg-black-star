//! The Illegal Raid branch of the resolved conflict's private search.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{CardType, ConflictBehaviorSearchOutcome, ConflictStateStatus, PendingChoice};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.searchOutcomeCards (raid)
    fn raid_search_cards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let own_race = &faction(&self.state, actor)?.race;
        let mut cards = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && (definition.name == "Natchok Var"
                    || (self.race(card)?.is_some_and(|race| !race.is_empty())
                        && !self.loyal_to(card, Some("Neutral"))?
                        && !self.loyal_to(card, Some(own_race))?))
            {
                cards.push(id);
            }
        }
        Ok(cards)
    }

    // ts: Engine.beginSearchOutcome (raid, after the common outcome checks)
    pub(super) fn begin_raid_outcome(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let card_ids = self.raid_search_cards(&actor)?;
        if card_ids.is_empty() {
            self.conflict_mut(id)?.search_outcome_done = Some(true);
            self.mark_raid_search("A conflict shuffled a deck (REV01).");
            self.finish_search(&actor, &[])?;
            self.finish_raid_gain(id)?;
            return Ok(false);
        }

        let source = conflict.card_instance_id.as_deref()
            .ok_or(EngineError::Invariant("a Raid conflict has no card source"))?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in card_ids {
            let card = self.instance(&id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id, json!(card.entry_generation));
        }
        let partial = json!({
            "questionSourceId": source,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Choose a character from your deck.",
            "publicPrompt": format!("{} is searching their deck.", self.name(&actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("search-outcome")),
            ("conflictId".to_owned(), json!(id)),
            ("turn".to_owned(), json!(self.state.turn)),
            ("kind".to_owned(), json!("raid")),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishSearchOutcome (raid)
    pub(super) fn finish_raid_outcome(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if pending.resume.get("kind").and_then(Value::as_str) != Some("raid") {
            return Err(EngineError::Unsupported("finishSearchOutcome"));
        }
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let valid = self.state.conflicts.iter().any(|conflict| {
            conflict.id == id
                && conflict.initiator_seat == actor
                && conflict.status == ConflictStateStatus::Resolved
                && !conflict.search_outcome_done.unwrap_or(false)
        }) && self.state.resolving_conflict_id.as_deref() == Some(id)
            && pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if !valid {
            return Err(EngineError::Rejected("That result changed.".to_owned()));
        }

        let generation = pending.resume.get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if self.state.instances.get(option).map(|card| card.entry_generation) != generation
            || !self.raid_search_cards(actor)?.iter().any(|id| id == option)
        {
            return Err(EngineError::Rejected("That deck entry changed.".to_owned()));
        }
        self.with_conflict_benefit(id, |engine| {
            engine.mark_raid_search("A conflict searched and shuffled a private deck (REV01/REV03).");
            engine.finish_search(actor, &[option])
        })?;
        self.conflict_mut(id)?.search_outcome_done = Some(true);
        self.finish_raid_gain(id)?;
        self.continue_resolved_conflict(id)
    }

    fn mark_raid_search(&mut self, reason: &str) {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(id) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(&id, reason);
        }
    }

    // ts: Engine.finishRaidGain
    fn finish_raid_gain(&mut self, id: &str) -> EngineResult<()> {
        if !self.printed_conflict_is(id, |conflict| {
            conflict.search_outcome == Some(ConflictBehaviorSearchOutcome::Raid)
        })? {
            return Ok(());
        }
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        if self.state.isa.exists && !self.active_isa_members().contains(&actor) {
            return Ok(());
        }
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a Raid reward has no card source"))?;
        let gain = literal(json!({"op": "gainInfluence", "amount": 1}))?;
        self.with_conflict_benefit(id, |engine| engine.apply_ops(&actor, &source, &[gain], &[]))
    }
}
