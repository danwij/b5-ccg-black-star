use crate::{
    MAX_SAFE_INTEGER, ResidentMatch,
    deck_validation::builtin_rules,
    resident_event::{in_play, political_race, seat_is_active, text_blanked},
    resident_rule_choice::{RuleAnswer, RuleOption, RulePrompt, RuleSource},
};
use serde_json::{Value, json};

impl ResidentMatch {
    /// The demotion is appended to the original play when the duty comes due,
    /// after the play's initial receipts have already consumed their serials.
    pub(crate) fn world_demotion_receipts(&self) -> Option<Vec<&Value>> {
        let mut receipts = Vec::new();
        let turn = self.snapshot["turn"].as_u64()?;
        let next_serial = self.snapshot["nextSerial"].as_u64()?;
        let operations = self.snapshot["operations"].as_array()?;
        for play in self.snapshot["eventPlays"].as_array()? {
            if !self.definition_creates_world_obligation(play["definitionId"].as_str()?) {
                continue;
            }
            let play_serial = play["id"]
                .as_str()?
                .strip_prefix("event-play-")?
                .parse::<u64>()
                .ok()?;
            let ids = play["operationIds"].as_array()?;
            let mut deferred = ids.iter().filter_map(|id| {
                let serial = id.as_str()?.strip_prefix("op-")?.parse::<u64>().ok()?;
                (serial > play_serial).then_some((id, serial))
            });
            let Some((id, serial)) = deferred.next() else {
                continue;
            };
            let due = play["turn"].as_u64()?.checked_add(1)?;
            if deferred.next().is_some() || ids.last()? != id || serial >= next_serial || due > turn
            {
                return None;
            }
            let receipt = operations.iter().find(|receipt| &receipt["id"] == id)?;
            let target = receipt["targetInstanceId"].as_str()?;
            let generation = receipt["targetEntryGeneration"].as_u64()?;
            let controller = receipt["rowReceipt"]["controller"].as_str()?;
            let revision = receipt["rowReceipt"]["revision"].as_u64()?;
            let card = self.snapshot["instances"].get(target)?;
            let reversed = play["reversed"].as_bool()?;
            let mut expected = crate::resident_row::row_demotion_receipt(
                serial, target, generation, controller, revision,
            );
            expected["reversed"] = reversed.into();
            if receipt != &expected
                || self.snapshot["eventPlays"]
                    .as_array()?
                    .iter()
                    .filter(|entry| {
                        entry["operationIds"]
                            .as_array()
                            .is_some_and(|ids| ids.contains(id))
                    })
                    .count()
                    != 1
                || revision < 2
                || generation == 0
                || generation > card["entryGeneration"].as_u64()?
                || !self.snapshot["factions"]
                    .as_array()?
                    .iter()
                    .any(|seat| seat["seatId"] == controller)
            {
                return None;
            }
            if !reversed
                && !self.snapshot["worldGoneMad"]
                    .as_array()?
                    .iter()
                    .any(|duty| {
                        duty["playId"] == play["id"]
                            && duty["due"] == due
                            && duty["settled"] == true
                            && duty["targetId"] == target
                            && duty["generation"] == generation
                    })
            {
                return None;
            }
            receipts.push(receipt);
        }
        Some(receipts)
    }

    pub(crate) fn world_demotion_of(&self, id: &str, card: &Value) -> Option<&Value> {
        self.world_demotion_receipts()?
            .into_iter()
            .filter(|receipt| {
                receipt["targetInstanceId"] == id
                    && receipt["targetEntryGeneration"] == card["entryGeneration"]
                    && receipt["seatId"] == card["controllerSeat"]
            })
            .max_by_key(|receipt| demotion_receipt_serial(receipt))
    }

    pub(crate) fn row_revision_after_world_demotion(&self, id: &str, card: &Value) -> Option<u64> {
        let receipt = self.world_demotion_of(id, card)?;
        if receipt["reversed"] != false {
            return None;
        }
        let revision = receipt["rowReceipt"]["revision"].as_u64()?;
        match card["zone"].as_str()? {
            "support" => Some(revision),
            "innerCircle" => revision.checked_add(1),
            _ => None,
        }
    }

