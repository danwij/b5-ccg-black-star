//! Arms Race: the target-race and fleet prompt, the commit that sponsors the fleet by rotating
//! the ambassador, and the tension responses of the other races.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    events::ArmsRaceOption,
    helpers::{active_factions, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    CardInstance, CardInstanceReactionEntryApplicationsRows, JsNumber, JsRecord, PendingChoice, PremonitionReplaysResumeStackType,
    SponsorOrPromote, ZoneName, js::number_to_string,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn whole(value: f64) -> EngineResult<i64> {
    JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("an Arms Race number {value}")))
}

/// The option as TypeScript stores it in the declared play's arguments.
pub(crate) fn arms_race_option_value(option: &ArmsRaceOption) -> Value {
    json!({
        "id": option.id,
        "race": option.race,
        "political": option.political,
        "fleetId": option.fleet_id,
        "generation": option.generation,
        "cost": JsNumber(option.cost),
    })
}

impl Engine {
    // ts: Engine.incomingEntryPurse
    pub(crate) fn incoming_entry_purse(&self, card: &CardInstance) -> Option<Vec<CardInstanceReactionEntryApplicationsRows>> {
        let receipt = card.reaction_entry_applications.as_ref()?;
        (receipt.turn == self.state.turn && receipt.generation == card.entry_generation)
            .then(|| receipt.rows.clone())
    }

    // ts: Engine.beginArmsRace
    pub(crate) fn begin_arms_race(&mut self, actor: &str, event_id: &str) -> EngineResult<()> {
        let event = self.instance(event_id)?;
        let options = self.arms_race_options(actor, event)?;
        if options.is_empty() {
            return rejected("There is no legal fleet sponsorship.");
        }
        let (event_generation, event_id) = (event.entry_generation, event.id.clone());
        let mut labels = Vec::new();
        let mut generations = Map::new();
        for option in &options {
            let race = if option.political == option.race {
                option.race.clone()
            } else {
                self.state
                    .factions
                    .iter()
                    .find(|seat| seat.faction_id == option.political)
                    .map_or_else(|| option.race.clone(), |seat| seat.display_name.clone())
            };
            let fleet = self.def(self.instance(&option.fleet_id)?)?.name.clone();
            labels.push(json!({
                "id": option.id,
                "label": format!("{race}: {fleet} ({} influence)", number_to_string(option.cost)),
            }));
            generations.insert(option.fleet_id.clone(), json!(option.generation));
        }
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or(EngineError::Invariant("beginArmsRace: the ambassador"))?;
        let (ambassador_id, ambassador_generation) = (ambassador.id.clone(), ambassador.entry_generation);
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a target race and a fleet to sponsor by rotating your ambassador.",
            "publicPrompt": format!("{} is choosing a fleet sponsorship.", self.name(actor)),
            "options": labels,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("arms-race-target"));
        resume.insert("instanceId".to_owned(), json!(event_id));
        resume.insert("generation".to_owned(), json!(event_generation));
        resume.insert("generations".to_owned(), Value::Object(generations));
        resume.insert("ambassadorId".to_owned(), json!(ambassador_id));
        resume.insert("ambassadorGeneration".to_owned(), json!(ambassador_generation));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the `arms-race-target` flow
    pub(crate) fn finish_arms_race_target(
        &mut self,
        actor: &str,
        selected: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let instance_id = resume.get("instanceId").and_then(Value::as_str).unwrap_or_default();
        let event = self.must_control_hand(actor, instance_id)?;
        if resume.get("generation").and_then(Value::as_i64) != Some(event.entry_generation) {
            return rejected("That event changed.");
        }
        let event_id = event.id.clone();
        let option = self
            .arms_race_options(actor, event)?
            .into_iter()
            .find(|option| option.id == selected);
        let ambassador = self.ambassador_card(faction(&self.state, actor)?);
        let legal = option.as_ref().is_some_and(|option| {
            resume
                .get("generations")
                .and_then(|generations| generations.get(&option.fleet_id))
                .and_then(Value::as_i64)
                == Some(option.generation)
        }) && ambassador.map(|card| card.id.as_str()) == resume.get("ambassadorId").and_then(Value::as_str)
            && ambassador.map(|card| card.entry_generation)
                == resume.get("ambassadorGeneration").and_then(Value::as_i64);
        let Some(option) = option.filter(|_| legal) else {
            return rejected("That race, fleet or ambassador is no longer legal.");
        };
        self.commit_arms_race(actor, &event_id, &option)
    }

