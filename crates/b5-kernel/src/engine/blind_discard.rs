//! Shuffle the discard pile and put random cards from it under the deck, unseen.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    random::random_shuffle,
};
use crate::model::ZoneName;

impl Engine {
    // ts: Engine.applyApplicableOps, the blindDiscardToDeck op, with Engine.concealInDeck
    pub(super) fn blind_discard_to_deck(&mut self, actor: &str, amount: i64) -> EngineResult<()> {
        let pile: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Discard)
            .map(|card| card.id.clone())
            .collect();
        let count = usize::try_from(amount)
            .ok()
            .filter(|count| *count <= pile.len())
            .ok_or_else(|| EngineError::Rejected("Not enough discard cards.".to_owned()))?;
        let label = format!("blind-discard:{actor}:{}", self.state.sequence);
        let shuffled = random_shuffle(&mut self.state, pile, &label)?;
        self.state
            .discard_order
            .get_or_insert_default()
            .insert(actor.to_owned(), shuffled.clone())?;
        if let Some(unknown) = self.state.discard_unknown.as_mut() {
            unknown.remove(actor);
        }
        // TypeScript deletes every pile entry, then re-adds them in the shuffled order.
        let mut removed = Vec::new();
        for id in &shuffled {
            if let Some(card) = self.state.instances.remove(id) {
                removed.push((id.clone(), card));
            }
        }
        for (id, card) in removed {
            self.state.instances.insert(id, card)?;
        }
        let hidden: Vec<String> = shuffled.into_iter().take(count).collect();
        self.conceal_in_deck(actor, hidden)?;
        let summary = format!(
            "{} shuffles their discard pile and places {amount} random cards on the bottom of their deck without looking.",
            self.name(actor)
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.concealInDeck
    pub(super) fn conceal_in_deck(&mut self, actor: &str, ids: Vec<String>) -> EngineResult<()> {
        let mut order: Vec<String> = self
            .state
            .deck_order
            .get(actor)
            .into_iter()
            .flatten()
            .filter(|id| !ids.contains(id))
            .cloned()
            .collect();
        for id in &ids {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.controller_seat = card.owner_seat.clone();
            card.secret_key = format!("deck-{actor}-{serial}");
        }
        order.extend(ids);
        self.set_deck_order(actor, order)?;
        Ok(())
    }
}
