use crate::resident_finish::ResidentCommand;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::HashSet;

pub(crate) struct DiscardExecution {
    frame: Value,
    answers_used: usize,
}

impl DiscardExecution {
    pub(crate) fn new(frame: Value) -> Self {
        Self {
            frame,
            answers_used: 0,
        }
    }
}

impl ResidentMatch {
    pub(crate) fn may_order_basic_discards(&self) -> bool {
        if self.snapshot.get("discardCommandContinuation").is_some() {
            return false;
        }
        let mut fleet_owners = HashSet::new();
        self.snapshot["instances"]
            .as_object()
            .is_some_and(|instances| {
                instances.iter().any(|(id, card)| {
                    card["zone"] == "support"
                        && (card["leaderOf"].is_string()
                            || self.basic_attached_flagship(id, card).is_some()
                            || (self.basic_sponsored_fleet(id, card).is_some()
                                && !fleet_owners.insert(card["ownerSeat"].as_str())))
                })
            })
    }

    pub(crate) fn settle_basic_discard_orders(
        &mut self,
        groups: Vec<(String, Vec<Value>)>,
        mut serial: u64,
    ) -> Result<(u64, Option<Value>), KernelError> {
        let mut batch_index = self
            .discard_execution
            .as_ref()
            .map_or(0, |execution| execution.answers_used);
        for (owner, cards) in groups {
            let pile = self.snapshot["discardOrder"][&owner]
                .as_array_mut()
                .ok_or_else(|| KernelError::InvalidSnapshot("discardOrder"))?;
            if let [card] = cards.as_slice() {
                pile.insert(0, card["instanceId"].clone());
                continue;
            }
            let execution = self
                .discard_execution
                .as_mut()
                .ok_or_else(|| KernelError::InvalidSnapshot("discard command"))?;
            let group = json!({"ownerSeat":owner,"previousTopToBottom":pile,"cards":cards});
            let key = json!([batch_index, group]).to_string();
            let answer = execution.frame["discardAnswers"]
                .as_array()
                .and_then(|answers| answers.get(batch_index));
            batch_index += 1;
            if let Some(answer) = answer {
                let order = answer["order"]
                    .as_array()
                    .filter(|order| {
                        valid_discard_selection(&cards, order) && order.len() == cards.len()
                    })
                    .ok_or_else(|| KernelError::InvalidSnapshot("discard order answer"))?;
                if answer["batchKey"] != key || answer["chooser"] != owner {
                    return Err(KernelError::InvalidSnapshot("discard order answer"));
                }
                pile.splice(..0, order.iter().cloned());
                execution.answers_used += 1;
                serial = serial
                    .checked_add(cards.len() as u64 - 1)
                    .filter(|serial| *serial < MAX_SAFE_INTEGER)
                    .ok_or_else(|| KernelError::InvalidSnapshot("discard decision counters"))?;
            } else {
                let mut frame = execution.frame.clone();
                frame["batch"] = json!({"owners":[group]});
                frame["batchKey"] = key.into();
                frame["selected"] = json!([]);
                // The cleanup caller assigns the full batch, including other owners.
                return Ok((serial, Some(frame)));
            }
        }
        Ok((serial, None))
    }

    pub(crate) fn basic_discard_order_prompt(&self, frame: &Value, serial: u64) -> Option<Value> {
        let [group] = frame["batch"]["owners"].as_array()?.as_slice() else {
            return None;
        };
        let owner = group["ownerSeat"].as_str()?;
        let pile = self.snapshot["discardOrder"][owner].as_array()?;
        let draw_cleanup =
            self.snapshot["phase"] == "draw" && self.snapshot["substep"] == "cleanup";
        let declaration_cleanup = (self.snapshot["phase"] == "conflict"
            && self.snapshot["substep"] == "declare"
            || self.snapshot["phase"] == "action" && self.snapshot["substep"] == "actions")
            && frame["checkpoint"]["pending"]["resume"]["flow"] == "war-target"
            && self.snapshot["conflicts"]
                .as_array()?
                .last()?
                .get("isaOverridePayment")
                .is_some();
        if (!draw_cleanup && !declaration_cleanup)
            || group["previousTopToBottom"].as_array() != Some(pile)
        {
            return None;
        }
        let cards = group["cards"].as_array()?;
        let selected = frame["selected"].as_array()?;
        if !valid_discard_selection(cards, selected) {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == owner)?["displayName"]
            .as_str()?;
        let definitions = self.event_catalog.as_deref()?;
        let options: Vec<Value> = cards
            .iter()
            .filter(|reference| !selected.contains(&reference["instanceId"]))
            .map(|reference| {
                let id = reference["instanceId"].as_str()?;
                let card = self.snapshot["instances"].get(id)?;
                if card["zone"] != "discard"
                    || card["ownerSeat"] != owner
                    || card["entryGeneration"] != reference["generation"]
                    || pile.contains(&Value::from(id))
                {
                    return None;
                }
                let label = definitions.get(card["definitionId"].as_str()?)?["name"].as_str()?;
                Some(json!({"id":id,"label":label}))
            })
            .collect::<Option<_>>()?;
        if options.len() < 2 {
            return None;
        }
        let seq = self.snapshot["sequence"].as_u64()?;
        Some(json!({
            "chooserSeat":owner,"kind":"list","optional":false,"visibility":"public",
            "prompt":format!("Choose discard position {} from the top.",selected.len()+1),
            "publicPrompt":format!("{name} is ordering simultaneous discards."),
            "options":options,"min":1,"max":1,
            "resume":{"flow":"discard-command-order","batchKey":frame["batchKey"]},
            "decisionId":format!("dec-{seq}-{serial}"),
        }))
    }