    pub(crate) fn validate_world_obligation_history(&self, turn: u64) -> Option<()> {
        let state = &self.snapshot;
        let duties = match state.get("worldGoneMad") {
            Some(value) => value.as_array()?.as_slice(),
            None => &[],
        };
        let operations = state["operations"].as_array()?;
        let plays = state["eventPlays"].as_array()?;
        let mut active = 0;
        for receipt in operations
            .iter()
            .filter(|entry| is_world_obligation_receipt(entry))
        {
            let play = plays.iter().find(|play| {
                play["operationIds"]
                    .as_array()
                    .is_some_and(|ids| ids.contains(&receipt["id"]))
            })?;
            if !self.definition_creates_world_obligation(play["definitionId"].as_str()?)
                || receipt["reversed"] != play["reversed"]
            {
                return None;
            }
            let matching = duties
                .iter()
                .filter(|duty| duty["id"] == receipt["ruleEffectId"]);
            if receipt["reversed"] == true {
                if matching.count() != 0 {
                    return None;
                }
                continue;
            }
            let mut matching = matching;
            let duty = matching.next()?;
            let due = play["turn"].as_u64()?.checked_add(1)?;
            let target = state["instances"].get(duty["targetId"].as_str()?)?;
            let generation = duty["generation"].as_u64()?;
            let settled = duty
                .get("settled")
                .map(Value::as_bool)
                .unwrap_or(Some(false))?;
            if matching.next().is_some()
                || duty.as_object()?.len() != 9 + usize::from(duty.get("settled").is_some())
                || duty["sourceId"] != play["sourceInstanceId"]
                || duty["actor"] != play["playerSeat"]
                || duty["playId"] != play["id"]
                || duty["due"] != due
                || (settled && due > turn)
                || (!settled && due < turn)
                || generation == 0
                || generation > target["entryGeneration"].as_u64()?
                || !state["factions"]
                    .as_array()?
                    .iter()
                    .any(|seat| seat["seatId"] == duty["controller"])
                || !state["factions"]
                    .as_array()?
                    .iter()
                    .any(|seat| seat["race"] == duty["race"] || seat["factionId"] == duty["race"])
            {
                return None;
            }
            active += 1;
        }
        (active == duties.len()).then_some(())
    }

    pub(crate) fn world_discarded_character(&self, id: &str, card: &Value) -> Option<(u64, i64)> {
        if card["zone"] != "discard" || card["discardedFromPlay"] != true {
            return None;
        }
        let definition = self.basic_sponsored_definition(id, card, 3)?;
        if definition["primaryType"] != "character" {
            return None;
        }
        let generation = card["entryGeneration"].as_u64()?.checked_sub(1)?;
        let due = self.snapshot["worldGoneMad"]
            .as_array()?
            .iter()
            .find(|duty| {
                duty["settled"] == true
                    && duty["targetId"] == id
                    && duty["generation"] == generation
            })?["due"]
            .as_u64()?;
        let psi = definition["printedAbilities"]["psi"]
            .as_i64()
            .unwrap_or(0)
            .max(0);
        Some((due, psi))
    }

    pub(crate) fn world_conflict_observations<'a>(
        &self,
        revealed: impl Iterator<Item = &'a str> + Clone,
    ) -> Option<Vec<(String, Value)>> {
        let state = &self.snapshot;
        if !self.has_world_obligation_due() {
            return Some(Vec::new());
        }
        let catalog = self.event_catalog.as_deref()?;
        state["conflicts"]
            .as_array()?
            .iter()
            .filter(|conflict| {
                conflict.get("worldTargetRaces").is_none()
                    && (conflict["status"] == "initiated"
                        || revealed.clone().any(|id| conflict["id"] == id))
            })
            .map(|conflict| {
                Some((
                    conflict["id"].as_str()?.to_owned(),
                    json!(world_conflict_races(state, catalog, conflict)?),
                ))
            })
            .collect()
    }
}

pub(crate) fn demotion_receipt_serial(receipt: &Value) -> Option<u64> {
    receipt["id"].as_str()?.strip_prefix("op-")?.parse().ok()
}

