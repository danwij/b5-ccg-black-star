//! Playing the event on top of another player's discard pile by discarding the card that
//! permits it.

use serde_json::{Value, json};

use super::{
    Engine,
    action_options::activated_of,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    ActivatedBehaviorOrderedDiscard, CardInstance, CardType, IdGeneration, PendingChoice, ZoneName,
};

impl Engine {
    // ts: Engine.discardEventPreviewLegal
    /// The event's requirements and cost after the ability's discard, tried on a copy.
    pub(super) fn discard_event_preview_legal(
        &self,
        actor: &str,
        source_id: &str,
        event_id: &str,
    ) -> EngineResult<bool> {
        let definition = self.def(self.instance(event_id)?)?;
        if (definition.printed_race.as_deref() == Some("Drakh")
            || definition.subtypes.iter().any(|subtype| subtype == "Drakh"))
            && !faction(&self.state, actor)?.drakh
        {
            return Ok(false);
        }
        let mut preview = self.clone();
        // TypeScript previews on a new engine, which has none of this command's state.
        preview.context = Default::default();
        preview.move_zone(event_id, ZoneName::Submitted)?;
        preview.instance_mut(event_id)?.controller_seat = actor.to_owned();
        preview.remove_instance(source_id, ZoneName::Discard)?;
        let card = preview.instance(event_id)?;
        if !preview.event_play_legal(actor, card)? {
            return Ok(false);
        }
        let behavior = preview.behavior(card)?;
        let Some(event) = behavior.as_ref().and_then(|behavior| behavior.event.as_ref()) else {
            return Ok(false);
        };
        let target = super::monitored_contracts::wire(&event.target)?;
        let mut cost = preview.event_influence_cost(actor, card, None)?;
        for candidate in preview.targets_for(actor, &target)? {
            if preview.event_character_target_legal(event, candidate)?
                && preview.event_additional_target_legal(actor, event, candidate, None)?
            {
                cost = cost.min(preview.event_influence_cost(actor, card, Some(&candidate.id))?);
            }
        }
        Ok(preview.payment_spendable(faction(&preview.state, actor)?)? >= cost)
    }

    /// The source of a usable play-event ability on this entry.
    fn play_event_source(&self, actor: &str, source: &IdGeneration) -> EngineResult<bool> {
        let Some(card) = self
            .state
            .instances
            .get(&source.id)
            .filter(|card| card.entry_generation == source.generation)
        else {
            return Ok(false);
        };
        let behavior = self.behavior(card)?;
        let Some(ability) = behavior.as_deref().and_then(|behavior| activated_of(behavior)) else {
            return Ok(false);
        };
        Ok(
            ability.ordered_discard == Some(ActivatedBehaviorOrderedDiscard::PlayEvent)
                && self.ordered_discard_source_legal(actor, card, ability)?,
        )
    }

