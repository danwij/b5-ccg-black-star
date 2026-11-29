use crate::{
    Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch, deck_validation::builtin_rules,
    resident_setup::SetupBoard,
};
use serde_json::{Value, json};
use std::borrow::Cow;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discard_receipt_makes_the_conflict_reversal_preview_incomplete() -> Result<(), KernelError> {
        let conflict = json!({"id":"conflict-9"});
        let game = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"status":"playing","sequence":12,
            "receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "factions":[{"seatId":"a","influenceRating":4}],
            "operations":[
                {"kind":"eventZoneChange","zoneChange":"discard","conflictId":"conflict-8",
                    "reversible":true,"reversed":false},
                {"kind":"gainInfluence","effectPhase":"resolution","seatId":"a","amount":3,
                    "conflictId":"conflict-9","reversible":true,"reversed":false},
                {"kind":"eventZoneChange","zoneChange":"discard","conflictId":"conflict-9",
                    "reversible":true,"reversed":false},
                {"kind":"eventZoneChange","zoneChange":"discard","conflictId":"conflict-9",
                    "aftermathPlayId":"aftermath-play-17","reversible":true,"reversed":false}
            ],
        }))?;
        assert_eq!(game.direct_conflict_receipts(&conflict), Some(vec![1, 2]));
        assert_eq!(
            game.conflict_reversal_preview(&conflict),
            Some((
                vec![json!({"kind":"influence","seatId":"a","amount":-1})],
                false
            ))
        );
        Ok(())
    }
}

struct ParticipantMarkAftermath {
    effect: Cow<'static, Value>,
    mark: (&'static str, u64),
}

fn unrest_aftermath(definition: &Value, ruleset: &str) -> Option<Cow<'static, Value>> {
    if definition["primaryType"] != "aftermath"
        || definition["identityClass"] != "multiple"
        || !definition["printedCost"].is_null()
        || !definition["printedMarks"].as_object()?.is_empty()
        || !definition["marksGranted"].as_object()?.is_empty()
    {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if !rule
        .as_object()?
        .keys()
        .all(|key| matches!(key.as_str(), "id" | "aftermath"))
    {
        return None;
    }
    let effect = crate::card_rules::take_rule_field(rule, "aftermath")?;
    if !effect.as_object()?.keys().all(|key| {
        matches!(
            key.as_str(),
            "needsWon"
                | "needsParticipant"
                | "needsSupported"
                | "conflictTypes"
                | "immediate"
                | "useSelectedFilter"
                | "target"
                | "ops"
        )
    }) || effect["needsWon"] != true
        || effect["needsParticipant"] != false
        || effect["needsSupported"] != false
        || !effect["conflictTypes"].as_array()?.is_empty()
        || !effect["immediate"].is_boolean()
        || effect["useSelectedFilter"] != false
        || !matches!(effect["target"].as_str(), Some("none" | "character"))
    {
        return None;
    }
    ResidentMatch::supports_unrest_aftermath_operations(
        &effect["ops"],
        effect["target"] == "character",
    )?;
    Some(effect)
}

fn participant_mark_aftermath(
    definition: &Value,
    ruleset: &str,
) -> Option<ParticipantMarkAftermath> {
    if definition["primaryType"] != "aftermath"
        || definition["identityClass"] != "multiple"
        || !definition["printedCost"].is_null()
        || !definition["marksGranted"].as_object()?.is_empty()
    {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if !rule
        .as_object()?
        .keys()
        .all(|key| matches!(key.as_str(), "id" | "aftermath"))
    {
        return None;
    }
    let effect = crate::card_rules::take_rule_field(rule, "aftermath")?;
    if !effect.as_object()?.keys().all(|key| {
        matches!(
            key.as_str(),
            "needsWon"
                | "needsParticipant"
                | "needsSupported"
                | "conflictTypes"
                | "immediate"
                | "useSelectedFilter"
                | "target"
                | "ops"
        )
    }) || effect["needsParticipant"] != true
        || !effect["needsSupported"].is_boolean()
        || !effect["conflictTypes"]
            .as_array()?
            .iter()
            .all(Value::is_string)
        || !(effect.get("needsWon")?.is_null() || effect["needsWon"].is_boolean())
        || effect["immediate"] != false
        || effect["useSelectedFilter"] != false
        || effect["target"] != "participant"
    {
        return None;
    }
    let mark = ResidentMatch::participant_aftermath_mark(&effect["ops"])?;
    if !definition["printedMarks"]
        .as_object()?
        .iter()
        .all(|(printed, amount)| printed == mark.0 && *amount == mark.1)
    {
        return None;
    }
    Some(ParticipantMarkAftermath { effect, mark })
}

pub(crate) fn basic_ballot_aftermath_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    (definition["primaryType"] == "aftermath" && definition["identityClass"] == "multiple"
        && definition["printedCost"].is_null() && definition["printedMarks"] == json!({})
        && definition["marksGranted"] == json!({})
        && *rule == json!({"id":rule["id"],"aftermath":{"needsWon":true,"needsParticipant":false,
            "needsSupported":false,"conflictTypes":["diplomacy"],"immediate":false,"useSelectedFilter":false,
            "target":"none","anyPlayerMayPlay":true,"factionAftermath":true,"remainsInPlay":true,
            "cancelCouncilVoteOnBallot":true,"ops":[]}}))
        .then(|| crate::card_rules::take_rule_field(rule, "aftermath"))?
}

pub(crate) fn influence_reversal_aftermath(definition: &Value, ruleset: &str) -> bool {
    let Some(rule) = builtin_rules().ok().and_then(|rules| {
        rules.resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)
    }) else {
        return false;
    };
    let effect = &rule["aftermath"];
    definition["primaryType"] == "aftermath"
        && matches!(
            definition["identityClass"].as_str(),
            Some("limited" | "multiple")
        )
        && definition["printedCost"].is_null()
        && definition["printedMarks"]
            .as_object()
            .is_some_and(serde_json::Map::is_empty)
        && definition["marksGranted"]
            .as_object()
            .is_some_and(serde_json::Map::is_empty)
        && rule.as_object().is_some_and(|fields| {
            fields
                .keys()
                .all(|key| matches!(key.as_str(), "id" | "aftermath"))
        })
        && effect.as_object().is_some_and(|fields| {
            fields.iter().all(|(key, value)| match key.as_str() {
                "resolutionChange" => value == "better-place",
                "needsWon" | "needsParticipant" | "immediate" => value == true,
                "needsSupported" | "useSelectedFilter" => value == false,
                "target" => value == "none",
                "conflictTypes" => value
                    .as_array()
                    .is_some_and(|types| !types.is_empty() && types.iter().all(|ty| ty == "psi")),
                "ops" => value.as_array().is_some_and(Vec::is_empty),
                _ => false,
            })
        })
        && effect["resolutionChange"] == "better-place"
        && effect["needsWon"] == true
        && effect["needsParticipant"] == true
        && effect["immediate"] == true
        && effect["conflictTypes"].is_array()
}

/// These checks depend only on the resolved conflict and its recorded
/// commitments. Other restrictions may depend on rewards or earlier aftermaths.
fn aftermath_excluded_by_conflict(
    definition: &Value,
    ruleset: &str,
    actor: &str,
    conflict: &Value,
) -> Option<bool> {
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if !rule
        .as_object()?
        .keys()
        .all(|field| matches!(field.as_str(), "id" | "symbolicMarks" | "aftermath"))
    {
        return None;
    }
    let effect = &rule["aftermath"];
    let types = effect["conflictTypes"].as_array()?;
    let kind = conflict["type"].as_str()?;
    if effect["conflictConversionOnly"] == true
        || (effect["requireWar"] == true && conflict["war"] == false)
        || (effect["requireOpposable"] == true && conflict["multiSide"] == true)
        || (!types.is_empty() && !types.iter().any(|value| value == kind))
        || effect["outcomesByType"]
            .as_array()
            .is_some_and(|outcomes| !outcomes.iter().any(|outcome| outcome["type"] == kind))
    {
        return Some(true);
    }
    if effect["needsParticipant"] == true && effect["anyPlayerMayPlay"] != true {
        return Some(!conflict["commitments"].as_array()?.iter().any(|entry| {
            entry["seatId"] == actor
                && (effect["needsSupported"] != true || entry["role"] == "support")
        }));
    }
    Some(false)
}