pub(crate) fn apply_world_observations(state: &mut Value, observations: &[(String, Value)]) {
    if let Some(conflicts) = state.get_mut("conflicts").and_then(Value::as_array_mut) {
        for (id, races) in observations {
            if let Some(conflict) = conflicts
                .iter_mut()
                .find(|conflict| conflict["id"] == id.as_str())
            {
                conflict["worldTargetRaces"] = races.clone();
            }
        }
    }
}

fn world_conflict_races(
    state: &Value,
    catalog: &serde_json::Map<String, Value>,
    conflict: &Value,
) -> Option<Vec<String>> {
    let seats = state["factions"].as_array()?;
    let wars = state["civilWarRaces"].as_array()?;
    let mut races = Vec::new();
    let mut include = |race: &str| {
        push_race(&mut races, race);
        for seat in seats
            .iter()
            .filter(|seat| seat_is_active(seat) && seat["race"] == race)
        {
            push_race(&mut races, political_race(seat, wars)?);
        }
        Some(())
    };
    if let Some(race) = conflict["targetRace"]
        .as_str()
        .filter(|race| !race.is_empty())
    {
        include(race)?;
    }
    let target = conflict["targetCardId"]
        .as_str()
        .or_else(|| conflict["targetLocationId"].as_str())
        .and_then(|id| state["instances"].get(id));
    if let Some(target) = target {
        for race in world_target_loyalties(state, catalog, target)? {
            include(&race)?;
        }
    } else if let Some(seat_id) = conflict["targetFactionSeat"].as_str() {
        let seat = seats.iter().find(|seat| seat["seatId"] == seat_id)?;
        include(political_race(seat, wars)?)?;
    }
    Some(races)
}

fn push_race(races: &mut Vec<String>, race: &str) {
    if !race.is_empty() && !races.iter().any(|existing| existing == race) {
        races.push(race.into());
    }
}

fn world_target_loyalties(
    state: &Value,
    catalog: &serde_json::Map<String, Value>,
    target: &Value,
) -> Option<Vec<String>> {
    let definition = catalog.get(target["definitionId"].as_str()?)?;
    let printed = definition["printedRace"].as_str();
    let controller = target["controllerSeat"].as_str()?;
    let ruleset = state["manifest"]["rulesetId"].as_str()?;
    let rules = builtin_rules().ok()?;
    if state["abandonedSources"]
        .as_array()
        .is_some_and(|sources| !sources.is_empty())
    {
        return None;
    }
    let mut preferred = None;
    let mut attachment = None;
    if definition["primaryType"] == "character" && printed != Some("Drakh") && in_play(target) {
        for source in state["instances"].as_object()?.values() {
            if !in_play(source) || text_blanked(source) || source["suppressed"] == true {
                continue;
            }
            let applies_to_faction =
                source["controllerSeat"] == controller && definition["name"] != "Ambassador Kosh";
            let attaches_to_target = source["attachedTo"]
                .as_str()
                .is_some_and(|id| target["id"] == id)
                && source["neutralized"] != true;
            if !applies_to_faction && !attaches_to_target {
                continue;
            }
            let source_definition = catalog.get(source["definitionId"].as_str()?)?;
            let Some(reference) = source_definition["behaviorRefsByRuleset"][ruleset].as_str()
            else {
                continue;
            };
            let behavior = rules.resolve_behavior(reference)?;
            if applies_to_faction
                && let Some(race) = behavior["character"]["factionCharacterLoyalty"].as_str()
            {
                return Some(vec![race.to_owned()]);
            }
            if attaches_to_target {
                let enhancement = &behavior["enhancement"];
                if enhancement["hostImplantsPsiWard"] == true && preferred.is_none() {
                    preferred = Some(enhancement.clone());
                } else if attachment.is_none()
                    && (enhancement["hostRace"].is_string()
                        || enhancement["hostLoyalties"].is_array())
                {
                    attachment = Some(enhancement.clone());
                }
            }
        }
    }
    if let Some(enhancement) = preferred.or(attachment) {
        if let Some(races) = enhancement["hostLoyalties"].as_array() {
            return races
                .iter()
                .map(|race| race.as_str().map(str::to_owned))
                .collect();
        }
        return Some(
            enhancement["hostRace"]
                .as_str()
                .map(str::to_owned)
                .into_iter()
                .collect(),
        );
    }
    if let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str()
        && rules.resolve_behavior(reference)?["character"]["psiCorpsFactionIdentity"] == true
        && !text_blanked(target)
        && target["suppressed"] != true
        && state["factions"]
            .as_array()?
            .iter()
            .any(|seat| seat["seatId"] == controller && seat["psiCorps"] == true)
    {
        return Some(vec!["Human".into()]);
    }
    let personal_loyalty = in_play(target)
        && printed != Some("Drakh")
        && matches!(
            definition["primaryType"].as_str(),
            Some("character" | "location")
        );
    let race = if personal_loyalty {
        target["loyaltyRace"].as_str().or(printed)
    } else {
        printed
    };
    Some(race.map(str::to_owned).into_iter().collect())
}

