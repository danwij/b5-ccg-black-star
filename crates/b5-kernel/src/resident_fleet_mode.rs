use crate::{Admission, KernelError, ResidentMatch};
use serde_json::{Value, json};

const MODES: [&str; 3] = ["pre-attack", "leadership", "opposition"];

pub(crate) fn is_sponsor_mode_fleet(definition: &Value, ruleset: &str) -> bool {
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
    sections.keys().all(|key| key == "id" || key == "fleet")
        && sections.get("fleet").is_some_and(|fleet| {
            fleet.as_object().is_some_and(|fields| {
                fields.len() == 1 && fields.get("sponsorModeChoice") == Some(&Value::Bool(true))
            })
        })
}

impl ResidentMatch {
    pub(crate) fn fleet_mode_prompt(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let card = self.snapshot["instances"].get(target)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        if !is_sponsor_mode_fleet(definition, ruleset)
            || card["ownerSeat"] != actor
            || card["controllerSeat"] != actor
            || card["zone"] != "support"
            || card["entryGeneration"] != 2
            || card["lastEntryMethod"] != "sponsor"
            || card.get("fleetMode").is_some()
            || card["faceDown"] != false
        {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose the ability for this sponsored fleet.",
            "publicPrompt":format!("{name} is choosing a fleet ability."),
            "options":[
                {"id":"pre-attack","label":"Before attacks: 1 damage"},
                {"id":"leadership","label":"Leaders: +2 Leadership"},
                {"id":"opposition","label":"Opposing you: +4 at resolution"},
            ],
            "min":1,"max":1,
            "resume":{
                "flow":"fleet-mode","instanceId":target,
                "generation":card["entryGeneration"],"openResponses":true,
                "questionSourceId":target,
                "questionSourceIdentity":{
                    "id":target,"definitionId":card["definitionId"],"ownerSeat":actor,
                    "controllerSeat":actor,"zone":"support","public":true,"knownTo":[actor],
                },
            },
            "questionSourceId":target,
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    pub(crate) fn explain_fleet_mode(&self, card: &Value, expected: &mut Value) -> bool {
        let Some(mode) = card.get("fleetMode") else {
            return true;
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return false;
        };
        let legal = mode.as_str().is_some_and(|mode| MODES.contains(&mode))
            && card["zone"] == "support"
            && card["entryGeneration"] == 2
            && self
                .event_catalog
                .as_ref()
                .and_then(|catalog| catalog.get(card["definitionId"].as_str()?))
                .is_some_and(|definition| is_sponsor_mode_fleet(definition, ruleset));
        if legal {
            expected["fleetMode"] = mode.clone();
        }
        legal
    }

    pub(crate) fn submit_fleet_mode(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board().filter(|_| args.is_object()) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some((target, action)) = self.validated_fleet_mode_prompt(&board) else {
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
        let Some(mode) = option
            .as_str()
            .filter(|mode| MODES.contains(mode))
            .map(str::to_owned)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let target = target.to_owned();
        let action = action.clone();
        let Some(fleet_name) = self.event_catalog.as_deref().and_then(|catalog| {
            let definition_id = self.snapshot["instances"][&target]["definitionId"].as_str()?;
            catalog.get(definition_id)?["name"]
                .as_str()
                .map(str::to_owned)
        }) else {
            return Ok(Admission::NeedsGameplay);
        };
        let message = format!("{fleet_name} selects {mode}.");
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let backup = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["instances"][&target]["fleetMode"] = mode.into();
        self.append_public_event(actor, message, sequence);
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
        Ok(self.complete_success(command_id, version))
    }

    fn validated_fleet_mode_prompt(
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
        let name = self.snapshot["factions"][board.seat]["displayName"].as_str()?;
        let fleet = self
            .event_catalog
            .as_ref()?
            .get(self.snapshot["instances"][target]["definitionId"].as_str()?)?["name"]
            .as_str()?;
        let message = format!("{name} sponsors {fleet}.");
        let decision_serial = board.serial.checked_sub(1)?;
        if action["actor"] != sponsor
            || action["kind"] != "sponsor"
            || entry["actor"] != sponsor
            || entry["targetId"] != target
            || entry["sequence"].as_u64()?.checked_add(1)? != board.sequence
            || self.snapshot["instances"][action["id"].as_str()?]["rotationSequence"]
                .as_u64()?
                .checked_add(2)?
                != decision_serial
            || !self.snapshot["events"].as_array()?.iter().any(|event| {
                event["sequence"] == board.sequence
                    && event["type"] == "public"
                    && event["summary"] == message
                    && event["data"]["commandActorSeatId"] == sponsor
            })
            || self.fleet_mode_prompt(sponsor, target, board.sequence, decision_serial)? != *pending
        {
            return None;
        }
        Some((target, action))
    }

    fn combined_fleet<'a>(&'a self, id: &str) -> Option<&'a Value> {
        let card = self.snapshot["instances"].get(id)?;
        if card["textBlank"] == true
            || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return None;
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        is_sponsor_mode_fleet(definition, ruleset).then_some(card)
    }

    pub(crate) fn combined_leadership_bonus(&self, fleet: &str) -> i64 {
        if self
            .combined_fleet(fleet)
            .is_some_and(|card| card["fleetMode"] == "leadership")
        {
            2
        } else {
            0
        }
    }

    pub(crate) fn combined_opposition_bonus(&self, fleet: &str, conflict: &Value) -> i64 {
        let Some(card) = self.combined_fleet(fleet) else {
            return 0;
        };
        if card["fleetMode"] != "opposition" {
            return 0;
        }
        let controller = card["controllerSeat"].as_str().unwrap_or("");
        let named = conflict["targetFactionSeat"] == controller;
        let hosted = conflict["targetCardId"]
            .as_str()
            .or_else(|| conflict["targetLocationId"].as_str())
            .is_some_and(|id| {
                self.snapshot["instances"]
                    .get(id)
                    .is_some_and(|target| target["controllerSeat"] == controller)
            });
        if named || hosted { 4 } else { 0 }
    }

    pub(crate) fn combined_prelude(&self, fleet: &str, opponent_type: &str) -> u64 {
        if opponent_type != "fleet" {
            return 0;
        }
        if self
            .combined_fleet(fleet)
            .is_some_and(|card| card["fleetMode"] == "pre-attack")
        {
            1
        } else {
            0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn combined() -> Value {
        json!({
            "name":"Combined Fleet","primaryType":"fleet","subtypes":[],
            "printedRace":"Non-Aligned","startingAmbassador":false,"raceRestricted":true,
            "printedCost":9,"printedMarks":{},"marksGranted":{},"boldTraits":[],
            "identityClass":"multiple","undefinedInfluenceCost":false,
            "behaviorRefsByRuleset":{"published-original-v1":"fleet.combined"},
        })
    }

    #[test]
    fn combined_fleet_has_a_priced_mode_choice() {
        let definition = combined();
        assert!(is_sponsor_mode_fleet(&definition, "published-original-v1"));
        assert!(!is_sponsor_mode_fleet(
            &json!({"behaviorRefsByRuleset":{"published-original-v1":"fleet.supply-convoy"}}),
            "published-original-v1"
        ));
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Centauri"),
            ),
            Some(9)
        );
    }

    #[test]
    fn fleet_mode_prompt_offers_the_three_printed_abilities() -> Result<(), KernelError> {
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "receipts":{},"pending":null,
            "factions":[{"seatId":"centauri","displayName":"Centauri"}],
            "instances":{"fleet":{
                "definitionId":"owner:248","ownerSeat":"centauri","controllerSeat":"centauri",
                "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","faceDown":false
            }}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("owner:248".into(), combined());
        table.event_catalog = Some(catalog.into());
        let prompt = table
            .fleet_mode_prompt("centauri", "fleet", 8, 40)
            .ok_or(KernelError::InvalidSnapshot("fleet prompt"))?;
        assert_eq!(prompt["resume"]["flow"], "fleet-mode");
        assert_eq!(prompt["resume"]["openResponses"], true);
        assert_eq!(
            prompt["options"].as_array().map(|options| options
                .iter()
                .filter_map(|option| option["id"].as_str())
                .collect::<Vec<_>>()),
            Some(MODES.to_vec())
        );
        table.snapshot["instances"]["fleet"]["fleetMode"] = "leadership".into();
        assert!(
            table
                .fleet_mode_prompt("centauri", "fleet", 8, 40)
                .is_none()
        );
        let chosen = table.snapshot["instances"]["fleet"].clone();
        let mut expected = json!({});
        assert!(table.explain_fleet_mode(&chosen, &mut expected));
        assert_eq!(expected["fleetMode"], "leadership");
        let mut rejected = chosen;
        rejected["fleetMode"] = "later".into();
        assert!(!table.explain_fleet_mode(&rejected, &mut json!({})));
        Ok(())
    }

    fn fleet_definition() -> Value {
        let mut definition = combined();
        definition["printedAbilities"] =
            json!({"military":6,"diplomacy":0,"intrigue":0,"psi":0,"leadership":0});
        definition
    }

    fn sponsored_fleet(id: &str, seat: &str, mode: &str) -> Value {
        json!({
            "id":id,"definitionId":"owner:248","ownerSeat":seat,"controllerSeat":seat,
            "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor","faceDown":false,
            "sponsoredBySeat":seat,"sponsoredAtTurn":1,"neutralized":false,"normalDamage":0,
            "severeDamage":0,"fleetMode":mode,"textBlank":false,"printedDelta":{},"continuous":[]
        })
    }

    #[test]
    fn leadership_mode_adds_two_to_the_leading_character() -> Result<(), KernelError> {
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "factions":[{"seatId":"a","race":"Centauri"}],
            "instances":{
                "leader":{
                    "id":"leader","definitionId":"leader","controllerSeat":"a","ownerSeat":"a",
                    "zone":"support","leaderOf":"fleet","continuous":[],"normalDamage":0,
                    "neutralized":false,"printedDelta":{}
                },
                "fleet":sponsored_fleet("fleet","a","leadership")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert(
            "leader".into(),
            json!({"name":"Leader","primaryType":"character","printedAbilities":{"leadership":3,"diplomacy":1,"intrigue":0,"psi":0,"military":0}}),
        );
        catalog.insert("owner:248".into(), fleet_definition());
        table.event_catalog = Some(catalog.into());
        let leader = table.snapshot["instances"]["leader"].clone();
        let definition = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["leader"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&leader, &definition, "leadership", 2),
            Some(5)
        );
        table.snapshot["instances"]["fleet"]["fleetMode"] = "opposition".into();
        assert_eq!(
            table.basic_conflict_strength(&leader, &definition, "leadership", 2),
            Some(3)
        );
        Ok(())
    }

    #[test]
    fn opposition_mode_adds_four_when_the_conflict_targets_the_controller()
    -> Result<(), KernelError> {
        let record =
            crate::resident_sponsorship::sponsorship_records("a", "fleet", "owner:248", 1, 9, 1)[1]
                .clone();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":1,"status":"playing","receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "factions":[{"seatId":"a","race":"Centauri"}],
            "ongoingSponsorships":[record],
            "sourceActions":[],
            "instances":{"fleet":sponsored_fleet("fleet","a","opposition")}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("owner:248".into(), fleet_definition());
        table.event_catalog = Some(catalog.into());
        let conflict = json!({
            "id":"conflict-1","type":"military","declaredTurn":1,
            "targetFactionSeat":"a","origin":"card","war":false
        });
        let join = table
            .basic_fleet_join("fleet", &conflict, "oppose", 4, false)
            .ok_or(KernelError::InvalidSnapshot("fleet join"))?;
        assert_eq!(join.opposition_bonus, 4);
        let elsewhere = json!({
            "id":"conflict-2","type":"military","declaredTurn":1,
            "targetFactionSeat":"b","origin":"card","war":false
        });
        let plain = table
            .basic_fleet_join("fleet", &elsewhere, "oppose", 4, false)
            .ok_or(KernelError::InvalidSnapshot("fleet join"))?;
        assert_eq!(plain.opposition_bonus, 0);
        Ok(())
    }

    #[test]
    fn pre_attack_mode_wounds_the_other_fleet_before_the_exchange() -> Result<(), KernelError> {
        let left =
            crate::resident_sponsorship::sponsorship_records("a", "left", "owner:248", 1, 9, 1)[1]
                .clone();
        let right =
            crate::resident_sponsorship::sponsorship_records("b", "right", "owner:248", 2, 9, 1)[1]
                .clone();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":1,"status":"playing","receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "factions":[{"seatId":"a","race":"Centauri"},{"seatId":"b","race":"Narn"}],
            "ongoingSponsorships":[left, right],
            "operations":[],"eventPlays":[],"sourceActions":[],
            "instances":{
                "left":sponsored_fleet("left","a","pre-attack"),
                "right":sponsored_fleet("right","b","leadership")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("owner:248".into(), fleet_definition());
        table.event_catalog = Some(catalog.into());
        let conflict = json!({
            "id":"conflict-3","type":"military","declaredTurn":1,"origin":"card","war":false
        });
        let left_card = table.snapshot["instances"]["left"].clone();
        let right_card = table.snapshot["instances"]["right"].clone();
        let attack = table
            .military_attack_exchange(
                "left",
                "right",
                &conflict,
                8,
                12,
                false,
                [&left_card, &right_card],
            )
            .ok_or(KernelError::InvalidSnapshot("attack"))?;
        assert_eq!(attack.target_damage["severeDamage"], 1);
        table.snapshot["instances"]["left"]["fleetMode"] = "leadership".into();
        let plain = table
            .military_attack_exchange(
                "left",
                "right",
                &conflict,
                8,
                12,
                false,
                [&left_card, &right_card],
            )
            .ok_or(KernelError::InvalidSnapshot("plain attack"))?;
        assert_eq!(plain.target_damage["severeDamage"], 0);
        Ok(())
    }
}
