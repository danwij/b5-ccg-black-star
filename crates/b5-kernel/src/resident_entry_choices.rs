use crate::{Admission, KernelError, ResidentMatch};
use serde_json::{Value, json};
use std::collections::BTreeSet;

const ABILITIES: [&str; 5] = ["diplomacy", "intrigue", "psi", "military", "leadership"];
const KEPT_ABILITIES: [&str; 3] = ["diplomacy", "intrigue", "leadership"];

pub(crate) enum EntryFollowup {
    Ready,
    Prompt(Value),
    Blocked,
}

pub(crate) fn is_keep_ability_character(definition: &Value, ruleset: &str) -> bool {
    definition["primaryType"] == "character"
        && (exact_behavior(
            definition,
            ruleset,
            json!({"onPutIntoPlay":"choose-keep-ability"}),
            "character",
        ) || (definition["id"] == "owner:1569" && definition["name"] == "Tualakh Vit'lokh"))
}

pub(crate) fn asks_entry_choice(definition: &Value, ruleset: &str) -> bool {
    is_keep_ability_character(definition, ruleset)
        || is_highest_bonus(definition, ruleset)
        || is_race_sponsorship(definition, ruleset)
        || is_chosen_bonus(definition, ruleset)
}

pub(crate) fn character_enhancement_effect(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if definition["primaryType"] != "enhancement"
        || definition["subtypes"] != json!(["Character"])
        || !definition["printedRace"].is_null()
        || definition["boldTraits"] != json!([])
    {
        return None;
    }
    let id = definition["behaviorRefsByRuleset"][ruleset].as_str()?;
    let rules = crate::deck_validation::builtin_rules().ok()?;
    let rule = rules.resolve_behavior(id)?;
    let spoo = json!({"id":rule["id"],"enhancement":{
        "attachTo":"character","hostControl":"any","allowNeutralizedHost":true,
        "uniquePerHost":true,"hostHighestAbilityBonus":1
    }});
    let relationship = json!({"id":rule["id"],"enhancement":{
        "attachTo":"character","allowNeutralizedHost":true,
        "ambassadorRaceSponsorship":{"discount":2}
    }});
    let quest = json!({"id":rule["id"],"enhancement":{
        "attachTo":"character","hostChosenNonzeroAbilityBonus":2,"hostIntrigueAttackNextTurn":true
    }});
    (*rule == spoo || *rule == relationship || *rule == quest)
        .then(|| crate::card_rules::take_rule_field(rule, "enhancement"))
        .flatten()
}

fn exact_behavior(definition: &Value, ruleset: &str, fields: Value, section: &str) -> bool {
    let Some(id) = definition["behaviorRefsByRuleset"][ruleset].as_str() else {
        return false;
    };
    let Ok(rules) = crate::deck_validation::builtin_rules() else {
        return false;
    };
    let Some(behavior) = rules.resolve_behavior(id) else {
        return false;
    };
    let Some(sections) = behavior.as_object() else {
        return false;
    };
    sections.len() == 2
        && sections.contains_key("id")
        && sections.get(section).is_some_and(|value| value == &fields)
}

fn is_highest_bonus(definition: &Value, ruleset: &str) -> bool {
    character_enhancement_effect(definition, ruleset)
        .is_some_and(|effect| effect["hostHighestAbilityBonus"] == 1)
}

fn is_race_sponsorship(definition: &Value, ruleset: &str) -> bool {
    character_enhancement_effect(definition, ruleset)
        .is_some_and(|effect| effect["ambassadorRaceSponsorship"]["discount"] == 2)
}

fn is_chosen_bonus(definition: &Value, ruleset: &str) -> bool {
    character_enhancement_effect(definition, ruleset)
        .is_some_and(|effect| effect["hostChosenNonzeroAbilityBonus"] == 2)
}