pub(crate) struct ConflictReversal<'a> {
    id: &'a str,
    pub serial: u64,
    pub conflict_id: &'a str,
    pub definition_id: &'a str,
    pub actor: &'a str,
    pub payer: &'a str,
    pub generation: u64,
    pub turn: u64,
    pub sequence: u64,
}

impl ResidentMatch {
    pub(crate) fn unrest_aftermath_is_immediate(&self, play: &Value) -> Option<bool> {
        let definition = self
            .event_catalog
            .as_ref()?
            .get(play["definitionId"].as_str()?)?;
        let effect =
            unrest_aftermath(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        effect["immediate"].as_bool()
    }

    pub(crate) fn validated_aftermath_draws(&self) -> Option<Vec<&Value>> {
        let draws = self.snapshot["drawHistory"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|draw| {
                draw["kind"] == "card-effect"
                    && draw["phase"] == "resolution"
                    && draw["pile"] == "deck"
            });
        let plays = self.unrest_aftermath_history()?;
        let mut counts = std::collections::HashMap::new();
        let mut validated = Vec::new();
        for draw in draws {
            let (play, _) = plays.iter().find(|(play, _)| {
                play["sequence"].as_u64()
                    == draw["sequence"]
                        .as_u64()
                        .and_then(|sequence| sequence.checked_add(1))
                    && play["playerSeat"] == draw["seatId"]
                    && play["turn"] == draw["turn"]
            })?;
            let conflict = self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .find(|conflict| conflict["id"] == play["conflictId"])?;
            let ops: Value = serde_json::from_str(play["opsJson"].as_str()?).ok()?;
            let bound = self.aftermath_draw_limit(&ops, conflict, play["playerSeat"].as_str()?)?;
            let count = counts.entry(play["id"].as_str()?).or_insert(0u64);
            *count = count.checked_add(1)?;
            let card = self.snapshot["instances"].get(draw["instanceId"].as_str()?)?;
            if *count > bound
                || card["ownerSeat"] != play["playerSeat"]
                || !(1..=card["entryGeneration"].as_u64()?).contains(&draw["generation"].as_u64()?)
                || draw.as_object()?.len() != 8
            {
                return None;
            }
            validated.push(draw);
        }
        Some(validated)
    }

    fn immediate_unrest_target(&self, actor: &str) -> Option<&str> {
        let instances = self.snapshot["instances"].as_object()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        if let Some(id) = seat["ambassadorInstanceId"].as_str()
            && instances.contains_key(id)
        {
            return Some(id);
        }
        let catalog = self.event_catalog.as_deref()?;
        instances.iter().find_map(|(id, card)| {
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            (card["controllerSeat"] == actor
                && matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                && definition["primaryType"] == "character")
                .then_some(id.as_str())
        })
    }

    pub(crate) fn basic_ballot_aftermath_definition(&self, card: &Value) -> Option<&Value> {
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        basic_ballot_aftermath_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        Some(definition)
    }

    pub(crate) fn reversal_aftermath_definition(&self, card: &Value) -> Option<&Value> {
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        influence_reversal_aftermath(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)
            .then_some(definition)
    }

    pub(crate) fn conflict_reversal_history(&self) -> Option<Vec<ConflictReversal<'_>>> {
        let plays = self.snapshot["aftermathPlays"].as_array()?;
        if plays.is_empty() {
            return Some(Vec::new());
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut result = Vec::new();
        for play in plays {
            let definition_id = play["definitionId"].as_str()?;
            let definition = catalog.get(definition_id)?;
            if !influence_reversal_aftermath(definition, ruleset) {
                continue;
            }
            let conflict_id = play["conflictId"].as_str()?;
            let turn = play["turn"].as_u64()?;
            let sequence = play["sequence"].as_u64()?;
            let actor = play["playerSeat"].as_str()?;
            let serial = play["id"]
                .as_str()?
                .strip_prefix("aftermath-play-")?
                .parse::<u64>()
                .ok()?;
            let conflict = conflicts
                .iter()
                .find(|conflict| conflict["id"] == conflict_id)?;
            let ops: Value = serde_json::from_str(play["opsJson"].as_str()?).ok()?;
            let [op] = ops.as_array()?.as_slice() else {
                return None;
            };
            let [payment] = op["payments"].as_array()?.as_slice() else {
                return None;
            };
            let (payer, card) = instances.get_key_value(payment["id"].as_str()?)?;
            let generation = payment["generation"].as_u64()?;
            if conflict["status"] != "resolved"
                || conflict["type"] != "psi"
                || conflict["won"] != true
                || conflict["resolvedTurn"] != turn
                || play["reversed"] != false
                || play["operationIds"] != json!([])
                || play["targets"] != json!([])
                || *op
                    != json!({"op":"aftermathResolution","kind":"better-place","conflictId":conflict_id,
                    "payments":[{"id":payer,"generation":generation}]})
                || card["zone"] != "removed"
                || card["ownerSeat"] != actor
                || card["controllerSeat"] != actor
                || card["entryGeneration"].as_u64()? != generation.checked_add(1)?
                || serial >= self.snapshot["nextSerial"].as_u64()?
                || sequence >= self.snapshot["sequence"].as_u64()?
                || !self.snapshot["sourceActions"]
                    .as_array()?
                    .iter()
                    .any(|action| {
                        action["sourceId"] == payer.as_str()
                            && action["generation"] == generation
                            && action["turn"] == turn
                            && matches!(
                                action["key"].as_str(),
                                Some("support" | "oppose" | "attack")
                            )
                    })
                || (!conflict["commitments"].as_array()?.is_empty()
                    && !conflict["immediateAftermaths"]
                        .as_array()?
                        .contains(&json!(format!("{definition_id}:{conflict_id}"))))
                || result.iter().any(|previous: &ConflictReversal<'_>| {
                    previous.conflict_id == conflict_id && previous.definition_id == definition_id
                })
            {
                return None;
            }
            let payer_definition = catalog.get(card["definitionId"].as_str()?)?;
            if payer_definition["primaryType"] != "character"
                || !matches!(
                    payer_definition["identityClass"].as_str(),
                    Some("limited" | "unique")
                )
                || payer_definition["printedAbilities"]["psi"]
                    .as_i64()
                    .unwrap_or(0)
                    <= 0
            {
                return None;
            }
            result.push(ConflictReversal {
                id: play["id"].as_str()?,
                serial,
                conflict_id,
                definition_id,
                actor,
                payer,
                generation,
                turn,
                sequence,
            });
        }
        Some(result)
    }

    pub(crate) fn conflict_reversal_retiree(&self, id: &str) -> Option<(u64, &Value)> {
        let card = self.snapshot["instances"].get(id)?;
        if card["zone"] != "removed" {
            return None;
        }
        let payment = self
            .conflict_reversal_history()?
            .into_iter()
            .find(|payment| payment.payer == id)?;
        Some((
            payment.generation,
            self.event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?,
        ))
    }

