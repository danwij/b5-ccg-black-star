use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch, resident_setup::SetupBoard};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub(crate) fn lead_records(
    actor: &str,
    (leader, generation): (&str, u64),
    fleet: &str,
    turn: u64,
    serial: u64,
    payment_key: &str,
) -> [Value; 3] {
    let action = format!("card-action-{}", serial + 1);
    [
        json!({"id":leader,"generation":generation,"turn":turn,"sequence":serial}),
        json!({
            "id":action,"sourceId":leader,"generation":generation,"turn":turn,"rotationSequence":serial,
            "key":"lead","canceled":false,"preserved":false,"leadingFleetId":fleet,"leadingFleetGeneration":2,
        }),
        json!({
            "actor":actor,"id":leader,"generation":generation,"kind":"lead","paymentKey":payment_key,
            "turn":turn,"actionId":action,"rotationSequence":serial,
        }),
    ]
}

impl ResidentMatch {
    pub(crate) fn basic_leadership_strength(&self, id: &str, card: &Value) -> Option<i64> {
        self.basic_leadership_strength_in(id, card, card["leaderOf"].as_str())
    }

    /// Leadership while leading `fleet`, which matters for cards that gain
    /// Leadership from the fleet they lead (Harkar, Warleader Shakiri).
    pub(crate) fn basic_leadership_strength_in(
        &self,
        id: &str,
        card: &Value,
        fleet: Option<&str>,
    ) -> Option<i64> {
        if card["neutralized"] != false {
            return None;
        }
        self.basic_leadership_rating_in(id, card, fleet)
    }

    pub(crate) fn basic_leadership_rating(&self, id: &str, card: &Value) -> Option<i64> {
        self.basic_leadership_rating_in(id, card, card["leaderOf"].as_str())
    }

    fn basic_leadership_rating_in(
        &self,
        id: &str,
        card: &Value,
        fleet: Option<&str>,
    ) -> Option<i64> {
        let actor = card["controllerSeat"].as_str()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let retired = self.basic_retired_fleet_leader(id, card).is_some()
            || self.basic_retired_participant(id, card).is_some()
            || self.retired_succession_character(id, card).is_some();
        if card["faceDown"] != false
            || (!retired
                && (!matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                    || (seat["ambassadorInstanceId"] != id
                        && self.sponsored_character_psi(id, card).is_none())))
        {
            return None;
        }
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let printed = definition["printedAbilities"]["leadership"]
            .as_i64()
            .unwrap_or(0);
        let bonus = self.leading_bonus(card, definition, fleet)?;
        let damage = if self.ignores_damage_reduction(card) {
            0
        } else {
            card["normalDamage"].as_i64()?
        };
        let strength = printed.checked_add(bonus)?.saturating_sub(damage).max(0);
        (strength > 0).then_some(strength)
    }