    // ts: Engine.commitArmsRace
    pub(crate) fn commit_arms_race(
        &mut self,
        actor: &str,
        event_id: &str,
        option: &ArmsRaceOption,
    ) -> EngineResult<()> {
        let ambassador_id = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or(EngineError::Invariant("commitArmsRace: the ambassador"))?
            .id
            .clone();
        let influence = self.event_influence_cost(actor, self.instance(event_id)?, None)?;
        let args = vec![json!(actor), json!(event_id), arms_race_option_value(option)];
        if self.offer_entry_negation(
            actor, event_id, crate::model::CardPlayWindowEntry::ArmsRace, args, influence,
            std::slice::from_ref(&ambassador_id),
        )? {
            return Ok(());
        }
        let event_cost = self.event_influence_cost(actor, self.instance(event_id)?, None)?;
        if let Some(error) = self.reaction_card_payment(actor, event_id, event_cost)? {
            return rejected(error);
        }
        let seat = faction(&self.state, actor)?;
        let (applied, temporary) = (seat.applied_influence, seat.temporary_influence);
        let rotate_cost = self.host_rotate_influence_cost(self.instance(&ambassador_id)?)?;
        if let Some(error) = self.pay_influence(actor, rotate_cost)? {
            return rejected(error);
        }
        if let Some(error) = self.reaction_card_payment(actor, &option.fleet_id, option.cost)? {
            return rejected(error);
        }
        let rotation = self.rotate_ambassador_for_action(actor, SponsorOrPromote::Sponsor)?;
        let fleet_id = option.fleet_id.clone();
        self.enter_play_sponsored(&fleet_id, ZoneName::Support, actor, actor, Some(&ambassador_id))?;
        let granted = &self.def(self.instance(&fleet_id)?)?.marks_granted;
        if granted.shadow.is_some_and(|count| count != 0) || granted.vorlon.is_some_and(|count| count != 0) {
            return Err(EngineError::Unsupported("giveMarks"));
        }
        let start = self.state.operations.len();
        let seat = faction(&self.state, actor)?;
        let ordinary = seat.applied_influence - applied;
        let temporary = temporary - seat.temporary_influence;
        let fleet = self.instance(&fleet_id)?;
        let mut record = json!({
            "kind": "sponsorAction",
            "seatId": actor,
            "amount": JsNumber(option.cost),
            "ordinaryApplied": ordinary,
            "temporaryApplied": temporary,
            "sponsorActionReceipt": {
                "mode": "arms-race",
                "characterId": fleet.id,
                "characterGeneration": fleet.entry_generation,
                "fromZone": "hand",
                "toZone": "support",
                "ordinaryApplied": ordinary,
                "temporaryApplied": temporary,
                "rotations": [rotation],
            },
        });
        if let (Some(purse), Some(fields)) = (self.incoming_entry_purse(fleet), record.as_object_mut()) {
            fields.insert("reactionPurse".to_owned(), serde_json::to_value(purse).map_err(|error| {
                EngineError::Unrepresentable(format!("an Arms Race reaction purse: {error}"))
            })?);
        }
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let recorded = self.record_benefit(record);
        self.context.recording_event_effects = previous;
        recorded?;
        self.move_zone(event_id, ZoneName::Discard)?;
        self.instance_mut(event_id)?.face_down = false;
        let id = format!("event-play-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let operation_ids: Vec<&str> =
            self.state.operations.iter().skip(start).map(|op| op.id.as_str()).collect();
        let event = self.instance(event_id)?;
        let play = literal(json!({
            "id": id,
            "sourceInstanceId": event_id,
            "definitionId": event.definition_id,
            "playerSeat": actor,
            "sequence": self.state.sequence,
            "turn": self.state.turn,
            "influencePaid": whole(event_cost)?,
            "marksRequired": 0,
            "operationIds": operation_ids,
            "reversed": false,
        }))?;
        self.state.event_plays.push(play);
        self.note_chance(actor, true)?;
        let fleet_name = self.def(self.instance(&fleet_id)?)?.name.clone();
        let summary = format!("{} plays Arms Race and sponsors {fleet_name}.", self.name(actor));
        self.log("public", &summary, None)?;
        let race = self.political_race(faction(&self.state, actor)?);
        let queue: Vec<String> = active_factions(&self.state)
            .filter(|seat| seat.seat_id != actor && self.political_race(seat) != race)
            .map(|seat| seat.seat_id.clone())
            .collect();
        if let Some(pending) = self.state.pending.as_mut()
            && pending.flow() == Some("fleet-mode")
        {
            pending.resume.insert("armsRaceOrigin".to_owned(), json!(actor))?;
            pending.resume.insert("armsRacePlayId".to_owned(), json!(id))?;
            pending.resume.insert("armsRaceQueue".to_owned(), json!(queue))?;
            return Ok(());
        }
        self.prompt_arms_race_response(actor, &id, &queue)
    }

    // ts: Engine.promptArmsRaceResponse
    pub(crate) fn prompt_arms_race_response(
        &mut self,
        origin: &str,
        play_id: &str,
        queue: &[String],
    ) -> EngineResult<()> {
        let Some((actor, rest)) = queue.split_first() else {
            self.defer(origin, true, PremonitionReplaysResumeStackType::AfterAction)?;
            return self.open_character_sponsored_responses();
        };
        let source = self
            .state
            .event_plays
            .iter()
            .find(|play| play.id == play_id)
            .map(|play| play.source_instance_id.clone());
        let partial = json!({
            "questionSourceId": source,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": format!("You may increase your tension toward {} by 1.", self.name(origin)),
            "publicPrompt": format!("{} may increase tension.", self.name(actor)),
            "options": [
                { "id": "decline", "label": "Do not increase tension" },
                { "id": "raise", "label": "Increase tension by 1" },
            ],
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("arms-race-response"));
        resume.insert("origin".to_owned(), json!(origin));
        resume.insert("playId".to_owned(), json!(play_id));
        resume.insert("queue".to_owned(), json!(rest));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The `armsRace*` fields a fleet-mode answer carries on to the responses.
    pub(crate) fn resume_arms_race_response(&mut self, resume: &JsRecord<Value>) -> EngineResult<()> {
        let (origin, play_id, queue) = arms_race_resume(resume, "armsRaceOrigin", "armsRacePlayId", "armsRaceQueue")?;
        self.prompt_arms_race_response(&origin, &play_id, &queue)
    }

    // ts: Engine.resolveOptionNative, the `arms-race-response` flow
    pub(crate) fn finish_arms_race_response(
        &mut self,
        actor: &str,
        selected: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let (origin, play_id, queue) = arms_race_resume(&pending.resume, "origin", "playId", "queue")?;
        if selected == "raise" {
            let seat = faction(&self.state, actor)?;
            let target = faction(&self.state, &origin)?;
            let key = tension_key(&self.political_race(seat), &self.political_race(target));
            let before = self
                .state
                .tensions
                .get(&key)
                .or_else(|| self.state.tensions.get(&tension_key(&seat.race, &target.race)))
                .copied()
                .unwrap_or(2) as f64;
            let start = self.state.operations.len();
            let change_start = self.state.change_log.len();
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let recorded = self.raise_arms_race_tension(&key, before, &origin, change_start);
            self.context.recording_event_effects = previous;
            recorded?;
            let ids: Vec<String> =
                self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect();
            if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.id == play_id) {
                play.operation_ids.extend(ids);
            }
        }
        self.prompt_arms_race_response(&origin, &play_id, &queue)
    }

    fn raise_arms_race_tension(
        &mut self,
        key: &str,
        before: f64,
        origin: &str,
        change_start: usize,
    ) -> EngineResult<()> {
        self.set_tension(key, before + 1.0, Some(origin))?;
        let after = self.state.tensions.get(key).map_or(before, |value| *value as f64);
        self.record_tension_change(key, after - before)?;
        let changes: Vec<(String, i64)> = self
            .state
            .change_log
            .iter()
            .skip(change_start)
            .map(|change| (change.id.clone(), change.amount))
            .collect();
        for (id, amount) in changes {
            self.record_benefit(json!({
                "kind": "directedChange", "seatId": origin, "amount": amount, "ruleEffectId": id,
            }))?;
        }
        Ok(())
    }
}

fn arms_race_resume(
    resume: &JsRecord<Value>,
    origin: &str,
    play_id: &str,
    queue: &str,
) -> EngineResult<(String, String, Vec<String>)> {
    let text = |key: &str| resume.get(key).and_then(Value::as_str).map(str::to_owned);
    let origin = text(origin).ok_or(EngineError::Invariant("Arms Race: the origin"))?;
    let play_id = text(play_id).ok_or(EngineError::Invariant("Arms Race: the play"))?;
    let queue: Vec<String> = literal(resume.get(queue).cloned().unwrap_or(Value::Null))?;
    Ok((origin, play_id, queue))
}
