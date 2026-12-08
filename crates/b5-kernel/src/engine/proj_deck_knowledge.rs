//! Seat projection: what a seat knows about the remaining decks.
use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{
    CardInstance, DeckKnowledge, DeckKnowledgeKnownPositions, DeckKnowledgeRemaining, DeckList,
    ZoneName,
};
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::HashSet;

/// One card record that `remainingDeckKnowledge` consumes (the TypeScript `knownCards` item).
pub(super) struct KnownCard {
    pub(super) view_ref: String,
    pub(super) owner_seat: String,
    pub(super) zone: ZoneName,
    pub(super) definition_id: String,
}

impl Engine {
    // ts: Engine.handFilteringPreviews passes the authorized reconstruction's original ownership.
    pub(super) fn imperial_quote_deck_knowledge(
        &self, actor: &str, authorized: &Self,
    ) -> EngineResult<DeckKnowledge> {
        let known: Vec<_> = authorized.state.instances.values().map(|card| KnownCard {
            view_ref: card.id.clone(),
            owner_seat: card.owner_seat.clone(),
            zone: card.zone,
            definition_id: card.definition_id.clone(),
        }).collect();
        let total = i64::try_from(self.deck(actor).len())
            .map_err(|_| EngineError::Unrepresentable("deck length".to_owned()))?;
        let submitted = self.state.submitted_deck_lists.as_ref().and_then(|lists| lists.get(actor));
        let positions = self.state.deck_observations.as_ref().and_then(|all| all.get(actor))
            .and_then(|decks| decks.get(actor)).map(Vec::as_slice).unwrap_or_default();
        Ok(remaining_deck_knowledge(actor, submitted, &known, total, positions))
    }

    // ts: Engine.projectDeckKnowledge
    pub(crate) fn project_deck_knowledge(
        &self,
        actor: &str,
        known: &dyn Fn(&CardInstance) -> bool,
    ) -> EngineResult<Value> {
        let mut cards = Vec::new();
        for card in self.state.instances.values().filter(|card| known(card)) {
            let owner_seat = if matches!(
                card.zone,
                ZoneName::Hand | ZoneName::Deck | ZoneName::Submitted | ZoneName::Crusade
            ) {
                self.zone_seat(card).to_owned()
            } else {
                card.owner_seat.clone()
            };
            cards.push(KnownCard {
                view_ref: card.id.clone(),
                owner_seat,
                zone: card.zone,
                definition_id: card.definition_id.clone(),
            });
        }

        let observations = self
            .state
            .deck_observations
            .as_ref()
            .and_then(|all| all.get(actor));
        let mut seats: Vec<&str> = vec![actor];
        if let Some(observed) = observations {
            for id in observed.keys() {
                if !seats.contains(&id.as_str()) {
                    seats.push(id.as_str());
                }
            }
        }
        let submitted = self
            .state
            .submitted_deck_lists
            .as_ref()
            .and_then(|lists| lists.get(actor));

        let mut out = Vec::new();
        for id in seats {
            if !self.state.factions.iter().any(|faction| faction.seat_id == id) {
                continue;
            }
            let deck_list = if id == actor { submitted } else { None };
            let total_cards = i64::try_from(self.deck(id).len())
                .map_err(|_| EngineError::Unrepresentable("deck length".to_owned()))?;
            let known_positions: &[DeckKnowledgeKnownPositions] = observations
                .and_then(|observed| observed.get(id))
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let knowledge =
                remaining_deck_knowledge(id, deck_list, &cards, total_cards, known_positions);
            out.push(
                serde_json::to_value(&knowledge)
                    .map_err(|error| EngineError::Unrepresentable(format!("deck knowledge: {error}")))?,
            );
        }
        Ok(Value::Array(out))
    }
}

// ts: remainingDeckKnowledge (deck-knowledge.ts)
/// Only consumes authorized card records and observations; never a real draw pile.
pub(super) fn remaining_deck_knowledge(
    deck_seat: &str,
    submitted: Option<&DeckList>,
    known_cards: &[KnownCard],
    total_cards: i64,
    known_positions: &[DeckKnowledgeKnownPositions],
) -> DeckKnowledge {
    // Counts are integers from safe model fields, so i64 arithmetic matches the JavaScript Map math.
    let mut counts: IndexMap<String, i64> = IndexMap::new();
    for entry in submitted.into_iter().flat_map(|list| list.cards.iter()) {
        let current = counts.get(&entry.definition_id).copied().unwrap_or(0);
        counts.insert(entry.definition_id.clone(), current.saturating_add(entry.count));
    }

    let mut seen: HashSet<&str> = HashSet::new();
    let mut inconsistent = false;
    for card in known_cards {
        if seen.contains(card.view_ref.as_str())
            || card.owner_seat != deck_seat
            || card.zone == ZoneName::Deck
            || card.definition_id.is_empty()
        {
            continue;
        }
        seen.insert(card.view_ref.as_str());
        let current = counts.get(&card.definition_id).copied().unwrap_or(0);
        if current < 1 {
            inconsistent = true;
        }
        counts.insert(card.definition_id.clone(), (current - 1).max(0));
    }

    let available = counts
        .values()
        .fold(0i64, |sum, count| sum.saturating_add(*count));
    let unaccounted_cards = available.saturating_sub(total_cards).saturating_abs();
    let composition_exact = submitted.is_some() && !inconsistent && available == total_cards;

    let remaining = submitted.map(|_| {
        counts
            .iter()
            .filter(|(_, count)| **count > 0)
            .map(|(definition_id, count)| DeckKnowledgeRemaining {
                definition_id: definition_id.clone(),
                count: *count,
                minimum_count: if inconsistent || available < total_cards {
                    0
                } else {
                    count.saturating_sub(unaccounted_cards).max(0)
                },
            })
            .collect::<Vec<_>>()
    });

    DeckKnowledge {
        deck_seat: deck_seat.to_owned(),
        total_cards,
        composition_exact,
        unaccounted_cards,
        remaining,
        known_positions: known_positions
            .iter()
            .filter(|position| position.position >= 0 && position.position < total_cards)
            .cloned()
            .collect(),
    }
}