    pub(crate) fn basic_leadership_option(
        &self,
        actor: &str,
        id: &str,
        card: &Value,
        (fleet, target): (&str, &Value),
        last_conflict: Option<&Value>,
    ) -> Option<Value> {
        let fleet_definition = self.basic_sponsored_fleet(fleet, target)?;
        if card["controllerSeat"] != actor
            || target["controllerSeat"] != actor
            || target["neutralized"] != false
            || card["rotated"] != false
            || card["neutralizedAtTurn"] == self.snapshot["turn"]
            || !card["leaderOf"].is_null()
            || self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .chain(last_conflict)
                .any(|conflict| {
                    conflict["status"] != "resolved"
                        && !matches!(
                            conflict["type"].as_str(),
                            Some("military" | "diplomacy" | "intrigue" | "untyped")
                        )
                })
            || self.snapshot["instances"]
                .as_object()?
                .values()
                .filter(|other| other["leaderOf"] == fleet && other["zone"] != "removed")
                .count() as u64
                >= self.basic_fleet_leader_capacity(fleet)
        {
            return None;
        }
        let strength = self.basic_leadership_strength_in(id, card, Some(fleet))?;
        let suppressed = self.fleet_leadership_suppressed(fleet, target, None)?;
        let contribution = if suppressed { 0 } else { strength };
        let leader = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let wounds = target["normalDamage"].as_i64()?;
        let marked_bonus = crate::resident_sponsorship::basic_alliance_fleet_rule(
            fleet_definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
        )
        .and_then(|rule| rule["militaryWhileLedByMark"]["amount"].as_i64())
        .unwrap_or(0);
        let mut before = json!({
            "viewRef":fleet,"definitionId":target["definitionId"],"name":fleet_definition["name"],
            "primaryType":"fleet","ownerSeat":actor,"controllerSeat":actor,"zone":"support",
            "rotated":target["rotated"],"neutralized":false,"normalDamage":wounds,"severeDamage":target["severeDamage"],
            "marks":{},"hidden":false,"race":fleet_definition["printedRace"],"printedCost":fleet_definition["printedCost"],
            "effectiveTraits":fleet_definition["boldTraits"],"abilities":{},
        });
        for ability in ["diplomacy", "intrigue", "psi", "military", "leadership"] {
            before["abilities"][ability] = fleet_definition["printedAbilities"][ability]
                .as_i64()
                .unwrap_or(0)
                .saturating_sub(wounds)
                .max(0)
                .into();
        }
        let mut leaders = self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter(|(_, source)| {
                source["leaderOf"] == fleet
                    && source["neutralized"] == false
                    && source["zone"] != "removed"
            });
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let marked = if marked_bonus > 0 {
            leaders.clone().try_fold(false, |marked, (id, card)| {
                Some(marked || self.basic_leader_destiny_at(id, card, serial)?)
            })?
        } else {
            false
        };
        let marked_base = if marked { marked_bonus } else { 0 };
        let leadership = if suppressed {
            marked_base
        } else {
            leaders.try_fold(marked_base, |sum, (source, card)| {
                sum.checked_add(self.basic_leadership_strength(source, card)?)
            })?
        };
        let projected_bonus =
            if marked_bonus > 0 && !marked && self.basic_leader_destiny_at(id, card, serial)? {
                marked_bonus
            } else {
                0
            };
        let military = self
            .basic_fleet_military_at(
                fleet_definition,
                self.fleet_printed_military(target, fleet_definition, None)?,
                self.snapshot["turn"].as_u64()?,
                serial,
            )?
            .checked_add(leadership)?;
        before["abilities"]["military"] = military.saturating_sub(wounds).max(0).into();
        let mut after = before.clone();
        after["abilities"]["military"] = military
            .checked_add(contribution)?
            .checked_add(projected_bonus)?
            .saturating_sub(wounds)
            .max(0)
            .into();
        let severe = target["severeDamage"].as_i64()?;
        if wounds > 0 || severe > 0 {
            let after_military = military
                .checked_add(contribution)?
                .checked_add(projected_bonus)?;
            for (view, base_military) in [(&mut before, military), (&mut after, after_military)] {
                let abilities: Vec<_> = ["diplomacy", "intrigue", "psi", "military", "leadership"]
                    .into_iter()
                    .filter_map(|ability| {
                        let base = if ability == "military" {
                            base_military
                        } else {
                            fleet_definition["printedAbilities"][ability]
                                .as_i64()
                                .unwrap_or(0)
                        };
                        let current = view["abilities"][ability].as_i64()?;
                        (base > 0 || current > 0).then(
                            || json!({"ability":ability,"beforeDamage":base,"current":current}),
                        )
                    })
                    .collect();
                if severe > 0 || !abilities.is_empty() {
                    view["damageReadout"] = json!({
                        "kind":if wounds > 0 { "ordinary" } else { "severe" },
                        "normalDamage":wounds,"severeDamage":severe,"neutralized":false,"abilities":abilities,
                    });
                }
            }
        }
        let mut power = Vec::new();
        let mut ratings = Vec::new();
        for seat in self.snapshot["factions"].as_array()? {
            let rating = seat["influenceRating"].as_i64()?;
            let total = rating.checked_add(seat["powerBonus"].as_i64()?)?;
            power.push(json!({"seatId":seat["seatId"],"before":total,"after":total,
                "blockedBefore":false,"blockedAfter":false}));
            ratings.push(json!({"seatId":seat["seatId"],"before":rating,"after":rating}));
        }
        let preview = self.basic_leadership_conflict_preview(
            id,
            fleet,
            before["abilities"]["military"].as_i64()?,
            after["abilities"]["military"].as_i64()?,
            last_conflict,
        )?;
        // Match TypeScript's field order in serialized pending offers.
        let mut option = json!({"id":format!("lead:{id}:{fleet}")});
        if !suppressed {
            option["development"] = json!({"sourceRef":id,"influenceCost":0,"targets":[
                {"targetRef":fleet,"ability":"military","amount":strength,"conflicts":preview.roles}]});
        }
        option["label"] = format!(
            "Lead {} with {}.",
            fleet_definition["name"].as_str()?,
            leader["name"].as_str()?,
        )
        .into();
        option["actionOpportunity"] = json!({"kind":"lead","sourceRef":id,"before":preview.rewards_before,"plans":[
            {"targetRef":fleet,"outcome":{"influenceCost":0,"power":power,"rating":ratings,
            "after":preview.rewards_after,"impact":{"conflicts":preview.conflicts,"threats":preview.threats,"losses":[]}},
            "fleet":{"before":before,"after":after},"recruits":[]}]});
        Some(option)
    }

