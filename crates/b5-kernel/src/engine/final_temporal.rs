//! The two Final temporal events: Prolonged Talks and The Third Age.

use serde_json::{Value, json};

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{
    ConflictStateStatus, DrawRecordKind, IdGenerationKey, PendingChoice, ProlongedTalksStage, TalksOrThirdAge, ZoneName,
};

impl Engine {
    // ts: Engine.reverseProlongedTalks, without a new beneficiary; the caller marks the operation reversed
    pub(super) fn reverse_prolonged_talks(&mut self, op: &crate::model::OperationRecord) -> EngineResult<()> {
        let Some(record) = self.state.prolonged_talks.iter_mut().flatten()
            .find(|record| Some(&record.id) == op.rule_effect_id.as_ref() && record.revoked != Some(true))
        else {
            return Ok(());
        };
        if let Some(transfer) = op.prolonged_transfer.as_ref() {
            record.beneficiary = Some(transfer.beneficiary.clone());
            if let Some(original) = self.state.operations.iter_mut().find(|entry| entry.id == transfer.operation_id) {
                original.reversed = false;
            }
            return Ok(());
        }
        record.revoked = Some(true);
        let record = record.clone();
        if self.state.prolonged_talks.iter().flatten().any(|other| {
            other.id != record.id && other.conflict_id == record.conflict_id && other.revoked != Some(true)
        }) {
            return Ok(());
        }
        let target = match record.stage {
            ProlongedTalksStage::Postponed => Some(record.conflict_id),
            ProlongedTalksStage::Reinitiated => record.reinitiated_conflict_id.filter(|id| {
                self.state.conflicts.iter().any(|conflict| {
                    conflict.id == *id && conflict.status == ConflictStateStatus::Initiated
                })
            }),
            ProlongedTalksStage::Waiting | ProlongedTalksStage::Expired => None,
        };
        let Some(conflict) = target.and_then(|id| self.state.conflicts.iter_mut().find(|conflict| {
            conflict.id == id && conflict.prolonged_successor.is_none()
        })) else {
            return Ok(());
        };
        conflict.status = ConflictStateStatus::Canceled;
        conflict.commitments = Vec::new();
        conflict.supplied_strength = Some(Vec::new());
        let card = conflict.card_instance_id.clone().and_then(|id| self.state.instances.get(&id))
            .filter(|card| Some(card.entry_generation) == record.physical_generation && self.in_play(card))
            .map(|card| card.id.clone());
        match card {
            Some(id) => self.remove_instance(&id, ZoneName::Discard),
            None => Ok(()),
        }
    }

