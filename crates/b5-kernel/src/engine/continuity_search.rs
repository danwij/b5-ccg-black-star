//! The continuity searches (Legacy, the Quadrant, Incarnate): `continuityOrderedSearch`, its
//! candidates and the `search` answer of `finishContinuityCard`; and the Zathras round of
//! "Not the One" (`continuityNextZathras` with its `zathras` and `zathras-target` answers).

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    CardInstanceContinuityReturn, CardInstanceContinuityReturnKind, CardType, ContinuityNotOne, JsNumber,
    NextActionEventProtections, PendingChoice, ZoneName,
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

    // ts: Engine.applyContinuityCard, not-one
    pub(crate) fn begin_not_one(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let generation = self.instance(source_id)?.entry_generation;
        self.state.continuity_not_one = Some(ContinuityNotOne {
            actor: actor.to_owned(),
            source_id: source_id.to_owned(),
            generation,
            turn: self.state.turn,
            cursor: 0,
            passes: 0,
        });
        self.continuity_next_zathras()
    }

    /// The seat whose Zathras chance it is: `order[q.cursor % order.length]`.
    fn zathras_seat(order: &[String], cursor: i64) -> Option<&String> {
        let length = i64::try_from(order.len()).ok().filter(|length| *length != 0)?;
        order.get(usize::try_from(cursor.rem_euclid(length)).ok()?)
    }

    // ts: Engine.continuityNextZathras
    pub(crate) fn continuity_next_zathras(&mut self) -> EngineResult<()> {
        let Some(round) = self.state.continuity_not_one.clone() else {
            return Ok(());
        };
        let order = self.turn_order();
        if !self.state.instances.get(&round.source_id).is_some_and(|source| {
            round.generation == source.entry_generation && round.turn == self.state.turn
        }) {
            return Err(EngineError::Rejected("That Zathras round expired.".to_owned()));
        }
        let length = i64::try_from(order.len()).map_err(|_| EngineError::Invariant("the turn order length"))?;
        for _ in 0..=order.len() {
            let round = self.state.continuity_not_one.as_ref().ok_or(EngineError::Invariant("the Zathras round"))?;
            if round.passes >= length {
                self.state.continuity_not_one = None;
                return Ok(());
            }
            let seat = Self::zathras_seat(&order, round.cursor).cloned().unwrap_or_default();
            let mut cards = Vec::new();
            for card in controlled(&self.state.instances, &seat) {
                if self.in_play(card)
                    && self.is_current_zathras_character(card)?
                    && self.character_service_ready(&seat, card, "not-one")?
                {
                    cards.push(card);
                }
            }
            if cards.is_empty() {
                let round = self.state.continuity_not_one.as_mut().ok_or(EngineError::Invariant("the Zathras round"))?;
                round.passes += 1;
                round.cursor += 1;
                continue;
            }
            let mut options = vec![json!({"id": "pass", "label": "Pass"})];
            let mut entries = Map::new();
            for card in &cards {
                options.push(json!({"id": card.id, "label": format!("Rotate {}", self.def(card)?.name)}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let mut data = Map::new();
            data.insert("entries".to_owned(), Value::Object(entries));
            return self.continuity_prompt_with(&seat, &round.source_id.clone(), "zathras", options, data, false);
        }
        Ok(())
    }

    // ts: Engine.finishContinuityCard, zathras and zathras-target
    pub(crate) fn finish_zathras(&mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let Some(source) = self.state.instances.get(&source_id).filter(|source| {
            resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
        }) else {
            return Err(EngineError::Rejected("That effect entry expired.".to_owned()));
        };
        let source_name = self.def(source)?.name.clone();
        let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
        let selected = |engine: &Self| -> EngineResult<String> {
            match engine.state.instances.get(option).filter(|card| entry == Some(card.entry_generation)) {
                Some(card) => Ok(card.id.clone()),
                None => Err(EngineError::Rejected("That selected entry changed.".to_owned())),
            }
        };
        if kind == "zathras" {
            let order = self.turn_order();
            let Some(round) = self.state.continuity_not_one.clone()
                .filter(|round| Self::zathras_seat(&order, round.cursor).is_some_and(|seat| seat == actor))
            else {
                return Err(EngineError::Rejected("It is another player's Zathras chance.".to_owned()));
            };
            if option == "pass" {
                let round = self.state.continuity_not_one.as_mut().ok_or(EngineError::Invariant("the Zathras round"))?;
                round.passes += 1;
                round.cursor += 1;
                return self.continuity_next_zathras();
            }
            let card_id = selected(self)?;
            let card = self.instance(&card_id)?;
            if !self.is_current_zathras_character(card)? || !self.character_service_ready(actor, card, "not-one")? {
                return Err(EngineError::Rejected("Choose a ready Zathras.".to_owned()));
            }
            self.rotate_by_controller(&card_id, actor, RotationPurpose::Cost)?;
            self.begin_card_action(&card_id, "not-one")?;
            let mut targets = Vec::new();
            for card in self.state.instances.values() {
                if self.in_play(card)
                    && card.converted_card_type.is_none()
                    && self.def(card)?.primary_type == CardType::Character
                    && !card.rotated
                    && !card.neutralized
                    && !self.event_host_protected(&round.actor, Some(&card.id), Some("character"), Some(&source_name))?
                    && self.can_rotate_card(card, actor, RotationPurpose::Effect)?
                {
                    targets.push(card);
                }
            }
            if targets.is_empty() {
                let round = self.state.continuity_not_one.as_mut().ok_or(EngineError::Invariant("the Zathras round"))?;
                round.passes = 0;
                round.cursor += 1;
                return self.continuity_next_zathras();
            }
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in &targets {
                options.push(json!({"id": card.id, "label": format!("Rotate {}", self.def(card)?.name)}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let mut data = Map::new();
            data.insert("entries".to_owned(), Value::Object(entries));
            return self.continuity_prompt_with(actor, &source_id, "zathras-target", options, data, false);
        }
        let round = self.state.continuity_not_one.clone();
        let card_id = selected(self)?;
        let card = self.instance(&card_id)?;
        let Some(round) = round else {
            return Err(EngineError::Rejected("Choose a ready character.".to_owned()));
        };
        if !self.in_play(card)
            || card.rotated
            || card.neutralized
            || card.converted_card_type.is_some()
            || self.def(card)?.primary_type != CardType::Character
            || self.event_host_protected(&round.actor, Some(&card.id), Some("character"), Some(&source_name))?
        {
            return Err(EngineError::Rejected("Choose a ready character.".to_owned()));
        }
        let actor_seat = actor.to_owned();
        let source = source_id.clone();
        self.record_intervention(&source_id, move |engine| {
            engine.rotate_by_controller(&card_id, &actor_seat, RotationPurpose::Effect)?;
            let card = engine.instance(&card_id)?;
            let mut record = Map::new();
            record.insert("kind".to_owned(), json!("forcedRotation"));
            record.insert("seatId".to_owned(), json!(card.controller_seat));
            record.insert("amount".to_owned(), json!(1));
            record.insert("targetInstanceId".to_owned(), json!(card.id));
            record.insert("targetEntryGeneration".to_owned(), json!(card.entry_generation));
            if let Some(sequence) = card.rotation_sequence {
                record.insert("effectSequence".to_owned(), json!(sequence));
            }
            record.insert("effectTurn".to_owned(), json!(engine.state.turn));
            record.insert("sourceInstanceId".to_owned(), json!(source));
            engine.record_benefit(Value::Object(record))
        })?;
        let round = self.state.continuity_not_one.as_mut().ok_or(EngineError::Invariant("the Zathras round"))?;
        round.passes = 0;
        round.cursor += 1;
        self.continuity_next_zathras()
    }
}