pub(crate) fn copy_world_observation(actual: &Value, expected: &mut Value) -> Option<()> {
    if let Some(races) = actual.get("worldTargetRaces") {
        let mut unique = std::collections::HashSet::new();
        for race in races.as_array()? {
            let race = race.as_str().filter(|race| !race.is_empty())?;
            if !unique.insert(race) {
                return None;
            }
        }
        expected["worldTargetRaces"] = races.clone();
    }
    Some(())
}

fn world_obligation_satisfied(state: &Value, duty: &Value, turn: u64) -> Option<bool> {
    let target_id = duty["targetId"].as_str()?;
    let source_id = duty["sourceId"].as_str()?;
    let Some(target) = state["instances"].get(target_id).filter(|target| {
        (in_play(target) || target["zone"] == "agenda")
            && target["entryGeneration"] == duty["generation"]
    }) else {
        return Some(true);
    };
    if state["instances"].get(source_id).is_none() {
        return Some(true);
    }
    let controller = state["factions"]
        .as_array()?
        .iter()
        .find(|seat| seat["seatId"] == target["controllerSeat"])?;
    if controller["ambassadorInstanceId"] == target_id {
        return Some(true);
    }
    Some(state["conflicts"].as_array()?.iter().any(|conflict| {
        conflict["initiatorSeat"] == duty["controller"]
            && conflict["status"] == "resolved"
            && conflict["won"] == true
            && conflict["initiatedTurn"]
                .as_u64()
                .or_else(|| conflict["declaredTurn"].as_u64())
                == Some(turn)
            && conflict["worldTargetRaces"]
                .as_array()
                .is_some_and(|races| races.contains(&duty["race"]))
    }))
}

fn world_penalty_prompt<'a>(
    state: &Value,
    catalog: &serde_json::Map<String, Value>,
    duty: &'a Value,
    chooser: &'a str,
) -> Option<RulePrompt<'a>> {
    let source = state["instances"].get(duty["sourceId"].as_str()?)?;
    let target = state["instances"].get(duty["targetId"].as_str()?)?;
    let name = catalog.get(target["definitionId"].as_str()?)?["name"].as_str()?;
    let zone = target["zone"].as_str()?;
    let mut options = vec![RuleOption::new("discard", format!("Discard {name}"))];
    if zone == "innerCircle" {
        options.push(RuleOption::new("demote", format!("Demote {name}")));
    }
    Some(RulePrompt::new(
        RuleSource {
            id: duty["sourceId"].as_str()?,
            generation: source["entryGeneration"].as_u64()?,
        },
        chooser,
        "world-penalty",
        vec![
            duty["id"].clone(),
            target["entryGeneration"].clone(),
            json!(zone),
        ],
        options,
        false,
    ))
}

pub(crate) enum WorldTurnSettlement {
    Resolved { sequence: u64, serial: u64 },
    Paused,
}

impl ResidentMatch {
    pub(crate) fn has_world_obligation_due(&self) -> bool {
        self.snapshot["worldGoneMad"]
            .as_array()
            .is_some_and(|duties| {
                duties
                    .iter()
                    .any(|duty| duty["settled"] != true && duty["due"] == self.snapshot["turn"])
            })
    }

