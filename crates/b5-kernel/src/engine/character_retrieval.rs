//! A character's retrieval action (gameplay spine, milestone 40): `retrieve-card:` from the deck
//! or the discard pile, its hand cost and its search. Attaching the found card to the ambassador
//! stays refused by name.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    traits::babylon5_fleet,
};
use crate::model::{
    CardInstance, CardType, CharacterBehaviorRetrievalAction as Retrieval,
    CharacterBehaviorRetrievalActionFilter as Filter, DeckOrDiscard, FirstOrChoose,
    PendingChoice, PremonitionReplaysResumeStackType, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `/Babylon\s+4/i`
fn mentions_babylon_four(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.match_indices("babylon").any(|(at, word)| {
        lower.get(at + word.len()..).is_some_and(|rest| {
            let after = rest.trim_start();
            after.len() < rest.len() && after.starts_with('4')
        })
    })
}

impl Engine {
    fn retrieval_card(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("a retrieval card"))
    }

    fn retrieval_spec(&self, source: &CardInstance) -> EngineResult<Option<Retrieval>> {
        Ok(self
            .behavior(source)?
            .and_then(|b| b.character.as_ref()?.retrieval_action.clone()))
    }

    // ts: Engine.retrievalLabel
    pub(crate) fn retrieval_label(&self, source: &CardInstance) -> EngineResult<String> {
        let spec = self
            .retrieval_spec(source)?
            .ok_or(EngineError::Invariant("a retrieval without a behavior"))?;
        let mut label = "Rotate".to_owned();
        if spec.discard_source == Some(true) {
            label.push_str(" and discard this character");
        }
        if let Some(amount) = spec.influence.map(|n| n.0).filter(|n| *n != 0.0) {
            label.push_str(&format!(", apply {amount} influence"));
        }
        if let Some(amount) = spec.lose_influence.map(|n| n.0).filter(|n| *n != 0.0) {
            label.push_str(&format!(", lose {amount} influence"));
        }
        if let Some(kind) = spec.discard_hand_type {
            let kind = serde_json::to_value(kind)
                .map_err(|error| EngineError::Unrepresentable(format!("a card type: {error}")))?;
            label.push_str(&format!(
                ", discard a hand {}",
                kind.as_str().unwrap_or_default()
            ));
        }
        label.push_str(match spec.from {
            DeckOrDiscard::Deck => " to search the deck",
            DeckOrDiscard::Discard => " to recover a contingency",
        });
        Ok(label)
    }

    // ts: Engine.characterServiceReady
    pub(crate) fn character_service_ready(
        &self,
        actor: &str,
        source: &CardInstance,
        action: &str,
    ) -> EngineResult<bool> {
        Ok(self.character_action_authority(actor, source)?
            && self.in_play(source)
            && !self.character_action_rotated(source)?
            && ((!source.neutralized && source.neutralized_at_turn != Some(self.state.turn))
                || self.leaders_world_theo_allowed(source)?)
            && !self.host_text_blanked(source)?
            && !self.action_banned(source, action)?
            && self.can_rotate_for_activation(source, actor)?)
    }

    // ts: Engine.characterRetrievalLegal
    pub(crate) fn character_retrieval_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(spec) = self.retrieval_spec(source)? else {
            return Ok(false);
        };
        let seat = faction(&self.state, actor)?;
        if !self.character_service_ready(actor, source, "retrieve-card")?
            || self.payment_spendable(seat)?
                < spec.influence.map_or(0.0, |n| n.0) + self.host_rotate_influence_cost(source)?
        {
            return Ok(false);
        }
        if let Some(loss) = spec.lose_influence.map(|n| n.0).filter(|n| *n != 0.0)
            && (seat.influence_rating as f64) - loss < 3.0
        {
            return Ok(false);
        }
        if let Some(kind) = spec.discard_hand_type
            && self.retrieval_hand_cards(actor, kind)?.is_empty()
        {
            return Ok(false);
        }
        Ok(spec.from != DeckOrDiscard::Discard
            || !self.retrieval_matches(actor, &spec)?.is_empty())
    }

    fn retrieval_hand_cards(
        &self,
        actor: &str,
        kind: CardType,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.hand(actor)? {
            if self.def(card)?.primary_type == kind {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.characterRetrievalMatches
    pub(crate) fn retrieval_matches(&self, actor: &str, spec: &Retrieval) -> EngineResult<Vec<String>> {
        let cards: Vec<&CardInstance> = match spec.from {
            DeckOrDiscard::Deck => self
                .deck(actor)
                .iter()
                .map(|id| self.retrieval_card(id))
                .collect::<EngineResult<_>>()?,
            DeckOrDiscard::Discard => self
                .state
                .instances
                .values()
                .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Discard)
                .collect(),
        };
        let mut matches = Vec::new();
        for card in cards {
            let definition = self.def(card)?;
            let found = match spec.filter {
                Filter::Babylon4Text => mentions_babylon_four(
                    definition
                        .effective_text_by_ruleset
                        .get(&self.state.manifest.ruleset_id)
                        .unwrap_or(&definition.printed_text),
                ),
                Filter::PsiBonusEvent => {
                    definition.primary_type == CardType::Event
                        && self.behavior(card)?.is_some_and(|b| {
                            b.event
                                .as_ref()
                                .is_some_and(|e| e.psi_specific_modifier == Some(true))
                        })
                }
                Filter::Named => Some(&definition.name) == spec.name.as_ref(),
                Filter::Contingency => definition.primary_type == CardType::Contingency,
                Filter::BabylonFleet => babylon5_fleet(&definition),
                Filter::HomeDefenseFleet => {
                    definition.primary_type == CardType::Fleet
                        && self.behavior(card)?.is_some_and(|b| {
                            b.fleet
                                .as_ref()
                                .is_some_and(|f| f.home_defense_only == Some(true))
                        })
                }
            };
            if !found {
                continue;
            }
            if spec.attach_ambassador == Some(true) {
                let Some(host) = self.ambassador_card(faction(&self.state, actor)?) else {
                    continue;
                };
                if !self.in_play(host)
                    || !self.identity_allows(&definition, None)?
                    || !self.enhancement_attachment_legal(card, host)?
                {
                    continue;
                }
            }
            matches.push(card.id.clone());
        }
        Ok(matches)
    }

    /// The id, entry generation and secret key a choice remembers of each offered card.
    fn retrieval_entries(&self, ids: &[String]) -> EngineResult<(Vec<Value>, Vec<Value>)> {
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for id in ids {
            let card = self.retrieval_card(id)?;
            options.push(json!({ "id": id, "label": self.def(card)?.name }));
            entries.push(json!({
                "id": id,
                "generation": card.entry_generation,
                "key": card.secret_key,
            }));
        }
        Ok((options, entries))
    }

    fn prompt_retrieval(
        &mut self,
        source_id: &str,
        actor: &str,
        (visibility, prompt, public): (&str, &str, String),
        options: Vec<Value>,
        resume: Vec<(&str, Value)>,
    ) -> EngineResult<()> {
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": visibility,
            "prompt": prompt,
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume: Map<String, Value> = resume
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect();
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.beginCharacterRetrieval
    /// `payment` is the hand card chosen for the cost, with the choice that offered it.
    pub(crate) fn begin_character_retrieval(
        &mut self,
        actor: &str,
        source_id: &str,
        payment: Option<(&str, &PendingChoice)>,
    ) -> EngineResult<()> {
        let source = self.retrieval_card(source_id)?;
        if !self.character_retrieval_legal(actor, source)? {
            return rejected("That retrieval cost is unavailable.");
        }
        let spec = self
            .retrieval_spec(source)?
            .ok_or(EngineError::Invariant("a retrieval without a behavior"))?;
        let generation = source.entry_generation;
        if let Some(kind) = spec.discard_hand_type
            && payment.is_none()
        {
            let ids: Vec<String> = self
                .retrieval_hand_cards(actor, kind)?
                .iter()
                .map(|card| card.id.clone())
                .collect();
            let (options, entries) = self.retrieval_entries(&ids)?;
            let public = format!("{} is choosing a retrieval cost.", self.name(actor));
            return self.prompt_retrieval(
                source_id,
                actor,
                (
                    "chooser",
                    "Choose a fleet from your hand to discard as a cost.",
                    public,
                ),
                options,
                vec![
                    ("flow", json!("character-retrieval-cost")),
                    ("sourceId", json!(source_id)),
                    ("generation", json!(generation)),
                    ("entries", Value::Array(entries)),
                ],
            );
        }
        let discarded = match (spec.discard_hand_type, payment) {
            (Some(kind), Some((id, pending))) => {
                let paid = match self.state.instances.get(id) {
                    Some(card) => {
                        card.zone == ZoneName::Hand
                            && self.zone_seat(card) == actor
                            && self.def(card)?.primary_type == kind
                            && offered(pending, card)
                    }
                    None => false,
                };
                if !paid {
                    return rejected("That hand payment changed.");
                }
                Some(id.to_owned())
            }
            _ => None,
        };
        if let Some(error) = self.pay_influence(actor, spec.influence.map_or(0.0, |n| n.0))? {
            return rejected(&error);
        }
        if let Some(loss) = spec.lose_influence.map(|n| n.0).filter(|n| *n != 0.0) {
            self.lose_rating(actor, loss, 3.0)?;
        }
        self.begin_card_action(source_id, "retrieve-card")?;
        self.rotate_for_cost(source_id, actor)?;
        self.with_discard_batch(|engine| {
            if let Some(id) = &discarded {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            if spec.discard_source == Some(true) {
                engine.remove_instance(source_id, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        let mut chosen = self.retrieval_matches(actor, &spec)?;
        if spec.selection == FirstOrChoose::First {
            chosen.truncate(1);
        }
        if chosen.is_empty() {
            if spec.from == DeckOrDiscard::Deck {
                self.finish_search(actor, &[])?;
            }
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let ambassador = match spec.attach_ambassador {
            Some(true) => self
                .ambassador_card(faction(&self.state, actor)?)
                .map(|card| (card.id.clone(), card.entry_generation)),
            _ => None,
        };
        let (options, entries) = self.retrieval_entries(&chosen)?;
        let trace = json!({
            "sourceId": source_id,
            "sourceGeneration": self.retrieval_card(source_id)?.entry_generation,
        });
        let spec_value = serde_json::to_value(&spec)
            .map_err(|error| EngineError::Unrepresentable(format!("a retrieval: {error}")))?;
        let mut resume = vec![
            ("flow", json!("character-retrieval-search")),
            ("trace", trace),
            ("spec", spec_value),
            ("entries", Value::Array(entries)),
        ];
        if let Some((id, generation)) = ambassador {
            resume.push(("ambassadorId", json!(id)));
            resume.push(("ambassadorGeneration", json!(generation)));
        }
        let (visibility, prompt) = match spec.from {
            DeckOrDiscard::Deck => ("chooser", "Choose a matching card from your deck."),
            DeckOrDiscard::Discard => ("public", "Choose a contingency from your discard pile."),
        };
        let public = format!("{} is completing a retrieval.", self.name(actor));
        self.prompt_retrieval(source_id, actor, (visibility, prompt, public), options, resume)
    }

    // ts: Engine.finishCharacterRetrievalChoice
    pub(crate) fn finish_character_retrieval(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if pending.flow() == Some("character-retrieval-cost") {
            let source_id = pending.resume.get("sourceId").and_then(Value::as_str);
            let generation = pending.resume.get("generation").and_then(Value::as_i64);
            let source = source_id
                .and_then(|id| self.state.instances.get(id))
                .filter(|card| Some(card.entry_generation) == generation)
                .map(|card| card.id.clone());
            let Some(source) = source else {
                return rejected("That retrieval source changed.");
            };
            return self.begin_character_retrieval(actor, &source, Some((option, pending)));
        }
        let spec: Retrieval = literal(
            pending
                .resume
                .get("spec")
                .cloned()
                .ok_or(EngineError::Invariant("a search without its retrieval"))?,
        )?;
        let eligible = match self.state.instances.get(option) {
            Some(card) => {
                offered(pending, card)
                    && self
                        .retrieval_matches(actor, &spec)?
                        .iter()
                        .any(|id| id == option)
            }
            None => false,
        };
        if !eligible {
            return rejected("That search entry changed.");
        }
        if spec.attach_ambassador == Some(true) {
            let host = self.ambassador_card(faction(&self.state, actor)?)
                .filter(|host| {
                    pending.resume.get("ambassadorId").and_then(Value::as_str) == Some(host.id.as_str())
                        && pending.resume.get("ambassadorGeneration").and_then(Value::as_i64) == Some(host.entry_generation)
                })
                .map(|host| host.id.clone());
            let Some(host) = host else {
                return rejected("That ambassador entry changed.");
            };
            self.enter_play_by(option, ZoneName::Support, actor, actor, super::entry::EntryMethod::PutIntoPlay)?;
            self.instance_mut(option)?.attached_to = Some(host);
            self.finish_search(actor, &[])?;
        } else if spec.from == DeckOrDiscard::Deck {
            self.finish_search(actor, &[option])?;
            self.record_doomed_search(actor, option, pending)?;
        } else {
            self.note_chance(actor, true)?;
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
            let card = self.retrieval_card(option)?;
            let retrieval = literal(json!({
                "cardId": option,
                "seatId": actor,
                "generation": card.entry_generation,
                "ownerSeat": card.owner_seat,
            }))?;
            self.state.pending_discard_retrieval = Some(retrieval);
            return self.open_discard_retrieve_responses();
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.recordDoomedSearch, for one card
    pub(super) fn record_doomed_search(
        &mut self,
        actor: &str,
        id: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(Value::Object(trace)) = pending.resume.get("trace") else {
            return Ok(());
        };
        let mut row = trace.clone();
        let card = self.retrieval_card(id)?;
        for (key, value) in [
            ("actor", json!(actor)),
            ("turn", json!(self.state.turn)),
            ("sequence", json!(self.state.sequence)),
            (
                "cards",
                json!([{ "id": id, "generation": card.entry_generation, "key": card.secret_key }]),
            ),
        ] {
            row.insert(key.to_owned(), value);
        }
        let row = literal(Value::Object(row))?;
        self.state.doomed_searches.get_or_insert_default().push(row);
        Ok(())
    }
}

/// Whether the choice offered this entry of `card`.
fn offered(pending: &PendingChoice, card: &CardInstance) -> bool {
    pending
        .resume
        .get("entries")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .any(|entry| {
            entry.get("id").and_then(Value::as_str) == Some(card.id.as_str())
                && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                && entry.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
        })
}

#[cfg(test)]
mod tests {
    #[test]
    fn babylon_four_text() {
        assert!(super::mentions_babylon_four("The Babylon  4 station"));
        assert!(!super::mentions_babylon_four("Babylon4, then Babylon 5"));
    }
}
