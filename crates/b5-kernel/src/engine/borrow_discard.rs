//! Borrowing the first discarded character of another player's pile until the turn ends.

use serde_json::{Value, json};

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{
    ActivatedBehaviorOrderedDiscard, ActivatedBehaviorTarget, IdGeneration, PendingChoice,
    PremonitionReplaysResumeStackType, ZoneName,
};

impl Engine {
    /// The borrow ability of this entry, when it is usable: whether it rotates the source.
    fn borrow_source(&self, actor: &str, source: &IdGeneration) -> EngineResult<Option<bool>> {
        let Some(card) = self
            .state
            .instances
            .get(&source.id)
            .filter(|card| card.entry_generation == source.generation)
        else {
            return Ok(None);
        };
        let behavior = self.behavior(card)?;
        let Some(ability) = behavior
            .as_deref()
            .and_then(|behavior| super::action_options::activated_of(behavior))
        else {
            return Ok(None);
        };
        if ability.ordered_discard != Some(ActivatedBehaviorOrderedDiscard::BorrowCharacter)
            || ability.target != ActivatedBehaviorTarget::NoneValue
            || ability.end_ready_influence_cost.is_some()
            || !ability.ops.is_empty()
            || !self.ordered_discard_source_legal(actor, card, ability)?
            || ability.rotate && !self.can_rotate_for_activation(card, actor)?
        {
            return Ok(None);
        }
        Ok(Some(ability.rotate))
    }

    // ts: Engine.beginOrderedDiscardAction, borrow-character
    pub(super) fn begin_borrow_discard(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let source = IdGeneration {
            id: id.to_owned(),
            generation: self.instance(id)?.entry_generation,
        };
        if self.borrow_source(actor, &source)?.is_none() {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        }
        self.prompt_ordered_discard_target(
            actor,
            &source,
            None,
            ActivatedBehaviorOrderedDiscard::BorrowCharacter,
        )
    }

    // ts: Engine.finishOrderedDiscardAction, borrow-character
    /// False when the answered choice belongs to another discard ability.
    pub(super) fn finish_borrow_discard(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        target_id: &str,
    ) -> EngineResult<bool> {
        let (Some(source_id), Some(generation)) = (
            pending.resume.get("sourceId").and_then(Value::as_str),
            pending.resume.get("sourceGeneration").and_then(Value::as_i64),
        ) else {
            return Ok(false);
        };
        let source = IdGeneration { id: source_id.to_owned(), generation };
        let Some(rotate) = self.borrow_source(actor, &source)? else {
            return Ok(false);
        };
        let changed = || EngineError::Rejected("That discard source or target changed.".to_owned());
        let target = self
            .ordered_discard_candidates(actor, ActivatedBehaviorOrderedDiscard::BorrowCharacter)?
            .into_iter()
            .find(|card| card.id == target_id)
            .ok_or_else(changed)?;
        let offered = pending
            .resume
            .get("entries")
            .and_then(Value::as_array)
            .is_some_and(|entries| {
                entries.iter().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(target_id)
                        && entry.get("generation").and_then(Value::as_i64)
                            == Some(target.entry_generation)
                        && entry.get("owner").and_then(Value::as_str)
                            == Some(target.owner_seat.as_str())
                })
            });
        if !offered {
            return Err(changed());
        }
        let (owner, definition_id, generation) = (
            target.owner_seat.clone(),
            target.definition_id.clone(),
            target.entry_generation,
        );
        let marks = serde_json::to_value(&self.def(target)?.printed_marks)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        if rotate {
            self.rotate_for_cost(&source.id, actor)?;
        }
        self.begin_card_action(&source.id, "activate:default")?;
        // A new entry has printed values, not the prior entry's marks, control or damage.
        let fresh_id = self.make_instance(&owner, &definition_id, ZoneName::Hand)?;
        let mut fresh = self
            .state
            .instances
            .remove(&fresh_id)
            .ok_or(EngineError::Invariant("a borrowed character: the fresh card"))?;
        self.move_zone(target_id, ZoneName::Hand)?;
        fresh.id = target_id.to_owned();
        fresh.entry_generation = generation;
        fresh.marks = literal(marks)?;
        *self.instance_mut(target_id)? = fresh;
        self.enter_play_by(target_id, ZoneName::Support, actor, actor, EntryMethod::ReturnToPlay)?;
        let record = literal(json!({
            "instanceId": target_id, "generation": self.instance(target_id)?.entry_generation,
            "turn": self.state.turn, "ownerSeat": owner,
        }))?;
        self.state.borrowed_discard_characters.get_or_insert_default().push(record);
        let summary = format!(
            "{} retrieves {} from its owner's discard pile.",
            self.def(self.instance(&source.id)?)?.name,
            self.def(self.instance(target_id)?)?.name,
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        Ok(true)
    }
}