    pub(crate) fn submit_basic_discard_order(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(frame) = self.snapshot.get("discardCommandContinuation") else {
            return Ok(Admission::NeedsGameplay);
        };
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .filter(|serial| (1..MAX_SAFE_INTEGER).contains(serial))
            .ok_or_else(|| KernelError::InvalidSnapshot("discard decision counters"))?;
        let pending = &self.snapshot["pending"];
        if self.basic_discard_order_prompt(frame, serial - 1).as_ref() != Some(pending) {
            return Ok(Admission::NeedsGameplay);
        }
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let Some([selection]) = args["optionIds"].as_array().map(Vec::as_slice) else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !pending["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|entry| entry["id"] == *selection))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let mut frame = frame.clone();
        let chosen = frame["selected"]
            .as_array_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard selections"))?;
        chosen.push(selection.clone());
        let cards = frame["batch"]["owners"][0]["cards"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard batch"))?;
        let selected = frame["selected"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard selections"))?;
        let remaining: Vec<_> = cards
            .iter()
            .map(|card| &card["instanceId"])
            .filter(|id| !selected.contains(id))
            .collect();
        let version = self.next_version()?;
        if remaining.len() > 1 {
            let Some(prompt) = self.basic_discard_order_prompt(&frame, serial) else {
                return Ok(Admission::NeedsGameplay);
            };
            self.snapshot["currentArgs"] = args.clone();
            self.snapshot["discardCommandContinuation"] = frame;
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = (serial + 1).into();
            return Ok(self.complete_success(command_id, version));
        }
        let order: Vec<_> = selected.iter().chain(remaining.into_iter()).collect();
        let answer = json!({"batchKey":frame["batchKey"],"chooser":actor,"order":order});
        if frame.get("discardAnswers").is_none() {
            frame["discardAnswers"] = json!([]);
        }
        frame["discardAnswers"]
            .as_array_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard order answers"))?
            .push(answer);
        self.replay_basic_discard_order(actor, command_id, version, frame)
    }

    fn replay_basic_discard_order(
        &mut self,
        actor: &str,
        command_id: &str,
        version: u64,
        frame: Value,
    ) -> Result<Admission, KernelError> {
        let replay_actor = frame["actor"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard actor"))?
            .to_owned();
        let command: ResidentCommand = serde_json::from_value(frame["command"].clone())?;
        let root = &frame["checkpoint"];
        let root_version = command.header.expected_version;
        if root["version"] != root_version
            || root_version >= self.version
            || root["matchId"] != self.snapshot["matchId"]
            || command.match_id != self.snapshot["matchId"]
            || root.get("discardCommandContinuation").is_some()
        {
            return Ok(Admission::NeedsGameplay);
        }
        let original_events = root["events"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("events"))?
            .len();
        let expected_answers = frame["discardAnswers"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("discard order answers"))?
            .len();
        let original = std::mem::replace(&mut self.snapshot, root.clone());
        let original_version = std::mem::replace(&mut self.version, root_version);
        self.discard_execution = Some(DiscardExecution::new(frame));
        let result = self.apply_choice_command(&replay_actor, &command);
        let fully_replayed = self
            .discard_execution
            .take()
            .is_some_and(|execution| execution.answers_used == expected_answers);
        if !fully_replayed
            || !matches!(&result, Ok(Admission::Recorded { result }) if result["ok"] == true)
        {
            self.snapshot = original;
            self.version = original_version;
            return result.map(|_| Admission::NeedsGameplay);
        }
        // The ordering answer owns the replayed events. Earlier receipts stay immutable.
        for event in self.snapshot["events"]
            .as_array_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("events"))?
            .iter_mut()
            .skip(original_events)
        {
            if event["data"].get("commandActorSeatId").is_some() {
                event["data"]["commandActorSeatId"] = actor.into();
            }
        }
        self.snapshot["receipts"] = original["receipts"].clone();
        Ok(self.complete_success(command_id, version))
    }
}

fn valid_discard_selection(cards: &[Value], selection: &[Value]) -> bool {
    let ids: HashSet<_> = cards
        .iter()
        .filter_map(|card| card["instanceId"].as_str())
        .collect();
    let mut selected = HashSet::new();
    ids.len() == cards.len()
        && selection.iter().all(|choice| {
            choice
                .as_str()
                .is_some_and(|id| ids.contains(id) && selected.insert(id))
        })
}