impl ResidentMatch {
    pub(crate) fn prepare_entry_followup(
        &mut self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> EntryFollowup {
        let Some(prompt) = self.entry_followup_prompt(actor, target, sequence, serial) else {
            return if self.entry_choice_settled(target) {
                EntryFollowup::Ready
            } else {
                EntryFollowup::Blocked
            };
        };
        if prompt == Value::Null {
            EntryFollowup::Ready
        } else {
            EntryFollowup::Prompt(prompt)
        }
    }

    /// `Null` means the only legal ability was stored. `None` means the choice
    /// cannot be offered. Any other value is the pending prompt.
    fn entry_followup_prompt(
        &mut self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let card = self.snapshot["instances"].get(target)?;
        if card["ownerSeat"] != actor
            || card["controllerSeat"] != actor
            || card["zone"] != "support"
            || card["entryGeneration"] != 2
            || card["lastEntryMethod"] != "sponsor"
            || card["faceDown"] != false
        {
            return None;
        }
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        if is_keep_ability_character(&definition, ruleset) {
            return self.keep_ability_prompt(actor, target, sequence, serial);
        }
        if is_highest_bonus(&definition, ruleset) {
            return self.highest_ability_prompt(actor, target, sequence, serial);
        }
        if is_chosen_bonus(&definition, ruleset) {
            return self.chosen_bonus_prompt(actor, target, sequence, serial);
        }
        if is_race_sponsorship(&definition, ruleset) {
            return self.race_prompt(actor, target, sequence, serial);
        }
        None
    }

    fn entry_choice_settled(&self, target: &str) -> bool {
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let Some(card) = self.snapshot["instances"].get(target) else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
        else {
            return false;
        };
        if is_keep_ability_character(definition, ruleset) {
            return self.kept_ability(card, definition).is_some();
        }
        if is_highest_bonus(definition, ruleset) || is_chosen_bonus(definition, ruleset) {
            return card["hostAbilitySelection"]["ability"]
                .as_str()
                .is_some_and(|ability| ABILITIES.contains(&ability));
        }
        if is_race_sponsorship(definition, ruleset) {
            return card["chosenSponsorshipRace"].as_str().is_some();
        }
        true
    }

    fn keep_ability_prompt(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let card = self.snapshot["instances"].get(target)?;
        if self
            .kept_ability(
                card,
                self.event_catalog
                    .as_ref()?
                    .get(card["definitionId"].as_str()?)?,
            )
            .is_some()
        {
            return Some(Value::Null);
        }
        self.list_prompt(
            actor,
            target,
            sequence,
            serial,
            "tualakh-ability",
            "Name one ability. The other printed abilities become zero.",
            "is naming an ability.",
            KEPT_ABILITIES
                .iter()
                .map(|ability| json!({"id":ability,"label":ability}))
                .collect(),
        )
    }

    fn highest_ability_prompt(
        &mut self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        if self.snapshot["instances"][target]["hostAbilitySelection"]["ability"].is_string() {
            return Some(Value::Null);
        }
        let host = self.snapshot["instances"][target]["attachedTo"]
            .as_str()?
            .to_owned();
        let tied = self
            .tied_highest(&host)?
            .into_iter()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        match tied.as_slice() {
            [ability] => {
                self.store_ability_selection(target, ability)?;
                Some(Value::Null)
            }
            [] => None,
            abilities => self.list_prompt(
                actor,
                target,
                sequence,
                serial,
                "enhancement-highest-ability",
                "Choose a tied highest ability to enhance.",
                "is choosing an ability.",
                abilities
                    .iter()
                    .map(|ability| json!({"id":ability,"label":ability}))
                    .collect(),
            ),
        }
    }

    fn chosen_bonus_prompt(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        if self.snapshot["instances"][target]["hostAbilitySelection"]["ability"].is_string() {
            return Some(Value::Null);
        }
        let host = self.snapshot["instances"][target]["attachedTo"].as_str()?;
        let choices = self.positive_abilities(host)?;
        if choices.is_empty() {
            return None;
        }
        self.list_prompt(
            actor,
            target,
            sequence,
            serial,
            "enhancement-highest-ability",
            "Choose a nonzero ability to gain +2.",
            "is choosing an enhanced ability.",
            choices
                .iter()
                .map(|ability| json!({"id":ability,"label":ability}))
                .collect(),
        )
    }

    fn race_prompt(&self, actor: &str, target: &str, sequence: u64, serial: u64) -> Option<Value> {
        if self.snapshot["instances"][target]["chosenSponsorshipRace"].is_string() {
            return Some(Value::Null);
        }
        let races = self.foreign_sponsorship_races(actor)?;
        if races.is_empty() {
            return None;
        }
        self.list_prompt(
            actor,
            target,
            sequence,
            serial,
            "sponsorship-race",
            "Choose a foreign race for this ambassador's sponsorship.",
            "is choosing a race.",
            races
                .iter()
                .map(|race| json!({"id":race,"label":race}))
                .collect(),
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn list_prompt(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
        flow: &str,
        prompt: &str,
        activity: &str,
        options: Vec<Value>,
    ) -> Option<Value> {
        let card = self.snapshot["instances"].get(target)?;
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":prompt,
            "publicPrompt":format!("{name} {activity}"),
            "options":options,"min":1,"max":1,
            "resume":{
                "flow":flow,"instanceId":target,"generation":card["entryGeneration"],
                "openResponses":true,"questionSourceId":target,
                "questionSourceIdentity":{
                    "id":target,"definitionId":card["definitionId"],"ownerSeat":actor,
                    "controllerSeat":actor,"zone":"support","public":true,"knownTo":[actor],
                },
            },
            "questionSourceId":target,
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    pub(crate) fn explain_entry_choices(&self, card: &Value, expected: &mut Value) -> bool {
        if !self.explain_kept_ability(card, expected) {
            return false;
        }
        if !self.explain_selected_ability(card, expected) {
            return false;
        }
        if !self.explain_chosen_race(card, expected) {
            return false;
        }
        self.explain_intrigue_exposure(card, expected)
    }

    fn explain_kept_ability(&self, card: &Value, expected: &mut Value) -> bool {
        let Some(delta) = card.get("printedDelta") else {
            return true;
        };
        if delta.as_object().is_some_and(serde_json::Map::is_empty) {
            return true;
        }
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
        else {
            return true;
        };
        if !is_keep_ability_character(definition, ruleset) {
            return true;
        }
        let legal = card["zone"] == "support"
            && card["entryGeneration"] == 2
            && self.kept_ability(card, definition).is_some();
        if legal {
            expected["printedDelta"] = delta.clone();
        }
        legal
    }

    fn explain_selected_ability(&self, card: &Value, expected: &mut Value) -> bool {
        let Some(selection) = card.get("hostAbilitySelection") else {
            return true;
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
        else {
            return false;
        };
        let ability = selection["ability"].as_str();
        let legal = (is_highest_bonus(definition, ruleset) || is_chosen_bonus(definition, ruleset))
            && card["zone"] == "support"
            && ability.is_some_and(|ability| ABILITIES.contains(&ability))
            && selection["hostGeneration"].as_u64().is_some()
            && selection
                .as_object()
                .is_some_and(|fields| fields.len() == 2);
        if legal {
            expected["hostAbilitySelection"] = selection.clone();
        }
        legal
    }

    fn explain_chosen_race(&self, card: &Value, expected: &mut Value) -> bool {
        let Some(race) = card.get("chosenSponsorshipRace") else {
            return true;
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
        else {
            return false;
        };
        let legal = is_race_sponsorship(definition, ruleset)
            && card["zone"] == "support"
            && race.as_str().is_some();
        if legal {
            expected["chosenSponsorshipRace"] = race.clone();
        }
        legal
    }

    fn explain_intrigue_exposure(&self, card: &Value, expected: &mut Value) -> bool {
        let Some(turn) = card.get("intrigueExposureTurn") else {
            return true;
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
        else {
            return false;
        };
        let legal = is_chosen_bonus(definition, ruleset)
            && card["zone"] == "support"
            && turn.as_u64().is_some();
        if legal {
            expected["intrigueExposureTurn"] = turn.clone();
        }
        legal
    }

    pub(crate) fn submit_entry_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board().filter(|_| args.is_object()) else {
            return Ok(Admission::NeedsGameplay);
        };
        if self.snapshot["pending"]["resume"]["flow"] == "exposed-attack" {
            return self.submit_exposed_attack(actor, command_id, args, &board);
        }
        let Some((target, action)) = self.validated_entry_prompt(&board) else {
            return Ok(Admission::NeedsGameplay);
        };
        let pending = &self.snapshot["pending"];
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
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [option] = answers else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !pending["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|entry| &entry["id"] == option))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let Some(choice) = option.as_str().map(str::to_owned) else {
            return Ok(Admission::NeedsGameplay);
        };
        let flow = pending["resume"]["flow"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let target = target.to_owned();
        let action = action.clone();
        let backup = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        if !self.apply_entry_choice(&flow, &target, &choice) {
            self.snapshot = backup;
            return Ok(Admission::NeedsGameplay);
        }
        let sequence = self.next_event_sequence()?;
        if flow == "tualakh-ability" {
            let Some(name) = self.event_catalog.as_deref().and_then(|catalog| {
                let id = self.snapshot["instances"][&target]["definitionId"].as_str()?;
                catalog.get(id)?["name"].as_str().map(str::to_owned)
            }) else {
                self.snapshot = backup;
                return Ok(Admission::NeedsGameplay);
            };
            self.append_public_event(
                actor,
                format!("{name} keeps printed {choice}; other abilities become zero."),
                sequence,
            );
        }
        let progress = self.advance_sponsorship_responses(
            board.cursor,
            0,
            sequence,
            board.serial,
            actor,
            Some(&action),
        );
        if !matches!(progress, Ok(true)) {
            self.snapshot = backup;
            return progress.map(|_| Admission::NeedsGameplay);
        }
        let version = self.next_version()?;
        Ok(self.complete_success(command_id, version))
    }

    fn apply_entry_choice(&mut self, flow: &str, target: &str, choice: &str) -> bool {
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let Some(definition_id) = self.snapshot["instances"]
            .get(target)
            .and_then(|card| card["definitionId"].as_str())
            .map(str::to_owned)
        else {
            return false;
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(&definition_id))
            .cloned()
        else {
            return false;
        };
        match flow {
            "tualakh-ability" if is_keep_ability_character(&definition, &ruleset) => self
                .zero_other_abilities(target, &definition, choice)
                .is_some(),
            "enhancement-highest-ability"
                if is_highest_bonus(&definition, &ruleset)
                    || is_chosen_bonus(&definition, &ruleset) =>
            {
                let quest = is_chosen_bonus(&definition, &ruleset);
                let host = self.snapshot["instances"][target]["attachedTo"]
                    .as_str()
                    .map(str::to_owned);
                let legal = if quest {
                    host.as_deref()
                        .and_then(|host| self.positive_abilities(host))
                        .is_some_and(|abilities| abilities.contains(&choice))
                } else {
                    host.as_deref()
                        .and_then(|host| self.tied_highest(host))
                        .is_some_and(|abilities| abilities.contains(&choice))
                };
                if !legal || self.store_ability_selection(target, choice).is_none() {
                    return false;
                }
                if quest {
                    let Some(turn) = self.snapshot["turn"]
                        .as_u64()
                        .and_then(|turn| turn.checked_add(1))
                    else {
                        return false;
                    };
                    self.snapshot["instances"][target]["intrigueExposureTurn"] = turn.into();
                }
                true
            }
            "sponsorship-race" if is_race_sponsorship(&definition, &ruleset) => self
                .foreign_sponsorship_races(
                    self.snapshot["instances"][target]["controllerSeat"]
                        .as_str()
                        .unwrap_or_default(),
                )
                .is_some_and(|races| races.iter().any(|race| race == choice))
                .then(|| {
                    self.snapshot["instances"][target]["chosenSponsorshipRace"] = choice.into();
                })
                .is_some(),
            _ => false,
        }
    }

    fn validated_entry_prompt(
        &self,
        board: &crate::resident_basic_action::ActionBoard,
    ) -> Option<(&str, &Value)> {
        let pending = &self.snapshot["pending"];
        let target = pending["resume"]["instanceId"].as_str()?;
        if pending["resume"]["generation"] != self.snapshot["instances"][target]["entryGeneration"]
        {
            return None;
        }
        let action = self.snapshot["nativeCharacterActions"].as_array()?.last()?;
        let entry = self.snapshot["ongoingSponsorships"].as_array()?.last()?;
        let sponsor = self.snapshot["actionOpportunitySeat"].as_str()?;
        let decision_serial = board.serial.checked_sub(1)?;
        let record_sequence = entry["sequence"].as_u64()?;
        let rotation =
            self.snapshot["instances"][action["id"].as_str()?]["rotationSequence"].as_u64()?;
        if action["actor"] != sponsor
            || action["kind"] != "sponsor"
            || entry["actor"] != sponsor
            || entry["targetId"] != target
            || (record_sequence.checked_add(1)? != board.sequence
                && record_sequence.checked_add(2)? != board.sequence)
            || (rotation.checked_add(2)? != decision_serial
                && rotation.checked_add(3)? != decision_serial)
            || self.entry_followup_prompt_readonly(
                sponsor,
                target,
                board.sequence,
                decision_serial,
            )? != *pending
        {
            return None;
        }
        Some((target, action))
    }

    fn entry_followup_prompt_readonly(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(self.snapshot["instances"][target]["definitionId"].as_str()?)?;
        if is_keep_ability_character(definition, ruleset) {
            let prompt = self.keep_ability_prompt(actor, target, sequence, serial)?;
            return (prompt != Value::Null).then_some(prompt);
        }
        if is_highest_bonus(definition, ruleset) {
            let host = self.snapshot["instances"][target]["attachedTo"].as_str()?;
            let tied = self.tied_highest(host)?;
            if tied.len() <= 1 {
                return None;
            }
            return self.list_prompt(
                actor,
                target,
                sequence,
                serial,
                "enhancement-highest-ability",
                "Choose a tied highest ability to enhance.",
                "is choosing an ability.",
                tied.iter()
                    .map(|ability| json!({"id":ability,"label":ability}))
                    .collect(),
            );
        }
        if is_chosen_bonus(definition, ruleset) {
            return self.chosen_bonus_prompt(actor, target, sequence, serial);
        }
        if is_race_sponsorship(definition, ruleset) {
            return self.race_prompt(actor, target, sequence, serial);
        }
        None
    }

    pub(crate) fn attached_ability_bonus(&self, host: &str, ability: &str) -> Option<i64> {
        self.ability_bonus_before(host, ability, None)
    }

    pub(crate) fn ability_bonus_before(
        &self,
        host: &str,
        ability: &str,
        cutoff: Option<u64>,
    ) -> Option<i64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let mut bonus = 0i64;
        for card in self.snapshot["instances"].as_object()?.values() {
            if card["attachedTo"] != host
                || card["zone"] != "support"
                || card["neutralized"] == true
            {
                continue;
            }
            if card["hostAbilitySelection"]["ability"] != ability {
                continue;
            }
            let Some(definition) = self
                .event_catalog
                .as_ref()
                .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
            else {
                continue;
            };
            let amount = if is_highest_bonus(definition, ruleset) {
                1
            } else if is_chosen_bonus(definition, ruleset) {
                2
            } else {
                continue;
            };
            if let Some(cutoff) = cutoff {
                let attached_at = self.snapshot["ongoingSponsorships"]
                    .as_array()?
                    .iter()
                    .find(|record| record["targetId"] == card["id"])
                    .and_then(|record| record["sequence"].as_u64())?
                    .checked_add(2)?;
                if attached_at >= cutoff {
                    continue;
                }
            }
            let host_generation = self.snapshot["instances"][host]["entryGeneration"].as_u64()?;
            if card["hostAbilitySelection"]["hostGeneration"].as_u64() != Some(host_generation) {
                continue;
            }
            bonus = bonus.checked_add(amount)?;
        }
        Some(bonus)
    }

    pub(crate) fn relationship_discount(
        &self,
        actor: &str,
        ambassador: &str,
        sponsor: &str,
        definition: &Value,
    ) -> Option<i64> {
        let printed_discount = self.printed_sponsor_discount(actor, definition)?;
        if definition["primaryType"] != "character" {
            return Some(printed_discount);
        }
        let Some(race) = definition["printedRace"].as_str() else {
            return Some(printed_discount);
        };
        if sponsor != ambassador {
            return Some(printed_discount);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let granted = self.snapshot["instances"]
            .as_object()?
            .values()
            .any(|card| {
                card["attachedTo"] == ambassador
                    && card["controllerSeat"] == actor
                    && card["zone"] == "support"
                    && card["chosenSponsorshipRace"] == race
                    && self
                        .event_catalog
                        .as_ref()
                        .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
                        .is_some_and(|definition| is_race_sponsorship(definition, ruleset))
            });
        Some(printed_discount + if granted { 2 } else { 0 })
    }

    pub(crate) fn intrigue_exposed(&self, target: &str) -> bool {
        let Some(turn) = self.snapshot["turn"].as_u64() else {
            return false;
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        self.snapshot["instances"]
            .as_object()
            .into_iter()
            .flatten()
            .any(|(_, card)| {
                card["attachedTo"] == target
                    && card["zone"] == "support"
                    && card["neutralized"] != true
                    && card["intrigueExposureTurn"].as_u64() == Some(turn)
                    && self
                        .event_catalog
                        .as_ref()
                        .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
                        .is_some_and(|definition| is_chosen_bonus(definition, ruleset))
            })
    }

    pub(crate) fn exposed_attack_prompt(
        &self,
        actor: &str,
        option: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let mut parts = option.split(':');
        let [
            Some("attack"),
            Some(source),
            Some(target),
            Some(conflict_id),
            None,
        ] = [
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
        ]
        else {
            return None;
        };
        if !self.intrigue_exposed(target) {
            return None;
        }
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|entry| entry["id"] == conflict_id && entry["status"] == "initiated")?;
        let ability = conflict["type"].as_str()?;
        if !matches!(ability, "diplomacy" | "intrigue" | "psi" | "leadership")
            || ability == "intrigue"
        {
            return None;
        }
        let attacker = self.snapshot["instances"].get(source)?;
        if attacker["controllerSeat"] != actor {
            return None;
        }
        let definition = self
            .event_catalog
            .as_ref()?
            .get(attacker["definitionId"].as_str()?)?;
        if definition["primaryType"] != "character" {
            return None;
        }
        let turn = conflict["declaredTurn"].as_u64()?;
        let native = self.basic_conflict_strength(attacker, definition, ability, turn)?;
        let intrigue = self.basic_conflict_strength(attacker, definition, "intrigue", turn)?;
        if native <= 0 || intrigue <= 0 {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose the ability used for this attack.",
            "publicPrompt":format!("{name} is choosing an attack ability."),
            "options":[
                {"id":format!("{option}:{ability}"),"label":ability},
                {"id":format!("{option}:intrigue"),"label":"intrigue"},
            ],
            "min":1,"max":1,
            "resume":{"flow":"exposed-attack","action":option,"questionSourceId":source},
            "questionSourceId":source,
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn submit_exposed_attack(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        board: &crate::resident_basic_action::ActionBoard,
    ) -> Result<Admission, KernelError> {
        let pending = &self.snapshot["pending"];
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
        let answers = match &args["optionIds"] {
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [option] = answers else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let Some(action) = pending["resume"]["action"].as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        let decision_serial = board
            .serial
            .checked_sub(1)
            .ok_or(KernelError::InvalidSnapshot("serial"))?;
        let Some(expected) =
            self.exposed_attack_prompt(actor, action, board.sequence, decision_serial)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        if expected != *pending
            || !expected["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|entry| &entry["id"] == option))
        {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(selected) = option.as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        let selected = selected.to_owned();
        self.finish_basic_attack(board, actor, command_id, args, &selected)
    }

    pub(crate) fn typed_participation_prompt(
        &self,
        actor: &str,
        action: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let (role, rest) = action.split_once(':')?;
        if !matches!(role, "support" | "oppose") {
            return None;
        }
        let (source, conflict_id) = rest.split_once(':')?;
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|entry| entry["id"] == conflict_id && entry["status"] == "initiated")?;
        let fallback = conflict["type"].as_str()?;
        if !matches!(fallback, "diplomacy" | "intrigue" | "psi" | "leadership") {
            return None;
        }
        let card = self.snapshot["instances"].get(source)?;
        if card["controllerSeat"] != actor
            || !self.basic_card_can_commit(source, card, conflict["commitments"].as_array()?)
        {
            return None;
        }
        let definition = self.basic_conflict_character(source, card)?;
        let turn = conflict["declaredTurn"].as_u64()?;
        if self.basic_conflict_strength(card, definition, fallback, turn)? > 0 {
            return None;
        }
        let mut abilities = Vec::new();
        let alternates = conflict["alternateParticipationAbilities"]
            .as_array()
            .into_iter()
            .flatten()
            .chain(
                (role == "oppose")
                    .then(|| conflict["alternateOppositionAbilities"].as_array())
                    .flatten()
                    .into_iter()
                    .flatten(),
            );
        for ability in alternates.filter_map(Value::as_str) {
            if !matches!(ability, "diplomacy" | "intrigue" | "psi" | "leadership")
                || abilities.contains(&ability)
            {
                continue;
            }
            if self.basic_conflict_strength(card, definition, ability, turn)? > 0 {
                abilities.push(ability);
            }
        }
        if abilities.len() <= 1 {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let generation = card["entryGeneration"].as_u64()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose the ability used in this conflict.",
            "publicPrompt":format!("{name} is choosing a participation ability."),
            "options":abilities.iter().map(|ability| json!({"id":format!("{ability}:{ability}:full"),"label":ability})).collect::<Vec<_>>(),
            "min":1,"max":1,
            "resume":{"flow":"participation-ability","instanceId":source,"generation":generation,"action":action},
            "questionSourceId":source,
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn kept_ability(&self, card: &Value, definition: &Value) -> Option<&str> {
        let deltas = card["printedDelta"].as_object()?;
        if deltas.len() != 3 {
            return None;
        }
        let mut kept = None;
        for ability in &KEPT_ABILITIES {
            let printed = definition["printedAbilities"][ability]
                .as_i64()
                .unwrap_or(0);
            let delta = deltas.get(*ability)?.as_i64()?;
            if delta == 0 {
                if kept.is_some() {
                    return None;
                }
                kept = Some(*ability);
            } else if delta != printed.checked_neg()? {
                return None;
            }
        }
        kept
    }

    fn zero_other_abilities(&mut self, target: &str, definition: &Value, keep: &str) -> Option<()> {
        if !KEPT_ABILITIES.contains(&keep) {
            return None;
        }
        let mut deltas = serde_json::Map::new();
        for ability in &KEPT_ABILITIES {
            let printed = definition["printedAbilities"][ability]
                .as_i64()
                .unwrap_or(0);
            let delta = if *ability == keep {
                0
            } else {
                printed.checked_neg()?
            };
            deltas.insert((*ability).to_owned(), delta.into());
        }
        self.snapshot["instances"][target]["printedDelta"] = Value::Object(deltas);
        Some(())
    }

    fn store_ability_selection(&mut self, target: &str, ability: &str) -> Option<()> {
        if !ABILITIES.contains(&ability) {
            return None;
        }
        let host = self.snapshot["instances"][target]["attachedTo"].as_str()?;
        let generation = self.snapshot["instances"][host]["entryGeneration"].as_u64()?;
        self.snapshot["instances"][target]["hostAbilitySelection"] =
            json!({"ability":ability,"hostGeneration":generation});
        Some(())
    }

    fn tied_highest(&self, host: &str) -> Option<Vec<&str>> {
        let card = self.snapshot["instances"].get(host)?;
        let definition = self.basic_conflict_character(host, card).or_else(|| {
            self.event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)
        })?;
        let turn = self.snapshot["turn"].as_u64()?;
        let mut best = i64::MIN;
        let mut tied = Vec::new();
        for ability in ["diplomacy", "intrigue", "psi", "leadership"] {
            let strength = self.basic_conflict_strength(card, definition, ability, turn)?;
            if ability == "psi" && strength <= 0 {
                continue;
            }
            if strength > best {
                best = strength;
                tied.clear();
                tied.push(ability);
            } else if strength == best {
                tied.push(ability);
            }
        }
        Some(tied)
    }

    fn positive_abilities(&self, host: &str) -> Option<Vec<&str>> {
        let card = self.snapshot["instances"].get(host)?;
        let definition = self.basic_conflict_character(host, card).or_else(|| {
            self.event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)
        })?;
        let turn = self.snapshot["turn"].as_u64()?;
        let mut abilities = Vec::new();
        for ability in ABILITIES {
            if self.basic_conflict_strength(card, definition, ability, turn)? > 0 {
                abilities.push(ability);
            }
        }
        Some(abilities)
    }

    fn foreign_sponsorship_races(&self, actor: &str) -> Option<Vec<String>> {
        let own = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["race"]
            .as_str()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let taken: BTreeSet<&str> = self.snapshot["instances"]
            .as_object()?
            .values()
            .filter(|card| {
                card["controllerSeat"] == actor
                    && card["zone"] == "support"
                    && self
                        .event_catalog
                        .as_ref()
                        .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
                        .is_some_and(|definition| is_race_sponsorship(definition, ruleset))
            })
            .filter_map(|card| card["chosenSponsorshipRace"].as_str())
            .collect();
        let mut races = BTreeSet::new();
        for definition in self.event_catalog.as_deref()?.values() {
            let Some(race) = definition["printedRace"].as_str() else {
                continue;
            };
            if race != "Neutral" && race != own && !taken.contains(race) {
                races.insert(race.to_owned());
            }
        }
        Some(races.into_iter().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn character(name: &str, behavior: &str) -> Value {
        json!({
            "id":"owner:1569","name":name,"primaryType":"character","subtypes":[],
            "printedRace":"Non-Aligned","startingAmbassador":false,
            "printedCost":6,"printedAbilities":{"diplomacy":3,"intrigue":2,"leadership":3},
            "printedMarks":{},"marksGranted":{},"boldTraits":["Llort."],
            "identityClass":"limited","undefinedInfluenceCost":false,
            "behaviorRefsByRuleset":{"published-original-v1":behavior},
        })
    }

    fn enhancement(name: &str, behavior: &str) -> Value {
        json!({
            "name":name,"primaryType":"enhancement","subtypes":["Character"],
            "printedRace":null,"printedCost":4,"printedMarks":{},"marksGranted":{},
            "boldTraits":[],"identityClass":"multiple","undefinedInfluenceCost":false,
            "behaviorRefsByRuleset":{"published-original-v1":behavior},
        })
    }

    #[test]
    fn tualakh_is_priced_and_names_one_ability() -> Result<(), KernelError> {
        let definition = character("Tualakh Vit'lokh", "character.tualakh-vitlokh");
        assert!(is_keep_ability_character(
            &definition,
            "published-original-v1"
        ));
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Centauri"),
            ),
            Some(6)
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,"turn":1,
            "factions":[{"seatId":"a","displayName":"Abbai","race":"Abbai"}],
            "instances":{"card":{
                "id":"card","definitionId":"owner:1569","ownerSeat":"a","controllerSeat":"a",
                "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","faceDown":false,
                "printedDelta":{},"continuous":[],"normalDamage":0,"neutralized":false
            }}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("owner:1569".into(), definition);
        table.event_catalog = Some(catalog.into());
        let prompt = table
            .keep_ability_prompt("a", "card", 4, 9)
            .ok_or(KernelError::InvalidSnapshot("tualakh prompt"))?;
        assert_eq!(prompt["resume"]["flow"], "tualakh-ability");
        let definition = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["owner:1569"]
            .clone();
        assert!(
            table
                .zero_other_abilities("card", &definition, "intrigue")
                .is_some()
        );
        let card = table.snapshot["instances"]["card"].clone();
        assert_eq!(card["printedDelta"]["intrigue"], 0);
        assert_eq!(card["printedDelta"]["diplomacy"], -3);
        assert_eq!(card["printedDelta"]["leadership"], -3);
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["owner:1569"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&card, &scored, "diplomacy", 1),
            Some(0)
        );
        let mut expected = json!({});
        assert!(table.explain_entry_choices(&card, &mut expected));
        assert_eq!(expected["printedDelta"]["intrigue"], 0);
        Ok(())
    }

    #[test]
    fn spoo_stores_the_only_highest_ability_and_asks_when_tied() -> Result<(), KernelError> {
        let definition = enhancement("Spoo", "enhancement.spoo");
        assert!(character_enhancement_effect(&definition, "published-original-v1").is_some());
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,"turn":1,
            "factions":[{"seatId":"a","displayName":"Abbai"}],
            "instances":{
                "host":{"id":"host","definitionId":"host","ownerSeat":"a","controllerSeat":"a",
                    "zone":"innerCircle","entryGeneration":2,"faceDown":false,"continuous":[],
                    "normalDamage":0,"neutralized":false},
                "spoo":{"id":"spoo","definitionId":"spoo","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","faceDown":false,
                    "attachedTo":"host","continuous":[],"normalDamage":0,"neutralized":false}
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert(
            "host".into(),
            json!({"name":"Host","primaryType":"character","printedAbilities":{"diplomacy":4,"intrigue":4,"psi":0,"leadership":1}}),
        );
        catalog.insert("spoo".into(), definition);
        table.event_catalog = Some(catalog.into());
        let followup = table.prepare_entry_followup("a", "spoo", 3, 8);
        let EntryFollowup::Prompt(prompt) = followup else {
            return Err(KernelError::InvalidSnapshot("spoo prompt"));
        };
        assert_eq!(prompt["resume"]["flow"], "enhancement-highest-ability");
        assert_eq!(prompt["options"].as_array().map(Vec::len), Some(2));
        assert!(table.store_ability_selection("spoo", "diplomacy").is_some());
        assert_eq!(table.attached_ability_bonus("host", "diplomacy"), Some(1));
        let host = table.snapshot["instances"]["host"].clone();
        let host_definition = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["host"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&host, &host_definition, "diplomacy", 1),
            Some(5)
        );
        Ok(())
    }

    #[test]
    fn working_relationship_discounts_the_named_race() -> Result<(), KernelError> {
        let definition = enhancement("Working Relationship", "enhancement.working-relationship");
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,"turn":1,
            "factions":[{"seatId":"a","displayName":"Abbai","race":"Abbai","ambassadorInstanceId":"ambassador"}],
            "instances":{
                "ambassador":{"id":"ambassador","definitionId":"ambassador","controllerSeat":"a","zone":"innerCircle"},
                "relationship":{"id":"relationship","definitionId":"relationship","ownerSeat":"a",
                    "controllerSeat":"a","zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                    "faceDown":false,"attachedTo":"ambassador","chosenSponsorshipRace":"Narn"}
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("relationship".into(), definition);
        catalog.insert(
            "narn".into(),
            json!({"name":"Na'Kal","primaryType":"character","printedRace":"Narn","printedCost":8}),
        );
        catalog.insert(
            "minbari".into(),
            json!({"name":"Lennier","primaryType":"character","printedRace":"Minbari"}),
        );
        table.event_catalog = Some(catalog.into());
        let narn = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["narn"]
            .clone();
        assert_eq!(
            table.relationship_discount("a", "ambassador", "ambassador", &narn),
            Some(2)
        );
        assert_eq!(
            table.relationship_discount(
                "a",
                "ambassador",
                "other",
                &json!({"primaryType":"character","printedRace":"Narn"})
            ),
            Some(0)
        );
        let races = table
            .foreign_sponsorship_races("a")
            .ok_or(KernelError::InvalidSnapshot("races"))?;
        assert_eq!(races, vec!["Minbari".to_owned()]);
        Ok(())
    }

    #[test]
    fn personal_quest_offers_nonzero_abilities_and_exposes_intrigue() -> Result<(), KernelError> {
        let definition = enhancement("Personal Quest", "enhancement.personal-quest");
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,"turn":2,
            "factions":[{"seatId":"a","displayName":"Abbai"}],
            "instances":{
                "host":{"id":"host","definitionId":"host","controllerSeat":"a","zone":"support",
                    "entryGeneration":2,"continuous":[],"normalDamage":0,"neutralized":false,"faceDown":false},
                "quest":{"id":"quest","definitionId":"quest","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","faceDown":false,
                    "attachedTo":"host","continuous":[],"normalDamage":0,"neutralized":false}
            },
            "conflicts":[{"id":"c","status":"initiated","type":"diplomacy","declaredTurn":3}]
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("quest".into(), definition);
        catalog.insert(
            "host".into(),
            json!({"name":"Host","primaryType":"character","printedAbilities":{"diplomacy":1,"intrigue":4,"leadership":2,"military":0,"psi":0}}),
        );
        catalog.insert(
            "attacker".into(),
            json!({"name":"Attacker","primaryType":"character","printedAbilities":{"diplomacy":3,"intrigue":2,"leadership":0,"military":0,"psi":0}}),
        );
        table.event_catalog = Some(catalog.into());
        table.snapshot["instances"]["attacker"] = json!({
            "id":"attacker","definitionId":"attacker","controllerSeat":"a","zone":"innerCircle",
            "continuous":[],"normalDamage":0,"neutralized":false,"faceDown":false,"entryGeneration":2
        });
        let prompt = table
            .chosen_bonus_prompt("a", "quest", 6, 4)
            .ok_or(KernelError::InvalidSnapshot("quest prompt"))?;
        assert_eq!(prompt["resume"]["flow"], "enhancement-highest-ability");
        assert_eq!(prompt["options"].as_array().map(Vec::len), Some(3));
        assert!(
            table
                .store_ability_selection("quest", "leadership")
                .is_some()
        );
        table.snapshot["instances"]["quest"]["intrigueExposureTurn"] = 3.into();
        assert_eq!(table.attached_ability_bonus("host", "leadership"), Some(2));
        assert!(table.intrigue_exposed("host") == false);
        table.snapshot["turn"] = 3.into();
        assert!(table.intrigue_exposed("host"));
        let attack = table
            .exposed_attack_prompt("a", "attack:attacker:host:c", 8, 12)
            .ok_or(KernelError::InvalidSnapshot("attack prompt"))?;
        assert_eq!(attack["resume"]["flow"], "exposed-attack");
        assert_eq!(attack["options"].as_array().map(Vec::len), Some(2));
        Ok(())
    }

    #[test]
    fn typed_participation_asks_when_several_alternates_are_positive() -> Result<(), KernelError> {
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,"turn":1,
            "factions":[{"seatId":"a","displayName":"Abbai","race":"Abbai"}],
            "conflicts":[{"id":"c","status":"initiated","type":"psi","declaredTurn":1,"commitments":[],
                "alternateParticipationAbilities":["diplomacy","intrigue"],"alternateOppositionAbilities":[]}],
            "sourceActions":[],
            "ongoingSponsorships":[{"actor":"a","targetId":"card","generation":2,"definitionId":"card","sequence":1,"paid":1}],
            "instances":{"card":{
                "id":"card","definitionId":"card","controllerSeat":"a","ownerSeat":"a",
                "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","sponsoredAtTurn":1,
                "sponsoredBySeat":"a","rotated":false,"neutralized":false,"severeDamage":0,
                "faceDown":false,"continuous":[],"normalDamage":0
            }}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert(
            "card".into(),
            json!({"name":"Aide","primaryType":"character","subtypes":[],"printedRace":"Abbai",
                "printedCost":1,"printedAbilities":{"psi":0,"diplomacy":2,"intrigue":3,"leadership":0,"military":0},
                "printedMarks":{},"marksGranted":{},"boldTraits":[],"identityClass":"multiple",
                "undefinedInfluenceCost":false,"startingAmbassador":false,
                "behaviorRefsByRuleset":{"published-original-v1":null}}),
        );
        table.event_catalog = Some(catalog.into());
        let prompt = table
            .typed_participation_prompt("a", "support:card:c", 2, 5)
            .ok_or(KernelError::InvalidSnapshot("participation prompt"))?;
        assert_eq!(prompt["resume"]["flow"], "participation-ability");
        assert_eq!(
            prompt["options"].as_array().map(|options| options
                .iter()
                .filter_map(|option| option["id"].as_str())
                .collect::<Vec<_>>()),
            Some(vec!["diplomacy:diplomacy:full", "intrigue:intrigue:full"])
        );
        table.snapshot["instances"]["card"]["continuous"] = json!([{"ability":"psi","amount":4}]);
        assert!(
            table
                .typed_participation_prompt("a", "support:card:c", 2, 5)
                .is_none()
        );
        Ok(())
    }
}