    pub(crate) fn active_lead_record(&self, id: &str) -> Option<&Value> {
        self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .find(|action| {
                action["sourceId"] == id
                    && action["key"] == "lead"
                    && action.get("stopped").is_none()
            })
    }

    pub(crate) fn validate_basic_leadership(&self) -> Option<()> {
        let sources = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| action["key"] == "lead");
        let native: Vec<_> = self.snapshot["nativeCharacterActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| action["kind"] == "lead")
            .collect();
        let instances = self.snapshot["instances"].as_object()?;
        let turn = self.snapshot["turn"].as_u64()?;
        let rotations = self.snapshot["nativeCharacterRotations"].as_array();
        let native_cutoff = self.snapshot["nativeCharacterActions"]
            .as_array()
            .and_then(|actions| actions.last())
            .and_then(|entry| entry["turn"].as_u64())
            .unwrap_or(0)
            .saturating_sub(1);
        let rotation_cutoff = rotations
            .and_then(|entries| entries.last())
            .and_then(|entry| entry["turn"].as_u64())
            .unwrap_or(0)
            .saturating_sub(1);
        let mut leaders = HashSet::new();
        let mut fleets = HashMap::<&str, u64>::new();
        let mut matched_native = 0;
        let mut action_ids = HashSet::new();
        for action in sources {
            let id = action["sourceId"].as_str()?;
            let fleet = action["leadingFleetId"].as_str()?;
            let serial = action["rotationSequence"].as_u64()?;
            let action_turn = action["turn"].as_u64()?;
            let card = instances.get(id)?;
            let actor = card["controllerSeat"].as_str()?;
            let retired = self.basic_retired_fleet_leader(id, card).is_some();
            let generation = if retired || self.basic_retired_participant(id, card).is_some() {
                2
            } else {
                card["entryGeneration"].as_u64()?
            };
            if serial == 0
                || serial.checked_add(1)? >= self.snapshot["nextSerial"].as_u64()?
                || serial >= MAX_SAFE_INTEGER
                || !(1..=turn).contains(&action_turn)
            {
                return None;
            }
            let stopped = action.get("stopped").is_some_and(|value| value == true);
            let [rotation, mut expected, _] =
                lead_records(actor, (id, generation), fleet, action_turn, serial, "");
            if stopped {
                expected["stopped"] = true.into();
            }
            if *action != expected
                || !action_ids.insert(action["id"].as_str()?)
                || instances.get(fleet)?["controllerSeat"] != actor
                || (action_turn >= rotation_cutoff && !rotations?.contains(&rotation))
            {
                return None;
            }
            let host = instances.get(fleet)?;
            self.basic_fleet_entry_at(fleet, host, serial)?;
            if !stopped && retired {
                let retire_turn = card["neutralizedAtTurn"].as_u64()?;
                if !card["leaderOf"].is_null()
                    || card["sustainLeadership"] != true
                    || turn > retire_turn.saturating_add(1)
                    || (turn > retire_turn && self.snapshot["phase"] != "ready")
                    || instances.get(fleet)?["zone"] != "discard"
                {
                    return None;
                }
            } else if !stopped {
                if card["leaderOf"] != fleet
                    || card["rotated"] != true
                    || card["rotationSequence"] != serial
                    || card["sustainLeadership"] != true
                    || !leaders.insert(id)
                {
                    return None;
                }
                if card["zone"] == "removed" {
                    self.retired_succession_character(id, card)?;
                }
                let count = fleets.entry(fleet).or_default();
                *count += u64::from(card["zone"] != "removed");
                if *count > self.basic_previous_flagship_capacity(fleet) {
                    return None;
                }
                if card["neutralized"] == true && instances.get(fleet)?["neutralized"] != true {
                    return None;
                }
                self.basic_leadership_rating(id, card)?;
            }
            if action_turn >= native_cutoff {
                let record = native
                    .iter()
                    .find(|entry| entry["actionId"] == action["id"])?;
                let key_text = record["paymentKey"].as_str()?;
                let key: Value = serde_json::from_str(key_text).ok()?;
                let (previous, previous_id) = self.previous_basic_action(id, serial)?;
                let [_, _, expected_native] = lead_records(
                    actor,
                    (id, generation),
                    fleet,
                    action_turn,
                    serial,
                    key_text,
                );
                if **record != expected_native
                    || key
                        != json!([
                            action_turn,
                            actor,
                            key[2].as_u64()?,
                            id,
                            generation,
                            previous,
                            previous_id,
                            "lead"
                        ])
                {
                    return None;
                }
                matched_native += 1;
            }
        }
        (native.len() == matched_native
            && instances
                .iter()
                .all(|(id, card)| card["leaderOf"].is_null() || leaders.contains(id.as_str())))
        .then_some(())
    }

