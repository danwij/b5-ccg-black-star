use crate::match_random::MatchRandom;
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};

const INVALID: KernelError = KernelError::InvalidSnapshot("Babylon 4 rebuild");

impl ResidentMatch {
    pub(crate) fn completed_babylon_four_rebuild(&self, actor: &str) -> bool {
        let Some(name) = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
            .and_then(|seat| seat["displayName"].as_str())
        else {
            return false;
        };
        let message = format!("{name} finishes the Babylon 4 rebuild and shuffles.");
        self.snapshot["events"].as_array().is_some_and(|events| {
            events
                .iter()
                .any(|event| event["type"] == "public" && event["summary"] == message)
        }) && self.snapshot["conflicts"]
            .as_array()
            .is_some_and(|conflicts| {
                conflicts.iter().any(|conflict| {
                    conflict["won"] == true
                        && conflict["cardInstanceId"]
                            .as_str()
                            .and_then(|source| self.basic_conflict_card_behavior(source))
                            .is_some_and(|(_, rule)| {
                                rule["conflict"]["onWin"] == json!([{"op":"babylon4RebuildOffers"}])
                            })
                })
            })
    }

    pub(crate) fn active_babylon_four_rebuild(&self, actor: &str) -> bool {
        let rebuild = &self.snapshot["babylon4Rebuild"];
        matches!(
            rebuild["step"].as_str(),
            Some("remove-deck" | "add-outside" | "pick-hand")
        ) && rebuild["index"]
            .as_u64()
            .and_then(|index| usize::try_from(index).ok())
            .and_then(|index| rebuild["seats"].get(index))
            .is_some_and(|seat| *seat == actor)
    }

    fn babylon_four_rebuild_seats(&self, conflict: &Value) -> Option<Vec<Value>> {
        let commitments = conflict["commitments"].as_array()?;
        Some(
            self.snapshot["factions"]
                .as_array()?
                .iter()
                .filter(|seat| {
                    seat["eliminated"] == false
                        && !commitments.iter().any(|entry| {
                            entry["role"] == "oppose" && entry["seatId"] == seat["seatId"]
                        })
                })
                .map(|seat| seat["seatId"].clone())
                .collect(),
        )
    }