    pub(crate) fn settle_world_obligations(
        &mut self,
        command_actor: &str,
        turn: u64,
        sequence: u64,
        serial: u64,
        frame: Option<&crate::resident_rule_choice::RuleCommandFrame<'_>>,
    ) -> Option<WorldTurnSettlement> {
        if !self.has_world_obligation_due() {
            return Some(WorldTurnSettlement::Resolved { sequence, serial });
        }
        let catalog = self.event_catalog.as_deref()?;
        let mut staged = self.snapshot.clone();
        let mut sequence = sequence;
        let mut serial = serial;
        let mut answers = frame.map_or(&[][..], |frame| frame.answers).iter();
        let duties = self.snapshot["worldGoneMad"].as_array()?;
        for (index, duty) in duties.iter().enumerate() {
            if duty["settled"] == true || duty["due"] != turn {
                continue;
            }
            if !world_obligation_satisfied(&staged, duty, turn)? {
                let frame = frame?;
                let target_id = duty["targetId"].as_str()?;
                let chooser = staged["instances"][target_id]["controllerSeat"]
                    .as_str()?
                    .to_owned();
                let prompt = world_penalty_prompt(&staged, catalog, duty, &chooser)?;
                let Some(answer) = answers.next() else {
                    let name =
                        catalog
                            .get(staged["instances"][prompt.source.id]["definitionId"].as_str()?)?
                            ["name"]
                            .as_str()?;
                    let name = name.to_owned();
                    staged["sequence"] = sequence.into();
                    staged["nextSerial"] = serial.into();
                    crate::resident_rule_choice::suspend_rule_choice(
                        &mut staged,
                        frame,
                        &prompt,
                        &name,
                    )
                    .ok()?;
                    self.snapshot = staged;
                    return Some(WorldTurnSettlement::Paused);
                };
                if !prompt.accepts(answer) {
                    return None;
                }
                let applied = self.apply_world_penalty_operations(
                    &mut staged,
                    duty["actor"].as_str()?,
                    duty["sourceId"].as_str()?,
                    target_id,
                    &answer.option_id,
                    turn,
                    serial,
                )?;
                serial = serial
                    .checked_add(applied.receipts.len() as u64 + applied.effect_serials)
                    .filter(|serial| *serial < MAX_SAFE_INTEGER)?;
                if !applied.receipts.is_empty() {
                    if let Some(play_id) = duty["playId"].as_str() {
                        let play = staged["eventPlays"]
                            .as_array_mut()?
                            .iter_mut()
                            .find(|play| play["id"] == play_id)?;
                        play["operationIds"]
                            .as_array_mut()?
                            .extend(applied.receipts.iter().map(|entry| entry["id"].clone()));
                    }
                    staged["operations"]
                        .as_array_mut()?
                        .extend(applied.receipts);
                }
                for notice in applied.notices {
                    sequence = sequence
                        .checked_add(1)
                        .filter(|next| *next <= MAX_SAFE_INTEGER)?;
                    let mut event = json!({"sequence":sequence,"type":"public","summary":notice,
                        "data":{"visibility":"public"}});
                    if frame.checkpoint["activeSeat"] == command_actor {
                        event["data"]["commandActorSeatId"] = command_actor.into();
                    }
                    staged["events"].as_array_mut()?.push(event);
                }
            }
            staged["worldGoneMad"][index]["settled"] = true.into();
        }
        if answers.next().is_some() {
            return None;
        }
        staged["sequence"] = sequence.into();
        staged["nextSerial"] = serial.into();
        self.snapshot = staged;
        Some(WorldTurnSettlement::Resolved { sequence, serial })
    }
}

fn eligible_world_races<'a>(
    state: &'a Value,
    target_id: &str,
    target: &Value,
) -> Option<Vec<&'a str>> {
    if !matches!(
        target["zone"].as_str()?,
        "support" | "innerCircle" | "agenda"
    ) {
        return Some(Vec::new());
    }
    let seats = state["factions"].as_array()?;
    let controller = target["controllerSeat"].as_str()?;
    let from = seats.iter().find(|seat| seat["seatId"] == controller)?;
    if from["ambassadorInstanceId"] == target_id {
        return Some(Vec::new());
    }
    let wars = state["civilWarRaces"].as_array()?;
    let identity = political_race(from, wars)?;
    let race = from["race"].as_str()?;
    let tensions = state["tensions"].as_object()?;
    let mut eligible = Vec::new();
    for to in seats
        .iter()
        .filter(|seat| seat_is_active(seat) && seat["seatId"] != controller)
    {
        let to_identity = political_race(to, wars)?;
        let to_race = to["race"].as_str()?;
        let tension = tensions
            .get(&format!("{identity}->{to_identity}"))
            .filter(|value| !value.is_null())
            .or_else(|| tensions.get(&format!("{race}->{to_race}")))
            .and_then(Value::as_u64)
            .unwrap_or(2);
        if tension == 5 && !eligible.contains(&to_identity) {
            eligible.push(to_identity);
        }
    }
    Some(eligible)
}