    pub(crate) fn conflict_reversal_ban_keys<'a>(
        &'a self,
        definition: &'a Value,
    ) -> Option<Vec<&'a str>> {
        let identity = definition["identityKey"].as_str()?;
        let personality = definition["personalityKey"].as_str()?;
        let mut keys = vec![identity];
        let rules = builtin_rules().ok()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        for candidate in self.event_catalog.as_deref()?.values() {
            let behavior = candidate["behaviorRefsByRuleset"][ruleset]
                .as_str()
                .and_then(|id| rules.resolve_behavior(id));
            let effective = behavior
                .as_ref()
                .and_then(|rule| rule["character"]["personalityGroup"].as_str())
                .or_else(|| candidate["personalityKey"].as_str());
            if effective == Some(personality) {
                let key = candidate["identityKey"].as_str()?;
                if !keys.contains(&key) {
                    keys.push(key);
                }
            }
        }
        Some(keys)
    }

    fn conflict_reversal_payers<'a>(
        &'a self,
        actor: &str,
        conflict: &Value,
    ) -> Option<Vec<(&'a str, u64, &'a str)>> {
        let commitments = conflict["commitments"].as_array()?;
        Some(
            self.snapshot["instances"]
                .as_object()?
                .iter()
                .filter_map(|(id, card)| {
                    if card["zone"] != "innerCircle"
                        || card["controllerSeat"] != actor
                        || !commitments.iter().any(|entry| {
                            entry["instanceId"] == id.as_str()
                                && entry["entryGeneration"] == card["entryGeneration"]
                        })
                    {
                        return None;
                    }
                    let definition = self.basic_conflict_character(id, card)?;
                    let psi = definition["printedAbilities"]["psi"].as_i64().unwrap_or(0);
                    (matches!(
                        definition["identityClass"].as_str(),
                        Some("limited" | "unique")
                    ) && psi > 0)
                        .then(|| {
                            Some((
                                id.as_str(),
                                card["entryGeneration"].as_u64()?,
                                definition["name"].as_str()?,
                            ))
                        })?
                })
                .collect(),
        )
    }

    fn direct_conflict_receipts(&self, conflict: &Value) -> Option<Vec<usize>> {
        if !conflict["irreversibleEffectReason"].is_null() {
            return Some(Vec::new());
        }
        let babylon_reward = self.has_printed_babylon_reward(conflict);
        self.snapshot["operations"]
            .as_array()?
            .iter()
            .enumerate()
            .filter(|(_, op)| {
                op["conflictId"] == conflict["id"]
                    && op["reversible"] == true
                    && op["reversed"] == false
                    && op["aftermathPlayId"].is_null()
                    && op["homeworldBonus"] != true
                    && op["causalRuleId"].is_null()
            })
            .map(|(index, op)| {
                ((op["kind"] == "gainInfluence" && op["effectPhase"] == "resolution")
                    || (op["kind"] == "loseInfluence" && op["ordinaryApplied"].is_number())
                    || (op["kind"] == "babylonInfluence" && babylon_reward)
                    || crate::resident_event::is_conflict_discard_receipt(op))
                .then_some(index)
            })
            .collect()
    }

    fn conflict_reversal_option(&self, actor: &str, id: &str, conflict: &Value) -> Option<Value> {
        let card = self.snapshot["instances"].get(id)?;
        let definition = self.reversal_aftermath_definition(card)?;
        let identity = definition["identityKey"].as_str()?;
        let definition_id = card["definitionId"].as_str()?;
        let conflict_id = conflict["id"].as_str()?;
        if card["zone"] != "hand"
            || card["controllerSeat"] != actor
            || card["ownerSeat"] != actor
            || conflict["status"] != "resolved"
            || conflict["won"] != true
            || conflict["type"] != "psi"
            || self.snapshot["bannedIdentityKeys"]
                .as_array()?
                .iter()
                .any(|key| key == identity)
            || conflict["immediateAftermaths"]
                .as_array()?
                .contains(&json!(format!("{definition_id}:{conflict_id}")))
        {
            return None;
        }
        let payers = self.conflict_reversal_payers(actor, conflict)?;
        if payers.is_empty() {
            return None;
        }
        let (effects, fully_modeled) = self.conflict_reversal_preview(conflict)?;
        let payments = payers.iter().map(|(id, _, _)| *id).collect::<Vec<_>>();
        let payment_influence = payers
            .iter()
            .map(|(id, _, _)| (id.to_string(), 0.into()))
            .collect::<serde_json::Map<_, _>>();
        Some(
            json!({"id":format!("aftermath:{id}"),"label":format!("Play {}", definition["name"].as_str()?),
            "aftermathResolution":{"kind":"better-place","payments":payments,"paymentInfluence":payment_influence,
                "influenceCost":0,"effects":effects,"fullyModeled":fully_modeled}}),
        )
    }

    fn conflict_reversal_preview(&self, conflict: &Value) -> Option<(Vec<Value>, bool)> {
        let receipts = self.direct_conflict_receipts(conflict)?;
        // TypeScript previews personal influence. Babylon 5 and discard receipts
        // are processed during reversal and mark the preview incomplete.
        let previews_influence = |receipt: &Value| {
            matches!(
                receipt["kind"].as_str(),
                Some("gainInfluence" | "loseInfluence")
            )
        };
        let fully_modeled = receipts
            .iter()
            .all(|index| previews_influence(&self.snapshot["operations"][*index]));
        let effects = receipts
            .into_iter()
            .map(|index| &self.snapshot["operations"][index])
            .filter(|receipt| previews_influence(receipt))
            .map(|receipt| {
                let amount = receipt["amount"].as_i64()?;
                let delta = if receipt["kind"] == "loseInfluence" {
                    amount
                } else {
                    let rating = self.snapshot["factions"]
                        .as_array()?
                        .iter()
                        .find(|faction| faction["seatId"] == receipt["seatId"])?["influenceRating"]
                        .as_i64()?;
                    -amount.min(rating.saturating_sub(3).max(0))
                };
                Some(json!({"kind":"influence","seatId":receipt["seatId"],"amount":delta}))
            })
            .collect::<Option<Vec<_>>>()?;
        Some((effects, fully_modeled))
    }

    fn participant_aftermath_target<'a>(
        &'a self,
        actor: &str,
        conflict: &Value,
        rule: &ParticipantMarkAftermath,
    ) -> Option<Option<&'a str>> {
        let allowed_types = rule.effect["conflictTypes"].as_array()?;
        let commitments = conflict["commitments"].as_array()?;
        if (!rule.effect["needsWon"].is_null() && rule.effect["needsWon"] != conflict["won"])
            || (!allowed_types.is_empty() && !allowed_types.contains(&conflict["type"]))
            || !commitments.iter().any(|entry| {
                entry["seatId"] == actor
                    && (rule.effect["needsSupported"] != true || entry["role"] == "support")
            })
        {
            return Some(None);
        }
        let instances = self.snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_deref()?;
        for entry in commitments
            .iter()
            .filter(|entry| entry["seatId"] == actor && entry["role"] != "leader")
        {
            let (id, target) = instances.get_key_value(entry["instanceId"].as_str()?)?;
            if !matches!(
                target["zone"].as_str(),
                Some("support" | "innerCircle" | "agenda")
            ) || entry
                .get("entryGeneration")
                .is_some_and(|generation| *generation != target["entryGeneration"])
                || catalog.get(target["definitionId"].as_str()?)?["primaryType"] != "character"
            {
                continue;
            }
            self.basic_conflict_character(id, target)?;
            return Some(Some(id.as_str()));
        }
        Some(None)
    }

    pub(crate) fn basic_aftermath_options(
        &self,
        actor: &str,
        conflict: &Value,
    ) -> Option<Vec<Value>> {
        let mut options = vec![json!({"id":"pass","label":"Pass aftermath"})];
        if conflict["status"] != "resolved" {
            return Some(options);
        }
        let banned = self.snapshot["bannedIdentityKeys"].as_array()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        for (id, card) in self.snapshot["instances"].as_object()? {
            if card["controllerSeat"] != actor
                || card["ownerSeat"] != actor
                || card["zone"] != "hand"
            {
                continue;
            }
            let definition = self
                .event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?;
            if definition["primaryType"] != "aftermath" {
                continue;
            }
            if let Some(effect) = unrest_aftermath(definition, ruleset) {
                if conflict["won"] == true
                    && conflict["initiatorSeat"] == actor
                    && (effect["immediate"] == false
                        || !conflict["immediateAftermaths"]
                            .as_array()?
                            .contains(&Value::String(format!(
                                "{}:{}",
                                definition["id"].as_str()?,
                                conflict["id"].as_str()?
                            ))))
                    && !banned.contains(&definition["identityKey"])
                    && !self.elder_play_banned(actor, definition)
                    && (effect["target"] == "none" || self.immediate_unrest_target(actor).is_some())
                {
                    options.push(json!({"id":format!("aftermath:{id}"),
                        "label":format!("Play {}", definition["name"].as_str()?)}));
                }
                continue;
            }
            if let Some(rule) = participant_mark_aftermath(definition, ruleset) {
                if !banned.contains(&definition["identityKey"])
                    && !self.elder_play_banned(actor, definition)
                    && self
                        .participant_aftermath_target(actor, conflict, &rule)?
                        .is_some()
                {
                    options.push(json!({"id":format!("aftermath:{id}"),
                        "label":format!("Play {}", definition["name"].as_str()?)}));
                }
                continue;
            }
            let ballot = basic_ballot_aftermath_rule(definition, ruleset).is_some();
            if !ballot && !influence_reversal_aftermath(definition, ruleset) {
                if aftermath_excluded_by_conflict(definition, ruleset, actor, conflict)
                    != Some(true)
                {
                    return None;
                }
                continue;
            }
            if conflict["won"] != true {
                continue;
            }
            if self.elder_play_banned(actor, definition) {
                continue;
            }
            if let Some(option) = self.conflict_reversal_option(actor, id, conflict) {
                options.push(option);
                continue;
            }
            if ballot
                && conflict["type"] == "diplomacy"
                && !banned.contains(&definition["identityKey"])
            {
                options.push(json!({"id":format!("aftermath:{id}"),"label":format!("Play {}", definition["name"].as_str()?)}));
            }
        }
        Some(options)
    }

    fn conflict_reversal_prompt(
        &self,
        actor: &str,
        source: &str,
        conflict: &Value,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        self.conflict_reversal_option(actor, source, conflict)?;
        let payers = self.conflict_reversal_payers(actor, conflict)?;
        let options = payers
            .iter()
            .map(|(id, _, name)| json!({"id":id,"label":name}))
            .collect::<Vec<_>>();
        let entries = payers
            .iter()
            .map(|(id, generation, _)| (id.to_string(), (*generation).into()))
            .collect::<serde_json::Map<_, _>>();
        let title = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose a limited Inner Circle participant teep to remove from the game.",
            "publicPrompt":format!("{title} is choosing an aftermath payment."),
            "options":options,"min":1,"max":1,"resume":{"flow":"aftermath-resolution",
                "sourceId":source,"generation":self.snapshot["instances"][source]["entryGeneration"],
                "conflictId":conflict["id"],"entries":entries,"questionSourceId":source,
                "questionSourceIdentity":self.vote_question_identity(source,false)?},
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    fn play_conflict_reversal(
        &mut self,
        actor: &str,
        source: &str,
        conflict: &Value,
        payer: &str,
        cursor: usize,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let invalid = || KernelError::InvalidSnapshot("conflict reversal");
        let Some(option) = self.conflict_reversal_option(actor, source, conflict) else {
            return Ok(false);
        };
        if !option["aftermathResolution"]["payments"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == payer))
        {
            return Ok(false);
        }
        let instance = &self.snapshot["instances"][payer];
        let generation = instance["entryGeneration"].as_u64().ok_or_else(invalid)?;
        let definition = self
            .basic_conflict_character(payer, instance)
            .ok_or_else(invalid)?;
        let banned_keys = self
            .conflict_reversal_ban_keys(definition)
            .ok_or_else(invalid)?
            .into_iter()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let personality = definition["personalityKey"]
            .as_str()
            .ok_or_else(invalid)?
            .to_owned();
        let definition = self
            .reversal_aftermath_definition(&self.snapshot["instances"][source])
            .ok_or_else(invalid)?;
        let name = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
            .and_then(|seat| seat["displayName"].as_str())
            .ok_or_else(invalid)?;
        let title = definition["name"].as_str().ok_or_else(invalid)?;
        let message = format!("{name} plays {title}.");
        let definition_id = self.snapshot["instances"][source]["definitionId"]
            .as_str()
            .ok_or_else(invalid)?
            .to_owned();
        let conflict_id = conflict["id"].as_str().ok_or_else(invalid)?;
        let order_len = self.snapshot["initiative"]
            .as_array()
            .ok_or_else(invalid)?
            .len();
        let reverse = self
            .direct_conflict_receipts(conflict)
            .ok_or_else(invalid)?;
        for index in reverse.into_iter().rev() {
            let receipt = self.snapshot["operations"][index].clone();
            if crate::resident_event::is_conflict_discard_receipt(&receipt) {
                crate::resident_event::reverse_recorded_discard(&mut self.snapshot, &receipt)
                    .ok_or_else(invalid)?;
                self.snapshot["operations"][index]["reversed"] = true.into();
                continue;
            }
            if receipt["kind"] == "babylonInfluence" {
                crate::resident_event::reverse_recorded_babylon_gain(&mut self.snapshot, &receipt)
                    .ok_or_else(invalid)?;
                self.snapshot["operations"][index]["reversed"] = true.into();
                continue;
            }
            let rating_before = self.snapshot["factions"]
                .as_array()
                .and_then(|seats| {
                    seats
                        .iter()
                        .find(|seat| seat["seatId"] == receipt["seatId"])
                })
                .and_then(|seat| seat["influenceRating"].as_i64())
                .ok_or_else(invalid)?;
            crate::resident_event::reverse_recorded_influence(
                &mut self.snapshot["factions"],
                &receipt,
            )
            .ok_or_else(invalid)?;
            self.snapshot["operations"][index]["reversed"] = true.into();
            if receipt["kind"] == "gainInfluence"
                && rating_before > 3
                && receipt["amount"].as_i64().is_some_and(|amount| amount > 0)
            {
                let turn = self.snapshot["turn"].as_u64().ok_or_else(invalid)?;
                let loss = json!({"turn":turn,"seatId":receipt["seatId"],"conflictId":conflict_id,
                    "initiatorSeat":conflict["initiatorSeat"]});
                self.note_basic_conflict_loss(loss, turn)
                    .ok_or_else(invalid)?;
            }
        }
        let payer_card = &mut self.snapshot["instances"][payer];
        payer_card["zone"] = "removed".into();
        payer_card["entryGeneration"] = (generation + 1).into();
        payer_card["combatRestrictions"] = json!([]);
        payer_card["neutralizedAtGeneration"] = Value::Null;
        for identity in banned_keys {
            if !self.snapshot["bannedIdentityKeys"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|id| id == identity.as_str()))
            {
                self.append_action_record("bannedIdentityKeys", identity.into());
            }
        }
        if !self.snapshot["removedPersonalities"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == personality.as_str()))
        {
            self.append_action_record("removedPersonalities", personality.into());
        }
        let ops = json!([{"op":"aftermathResolution","kind":"better-place",
            "conflictId":conflict_id,"payments":[{"id":payer,"generation":generation}]}]);
        let turn = self.snapshot["turn"].clone();
        let play_id = format!("aftermath-play-{serial}");
        self.append_action_record("aftermathPlays", json!({"id":play_id,
            "definitionId":definition_id,"playerSeat":actor,"conflictId":conflict_id,"sequence":sequence,"turn":turn,
            "operationIds":[],"targets":[],"opsJson":ops.to_string(),"reversed":false}));
        let card = &mut self.snapshot["instances"][source];
        card["zone"] = "discard".into();
        card["faceDown"] = false.into();
        card["discardedFromPlay"] = false.into();
        self.snapshot["discardOrder"][actor]
            .as_array_mut()
            .ok_or_else(invalid)?
            .insert(0, source.into());
        let resolved = self.snapshot["conflicts"]
            .as_array_mut()
            .and_then(|conflicts| conflicts.iter_mut().find(|row| row["id"] == conflict_id))
            .ok_or_else(invalid)?;
        resolved["immediateAftermaths"]
            .as_array_mut()
            .ok_or_else(invalid)?
            .push(format!("{definition_id}:{conflict_id}").into());
        for mark in aftermath_marks(&play_id) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        self.snapshot["observedMarkedPlays"]
            .as_array_mut()
            .ok_or_else(invalid)?
            .sort_by(|left, right| left.as_str().cmp(&right.as_str()));
        self.snapshot["aftermathMarks"] = json!([]);
        self.append_public_event(actor, message, sequence + 1);
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.advance_basic_aftermath(actor, (cursor + 1) % order_len, sequence + 1, serial + 1)
    }

    pub(crate) fn submit_conflict_reversal_payer(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some((conflict, cursor, sequence, serial)) = self.conflict_reversal_frame() else {
            return Ok(Admission::NeedsGameplay);
        };
        let conflict = conflict.clone();
        let source = self.snapshot["pending"]["resume"]["sourceId"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("conflict reversal source"))?
            .to_owned();
        let payer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        let original = self.snapshot.clone();
        let version = self.next_version()?;
        self.snapshot["currentArgs"] = args.clone();
        let result = self
            .play_conflict_reversal(actor, &source, &conflict, &payer, cursor, sequence, serial);
        if !matches!(result, Ok(true)) {
            self.snapshot = original;
            return result.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn conflict_reversal_frame(&self) -> Option<(&Value, usize, u64, u64)> {
        if !self.supports_setup_board(SetupBoard::Aftermath) {
            return None;
        }
        let conflicts = self.snapshot["conflicts"].as_array()?;
        self.basic_conflict_marks(conflicts)?;
        let pending = &self.snapshot["pending"];
        let source = pending["resume"]["sourceId"].as_str()?;
        let actor = pending["chooserSeat"].as_str()?;
        let conflict = conflicts
            .iter()
            .find(|row| row["id"] == self.snapshot["resolvingConflictId"])?;
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let expected = self.conflict_reversal_prompt(
            actor,
            source,
            conflict,
            sequence,
            serial.checked_sub(1)?,
        )?;
        (pending == &expected
            && self.snapshot["activeSeat"] == actor
            && self.snapshot["initiative"][cursor] == actor)
            .then_some((conflict, cursor, sequence, serial))
    }

    fn basic_aftermath_prompt(
        &self,
        conflict: &Value,
        cursor: usize,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let actor = self.snapshot["initiative"]
            .as_array()?
            .get(cursor)?
            .as_str()?;
        let faction = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let name = faction["displayName"].as_str()?;
        Some(
            json!({"chooserSeat":actor,"kind":"aftermath","optional":false,"visibility":"public",
            "prompt":"Play an aftermath or pass.","publicPrompt":format!("{name} may play an aftermath."),
            "options":self.basic_aftermath_options(actor, conflict)?,"min":1,"max":1,"resume":{"flow":"aftermath"},
            "decisionId":format!("dec-{sequence}-{serial}")}),
        )
    }

    fn write_basic_aftermath_prompt(&mut self, cursor: usize, serial: u64, prompt: Value) {
        self.snapshot["cursor"] = cursor.into();
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["pending"] = prompt;
    }

    pub(crate) fn begin_basic_aftermath(
        &mut self,
        command_actor: &str,
        conflict: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        self.snapshot["phase"] = "resolution".into();
        self.snapshot["substep"] = "aftermath".into();
        self.snapshot["resolvingConflictId"] = conflict.into();
        self.snapshot["aftermathMarks"] = json!([]);
        self.advance_basic_aftermath(command_actor, 0, sequence, serial)
    }

    fn advance_basic_aftermath(
        &mut self,
        command_actor: &str,
        mut cursor: usize,
        mut sequence: u64,
        mut serial: u64,
    ) -> Result<bool, KernelError> {
        let order = self.snapshot["initiative"]
            .as_array()
            .filter(|order| !order.is_empty())
            .ok_or(KernelError::InvalidSnapshot("initiative"))?
            .clone();
        let id = self.snapshot["resolvingConflictId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("resolving conflict"))?;
        let index = self.snapshot["conflicts"]
            .as_array()
            .and_then(|conflicts| conflicts.iter().position(|conflict| conflict["id"] == id))
            .ok_or(KernelError::InvalidSnapshot("resolving conflict"))?;
        loop {
            if serial >= MAX_SAFE_INTEGER {
                return Err(KernelError::InvalidSnapshot("aftermath serial"));
            }
            let marks = self.snapshot["aftermathMarks"]
                .as_array()
                .ok_or(KernelError::InvalidSnapshot("aftermath marks"))?;
            if marks.len() == order.len() {
                self.cleanup_basic_aftermath_conflict(index)?;
                let chooser = order[0]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("initiative"))?;
                let Some(plan) = self.plan_basic_conflicts(sequence, serial)? else {
                    return Ok(false);
                };
                let (serial, frame) =
                    self.resolve_basic_conflicts(command_actor, plan, sequence)?;
                if self.snapshot.get("resolvingConflictId").is_some() {
                    return Ok(true);
                }
                let Some(prompt) = self.basic_discard_prompt(chooser, sequence, serial, None)
                else {
                    return Ok(false);
                };
                self.begin_basic_draw_after_conflicts(prompt, serial, frame)?;
                return self.pump_basic_draw(command_actor);
            }
            let Some(prompt) = self.basic_aftermath_prompt(
                &self.snapshot["conflicts"][index],
                cursor,
                sequence,
                serial,
            ) else {
                return Ok(false);
            };
            if prompt["options"] != json!([{"id":"pass","label":"Pass aftermath"}]) {
                self.write_basic_aftermath_prompt(cursor, serial, prompt);
                return Ok(true);
            }
            let chooser = order[cursor]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("initiative"))?;
            let already_passed = marks.contains(&order[cursor]);
            sequence = self.next_event_sequence()?;
            self.append_automatic_choice(command_actor, chooser, "public", sequence);
            if !already_passed {
                self.append_action_record("aftermathMarks", order[cursor].clone());
            }
            cursor = (cursor + 1) % order.len();
            serial += 1;
        }
    }

    fn cleanup_basic_aftermath_conflict(&mut self, index: usize) -> Result<(), KernelError> {
        let conflict = &mut self.snapshot["conflicts"][index];
        let source = conflict["cardInstanceId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("conflict card"))?
            .to_owned();
        let owner = conflict["initiatorSeat"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("initiator"))?
            .to_owned();
        conflict["commitments"] = json!([]);
        conflict["fleetSupportEntries"] = json!([]);
        conflict["immediateAftermaths"] = json!([]);
        if self.snapshot["instances"][&source]["zone"] != "hand"
            && !self.persistent_basic_conflict(&source)
        {
            crate::resident_conflict_resolution::discard_basic_conflict(
                &mut self.snapshot["instances"][&source],
            );
            self.snapshot["discardOrder"][&owner]
                .as_array_mut()
                .ok_or(KernelError::InvalidSnapshot("discard order"))?
                .insert(0, source.into());
        }
        self.snapshot
            .as_object_mut()
            .ok_or(KernelError::InvalidSnapshot("snapshot"))?
            .shift_remove("resolvingConflictId");
        Ok(())
    }

    pub(crate) fn validates_basic_aftermath_prompt(&self) -> bool {
        self.basic_aftermath_frame().is_some()
    }

    fn basic_aftermath_frame(&self) -> Option<(&Value, usize, u64, u64)> {
        if !self.supports_setup_board(SetupBoard::Aftermath) {
            return None;
        }
        self.basic_conflict_marks(self.snapshot["conflicts"].as_array()?)?;
        let id = self.snapshot["resolvingConflictId"].as_str()?;
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|conflict| conflict["id"] == id)?;
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        let prompt =
            self.basic_aftermath_prompt(conflict, cursor, sequence, serial.checked_sub(1)?)?;
        if self.snapshot["pending"] != prompt
            || self.snapshot["activeSeat"] != prompt["chooserSeat"]
        {
            return None;
        }
        Some((conflict, cursor, sequence, serial))
    }

    pub(crate) fn submit_basic_aftermath(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some((conflict, cursor, mut sequence, mut serial)) = self.basic_aftermath_frame()
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let conflict = conflict.clone();
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        let order_len = self.snapshot["initiative"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("initiative"))?
            .len();
        let version = self.next_version()?;
        let original = self.snapshot.clone();
        let result = (|| {
            self.snapshot["currentArgs"] = args.clone();
            if answer == "pass" {
                if !self.snapshot["aftermathMarks"]
                    .as_array()
                    .is_some_and(|marks| marks.iter().any(|seat| seat == actor))
                {
                    self.append_action_record("aftermathMarks", actor.into());
                }
            } else if let Some(id) = answer.strip_prefix("aftermath:") {
                if self
                    .reversal_aftermath_definition(&self.snapshot["instances"][id])
                    .is_some()
                {
                    let Some(prompt) =
                        self.conflict_reversal_prompt(actor, id, &conflict, sequence, serial)
                    else {
                        return Ok(false);
                    };
                    let options = prompt["options"]
                        .as_array()
                        .ok_or_else(|| KernelError::InvalidSnapshot("conflict reversal payers"))?;
                    if let [payer] = options.as_slice() {
                        let payer = payer["id"].as_str().ok_or_else(|| {
                            KernelError::InvalidSnapshot("conflict reversal payer")
                        })?;
                        self.append_automatic_choice(actor, actor, "public", sequence + 1);
                        return self.play_conflict_reversal(
                            actor,
                            id,
                            &conflict,
                            payer,
                            cursor,
                            sequence + 1,
                            serial + 1,
                        );
                    }
                    self.write_basic_aftermath_prompt(cursor, serial, prompt);
                    return Ok(true);
                }
                let definition = self.event_catalog.as_deref().and_then(|catalog| {
                    catalog.get(self.snapshot["instances"][id]["definitionId"].as_str()?)
                });
                let mark_rule = definition.and_then(|definition| {
                    participant_mark_aftermath(
                        definition,
                        self.snapshot["manifest"]["rulesetId"].as_str()?,
                    )
                });
                let unrest_rule = definition.and_then(|definition| {
                    unrest_aftermath(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)
                });
                serial = if let Some(effect) = unrest_rule {
                    let Some(next) = self
                        .play_unrest_aftermath(actor, id, &conflict, &effect, sequence, serial)?
                    else {
                        return Ok(false);
                    };
                    next
                } else if let Some(rule) = mark_rule {
                    let Some(next) = self.play_participant_mark_aftermath(
                        actor, id, &conflict, &rule, sequence, serial,
                    )?
                    else {
                        return Ok(false);
                    };
                    next
                } else {
                    if !self.play_basic_ballot_aftermath(actor, id, conflict, sequence, serial)? {
                        return Ok(false);
                    }
                    serial
                        .checked_add(1)
                        .ok_or(KernelError::InvalidSnapshot("aftermath serial"))?
                };
                sequence = self.snapshot["sequence"]
                    .as_u64()
                    .ok_or(KernelError::InvalidSnapshot("sequence"))?;
            } else {
                return Ok(false);
            }
            self.advance_basic_aftermath(actor, (cursor + 1) % order_len, sequence, serial)
        })();
        if !matches!(result, Ok(true)) {
            self.snapshot = original;
            return result.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn basic_ballot_aftermath_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_ballot_aftermath_definition(card)?;
        let origin = &card["aftermathOrigin"];
        let actor = card["ownerSeat"].as_str()?;
        let conflict = &origin["conflict"];
        if origin["actor"] != actor
            || origin["generation"] != 1
            || card["controllerSeat"] != actor
            || card["faceDown"] != false
            || conflict["type"] != "diplomacy"
            || conflict["won"] != true
        {
            return None;
        }
        match card["zone"].as_str()? {
            "support" if card["entryGeneration"] == 1 && card["enhancedFactionSeat"] == actor => {}
            "discard"
                if card["entryGeneration"] == 2
                    && card["discardedFromPlay"] == true
                    && card.get("enhancedFactionSeat").is_none()
                    && self.snapshot["discardOrder"][actor]
                        .as_array()?
                        .iter()
                        .any(|entry| entry == id) =>
            {
                let name = self.snapshot["factions"]
                    .as_array()?
                    .iter()
                    .find(|seat| seat["seatId"] == actor)?["displayName"]
                    .as_str()?;
                let canceled =
                    format!("{name} cancels the Babylon 5 vote; its results are not applied.");
                if !self.snapshot["events"].as_array()?.iter().any(|event| {
                    event["type"] == "public"
                        && event["summary"] == canceled
                        && event["data"]["commandActorSeatId"] == actor
                }) {
                    return None;
                }
            }
            _ => return None,
        }
        let recorded = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|row| row["id"] == conflict["id"])?;
        let mut settled = conflict.clone();
        if recorded["id"] != self.snapshot["resolvingConflictId"] {
            settled["commitments"] = json!([]);
            settled["fleetSupportEntries"] = json!([]);
        }
        (*recorded == settled).then_some(definition)
    }

    pub(crate) fn basic_vote_cancellations(
        &self,
        voter: &str,
    ) -> Option<Vec<(String, String, u64)>> {
        let mut options = Vec::new();
        if self.snapshot["retainedAftermathHistory"]
            .as_array()
            .is_none_or(Vec::is_empty)
        {
            return Some(options);
        }
        for (id, card) in self.snapshot["instances"].as_object()? {
            if card["controllerSeat"] != voter
                || card["zone"] != "support"
                || card["suppressed"] == true
            {
                continue;
            }
            if let Some(definition) = self.basic_ballot_aftermath_entry(id, card) {
                options.push((
                    id.clone(),
                    definition["name"].as_str()?.to_owned(),
                    card["entryGeneration"].as_u64()?,
                ));
            }
        }
        Some(options)
    }

    pub(crate) fn participant_aftermath_mark_receipts(&self) -> Option<Vec<(u64, &Value, u64)>> {
        let plays = self.snapshot["aftermathPlays"].as_array()?;
        if plays.is_empty() {
            return Some(Vec::new());
        }
        let operations = self.snapshot["operations"].as_array()?;
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let events = self.snapshot["events"].as_array()?;
        let instances = self.snapshot["instances"].as_object()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let mut receipts = Vec::new();
        for play in plays {
            let definition = catalog.get(play["definitionId"].as_str()?)?;
            let Some(rule) = participant_mark_aftermath(definition, ruleset) else {
                continue;
            };
            let actor = play["playerSeat"].as_str()?;
            let id = play["id"].as_str()?;
            let serial = id.strip_prefix("aftermath-play-")?.parse::<u64>().ok()?;
            let sequence = play["sequence"].as_u64()?;
            let turn = play["turn"].as_u64()?;
            let conflict = conflicts
                .iter()
                .find(|conflict| conflict["id"] == play["conflictId"])?;
            let [target] = play["targets"].as_array()?.as_slice() else {
                return None;
            };
            let target = target.as_str()?;
            let host = instances.get(target)?;
            let [operation_id] = play["operationIds"].as_array()?.as_slice() else {
                return None;
            };
            let receipt = operations
                .iter()
                .find(|receipt| receipt["id"] == *operation_id)?;
            let source = receipt["sourceInstanceId"].as_str()?;
            let card = instances.get(source)?;
            let generation = receipt["targetEntryGeneration"].as_u64()?;
            let (mark, printed_amount) = rule.mark;
            let amount = receipt["amount"].as_u64()?;
            let mut expected_receipt = crate::resident_event::native_mark_operation(
                serial.checked_add(1)?,
                source,
                (target, actor, generation),
                mark,
                amount,
            );
            expected_receipt["aftermathPlayId"] = id.into();
            let needs_support = rule.effect["needsSupported"] == true;
            // Ready clears the per-round participation ledger. Archived support
            // remains linked to the conflict through the original action id.
            let recorded_participation = if turn == self.snapshot["turn"].as_u64()? {
                self.snapshot["participationHistory"]
                    .as_array()?
                    .iter()
                    .any(|entry| {
                        entry["conflictId"] == conflict["id"]
                            && entry["turn"] == turn
                            && entry["sourceId"] == target
                            && entry["generation"] == generation
                            && (!needs_support || entry["supported"] == true)
                    })
            } else {
                self.snapshot["sourceActions"]
                    .as_array()?
                    .iter()
                    .any(|action| {
                        action["sourceId"] == target
                            && action["generation"] == generation
                            && action["turn"] == turn
                            && match action["key"].as_str() {
                                Some("support") => conflict["actionRoundSupportActions"]
                                    .as_array()
                                    .is_some_and(|ids| ids.contains(&action["id"])),
                                Some("oppose") if !needs_support => {
                                    self.archived_participation(
                                        actor,
                                        "oppose",
                                        turn,
                                        &action["id"],
                                    ) == conflict["id"].as_str()
                                }
                                _ => false,
                            }
                    })
            };
            let name = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?["displayName"]
                .as_str()?;
            let title = definition["name"].as_str()?;
            let played_at = sequence.checked_add(1)?;
            if conflict["status"] != "resolved"
                || conflict["resolvedTurn"] != turn
                || turn > self.snapshot["turn"].as_u64()?
                || serial.checked_add(1)? >= self.snapshot["nextSerial"].as_u64()?
                || (!rule.effect["needsWon"].is_null()
                    && rule.effect["needsWon"] != conflict["won"])
                || (!rule.effect["conflictTypes"].as_array()?.is_empty()
                    && !rule.effect["conflictTypes"]
                        .as_array()?
                        .contains(&conflict["type"]))
                || card["definitionId"] != definition["id"]
                || card["ownerSeat"] != actor
                || card["zone"] != "discard"
                || card["entryGeneration"] != 1
                || host["controllerSeat"] != actor
                || generation != host["entryGeneration"]
                || catalog.get(host["definitionId"].as_str()?)?["primaryType"] != "character"
                || !recorded_participation
                || *receipt != expected_receipt
                || *play
                    != json!({"id":id,"definitionId":definition["id"],"playerSeat":actor,
                    "conflictId":conflict["id"],"sequence":sequence,"turn":turn,"operationIds":[operation_id],
                    "targets":[target],"opsJson":rule.effect["ops"].to_string(),"reversed":false})
                || receipts
                    .iter()
                    .any(|(_, existing, _): &(u64, &Value, u64)| {
                        existing["sourceInstanceId"] == source
                    })
                || !events.iter().any(|event| {
                    event["sequence"] == played_at
                        && event["type"] == "public"
                        && event["summary"] == format!("{name} plays {title}.")
                        && event["data"]["commandActorSeatId"] == actor
                })
            {
                return None;
            }
            receipts.push((sequence, receipt, printed_amount));
        }
        Some(receipts)
    }

    pub(crate) fn participant_marks_after_resolution(
        &self,
        conflict: &Value,
        target: &str,
        mark: &str,
    ) -> Option<i64> {
        let receipts = self.participant_aftermath_mark_receipts()?;
        if receipts.is_empty() {
            return Some(0);
        }
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let order = |id: &Value| {
            let (index, row) = conflicts
                .iter()
                .enumerate()
                .find(|(_, row)| row["id"] == *id)?;
            Some((
                row["declaredTurn"].as_u64()?,
                row["resolveFirst"] != true,
                index,
            ))
        };
        let own_order = order(&conflict["id"])?;
        let plays = self.snapshot["aftermathPlays"].as_array()?;
        let mut total = 0i64;
        for (_, receipt, _) in receipts {
            if receipt["mark"] != mark || receipt["targetInstanceId"] != target {
                continue;
            }
            let play = plays
                .iter()
                .find(|play| play["id"] == receipt["aftermathPlayId"])?;
            if order(&play["conflictId"])? >= own_order {
                total = total.checked_add(receipt["amount"].as_i64()?)?;
            }
        }
        Some(total)
    }

    pub(crate) fn basic_aftermath_marks(&self) -> Option<Vec<Value>> {
        let plays = self.snapshot["aftermathPlays"].as_array()?;
        if plays.is_empty() && self.snapshot.get("retainedAftermathHistory").is_none() {
            return Some(Vec::new());
        }
        let mut cards: Vec<_> = self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter_map(|(id, card)| {
                let definition = self.basic_ballot_aftermath_entry(id, card)?;
                Some((card, definition))
            })
            .collect();
        let mut retained = Vec::new();
        let mut marks = Vec::new();
        let events = self.snapshot["events"].as_array()?;
        let reversal_plays = self.conflict_reversal_history()?;
        let participant_marks = self.participant_aftermath_mark_receipts()?;
        let unrest_plays = self.unrest_aftermath_history()?;
        let mut prev_serial = 0;
        for play in plays {
            let id = play["id"].as_str()?;
            let number = id.strip_prefix("aftermath-play-")?.parse::<u64>().ok()?;
            if unrest_plays.iter().any(|(play, _)| play["id"] == id)
                || reversal_plays.iter().any(|play| play.id == id)
                || participant_marks
                    .iter()
                    .any(|(_, receipt, _)| receipt["aftermathPlayId"] == id)
            {
                if number <= prev_serial {
                    return None;
                }
                prev_serial = number;
                marks.extend(aftermath_marks(id));
                continue;
            }
            let index = cards.iter().position(|(card, definition)| {
                play["definitionId"] == definition["id"]
                    && play["playerSeat"] == card["ownerSeat"]
                    && play["conflictId"] == card["aftermathOrigin"]["conflict"]["id"]
            })?;
            let (card, definition) = cards.remove(index);
            let actor = card["ownerSeat"].as_str()?;
            let name = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?["displayName"]
                .as_str()?;
            let title = definition["name"].as_str()?;
            let turn = card["aftermathOrigin"]["conflict"]["resolvedTurn"].as_u64()?;
            let sequence = play["sequence"].as_u64()?;
            if number <= prev_serial
                || number >= self.snapshot["nextSerial"].as_u64()?
                || *play
                    != json!({"id":id,"definitionId":definition["id"],"playerSeat":actor,"conflictId":card["aftermathOrigin"]["conflict"]["id"],
                    "sequence":sequence,"turn":turn,"operationIds":[],"targets":[],"opsJson":"[]","reversed":false})
                || !events.iter().any(|event| {
                    event["sequence"] == sequence + 1
                        && event["type"] == "public"
                        && event["data"]["commandActorSeatId"] == actor
                        && event["summary"] == format!("{name} plays {title}.")
                })
            {
                return None;
            }
            prev_serial = number;
            retained.push(
                json!({"actor":actor,"turn":turn,"definitionId":definition["id"],"name":title}),
            );
            marks.extend(aftermath_marks(id));
        }
        (cards.is_empty()
            && self.snapshot.get("retainedAftermathHistory")
                == (!retained.is_empty()).then(|| json!(retained)).as_ref())
        .then_some(marks)
    }

    pub(crate) fn unrest_aftermath_history(&self) -> Option<Vec<(&Value, Option<&Value>)>> {
        let plays = self.snapshot["aftermathPlays"].as_array()?;
        if plays.is_empty() {
            return Some(Vec::new());
        }
        let catalog = self.event_catalog.as_deref()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let mut history = Vec::new();
        for play in plays {
            let definition = catalog.get(play["definitionId"].as_str()?)?;
            let Some(effect) = unrest_aftermath(definition, ruleset) else {
                continue;
            };
            let actor = play["playerSeat"].as_str()?;
            let faction = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|faction| faction["seatId"] == actor)?;
            let serial = play["id"]
                .as_str()?
                .strip_prefix("aftermath-play-")?
                .parse::<u64>()
                .ok()?;
            let sequence = play["sequence"].as_u64()?;
            let conflict = self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .find(|conflict| conflict["id"] == play["conflictId"])?;
            match play["targets"].as_array()?.as_slice() {
                [] if effect["target"] == "none" => {}
                [target] if effect["target"] == "character" => {
                    let target = self.snapshot["instances"].get(target.as_str()?)?;
                    if catalog.get(target["definitionId"].as_str()?)?["primaryType"] != "character"
                    {
                        return None;
                    }
                }
                _ => return None,
            }
            let change_id = format!("chg-{}", serial.checked_add(1)?);
            let change = self.snapshot["changeLog"]
                .as_array()?
                .iter()
                .find(|change| change["id"] == change_id);
            let amount = Self::aftermath_unrest_amount(&effect["ops"][0])?;
            let faction_name = faction["displayName"].as_str()?;
            let effect_noticed = effect["ops"].as_array()?.len() > 1
                && self.snapshot["events"].as_array()?.iter().any(|event| {
                    event["sequence"] == sequence
                        && event["type"] == "public"
                        && event["summary"].as_str().is_some_and(|summary| {
                            summary == "Participation was restricted; no Feast of Lights draw."
                                || summary
                                    .strip_prefix(&format!("{faction_name} draws "))
                                    .and_then(|tail| tail.strip_suffix(" card(s)."))
                                    .is_some_and(|count| {
                                        count.parse::<u64>().is_ok_and(|count| count > 0)
                                    })
                        })
                });
            let message = format!(
                "{} plays {}.",
                faction["displayName"].as_str()?,
                definition["name"].as_str()?
            );
            if serial >= self.snapshot["nextSerial"].as_u64()?
                || conflict["status"] != "resolved"
                || conflict["won"] != true
                || conflict["initiatorSeat"] != actor
                || conflict["resolvedTurn"] != play["turn"]
                || play["operationIds"] != json!([])
                || play["reversed"] != false
                || play["opsJson"] != effect["ops"].to_string()
                || !self.snapshot["events"].as_array()?.iter().any(|event| {
                    event["sequence"].as_u64() == sequence.checked_add(1)
                        && event["type"] == "public"
                        && event["data"]["commandActorSeatId"] == actor
                        && event["summary"] == message
                })
            {
                return None;
            }
            if let Some(change) = change {
                let before = change["before"].as_i64()?;
                if change["kind"] != "unrest"
                    || change["turn"] != play["turn"]
                    || change["sequence"].as_u64()
                        != sequence.checked_sub(u64::from(effect_noticed))
                    || change["amount"] != before.checked_add(amount)?.clamp(1, 5) - before
                    || change["amount"] == 0
                {
                    return None;
                }
            }
            history.push((play, change));
        }
        Some(history)
    }

    fn play_unrest_aftermath(
        &mut self,
        actor: &str,
        source: &str,
        conflict: &Value,
        effect: &Value,
        sequence: u64,
        serial: u64,
    ) -> Result<Option<u64>, KernelError> {
        let target = if effect["target"] == "character" {
            let Some(target) = self.immediate_unrest_target(actor).map(str::to_owned) else {
                return Ok(None);
            };
            Some(target)
        } else {
            None
        };
        let mut staged = self.snapshot.clone();
        let Some(applied) = self.stage_aftermath_unrest(
            &mut staged,
            &effect["ops"],
            source,
            actor,
            target.as_deref(),
            serial + 1,
        ) else {
            return Ok(None);
        };
        let next = serial
            .checked_add(1 + applied.effect_serials)
            .filter(|next| *next < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("aftermath serial"))?;
        let definition = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(staged["instances"][source]["definitionId"].as_str()?))
            .ok_or(KernelError::InvalidSnapshot("aftermath definition"))?;
        let title = definition["name"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("aftermath name"))?;
        let actor_name = staged["factions"]
            .as_array()
            .and_then(|seats| {
                seats
                    .iter()
                    .find(|seat| seat["seatId"] == actor)?
                    .get("displayName")?
                    .as_str()
            })
            .ok_or(KernelError::InvalidSnapshot("aftermath actor"))?;
        let message = format!("{actor_name} plays {title}.");
        let play = format!("aftermath-play-{serial}");
        let card = &mut staged["instances"][source];
        card["zone"] = "discard".into();
        card["faceDown"] = false.into();
        card["discardedFromPlay"] = false.into();
        staged["discardOrder"][actor]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("discard order"))?
            .insert(0, source.into());
        staged["nextSerial"] = next.into();
        let resolving = staged["conflicts"]
            .as_array_mut()
            .and_then(|conflicts| {
                conflicts
                    .iter_mut()
                    .find(|entry| entry["id"] == conflict["id"])
            })
            .ok_or(KernelError::InvalidSnapshot("aftermath conflict"))?;
        let conflict_id = conflict["id"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("aftermath conflict id"))?;
        let definition_id = definition["id"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("aftermath definition id"))?
            .to_owned();
        if effect["immediate"] == true {
            resolving["immediateAftermaths"]
                .as_array_mut()
                .ok_or(KernelError::InvalidSnapshot("immediate aftermaths"))?
                .push(format!("{definition_id}:{conflict_id}").into());
        }
        self.snapshot = staged;
        let mut sequence = sequence;
        for notice in applied.notices {
            sequence = self.next_event_sequence()?;
            self.append_public_event(actor, notice, sequence);
        }
        self.append_action_record("aftermathPlays", json!({"id":play,"definitionId":definition_id,
            "playerSeat":actor,"conflictId":conflict["id"],"sequence":sequence,"turn":self.snapshot["turn"],
            "operationIds":[],"targets":target.into_iter().collect::<Vec<_>>(),"opsJson":effect["ops"].to_string(),"reversed":false}));
        for mark in aftermath_marks(&play) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        self.snapshot["observedMarkedPlays"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("observed marked plays"))?
            .sort_by(|left, right| left.as_str().cmp(&right.as_str()));
        self.snapshot["aftermathMarks"] = json!([]);
        self.append_public_event(actor, message, self.next_event_sequence()?);
        Ok(Some(next))
    }

    fn play_participant_mark_aftermath(
        &mut self,
        actor: &str,
        source: &str,
        conflict: &Value,
        rule: &ParticipantMarkAftermath,
        sequence: u64,
        serial: u64,
    ) -> Result<Option<u64>, KernelError> {
        let next_serial = serial
            .checked_add(2)
            .filter(|next| *next < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("aftermath serial"))?;
        let Some(target) = self
            .participant_aftermath_target(actor, conflict, rule)
            .flatten()
            .map(str::to_owned)
        else {
            return Ok(None);
        };
        let mut staged = self.snapshot.clone();
        let Some(applied) = self.apply_participant_aftermath_mark(
            &mut staged,
            actor,
            source,
            &target,
            rule.mark,
            serial + 1,
        ) else {
            return Ok(None);
        };
        let [mut receipt]: [Value; 1] = applied
            .receipts
            .try_into()
            .map_err(|_| KernelError::InvalidSnapshot("participant aftermath receipts"))?;
        let play = format!("aftermath-play-{serial}");
        receipt["aftermathPlayId"] = play.as_str().into();
        let turn = staged["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let definition = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(staged["instances"][source]["definitionId"].as_str()?))
            .ok_or(KernelError::InvalidSnapshot(
                "participant aftermath definition",
            ))?;
        let title = definition["name"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("participant aftermath name"))?;
        let name = staged["factions"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|seat| seat["seatId"] == actor)
            .and_then(|seat| seat["displayName"].as_str())
            .ok_or(KernelError::InvalidSnapshot("participant aftermath actor"))?;
        let message = format!("{name} plays {title}.");
        let card = &mut staged["instances"][source];
        card["zone"] = "discard".into();
        card["faceDown"] = false.into();
        card["discardedFromPlay"] = false.into();
        staged["discardOrder"][actor]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("discard order"))?
            .insert(0, source.into());
        staged["nextSerial"] = next_serial.into();
        self.snapshot = staged;
        self.append_action_record("aftermathPlays", json!({"id":play,"definitionId":definition["id"],
            "playerSeat":actor,"conflictId":conflict["id"],"sequence":sequence,"turn":turn,
            "operationIds":[receipt["id"]],"targets":[target],"opsJson":rule.effect["ops"].to_string(),
            "reversed":false}));
        self.append_action_record("operations", receipt);
        for mark in aftermath_marks(&play) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        self.snapshot["observedMarkedPlays"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("observed marked plays"))?
            .sort_by(|left, right| left.as_str().cmp(&right.as_str()));
        self.snapshot["aftermathMarks"] = json!([]);
        self.append_public_event(actor, message, self.next_event_sequence()?);
        Ok(Some(next_serial))
    }

    fn play_basic_ballot_aftermath(
        &mut self,
        actor: &str,
        id: &str,
        conflict: Value,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let card = &self.snapshot["instances"][id];
        let definition = self
            .basic_ballot_aftermath_definition(card)
            .and_then(|definition| {
                Some((
                    definition["id"].as_str()?.to_owned(),
                    definition["name"].as_str()?.to_owned(),
                ))
            });
        let Some((definition, title)) = definition else {
            return Ok(false);
        };
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let faction = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
            .ok_or(KernelError::InvalidSnapshot("aftermath actor"))?;
        let name = faction["displayName"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("display name"))?;
        let message = format!("{name} plays {title}.");
        let play_id = format!("aftermath-play-{serial}");
        let card = &mut self.snapshot["instances"][id];
        card["zone"] = "support".into();
        card["faceDown"] = false.into();
        card["enhancedFactionSeat"] = actor.into();
        card["aftermathOrigin"] =
            json!({"generation":card["entryGeneration"],"actor":actor,"conflict":conflict});
        self.append_action_record("aftermathPlays", json!({"id":play_id,"definitionId":definition,"playerSeat":actor,
            "conflictId":conflict["id"],"sequence":sequence,"turn":turn,"operationIds":[],"targets":[],"opsJson":"[]","reversed":false}));
        self.append_action_record(
            "retainedAftermathHistory",
            json!({"actor":actor,"turn":turn,"definitionId":definition,"name":title}),
        );
        for mark in aftermath_marks(&play_id) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        self.snapshot["observedMarkedPlays"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("observed marked plays"))?
            .sort_by(|left, right| left.as_str().cmp(&right.as_str()));
        self.snapshot["aftermathMarks"] = json!([]);
        self.append_public_event(actor, message, self.next_event_sequence()?);
        Ok(true)
    }
}

fn aftermath_marks(id: &str) -> [Value; 3] {
    [
        format!("aftermath:{id}").into(),
        format!("granted:aftermath:{id}").into(),
        format!("reacted:aftermath:{id}").into(),
    ]
}
