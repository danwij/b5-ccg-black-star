//! `observeMarkedCardPlays` (gameplay spine, milestone 2): every card play of this turn is noted
//! once, so that the contacts, mages and First One locations that react to marked cards do so once.
//! Reactions that would act are guarded.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{ConflictStateStatus, MarkName, ShadowOrVorlon, js};
use std::collections::HashSet;

/// ts: a `markedPlayRecords` entry.
struct PlayRecord {
    key: String,
    definition_id: String,
    turn: Option<i64>,
}

impl Engine {
    // ts: Engine.markedPlayRecords
    fn marked_play_records(&self) -> EngineResult<Vec<PlayRecord>> {
        let record = |key: String, definition_id: &str, turn: Option<i64>| PlayRecord {
            key,
            definition_id: definition_id.to_owned(),
            turn,
        };
        let state = &self.state;
        let mut records = Vec::new();
        for play in &state.event_plays {
            records.push(record(
                format!("event:{}", play.id),
                &play.definition_id,
                play.turn,
            ));
        }
        for play in &state.aftermath_plays {
            records.push(record(
                format!("aftermath:{}", play.id),
                &play.definition_id,
                play.turn,
            ));
        }
        for play in state.special_card_play_history.iter().flatten() {
            records.push(record(
                format!("special-entry:{}:{}", play.instance_id, play.generation),
                &play.definition_id,
                Some(play.turn),
            ));
        }
        for (index, play) in state.sponsored_card_history.iter().flatten().enumerate() {
            records.push(record(
                format!("sponsor:{index}"),
                &play.definition_id,
                Some(play.turn),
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
            let card = state.instances.get(card_id).ok_or(EngineError::Unsupported(
                "markedPlayRecords: a missing conflict card",
            ))?;
            records.push(record(
                format!("conflict:{}", conflict.id),
                &card.definition_id,
                conflict.initiated_turn.or(conflict.declared_turn),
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
                .and_then(serde_json::Value::as_f64)
                .is_some_and(|amount| amount > 0.0)
        }))
    }

    // ts: Engine.observeMarkedCardPlays
    pub(crate) fn observe_marked_card_plays(&mut self) -> EngineResult<()> {
        if self.pending_flow() == Some("elder-location-rotate") {
            return Ok(());
        }
        let mut seen: Vec<String> = self.state.observed_marked_plays.clone().unwrap_or_default();
        let mut known: HashSet<String> = seen.iter().cloned().collect();
        seen.clear();
        let mut changed = false;
        for play in self.marked_play_records()? {
            if known.contains(&play.key) {
                continue;
            }
            if play.turn == Some(self.state.turn) {
                self.react_to_marked_play(&play.definition_id, known.contains(&format!("reacted:{}", play.key)))?;
                known.insert(format!("reacted:{}", play.key));
                known.insert(format!("granted:{}", play.key));
            }
            known.insert(play.key);
            changed = true;
        }
        if changed {
            let mut sorted: Vec<String> = known.into_iter().collect();
            sorted.sort_by(|a, b| js::compare_utf16(a, b));
            self.state.observed_marked_plays = Some(sorted);
        }
        Ok(())
    }

    /// The contacts, mages and First One locations that answer one of this turn's plays.
    fn react_to_marked_play(&self, definition_id: &str, reacted: bool) -> EngineResult<()> {
        let definition = self.content.definition(definition_id);
        let requires_vorlon = self.definition_played_mark(definition, MarkName::Vorlon)?;
        let requires_shadow = self.definition_played_mark(definition, MarkName::Shadow)?;
        let vorlon = requires_vorlon
            || self.definition_provides_mark(definition_id, MarkName::Vorlon)?;
        let shadow = requires_shadow
            || self.definition_provides_mark(definition_id, MarkName::Shadow)?;
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.face_down {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            if !reacted && (requires_vorlon || requires_shadow) {
                let character = behavior.character.as_ref();
                let contact = requires_vorlon
                    && !source.rotated
                    && character.is_some_and(|c| c.ready_vorlon_requirement_increase.is_some());
                let mage =
                    character.is_some_and(|c| c.damage_on_elder_marked_play.is_some());
                if (contact || mage) && !self.host_text_blanked(source)? {
                    return Err(EngineError::Unsupported(
                        "observeMarkedCardPlays: a reaction to a marked play",
                    ));
                }
            }
            // offerElderLocationRotate: only a First One location of a matching side acts.
            let side = behavior
                .location
                .as_ref()
                .and_then(|location| location.elder_play_influence);
            let matching = side == Some(ShadowOrVorlon::Vorlon) && vorlon
                || side == Some(ShadowOrVorlon::Shadow) && shadow;
            if matching && !self.state.shadow_vorlon_influence_locked {
                return Err(EngineError::Unsupported("offerElderLocationRotate"));
            }
        }
        Ok(())
    }
}