pub(crate) fn world_race_prompt<'a>(
    state: &Value,
    actor: &'a str,
    source: &'a str,
    target_id: &str,
) -> Option<RulePrompt<'a>> {
    let target = state["instances"].get(target_id)?;
    let races = eligible_world_races(state, target_id, target)?;
    if races.is_empty() {
        return None;
    }
    let generation = state["instances"].get(source)?["entryGeneration"].as_u64()?;
    let options = races
        .iter()
        .map(|&race| RuleOption::new(race, race))
        .collect();
    let key_parts = vec![
        json!(target_id),
        json!(target["entryGeneration"].as_u64()?),
        json!(races),
    ];
    Some(RulePrompt::new(
        RuleSource {
            id: source,
            generation,
        },
        actor,
        "world-race",
        key_parts,
        options,
        false,
    ))
}

pub(crate) fn schedule_world_obligation(
    staged: &mut Value,
    actor: &str,
    source: &str,
    target_id: &str,
    answer: &RuleAnswer,
    turn: u64,
    serial: u64,
) -> Option<Value> {
    let target = staged["instances"].get(target_id)?;
    if !world_race_prompt(staged, actor, source, target_id)?.accepts(answer) {
        return None;
    }
    let due = turn
        .checked_add(1)
        .filter(|turn| *turn <= MAX_SAFE_INTEGER)?;
    let id = format!("world-{serial}");
    let receipt = world_obligation_receipt(serial, actor)?;
    let duty = json!({
        "id":id,"sourceId":source,"actor":actor,"controller":target["controllerSeat"],
        "targetId":target_id,"generation":target["entryGeneration"].as_u64()?,
        "race":answer.option_id,"due":due
    });
    let fields = staged.as_object_mut()?;
    let duties = fields
        .entry("worldGoneMad")
        .or_insert_with(|| json!([]))
        .as_array_mut()?;
    duties.push(duty);
    Some(receipt)
}

pub(crate) fn world_obligation_receipt(serial: u64, actor: &str) -> Option<Value> {
    let receipt_serial = serial
        .checked_add(1)
        .filter(|serial| *serial < MAX_SAFE_INTEGER)?;
    Some(
        json!({"id":format!("op-{receipt_serial}"),"kind":"turnRule","seatId":actor,
        "amount":1,"ruleEffectId":format!("world-{serial}"),"reversible":true,"reversed":false}),
    )
}

pub(crate) fn is_world_obligation_receipt(receipt: &Value) -> bool {
    receipt["kind"] == "turnRule"
        && receipt["ruleEffectId"]
            .as_str()
            .and_then(|id| id.strip_prefix("world-"))
            .is_some_and(|serial| serial.parse::<u64>().is_ok())
}

pub(crate) fn link_world_obligations(state: &mut Value, source: &str, play_id: &str) {
    if let Some(duties) = state.get_mut("worldGoneMad").and_then(Value::as_array_mut) {
        for duty in duties
            .iter_mut()
            .filter(|duty| duty["sourceId"] == source && duty["playId"].is_null())
        {
            duty["playId"] = play_id.into();
        }
    }
}

