use crate::ResidentMatch;
use crate::deck_validation::builtin_rules;
use serde_json::{Map, Value, json};

pub(crate) fn named_replacement_names(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, [Value]>> {
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    let names = rule["character"]["canReplaceNamed"].as_array()?;
    (definition["primaryType"] == "character"
        && *rule == json!({"id":rule["id"],"character":{"canReplaceNamed":names}})
        && !names.is_empty()
        && names.iter().all(Value::is_string))
    .then(|| {
        let character = crate::card_rules::take_rule_field(rule, "character")?;
        match crate::card_rules::take_rule_field(character, "canReplaceNamed")? {
            std::borrow::Cow::Borrowed(value) => {
                Some(std::borrow::Cow::Borrowed(value.as_array()?.as_slice()))
            }
            std::borrow::Cow::Owned(Value::Array(values)) => Some(std::borrow::Cow::Owned(values)),
            _ => None,
        }
    })?
}

pub(crate) fn basic_sheridan_in_hand(definition: &Value, ruleset: &str) -> bool {
    let Some(rule) = definition["behaviorRefsByRuleset"][ruleset]
        .as_str()
        .and_then(|id| builtin_rules().ok()?.resolve_behavior(id))
    else {
        return false;
    };
    definition["name"] == "John Sheridan"
        && definition["primaryType"] == "character"
        && definition["printedRace"] == "Human"
        && definition["printedMarks"] == json!({"destiny":1})
        && *rule
            == json!({
                "id":"character.john-sheridan",
                "character":{
                    "canReplaceNamed":["Jeffrey Sinclair"],"replaceForeignNamed":true,
                    "firstNewMarkExtra":1,"initiateHandConflictExtra":true,
                    "activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[]}
                }
            })
}

fn paid_successor_terms(target: &Value, incoming: &Value, ruleset: &str) -> Option<u64> {
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(target["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    let terms = &rule["character"]["namedSuccessor"];
    (rule["id"] == "character.captain-sheridan-opening"
        && crate::resident_opening::supports_basic_ambassador_behavior(target, ruleset)
        && basic_sheridan_in_hand(incoming, ruleset)
        && terms["name"] == incoming["name"]
        && terms["transferMarks"] == true
        && terms["transferAllAttachments"] == true)
        .then_some(terms["cost"].as_u64().filter(|cost| *cost > 0)?)
}

pub(crate) fn named_replacement_setup_traits(definition: &Value, ruleset: &str) -> bool {
    named_replacement_names(definition, ruleset).is_some()
        && definition["normalizedTraits"]
            .as_array()
            .is_some_and(|traits| {
                traits.iter().all(|keyword| {
                    matches!(
                        keyword.as_str(),
                        Some("Crusade" | "Legacy" | "Explorer" | "Corporate")
                    )
                })
            })
}

pub(crate) struct NamedEntry<'a> {
    pub incoming: &'a str,
    pub target: &'a str,
    pub turn: u64,
    pub sequence: u64,
    pub actor: &'a str,
    pub cost: u64,
}

pub(crate) fn enter_named_character(card: &mut Value, zone: &Value) {
    card["zone"] = zone.clone();
    card["entryGeneration"] = 2.into();
    card["faceDown"] = false.into();
    card["lastEntryMethod"] = "replace".into();
    for (key, value) in
        json!({"uncontrolledGlobal":false,"combatRestrictions":[],"neutralizedAtGeneration":null,
        "attackDamageResistUntilEot":0,"ignoreNormalDamageUntilEot":false,
        "purgedAttachedMarks":{},"temporaryMarkGrants":[],"contextualMarkGrants":[],
        "purgedPrintedMarks":{},"textSuppressions":[]})
        .as_object()
        .into_iter()
        .flatten()
    {
        card[key] = value.clone();
    }
}

pub(crate) fn apply_character_replacement(
    state: &mut Value,
    catalog: &Map<String, Value>,
    actor: &str,
    turn: u64,
    (target, incoming, personality): (&str, Option<&str>, &str),
    transfer_ambassador: bool,
) -> Option<Option<String>> {
    let zone = state["instances"][target]["zone"].clone();
    state["instances"][target]["zone"] = "removed".into();
    if state["removedPersonalities"].is_null() {
        state["removedPersonalities"] = json!([]);
    }
    state["removedPersonalities"]
        .as_array_mut()?
        .push(personality.into());
    let Some(incoming) = incoming else {
        return Some(None);
    };
    let seat = state["factions"]
        .as_array_mut()?
        .iter_mut()
        .find(|seat| seat["seatId"] == actor)?;
    let player_name = seat["displayName"].as_str()?.to_owned();
    if transfer_ambassador {
        seat["ambassadorInstanceId"] = incoming.into();
        for attached in state["instances"]
            .as_object_mut()?
            .values_mut()
            .filter(|card| card["attachedTo"] == target)
        {
            attached["attachedTo"] = incoming.into();
        }
    }
    let old = &state["instances"][target];
    let old_name = catalog.get(old["definitionId"].as_str()?)?["name"].as_str()?;
    let marks = transfer_ambassador.then(|| old["marks"].clone());
    let card = &mut state["instances"][incoming];
    let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
    enter_named_character(card, &zone);
    if let Some(marks) = marks {
        card["marks"] = marks;
    }
    let record = json!({"definitionId":card["definitionId"],"instanceId":incoming,
        "generation":2,"playerSeat":actor,"turn":turn});
    if state["specialCardPlayHistory"].is_null() {
        state["specialCardPlayHistory"] = json!([]);
    }
    state["specialCardPlayHistory"].as_array_mut()?.push(record);
    if state["everEnteredNames"].is_null() {
        state["everEnteredNames"] = json!([]);
    }
    let names = state["everEnteredNames"].as_array_mut()?;
    if !names.iter().any(|prior| {
        prior
            .as_str()
            .is_some_and(|prior| prior.to_lowercase() == name.to_lowercase())
    }) {
        names.push(name.into());
    }
    let marks = crate::resident_event::special_entry_marks(incoming, 2);
    if !marks.is_empty() && state["observedMarkedPlays"].is_null() {
        state["observedMarkedPlays"] = json!([]);
    }
    if let Some(history) = state["observedMarkedPlays"].as_array_mut() {
        history.extend(marks);
        history.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
    }
    Some(Some(format!(
        "{player_name} replaces {old_name} with {name}."
    )))
}

impl ResidentMatch {
    pub(crate) fn named_entry_record(&self, id: &str, card: &Value) -> Option<&Value> {
        let history = self.snapshot["specialCardPlayHistory"].as_array()?;
        let entry = history.iter().find(|entry| entry["instanceId"] == id)?;
        (*entry
            == json!({"definitionId":card["definitionId"],"instanceId":id,
            "generation":2,"playerSeat":card["ownerSeat"],"turn":entry["turn"]}))
        .then_some(entry)
    }

    pub(crate) fn basic_named_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        if named_replacement_names(definition, ruleset).is_none()
            && !basic_sheridan_in_hand(definition, ruleset)
        {
            return None;
        }
        self.named_entry_record(id, card)?;
        (card["lastEntryMethod"] == "replace"
            && card["entryGeneration"] == 2
            && card["ownerSeat"] == card["controllerSeat"]
            && matches!(card["zone"].as_str(), Some("support" | "innerCircle")))
        .then_some(definition)
    }

    pub(crate) fn named_replacement_entries(&self) -> Option<Vec<NamedEntry<'_>>> {
        let Some(records) = self.snapshot.get("specialCardPlayHistory") else {
            return Some(Vec::new());
        };
        let instances = self.snapshot["instances"].as_object()?;
        let events = self.snapshot["events"].as_array()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut entries = Vec::new();
        let payoffs = self.basic_payoff_reveals()?;
        let festivals = self.basic_festival_reveals()?;
        let mut previous_sequence = 0;
        for record in records.as_array()? {
            let incoming = record["instanceId"].as_str()?;
            let actor = record["playerSeat"].as_str()?;
            let turn = record["turn"].as_u64()?;
            let card = instances.get(incoming)?;
            if self.basic_hidden_vote_contingency(incoming, card).is_some()
                || payoffs.iter().any(|payoff| payoff.source == incoming)
                || festivals.iter().any(|festival| festival.source == incoming)
            {
                continue;
            }
            if self
                .basic_reversal_definition(card["definitionId"].as_str()?)
                .is_some()
            {
                continue;
            }
            let definition = self.basic_named_entry(incoming, card)?;
            let choices = named_replacement_names(definition, ruleset);
            let catalog = self.event_catalog.as_ref()?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            let name = seat["displayName"].as_str()?;
            let incoming_name = definition["name"].as_str()?;
            if record != self.named_entry_record(incoming, card)?
                || !(1..=current_turn).contains(&turn)
            {
                return None;
            }
            let mut matches = instances.iter().filter_map(|(id, candidate)| {
                if candidate["zone"] != "removed" || candidate["controllerSeat"] != actor {
                    return None;
                }
                let old = catalog.get(candidate["definitionId"].as_str()?)?;
                let old_name = old["name"].as_str()?;
                let cost = if let Some(choices) = &choices {
                    self.basic_succession_character(id, candidate)?;
                    if !choices.iter().any(|option| {
                        option
                            .as_str()
                            .is_some_and(|n| n.to_lowercase() == old_name.to_lowercase())
                    }) || candidate["sponsoredAtTurn"].as_u64()? > turn
                    {
                        return None;
                    }
                    0
                } else {
                    if seat["ambassadorInstanceId"] != incoming
                        || candidate["entryGeneration"] != 1
                        || candidate["ownerSeat"] != actor
                        || card["zone"] != "innerCircle"
                    {
                        return None;
                    }
                    paid_successor_terms(old, definition, ruleset)?
                };
                let summary = format!("{name} replaces {old_name} with {incoming_name}.");
                let mut matching_events = events.iter().filter(|event| {
                    event["summary"] == summary
                        && event["type"] == "public"
                        && event["sequence"]
                            .as_u64()
                            .is_some_and(|n| n > previous_sequence)
                });
                let event = matching_events.next()?;
                matching_events.next().is_none().then_some((
                    id.as_str(),
                    event["sequence"].as_u64()?,
                    cost,
                ))
            });
            let (target, sequence, cost) = matches.next()?;
            if matches.next().is_some()
                || entries
                    .iter()
                    .any(|entry: &NamedEntry<'_>| entry.target == target)
            {
                return None;
            }
            entries.push(NamedEntry {
                incoming,
                target,
                turn,
                sequence,
                actor,
                cost,
            });
            previous_sequence = sequence;
        }
        Some(entries)
    }

    pub(crate) fn named_replacement_receipts<'a>(
        &self,
        entry: &NamedEntry<'_>,
        payments: &'a [Value],
        next_serial: u64,
    ) -> Option<Vec<&'a Value>> {
        if entry.cost == 0 {
            return None;
        }
        let paid_at = entry.sequence.checked_sub(1)?;
        let mut total = 0u64;
        let mut expected_serial = None;
        let mut self_paid = false;
        let mut matched = Vec::new();
        for payment in payments.iter().filter(|payment| {
            payment["actor"] == entry.actor
                && payment["sequence"] == paid_at
                && payment["turn"] == entry.turn
                && payment.get("characterId").is_none()
                && payment.get("eventSourceId").is_none()
        }) {
            let serial = payment["id"]
                .as_str()?
                .strip_prefix("payment-")?
                .parse::<u64>()
                .ok()?;
            let payer = payment["payer"].as_str()?;
            let amount = payment["amount"].as_u64().filter(|amount| *amount > 0)?;
            let mut expected = crate::influence_payment::ordinary_payment_receipt(
                entry.actor,
                serial,
                paid_at,
                entry.turn,
                amount,
            );
            expected["payer"] = payer.into();
            if self_paid
                || expected_serial.is_some_and(|expected| expected != serial)
                || *payment != expected
                || (payer != entry.actor
                    && !self.basic_corporate_foreign_receipt(entry.actor, payer, payment))
            {
                return None;
            }
            self_paid = payer == entry.actor;
            total = total.checked_add(amount)?;
            expected_serial =
                Some(serial.checked_add(
                    1 + u64::from(self.basic_payment_creates_corporate_debt(serial)),
                )?);
            matched.push(payment);
        }
        (total == entry.cost && expected_serial? < next_serial).then_some(matched)
    }

    pub(crate) fn basic_named_replacement(
        &self,
        actor: &str,
        target: &str,
        incoming: &str,
    ) -> Option<&str> {
        let instances = self.snapshot["instances"].as_object()?;
        let old = instances.get(target)?;
        let new = instances.get(incoming)?;
        let target_definition = self.basic_succession_character(target, old)?;
        let catalog = self.event_catalog.as_ref()?;
        let definition = catalog.get(new["definitionId"].as_str()?)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let names = named_replacement_names(definition, ruleset)?;
        let printed_name = target_definition["name"].as_str()?;
        let personality = target_definition["personalityKey"].as_str()?;
        if old["controllerSeat"] != actor
            || old["faceDown"] != false
            || !old["freeReplaceWithName"].is_null()
            || !matches!(old["zone"].as_str(), Some("support" | "innerCircle"))
            || new["zone"] != "hand"
            || new["ownerSeat"] != actor
            || new["controllerSeat"] != actor
            || new["entryGeneration"] != 1
            || !names.iter().any(|name| {
                name.as_str()
                    .is_some_and(|name| name.to_lowercase() == printed_name.to_lowercase())
            })
            || !self.snapshot["removedPersonalities"]
                .as_array()?
                .iter()
                .all(|other| other != personality)
            || self.snapshot["bannedIdentityKeys"]
                .as_array()?
                .contains(&definition["identityKey"])
            || self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .any(|conflict| {
                    conflict["status"] == "initiated"
                        && conflict["commitments"].as_array().is_some_and(|entries| {
                            entries.iter().any(|entry| entry["instanceId"] == target)
                        })
                })
            || instances.values().any(|card| {
                card["attachedTo"] == target
                    && matches!(
                        card["zone"].as_str(),
                        Some("support" | "innerCircle" | "agenda")
                    )
            })
        {
            return None;
        }
        if definition["identityClass"] != "multiple" {
            for (id, card) in instances {
                if id == target
                    || !matches!(
                        card["zone"].as_str(),
                        Some("support" | "innerCircle" | "agenda")
                    )
                {
                    continue;
                }
                let other = catalog.get(card["definitionId"].as_str()?)?;
                if other["identityKey"] == definition["identityKey"]
                    || (!definition["personalityKey"].is_null()
                        && other["personalityKey"] == definition["personalityKey"])
                {
                    return None;
                }
            }
        }
        Some(personality)
    }

    pub(crate) fn basic_paid_successor_cost(
        &self,
        actor: &str,
        target: &str,
        incoming: &Value,
    ) -> Option<i64> {
        let instances = self.snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_ref()?;
        let old = instances.get(target)?;
        let definition = catalog.get(old["definitionId"].as_str()?)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let cost = i64::try_from(paid_successor_terms(definition, incoming, ruleset)?).ok()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let mut available = seat["influenceRating"]
            .as_i64()?
            .checked_sub(seat["appliedInfluence"].as_i64()?)?;
        if available < cost && self.basic_active_corporation(actor) {
            let payers = self.basic_corporation_payers(actor)?;
            for payer in payers.others {
                available = available.checked_add(i64::try_from(payer.available).ok()?)?;
            }
        }
        if old["zone"] != "innerCircle"
            || old["controllerSeat"] != actor
            || old["faceDown"] != false
            || !old["freeReplaceWithName"].is_null()
            || seat["ambassadorInstanceId"] != target
            || available < cost
            || self.snapshot["bannedIdentityKeys"]
                .as_array()?
                .contains(&incoming["identityKey"])
        {
            return None;
        }
        Some(cost)
    }

    pub(crate) fn basic_named_replacement_options(&self, actor: &str) -> Option<Vec<Value>> {
        let instances = self.snapshot["instances"].as_object()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_ref()?;
        let mut hand = Vec::new();
        for (id, card) in instances {
            if card["zone"] == "hand" && card["ownerSeat"] == actor {
                let definition = catalog.get(card["definitionId"].as_str()?)?;
                if named_replacement_names(definition, ruleset).is_some()
                    || basic_sheridan_in_hand(definition, ruleset)
                {
                    hand.push((id, definition));
                }
            }
        }
        // The TypeScript public-state reconstruction currently rejects privateRandom.
        let public_quote = self.snapshot.get("privateRandom").is_none();
        let actor_seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let personal_budget = actor_seat["influenceRating"]
            .as_i64()?
            .checked_sub(actor_seat["appliedInfluence"].as_i64()?)?;

        let mut options = Vec::new();
        for (target, old) in instances {
            if old["controllerSeat"] != actor
                || !matches!(old["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            for (incoming, definition) in &hand {
                let paid = basic_sheridan_in_hand(definition, ruleset);
                let cost = if paid {
                    self.basic_paid_successor_cost(actor, target, definition)
                } else {
                    self.basic_named_replacement(actor, target, incoming)
                        .map(|_| 0)
                };
                let Some(cost) = cost else { continue };
                if paid
                    && (!old["leaderOf"].is_null()
                        || !self.snapshot["conflicts"].as_array()?.is_empty()
                        || instances.iter().any(|(id, card)| {
                            (card["attachedTo"] == target.as_str()
                                && self
                                    .basic_attached_character_enhancement(id, card)
                                    .is_none())
                                || matches!(
                                    card["zone"].as_str(),
                                    Some("support" | "innerCircle" | "agenda")
                                ) && (card["faceDown"] == true
                                    || card["definitionId"]
                                        .as_str()
                                        .and_then(|id| catalog.get(id))
                                        .is_none_or(|other| {
                                            other["identityKey"] == definition["identityKey"]
                                                || other["printedMarks"]
                                                    .as_object()
                                                    .is_none_or(|marks| !marks.is_empty())
                                        }))
                        }))
                {
                    return None;
                }
                let old_definition = catalog.get(old["definitionId"].as_str()?)?;
                let old_name = old_definition["name"].as_str()?;
                let new_name = definition["name"].as_str()?;
                let departed_leader = old["leaderOf"]
                    .as_str()
                    .zip(self.basic_leadership_strength(target, old));
                let mut replacement = json!({
                    "targetRef":target,"incomingRef":incoming,"controllerSeat":actor,
                    "influenceCost":cost,"fullyModeled":false,"discountedDefinitionIds":[],
                    "lostLeadership":usize::from(departed_leader.is_some()),"lostCommitments":0
                });
                if public_quote && cost > personal_budget {
                    replacement["plans"] = json!([]);
                } else if public_quote {
                    replacement["fullyModeled"] = true.into();
                    let mut power = Vec::new();
                    let mut abilities = Vec::new();
                    let mut marks = Vec::new();
                    let no_marks = json!({"destiny":0,"doom":0,"strife":0,"conspiracy":0,"shadow":0,"vorlon":0});
                    for seat in self.snapshot["factions"].as_array()? {
                        let seat_id = seat["seatId"].as_str()?;
                        let rating = seat["influenceRating"]
                            .as_i64()?
                            .checked_add(seat["powerBonus"].as_i64()?)?;
                        power.push(json!({"seatId":seat_id,"before":rating,"after":rating,
                        "blockedBefore":false,"blockedAfter":false}));
                        let mut before = 0i64;
                        let mut removed = 0;
                        let mut lost_leadership = 0;
                        for (id, card) in instances {
                            if card["controllerSeat"] != seat_id
                                || card["neutralized"] == true
                                || !matches!(
                                    card["zone"].as_str(),
                                    Some("support" | "innerCircle" | "agenda")
                                )
                            {
                                continue;
                            }
                            let def = catalog.get(card["definitionId"].as_str()?)?;
                            let damage = card["normalDamage"].as_i64()?;
                            let mut leadership = 0i64;
                            for (leader_id, leader) in instances {
                                if leader["leaderOf"] == id.as_str()
                                    && leader["neutralized"] == false
                                {
                                    leadership = leadership.checked_add(
                                        self.basic_leadership_strength(leader_id, leader)?,
                                    )?;
                                }
                            }
                            let amount = definition_abilities(def, damage, leadership)?;
                            before = before.checked_add(amount)?;
                            if id == target {
                                removed = amount;
                            }
                            if let Some((fleet, strength)) = departed_leader
                                && fleet == id
                            {
                                let after = definition_abilities(
                                    def,
                                    damage,
                                    leadership.checked_sub(strength)?,
                                )?;
                                lost_leadership = amount.checked_sub(after)?;
                            }
                        }
                        let after = if actor == seat_id {
                            before
                                .checked_sub(removed)?
                                .checked_sub(lost_leadership)?
                                .checked_add(definition_abilities(definition, 0, 0)?)?
                        } else {
                            before
                        };
                        abilities.push(json!({"seatId":seat_id,"before":before,"after":after}));
                        let mut before_marks = no_marks.clone();
                        if paid {
                            for card in instances.values().filter(|card| {
                                card["controllerSeat"] == seat_id
                                    && matches!(
                                        card["zone"].as_str(),
                                        Some("support" | "innerCircle" | "agenda")
                                    )
                            }) {
                                for (mark, count) in card["marks"].as_object()? {
                                    before_marks[mark] = before_marks[mark]
                                        .as_u64()?
                                        .checked_add(count.as_u64()?)?
                                        .into();
                                }
                            }
                        }
                        let mut after_marks = before_marks.clone();
                        if paid && actor == seat_id {
                            after_marks["destiny"] = after_marks["destiny"]
                                .as_u64()?
                                .checked_add(definition["printedMarks"]["destiny"].as_u64()?)?
                                .into();
                        }
                        marks.push(
                            json!({"seatId":seat_id,"before":before_marks,"after":after_marks}),
                        );
                    }
                    replacement["plans"] = json!([{"controllerSeat":actor,"power":power,
                        "abilities":abilities,"marks":marks,"discardedRefs":[]}]);
                }
                let charge = if cost == 0 {
                    String::new()
                } else {
                    format!(" (apply {cost} influence)")
                };
                options.push(json!({"id":format!("replace:{target}:{incoming}"),
                    "replacement":replacement,
                    "label":format!("Replace {old_name} with {new_name}{charge}.")}));
            }
        }
        Some(options)
    }
}

fn definition_abilities(definition: &Value, damage: i64, leadership: i64) -> Option<i64> {
    ["diplomacy", "intrigue", "psi", "military", "leadership"]
        .into_iter()
        .try_fold(0i64, |total, ability| {
            let printed = definition["printedAbilities"][ability]
                .as_i64()
                .unwrap_or(0);
            let led = if ability == "military" { leadership } else { 0 };
            total.checked_add(printed.checked_add(led)?.saturating_sub(damage).max(0))
        })
}
