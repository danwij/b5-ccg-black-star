//! The inspect-a-hand events that put an agenda or location from it into play.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    entry::EntryMethod,
    helpers::{controlled, faction, literal},
};
use crate::model::{CardType, DeckOrHand, IdGenerationKey, PendingChoice, ZoneName};

fn field<'a>(context: &'a Value, name: &str) -> EngineResult<&'a str> {
    context
        .get(name)
        .and_then(Value::as_str)
        .ok_or(EngineError::Invariant("a hand entry context field is missing"))
}

impl Engine {
    /// The seat's agendas, as the inspection remembers them.
    fn agenda_refs(&self, seat: &str) -> Vec<Value> {
        controlled(&self.state.instances, seat)
            .filter(|card| card.zone == ZoneName::Agenda)
            .map(|card| json!({"id": card.id, "generation": card.entry_generation}))
            .collect()
    }

    // ts: Engine.beginHandEntryInspection
    pub(super) fn begin_hand_entry_inspection(
        &mut self,
        actor: &str,
        source_id: &str,
        seat: &str,
        entry: &str,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let mut entries = Vec::new();
        for card in self.hand(seat)? {
            entries.push(json!({"id": card.id, "key": card.secret_key, "generation": card.entry_generation}));
        }
        if entries.is_empty() {
            return Ok(());
        }
        let cards: Vec<IdGenerationKey> = literal(Value::Array(entries.clone()))?;
        let mut names = Vec::new();
        for card in &cards {
            names.push(self.def(self.instance(&card.id)?)?.name.clone());
        }
        // ts: Engine.beginCardInspection
        self.begin_inspection_review(actor, source_id, &cards, &names, DeckOrHand::Hand)?;
        let agendas = self.agenda_refs(seat);
        if let Some(pending) = self.state.pending.as_mut() {
            let mut next = serde_json::Map::new();
            next.insert("kind".to_owned(), json!("hand-entry"));
            next.insert("sourceId".to_owned(), json!(source_id));
            next.insert("seatId".to_owned(), json!(seat));
            next.insert("entry".to_owned(), json!(entry));
            if let Some(conflict_id) = conflict_id {
                next.insert("conflictId".to_owned(), json!(conflict_id));
            }
            next.insert("entries".to_owned(), Value::Array(entries));
            next.insert("agendas".to_owned(), Value::Array(agendas));
            pending.resume.insert("inspectionNext".to_owned(), Value::Object(next))?;
        }
        Ok(())
    }

    // ts: Engine.inspectedHandEntryCandidates
    fn inspected_hand_entry_candidates(&self, context: &Value) -> EngineResult<Vec<String>> {
        let seat_id = field(context, "seatId")?;
        let wanted = field(context, "entry")?;
        let seat = faction(&self.state, seat_id)?;
        let entries: Vec<IdGenerationKey> =
            literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
        let mut candidates = Vec::new();
        for entry in entries {
            let Some(card) = self.state.instances.get(&entry.id) else {
                continue;
            };
            let kind = match self.def(card)?.primary_type {
                CardType::Agenda => "agenda",
                CardType::Location => "location",
                CardType::Character
                | CardType::Group
                | CardType::Fleet
                | CardType::Enhancement
                | CardType::Event
                | CardType::Contingency
                | CardType::Conflict
                | CardType::Aftermath => continue,
            };
            if self.zone_seat(card) != seat_id
                || card.zone != ZoneName::Hand
                || card.secret_key != entry.key
                || card.entry_generation != entry.generation
                || kind != wanted
                || !self.can_sponsor(seat, card, false, true)?
            {
                continue;
            }
            if wanted == "agenda" {
                let Some(cost) = self.sponsor_instance_cost(seat, card, None, None, 0.0)?.cost() else {
                    continue;
                };
                // ts: Engine.incomingEntryAffordable (a reaction budget stops in canSponsor)
                let limit = seat.continuity_application.as_ref().and_then(|applied| {
                    applied.limit.map(|limit| (limit - applied.applied).max(0) as f64)
                });
                let spendable = self.payment_spendable(seat)?;
                if cost > limit.map_or(spendable, |limit| spendable.min(limit)) {
                    continue;
                }
            }
            candidates.push(entry.id);
        }
        Ok(candidates)
    }