    pub(crate) fn basic_sustain_sources(&self) -> Vec<Value> {
        if let Some(end) = self.snapshot["forbidSustainUntilTurn"].as_u64()
            && self.snapshot["turn"]
                .as_u64()
                .is_some_and(|turn| turn <= end)
        {
            return Vec::new();
        }
        let instances = &self.snapshot["instances"];
        instances
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, card)| {
                card["leaderOf"].as_str().is_some_and(|id| {
                    instances[id]["zone"] == "support"
                        && !self.cannot_sustain_leading(card, &instances[id])
                }) && card["neutralized"] == false
                    && card["zone"] != "removed"
            })
            .map(|(id, _)| Value::from(id.as_str()))
            .collect()
    }

    fn basic_sustain_prompt(
        &self,
        sources: &[Value],
        keep: &[Value],
        kept_actions: &[Value],
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let instances = self.snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_deref()?;
        let chooser = instances.get(sources.first()?.as_str()?)?["controllerSeat"].as_str()?;
        let mut options = vec![json!({"id":"sustain:none","label":"Sustain nothing"})];
        let mut remaining = Vec::new();
        for source in sources {
            let id = source.as_str()?;
            let card = instances.get(id)?;
            if card["controllerSeat"] != chooser {
                remaining.push(source);
                continue;
            }
            let fleet = card["leaderOf"].as_str()?;
            let leadership = self.basic_leadership_strength(id, card)?;
            let target = instances.get(fleet)?;
            let definition = self.basic_sponsored_fleet(fleet, target)?;
            let at_risk = crate::resident_attack::bare_fleet_damage(definition, target).is_some();
            let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
            options.push(json!({
                "id":format!("sustain:{id}"),
                "leadershipSustain":{"sourceRef":id,"fleets":[
                    {"targetRef":fleet,"atRiskWithoutLeadership":at_risk,"leadership":leadership}
                ]},
                "label":format!("Sustain {name}"),
            }));
        }
        Some(json!({
            "chooserSeat":chooser,"kind":"sustain","optional":true,"visibility":"public",
            "prompt":"Choose actions to sustain. Sustained cards stay rotated.",
            "publicPrompt":"Sustain decisions are being made.",
            "options":options,"min":1,"max":options.len()-1,
            "resume":{"flow":"sustain","remaining":remaining,"keep":keep,"keptActions":kept_actions},
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    pub(crate) fn write_basic_sustain(
        &mut self,
        sources: &[Value],
        keep: &[Value],
        kept_actions: &[Value],
        sequence: u64,
        serial: u64,
    ) -> Result<(), KernelError> {
        if serial >= MAX_SAFE_INTEGER {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let prompt = self
            .basic_sustain_prompt(sources, keep, kept_actions, sequence, serial)
            .ok_or_else(|| KernelError::InvalidSnapshot("sustain sources"))?;
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.snapshot["pending"] = prompt;
        Ok(())
    }

    fn validates_basic_sustain(&self) -> Option<()> {
        if !self.supports_setup_board(SetupBoard::Ready) {
            return None;
        }
        self.validate_basic_leadership()?;
        let seats = self.snapshot["factions"].as_array()?;
        let turn = self.snapshot["turn"].as_u64()?;
        if self.snapshot["cursor"] != seats.len()
            || self.snapshot["readyResourcesOpen"] != true
            || !seats.iter().all(|seat| {
                seat["conflictDeclared"] == false
                    && seat["appliedInfluence"] == 0
                    && seat["continuityApplication"] == json!({"turn":turn,"applied":0})
                    && seat["beginningTurnRating"]
                        == json!({"turn":turn,"rating":seat["influenceRating"]})
            })
        {
            return None;
        }
        let pending = &self.snapshot["pending"];
        let chooser = pending["chooserSeat"].as_str()?;
        let resume = &pending["resume"];
        let keep = resume["keep"].as_array()?;
        let kept_actions = resume["keptActions"].as_array()?;
        let sources = self.basic_sustain_sources();
        let mut before_chooser = HashSet::new();
        let mut sources_left = Vec::new();
        for id in sources {
            let source = id.as_str()?;
            let seat = self.snapshot["instances"][source]["controllerSeat"].as_str()?;
            if seat == chooser || !sources_left.is_empty() {
                sources_left.push(id);
            } else {
                before_chooser.insert(seat);
            }
        }
        // Instance order can interleave sources owned by seats already prompted.
        sources_left.retain(|source| {
            source.as_str().is_some_and(|id| {
                self.snapshot["instances"][id]["controllerSeat"]
                    .as_str()
                    .is_some_and(|seat| !before_chooser.contains(seat))
            })
        });
        if keep.len() != kept_actions.len()
            || !keep.iter().zip(kept_actions).all(|(source, action)| {
                source.as_str().is_some_and(|id| {
                    self.snapshot["instances"][id]["controllerSeat"]
                        .as_str()
                        .is_some_and(|seat| {
                            before_chooser.contains(seat)
                                && self
                                    .active_lead_record(id)
                                    .is_some_and(|record| record["id"] == *action)
                        })
                })
            })
        {
            return None;
        }
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?.checked_sub(1)?;
        (self.basic_sustain_prompt(&sources_left, keep, kept_actions, sequence, serial)?
            == *pending)
            .then_some(())
    }

    fn advance_basic_sustain(
        &mut self,
        actor: &str,
        answers: &[Value],
        sequence: u64,
    ) -> Result<bool, KernelError> {
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let resume = &self.snapshot["pending"]["resume"];
        let (Some(remaining), Some(mut keep), Some(mut kept_actions)) = (
            resume["remaining"].as_array(),
            resume["keep"].as_array().cloned(),
            resume["keptActions"].as_array().cloned(),
        ) else {
            return Ok(false);
        };
        for id in answers
            .iter()
            .filter_map(|option| option.as_str()?.strip_prefix("sustain:"))
        {
            if id != "none" {
                let Some(action) = self.active_lead_record(id) else {
                    return Ok(false);
                };
                kept_actions.push(action["id"].clone());
                keep.push(id.into());
            }
        }
        if remaining.is_empty() {
            self.finish_basic_sustain(actor, sequence, serial, &keep)
        } else {
            self.write_basic_sustain(&remaining.clone(), &keep, &kept_actions, sequence, serial)?;
            Ok(true)
        }
    }

    pub(crate) fn pump_basic_sustain(&mut self, actor: &str) -> Result<bool, KernelError> {
        while self.snapshot["pending"]["resume"]["flow"] == "sustain" {
            let Some(chooser) = self.snapshot["pending"]["chooserSeat"]
                .as_str()
                .filter(|seat| self.auto_declines(seat))
                .map(str::to_owned)
            else {
                return Ok(true);
            };
            let sequence = self.snapshot["sequence"]
                .as_u64()
                .and_then(|sequence| sequence.checked_add(1))
                .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
                .ok_or_else(|| KernelError::InvalidSnapshot("sequence"))?;
            self.append_automatic_choice(actor, &chooser, "public", sequence);
            if !self.advance_basic_sustain(actor, &[Value::from("sustain:none")], sequence)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub(crate) fn apply_preference_in_sustain(&mut self, actor: &str) -> Result<bool, KernelError> {
        if self.validates_basic_sustain().is_none() {
            return Ok(false);
        }
        self.pump_basic_sustain(actor)
    }

    pub(crate) fn submit_basic_sustain(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object() || self.validates_basic_sustain().is_none() {
            return Ok(Admission::NeedsGameplay);
        }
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
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let max = pending["max"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("pending.max"))?;
        if !(1..=max).contains(&(answers.len() as u64)) {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        }
        if answers.iter().any(|answer| {
            !pending["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|option| option["id"] == *answer))
        }) {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        if answers.len() > 1 && answers.contains(&Value::from("sustain:none")) {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose actions or sustain nothing.",
            ));
        }
        let version = self.next_version()?;
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("sequence"))?;
        let previous = self.snapshot.clone();
        let applied = self
            .advance_basic_sustain(actor, answers, sequence)
            .and_then(|advanced| {
                if advanced {
                    self.pump_basic_sustain(actor)
                } else {
                    Ok(false)
                }
            });
        if !matches!(applied, Ok(true)) {
            self.snapshot = previous;
            return applied.map(|_| Admission::NeedsGameplay);
        }
        self.snapshot["currentArgs"] = args.clone();
        Ok(self.complete_success(command_id, version))
    }
}