    // ts: Engine.applyFinalTemporal
    pub(super) fn apply_final_temporal(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: TalksOrThirdAge,
        targets: &[String],
    ) -> EngineResult<()> {
        if kind == TalksOrThirdAge::ThirdAge {
            return self.draw_third_age(actor, source_id);
        }
        let rejected = || EngineError::Rejected("Choose a current Diplomacy conflict.".to_owned());
        let target = targets.first().ok_or_else(rejected)?;
        let conflict = self.conflict(target).map_err(|_| rejected())?;
        let value = serde_json::to_value(conflict)
            .map_err(|error| EngineError::Unrepresentable(format!("a conflict: {error}")))?;
        if value.get("status").and_then(Value::as_str) != Some("initiated")
            || value.get("type").and_then(Value::as_str) != Some("diplomacy")
        {
            return Err(rejected());
        }
        // Taking Credit's mandatory first resolution overrides this postponement.
        if conflict.behavior_id == "conflict.taking-credit" {
            return Ok(());
        }
        let beneficiary = conflict.initiator_seat.clone();
        let id = format!("prolonged-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let generation = self.instance(source_id)?.entry_generation;
        let record = literal(json!({
            "id": id, "actor": actor, "beneficiary": beneficiary, "sourceId": source_id,
            "sourceGeneration": generation, "conflictId": target, "turn": turn,
            "dueTurn": turn + 1, "grantTurn": turn + 1, "stage": "waiting",
        }))?;
        self.state.prolonged_talks.get_or_insert_default().push(record);
        self.record_benefit(json!({
            "kind": "prolongedTalks", "seatId": beneficiary, "amount": 1,
            "ruleEffectId": id, "conflictId": target, "effectTurn": turn,
        }))
    }

    /// `drawOne` of the top card, or `None` when nothing may be drawn.
    fn draw_third_age_card(&mut self, actor: &str) -> EngineResult<Option<String>> {
        let deck = self.deck(actor);
        let Some(top) = deck.first().cloned() else {
            return Ok(None);
        };
        if self.draws_forbidden(actor)? {
            return Ok(None);
        }
        let context = DrawKind { kind: DrawRecordKind::CardEffect, influence_paid: None };
        Ok(self.draw_one(actor, &deck, context)?.then_some(top))
    }

    // ts: Engine.drawThirdAge
    fn draw_third_age(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut drawn = Vec::new();
        for _ in 0..2 {
            drawn.extend(self.draw_third_age_card(actor)?);
        }
        if !drawn.is_empty() {
            self.instance_mut(source_id)?.event_irreversible_reason =
                Some("Private cards were drawn (REV03).".to_owned());
        }
        let mut years = Vec::new();
        for id in &drawn {
            let definition = &self.instance(id)?.definition_id;
            let year = self
                .content
                .definition(definition)
                .and_then(|card| card.printing_copyright_year)
                .ok_or_else(|| {
                    EngineError::Rejected(
                        "The Third Age requires copyright metadata for the actual printings."
                            .to_owned(),
                    )
                })?;
            years.push(year);
        }
        if drawn.len() == 2 && years.iter().all(|year| *year >= 1999) {
            for _ in 0..2 {
                self.draw_third_age_card(actor)?;
            }
            return Ok(());
        }
        let mut returned = Vec::new();
        let mut options = Vec::new();
        for id in drawn {
            if !self.hand(actor)?.iter().any(|card| card.id == id) {
                continue;
            }
            let card = self.instance(&id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            returned.push(json!({"id": id, "generation": card.entry_generation, "key": card.secret_key}));
        }
        if returned.len() < 2 {
            let Some(first) = options.first().and_then(|option| option.get("id").and_then(Value::as_str)) else {
                return Ok(());
            };
            let first = first.to_owned();
            return self.finish_third_age_return(actor, &Value::Array(returned), &first);
        }
        let Value::Object(resume) = json!({
            "flow": "third-age-order", "actor": actor, "sourceId": source_id,
            "entries": returned,
        }) else {
            return Err(EngineError::Invariant("the third age resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
                "optional": false, "visibility": "chooser",
                "prompt": "Choose which drawn card goes on top of your deck.",
                "publicPrompt": format!("{} is ordering returned cards.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishThirdAgeReturn
    fn finish_third_age_return(
        &mut self,
        actor: &str,
        entries: &Value,
        first: &str,
    ) -> EngineResult<()> {
        let mut ordered: Vec<IdGenerationKey> = serde_json::from_value(entries.clone())
            .map_err(|error| EngineError::Unrepresentable(format!("third age entries: {error}")))?;
        if !ordered.iter().any(|entry| entry.id == first) {
            return Err(EngineError::Rejected(
                "Choose a drawn card for the top of the deck.".to_owned(),
            ));
        }
        ordered.sort_by_key(|entry| entry.id != first);
        for entry in &ordered {
            let held = self.state.instances.get(&entry.id).is_some_and(|card| {
                card.entry_generation == entry.generation && card.secret_key == entry.key
            }) && self.hand(actor)?.iter().any(|card| card.id == entry.id);
            if !held {
                return Err(EngineError::Rejected(
                    "Those drawn cards have left this hand.".to_owned(),
                ));
            }
        }
        let rest = self.deck(actor);
        let mut order = Vec::new();
        for entry in ordered {
            self.move_zone(&entry.id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&entry.id)?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}");
            order.push(entry.id);
        }
        order.extend(rest);
        self.set_deck_order(actor, order)?;
        Ok(())
    }

    // ts: the third-age-order flow of Engine.resolveOptionNative
    pub(super) fn answer_third_age_order(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        if pending.resume.get("actor").and_then(Value::as_str) != Some(actor) {
            return Err(EngineError::Rejected(
                "That private return belongs to another player.".to_owned(),
            ));
        }
        let source = pending.resume.get("sourceId").and_then(Value::as_str);
        if !source.is_some_and(|id| self.state.instances.contains_key(id)) {
            return Err(EngineError::Rejected("The Third Age source is missing.".to_owned()));
        }
        let entries = pending
            .resume
            .get("entries")
            .ok_or(EngineError::Invariant("the third age entries are missing"))?;
        self.finish_third_age_return(actor, entries, selected)?;
        self.state.pending = None;
        if self.finish_copied_event_choice(actor)? {
            return Ok(());
        }
        self.prompt_action(false)
    }
}