pub(crate) fn reverse_world_obligation(state: &mut Value, receipt: &Value) -> Option<()> {
    if let Some(duties) = state.get_mut("worldGoneMad") {
        duties
            .as_array_mut()?
            .retain(|duty| duty["id"] != receipt["ruleEffectId"]);
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn world_duty_uses_the_initiators_recorded_target_races() -> Result<(), &'static str> {
        let mut state = ResidentMatch {
            snapshot: json!({
                "turn":5,"manifest":{"rulesetId":"published-original-v1"},"civilWarRaces":["Human"],
                "factions":[
                    {"seatId":"a","race":"Human","factionId":"human-a"},
                    {"seatId":"b","race":"Human","factionId":"human-b"},
                    {"seatId":"c","race":"Narn","factionId":"narn","ambassadorInstanceId":"amb"}
                ],
                "instances":{
                    "source":{"zone":"discard"},
                    "subject":{"zone":"innerCircle","entryGeneration":3,"controllerSeat":"c"},
                    "location":{"id":"location","zone":"support","definitionId":"outpost",
                        "controllerSeat":"a","loyaltyRace":"Human"}
                },
                "worldGoneMad":[{"sourceId":"source","targetId":"subject","generation":3,
                    "controller":"c","race":"human-a","due":5}],
                "conflicts":[
                    {"id":"race","status":"initiated","targetRace":"Human"},
                    {"id":"seat","status":"initiated","targetFactionSeat":"b"},
                    {"id":"card","status":"declared","targetLocationId":"location","initiatorSeat":"c","declaredTurn":5},
                    {"id":"untargeted","status":"initiated"}
                ]
            }),
            version: 1,
            event_catalog: Some(std::sync::Arc::new(serde_json::Map::from_iter([(
                "outpost".into(),
                json!({
                    "primaryType":"location","printedRace":"Minbari"
                }),
            )]))),
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        };
        let observations = state
            .world_conflict_observations(["card"].into_iter())
            .ok_or_else(|| "world observation rejected")?;
        assert_eq!(
            observations,
            [
                ("race".into(), json!(["Human", "human-a", "human-b"])),
                ("seat".into(), json!(["human-b"])),
                ("card".into(), json!(["Human", "human-a", "human-b"])),
                ("untargeted".into(), json!([]))
            ]
        );
        apply_world_observations(&mut state.snapshot, &observations);
        state.snapshot["instances"]["location"]["loyaltyRace"] = "Centauri".into();
        state.snapshot["conflicts"][2]["status"] = "initiated".into();
        assert_eq!(state.world_conflict_observations(std::iter::empty()), Some(Vec::new()));
        state.snapshot["conflicts"][2]["status"] = "resolved".into();
        state.snapshot["conflicts"][2]["won"] = true.into();
        let mut wrong_initiator = state.snapshot.clone();
        wrong_initiator["conflicts"][2]["initiatorSeat"] = "b".into();
        assert_eq!(
            world_obligation_satisfied(&wrong_initiator, &wrong_initiator["worldGoneMad"][0], 5),
            Some(false)
        );
        let mut new_ambassador = wrong_initiator.clone();
        new_ambassador["factions"][2]["ambassadorInstanceId"] = "subject".into();
        assert_eq!(
            world_obligation_satisfied(&new_ambassador, &new_ambassador["worldGoneMad"][0], 5),
            Some(true)
        );
        let mut replaced_entry = wrong_initiator;
        replaced_entry["instances"]["subject"]["entryGeneration"] = 4.into();
        assert_eq!(
            world_obligation_satisfied(&replaced_entry, &replaced_entry["worldGoneMad"][0], 5),
            Some(true)
        );
        state
            .settle_world_obligations("a", 5, 10, 20, None)
            .ok_or_else(|| "recorded win did not settle the duty")?;
        assert_eq!(state.snapshot["worldGoneMad"][0]["settled"], true);
        assert_eq!(
            state.snapshot["conflicts"][2]["worldTargetRaces"],
            json!(["Human", "human-a", "human-b"])
        );
        Ok(())
    }

    #[test]
    fn world_penalty_resumes_with_the_current_controller_and_original_play()
    -> Result<(), &'static str> {
        use crate::resident_rule_choice::RuleCommandFrame;
        let checkpoint = json!({
            "matchId":"fixture","version":9,"turn":5,"sequence":10,"nextSerial":20,
            "manifest":{"rulesetId":"published-original-v1"},"activeSeat":"a",
            "factions":[{"seatId":"a","displayName":"A"},{"seatId":"b","displayName":"B","ambassadorInstanceId":"amb"}],
            "instances":{
                "source":{"id":"source","zone":"discard","entryGeneration":2,"definitionId":"source-def",
                    "ownerSeat":"a","controllerSeat":"a","faceDown":false},
                "target":{"id":"target","zone":"innerCircle","entryGeneration":3,"definitionId":"target-def",
                    "ownerSeat":"a","controllerSeat":"b","faceDown":false,"rowRevision":1}
            },
            "worldGoneMad":[{"id":"world-1","actor":"a","sourceId":"source","targetId":"target",
                "controller":"a","generation":3,"race":"Narn","due":5,"playId":"event-play-3"}],
            "conflicts":[],"events":[],"operations":[],"discardOrder":{"a":[],"b":[]},
            "eventPlays":[{"id":"event-play-3","operationIds":["op-2"]}]
        });
        let command = json!({"matchId":"fixture","expectedVersion":9,"commandId":"draw-decline",
            "kind":"submitChoice","args":{"decisionId":"draw","optionIds":["decline"]}});
        let mut state = ResidentMatch {
            snapshot: checkpoint.clone(),
            version: 9,
            event_catalog: Some(std::sync::Arc::new(serde_json::Map::from_iter([
                (
                    "source-def".into(),
                    json!({"name":"A World Gone Mad","primaryType":"event"}),
                ),
                (
                    "target-def".into(),
                    json!({"name":"Subject","primaryType":"character"}),
                ),
            ]))),
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        };
        let frame = RuleCommandFrame {
            checkpoint: &checkpoint,
            actor: "a",
            command: &command,
            answers: &[],
        };
        assert!(matches!(
            state.settle_world_obligations("a", 5, 10, 20, Some(&frame)),
            Some(WorldTurnSettlement::Paused)
        ));
        assert_eq!(state.snapshot["pending"]["chooserSeat"], "b");
        assert_eq!(
            state.snapshot["pending"]["options"],
            json!([
                {"id":"discard","label":"Discard Subject"}, {"id":"demote","label":"Demote Subject"}
            ])
        );
        let key = state.snapshot["continuityRuleChoice"]["key"]
            .as_str()
            .ok_or_else(|| "missing penalty key")?
            .to_owned();
        assert_eq!(
            key,
            r#"["world-penalty","source",2,"world-1",3,"innerCircle"]"#
        );
        for option_id in ["keep", "demote", "discard"] {
            state.snapshot = checkpoint.clone();
            let answers = [RuleAnswer {
                key: key.clone(),
                chooser: "b".into(),
                option_id: option_id.into(),
            }];
            let resolved_frame = RuleCommandFrame {
                answers: &answers,
                ..frame
            };
            let result = state.settle_world_obligations("a", 5, 10, 20, Some(&resolved_frame));
            match option_id {
                "demote" => {
                    assert!(matches!(
                        result,
                        Some(WorldTurnSettlement::Resolved {
                            sequence: 11,
                            serial: 21
                        })
                    ));
                    assert_eq!(state.snapshot["instances"]["target"]["zone"], "support");
                    assert_eq!(
                        state.snapshot["eventPlays"][0]["operationIds"],
                        json!(["op-2", "op-20"])
                    );
                    assert_eq!(state.snapshot["operations"][0]["rowReceipt"]["revision"], 2);
                }
                "discard" => {
                    assert!(matches!(
                        result,
                        Some(WorldTurnSettlement::Resolved {
                            sequence: 10,
                            serial: 20
                        })
                    ));
                    assert_eq!(state.snapshot["instances"]["target"]["zone"], "discard");
                    assert_eq!(state.snapshot["instances"]["target"]["entryGeneration"], 4);
                    assert_eq!(state.snapshot["discardOrder"]["a"], json!(["target"]));
                    assert_eq!(
                        state.snapshot["eventPlays"][0]["operationIds"],
                        json!(["op-2"])
                    );
                    assert_eq!(state.snapshot["operations"], json!([]));
                }
                _ => {
                    assert!(result.is_none());
                    assert_eq!(state.snapshot, checkpoint);
                    continue;
                }
            }
            assert_eq!(state.snapshot["worldGoneMad"][0]["settled"], true);
        }
        Ok(())
    }
}
