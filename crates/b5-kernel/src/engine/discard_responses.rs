//! ts: DiscardResponses (discard-responses.ts): immediate triggered responses to cards entering
//! a discard pile from play (Sham'bah, Civil Servants, Salvage, Pak'ma'ra Lurkers, Venlesh).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal, safe_integer},
};
use crate::model::{
    CardInstance, DiscardOrigin, DiscardOriginIdentity, DiscardOriginSources,
    DiscardOriginSourcesKind as Kind, DiscardResponseBatch, DiscardResponseBatchPrevention,
    DiscardResponseOffer, JsRecord, PendingActiveSeat, PendingChoice, ZoneName,
};
use serde_json::{Value, json};
use std::collections::HashMap;

fn changed<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: DiscardResponses.sources
    pub(crate) fn discard_response_sources(&self) -> EngineResult<Vec<DiscardOriginSources>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            let Some(kind) = self
                .behavior(source)?
                .and_then(|behavior| behavior.discard_response.as_ref().map(|response| response.kind))
            else {
                continue;
            };
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let host = source
                .attached_to
                .as_deref()
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id));
            let actor = if kind == Kind::Salvage {
                match host {
                    Some(host)
                        if self.in_play(host)
                            && self.def(host)?.primary_type == crate::model::CardType::Location =>
                    {
                        host.controller_seat.clone()
                    }
                    _ => continue,
                }
            } else {
                source.controller_seat.clone()
            };
            sources.push(DiscardOriginSources {
                id: source.id.clone(),
                generation: source.entry_generation,
                actor,
                kind,
            });
        }
        Ok(sources)
    }

    // ts: DiscardResponses.origin
    pub(crate) fn discard_response_origin(
        &self,
        card: &CardInstance,
        sources: &[DiscardOriginSources],
    ) -> EngineResult<Option<DiscardOrigin>> {
        if sources.is_empty() || !self.in_play(card) {
            return Ok(None);
        }
        let definition = self.def(card)?;
        let printed = &definition.printed_abilities;
        let printed_maximum = [
            printed.diplomacy,
            printed.intrigue,
            printed.military,
            printed.psi,
            printed.leadership,
        ]
        .into_iter()
        .flatten()
        .fold(0, i64::max);
        let mut races = JsRecord::new();
        for seat in &self.state.factions {
            races.insert(seat.seat_id.clone(), seat.race.clone())?;
        }
        let kind = serde_json::to_value(definition.primary_type)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        let identity: DiscardOriginIdentity = literal(json!(definition.identity_class))?;
        let venlesh = self.behavior(card)?.is_some_and(|behavior| {
            behavior.discard_response.as_ref().is_some_and(|response| response.kind == Kind::Venlesh)
        }) && !self.host_text_blanked(card)?;
        Ok(Some(DiscardOrigin {
            id: card.id.clone(),
            generation: card.entry_generation,
            r#type: kind.as_str().unwrap_or_default().to_owned(),
            race: self.race(card)?,
            owner: card.owner_seat.clone(),
            controller: card.controller_seat.clone(),
            from_play: true,
            identity,
            cost: if definition.undefined_influence_cost == Some(true) {
                None
            } else {
                definition.printed_cost
            },
            printed_maximum,
            printed_military: printed.military.unwrap_or(0),
            races,
            venlesh,
            sources: sources.to_vec(),
        }))
    }

    // ts: Engine.withDiscardBatch, the pre-discard facts captured before the operation
    pub(crate) fn discard_batch_origins(&self) -> EngineResult<HashMap<String, DiscardOrigin>> {
        let sources = self.discard_response_sources()?;
        let mut origins = HashMap::new();
        if !sources.is_empty() {
            for card in self.state.instances.values() {
                if let Some(origin) = self.discard_response_origin(card, &sources)? {
                    origins.insert(card.id.clone(), origin);
                }
            }
        }
        Ok(origins)
    }

    // ts: Engine.moveZone, `discardOrigins.set` for a card entering a discard pile in a batch
    pub(crate) fn note_discard_origin(&mut self, id: &str) -> EngineResult<()> {
        let known = match self.context.discard_origins.as_ref() {
            None => return Ok(()),
            Some(origins) => origins.contains_key(id),
        };
        if known {
            return Ok(());
        }
        let sources = self.discard_response_sources()?;
        let origin = self.discard_response_origin(self.instance(id)?, &sources)?;
        if let (Some(origin), Some(origins)) = (origin, self.context.discard_origins.as_mut()) {
            origins.insert(id.to_owned(), origin);
        }
        Ok(())
    }

    // ts: DiscardResponses.enqueue
    pub(crate) fn enqueue_discard_responses(
        &mut self,
        ids: &[String],
        origins: Option<&HashMap<String, DiscardOrigin>>,
    ) {
        let Some(origins) = origins else {
            return;
        };
        let entries: Vec<DiscardOrigin> = ids
            .iter()
            .filter_map(|id| {
                let origin = origins.get(id)?;
                let card = self.state.instances.get(id)?;
                (card.zone == ZoneName::Discard).then(|| DiscardOrigin {
                    generation: card.entry_generation,
                    ..origin.clone()
                })
            })
            .collect();
        if entries.is_empty() {
            return;
        }
        let id = format!("discard-responses-{}", self.state.next_serial);
        self.state.next_serial += 1;
        // Later direct operations in this same action can change affordability. Capture the
        // occurrence now; calculate the available offers at the immediate response boundary.
        self.state.discard_responses.get_or_insert_with(Vec::new).push(DiscardResponseBatch {
            id,
            origins: entries,
            declined: Vec::new(),
            used: Vec::new(),
            prevention: None,
        });
    }

    fn spendable_by(&self, seat: &str) -> EngineResult<f64> {
        self.payment_spendable(faction(&self.state, seat)?)
    }

    // ts: DiscardResponses.offers
    fn discard_response_offers(&self, batch: &DiscardResponseBatch) -> EngineResult<Vec<DiscardResponseOffer>> {
        let mut offers = Vec::new();
        for origin in &batch.origins {
            let Some(target) = self.state.instances.get(&origin.id) else {
                continue;
            };
            if target.zone != ZoneName::Discard || target.entry_generation != origin.generation {
                continue;
            }
            for saved in &origin.sources {
                let (kind, actor) = (saved.kind, saved.actor.as_str());
                let kind_name = serde_json::to_value(kind)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                let id = format!("{}:{}:{}", kind_name.as_str().unwrap_or_default(), saved.id, target.id);
                let Some(source) = self.state.instances.get(&saved.id) else {
                    continue;
                };
                if batch.used.contains(&id)
                    || batch.declined.iter().any(|seat| seat == actor)
                    || faction(&self.state, actor)?.eliminated
                {
                    continue;
                }
                if kind == Kind::Venlesh {
                    if source.id != target.id
                        || !origin.venlesh
                        || origin.controller != actor
                        || origin.r#type != "character"
                    {
                        continue;
                    }
                } else {
                    if source.entry_generation != saved.generation
                        || !self.in_play(source)
                        || source.face_down
                        || self.host_text_blanked(source)?
                        || self
                            .behavior(source)?
                            .and_then(|behavior| behavior.discard_response.as_ref().map(|r| r.kind))
                            != Some(kind)
                    {
                        continue;
                    }
                    if kind == Kind::Salvage {
                        let host = self.state.instances.get(source.attached_to.as_deref().unwrap_or_default());
                        if !host.is_some_and(|host| self.in_play(host) && host.controller_seat == actor) {
                            continue;
                        }
                    } else if source.controller_seat != actor {
                        continue;
                    }
                }
                let own_race = origin.races.get(actor);
                let race_matches = origin.race.as_ref().is_some_and(|race| Some(race) == own_race);
                let (cost, rotation_cost) = match kind {
                    Kind::Shambah => {
                        let Some(cost) = origin.cost else { continue };
                        if origin.controller != actor
                            || origin.race.as_deref() != Some("Drazi")
                            || !matches!(origin.r#type.as_str(), "character" | "fleet" | "location")
                        {
                            continue;
                        }
                        (cost, 0)
                    }
                    Kind::CivilServants => {
                        let Some(cost) = origin.cost else { continue };
                        if origin.r#type != "character"
                            || origin.identity != DiscardOriginIdentity::Multiple
                            || origin.controller != actor
                            || !race_matches
                            || origin.printed_maximum > 3
                        {
                            continue;
                        }
                        (cost, 0)
                    }
                    Kind::Salvage => {
                        let Some(cost) = origin.cost else { continue };
                        if origin.r#type != "fleet" || !race_matches || origin.printed_military >= 7 {
                            continue;
                        }
                        (cost, 0)
                    }
                    Kind::Lurkers => {
                        let Some(cost) = origin.cost else { continue };
                        if origin.r#type != "character"
                            || origin.identity == DiscardOriginIdentity::Multiple
                            || source.rotated
                            || source.neutralized
                            || source.neutralized_at_turn == Some(self.state.turn)
                            || !self.can_rotate_card_for_cost(source)?
                        {
                            continue;
                        }
                        let rotation = safe_integer(self.host_rotate_influence_cost(source)?, "rotation cost")?;
                        ((cost + 1).div_euclid(2), rotation)
                    }
                    Kind::Venlesh => (3, 0),
                };
                if self.spendable_by(actor)? < (cost + rotation_cost) as f64 {
                    continue;
                }
                offers.push(DiscardResponseOffer {
                    id,
                    kind,
                    source_id: source.id.clone(),
                    source_generation: source.entry_generation,
                    target_id: target.id.clone(),
                    target_generation: target.entry_generation,
                    actor: actor.to_owned(),
                    cost,
                    rotation_cost,
                });
            }
        }
        Ok(offers)
    }

    fn save_discard_response_resume(&mut self) {
        if self.state.discard_response_resume.is_none() {
            self.state.discard_response_resume = Some(PendingActiveSeat {
                pending: self.state.pending.clone(),
                active_seat: self.state.active_seat.clone(),
            });
        }
    }

    // ts: DiscardResponses.process
    /// Offer queued discard responses. Outside play the queue is dropped; a saved choice resumes.
    pub(crate) fn discard_service_process(&mut self) -> EngineResult<bool> {
        if self.state.damage_command_continuation.is_some()
            || self.state.discard_command_continuation.is_some()
            || self.state.attack_damage_batch.is_some()
        {
            return Ok(false);
        }
        if matches!(self.pending_flow(), Some("discard-response" | "venlesh-prevention")) {
            return Ok(true);
        }
        loop {
            let Some(batch) = self.state.discard_responses.as_ref().and_then(|queue| queue.first()).cloned() else {
                break;
            };
            if self.state.status != crate::model::Status::Playing {
                self.state.discard_responses = Some(Vec::new());
                break;
            }
            if let Some(prevention) = batch.prevention.as_ref() {
                let target = self.state.instances.get(&prevention.offer.target_id);
                let Some(target) = target.filter(|target| {
                    target.zone == ZoneName::Discard
                        && target.entry_generation == prevention.offer.target_generation
                }) else {
                    return changed("The Venlesh discard entry changed.");
                };
                let target_id = target.id.clone();
                let mut chooser = None;
                for seat in &prevention.remaining {
                    if !faction(&self.state, seat)?.eliminated && self.spendable_by(seat)? >= 5.0 {
                        chooser = Some(seat.clone());
                        break;
                    }
                }
                if let Some(chooser) = chooser {
                    self.save_discard_response_resume();
                    let generation = self.instance(&target_id)?.entry_generation;
                    let choice = self.choice(json!({
                        "questionSourceId": target_id, "chooserSeat": chooser, "kind": "list",
                        "optional": true, "visibility": "public",
                        "prompt": "Apply 5 influence to prevent Venlesh returning to its owner's hand?",
                        "publicPrompt": format!("{} may prevent Venlesh's return.", self.name(&chooser)),
                        "options": [
                            {"id": "decline", "label": "Do not prevent the return"},
                            {"id": "prevent", "label": "Apply 5 influence and prevent the return"},
                        ],
                        "min": 1, "max": 1,
                    }), literal(json!({
                        "flow": "venlesh-prevention", "batchId": batch.id,
                        "targetId": target_id, "generation": generation,
                    }))?)?;
                    self.prompt(choice);
                    return Ok(true);
                }
                self.discard_response_return_card(&target_id)?;
                if let Some(first) = self.state.discard_responses.as_mut().and_then(|queue| queue.first_mut()) {
                    first.prevention = None;
                }
                continue;
            }
            let offers = self.discard_response_offers(&batch)?;
            let chooser = self
                .turn_order()
                .into_iter()
                .find(|actor| offers.iter().any(|offer| &offer.actor == actor));
            let Some(chooser) = chooser else {
                if let Some(queue) = self.state.discard_responses.as_mut()
                    && !queue.is_empty()
                {
                    queue.remove(0);
                }
                continue;
            };
            let own: Vec<DiscardResponseOffer> =
                offers.into_iter().filter(|offer| offer.actor == chooser).collect();
            self.save_discard_response_resume();
            let mut options = vec![json!({"id": "decline", "label": "Do not use another discard response"})];
            for offer in &own {
                let lurkers = offer.kind == Kind::Lurkers;
                options.push(json!({"id": offer.id, "label": format!(
                    "{}: apply {}{}{}{}",
                    self.def(self.instance(&offer.source_id)?)?.name,
                    offer.cost + offer.rotation_cost,
                    if lurkers { " and rotate to remove " } else { " to return " },
                    self.def(self.instance(&offer.target_id)?)?.name,
                    if lurkers { " from the game" } else { " to its owner's hand" },
                )}));
            }
            let mut partial = json!({
                "chooserSeat": chooser, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Choose an immediate discard response, or decline remaining responses to this discard batch.",
                "publicPrompt": format!("{} may respond to a discard.", self.name(&chooser)),
                "options": options, "min": 1, "max": 1,
            });
            let first_source = own.first().map(|offer| offer.source_id.clone());
            if let Some(first_source) = first_source
                && own.iter().all(|offer| offer.source_id == first_source)
                && let Some(fields) = partial.as_object_mut()
            {
                fields.insert("questionSourceId".to_owned(), json!(first_source));
            }
            let offers = serde_json::to_value(&own)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            let choice = self.choice(
                partial,
                literal(json!({"flow": "discard-response", "batchId": batch.id, "offers": offers}))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        if let Some(resume) = self.state.discard_response_resume.take() {
            match resume.pending {
                Some(pending) => match pending.flow() {
                    Some("discard") => self.prompt_discard()?,
                    Some("buy") => self.offer_buy(&pending.chooser_seat)?,
                    Some("action") => self.prompt_action(false)?,
                    Some("aftermath") => self.prompt_aftermath()?,
                    _ => self.prompt(pending),
                },
                None => {
                    self.state.pending = None;
                    self.state.active_seat = resume.active_seat;
                }
            }
        }
        Ok(false)
    }

    // ts: DiscardResponses.finish, flow "discard-response"
    pub(crate) fn finish_discard_response(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let Some(batch) = self.state.discard_responses.as_ref().and_then(|queue| queue.first()).cloned() else {
            return changed("That discard opportunity expired.");
        };
        if pending.resume.get("batchId").and_then(Value::as_str) != Some(batch.id.as_str()) {
            return changed("That discard opportunity expired.");
        }
        if option == "decline" {
            if let Some(first) = self.state.discard_responses.as_mut().and_then(|queue| queue.first_mut()) {
                first.declined.push(actor.to_owned());
            }
        } else {
            let quoted: Vec<DiscardResponseOffer> =
                literal(pending.resume.get("offers").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let quoted = quoted.into_iter().find(|offer| offer.id == option);
            let offer = self
                .discard_response_offers(&batch)?
                .into_iter()
                .find(|offer| offer.id == option && offer.actor == actor);
            let (Some(offer), Some(quoted)) = (offer, quoted) else {
                return changed("That discard response changed.");
            };
            if offer.source_generation != quoted.source_generation
                || offer.target_generation != quoted.target_generation
                || offer.cost != quoted.cost
                || offer.rotation_cost != quoted.rotation_cost
            {
                return changed("That discard response changed.");
            }
            if let Some(error) = self.pay_influence(actor, offer.cost as f64)? {
                return Err(EngineError::Rejected(error));
            }
            if let Some(first) = self.state.discard_responses.as_mut().and_then(|queue| queue.first_mut()) {
                first.used.push(offer.id.clone());
            }
            match offer.kind {
                Kind::Lurkers => {
                    self.rotate_for_cost(&offer.source_id, actor)?;
                    let definition = self.def(self.instance(&offer.target_id)?)?.into_owned();
                    self.ban_character_reentry(&definition)?;
                    self.remove_instance(&offer.target_id, ZoneName::Removed)?;
                    let summary = format!(
                        "{} removes {} with Pak'ma'ra Lurkers.",
                        self.name(actor),
                        definition.name
                    );
                    self.log("public", &summary, None)?;
                }
                Kind::Venlesh => {
                    let remaining = self.turn_order().into_iter().filter(|id| id != actor).collect();
                    if let Some(first) = self.state.discard_responses.as_mut().and_then(|queue| queue.first_mut()) {
                        first.prevention = Some(DiscardResponseBatchPrevention { offer, remaining });
                    }
                }
                Kind::CivilServants | Kind::Salvage | Kind::Shambah => {
                    self.discard_response_return_card(&offer.target_id)?;
                }
            }
        }
        self.discard_service_process()?;
        Ok(())
    }

    // ts: DiscardResponses.prevent, flow "venlesh-prevention"
    pub(crate) fn finish_venlesh_prevention(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let batch = self.state.discard_responses.as_ref().and_then(|queue| queue.first());
        let target_id = pending.resume.get("targetId").and_then(Value::as_str).unwrap_or_default();
        let valid = batch.is_some_and(|batch| {
            pending.resume.get("batchId").and_then(Value::as_str) == Some(batch.id.as_str())
                && batch
                    .prevention
                    .as_ref()
                    .is_some_and(|prevention| prevention.remaining.iter().any(|seat| seat == actor))
        }) && self.state.instances.get(target_id).is_some_and(|target| {
            target.zone == ZoneName::Discard
                && pending.resume.get("generation").and_then(Value::as_i64) == Some(target.entry_generation)
        });
        if !valid {
            return changed("That Venlesh response changed.");
        }
        match option {
            "prevent" => {
                if let Some(error) = self.pay_influence(actor, 5.0)? {
                    return Err(EngineError::Rejected(error));
                }
                if let Some(first) = self.state.discard_responses.as_mut().and_then(|queue| queue.first_mut()) {
                    first.prevention = None;
                }
                let summary = format!("{} prevents Venlesh's return.", self.name(actor));
                self.log("public", &summary, None)?;
            }
            "decline" => {
                if let Some(prevention) = self
                    .state
                    .discard_responses
                    .as_mut()
                    .and_then(|queue| queue.first_mut())
                    .and_then(|batch| batch.prevention.as_mut())
                {
                    prevention.remaining.retain(|seat| seat != actor);
                }
            }
            _ => return changed("Choose whether to prevent the return."),
        }
        self.discard_service_process()?;
        Ok(())
    }

    // ts: DiscardResponses.returnCard
    /// The card returns to its owner's hand as a fresh entry with its ID kept.
    fn discard_response_return_card(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let (generation, owner, definition_id) =
            (card.entry_generation + 1, card.owner_seat.clone(), card.definition_id.clone());
        let name = self.def(card)?.name.clone();
        self.move_zone(id, ZoneName::Hand)?;
        let fresh_id = self.make_instance(&owner, &definition_id, ZoneName::Hand)?;
        let mut fresh = self
            .state
            .instances
            .remove(&fresh_id)
            .ok_or(EngineError::Invariant("returnCard: the fresh card"))?;
        fresh.id = id.to_owned();
        fresh.entry_generation = generation;
        *self.instance_mut(id)? = fresh;
        let summary = format!("{name} returns to {}'s hand.", self.name(&owner));
        self.log("public", &summary, None)
    }

    // ts: Engine.banCharacterReentry
    pub(crate) fn ban_character_reentry(&mut self, definition: &crate::model::CardDefinition) -> EngineResult<()> {
        let mut keys = vec![definition.identity_key.clone()];
        if let Some(personality) = definition.personality_key.as_deref() {
            for candidate in self.content.definitions() {
                let reference = candidate
                    .behavior_refs_by_ruleset
                    .get(&self.state.manifest.ruleset_id)
                    .map(String::as_str);
                let group = super::content::get_behavior(reference)?
                    .and_then(|behavior| behavior.character.as_ref()?.personality_group.clone())
                    .or_else(|| candidate.personality_key.clone());
                if group.as_deref() == Some(personality) {
                    keys.push(candidate.identity_key.clone());
                }
            }
        }
        for key in keys {
            if !self.state.banned_identity_keys.contains(&key) {
                self.state.banned_identity_keys.push(key);
            }
        }
        Ok(())
    }
}