    fn babylon_four_prompt(
        &self,
        rebuild: &Value,
        source: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let index = usize::try_from(rebuild["index"].as_u64()?).ok()?;
        let actor = rebuild["seats"].as_array()?.get(index)?.as_str()?;
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let identity = self.vote_question_identity(source, true)?;
        let instances = self.snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_deref()?;
        let labeled = |id: &str| {
            let definition = instances.get(id)?["definitionId"].as_str()?;
            Some(json!({"id":id,"label":catalog.get(definition)?["name"].as_str()?}))
        };
        let deck = self.snapshot["deckOrder"][actor].as_array()?;
        let (kind, optional, visibility, prompt, public, options, min, max) =
            match rebuild["step"].as_str()? {
                "offer" => (
                    "babylon4-offer",
                    true,
                    "public",
                    "Accept the Babylon 4 deck rebuild?".to_owned(),
                    format!("{name} may rebuild their deck."),
                    vec![
                        json!({"id":"accept","label":"Rebuild hand and deck"}),
                        json!({"id":"decline","label":"Decline"}),
                    ],
                    1,
                    1,
                ),
                "remove-deck" => {
                    let mut options = vec![json!({"id":"none","label":"Remove no cards"})];
                    options.extend(
                        deck.iter()
                            .map(|id| labeled(id.as_str()?))
                            .collect::<Option<Vec<_>>>()?,
                    );
                    let max = options.len().min(11);
                    (
                        "babylon4-remove",
                        true,
                        "chooser",
                        "Remove up to 10 cards from your deck (from the game).".to_owned(),
                        format!("{name} is removing cards from their deck."),
                        options,
                        1,
                        max,
                    )
                }
                "add-outside" => {
                    let mut options = vec![json!({"id":"none","label":"Add no cards"})];
                    for (id, card) in instances {
                        if card["ownerSeat"] == actor
                            && card["zone"] == "outside"
                            && card["storedOnInstanceId"].is_null()
                        {
                            options.push(labeled(id)?);
                        }
                    }
                    let max = options.len().min(11);
                    (
                        "babylon4-add",
                        true,
                        "chooser",
                        "Add up to 10 cards from outside the game into your deck.".to_owned(),
                        format!("{name} is adding outside cards."),
                        options,
                        1,
                        max,
                    )
                }
                "pick-hand" => {
                    let need = deck.len().min(5);
                    if need == 0 {
                        return None;
                    }
                    let options = deck
                        .iter()
                        .map(|id| labeled(id.as_str()?))
                        .collect::<Option<Vec<_>>>()?;
                    (
                        "babylon4-hand",
                        false,
                        "chooser",
                        format!("Choose {need} card(s) for your new hand."),
                        format!("{name} is selecting a new hand."),
                        options,
                        need,
                        need,
                    )
                }
                _ => return None,
            };
        Some(json!({
            "questionSourceId":source,"chooserSeat":actor,"kind":kind,
            "optional":optional,"visibility":visibility,"prompt":prompt,"publicPrompt":public,
            "options":options,"min":min,"max":max,"resume":{"flow":kind,
                "questionSourceId":source,"questionSourceIdentity":identity},
            "decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    pub(crate) fn open_babylon_four_rebuild(
        &mut self,
        index: usize,
        sequence: u64,
        serial: u64,
    ) -> Result<u64, KernelError> {
        let conflict = self.snapshot["conflicts"].get(index).ok_or(INVALID)?;
        let source = conflict["cardInstanceId"].as_str().ok_or(INVALID)?;
        let seats = self.babylon_four_rebuild_seats(conflict).ok_or(INVALID)?;
        let rebuild = json!({"conflictId":conflict["id"],"seats":seats,"index":0,"step":"offer"});
        let prompt = self
            .babylon_four_prompt(&rebuild, source, sequence, serial)
            .ok_or(INVALID)?;
        let next = serial
            .checked_add(1)
            .filter(|next| *next <= MAX_SAFE_INTEGER)
            .ok_or(INVALID)?;
        self.snapshot["phase"] = "resolution".into();
        self.snapshot["substep"] = "order".into();
        self.snapshot["cursor"] = 0.into();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["nextSerial"] = next.into();
        self.snapshot["pending"] = prompt;
        self.snapshot["resolvingConflictId"] = rebuild["conflictId"].clone();
        self.snapshot["babylon4Rebuild"] = rebuild;
        Ok(next)
    }

    fn babylon_four_frame(&self) -> Option<(&str, &str, u64, usize, u64)> {
        if self.snapshot["substep"] != "order" || !self.supports_setup_board(SetupBoard::Aftermath)
        {
            return None;
        }
        let rebuild = &self.snapshot["babylon4Rebuild"];
        let id = rebuild["conflictId"].as_str()?;
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let conflict = conflicts.iter().find(|conflict| conflict["id"] == id)?;
        let source = conflict["cardInstanceId"].as_str()?;
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        if self.snapshot["resolvingConflictId"] != id
            || rebuild.as_object()?.len() != 4
            || conflict["won"] != true
            || behavior["conflict"]["onWin"] != json!([{"op":"babylon4RebuildOffers"}])
            || rebuild["seats"] != json!(self.babylon_four_rebuild_seats(conflict)?)
        {
            return None;
        }
        self.basic_conflict_marks(conflicts)?;
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let index = usize::try_from(rebuild["index"].as_u64()?).ok()?;
        let created_at = if index == 0 && rebuild["step"] == "offer" {
            sequence.checked_sub(2)?
        } else {
            sequence
        };
        let expected =
            self.babylon_four_prompt(rebuild, source, created_at, serial.checked_sub(1)?)?;
        (self.snapshot["pending"] == expected
            && self.snapshot["activeSeat"] == expected["chooserSeat"])
            .then_some((id, source, sequence, index, serial))
    }

    pub(crate) fn submit_babylon_four_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some((id, source, sequence, index, serial)) = self.babylon_four_frame() else {
            return Ok(Admission::NeedsGameplay);
        };
        let id = id.to_owned();
        let source = source.to_owned();
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if pending["decisionId"] != args["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let answers = match &args["optionIds"] {
            Value::Null => Vec::new(),
            Value::Array(answers) => answers.clone(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let count = answers.len() as u64;
        if count < pending["min"].as_u64().ok_or(INVALID)?
            || count > pending["max"].as_u64().ok_or(INVALID)?
        {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        }
        let options = pending["options"].as_array().ok_or(INVALID)?;
        if answers
            .iter()
            .any(|answer| !options.iter().any(|option| option["id"] == *answer))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let version = self.next_version()?;
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let result =
            self.advance_babylon_four(actor, &id, &source, index, sequence, serial, &answers);
        if !matches!(result, Ok(true)) {
            self.snapshot = original;
            return result.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    #[allow(clippy::too_many_arguments)]
    fn advance_babylon_four(
        &mut self,
        actor: &str,
        conflict: &str,
        source: &str,
        index: usize,
        mut sequence: u64,
        mut serial: u64,
        answers: &[Value],
    ) -> Result<bool, KernelError> {
        let mut rebuild = self.snapshot["babylon4Rebuild"].clone();
        let mut order = self.snapshot["deckOrder"][actor]
            .as_array()
            .ok_or(INVALID)?
            .clone();
        let mut finished = false;
        let step = match rebuild["step"].as_str().ok_or(INVALID)? {
            "offer" if answers.first().is_some_and(|answer| answer == "decline") => {
                rebuild["index"] = (index + 1).into();
                "offer"
            }
            "offer" => {
                for (id, card) in self.snapshot["instances"].as_object_mut().ok_or(INVALID)? {
                    if card["ownerSeat"] == actor && card["zone"] == "hand" {
                        card["zone"] = "deck".into();
                        card["faceDown"] = true.into();
                        order.push(id.as_str().into());
                    }
                }
                "remove-deck"
            }
            "remove-deck" => {
                for answer in answers.iter().filter(|entry| *entry != "none").take(10) {
                    let id = answer.as_str().ok_or(INVALID)?;
                    let card = &mut self.snapshot["instances"][id];
                    if card["ownerSeat"] != actor || card["zone"] != "deck" {
                        continue;
                    }
                    let definition = self
                        .event_catalog
                        .as_ref()
                        .and_then(|catalog| {
                            card["definitionId"].as_str().and_then(|id| catalog.get(id))
                        })
                        .ok_or(INVALID)?;
                    let personality = definition["personalityKey"]
                        .as_str()
                        .filter(|_| definition["identityClass"] != "multiple")
                        .map(str::to_owned);
                    card["zone"] = "removed".into();
                    card["entryGeneration"] = card["entryGeneration"]
                        .as_u64()
                        .and_then(|generation| generation.checked_add(1))
                        .ok_or(INVALID)?
                        .into();
                    card["combatRestrictions"] = json!([]);
                    card["neutralizedAtGeneration"] = Value::Null;
                    if let Some(personality) = personality {
                        self.append_action_record("removedPersonalities", personality.into());
                    }
                    order.retain(|entry| entry != answer);
                }
                "add-outside"
            }
            "add-outside" => {
                for answer in answers.iter().filter(|entry| *entry != "none").take(10) {
                    let id = answer.as_str().ok_or(INVALID)?;
                    let card = &mut self.snapshot["instances"][id];
                    if card["ownerSeat"] != actor || card["zone"] != "outside" {
                        continue;
                    }
                    card["zone"] = "deck".into();
                    card["faceDown"] = true.into();
                    order.push(answer.clone());
                }
                finished = order.is_empty();
                "pick-hand"
            }
            "pick-hand" => {
                for answer in answers {
                    let id = answer.as_str().ok_or(INVALID)?;
                    let card = &mut self.snapshot["instances"][id];
                    if card["ownerSeat"] != actor || card["zone"] != "deck" {
                        continue;
                    }
                    card["zone"] = "hand".into();
                    card["faceDown"] = true.into();
                    card["secretKey"] = format!("hand-{id}-{serial}").into();
                    serial = next_rebuild_serial(serial)?;
                    order.retain(|entry| entry != answer);
                }
                finished = true;
                "offer"
            }
            _ => return Ok(false),
        };
        rebuild["step"] = step.into();
        if finished {
            let seed = self.snapshot["randomState"]
                .as_u64()
                .and_then(|seed| u32::try_from(seed).ok())
                .ok_or(INVALID)?;
            let mut random =
                MatchRandom::new(seed, &self.snapshot["privateRandom"]).ok_or(INVALID)?;
            random
                .shuffle(&mut order, &format!("babylon4:{actor}"))
                .ok_or(INVALID)?;
            for (position, id) in order.iter().enumerate() {
                let id = id.as_str().ok_or(INVALID)?;
                self.snapshot["instances"][id]["secretKey"] =
                    format!("deck-{actor}-{serial}-{position}").into();
                serial = next_rebuild_serial(serial)?;
            }
            random.commit(&mut self.snapshot)?;
            let name = self.snapshot["factions"]
                .as_array()
                .ok_or(INVALID)?
                .iter()
                .find(|seat| seat["seatId"] == actor)
                .and_then(|seat| seat["displayName"].as_str())
                .ok_or(INVALID)?;
            let message = format!("{name} finishes the Babylon 4 rebuild and shuffles.");
            sequence = self.next_event_sequence()?;
            self.append_public_event(actor, message, sequence);
            rebuild["index"] = (index + 1).into();
            rebuild["step"] = "offer".into();
        }
        self.snapshot["deckOrder"][actor] = json!(order);
        if rebuild["index"].as_u64() == rebuild["seats"].as_array().map(|seats| seats.len() as u64)
        {
            self.snapshot["babylon4Rebuild"] = Value::Null;
            return self.begin_basic_aftermath(actor, conflict, sequence, serial);
        }
        let Some(prompt) = self.babylon_four_prompt(&rebuild, source, sequence, serial) else {
            return Ok(false);
        };
        self.snapshot["babylon4Rebuild"] = rebuild;
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["pending"] = prompt;
        self.snapshot["nextSerial"] = next_rebuild_serial(serial)?.into();
        Ok(true)
    }
}

fn next_rebuild_serial(serial: u64) -> Result<u64, KernelError> {
    serial
        .checked_add(1)
        .filter(|next| *next <= MAX_SAFE_INTEGER)
        .ok_or(INVALID)
}
