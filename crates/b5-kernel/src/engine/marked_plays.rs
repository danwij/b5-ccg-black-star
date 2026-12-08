//! `observeMarkedCardPlays` (gameplay spine, milestone 2): every card play of this turn is noted
//! once, so that the contacts, mages and First One locations that react to marked cards do so once.
//! The First One locations are translated with their prompt (milestone 24); the contacts and mages
//! are guarded.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    sponsor_sources::AftermathFlag,
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, MarkName, ShadowOrVorlon, TurnRuleKind, js,
};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

/// (vorlon, shadow, Vorlon contacts, (mage, damage)).
type MarkedPlaySides = (bool, bool, Vec<String>, Vec<(String, f64)>);

/// ts: a `markedPlayRecords` entry.
pub(super) struct PlayRecord {
    pub(super) key: String,
    pub(super) definition_id: String,
    pub(super) turn: Option<i64>,
    pub(super) player_seat: String,
}

/// ts: the result of `Engine.offerElderLocationRotate`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ElderOffer {
    Prompt,
    Wait,
    Done,
}

fn side_name(side: ShadowOrVorlon) -> &'static str {
    match side {
        ShadowOrVorlon::Shadow => "shadow",
        ShadowOrVorlon::Vorlon => "vorlon",
    }
}

impl Engine {
    // ts: Engine.restore
    pub(super) fn restore_snapshot(
        &mut self,
        snapshot: crate::model::MatchState,
    ) -> EngineResult<()> {
        *self.state = snapshot;
        // The performer records belong to the old state object.
        self.offers = super::NativeOffers::default();
        if self.state.observed_marked_plays.is_none() {
            let mut observed: Vec<_> = self
                .marked_play_records()?
                .into_iter()
                .map(|record| record.key)
                .collect();
            if !observed.is_empty() {
                observed.sort_by(|a, b| js::compare_utf16(a, b));
                self.state.observed_marked_plays = Some(observed);
            }
        }
        Ok(())
    }

    // ts: Engine.markedPlayRecords
    pub(super) fn marked_play_records(&self) -> EngineResult<Vec<PlayRecord>> {
        let record = |key: String, definition_id: &str, turn: Option<i64>, seat: &str| PlayRecord {
            key,
            definition_id: definition_id.to_owned(),
            turn,
            player_seat: seat.to_owned(),
        };
        let state = &self.state;
        let mut records = Vec::new();
        for play in &state.event_plays {
            records.push(record(
                format!("event:{}", play.id),
                &play.definition_id,
                play.turn,
                &play.player_seat,
            ));
        }
        for play in &state.aftermath_plays {
            records.push(record(
                format!("aftermath:{}", play.id),
                &play.definition_id,
                play.turn,
                &play.player_seat,
            ));
        }
        for play in state.special_card_play_history.iter().flatten() {
            records.push(record(
                format!("special-entry:{}:{}", play.instance_id, play.generation),
                &play.definition_id,
                Some(play.turn),
                &play.player_seat,
            ));
        }
        for (index, play) in state.sponsored_card_history.iter().flatten().enumerate() {
            records.push(record(
                format!("sponsor:{index}"),
                &play.definition_id,
                Some(play.turn),
                &play.player_seat,
            ));
        }
        for conflict in &state.conflicts {
            if conflict.status == ConflictStateStatus::Declared
                || conflict.face_down
                || conflict.recurring_independent == Some(true)
            {
                continue;
            }
            let Some(card_id) = conflict
                .card_instance_id
                .as_deref()
                .filter(|id| !id.is_empty())
            else {
                continue;
            };
            let card = state.instances.get(card_id).ok_or_else(|| EngineError::unsupported_named("markedPlayRecords: a missing conflict card", &conflict.id))?;
            records.push(record(
                format!("conflict:{}", conflict.id),
                &card.definition_id,
                conflict.initiated_turn.or(conflict.declared_turn),
                &conflict.initiator_seat,
            ));
        }
        Ok(records)
    }

    // ts: Engine.definitionProvidesMark
    fn definition_provides_mark(&self, definition_id: &str, mark: MarkName) -> EngineResult<bool> {
        let Some(definition) = self.content.definition(definition_id) else {
            return Ok(false);
        };
        let granted = serde_json::to_value(mark)
            .ok()
            .and_then(|name| name.as_str().map(str::to_owned))
            .ok_or(EngineError::Invariant("a mark without a name"))?;
        let marks = serde_json::to_value((&definition.marks_granted, &definition.printed_marks))
            .map_err(|error| EngineError::InvalidContent(format!("definition marks: {error}")))?;
        Ok((0..2).any(|index| {
            marks
                .get(index)
                .and_then(|record| record.get(&granted))
                .and_then(Value::as_f64)
                .is_some_and(|amount| amount > 0.0)
        }))
    }

