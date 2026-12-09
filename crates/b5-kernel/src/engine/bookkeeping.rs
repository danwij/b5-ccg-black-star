//! Small state bookkeeping the command path runs: the event log, prompts, deck-order knowledge,
//! finite influence extensions and the discard ledger.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{at, at_mut, controlled, literal},
};
use crate::model::{JsNumber, JsRecord, PendingChoice, PublicEvent, ZoneName, js};
use serde_json::Value;

impl Engine {
    // ts: Engine.log
    /// Append an event. A public event records the commanding seat when the command's actor is
    /// the checkpoint's active seat; outside a command both are `undefined`, which compare equal
    /// in TypeScript and add a key whose `undefined` value no serialization keeps.
    pub(crate) fn log(
        &mut self,
        visibility: &str,
        summary: &str,
        seat_id: Option<&str>,
    ) -> EngineResult<()> {
        self.state.sequence += 1;
        let mut data = JsRecord::new();
        data.insert("visibility".to_owned(), Value::from(visibility))?;
        let commanding = match (
            &self.context.executing_command,
            &self.context.command_checkpoint,
        ) {
            (None, None) => true,
            (Some(command), Some(checkpoint)) => {
                checkpoint.active_seat.as_deref() == Some(command.actor.as_str())
            }
            _ => false,
        };
        if visibility == "public"
            && commanding
            && let Some(command) = &self.context.executing_command
        {
            data.insert(
                "commandActorSeatId".to_owned(),
                Value::from(command.actor.as_str()),
            )?;
        }
        self.state.events.push(PublicEvent {
            sequence: self.state.sequence,
            r#type: visibility.to_owned(),
            summary: summary.to_owned(),
            seat_id: seat_id.map(str::to_owned),
            data: Some(data),
        });
        Ok(())
    }

    // ts: Engine.prompt
    pub(crate) fn prompt(&mut self, choice: PendingChoice) {
        self.state.active_seat = Some(choice.chooser_seat.clone());
        self.state.pending = Some(choice);
    }