    // ts: Engine.promptInspectedHandEntry
    pub(super) fn prompt_inspected_hand_entry(
        &mut self,
        actor: &str,
        context: &Value,
    ) -> EngineResult<()> {
        let candidates = self.inspected_hand_entry_candidates(context)?;
        if candidates.is_empty() {
            return match context.get("conflictId").and_then(Value::as_str) {
                Some(conflict_id) => self.finish_telepathic_inspection(conflict_id),
                None => Ok(()),
            };
        }
        let agenda = field(context, "entry")? == "agenda";
        let mut options = Vec::new();
        if agenda {
            options.push(json!({"id": "decline", "label": "Do not change the agenda"}));
        }
        for id in candidates {
            let name = self.def(self.instance(&id)?)?.name.clone();
            options.push(json!({"id": id, "label": name}));
        }
        let Value::Object(mut resume) = context.clone() else {
            return Err(EngineError::Invariant("a hand entry context is not an object"));
        };
        resume.insert("flow".to_owned(), json!("inspected-hand-entry"));
        let prompt = if agenda {
            "You may choose a legal agenda to play or replace for this player."
        } else {
            "Choose a playable location to put into play for its owner at no cost."
        };
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": agenda, "visibility": "chooser",
                "prompt": prompt,
                "publicPrompt": format!("{} is resolving an inspected hand.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishInspectedHandEntry
    pub(super) fn finish_inspected_hand_entry(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        id: &str,
    ) -> EngineResult<()> {
        let context = serde_json::to_value(&pending.resume)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        let agenda = field(&context, "entry")? == "agenda";
        if id == "decline" && agenda {
            return Ok(());
        }
        let seat_id = field(&context, "seatId")?.to_owned();
        let rejected = |text: &str| EngineError::Rejected(text.to_owned());
        if !self.inspected_hand_entry_candidates(&context)?.iter().any(|card| card == id) {
            return Err(rejected("That inspected card is no longer a legal entry."));
        }
        if agenda {
            let old = context.get("agendas").and_then(Value::as_array).cloned().unwrap_or_default();
            let current = self.agenda_refs(&seat_id);
            if old.len() != current.len() || old.iter().any(|entry| !current.contains(entry)) {
                return Err(rejected("That player's agenda changed during inspection."));
            }
            let seat = faction(&self.state, &seat_id)?;
            let Some(cost) = self
                .sponsor_instance_cost(seat, self.instance(id)?, None, None, 0.0)?
                .cost()
            else {
                return Err(rejected("That agenda has no legal play cost."));
            };
            let marks = &self.def(self.instance(id)?)?.marks_granted;
            if marks.shadow.is_some() || marks.vorlon.is_some() {
                return Err(EngineError::Unsupported("finishInspectedHandEntry: granted marks"));
            }
            if let Some(error) = self.reaction_card_payment(&seat_id, id, cost)? {
                return Err(EngineError::Rejected(error));
            }
            let transfers = self.remove_prior_agendas_for_replacement(&seat_id, id)?;
            self.enter_play_sponsored(id, ZoneName::Agenda, &seat_id, &seat_id, None)?;
            if !old.is_empty() {
                self.instance_mut(id)?.face_down = false;
            }
            for attachment in &transfers {
                self.instance_mut(attachment)?.attached_to = Some(id.to_owned());
            }
        } else {
            self.enter_play_by(id, ZoneName::Support, &seat_id, &seat_id, EntryMethod::PutIntoPlay)?;
        }
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log(
            "public",
            &format!("{} puts {name} into play for {}.", self.name(actor), self.name(&seat_id)),
            None,
        )?;
        match context.get("conflictId").and_then(Value::as_str) {
            Some(conflict_id) => self.finish_telepathic_inspection(conflict_id),
            None => Ok(()),
        }
    }
}
