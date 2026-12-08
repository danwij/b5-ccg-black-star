//! Look at the top cards of a deck and put them back in a chosen order.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{DeckOrHand, IdGenerationKey, PendingChoice};

impl Engine {
    // ts: Engine.beginDeckOrderInspection
    pub(super) fn begin_deck_order_inspection(
        &mut self,
        actor: &str,
        source_id: &str,
        deck_seat: &str,
        amount: usize,
    ) -> EngineResult<()> {
        let mut entries = Vec::new();
        let mut names = Vec::new();
        let mut positions = Vec::new();
        for (position, id) in (0_i64..).zip(self.deck(deck_seat).into_iter().take(amount)) {
            let card = self.instance(&id)?;
            positions.push((position, card.definition_id.clone()));
            names.push(self.def(card)?.name.clone());
            entries.push(json!({"id": id, "key": card.secret_key, "generation": card.entry_generation}));
        }
        if entries.is_empty() {
            return Ok(());
        }
        self.remember_deck_positions(actor, deck_seat, &positions)?;
        let cards: Vec<IdGenerationKey> = literal(Value::Array(entries.clone()))?;
        self.begin_inspection_review(actor, source_id, &cards, &names, DeckOrHand::Deck)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.resume.insert(
                "inspectionNext".to_owned(),
                json!({"kind": "order", "deckSeat": deck_seat, "entries": entries}),
            )?;
        }
        Ok(())
    }

    // ts: Engine.validateInspectedDeckPrefix
    /// The position and definition of each inspected card, still on top of the deck in order.
    pub(super) fn inspected_deck_prefix(
        &self,
        deck_seat: &str,
        entries: &[IdGenerationKey],
    ) -> EngineResult<Vec<(i64, String)>> {
        let deck = self.deck(deck_seat);
        let mut positions = Vec::new();
        for (index, (position, entry)) in (0_i64..).zip(entries).enumerate() {
            let card = deck
                .get(index)
                .filter(|id| **id == entry.id)
                .and_then(|id| self.state.instances.get(id))
                .filter(|card| {
                    card.owner_seat == deck_seat
                        && card.secret_key == entry.key
                        && card.entry_generation == entry.generation
                })
                .ok_or_else(|| {
                    EngineError::Rejected("The inspected deck cards changed.".to_owned())
                })?;
            positions.push((position, card.definition_id.clone()));
        }
        Ok(positions)
    }

    // ts: Engine.promptInspectedDeckOrder
    pub(super) fn prompt_inspected_deck_order(
        &mut self,
        actor: &str,
        source_id: &str,
        deck_seat: &str,
        entries: &Value,
        ordered: &[String],
        after: Option<&str>,
    ) -> EngineResult<()> {
        let cards: Vec<IdGenerationKey> = literal(entries.clone())?;
        let positions = self.inspected_deck_prefix(deck_seat, &cards)?;
        self.remember_deck_positions(actor, deck_seat, &positions)?;
        if cards.len() < 2 {
            return after.map_or(Ok(()), |id| self.finish_telepathic_inspection(id));
        }
        let mut options = Vec::new();
        for (index, card) in cards.iter().enumerate() {
            if !ordered.contains(&card.id) {
                let name = &self.def(self.instance(&card.id)?)?.name;
                options.push(json!({
                    "id": card.id,
                    "label": format!("{name} (original position {})", index + 1),
                }));
            }
        }
        let Value::Object(mut resume) = json!({
            "flow": "inspection-order", "sourceId": source_id, "deckSeat": deck_seat,
            "entries": entries, "ordered": ordered,
        }) else {
            return Err(EngineError::Invariant("a deck order resume is not an object"));
        };
        if let Some(after) = after {
            resume.insert("afterConflictId".to_owned(), json!(after));
        }
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": format!("Choose position {} from the top of the deck.", ordered.len() + 1),
                "publicPrompt": format!("{} is ordering inspected cards.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the inspection-order flow of Engine.resolveOptionNative
    pub(super) fn answer_inspection_order(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let after = pending.resume.get("afterConflictId").and_then(Value::as_str);
        let field = |name: &str| {
            pending
                .resume
                .get(name)
                .ok_or(EngineError::Invariant("a deck order field is missing"))
        };
        let entries = field("entries")?;
        let deck_seat: String = literal(field("deckSeat")?.clone())?;
        let source: String = literal(field("sourceId")?.clone())?;
        let mut ordered: Vec<String> = literal(field("ordered")?.clone())?;
        let cards: Vec<IdGenerationKey> = literal(entries.clone())?;
        let positions = self.inspected_deck_prefix(&deck_seat, &cards)?;
        self.remember_deck_positions(actor, &deck_seat, &positions)?;
        if !cards.iter().any(|card| card.id == selected) || ordered.iter().any(|id| id == selected) {
            return Err(EngineError::Rejected("Choose an unplaced inspected card.".to_owned()));
        }
        ordered.push(selected.to_owned());
        if ordered.len() != cards.len() {
            return self.prompt_inspected_deck_order(actor, &source, &deck_seat, entries, &ordered, after);
        }
        let mut order = ordered.clone();
        order.extend(
            self.state.deck_order.get(&deck_seat).into_iter().flatten().skip(cards.len()).cloned(),
        );
        self.set_deck_order(&deck_seat, order)?;
        let mut positions = Vec::new();
        for (position, id) in (0_i64..).zip(&ordered) {
            positions.push((position, self.instance(id)?.definition_id.clone()));
        }
        self.remember_deck_positions(actor, &deck_seat, &positions)?;
        after.map_or(Ok(()), |id| self.finish_telepathic_inspection(id))
    }
}