    fn playable_discard_events(
        &self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for card in
            self.ordered_discard_candidates(actor, ActivatedBehaviorOrderedDiscard::PlayEvent)?
        {
            if self.discard_event_preview_legal(actor, source_id, &card.id)? {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.orderedDiscardCandidates, whether a discard event can be played
    pub(super) fn has_playable_discard_event(
        &self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<bool> {
        Ok(!self.playable_discard_events(actor, source_id)?.is_empty())
    }

    // ts: Engine.beginOrderedDiscardAction, play-event
    pub(super) fn begin_play_event_discard(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let source = IdGeneration {
            id: id.to_owned(),
            generation: self.instance(id)?.entry_generation,
        };
        if !self.play_event_source(actor, &source)? {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        }
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for card in self.playable_discard_events(actor, id)? {
            let label = format!("{} ({})", self.def(card)?.name, self.name(&card.owner_seat));
            options.push(json!({"id": card.id, "label": label}));
            entries.push(json!({
                "id": card.id, "generation": card.entry_generation, "owner": card.owner_seat,
            }));
        }
        if options.is_empty() {
            return Err(EngineError::Rejected("No eligible ordered discard card.".to_owned()));
        }
        let Value::Object(resume) = json!({
            "flow": "ordered-discard-target", "sourceId": source.id,
            "sourceGeneration": source.generation, "entries": entries,
        }) else {
            return Err(EngineError::Invariant("a discard resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a discard card.",
                "publicPrompt": format!("{} is choosing a discard card.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishOrderedDiscardAction, play-event
    /// False when the answered choice belongs to another discard ability.
    pub(super) fn finish_play_event_discard(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        target_id: &str,
    ) -> EngineResult<bool> {
        let (Some(source_id), Some(generation)) = (
            pending.resume.get("sourceId").and_then(Value::as_str),
            pending.resume.get("sourceGeneration").and_then(Value::as_i64),
        ) else {
            return Ok(false);
        };
        let source = IdGeneration { id: source_id.to_owned(), generation };
        if !self.play_event_source(actor, &source)? {
            return Ok(false);
        }
        let changed = || EngineError::Rejected("That discard source or target changed.".to_owned());
        let target = self
            .playable_discard_events(actor, &source.id)?
            .into_iter()
            .find(|card| card.id == target_id)
            .ok_or_else(changed)?;
        let offered = pending
            .resume
            .get("entries")
            .and_then(Value::as_array)
            .is_some_and(|entries| {
                entries.iter().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(target_id)
                        && entry.get("generation").and_then(Value::as_i64)
                            == Some(target.entry_generation)
                        && entry.get("owner").and_then(Value::as_str)
                            == Some(target.owner_seat.as_str())
                })
            });
        if !offered {
            return Err(changed());
        }
        let permission = literal(json!({
            "actor": actor, "eventId": target_id, "eventGeneration": target.entry_generation,
            "sourceId": source.id, "sourceGeneration": source.generation,
            "discardOwner": target.owner_seat,
        }))?;
        self.state.discard_event_play = Some(permission);
        self.commit_discard_event(actor, target_id)?;
        self.begin_play(actor, target_id)?;
        Ok(true)
    }

    // ts: Engine.commitDiscardEvent
    fn commit_discard_event(&mut self, actor: &str, event_id: &str) -> EngineResult<()> {
        if !self.discard_event_permission_legal(actor, self.instance(event_id)?)? {
            return Err(EngineError::Rejected(
                "The discard event permission changed.".to_owned(),
            ));
        }
        let source = self
            .state
            .discard_event_play
            .as_ref()
            .map(|permission| permission.source_id.clone())
            .ok_or(EngineError::Invariant("a discard event permission"))?;
        // `submitted` is a transient play zone, never a fabricated card in anyone's hand.
        self.move_zone(event_id, ZoneName::Submitted)?;
        self.instance_mut(event_id)?.controller_seat = actor.to_owned();
        if let Some(permission) = self.state.discard_event_play.as_mut() {
            permission.committed = Some(true);
        }
        self.begin_card_action(&source, "activate:default")?;
        let source_name = self.def(self.instance(&source)?)?.name.clone();
        self.remove_instance(&source, ZoneName::Discard)?;
        let card = self.instance(event_id)?;
        let summary = format!(
            "{} discards {source_name} to play {} from {}'s discard pile.",
            self.name(actor),
            self.def(card)?.name,
            self.name(&card.owner_seat),
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.discardEventPermissionLegal
    pub(super) fn discard_event_permission_legal(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(permission) = self.state.discard_event_play.as_ref() else {
            return Ok(false);
        };
        if permission.actor != actor
            || permission.event_id != card.id
            || permission.event_generation != card.entry_generation
            || permission.discard_owner != card.owner_seat
        {
            return Ok(false);
        }
        if permission.committed == Some(true) {
            return Ok(card.controller_seat == actor && card.zone == ZoneName::Submitted);
        }
        let source = IdGeneration {
            id: permission.source_id.clone(),
            generation: permission.source_generation,
        };
        Ok(self.def(card)?.primary_type == CardType::Event
            && card.zone == ZoneName::Discard
            && self.play_event_source(actor, &source)?
            && self
                .ordered_discard_candidates(actor, ActivatedBehaviorOrderedDiscard::PlayEvent)?
                .iter()
                .any(|entry| entry.id == card.id))
    }
}