    // ts: Engine.cardQuestionSourceId
    /// Source fields describe the effect, while target/selection fields never do.
    pub(crate) fn card_question_source_id(&self, resume: &serde_json::Map<String, Value>) -> Option<String> {
        let field = |value: Option<&Value>, key: &str| -> Option<Value> {
            value.and_then(|value| value.get(key)).cloned()
        };
        // `resume.partial ?? resume.conflictPartial`
        let partial = resume
            .get("partial")
            .filter(|value| !value.is_null())
            .or_else(|| resume.get("conflictPartial"));
        let conflict_id = resume.get("conflictId");
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict_id.and_then(Value::as_str) == Some(conflict.id.as_str()));
        let candidates = [
            resume.get("questionSourceId").cloned(),
            resume.get("sourceId").cloned(),
            resume.get("instanceId").cloned(),
            field(resume.get("entry"), "sourceId"),
            field(partial, "cardInstanceId"),
            field(partial.and_then(|p| p.get("printedSource")), "id"),
            conflict
                .and_then(|c| c.card_instance_id.clone())
                .map(Value::from),
            conflict
                .and_then(|c| c.printed_source.as_ref())
                .map(|source| Value::from(source.id.clone())),
        ];
        candidates.into_iter().flatten().find_map(|candidate| {
            candidate
                .as_str()
                .filter(|id| self.state.instances.contains_key(*id))
                .map(str::to_owned)
        })
    }

    // ts: Engine.choice
    /// Complete a pending choice: its question source, the identity of that source as the seats
    /// may know it, and a fresh decision ID. `partial` holds the fields other than `resume`.
    /// `resume` keeps its key order; the spread `{...resume, questionSourceId,
    /// questionSourceIdentity}` replaces existing keys in place and appends new ones, which is
    /// what an order-preserving map insert does.
    pub(crate) fn choice(
        &mut self,
        partial: Value,
        mut resume: serde_json::Map<String, Value>,
    ) -> EngineResult<PendingChoice> {
        let Value::Object(mut fields) = partial else {
            return Err(EngineError::Unrepresentable(
                "choice: the partial choice is not an object".to_owned(),
            ));
        };
        // `partial.questionSourceId ?? this.cardQuestionSourceId(partial.resume)`
        let question_source_id = match fields.get("questionSourceId") {
            None | Some(Value::Null) => self.card_question_source_id(&resume),
            Some(Value::String(id)) => Some(id.clone()),
            // Every caller passes an instance ID or nothing (`questionSourceId?: string`).
            Some(_) => {
                return Err(EngineError::Invariant(
                    "choice: a non-string question source",
                ));
            }
        };
        let source = question_source_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id));
        // `previous && previous.id === questionSourceId && previous.definitionId === source?.definitionId`
        let previous = resume
            .get("questionSourceIdentity")
            .filter(|value| value.is_object());
        let retained = previous.filter(|previous| {
            previous.get("id").and_then(Value::as_str) == question_source_id.as_deref()
                && previous.get("id").is_none_or(Value::is_string)
                && match (previous.get("definitionId"), source) {
                    (None, None) => true,
                    (Some(id), Some(source)) => id.as_str() == Some(source.definition_id.as_str()),
                    _ => false,
                }
        });
        let identity = match source {
            Some(source) => {
                const PUBLIC_ZONES: [ZoneName; 5] = [
                    ZoneName::InnerCircle,
                    ZoneName::Support,
                    ZoneName::Discard,
                    ZoneName::Removed,
                    ZoneName::Agenda,
                ];
                let public_zone = PUBLIC_ZONES.contains(&source.zone);
                let public_source = (!source.face_down && public_zone)
                    || source.revealed_hand_key.as_deref() == Some(source.secret_key.as_str())
                    || source.public_declaration_key.as_deref() == Some(source.secret_key.as_str());
                let mut known_to: Vec<Value> = Vec::new();
                let mut know = |seat: Value| {
                    if !known_to.contains(&seat) {
                        known_to.push(seat);
                    }
                };
                for seat in retained
                    .and_then(|retained| retained.get("knownTo"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    know(seat.clone());
                }
                if source.zone == ZoneName::Hand {
                    know(Value::from(source.owner_seat.as_str()));
                } else if public_zone {
                    know(Value::from(source.controller_seat.as_str()));
                }
                if resume.get("questionSourceAnnounced") == Some(&Value::Bool(true)) {
                    know(fields.get("chooserSeat").cloned().unwrap_or(Value::Null));
                }
                // `retained?.key ?? fallback`
                let kept = |key: &str, fallback: Value| {
                    retained
                        .and_then(|retained| retained.get(key))
                        .filter(|value| !value.is_null())
                        .cloned()
                        .unwrap_or(fallback)
                };
                let zone = serde_json::to_value(source.zone).map_err(|error| {
                    EngineError::Unrepresentable(format!("question source zone: {error}"))
                })?;
                let public = super::zones::js_truthy(retained.and_then(|r| r.get("public")))
                    || public_source;
                Some(serde_json::json!({
                    "id": source.id,
                    "definitionId": source.definition_id,
                    "ownerSeat": kept("ownerSeat", Value::from(source.owner_seat.as_str())),
                    "controllerSeat": kept("controllerSeat", Value::from(source.controller_seat.as_str())),
                    "zone": kept("zone", zone),
                    "public": public,
                    "knownTo": known_to,
                }))
            }
            None => retained.cloned(),
        };
        if let Some(id) = question_source_id.as_deref().filter(|id| !id.is_empty()) {
            resume.insert("questionSourceId".to_owned(), Value::from(id));
            match identity {
                Some(identity) => {
                    resume.insert("questionSourceIdentity".to_owned(), identity);
                }
                // An undefined value is dropped by serialization.
                None => {
                    resume.shift_remove("questionSourceIdentity");
                }
            }
        }
        let decision_id = format!("dec-{}-{}", self.state.sequence, self.state.next_serial);
        self.state.next_serial += 1;
        match &question_source_id {
            Some(id) => fields.insert("questionSourceId".to_owned(), Value::from(id.as_str())),
            None => fields.remove("questionSourceId"),
        };
        fields.insert("resume".to_owned(), Value::Object(resume));
        fields.insert("decisionId".to_owned(), Value::from(decision_id));
        literal(Value::Object(fields))
    }

    // ts: Engine.forgetDeckOrder
    /// Every seat forgets what it knew of this deck's order.
    pub(crate) fn forget_deck_order(&mut self, deck_seat: &str) {
        for observations in self
            .state
            .deck_observations
            .iter_mut()
            .flat_map(JsRecord::values_mut)
        {
            observations.remove(deck_seat);
        }
    }

    // ts: Engine.setDeckOrder
    pub(crate) fn set_deck_order(
        &mut self,
        deck_seat: &str,
        order: Vec<String>,
    ) -> EngineResult<Vec<String>> {
        self.forget_deck_order(deck_seat);
        self.state
            .deck_order
            .insert(deck_seat.to_owned(), order.clone())?;
        Ok(order)
    }

    // ts: Engine.reconcileFiniteInfluence
    /// An activated finite influence grant is extended once by the finite-influence extensions of
    /// the active, unblanked cards its seat controls.
    pub(crate) fn reconcile_finite_influence(&mut self) -> EngineResult<()> {
        for seat_index in 0..self.state.factions.len() {
            let grants = at(
                &self.state.factions,
                seat_index,
                "reconcileFiniteInfluence seat",
            )?
            .scheduled_influence
            .as_ref()
            .map_or(0, Vec::len);
            for grant_index in 0..grants {
                let seat = at(
                    &self.state.factions,
                    seat_index,
                    "reconcileFiniteInfluence seat",
                )?;
                let Some(grant) = seat
                    .scheduled_influence
                    .as_ref()
                    .and_then(|grants| grants.get(grant_index))
                else {
                    continue;
                };
                if grant.activated != Some(true)
                    || js::truthy_str(grant.source_id.as_deref())
                    || grant.extension_checked == Some(true)
                {
                    continue;
                }
                let mut extension = 0.0;
                for card in controlled(&self.state.instances, &seat.seat_id) {
                    if self.in_play(card) && !self.host_text_blanked(card)? {
                        extension += self
                            .behavior(card)?
                            .and_then(|behavior| {
                                behavior.location.as_ref()?.finite_influence_extension
                            })
                            .map_or(0.0, |amount| amount.0);
                    }
                }
                let Some(grant) = at_mut(
                    &mut self.state.factions,
                    seat_index,
                    "reconcileFiniteInfluence seat",
                )?
                .scheduled_influence
                .as_mut()
                .and_then(|grants| grants.get_mut(grant_index)) else {
                    continue;
                };
                grant.extension_checked = Some(true);
                if js::truthy_number(extension) {
                    // A safe integer converts to f64 exactly.
                    grant.end_turn = Some(JsNumber(grant.turn as f64 + extension));
                }
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileDiscardLedger
    /// Keep each seat's known discard order to the cards still in its discard pile, and list the
    /// rest as unknown unless a command is still settling them.
    pub(crate) fn reconcile_discard_ledger(&mut self) -> EngineResult<()> {
        let waiting: Vec<String> = self
            .state
            .discard_command_continuation
            .as_ref()
            .and_then(|continuation| continuation.pending_ids.clone())
            .or_else(|| {
                self.state
                    .damage_command_continuation
                    .as_ref()
                    .and_then(|continuation| continuation.unsettled_discard_ids.clone())
            })
            .unwrap_or_default();
        let seats: Vec<String> = self
            .state
            .factions
            .iter()
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat in seats {
            let actual: Vec<&String> = self
                .state
                .instances
                .values()
                .filter(|card| card.zone == ZoneName::Discard && card.owner_seat == seat)
                .map(|card| &card.id)
                .collect();
            let pile: Vec<String> = self
                .state
                .discard_order
                .as_ref()
                .and_then(|order| order.get(&seat))
                .into_iter()
                .flatten()
                .filter(|id| actual.contains(id))
                .cloned()
                .collect();
            if pile
                .iter()
                .enumerate()
                .any(|(index, id)| pile.iter().take(index).any(|earlier| earlier == id))
            {
                return Err(EngineError::Rejected(
                    "Duplicate discard-order entry.".to_owned(),
                ));
            }
            let unknown: Vec<String> = actual
                .into_iter()
                .filter(|id| !pile.contains(id) && !waiting.contains(id))
                .cloned()
                .collect();
            self.state
                .discard_order
                .get_or_insert_with(JsRecord::new)
                .insert(seat.clone(), pile)?;
            self.state
                .discard_unknown
                .get_or_insert_with(JsRecord::new)
                .insert(seat, unknown)?;
        }
        Ok(())
    }
}