    // ts: Engine.observeMarkedCardPlays
    pub(crate) fn observe_marked_card_plays(&mut self) -> EngineResult<()> {
        if self.pending_flow() == Some("elder-location-rotate") {
            return Ok(());
        }
        let mut known: HashSet<String> = self
            .state
            .observed_marked_plays
            .iter()
            .flatten()
            .cloned()
            .collect();
        for play in self.marked_play_records()? {
            if known.contains(&play.key) {
                continue;
            }
            if play.turn == Some(self.state.turn) {
                let reacted = known.contains(&format!("reacted:{}", play.key));
                let (vorlon, shadow, contacts, mages) = self.marked_play_sides(&play.definition_id)?;
                let granted = format!("granted:{}", play.key);
                // These reactions are not direct effects of the card that caused them.
                let recording = self.context.recording_event_effects;
                let conflict = self.context.conflict_reward_context_id.take();
                let aftermath = self.context.aftermath_play_context_id.take();
                let action = self.context.current_source_action_id.take();
                self.context.recording_event_effects = false;
                let reactions = if reacted { Ok(()) } else { self.react_to_marked_play(&contacts, &mages) };
                known.insert(format!("reacted:{}", play.key));
                let offer = reactions.and_then(|()| self.offer_elder_location_rotate(
                    &play.key,
                    &play.player_seat,
                    (vorlon, shadow),
                    !known.contains(&granted),
                ));
                self.context.recording_event_effects = recording;
                self.context.conflict_reward_context_id = conflict;
                self.context.aftermath_play_context_id = aftermath;
                self.context.current_source_action_id = action;
                known.insert(granted);
                if offer? != ElderOffer::Done {
                    self.store_observed_plays(&known);
                    return Ok(());
                }
            }
            known.insert(play.key);
            self.store_observed_plays(&known);
        }
        Ok(())
    }

