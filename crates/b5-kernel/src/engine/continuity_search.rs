//! The continuity searches (Legacy, the Quadrant, Incarnate): `continuityOrderedSearch`, its
//! candidates and the `search` answer of `finishContinuityCard`.

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    CardInstanceContinuityReturn, CardInstanceContinuityReturnKind, CardType, JsNumber, NextActionEventProtections,
    PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.continuitySearchCandidates
    /// The ids of the actor's deck and discard entries a continuity search of `kind` may take.
    pub(crate) fn continuity_search_candidates(&self, actor: &str, source_id: &str, kind: &str) -> EngineResult<Vec<String>> {
        let source = self.instance(source_id)?;
        let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        let mut out = Vec::new();
        for card in self.state.instances.values() {
            if self.zone_seat(card) != actor || !matches!(card.zone, ZoneName::Deck | ZoneName::Discard) {
                continue;
            }
            let definition = self.def(card)?;
            let deck = card.zone == ZoneName::Deck;
            let legal = match kind {
                "incarnate" => match host {
                    Some(host) => deck
                        && definition.primary_type == CardType::Character
                        && self.can_named_replace_with_search(host, card, true)?,
                    None => false,
                },
                "government" => deck
                    && definition.primary_type == CardType::Fleet
                    && definition.printed_race.as_deref() == Some(faction(&self.state, actor)?.race.as_str())
                    && self.identity_allows(&definition, Some(actor))?
                    && !self.plague_bans(&definition)?
                    && !self.entry_mark_gain_prohibited(&definition, actor)?
                    && self.flagship_control_allowed(card, actor)?,
                "quadrant" => {
                    deck && definition.primary_type == CardType::Fleet
                        && definition.printed_race.as_deref() == Some("Narn")
                        && {
                            let mut in_hand = card.clone();
                            in_hand.zone = ZoneName::Hand;
                            self.can_sponsor(faction(&self.state, actor)?, &in_hand, false, true)?
                        }
                }
                "legacy" => deck && definition.primary_type == CardType::Aftermath,
                "accident" => definition.primary_type == CardType::Event && definition.name == "Accident",
                _ => definition.primary_type == CardType::Event
                    && self.behavior(card)?.is_some_and(|behavior| matches!(behavior.id.as_str(),
                        "event.diplomatic-blunder" | "event.lack-of-subtlety" | "event.psychic-blunder")),
            };
            if legal {
                out.push(card.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.continuityOrderedSearch
    /// Deck candidates in deck order, then the actor's discard candidates; a private prompt, or a
    /// shuffle when nothing matches.
    pub(crate) fn continuity_ordered_search(&mut self, actor: &str, source_id: &str, kind: &str, first: bool) -> EngineResult<()> {
        let candidates = self.continuity_search_candidates(actor, source_id, kind)?;
        let mut ordered: Vec<String> = self.deck(actor).into_iter().filter(|id| candidates.contains(id)).collect();
        for card in self.state.instances.values() {
            if card.owner_seat == actor && card.zone == ZoneName::Discard && candidates.contains(&card.id) {
                ordered.push(card.id.clone());
            }
        }
        if first {
            ordered.truncate(1);
        }
        if ordered.is_empty() {
            return self.shuffle_owned_deck(actor, "continuity-search");
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &ordered {
            let card = self.instance(id)?;
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("continuity-card"));
        resume.insert("kind".to_owned(), json!("search"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(source.entry_generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        if let Some(play) = self.context.aftermath_play_context_id.as_ref() {
            resume.insert("aftermathPlayId".to_owned(), json!(play));
        }
        resume.insert("searchKind".to_owned(), json!(kind));
        if let Some(trace) = self.doomed_search_source(actor, source_id)? {
            resume.insert("trace".to_owned(), trace);
        }
        resume.insert("entries".to_owned(), Value::Object(entries));
        if let Some(action) = self.context.current_source_action_id.as_ref() {
            resume.insert("actionId".to_owned(), json!(action));
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": format!("Choose an effect of {name}."),
            "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishContinuityCard, search
    pub(crate) fn finish_continuity_search(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        if !self.state.instances.get(&source_id).is_some_and(|source| {
            resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
        }) {
            return Err(EngineError::Rejected("That effect entry expired.".to_owned()));
        }
        let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
        let Some(card) = self.state.instances.get(option).filter(|card| entry == Some(card.entry_generation)) else {
            return Err(EngineError::Rejected("That selected entry changed.".to_owned()));
        };
        let search_kind = match resume.get("searchKind") {
            Some(Value::String(kind)) => kind.clone(),
            Some(value) => value.to_string(),
            None => "undefined".to_owned(),
        };
        let from_deck = card.zone == ZoneName::Deck;
        let from_discard = card.zone == ZoneName::Discard;
        if !self.continuity_search_candidates(actor, &source_id, &search_kind)?.iter().any(|id| id == option) {
            return Err(EngineError::Rejected("That search card is no longer eligible.".to_owned()));
        }
        if search_kind == "quadrant" {
            self.enter_play_by(option, ZoneName::Support, actor, actor, EntryMethod::PutIntoPlay)?;
            let turn = self.state.turn;
            let card = self.instance_mut(option)?;
            card.continuity_return = Some(Box::new(CardInstanceContinuityReturn {
                generation: JsNumber(card.entry_generation as f64),
                turn: JsNumber(turn as f64),
                kind: CardInstanceContinuityReturnKind::Quadrant,
            }));
        } else if from_discard {
            let retrieve = literal(json!({"op": "retrieveDiscardToHand"}))?;
            self.apply_ops(actor, &source_id, &[retrieve], &[option.to_owned()])?;
        } else {
            self.finish_search(actor, &[option])?;
            self.record_doomed_search(actor, option, pending)?;
        }
        if search_kind == "incarnate" {
            let seats: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
            let protections = self.state.next_action_event_protections.get_or_insert_with(Vec::new);
            for seat in seats {
                protections.push(NextActionEventProtections {
                    protected_seat: actor.to_owned(),
                    actor_seat: seat,
                    event_name: Some("Doomed Expedition".to_owned()),
                });
            }
        }
        if search_kind == "quadrant" || !from_deck {
            self.shuffle_owned_deck(actor, "continuity-search")?;
        }
        if self.state.pending_discard_retrieval.is_some() {
            return self.open_discard_retrieve_responses();
        }
        Ok(())
    }
}
