use crate::deck_validation::builtin_rules;
use crate::resident_conflict_resolution::reveal_basic_conflict;
use crate::resident_crusade::basic_crusade_host;
use crate::resident_damage::BasicHeal;
use crate::resident_event::active_isa_members;
use crate::resident_opening::{Opening, basic_printed_delenn, supports_basic_ambassador_rotation};
use crate::resident_turn_one::basic_conflict;
use crate::{KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::HashSet;

struct ConflictReveal {
    id: String,
    message: String,
    ambassadors: Option<Vec<RevealedAmbassador>>,
}

impl ConflictReveal {
    fn rotations(&self) -> impl Iterator<Item = &RevealedAmbassador> {
        self.ambassadors.iter().flatten().filter(|entry| entry.rotates)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arrogant_reveal_captures_incumbent_entries_and_rotates_in_faction_order()
    -> Result<(), &'static str> {
        let snapshot = json!({
            "turn":2,"phase":"conflict","events":[],"relations":[],
            "isa":{"exists":true,"members":["c","b","a"]},
            "factions":[
                {"seatId":"a","displayName":"A","ambassadorInstanceId":"ambassador-a"},
                {"seatId":"b","displayName":"B","ambassadorInstanceId":"ambassador-b"},
                {"seatId":"c","displayName":"C","ambassadorInstanceId":"ambassador-c","eliminated":true},
            ],
            "instances":{
                "ambassador-a":{"zone":"innerCircle","entryGeneration":3,"rotated":false},
                "ambassador-b":{"zone":"innerCircle","entryGeneration":2,"rotated":true,"rotationSequence":7},
                "ambassador-c":{"zone":"innerCircle","entryGeneration":1,"rotated":false},
                "source":{"zone":"support","entryGeneration":1,"faceDown":true},
            },
            "conflicts":[{
                "id":"conflict-11","type":"diplomacy","origin":"card","status":"declared",
                "behaviorId":"conflict.secret-and-arrogant","initiatorSeat":"a","cardInstanceId":"source",
            }],
        });
        let mut state = ResidentMatch {
            snapshot,
            version: 1,
            event_catalog: None,
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        };
        let reveal = state.basic_action_reveals(None).ok_or("plan reveal")?;
        let action = FirstAction {
            chooser: "a".to_owned(),
            name: "A".to_owned(),
            options: vec![json!({"id":"pass"})],
            reveal,
            world_observations: Vec::new(),
            promotions: Vec::new(),
        };
        assert_eq!(action.reveal_rotations(), 1);
        state.begin_first_action("a", action, 30, 42);
        assert_eq!(
            state.snapshot["conflicts"][0]["cosmicAmbassadors"],
            json!([{"id":"ambassador-a","generation":3},{"id":"ambassador-b","generation":2}])
        );
        assert_eq!(
            state.snapshot["nativeCharacterRotations"],
            json!([{"id":"ambassador-a","generation":3,"turn":2,"sequence":42}])
        );
        assert_eq!(state.snapshot["instances"]["ambassador-a"]["rotated"], true);
        assert_eq!(state.snapshot["instances"]["ambassador-b"]["rotationSequence"], 7);
        assert_eq!(state.snapshot["instances"]["ambassador-c"]["rotated"], false);
        assert_eq!(state.snapshot["pending"]["decisionId"], "dec-31-43");
        assert_eq!(state.snapshot["nextSerial"], 44);
        Ok(())
    }
}

struct RevealedAmbassador {
    id: String,
    generation: u64,
    rotates: bool,
}

pub(crate) fn arrogant_conflict(conflict: &Value) -> bool {
    conflict["behaviorId"]
        .as_str()
        .and_then(|id| builtin_rules().ok()?.resolve_behavior(id))
        .is_some_and(|behavior| behavior["conflict"]["cosmicOutcome"] == "arrogant")
}

fn insert_arrogant_ambassadors(conflict: &mut Value, ambassadors: &[RevealedAmbassador]) -> Option<()> {
    let refs = ambassadors
        .iter()
        .map(|entry| json!({"id":entry.id,"generation":entry.generation}))
        .collect();
    let fields = conflict.as_object_mut()?;
    let index = fields.keys().position(|key| key == "seasonsSources")?;
    fields.shift_insert(index, "cosmicAmbassadors".into(), Value::Array(refs));
    Some(())
}

pub(crate) struct FirstAction {
    chooser: String,
    name: String,
    options: Vec<Value>,
    reveal: Vec<ConflictReveal>,
    world_observations: Vec<(String, Value)>,
    promotions: Vec<(String, i64, Vec<String>)>,
}

impl FirstAction {
    pub(crate) fn is_forced_pass(&self) -> bool {
        self.options.len() == 1
    }

    pub(crate) fn offers(&self, option: &str) -> bool {
        self.options.iter().any(|entry| entry["id"] == option)
    }

    pub(crate) fn builder_ids(&self) -> impl Iterator<Item = &str> {
        self.options
            .iter()
            .filter_map(|option| option["id"].as_str()?.strip_prefix("build:"))
    }

    pub(crate) fn sponsorship_quotes(&self, target: &str) -> Option<&[Value]> {
        let option_id = format!("sponsor:{target}");
        self.options
            .iter()
            .find(|option| option["id"] == option_id)?["sponsorshipQuotes"]
            .as_array()
            .map(Vec::as_slice)
    }

    pub(crate) fn promotion_quote(&self, target: &str) -> Option<(i64, &[String])> {
        let (_, cost, sponsors) = self.promotions.iter().find(|(id, ..)| id == target)?;
        Some((*cost, sponsors))
    }

    pub(crate) fn prompt(&self, sequence: u64, serial: u64) -> Value {
        json!({
            "chooserSeat":self.chooser,"kind":"action","optional":false,"visibility":"public",
            "prompt":"Take an action or pass.","publicPrompt":format!("{} is acting.",self.name),
            "options":self.options,"min":1,"max":1,"resume":{"flow":"action"},
            "decisionId":format!("dec-{sequence}-{serial}"),
        })
    }

    pub(crate) fn check_counters(&self, sequence: u64, serial: u64) -> Result<(), KernelError> {
        if serial
            .checked_add(self.reveal_rotations())
            .is_none_or(|end| end >= MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        if sequence
            .checked_add(self.reveal.len() as u64)
            .is_none_or(|n| n > MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("sequence"));
        }
        Ok(())
    }

    fn reveal_rotations(&self) -> u64 {
        self.reveal
            .iter()
            .flat_map(ConflictReveal::rotations)
            .count() as u64
    }
}

impl ResidentMatch {
    pub(crate) fn basic_action_spendable(&self, actor: &str, seat: &Value) -> Option<i64> {
        let personal = seat["influenceRating"]
            .as_i64()?
            .checked_sub(seat["appliedInfluence"].as_i64()?)?;
        let temporary = seat
            .get("temporaryInfluence")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        if temporary < 0 {
            return None;
        }
        if !self.basic_active_corporation(actor) {
            return personal.checked_add(temporary);
        }
        // A supported corporation payment cannot spend a For the Good allowance.
        if temporary != 0
            || self.snapshot["factions"].as_array()?.iter().any(|payer| {
                payer["seatId"] != actor
                    && payer
                        .get("temporaryInfluence")
                        .and_then(Value::as_i64)
                        .unwrap_or(0)
                        != 0
            })
        {
            return Some(0);
        }
        self.snapshot["factions"]
            .as_array()?
            .iter()
            .filter(|payer| payer["seatId"] != actor && payer["eliminated"] == false)
            .try_fold(personal, |available, payer| {
                let contribution = payer["influenceRating"]
                    .as_i64()?
                    .checked_sub(payer["appliedInfluence"].as_i64()?)?;
                available.checked_add(contribution)
            })
    }

    /// Quote the first action while the enclosing declaration or opening is
    /// still staged. Unsupported effects defer the entire parent command.
    pub(crate) fn plan_first_action(
        &self,
        chooser: &str,
        prospective: Option<(&str, &Opening<'_>)>,
        last_conflict: Option<&Value>,
    ) -> Option<FirstAction> {
        self.plan_basic_action(chooser, prospective, last_conflict)
            .filter(|action| !action.is_forced_pass())
    }

    pub(crate) fn plan_basic_action(
        &self,
        chooser: &str,
        prospective: Option<(&str, &Opening<'_>)>,
        last_conflict: Option<&Value>,
    ) -> Option<FirstAction> {
        let reveal = self.basic_action_reveals(last_conflict)?;
        let rotations = || reveal.iter().flat_map(ConflictReveal::rotations);
        if rotations().next().is_some() {
            let mut preview = ResidentMatch {
                snapshot: self.snapshot.clone(),
                version: self.version,
                event_catalog: self.event_catalog.clone(),
                deck_catalog_order: self.deck_catalog_order.clone(),
                sinclair_identity_keys: self.sinclair_identity_keys.clone(),
                discard_execution: None,
            };
            for ambassador in rotations() {
                preview.snapshot["instances"][&ambassador.id]["rotated"] = true.into();
            }
            return preview.quote_basic_action(chooser, prospective, last_conflict, reveal);
        }
        self.quote_basic_action(chooser, prospective, last_conflict, reveal)
    }

    fn quote_basic_action(
        &self,
        chooser: &str,
        prospective: Option<(&str, &Opening<'_>)>,
        last_conflict: Option<&Value>,
        reveal: Vec<ConflictReveal>,
    ) -> Option<FirstAction> {
        let revealed_ids = reveal.iter().map(|conflict| conflict.id.as_str());
        let world_observations = self.world_conflict_observations(revealed_ids)?;
        if self.snapshot["phase"] == "conflict" && self.action_round_skip_due() {
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == chooser)?;
            return Some(FirstAction {
                chooser: chooser.to_owned(),
                name: seat["displayName"].as_str()?.to_owned(),
                options: Vec::new(),
                world_observations,
                reveal,
                promotions: Vec::new(),
            });
        }
        let catalog = self.event_catalog.as_deref()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let rules = builtin_rules().ok()?;
        let instances = self.snapshot["instances"].as_object()?;
        for id in self.snapshot["crusadeHostId"]
            .as_object()?
            .values()
            .filter_map(Value::as_str)
            .chain(prospective.and_then(|(_, opening)| opening.crusade_host()))
        {
            if let Some(card) = instances.get(id) {
                basic_crusade_host(catalog.get(card["definitionId"].as_str()?)?, ruleset)?;
            }
        }
        let seats = self.snapshot["factions"].as_array()?;
        let seat = seats.iter().find(|seat| seat["seatId"] == chooser)?;
        let name = seat["displayName"].as_str()?;
        let ambassador_id = |seat: &Value| {
            if let Some((_, opening)) = prospective.filter(|(actor, _)| seat["seatId"] == *actor) {
                Some(opening.ambassador.to_owned())
            } else {
                seat["ambassadorInstanceId"].as_str().map(str::to_owned)
            }
        };
        let mut ambassadors = Vec::with_capacity(seats.len());
        for faction in seats {
            let id = ambassador_id(faction)?;
            let definition_id = instances.get(&id)?["definitionId"].as_str()?;
            let definition = catalog.get(definition_id)?;
            if !supports_basic_ambassador_rotation(definition, ruleset)
                || definition["primaryType"] != "character"
                || !definition["subtypes"].as_array()?.is_empty()
                || !definition["normalizedTraits"]
                    .as_array()
                    .is_none_or(Vec::is_empty)
                || (definition["behaviorRefsByRuleset"][ruleset].is_null()
                    && !basic_printed_delenn(definition, ruleset)
                    && definition["boldTraits"].as_array()?.iter().any(|entry| {
                        !matches!(
                            entry.as_str(),
                            Some("Ambassador" | "Starting Ambassador" | "Species Ambassador")
                        )
                    }))
                || faction["psiCorps"] != false
                || !matches!(
                    faction["race"].as_str(),
                    Some("Human" | "Narn" | "Minbari" | "Centauri" | "Non-Aligned")
                )
            {
                return None;
            }
            ambassadors.push(id);
        }
        let ambassador = ambassador_id(seat)?;
        let ambassador_card = instances.get(&ambassador)?;
        let ambassador_def = catalog.get(ambassador_card["definitionId"].as_str()?)?;
        let ambassador_name = ambassador_def["name"].as_str()?;
        let race = seat["race"].as_str()?;
        let rating = seat["influenceRating"].as_i64()?;
        let personal_spendable = rating.checked_sub(seat["appliedInfluence"].as_i64()?)?;
        let spendable = self.basic_action_spendable(chooser, seat)?;
        let ready = ambassador_card["rotated"] == false
            && ambassador_card["neutralized"] == false
            && ambassador_card["neutralizedAtTurn"] != self.snapshot["turn"];
        let extra_conflict = if ready
            && crate::resident_replacement::basic_sheridan_in_hand(ambassador_def, ruleset)
        {
            let turn = self.snapshot["turn"].as_u64()?;
            let cost = self.action_chance_count(chooser, turn).checked_mul(3)?;
            // The declaration preview reserves the undiscounted price from the acting
            // faction. Funding and Credit Chip choices run when the action is committed.
            (u64::try_from(personal_spendable)
                .ok()
                .is_some_and(|available| available >= cost)
                && !self
                    .basic_sheridan_conflict_sources(chooser, last_conflict)?
                    .is_empty())
            .then_some(cost)
        } else {
            None
        };
        let mut inner_circle_size = 1i64;
        let can_fund = |id: &str, cost: i64| {
            cost <= spendable
                || spendable.saturating_add(2 * self.basic_credit_chips(id).len() as i64) >= cost
        };
        let mut ready_sponsors = Vec::new();
        for (id, card) in instances {
            if id == &ambassador {
                if ready {
                    ready_sponsors.push((id.as_str(), ambassador_name));
                }
            } else if card["zone"] == "innerCircle" && card["controllerSeat"] == chooser {
                self.sponsored_character_psi(id, card)?;
                inner_circle_size += 1;
                if card["rotated"] == false {
                    let definition = catalog.get(card["definitionId"].as_str()?)?;
                    ready_sponsors.push((id.as_str(), definition["name"].as_str()?));
                }
            }
        }
        let banned = self.snapshot["bannedIdentityKeys"].as_array()?;
        let sponsor_gate = ambassador_def["behaviorRefsByRuleset"][ruleset]
            .as_str()
            .and_then(|id| rules.resolve_behavior(id));
        let sponsor_gate = sponsor_gate
            .as_deref()
            .map(|rule| &rule["character"]["sponsorInnerCircleMinimum"]);
        let mut options = vec![json!({"id":"pass","label":"Pass"})];
        for id in instances.keys() {
            if let Some((_, definition, maximum)) = self.basic_isa_repair(chooser, id) {
                let name = definition["name"].as_str()?;
                options.push(json!({"id":format!("isa-repair:{id}"),
                    "label":format!("Rotate your ambassador to repair up to {maximum} damage from {name}.")}));
            }
        }
        if let Some(recovery) = self.top_recovery_offer(chooser) {
            options.push(recovery.option);
        }
        for (id, card) in instances {
            let selected =
                if let Some((_, opening)) = prospective.filter(|(actor, _)| *actor == chooser) {
                    opening.hand.contains(&id.as_str())
                } else {
                    card["zone"] == "hand"
                };
            if !selected || card["ownerSeat"] != chooser {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let restriction = match definition["primaryType"].as_str() {
                Some("event") => Some(crate::resident_conflict_resolution::ConflictPlayRestriction::Events),
                Some("character") => Some(crate::resident_conflict_resolution::ConflictPlayRestriction::CharacterSponsorship),
                _ => None,
            };
            if restriction
                .is_some_and(|restriction| self.conflict_play_restriction_active(restriction))
                || self.elder_play_banned(chooser, definition)
            {
                continue;
            }
            let card_name = definition["name"].as_str()?;
            let resolved_behavior = definition["behaviorRefsByRuleset"][ruleset]
                .as_str()
                .and_then(|id| rules.resolve_behavior(id));
            let behavior = resolved_behavior.as_deref();
            if behavior.is_some_and(|rule| rule["id"] == "fleet.alliance-superfleet") {
                let fleet =
                    crate::resident_sponsorship::basic_superfleet_rule(definition, ruleset)?;
                let minimum = fleet["sponsorOtherBabylonFleets"].as_u64()?;
                let lacks_membership = fleet["sponsorRequireIsaMember"] == true
                    && (self.snapshot["isa"]["exists"] != true
                        || !self.snapshot["isa"]["members"]
                            .as_array()?
                            .contains(&seat["seatId"]));
                let fellow_fleets = instances
                    .values()
                    .filter(|card| {
                        matches!(
                            card["zone"].as_str(),
                            Some("support" | "innerCircle" | "agenda")
                        ) && card["definitionId"]
                            .as_str()
                            .and_then(|id| catalog.get(id))
                            .is_some_and(crate::resident_sponsorship::is_babylon_fleet)
                    })
                    .count();
                if lacks_membership || (fellow_fleets as u64) < minimum {
                    continue;
                }
            }
            // The shared rule supplies the minimum Inner Circle size for this card.
            if behavior.is_some_and(|rule| rule["id"] == "enhancement.presidential-coup")
                && sponsor_gate.is_some_and(|gate| {
                    gate["cardName"] == card_name
                        && gate["minimum"]
                            .as_i64()
                            .is_some_and(|min| min > inner_circle_size)
                })
            {
                continue;
            }
            if behavior.is_some_and(|rule| basic_conflict(definition, rule)) {
                continue;
            }
            if definition["primaryType"] == "character"
                && definition["startingAmbassador"] == true
                && definition["printedRace"] == "Non-Aligned"
                && definition["printedCost"].is_null()
                && behavior.is_none()
            {
                // The alternate opening ambassador can be in hand without a
                // printed or rule-defined cost that would permit sponsorship.
                continue;
            }
            let sheridan = crate::resident_replacement::basic_sheridan_in_hand(definition, ruleset);
            if sheridan
                && instances.values().any(|card| {
                    matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                        && card["definitionId"]
                            .as_str()
                            .and_then(|id| catalog.get(id))
                            .is_some_and(|def| def["name"] == "Jeffrey Sinclair")
                })
            {
                return None;
            }
            if behavior.is_some_and(crate::resident_event::basic_vote_contingency_rule) {
                self.basic_vote_contingency_definition(card)?;
                if !self.basic_vote_contingency_hosts(card, chooser)?.is_empty() {
                    options.push(json!({"id":format!("place:{id}"),"label":format!("Place {card_name} face down.")}));
                }
                continue;
            }
            if let Some(offer) = self.operation_event_offer(
                chooser,
                id,
                definition["id"].as_str()?,
                spendable,
                prospective,
                last_conflict,
            ) {
                if let Some(mut option) = offer {
                    if behavior.is_some_and(crate::resident_event::basic_character_damage_quote) {
                        let fields = option.as_object_mut()?;
                        fields.shift_insert(
                            2,
                            "targetRefs".into(),
                            json!(self.basic_damage_targets(&ambassadors)?),
                        );
                    } else if let Some(plan) =
                        behavior.and_then(crate::resident_event::plain_character_operations)
                    {
                        let prospective_ambassador =
                            prospective.map(|(_, opening)| opening.ambassador);
                        let targets = self.plain_character_event_targets(
                            chooser,
                            &plan,
                            prospective_ambassador,
                        )?;
                        if let Some(modifiers) =
                            behavior.and_then(crate::resident_event::basic_ability_development)
                        {
                            option["developmentChoices"] =
                                json!(self.basic_temporary_ability_preview(
                                    chooser,
                                    id,
                                    &targets,
                                    (&modifiers, option["influenceCost"].as_u64()?),
                                    last_conflict,
                                    prospective_ambassador,
                                )?);
                        }
                        option["targetRefs"] = json!(targets);
                    }
                    options.push(option);
                }
                continue;
            }
            // An aftermath in hand is quoted in its conflict's aftermath window.
            // Any additional section may still supply an ordinary hand action.
            if definition["primaryType"] == "aftermath"
                && behavior.and_then(Value::as_object).is_some_and(|sections| {
                    sections.contains_key("aftermath")
                        && sections
                            .keys()
                            .all(|key| matches!(key.as_str(), "id" | "aftermath" | "symbolicMarks"))
                })
            {
                continue;
            }
            if !definition["printedMarks"].as_object()?.is_empty() && !sheridan {
                return None;
            }
            let attaches = crate::resident_sponsorship::basic_flagship_rule(definition, ruleset)
                .is_some()
                || crate::resident_sponsorship::basic_character_attachment_rule(
                    definition, ruleset,
                )
                .is_some();
            let isa_fleet = crate::resident_sponsorship::basic_isa_fleet_rule(definition, ruleset);
            if isa_fleet
                .as_deref()
                .is_some_and(|rule| rule["sponsorRequireIsaMember"] == true)
                && !self.snapshot["isa"]["members"]
                    .as_array()?
                    .contains(&seat["seatId"])
            {
                continue;
            }
            let babylon_fleet = isa_fleet.is_some()
                || crate::resident_sponsorship::basic_babylon_fighters(definition, ruleset);
            let group = definition["primaryType"] == "group"
                && crate::resident_sponsorship::basic_sponsorship_cost(
                    definition,
                    ruleset,
                    &seat["race"],
                )
                .is_some();
            let finite_allowance_location =
                crate::resident_sponsorship::finite_influence_extension(definition, ruleset)
                    .is_some();
            let mode_fleet = crate::resident_fleet_mode::is_sponsor_mode_fleet(definition, ruleset);
            let keep_ability =
                crate::resident_entry_choices::is_keep_ability_character(definition, ruleset);
            let printed_action =
                crate::resident_ability_actions::is_printed_ability_character(definition, ruleset);
            if attaches {
                if self.basic_attachment_hosts(chooser, definition)?.is_empty() {
                    continue;
                }
            } else if !babylon_fleet
                && !group
                && !finite_allowance_location
                && !mode_fleet
                && !keep_ability
                && !printed_action
                && ((!definition["behaviorRefsByRuleset"][ruleset].is_null()
                    && !sheridan
                    && crate::resident_replacement::named_replacement_names(definition, ruleset)
                        .is_none())
                    || !matches!(
                        definition["primaryType"].as_str(),
                        Some("character" | "fleet" | "location")
                    )
                    || !definition["subtypes"].as_array()?.is_empty()
                    || definition["boldTraits"]
                        .as_array()?
                        .iter()
                        .any(|trait_name| trait_name != "Assistant")
                    || (!definition["normalizedTraits"]
                        .as_array()
                        .is_none_or(Vec::is_empty)
                        && !crate::resident_replacement::named_replacement_setup_traits(
                            definition, ruleset,
                        ))
                    || definition["printedRace"] != race
                    || definition["startingAmbassador"] == true)
            {
                return None;
            } else if babylon_fleet
                || finite_allowance_location
                || mode_fleet
                || keep_ability
                || printed_action
            {
                crate::resident_sponsorship::basic_sponsorship_cost(
                    definition,
                    ruleset,
                    &seat["race"],
                )?;
            }
            let printed = definition["printedCost"]
                .as_i64()
                .filter(|cost| *cost >= 0)?
                .checked_mul(crate::resident_ability_actions::sponsor_cost_factor(
                    definition,
                    ruleset,
                    &seat["race"],
                ))?;
            let Some(discount) = self.construction_discount(chooser, definition) else {
                continue;
            };
            let restricted = matches!(
                definition["identityClass"].as_str(),
                Some("unique" | "limited")
            );
            let mut sponsors = Vec::new();
            let mut cheapest = None;
            for (id, _) in &ready_sponsors {
                let Some(race_discount) =
                    self.relationship_discount(chooser, &ambassador, id, definition)
                else {
                    continue;
                };
                let Some(cost) = printed
                    .checked_sub(discount)
                    .and_then(|price| price.checked_sub(race_discount))
                    .filter(|cost| *cost >= 0)
                else {
                    continue;
                };
                if !can_fund(id, cost) {
                    continue;
                }
                cheapest = Some(cheapest.map_or(cost, |current: i64| current.min(cost)));
                sponsors.push(json!({"sponsorRef":id,"cost":cost}));
            }
            let Some(cost) = cheapest else {
                continue;
            };
            if banned.contains(&definition["identityKey"])
                || sponsors.is_empty()
                || (restricted
                    && instances
                        .iter()
                        .filter(|(id, card)| {
                            ambassadors.contains(id)
                                || (matches!(
                                    card["zone"].as_str(),
                                    Some("support" | "innerCircle")
                                ) && card["lastEntryMethod"] == "sponsor")
                        })
                        .any(|(_, card)| {
                            let other = &catalog
                                [card["definitionId"].as_str().expect("checked definition")];
                            other["identityKey"] == definition["identityKey"]
                                || (!definition["personalityKey"].is_null()
                                    && other["personalityKey"] == definition["personalityKey"])
                        }))
            {
                continue;
            }
            options.push(json!({
                "id":format!("sponsor:{id}"),
                "sponsorshipQuotes":sponsors,
                "label":format!("Sponsor {card_name} for {cost} influence. Sponsor rotates."),
            }));
        }
        let builders: Vec<_> = ready_sponsors
            .iter()
            .filter(|(id, _)| can_fund(id, 3))
            .collect();
        if !builders.is_empty() && rating < 10 {
            options.push(json!({"id":"build","label":"Build influence. Apply 3, rating +1. The character rotates."}));
            for (sponsor, name) in builders {
                options.push(json!({"id":format!("build:{sponsor}"),
                    "label":format!("Build influence with {name}. Apply 3, rating +1; rotate this character.")}));
            }
        }
        let mut promotions = Vec::new();
        if !ready_sponsors.is_empty() && self.snapshot["turn"].as_u64()? > 1 {
            for (id, card) in instances {
                if card["zone"] != "support"
                    || card["rotated"] != false
                    || card["controllerSeat"] != chooser
                    || self.sponsored_character_psi(id, card).is_none()
                    || self.printed_cannot_promote(card)
                {
                    continue;
                }
                let definition = catalog.get(card["definitionId"].as_str()?)?;
                let cost = definition["printedCost"]
                    .as_i64()?
                    .checked_add(inner_circle_size)?;
                let sponsors = ready_sponsors
                    .iter()
                    .filter(|(source, _)| can_fund(source, cost))
                    .map(|(source, _)| (*source).to_owned())
                    .collect::<Vec<_>>();
                if !sponsors.is_empty() {
                    let name = definition["name"].as_str()?;
                    promotions.push((id.clone(), cost, sponsors));
                    options.push(json!({
                        "id":format!("promote:{id}"),
                        "label":format!("Promote {name} for {cost} influence."),
                    }));
                }
            }
        }
        for (id, source) in instances {
            if id == &ambassador {
                if let Some(heal) =
                    BasicHeal::quote(ambassador_card, self.snapshot["turn"].as_u64()?)
                {
                    options.push(heal.option(&ambassador, ambassador_name));
                }
            }
            if source["controllerSeat"] != chooser
                || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
                || source["rotated"] != false
            {
                continue;
            }
            for (fleet, target) in instances.iter().filter(|(_, target)| {
                target["zone"] == "support" && target["controllerSeat"] == chooser
            }) {
                if let Some(option) = self.basic_leadership_option(
                    chooser,
                    id,
                    source,
                    (fleet, target),
                    last_conflict,
                ) {
                    options.push(option);
                }
            }
            if let Some(option) = self.printed_ability_option(chooser, id, source) {
                options.push(option);
            }
            if let Some(repair) = self.basic_repair(chooser, id) {
                options.push(repair.option());
            }
        }
        if options
            .iter()
            .filter(|option| {
                option["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("lead:"))
            })
            .count()
            > 16
        {
            for option in &mut options {
                if option["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("lead:"))
                {
                    option.as_object_mut()?.shift_remove("actionOpportunity");
                }
            }
        }
        options.extend(self.basic_named_replacement_options(chooser)?);
        for conflict in self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .chain(last_conflict)
        {
            if matches!(conflict["status"].as_str(), Some("resolved" | "canceled")) {
                continue;
            }
            if !matches!(conflict["status"].as_str(), Some("declared" | "initiated")) {
                return None;
            }
            let kind = conflict["type"].as_str()?;
            let initiator = seats
                .iter()
                .find(|seat| seat["seatId"] == conflict["initiatorSeat"])?;
            let initiator_name = initiator["displayName"].as_str()?;
            if conflict["origin"] == "war" {
                if kind != "military"
                    || !conflict["cardInstanceId"].is_null()
                    || instances.iter().any(|(id, card)| {
                        matches!(card["zone"].as_str(), Some("innerCircle" | "support"))
                            && !ambassadors.contains(id)
                            && !self.is_crusade_host(id, card)
                            && self.basic_sponsored_fleet(id, card).is_none()
                            && self.basic_sponsored_location(id, card).is_none()
                            && self.basic_sponsored_group(id, card).is_none()
                            && self.sponsored_character_psi(id, card).is_none()
                            && self.basic_attached_flagship(id, card).is_none()
                            && self
                                .basic_attached_character_enhancement(id, card)
                                .is_none()
                            && card["definitionId"]
                                .as_str()
                                .and_then(|id| catalog.get(id))
                                .is_none_or(|def| {
                                    !matches!(def["primaryType"].as_str(), Some("conflict"))
                                })
                    })
                {
                    return None;
                }
            }
            if kind == "military" {
                options.extend(self.basic_military_options(chooser, conflict)?);
                continue;
            }
            let card_id = conflict["cardInstanceId"].as_str()?;
            let definition = catalog.get(instances.get(card_id)?["definitionId"].as_str()?)?;
            let mut title = format!(
                "{} ({kind}), started by {initiator_name}",
                definition["name"].as_str()?
            );
            if let Some(target) = conflict["targetCardId"].as_str() {
                let card = instances.get(target)?;
                let target = catalog.get(card["definitionId"].as_str()?)?;
                let name = if card["faceDown"] == true && target["primaryType"] == "agenda" {
                    "a face-down agenda"
                } else {
                    target["name"].as_str()?
                };
                title.push_str(&format!(" against {name}"));
            } else if let Some(target) = conflict["targetFactionSeat"].as_str() {
                let name = self.snapshot["factions"]
                    .as_array()?
                    .iter()
                    .find(|seat| seat["seatId"] == target)?["displayName"]
                    .as_str()?;
                title.push_str(&format!(" against {name}"));
            }
            options.extend(self.basic_ordinary_conflict_options(chooser, conflict, &title)?);
        }
        if let Some(cost) = extra_conflict {
            options.push(json!({"id":format!("activate:{ambassador}"),
                "label":format!("Rotate {ambassador_name}: apply {cost} extra influence and initiate a conflict card.")}));
        }
        options.extend(
            instances
                .iter()
                .filter_map(|(id, source)| self.tension_reversal_option(chooser, id, source)),
        );
        if let Some(option) = self.quote_crusade_draw(
            chooser,
            prospective
                .filter(|(actor, _)| *actor == chooser)
                .map(|(_, opening)| opening),
        ) {
            options.push(option);
        }
        Some(FirstAction {
            chooser: chooser.to_owned(),
            name: name.to_owned(),
            options,
            reveal,
            world_observations,
            promotions,
        })
    }

    pub(crate) fn begin_first_action(
        &mut self,
        actor: &str,
        action: FirstAction,
        sequence: u64,
        serial: u64,
    ) {
        let (sequence, serial) = self.reveal_for_basic_action_round(actor, &action, sequence, serial);
        self.write_basic_action_prompt(0, &action, sequence, serial);
    }

    pub(crate) fn begin_action_after_declarations(
        &mut self,
        actor: &str,
        action: FirstAction,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        if !self.action_round_skip_due() {
            self.begin_first_action(actor, action, sequence, serial);
            return Ok(true);
        }
        let (sequence, serial) = self.reveal_for_basic_action_round(actor, &action, sequence, serial);
        let sequence = sequence
            .checked_add(1)
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("skip action sequence"))?;
        crate::resident_world::apply_world_observations(
            &mut self.snapshot,
            &action.world_observations,
        );
        self.snapshot["pending"] = Value::Null;
        self.snapshot["cursor"] = 0.into();
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["skipActionRoundUntilTurn"] = Value::Null;
        self.snapshot["nextSerial"] = serial.into();
        self.append_public_event(
            actor,
            "The Action round is skipped (Impasse).".to_owned(),
            sequence,
        );
        self.finish_skipped_basic_action(actor, sequence, serial)
    }

    fn basic_action_reveals(&self, last_conflict: Option<&Value>) -> Option<Vec<ConflictReveal>> {
        let seats = self.snapshot["factions"].as_array()?;
        let mut rotated = HashSet::new();
        self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .chain(last_conflict)
            .filter(|conflict| conflict["status"] == "declared")
            .map(|conflict| {
                let id = conflict["id"].as_str()?;
                let kind = conflict["type"].as_str()?;
                let name = seats
                    .iter()
                    .find(|seat| seat["seatId"] == conflict["initiatorSeat"])?["displayName"]
                    .as_str()?;
                let ambassadors = self.capture_arrogant_ambassadors(conflict, &mut rotated)?;
                Some(ConflictReveal {
                    id: id.to_owned(),
                    message: format!("{name} reveals a {kind} conflict."),
                    ambassadors,
                })
            })
            .collect()
    }

    fn capture_arrogant_ambassadors<'a>(
        &'a self,
        conflict: &Value,
        rotated: &mut HashSet<&'a str>,
    ) -> Option<Option<Vec<RevealedAmbassador>>> {
        if !arrogant_conflict(conflict) || conflict.get("cosmicAmbassadors").is_some() {
            return Some(None);
        }
        let mut ambassadors = Vec::new();
        if self.snapshot["isa"]["exists"] == true {
            let seats = self.snapshot["factions"].as_array()?;
            let members = self.snapshot["isa"]["members"].as_array()?;
            for seat in active_isa_members(seats, members) {
                let id = seat["ambassadorInstanceId"].as_str()?;
                let Some(card) = self.snapshot["instances"].get(id) else {
                    continue;
                };
                if matches!(card["zone"].as_str(), Some("support" | "innerCircle" | "agenda")) {
                    ambassadors.push(RevealedAmbassador {
                        id: id.to_owned(),
                        generation: card["entryGeneration"].as_u64()?,
                        rotates: card["rotated"] == false && rotated.insert(id),
                    });
                }
            }
        }
        Some(Some(ambassadors))
    }

    pub(crate) fn apply_arrogant_immediate_reveal(
        &mut self,
        conflict: &mut Value,
        turn: u64,
        serial: u64,
    ) -> Option<u64> {
        let Some(ambassadors) = self.capture_arrogant_ambassadors(conflict, &mut HashSet::new())?
        else {
            return Some(serial);
        };
        serial.checked_add(ambassadors.iter().filter(|entry| entry.rotates).count() as u64)?
            .checked_add(1)
            .filter(|prompt| *prompt < MAX_SAFE_INTEGER)?;
        insert_arrogant_ambassadors(conflict, &ambassadors)?;
        Some(self.rotate_captured_ambassadors(&ambassadors, turn, serial))
    }

    fn rotate_captured_ambassadors(
        &mut self,
        ambassadors: &[RevealedAmbassador],
        turn: u64,
        mut serial: u64,
    ) -> u64 {
        for ambassador in ambassadors.iter().filter(|entry| entry.rotates) {
            let card = &mut self.snapshot["instances"][&ambassador.id];
            card["rotated"] = true.into();
            card["rotationSequence"] = serial.into();
            self.append_action_record("nativeCharacterRotations", json!({
                "id":ambassador.id,"generation":ambassador.generation,"turn":turn,"sequence":serial,
            }));
            serial += 1;
        }
        serial
    }

    fn reveal_for_basic_action_round(
        &mut self,
        actor: &str,
        action: &FirstAction,
        mut sequence: u64,
        mut serial: u64,
    ) -> (u64, u64) {
        let mut observed = self.snapshot["observedMarkedPlays"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let foreign_war = self.snapshot["relations"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|relation| relation["kind"] == "war" && relation["duringCivilWar"] == false);
        let printed_military_reveal = self.snapshot["conflicts"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|conflict| {
                conflict["status"] == "declared"
                    && conflict["type"] == "military"
                    && conflict["origin"] == "card"
            });
        for reveal in &action.reveal {
            let id = &reveal.id;
            let index = self.snapshot["conflicts"]
                .as_array()
                .expect("validated conflicts")
                .iter()
                .position(|conflict| conflict["id"] == id.as_str())
                .expect("declared conflict");
            let generation = self.snapshot["conflicts"][index]["cardInstanceId"]
                .as_str()
                .map(str::to_owned)
                .map(|card| {
                    self.snapshot["instances"][&card]["faceDown"] = false.into();
                    self.snapshot["instances"][&card]["entryGeneration"].clone()
                });
            let card_play = generation.is_some();
            let conflict = &mut self.snapshot["conflicts"][index];
            let ordered = printed_military_reveal || (foreign_war && conflict["origin"] == "war");
            reveal_basic_conflict(conflict, turn, generation, ordered);
            if let Some(ambassadors) = &reveal.ambassadors {
                insert_arrogant_ambassadors(conflict, ambassadors).expect("revealed conflict");
                serial = self.rotate_captured_ambassadors(ambassadors, turn, serial);
            }
            if card_play {
                observed.extend([
                    format!("conflict:{id}"),
                    format!("granted:conflict:{id}"),
                    format!("reacted:conflict:{id}"),
                ]);
            }
            sequence += 1;
            self.append_public_event(actor, reveal.message.clone(), sequence);
        }
        // The TypeScript pump records every revealed play, even when there
        // are no mark reactions or grants on a basic opening board.
        observed.sort_unstable();
        self.snapshot["observedMarkedPlays"] = json!(observed);
        self.snapshot["phase"] = "action".into();
        self.snapshot["substep"] = "actions".into();
        (sequence, serial)
    }

    pub(crate) fn write_basic_action_prompt(
        &mut self,
        cursor: usize,
        action: &FirstAction,
        sequence: u64,
        serial: u64,
    ) {
        crate::resident_world::apply_world_observations(
            &mut self.snapshot,
            &action.world_observations,
        );
        self.snapshot["cursor"] = cursor.into();
        self.snapshot["sequence"] = sequence.into();
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.snapshot["actionOpportunitySeat"] = action.chooser.as_str().into();
        self.snapshot["activeSeat"] = action.chooser.as_str().into();
        self.snapshot["pending"] = action.prompt(sequence, serial);
    }
}