    /// The probe `elderRotation`: this turn's plays observed anew, then the First One location
    /// prompt answered at option `pick`.
    pub(crate) fn probe_elder_rotation(&mut self, pick: usize) -> EngineResult<Vec<String>> {
        self.state.pending = None;
        self.state.observed_marked_plays = Some(Vec::new());
        self.observe_marked_card_plays()?;
        let mut answered = Vec::new();
        for _ in 0..3 {
            let Some(pending) = self
                .state
                .pending
                .as_ref()
                .filter(|pending| pending.flow() == Some("elder-location-rotate"))
            else {
                break;
            };
            let option = pending
                .options
                .get(pick % pending.options.len().max(1))
                .ok_or(EngineError::Invariant("a probed elder rotation: an option"))?
                .id
                .clone();
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), json!([option]))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(option);
        }
        Ok(answered)
    }

    fn store_observed_plays(&mut self, known: &HashSet<String>) {
        let mut sorted: Vec<String> = known.iter().cloned().collect();
        sorted.sort_by(|a, b| js::compare_utf16(a, b));
        self.state.observed_marked_plays = Some(sorted);
    }

    /// The Vorlon and Shadow sides a play touches, with the Vorlon contacts and the mages that
    /// react to it.
    fn marked_play_sides(
        &self,
        definition_id: &str,
    ) -> EngineResult<MarkedPlaySides> {
        let definition = self.content.definition(definition_id);
        let requires_vorlon = self.definition_played_mark(definition, MarkName::Vorlon)?;
        let requires_shadow = self.definition_played_mark(definition, MarkName::Shadow)?;
        let vorlon = requires_vorlon
            || self.definition_provides_mark(definition_id, MarkName::Vorlon)?;
        let shadow = requires_shadow
            || self.definition_provides_mark(definition_id, MarkName::Shadow)?;
        let mut contacts = Vec::new();
        let mut mages = Vec::new();
        if requires_vorlon || requires_shadow {
            for source in self.state.instances.values() {
                if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                    continue;
                }
                let Some(behavior) = self.behavior(source)? else {
                    continue;
                };
                let Some(character) = behavior.character.as_ref() else { continue };
                if requires_vorlon && character.ready_vorlon_requirement_increase.is_some() {
                    contacts.push(source.id.clone());
                }
                if let Some(damage) = character.damage_on_elder_marked_play {
                    mages.push((source.id.clone(), damage.0));
                }
            }
        }
        Ok((vorlon, shadow, contacts, mages))
    }

    // ts: Engine.observeMarkedCardPlays, the reactions: contacts rotate, mages take damage
    fn react_to_marked_play(&mut self, contacts: &[String], mages: &[(String, f64)]) -> EngineResult<()> {
        for id in contacts {
            if !self.instance(id)?.rotated {
                self.mark_rotated(id)?;
                self.apply_host_damage_when_rotated(id)?;
            }
        }
        for (id, amount) in mages {
            let controller = self.instance(id)?.controller_seat.clone();
            let op = super::helpers::literal(json!({
                "op": "dealDamage", "amount": crate::model::JsNumber(*amount), "attack": false,
            }))?;
            self.apply_ops(&controller, id, &[op], std::slice::from_ref(id))?;
        }
        Ok(())
    }

    // ts: Engine.elderLocations
    fn elder_locations(&self, side: ShadowOrVorlon) -> EngineResult<Vec<&CardInstance>> {
        let mut locations = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.location
                        .as_ref()
                        .and_then(|location| location.elder_play_influence)
                        == Some(side)
                })
            {
                locations.push(source);
            }
        }
        Ok(locations)
    }

    // ts: Engine.canRotateCard, for a First One location rotated as an effect
    fn can_rotate_elder_location(&self, card: &CardInstance, actor: &str) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Location {
            return Err(EngineError::Unsupported(
                "canRotateCard: a First One source that is not a location",
            ));
        }
        if actor == card.controller_seat {
            return self.can_rotate_card_for_cost(card);
        }
        // Another seat's location skips only the unrest restriction.
        if !self.messiah_rotation_allowed(card)? {
            return Ok(false);
        }
        if self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty())
        {
            return Err(EngineError::Unsupported("withEffectRecipient"));
        }
        let blocked = self
            .state
            .immediate_action_burst
            .as_ref()
            .is_some_and(|burst| {
                burst
                    .blocked
                    .iter()
                    .any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
            });
        if unstuck_placeholder(Some(card)) || blocked {
            return Ok(false);
        }
        Ok(!self.host_has_aftermath_flag(card, AftermathFlag::HostCannotAct)?)
    }

    // ts: Engine.grantElderInfluence, with Engine.elderGain for one influence
    pub(crate) fn grant_elder_influence(&mut self, side: ShadowOrVorlon) -> EngineResult<()> {
        if self.state.shadow_vorlon_influence_locked {
            return Ok(());
        }
        let actor = match self.state.active_seat.clone() {
            Some(seat) => seat,
            None => self
                .turn_order()
                .into_iter()
                .next()
                .ok_or(EngineError::Invariant("grantElderInfluence: no seat"))?,
        };
        let limited = !self
            .active_turn_rules(TurnRuleKind::ElderGainLimit)
            .is_empty();
        let kind = match side {
            ShadowOrVorlon::Shadow => "shadowInfluence",
            ShadowOrVorlon::Vorlon => "vorlonInfluence",
        };
        let amount: i64 = if self.additional_conflict_income_forbidden()? {
            0
        } else if limited {
            let mut used = 0.0;
            for op in &self.state.operations {
                let value = serde_json::to_value(op).map_err(|error| {
                    EngineError::Unrepresentable(format!("an operation record: {error}"))
                })?;
                let amount = value.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
                if value.get("kind").and_then(Value::as_str) == Some(kind)
                    && value.get("effectTurn").and_then(Value::as_i64) == Some(self.state.turn)
                    && value.get("reversed").and_then(Value::as_bool) != Some(true)
                    && amount > 0.0
                {
                    used += amount;
                }
            }
            i64::from(used < 1.0)
        } else {
            1
        };
        match side {
            ShadowOrVorlon::Shadow => self.state.shadow_influence += amount,
            ShadowOrVorlon::Vorlon => self.state.vorlon_influence += amount,
        }
        let turn = self.state.turn;
        self.record_benefit_with(
            json!({
                "kind": kind,
                "seatId": actor,
                "amount": amount,
                "effectTurn": turn,
            }),
            limited,
        )?;
        if amount != 0 {
            let name = match side {
                ShadowOrVorlon::Shadow => "The Shadows",
                ShadowOrVorlon::Vorlon => "The Vorlons",
            };
            self.log("public", &format!("{name} gain {amount} influence."), None)?;
        }
        Ok(())
    }

    // ts: Engine.offerElderLocationRotate
    /// `sides` is whether the play touches the Vorlons and the Shadows.
    fn offer_elder_location_rotate(
        &mut self,
        play_key: &str,
        player_seat: &str,
        sides: (bool, bool),
        grant_rotated: bool,
    ) -> EngineResult<ElderOffer> {
        if self.state.shadow_vorlon_influence_locked {
            return Ok(ElderOffer::Done);
        }
        let (vorlon, shadow) = sides;
        let mut ready: Vec<(String, ShadowOrVorlon, i64)> = Vec::new();
        for (side, wanted) in [
            (ShadowOrVorlon::Vorlon, vorlon),
            (ShadowOrVorlon::Shadow, shadow),
        ] {
            if !wanted {
                continue;
            }
            let locations: Vec<(String, bool)> = self
                .elder_locations(side)?
                .into_iter()
                .map(|card| (card.id.clone(), card.rotated))
                .collect();
            if grant_rotated {
                for _ in locations.iter().filter(|(_, rotated)| *rotated) {
                    self.grant_elder_influence(side)?;
                }
            }
            if player_seat.is_empty() {
                continue;
            }
            for (id, rotated) in &locations {
                if *rotated || ready.iter().any(|(entry, _, _)| entry == id) {
                    continue;
                }
                let card = self
                    .state
                    .instances
                    .get(id)
                    .ok_or(EngineError::Invariant("a First One location"))?;
                if self.can_rotate_elder_location(card, player_seat)? {
                    ready.push((id.clone(), side, card.entry_generation));
                }
            }
        }
        if ready.is_empty() || player_seat.is_empty() {
            return Ok(ElderOffer::Done);
        }
        if self.state.pending.is_some() && self.pending_flow() != Some("elder-location-rotate") {
            return Ok(ElderOffer::Wait);
        }
        let mut options = vec![json!({ "id": "decline", "label": "Do not rotate" })];
        let mut entries = Map::new();
        for (id, side, generation) in &ready {
            let card = self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("a First One location"))?;
            options.push(json!({
                "id": format!("loc:{id}:{}", side_name(*side)),
                "label": format!("Rotate {}", self.def(card)?.name),
            }));
            entries.insert(id.clone(), json!(generation));
        }
        let partial = json!({
            "chooserSeat": player_seat,
            "kind": "list",
            "optional": true,
            "visibility": "public",
            "prompt": "Rotate a location so this play gives the matching First Ones 1 influence?",
            "publicPrompt": format!("{} may rotate a First One location.", self.name(player_seat)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("elder-location-rotate"));
        resume.insert("playKey".to_owned(), json!(play_key));
        resume.insert("vorlon".to_owned(), json!(vorlon));
        resume.insert("shadow".to_owned(), json!(shadow));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(ElderOffer::Prompt)
    }

    // ts: Engine.finishElderLocationRotate
    pub(crate) fn finish_elder_location_rotate(
        &mut self,
        actor: &str,
        option: &str,
        resume: &Map<String, Value>,
    ) -> EngineResult<()> {
        let play_key = resume
            .get("playKey")
            .and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("elder rotation: a resume field"))?
            .to_owned();
        let mut seen: HashSet<String> = self
            .state
            .observed_marked_plays
            .iter()
            .flatten()
            .cloned()
            .collect();
        if option != "decline" {
            let mut parts = option.split(':').skip(1);
            let location_id = parts.next().unwrap_or_default().to_owned();
            let side = match parts.next() {
                Some("shadow") => Some(ShadowOrVorlon::Shadow),
                Some("vorlon") => Some(ShadowOrVorlon::Vorlon),
                _ => None,
            };
            let Some(side) = side.filter(|_| !location_id.is_empty()) else {
                return Err(EngineError::Rejected(
                    "That location rotation is not legal.".to_owned(),
                ));
            };
            let generation = resume
                .get("entries")
                .and_then(|entries| entries.get(&location_id))
                .and_then(Value::as_i64);
            let legal = match self.state.instances.get(&location_id) {
                Some(location) => {
                    Some(location.entry_generation) == generation
                        && self
                            .elder_locations(side)?
                            .iter()
                            .any(|entry| entry.id == location.id)
                        && !location.rotated
                        && self.can_rotate_elder_location(location, actor)?
                }
                None => false,
            };
            if !legal {
                return Err(EngineError::Rejected(
                    "That location can no longer rotate.".to_owned(),
                ));
            }
            self.rotate_location_for_effect(&location_id, actor)?;
            self.grant_elder_influence(side)?;
            let sides = (
                super::zones::js_truthy(resume.get("vorlon")),
                super::zones::js_truthy(resume.get("shadow")),
            );
            if self.offer_elder_location_rotate(&play_key, actor, sides, false)?
                == ElderOffer::Prompt
            {
                return Ok(());
            }
        }
        seen.insert(play_key);
        self.store_observed_plays(&seen);
        Ok(())
    }
}
