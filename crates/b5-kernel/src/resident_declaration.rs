use crate::deck_validation::builtin_rules;
use crate::resident_opening::{Opening, supports_basic_ambassador_rotation};
use crate::resident_setup::SetupBoard;
use crate::resident_turn_one::{basic_conflict, declaration_prompt};
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::HashSet;

const DECLINE_FIELDS: [&str; 3] = [
    "printedConflictDeclinedTurn",
    "openDeclarationsDeclinedTurn",
    "recaptureDeclinedTurn",
];

const FACTION_TARGET: &str = "faction-conflict-target";

const IN_PLAY_TARGET: &str = "any-in-play-conflict-target";

pub(crate) fn printed_military_needs_target(rule: &Value) -> bool {
    rule["conflictType"] == "military" && rule["targetlessMilitary"] != true
}

pub(crate) fn printed_military_threatens_babylon(rule: &Value) -> bool {
    rule["conflictType"] == "military"
        && matches!(
            rule["cosmicOutcome"].as_str(),
            Some("attack-babylon" | "fusion")
        )
}

struct DeclarationBoard {
    order: Vec<usize>,
    cursor: usize,
    sequence: u64,
    serial: u64,
}

impl ResidentMatch {
    pub(crate) fn basic_war_conflict(
        actor: &str,
        opponent: &str,
        location: Option<&str>,
        serial: u64,
        order: usize,
        turn: u64,
    ) -> Value {
        json!({
            "warDefenderSeat":opponent,"warTargetsRace":location.is_none(),"initiatingCardTraits":[],
            "id":format!("conflict-{serial}"),"commitments":[],"won":null,
            "rewardThresholdMet":null,"contested":null,"support":0,"opposition":0,"sides":{},
            "declarationOrder":order,"immediateAftermaths":[],"selectedFilter":null,"status":"declared",
            "targetLocationId":location,"targetFactionSeat":opponent,"targetCardId":null,
            "alternateParticipationAbilities":[],"alternateOppositionAbilities":[],
            "halfAlternateOppositionAbilities":[],"participantHalfDamageSeats":[],
            "locationsCapturedIds":[],"locationsNeutralizedIds":[],"revealedCardId":null,
            "declaredTurn":turn,"monitoredInitiator":{"actor":actor,"origin":"voluntary"},
            "initiatedPhase":"conflict","origin":"war","initiationInfluenceCost":0,
            "initiatorSeat":actor,"type":"military","cardInstanceId":null,"behaviorId":"conflict.war",
            "faceDown":false,"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":true,
            "automaticOpposition":0,"isaDeclarationChecked":true,
        })
    }

    fn basic_war_target_prompt(
        &self,
        actor: &str,
        name: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        Some(json!({
            "chooserSeat":actor,"kind":"war-target","optional":false,"visibility":"public",
            "prompt":"Choose the war target.","publicPrompt":format!("{name} is choosing a war target."),
            "options":self.basic_war_declaration_targets(actor)?,"min":1,"max":1,
            "resume":{"flow":"war-target","conflictPartial":{
                "origin":"war","initiatorSeat":actor,"type":"military","cardInstanceId":null,
                "behaviorId":"conflict.war","faceDown":false,"resolveFirst":false,
                "rewardMargin":null,"multiSide":false,"war":true,"automaticOpposition":0,
            }},
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    pub(crate) fn basic_war_declaration_targets(&self, actor: &str) -> Option<Vec<Value>> {
        let factions = self.snapshot["factions"].as_array()?;
        let isa_members = self.snapshot["isa"]["members"].as_array()?;
        let mut targets = Vec::new();
        let mut seen_opponents = std::collections::HashSet::new();
        for relation in self.snapshot["relations"].as_array()? {
            if relation["kind"] == "free-trade" {
                continue;
            }
            let [left, right] = relation["parties"].as_array()?.as_slice() else {
                return None;
            };
            let opponent = if left == actor {
                right
            } else if right == actor {
                left
            } else {
                continue;
            };
            let id = opponent.as_str()?;
            if !seen_opponents.insert(id) {
                continue;
            }
            if isa_members.iter().any(|seat| seat == actor) && isa_members.contains(opponent) {
                let cutoff = self.snapshot["nextSerial"].as_u64()?;
                if self
                    .basic_superfleet_override_source(actor, cutoff)?
                    .is_some()
                {
                    // Generated war declarations with an override have an additional payment.
                    return None;
                }
                continue;
            }
            let faction = factions.iter().find(|faction| faction["seatId"] == id)?;
            let name = faction["displayName"].as_str()?;
            targets.push(json!({"id":format!("war-seat:{id}"),"label":format!("Attack {name}")}));
            for (location, card) in self.snapshot["instances"].as_object()? {
                if card["controllerSeat"] == id
                    && let Some(definition) = self.basic_sponsored_location(location, card)
                {
                    let name = definition["name"].as_str()?;
                    targets.push(json!({"id":format!("war-loc:{location}"),"label":format!("Attack {name}")}));
                }
            }
        }
        Some(targets)
    }

    pub(crate) fn basic_card_conflict(
        &self,
        actor: &str,
        card: &str,
        serial: u64,
        order: usize,
        (turn, immediate): (u64, bool),
        target: Option<(&str, Option<&str>)>,
    ) -> Option<Value> {
        let (definition, behavior) = self.basic_conflict_card_behavior(card)?;
        let rule = &behavior["conflict"];
        if !basic_conflict(definition, &behavior)
            || !definition["normalizedTraits"]
                .as_array()
                .is_none_or(|traits| {
                    traits.is_empty()
                        || (crate::resident_conflict_resolution::supports_global_enhancement_conversion(&behavior)
                            && traits.iter().all(|entry| entry.as_str().is_some_and(|name| name.eq_ignore_ascii_case("ISA"))))
                })
            || !rule["resolveFirst"].is_boolean()
            || rule["automaticOpposition"].as_i64().is_none()
            || rule.get("rewardMargin").is_none()
        {
            return None;
        }
        let automatic_opposition = match rule["automaticOppositionFrom"].as_str() {
            Some(pool @ ("shadowInfluence" | "maxShadowVorlon")) => {
                let source = self.snapshot["instances"].get(card)?;
                if !source["shadowPlay"].is_null() || !source["vorlonPlay"].is_null() {
                    return None;
                }
                let (shadow, vorlon) = self.declaration_elder_influence(serial)?;
                if pool == "shadowInfluence" {
                    shadow
                } else {
                    shadow.max(vorlon)
                }
            }
            None => rule["automaticOpposition"].as_i64()?,
            Some(_) => return None,
        };
        if (rule["requireDrakhFaction"] == true && !self.basic_is_drakh(actor)?)
            || (rule.get("requireFactionMarks").is_some_and(|requirement| {
                self.basic_elder_mark_requirement_met(
                    actor,
                    requirement,
                    None,
                    Some((turn, immediate.then_some(serial))),
                ) != Some(true)
            }))
        {
            return None;
        }
        if let Some(mark) = rule["forbidOwnFactionMarks"]["mark"].as_str()
            && self.basic_faction_elder_marks_at(
                actor,
                mark,
                None,
                Some((turn, immediate.then_some(serial))),
            )? > 0
        {
            return None;
        }
        let (defender, location) = match target {
            Some((defender, location))
                if printed_military_needs_target(rule)
                    && self
                        .basic_printed_military_defenders_before(
                            actor,
                            turn,
                            immediate.then_some(serial),
                            serial,
                        )?
                        .contains(&defender) =>
            {
                (Some(defender), location)
            }
            Some(_) => return None,
            None => (None, None),
        };
        let mut conflict = json!({
            "initiatingCardTraits":crate::resident_turn_one::printed_conflict_traits(definition)?,
            "id":format!("conflict-{serial}"),"commitments":[],"won":null,
            "rewardThresholdMet":null,"contested":null,"support":0,"opposition":0,"sides":{},
            "declarationOrder":order,"immediateAftermaths":[],"selectedFilter":null,
            "status":"declared","targetLocationId":location,"targetFactionSeat":defender,"targetCardId":null,
            "alternateParticipationAbilities":[],"alternateOppositionAbilities":[],
            "halfAlternateOppositionAbilities":[],"participantHalfDamageSeats":[],
            "locationsCapturedIds":[],"locationsNeutralizedIds":[],"revealedCardId":null,
            "declaredTurn":turn,"monitoredInitiator":{"actor":actor,"origin":"voluntary"},
            "initiatedPhase":"conflict","origin":"card","initiationInfluenceCost":0,"initiationOperations":[],
            "initiatorSeat":actor,"type":rule["conflictType"],"cardInstanceId":card,"behaviorId":behavior["id"],
            "faceDown":true,"resolveFirst":rule["resolveFirst"],"rewardMargin":rule["rewardMargin"],
            "multiSide":false,"war":false,"automaticOpposition":automatic_opposition,
            "isaDeclarationChecked":true,
        });
        if let Some(abilities) = rule.get("allowAlternateParticipation") {
            conflict["alternateParticipationAbilities"] = abilities.clone();
        }
        if let Some(abilities) = rule.get("allowAlternateOpposition") {
            conflict["alternateOppositionAbilities"] = abilities.clone();
        }
        let fields = conflict.as_object_mut()?;
        fields.shift_insert(0, "agendaRoundSeparateReveal".into(), true.into());
        let threatens_babylon = printed_military_threatens_babylon(rule);
        if defender.is_some() || threatens_babylon {
            let isa = self.basic_isa_members_at_declaration(turn, immediate.then_some(serial))?;
            // The immediate declaration continuation reveals the conflict directly,
            // bypassing the Conflict Round's declaration payment.
            if !immediate
                && isa.iter().any(|member| member == actor)
                && (threatens_babylon
                    || defender.is_some_and(|seat| isa.iter().any(|member| member == seat)))
            {
                let source = if threatens_babylon {
                    self.basic_babylon_declaration_override(actor, serial)??
                } else {
                    self.basic_superfleet_override_source(actor, serial)??
                };
                let index = fields
                    .keys()
                    .position(|key| key == "isaDeclarationChecked")?;
                fields.shift_insert(
                    index,
                    "isaOverridePayment".into(),
                    json!({"sourceId":source,"generation":2,"amount":1}),
                );
            }
        }
        if let Some(defender) = defender {
            fields.shift_insert(1, "warDefenderSeat".into(), defender.into());
            fields.shift_insert(2, "warTargetsRace".into(), false.into());
        }
        if let Some(location) = location {
            let target = self.snapshot["instances"].get(location)?;
            if target["sponsoredAtTurn"].as_u64()? > turn
                || self.basic_location_control(location, target, turn)?.0 != defender?
            {
                return None;
            }
        }
        Some(conflict)
    }

    pub(crate) fn basic_babylon_declaration_override(
        &self,
        actor: &str,
        serial: u64,
    ) -> Option<Option<&str>> {
        if crate::resident_event::babylon_loss_protected(&self.snapshot) {
            return Some(None);
        }
        self.basic_superfleet_override_source(actor, serial)
    }

    pub(crate) fn basic_conflict_card_behavior(
        &self,
        card: &str,
    ) -> Option<(&Value, std::borrow::Cow<'static, Value>)> {
        let definition_id = self.snapshot["instances"].get(card)?["definitionId"].as_str()?;
        let definition = self.event_catalog.as_deref()?.get(definition_id)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let behavior = builtin_rules()
            .ok()?
            .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
        Some((definition, behavior))
    }

    fn basic_is_drakh(&self, actor: &str) -> Option<bool> {
        self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["drakh"]
            .as_bool()
    }

    pub(crate) fn basic_elder_mark_requirement_met(
        &self,
        actor: &str,
        requirement: &Value,
        opening: Option<&Opening<'_>>,
        before: Option<(u64, Option<u64>)>,
    ) -> Option<bool> {
        let mark = requirement["mark"].as_str()?;
        let amount = requirement["amount"].as_u64()?;
        let total = self.basic_faction_elder_marks_at(
            actor,
            mark,
            opening.map(|opening| opening.ambassador),
            before,
        )?;
        Some(total >= amount)
    }

    pub(crate) fn basic_faction_elder_marks_at(
        &self,
        actor: &str,
        mark: &str,
        opening_ambassador: Option<&str>,
        before: Option<(u64, Option<u64>)>,
    ) -> Option<u64> {
        let total =
            self.basic_faction_elder_marks_in(&self.snapshot, actor, mark, opening_ambassador)?;
        let total = match before {
            Some(cutoff) => {
                let change = self.basic_elder_change_after(actor, mark, cutoff)?;
                total.checked_add_signed(change.checked_neg()?)?
            }
            None => total,
        };
        Some(total)
    }

    pub(crate) fn basic_faction_elder_marks(
        &self,
        actor: &str,
        mark: &str,
        opening: Option<&Opening<'_>>,
    ) -> Option<u64> {
        self.basic_faction_elder_marks_in(
            &self.snapshot,
            actor,
            mark,
            opening.map(|choice| choice.ambassador),
        )
    }

    pub(crate) fn basic_faction_elder_marks_in(
        &self,
        snapshot: &Value,
        actor: &str,
        mark: &str,
        opening_ambassador: Option<&str>,
    ) -> Option<u64> {
        let seat = snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let ambassador = opening_ambassador.or_else(|| seat["ambassadorInstanceId"].as_str())?;
        let instances = snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_deref()?;
        let ruleset = snapshot["manifest"]["rulesetId"].as_str()?;

        // Printed marks are supported on starting ambassadors. Recorded grants
        // can also belong to sponsored characters whose current entry persists.
        let mut total = 0u64;
        for (id, card) in instances {
            if card["controllerSeat"] != actor
                || (id != ambassador
                    && !matches!(
                        card["zone"].as_str(),
                        Some("support" | "innerCircle" | "agenda")
                    )
                    && !(opening_ambassador.is_none() && card["zone"] == "removed"))
            {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let printed = definition["printedMarks"][mark]
                .as_u64()
                .unwrap_or(0)
                .checked_sub(card["purgedPrintedMarks"][mark].as_u64().unwrap_or(0))?;
            let native = card["marks"][mark].as_u64().unwrap_or(0);
            if native > 0 && id != ambassador && self.sponsored_character_psi(id, card).is_none() {
                return None;
            }
            if printed > 0 {
                if id != ambassador
                    || definition["startingAmbassador"] != true
                    || card["entryGeneration"] != 1
                    || !supports_basic_ambassador_rotation(definition, ruleset)
                {
                    return None;
                }
            }
            total = total.checked_add(printed)?.checked_add(native)?;
        }
        Some(total)
    }

    pub(crate) fn basic_elder_restricted_conflict(&self, conflict: &Value) -> Option<bool> {
        if let Some(behavior) = builtin_rules()
            .ok()?
            .resolve_behavior(conflict["behaviorId"].as_str()?)
        {
            let rule = &behavior["conflict"];
            let marks = &rule["requireFactionMarks"];
            if rule["requireDrakhFaction"] == true
                || (matches!(marks["mark"].as_str(), Some("shadow" | "vorlon"))
                    && marks["amount"].as_u64().is_some_and(|amount| amount > 0))
            {
                return Some(true);
            }
        }
        let Some(source) = conflict["cardInstanceId"].as_str() else {
            return Some(false);
        };
        let card = self.snapshot["instances"].get(source)?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        Some(
            definition["printedVorlonRequirement"]
                .as_u64()
                .is_some_and(|amount| amount > 0)
                || (definition["raceRestricted"] == true && definition["printedRace"] == "Drakh"),
        )
    }

    pub(crate) fn basic_sheridan_conflict_sources(
        &self,
        actor: &str,
        already_declared: Option<&Value>,
    ) -> Option<Vec<Value>> {
        let options = self.basic_declaration_options(actor, None, false).ok()??;
        let catalog = self.event_catalog.as_deref()?;
        let rules = builtin_rules().ok()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let mut sources = Vec::new();
        for option in options {
            let id = option["id"].as_str()?;
            let Some(source) = id.strip_prefix("declare:") else {
                continue;
            };
            if already_declared.is_some_and(|conflict| conflict["cardInstanceId"] == source) {
                continue;
            }
            let card = &self.snapshot["instances"][source];
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let rule =
                rules.resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
            let effect = &rule["conflict"];
            if definition["identityClass"] == "unique"
                || effect["targetAnyInPlay"] == true
                || (effect["conflictType"] != "military" && !effect["rewardMargin"].is_null())
            {
                return None;
            }
            match effect["conflictType"].as_str()? {
                "diplomacy" | "intrigue" => {}
                "military" => {
                    let turn = self.snapshot["turn"].as_u64()?;
                    let serial = self.snapshot["nextSerial"].as_u64()?;
                    self.basic_card_conflict(actor, source, serial, 0, (turn, true), None)?;
                    if printed_military_needs_target(effect)
                        && self
                            .basic_printed_military_targets(actor, turn, Some(serial))?
                            .is_empty()
                    {
                        continue;
                    }
                }
                _ => return None,
            }
            sources.push(option);
        }
        Some(sources)
    }

    fn basic_printed_military_defenders(
        &self,
        actor: &str,
        turn: u64,
        action_serial: Option<u64>,
    ) -> Option<Vec<&str>> {
        let cutoff = action_serial.or_else(|| self.snapshot["nextSerial"].as_u64())?;
        self.basic_printed_military_defenders_before(actor, turn, action_serial, cutoff)
    }

    fn basic_printed_military_defenders_before(
        &self,
        actor: &str,
        turn: u64,
        action_serial: Option<u64>,
        cutoff: u64,
    ) -> Option<Vec<&str>> {
        let isa_members = self.basic_isa_members_at_declaration(turn, action_serial)?;
        let factions = self.snapshot["factions"].as_array()?;
        let initiator = factions.iter().find(|seat| seat["seatId"] == actor)?;
        let civil_war = if self.snapshot.get("warObservedTurn").is_some()
            || self.snapshot["relations"] != json!([])
            || self.snapshot["civilWarRaces"] != json!([])
        {
            self.basic_war_politics()?
                .civil_races_at_declaration(turn, action_serial)
                .contains(&initiator["race"])
        } else {
            false
        };
        let initiator_in_isa = isa_members.contains(&initiator["seatId"]);
        let has_override = initiator_in_isa
            && self
                .basic_superfleet_override_source(actor, cutoff)?
                .is_some();
        let mut defenders = Vec::new();
        for faction in factions {
            let defender = faction["seatId"].as_str()?;
            if defender == actor
                || faction["eliminated"] == true
                || initiator_in_isa && isa_members.contains(&faction["seatId"]) && !has_override
            {
                continue;
            }
            if !civil_war && faction["race"] == initiator["race"] {
                let key = format!(
                    "{}->{}",
                    initiator["factionId"].as_str()?,
                    faction["factionId"].as_str()?
                );
                if self.snapshot["tensions"][&key].as_i64().unwrap_or(2) <= 3 {
                    continue;
                }
            }
            defenders.push(defender);
        }
        Some(defenders)
    }

    pub(crate) fn basic_printed_military_targets(
        &self,
        actor: &str,
        turn: u64,
        action_serial: Option<u64>,
    ) -> Option<Vec<Value>> {
        let catalog = self.event_catalog.as_deref()?;
        let factions = self.snapshot["factions"].as_array()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut options = Vec::new();
        let members = self.basic_isa_members_at_declaration(turn, action_serial)?;
        for defender in self.basic_printed_military_defenders(actor, turn, action_serial)? {
            let fee = if members.iter().any(|seat| seat == actor)
                && members.iter().any(|seat| seat == defender)
            {
                " (Babylon 5 loses 1 influence)"
            } else {
                ""
            };
            let faction = factions.iter().find(|seat| seat["seatId"] == defender)?;
            let name = faction["displayName"].as_str()?;
            options.push(
                json!({"id":format!("war-seat:{defender}"),"label":format!("Attack {name}{fee}")}),
            );
            for (id, card) in instances {
                if card["controllerSeat"] != defender
                    || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                    || catalog.get(card["definitionId"].as_str()?)?["primaryType"] != "location"
                {
                    continue;
                }
                // These location entries have no target restrictions or automatic opposition.
                let definition = self.basic_sponsored_location(id, card)?;
                let name = definition["name"].as_str()?;
                options.push(
                    json!({"id":format!("war-loc:{id}"),"label":format!("Attack {name}{fee}")}),
                );
            }
        }
        Some(options)
    }

    pub(crate) fn basic_military_target<'a>(
        &'a self,
        option: &'a str,
    ) -> Option<(&'a str, Option<&'a str>, &'a str)> {
        if let Some(id) = option.strip_prefix("war-loc:") {
            let card = self.snapshot["instances"].get(id)?;
            let definition = self.basic_sponsored_location(id, card)?;
            return Some((
                card["controllerSeat"].as_str()?,
                Some(id),
                definition["name"].as_str()?,
            ));
        }
        let id = option.strip_prefix("war-seat:")?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == id)?;
        Some((id, None, seat["displayName"].as_str()?))
    }

    pub(crate) fn basic_printed_military_target_prompt(
        &self,
        actor: &str,
        card: &str,
        (sequence, serial): (u64, u64),
        conflict: &Value,
        payment_key: Option<&str>,
    ) -> Option<Value> {
        if conflict["type"] != "military" {
            return None;
        }
        let options = self.basic_printed_military_targets(
            actor,
            conflict["declaredTurn"].as_u64()?,
            payment_key.is_some().then_some(serial),
        )?;
        if options.len() < 2 {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let definition = &self.snapshot["instances"].get(card)?["definitionId"];
        let immediate = payment_key.is_some();
        let mut prompt = json!({
            "chooserSeat":actor,"kind":"war-target","optional":false,"visibility":"public",
            "prompt":"Choose the war target.","publicPrompt":format!("{name} is choosing a war target."),
            "options":options,"min":1,"max":1,"resume":{
                "flow":"war-target","conflictPartial":{
                    "agendaRoundSeparateReveal":!immediate,"additionalDeclaration":immediate,
                    "origin":"card","initiatorSeat":actor,"type":"military","cardInstanceId":card,
                    "behaviorId":conflict["behaviorId"],"faceDown":true,"resolveFirst":conflict["resolveFirst"],
                    "rewardMargin":conflict["rewardMargin"],"multiSide":false,"war":false,
                    "automaticOpposition":conflict["automaticOpposition"],"initiationOperations":[],
                    "alternateParticipationAbilities":[],"locationsCapturedIds":[],"locationsNeutralizedIds":[],
                    "revealedCardId":null,
                },
                "questionSourceId":card,"questionSourceIdentity":{"id":card,"definitionId":definition,
                    "ownerSeat":actor,"controllerSeat":actor,"zone":"support","public":false,"knownTo":[actor]},
            },"questionSourceId":card,"decisionId":format!("dec-{sequence}-{serial}")
        });
        if let Some(payment_key) = payment_key {
            let source = self.snapshot["immediateDeclaration"]["eventId"].as_str()?;
            prompt["resume"]["characterActionActor"] = json!({
                "actor":actor,"id":source,"generation":2,"kind":"effect","paymentKey":payment_key
            });
        }
        Some(prompt)
    }

    pub(crate) fn basic_sheridan_conflict(
        &self,
        actor: &str,
        card: &str,
        serial: u64,
        index: usize,
        turn: u64,
        target: Option<(&str, Option<&str>)>,
    ) -> Option<Value> {
        let mut conflict =
            self.basic_card_conflict(actor, card, serial, index, (turn, true), target)?;
        if !matches!(
            conflict["type"].as_str(),
            Some("diplomacy" | "intrigue" | "military")
        ) {
            return None;
        }
        conflict["agendaRoundSeparateReveal"] = false.into();
        conflict
            .as_object_mut()?
            .shift_remove("isaDeclarationChecked");
        conflict["initiatedPhase"] = "action".into();
        conflict["additionalDeclaration"] = true.into();
        crate::resident_conflict_resolution::reveal_basic_conflict(
            &mut conflict,
            turn,
            Some(1.into()),
            true,
        );
        Some(conflict)
    }

    fn declaration_board(&self) -> Option<DeclarationBoard> {
        let turn = self.snapshot["turn"].as_u64()?;
        if self.snapshot["substep"] != "declare"
            || !self.supports_setup_board(SetupBoard::Declarations)
        {
            return None;
        }
        let seats = self.snapshot["factions"].as_array()?;
        let initiative = self.snapshot["initiative"].as_array()?;
        let history = self.snapshot["conflicts"].as_array()?;
        let archive = history
            .iter()
            .take_while(|record| record["status"] == "resolved")
            .count();
        self.basic_conflict_marks(&history[..archive])?;
        self.basic_war_history(None)?;
        if self.snapshot["babylon5Influence"] != 4
            || self.snapshot["warObservedTurn"].is_number()
            || self.snapshot["civilWarRaces"] != json!([])
            || self.snapshot["relations"] != json!([])
            || self.has_basic_damage()
            || self.snapshot.get("neutralizationHistory").is_some()
            || seats.iter().any(|seat| seat["powerBonus"] != 0)
            || self.snapshot["operations"]
                .as_array()?
                .iter()
                .any(|operation| operation["kind"] == "powerBonus")
        {
            self.basic_event_marks()?;
        }
        let conflicts = &history[archive..];
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .filter(|s| *s <= MAX_SAFE_INTEGER)?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        if turn > 1 && self.snapshot.get("ongoingSponsorships").is_some() {
            let payments = self.snapshot["paymentReceipts"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            self.round_development_payments(payments, serial, sequence, turn)?;
        }
        if initiative.len() != seats.len()
            || cursor >= initiative.len()
            || conflicts.len() > cursor
            || (initiative[cursor] != self.snapshot["activeSeat"]
                && self.basic_superfleet_discard_choices().is_none())
        {
            return None;
        }
        let mut seen = HashSet::new();
        let mut order = Vec::with_capacity(seats.len());
        let mut next_conflict = 0;
        let mut previous_serial = 0;
        let choosing_target = self.snapshot["pending"]["kind"] == "war-target"
            || self.snapshot["pending"]["kind"] == IN_PLAY_TARGET
            || self.snapshot["pending"]["kind"] == FACTION_TARGET;
        for (position, id) in initiative.iter().enumerate() {
            let id = id.as_str()?;
            let (index, seat) = seats
                .iter()
                .enumerate()
                .find(|(_, seat)| seat["seatId"] == id)?;
            let took_turn = position < cursor;
            if !seen.insert(index)
                || self.snapshot["openingsSelected"][id] != true
                || !seat["ambassadorInstanceId"].is_string()
                || seat["beginningTurnRating"]
                    != json!({"turn":turn,"rating":seat["influenceRating"]})
                || seat["conflictDeclared"] != (took_turn || choosing_target && position == cursor)
            {
                return None;
            }
            let record = conflicts
                .get(next_conflict)
                .filter(|conflict| conflict["initiatorSeat"] == id);
            if let Some(record) = record {
                let number: u64 = record["id"]
                    .as_str()?
                    .strip_prefix("conflict-")?
                    .parse()
                    .ok()?;
                if !took_turn || number <= previous_serial || number >= serial {
                    return None;
                }
                let declaration_order = archive + next_conflict;
                let expected = if record["origin"] == "war" {
                    let opponent = record["warDefenderSeat"].as_str()?;
                    let option_id = record["targetLocationId"].as_str().map_or_else(
                        || format!("war-seat:{opponent}"),
                        |id| format!("war-loc:{id}"),
                    );
                    if !self
                        .basic_war_declaration_targets(id)?
                        .iter()
                        .any(|option| option["id"] == option_id)
                    {
                        return None;
                    }
                    Self::basic_war_conflict(
                        id,
                        opponent,
                        record["targetLocationId"].as_str(),
                        number,
                        declaration_order,
                        turn,
                    )
                } else {
                    let card = record["cardInstanceId"].as_str()?;
                    let instance = &self.snapshot["instances"][card];
                    if instance["ownerSeat"] != id
                        || instance["zone"] != "support"
                        || instance["faceDown"] != true
                    {
                        return None;
                    }
                    let (_, behavior) = self.basic_conflict_card_behavior(card)?;
                    let target = if printed_military_needs_target(&behavior["conflict"]) {
                        Some((
                            record["warDefenderSeat"].as_str()?,
                            record["targetLocationId"].as_str(),
                        ))
                    } else {
                        None
                    };
                    let mut expected = self.basic_card_conflict(
                        id,
                        card,
                        number,
                        declaration_order,
                        (turn, false),
                        target,
                    )?;
                    self.copy_printed_conflict_target(record, &mut expected)?;
                    expected
                };
                if *record != expected {
                    return None;
                }
                next_conflict += 1;
                previous_serial = number;
            }
            let declined = took_turn && record.is_none();
            if !DECLINE_FIELDS.iter().all(|key| {
                if declined {
                    seat[*key] == turn
                } else {
                    seat.get(*key).is_none()
                        || seat[*key]
                            .as_u64()
                            .is_some_and(|prior| (1..turn).contains(&prior))
                }
            }) {
                return None;
            }
            order.push(index);
        }
        (next_conflict == conflicts.len()).then_some(DeclarationBoard {
            order,
            cursor,
            sequence,
            serial,
        })
    }

    pub(crate) fn matches_basic_declaration_prompt(&self) -> Result<bool, KernelError> {
        let Some(board) = self.declaration_board() else {
            return Ok(false);
        };
        self.matches_declaration_prompt(&board)
    }

    fn matches_declaration_prompt(&self, board: &DeclarationBoard) -> Result<bool, KernelError> {
        let pending = &self.snapshot["pending"];
        let Some(actor) = pending["chooserSeat"].as_str() else {
            return Ok(false);
        };
        let name = self.snapshot["factions"][board.order[board.cursor]]["displayName"]
            .as_str()
            .unwrap_or(actor);
        let serial = board
            .serial
            .checked_sub(1 + self.basic_superfleet_discard_choices().unwrap_or(0))
            .ok_or_else(|| KernelError::InvalidSnapshot("declaration prompt serial"))?;
        let expected = if pending["kind"] == FACTION_TARGET {
            pending["questionSourceId"].as_str().and_then(|source| {
                let card = self.snapshot["instances"].get(source)?;
                if card["zone"] != "support"
                    || card["ownerSeat"] != actor
                    || card["faceDown"] != true
                {
                    return None;
                }
                self.printed_faction_target_prompt(actor, source, board.sequence, serial)
            })
        } else if pending["kind"] == IN_PLAY_TARGET {
            pending["questionSourceId"].as_str().and_then(|source| {
                let card = self.snapshot["instances"].get(source)?;
                if card["zone"] != "support"
                    || card["ownerSeat"] != actor
                    || card["faceDown"] != true
                {
                    return None;
                }
                self.printed_asset_target_prompt(actor, source, board.sequence, serial)
            })
        } else if pending["kind"] == "war-target" {
            if let Some(card) = pending["questionSourceId"].as_str() {
                self.pending_printed_military_target(actor, card, board)
            } else {
                self.basic_war_target_prompt(actor, name, board.sequence, serial)
            }
        } else {
            let Some(declarations) = self.basic_declaration_options(actor, None, false)? else {
                return Ok(false);
            };
            (!declarations.is_empty())
                .then(|| declaration_prompt(actor, name, declarations, board.sequence, serial))
        };
        Ok(expected.as_ref() == Some(pending))
    }

    pub(crate) fn printed_conflict_assets(
        &self,
        opening_ambassador: Option<&str>,
        staged_source: Option<&str>,
    ) -> Option<Vec<Value>> {
        let catalog = self.event_catalog.as_deref()?;
        let instances = self.snapshot["instances"].as_object()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let mut assets = Vec::new();
        for (id, card) in instances {
            if !matches!(
                card["zone"].as_str(),
                Some("support" | "innerCircle" | "agenda")
            ) && Some(id.as_str()) != opening_ambassador
                && Some(id.as_str()) != staged_source
            {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let behavior = definition["behaviorRefsByRuleset"][ruleset]
                .as_str()
                .and_then(|id| builtin_rules().ok()?.resolve_behavior(id));
            let inactive_text = card["suppressed"] == true || card["faceDown"] == true;
            if !inactive_text
                && behavior.is_some_and(|rule| {
                    rule["crusade"].is_object()
                        || rule["location"]["effectUntargetable"] == true
                        || rule["character"]["leadersWorldCharacter"] == "kosh"
                })
            {
                continue;
            }
            let name = if card["faceDown"] == true && definition["primaryType"] == "agenda" {
                "Face-down agenda"
            } else {
                definition["name"].as_str()?
            };
            assets.push(json!({"id":format!("any-play-target:{id}"),"label":name}));
        }
        Some(assets)
    }

    pub(crate) fn copy_printed_conflict_target(
        &self,
        saved: &Value,
        expected: &mut Value,
    ) -> Option<()> {
        let source = saved["cardInstanceId"].as_str()?;
        let (_, rule) = self.basic_conflict_card_behavior(source)?;
        if rule["conflict"]["targetFaction"].is_object() {
            let actor = saved["initiatorSeat"].as_str()?;
            let target = saved["targetFactionSeat"].as_str()?;
            let turn = saved["declaredTurn"].as_u64()?;
            let option_id = format!("faction-target:{target}");
            if !self
                .printed_faction_targets(actor, &rule["conflict"], None, Some((turn, None)))?
                .iter()
                .any(|entry| entry["id"] == option_id)
            {
                return None;
            }
            expected["targetFactionSeat"] = target.into();
        }
        if rule["conflict"]["targetAnyInPlay"] == true {
            let target = saved["targetCardId"].as_str()?;
            let generation = saved["targetCardGeneration"].as_u64()?;
            if generation == 0
                || generation
                    > self.snapshot["instances"].get(target)?["entryGeneration"].as_u64()?
            {
                return None;
            }
            expected["targetCardId"] = target.into();
            expected["targetCardGeneration"] = generation.into();
        }
        Some(())
    }

    pub(crate) fn printed_faction_targets(
        &self,
        actor: &str,
        rule: &Value,
        opening_ambassador: Option<&str>,
        before: Option<(u64, Option<u64>)>,
    ) -> Option<Vec<Value>> {
        let requirement =
            crate::resident_conflict_resolution::printed_faction_mark_requirement(rule)?;
        let other_faction = rule["targetFaction"]["otherFaction"] == true;
        let factions = self.snapshot["factions"].as_array()?;
        let actor_race = &factions.iter().find(|seat| seat["seatId"] == actor)?["race"];
        let same_race = rule["targetFaction"]["sameRace"] == true;
        let mut targets = Vec::new();
        for seat in factions.iter().filter(|seat| {
            (!other_faction || seat["seatId"] != actor)
                && (!same_race || seat["race"] == *actor_race)
                && crate::resident_event::seat_is_active(seat)
        }) {
            let id = seat["seatId"].as_str()?;
            if let Some(requirement) = requirement {
                let ambassador = opening_ambassador
                    .filter(|card| self.snapshot["instances"][*card]["ownerSeat"] == id);
                let total = self.basic_faction_elder_marks_at(
                    id,
                    requirement["mark"].as_str()?,
                    ambassador,
                    before,
                )?;
                if total < requirement["amount"].as_u64()? {
                    continue;
                }
            }
            targets.push(
                json!({"id":format!("faction-target:{id}"),"label":seat["displayName"].as_str()?}),
            );
        }
        Some(targets)
    }

    fn printed_faction_target_prompt(
        &self,
        actor: &str,
        source: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let rule = &behavior["conflict"];
        if !crate::resident_conflict_resolution::supports_printed_faction_reward(rule) {
            return None;
        }
        let mut identity = self.vote_question_identity(source, false)?;
        identity["zone"] = "support".into();
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let options = self.printed_faction_targets(actor, rule, None, None)?;
        let alternate = rule
            .get("allowAlternateParticipation")
            .cloned()
            .unwrap_or_else(|| json!([]));
        let mut resume = json!({"flow":FACTION_TARGET,"partial":{
            "agendaRoundSeparateReveal":true,"additionalDeclaration":false,"origin":"card",
            "initiatorSeat":actor,"type":rule["conflictType"],"cardInstanceId":source,
            "behaviorId":behavior["id"],"faceDown":true,"resolveFirst":rule["resolveFirst"],
            "rewardMargin":rule["rewardMargin"],"multiSide":false,"war":false,
            "automaticOpposition":rule["automaticOpposition"],"initiationOperations":[],
            "alternateParticipationAbilities":alternate,"locationsCapturedIds":[],"locationsNeutralizedIds":[],
            "revealedCardId":null
        }});
        if rule["validateTargetEntries"] == true {
            let instances = self.snapshot["instances"].as_object()?;
            let source_generation = instances.get(source)?["entryGeneration"].as_u64()?;
            let target_generations: serde_json::Map<String, Value> = options
                .iter()
                .filter_map(|option| {
                    let id = option["id"].as_str()?.strip_prefix("faction-target:")?;
                    let generation = instances.get(id)?["entryGeneration"].as_u64()?;
                    Some((id.to_owned(), generation.into()))
                })
                .collect();
            resume["sourceGeneration"] = source_generation.into();
            resume["targetGenerations"] = target_generations.into();
        }
        resume["questionSourceId"] = source.into();
        resume["questionSourceIdentity"] = identity;
        Some(json!({
            "chooserSeat":actor,"kind":FACTION_TARGET,"optional":false,"visibility":"public",
            "prompt":"Choose the target faction.","publicPrompt":format!("{name} is choosing a faction target."),
            "options":options,"min":1,"max":1,"resume":resume,
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    fn reviewed_faction_target_is_current(
        &self,
        actor: &str,
        pending: &Value,
        option: &Value,
    ) -> Option<bool> {
        let source_id = pending["resume"]["partial"]["cardInstanceId"].as_str()?;
        let (_, behavior) = self.basic_conflict_card_behavior(source_id)?;
        let rule = &behavior["conflict"];
        if rule["validateTargetEntries"] != true {
            return Some(true);
        }
        let source = self.snapshot["instances"].get(source_id)?;
        let generation = pending["resume"]["sourceGeneration"].as_u64()?;
        let target = option.as_str()?.strip_prefix("faction-target:")?;
        let generations = pending["resume"]["targetGenerations"].as_object()?;
        if source["zone"] != "support"
            || source["controllerSeat"] != actor
            || source["entryGeneration"].as_u64()? != generation
            || generations.get(target).is_some_and(|current| {
                self.snapshot["instances"][target]["entryGeneration"] != *current
            })
        {
            return Some(false);
        }
        Some(
            self.printed_faction_targets(actor, rule, None, None)?
                .iter()
                .any(|row| row["id"] == *option),
        )
    }

    fn printed_asset_target_prompt(
        &self,
        actor: &str,
        source: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let rule = &behavior["conflict"];
        if rule["targetAnyInPlay"] != true || rule["conflictType"] == "military" {
            return None;
        }
        let options = self.printed_conflict_assets(None, Some(source))?;
        let instances = self.snapshot["instances"].as_object()?;
        let entries: serde_json::Map<String, Value> = options
            .iter()
            .map(|option| {
                let id = option["id"].as_str()?;
                let target = id.strip_prefix("any-play-target:")?;
                Some((
                    id.to_owned(),
                    instances.get(target)?["entryGeneration"].clone(),
                ))
            })
            .collect::<Option<_>>()?;
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let mut identity = self.vote_question_identity(source, false)?;
        identity["zone"] = "support".into();
        Some(json!({
            "chooserSeat":actor,"kind":IN_PLAY_TARGET,"optional":false,"visibility":"public",
            "prompt":"Choose a card in play.","publicPrompt":format!("{name} is choosing an in-play target."),
            "options":options,"min":1,"max":1,
            "resume":{"flow":IN_PLAY_TARGET,"partial":{
                "agendaRoundSeparateReveal":true,"additionalDeclaration":false,"origin":"card",
                "initiatorSeat":actor,"type":rule["conflictType"],"cardInstanceId":source,
                "behaviorId":behavior["id"],"faceDown":true,"resolveFirst":rule["resolveFirst"],
                "rewardMargin":rule["rewardMargin"],"multiSide":false,"war":false,
                "automaticOpposition":rule["automaticOpposition"],"initiationOperations":[],
                "alternateParticipationAbilities":[],"locationsCapturedIds":[],"locationsNeutralizedIds":[],
                "revealedCardId":null
            },"sourceGeneration":instances.get(source)?["entryGeneration"],"entries":entries,
            "questionSourceId":source,"questionSourceIdentity":identity},
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    fn pending_printed_military_target(
        &self,
        actor: &str,
        card: &str,
        board: &DeclarationBoard,
    ) -> Option<Value> {
        let source = self.snapshot["instances"].get(card)?;
        if source["ownerSeat"] != actor
            || source["controllerSeat"] != actor
            || source["zone"] != "support"
            || source["faceDown"] != true
            || source["entryGeneration"] != 1
        {
            return None;
        }
        let serial = board.serial.checked_sub(1)?;
        let count = self.snapshot["conflicts"].as_array()?.len();
        let turn = self.snapshot["turn"].as_u64()?;
        let conflict = self.basic_card_conflict(actor, card, serial, count, (turn, false), None)?;
        self.basic_printed_military_target_prompt(
            actor,
            card,
            (board.sequence, serial),
            &conflict,
            None,
        )
    }

    fn unique_conflict_operation(actor: &str, serial: u64) -> Value {
        json!({"id":format!("op-{serial}"),"kind":"uniqueUse","seatId":actor,"amount":1,
            "reversible":false,"reversed":false,"irreversibility":"Unique use remains after reversal."})
    }

    pub(crate) fn valid_unique_conflict_history(&self) -> Option<()> {
        let keys = self.snapshot["usedUnique"].as_array()?;
        let operations: Vec<_> = self.snapshot["operations"]
            .as_array()?
            .iter()
            .filter(|op| op["kind"] == "uniqueUse")
            .collect();
        if keys.len() != operations.len() || keys.iter().collect::<HashSet<_>>().len() != keys.len()
        {
            return None;
        }
        if keys.is_empty() {
            return Some(());
        }
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let instances = self.snapshot["instances"].as_object()?;
        let pending = &self.snapshot["pending"];
        let next_serial = self.snapshot["nextSerial"].as_u64()?;
        let mut previous = 0;
        for (key, operation) in keys.iter().zip(operations) {
            let actor = operation["seatId"].as_str()?;
            let serial = operation["id"]
                .as_str()?
                .strip_prefix("op-")?
                .parse::<u64>()
                .ok()?;
            if serial <= previous
                || serial >= next_serial
                || *operation != Self::unique_conflict_operation(actor, serial)
            {
                return None;
            }
            let valid = instances.iter().any(|(id, card)| {
                if card["ownerSeat"] != actor {
                    return false;
                }
                let Some((definition, rule)) = self.basic_conflict_card_behavior(id) else {
                    return false;
                };
                if definition["identityKey"] != *key
                    || definition["identityClass"] != "unique"
                    || !basic_conflict(definition, &rule)
                {
                    return false;
                }
                if let Some(conflict) = conflicts.iter().find(|row| row["cardInstanceId"] == *id) {
                    let number = conflict["id"]
                        .as_str()
                        .and_then(|id| id.strip_prefix("conflict-"))
                        .and_then(|id| id.parse::<u64>().ok());
                    return number.is_some_and(|number| number > serial && number - serial <= 2);
                }
                (card["zone"] == "support"
                    && pending["questionSourceId"] == *id
                    && serial + 2 == next_serial)
                    || (card["zone"] == "discard" && card["discardedFromPlay"] == true)
            });
            if !valid {
                return None;
            }
            previous = serial;
        }
        Some(())
    }

    fn remember_unique_conflict(
        &mut self,
        card: &str,
        actor: &str,
        claim: Option<u64>,
    ) -> Result<(), KernelError> {
        let Some((definition, _)) = self.basic_conflict_card_behavior(card) else {
            return Err(KernelError::InvalidSnapshot("conflict source"));
        };
        if definition["identityClass"] != "unique" {
            return Ok(());
        }
        let key = definition["identityKey"].clone();
        let used = self.snapshot["usedUnique"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("usedUnique"))?;
        if let Some(serial) = claim {
            used.push(key);
            self.append_action_record("operations", Self::unique_conflict_operation(actor, serial));
        } else if !used.contains(&key) {
            return Err(KernelError::InvalidSnapshot("unrecorded Unique conflict"));
        }
        Ok(())
    }

    fn stage_declaration_target(
        &mut self,
        (seat, serial): (usize, u64),
        card: Option<(&str, Option<u64>)>,
        prompt: Value,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if serial >= MAX_SAFE_INTEGER {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let version = self.next_version()?;
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["factions"][seat]["conflictDeclared"] = true.into();
        if let Some((card, claim)) = card {
            let actor = self.snapshot["factions"][seat]["seatId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("conflict initiator"))?
                .to_owned();
            self.remember_unique_conflict(card, &actor, claim)?;
            self.snapshot["instances"][card]["zone"] = "support".into();
            self.snapshot["instances"][card]["faceDown"] = true.into();
        }
        self.snapshot["pending"] = prompt;
        self.snapshot["nextSerial"] = (serial + 1).into();
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn submit_declaration(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.declaration_board().filter(|_| args.is_object()) else {
            return Ok(Admission::NeedsGameplay);
        };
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
        if pending["kind"] == FACTION_TARGET
            && let Some([option]) = args["optionIds"].as_array().map(Vec::as_slice)
            && pending["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|entry| entry["id"] == *option))
            && self.reviewed_faction_target_is_current(actor, pending, option) == Some(false)
        {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "That conflict target or entry is no longer legal.",
            ));
        }
        if !self.matches_declaration_prompt(&board)? {
            return Ok(Admission::NeedsGameplay);
        }
        let DeclarationBoard {
            order,
            cursor,
            sequence,
            serial,
        } = board;
        let name = self.snapshot["factions"][order[cursor]]["displayName"]
            .as_str()
            .unwrap_or(actor);
        let choosing_war = pending["kind"] == "war-target";
        let choosing_asset = pending["kind"] == IN_PLAY_TARGET;
        let choosing_faction = pending["kind"] == FACTION_TARGET;
        let staged_card = pending["questionSourceId"]
            .as_str()
            .filter(|_| choosing_war || choosing_asset || choosing_faction)
            .map(str::to_owned);
        let staged_card = staged_card.as_deref();
        let options = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [option] = options else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !pending["options"]
            .as_array()
            .expect("validated declaration options")
            .iter()
            .any(|entry| &entry["id"] == option)
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        // TypeScript lists ordinary declarations even when Shine in the Night
        // rejects their submission. Keep the visible menu and command error in parity.
        if pending["kind"] == "declare"
            && option != "decline"
            && !self.may_declare_during_conflict_restriction(actor)
        {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Only the Shine in the Night initiator may declare conflicts this turn.",
            ));
        }
        // TypeScript consumes Unique before it creates the target choice or conflict ID.
        let claim = option
            .as_str()
            .and_then(|option| option.strip_prefix("declare:"))
            .and_then(|card| self.basic_conflict_card_behavior(card))
            .is_some_and(|(definition, _)| definition["identityClass"] == "unique")
            .then_some(serial);
        let mut serial = serial
            .checked_add(u64::from(claim.is_some()))
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let war_opponent = if choosing_war {
            option.as_str().map(str::to_owned)
        } else if option == "declare-war" {
            let Some(prompt) = self.basic_war_target_prompt(actor, name, sequence, serial) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(targets) = prompt["options"].as_array() else {
                return Ok(Admission::NeedsGameplay);
            };
            if let [sole] = targets.as_slice() {
                let Some(opponent) = sole["id"].as_str() else {
                    return Ok(Admission::NeedsGameplay);
                };
                Some(opponent.to_owned())
            } else {
                if targets.is_empty() {
                    return Ok(Admission::NeedsGameplay);
                }
                return self.stage_declaration_target(
                    (order[cursor], serial),
                    None,
                    prompt,
                    command_id,
                    args,
                );
            }
        } else {
            None
        };
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let count = self.snapshot["conflicts"]
            .as_array()
            .expect("validated conflicts")
            .len();
        let mut war_summary = None;
        let mut automatic_faction_target = false;
        let conflict = if choosing_faction {
            let Some((source, target)) = staged_card.zip(
                option
                    .as_str()
                    .and_then(|id| id.strip_prefix("faction-target:")),
            ) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(mut record) =
                self.basic_card_conflict(actor, source, serial, count, (turn, false), None)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(label) = self.snapshot["factions"]
                .as_array()
                .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == target))
                .and_then(|seat| seat["displayName"].as_str())
            else {
                return Ok(Admission::NeedsGameplay);
            };
            record["targetFactionSeat"] = target.into();
            war_summary = Some(format!("{name} targets {label}."));
            Some((Some(source), record))
        } else if choosing_asset {
            let Some(source) = staged_card else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(target) = option
                .as_str()
                .and_then(|id| id.strip_prefix("any-play-target:"))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(mut record) =
                self.basic_card_conflict(actor, source, serial, count, (turn, false), None)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let card = &self.snapshot["instances"][target];
            record["targetCardId"] = target.into();
            record["targetCardGeneration"] = card["entryGeneration"].clone();
            let chosen = pending["options"]
                .as_array()
                .and_then(|options| options.iter().find(|entry| entry["id"] == *option))
                .and_then(|entry| entry["label"].as_str())
                .ok_or(KernelError::InvalidSnapshot("conflict target label"))?;
            let label = if chosen == "Face-down agenda" {
                "a face-down agenda"
            } else {
                chosen
            };
            war_summary = Some(format!("{name} targets {label}."));
            Some((Some(source), record))
        } else if let Some(target) = war_opponent.as_deref() {
            let Some((opponent, location, target_name)) = self.basic_military_target(target) else {
                return Ok(Admission::NeedsGameplay);
            };
            war_summary = Some(format!(
                "{name} declares war conflict against {target_name}."
            ));
            let record = if let Some(card) = staged_card {
                let Some(record) = self.basic_card_conflict(
                    actor,
                    card,
                    serial,
                    count,
                    (turn, false),
                    Some((opponent, location)),
                ) else {
                    return Ok(Admission::NeedsGameplay);
                };
                record
            } else {
                Self::basic_war_conflict(actor, opponent, location, serial, count, turn)
            };
            Some((staged_card, record))
        } else if option == "decline" {
            None
        } else {
            let card = option
                .as_str()
                .and_then(|option| option.strip_prefix("declare:"))
                .expect("validated declaration option");
            let Some((_, behavior)) = self.basic_conflict_card_behavior(card) else {
                return Ok(Admission::NeedsGameplay);
            };
            // Printed declarations can still be offered to an ordinary faction.
            // The faction requirement is enforced when the player submits it.
            if behavior["conflict"]["requireDrakhFaction"] == true
                && self.basic_is_drakh(actor) == Some(false)
            {
                return Ok(self.reject_command(
                    command_id,
                    "illegal",
                    "Only a Drakh faction may initiate this conflict.",
                ));
            }
            let Some(mut conflict) =
                self.basic_card_conflict(actor, card, serial, count, (turn, false), None)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            if behavior["conflict"]["targetAnyInPlay"] == true {
                let Some(prompt) = self.printed_asset_target_prompt(actor, card, sequence, serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                return self.stage_declaration_target(
                    (order[cursor], serial),
                    Some((card, claim)),
                    prompt,
                    command_id,
                    args,
                );
            }
            if behavior["conflict"]["targetFaction"].is_object() {
                let Some(prompt) =
                    self.printed_faction_target_prompt(actor, card, sequence, serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                let Some(options) = prompt["options"].as_array() else {
                    return Ok(Admission::NeedsGameplay);
                };
                match options.as_slice() {
                    [] => {
                        return Ok(self.reject_command(
                            command_id,
                            "illegal",
                            "There is no legal faction target for that conflict.",
                        ));
                    }
                    [target] => {
                        let Some((seat, label)) = target["id"]
                            .as_str()
                            .and_then(|id| id.strip_prefix("faction-target:"))
                            .zip(target["label"].as_str())
                        else {
                            return Ok(Admission::NeedsGameplay);
                        };
                        serial += 1;
                        conflict["id"] = format!("conflict-{serial}").into();
                        conflict["targetFactionSeat"] = seat.into();
                        war_summary = Some(format!("{name} targets {label}."));
                        automatic_faction_target = true;
                    }
                    _ => {
                        return self.stage_declaration_target(
                            (order[cursor], serial),
                            Some((card, claim)),
                            prompt,
                            command_id,
                            args,
                        );
                    }
                }
            }
            if printed_military_needs_target(&behavior["conflict"]) {
                let Some(targets) = self.basic_printed_military_targets(actor, turn, None) else {
                    return Ok(Admission::NeedsGameplay);
                };
                if let [sole] = targets.as_slice() {
                    let Some((defender, location, target_name)) = sole["id"]
                        .as_str()
                        .and_then(|id| self.basic_military_target(id))
                    else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    let Some(targeted) = self.basic_card_conflict(
                        actor,
                        card,
                        serial,
                        count,
                        (turn, false),
                        Some((defender, location)),
                    ) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    conflict = targeted;
                    war_summary = Some(format!(
                        "{name} declares war conflict against {target_name}."
                    ));
                } else if !targets.is_empty() {
                    let Some(prompt) = self.basic_printed_military_target_prompt(
                        actor,
                        card,
                        (sequence, serial),
                        &conflict,
                        None,
                    ) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    return self.stage_declaration_target(
                        (order[cursor], serial),
                        Some((card, claim)),
                        prompt,
                        command_id,
                        args,
                    );
                } else {
                    return Ok(self.reject_command(
                        command_id,
                        "illegal",
                        "No legal Military target (non-aggression or no enemies).",
                    ));
                }
            }
            Some((Some(card), conflict))
        };
        let override_payment = conflict
            .as_ref()
            .is_some_and(|(_, record)| record.get("isaOverridePayment").is_some());
        let backup_override =
            (override_payment || self.action_round_skip_due()).then(|| self.snapshot.clone());
        let result = (|| {
            let first_action_before_discards = if override_payment
                && cursor + 1 == order.len()
                && self.snapshot["babylon5Influence"] == 6
            {
                let chooser = self.snapshot["initiative"][0]
                    .as_str()
                    .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?;
                let Some(action) = self.plan_basic_action(
                    chooser,
                    None,
                    conflict.as_ref().map(|(_, record)| record),
                ) else {
                    return Ok(Admission::NeedsGameplay);
                };
                Some(action)
            } else {
                None
            };
            let mut discard_batches = Vec::new();
            if let Some((_, record)) = conflict.as_ref().filter(|_| override_payment) {
                let Some(batches) = self.apply_basic_isa_override(record) else {
                    return Ok(Admission::NeedsGameplay);
                };
                discard_batches = batches;
                self.snapshot["conflicts"]
                    .as_array_mut()
                    .ok_or(KernelError::InvalidSnapshot("conflicts"))?
                    .push(record.clone());
            }
            let mut skipped = Vec::new();
            let mut next = None;
            for (next_cursor, &seat_index) in order.iter().enumerate().skip(cursor + 1) {
                let seat = &self.snapshot["factions"][seat_index];
                let id = seat["seatId"].as_str().expect("validated seat");
                let pending_conflict = conflict.as_ref().and_then(|(source, _)| *source);
                let Some(declarations) =
                    self.basic_declaration_options_after(id, pending_conflict)?
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                if declarations.is_empty() {
                    skipped.push((seat_index, id.to_owned()));
                    continue;
                }
                let name = seat["displayName"].as_str().unwrap_or(id).to_owned();
                next = Some((next_cursor, id.to_owned(), name, declarations));
                break;
            }

            let mut new_serial = serial + u64::from(conflict.is_some()) + skipped.len() as u64;
            let after_declaration = sequence
                + u64::from(automatic_faction_target)
                + u64::from(war_summary.is_some())
                + u64::from(override_payment);
            let new_sequence = after_declaration + skipped.len() as u64;
            if new_serial >= MAX_SAFE_INTEGER {
                return Err(KernelError::InvalidSnapshot("nextSerial"));
            }
            if new_sequence > MAX_SAFE_INTEGER {
                return Err(KernelError::InvalidSnapshot("sequence"));
            }
            let action = if next.is_none() {
                let first_seat = self.snapshot["initiative"][0]
                    .as_str()
                    .expect("validated initiative");
                let Some(action) = first_action_before_discards.or_else(|| {
                    self.plan_basic_action(
                        first_seat,
                        None,
                        conflict
                            .as_ref()
                            .filter(|_| !override_payment)
                            .map(|(_, record)| record),
                    )
                }) else {
                    return Ok(Admission::NeedsGameplay);
                };
                action.check_counters(new_sequence, new_serial)?;
                Some(action)
            } else {
                None
            };
            let version = self.next_version()?;
            let backup = action
                .as_ref()
                .filter(|action| action.is_forced_pass())
                .map(|_| self.snapshot.clone());

            self.snapshot["currentArgs"] = args.clone();
            if let Some((card, record)) = conflict {
                self.snapshot["factions"][order[cursor]]["conflictDeclared"] = true.into();
                if let Some(card) = card {
                    self.remember_unique_conflict(card, actor, claim)?;
                    self.snapshot["instances"][card]["zone"] = "support".into();
                    self.snapshot["instances"][card]["faceDown"] = true.into();
                }
                if !override_payment {
                    self.snapshot["conflicts"]
                        .as_array_mut()
                        .expect("validated conflicts")
                        .push(record);
                }
            } else {
                self.record_decline(order[cursor]);
            }
            if automatic_faction_target {
                self.append_automatic_choice(actor, actor, "public", sequence + 1);
            }
            if let Some(summary) = war_summary {
                self.append_public_event(
                    actor,
                    summary,
                    after_declaration - u64::from(override_payment),
                );
            }
            if override_payment {
                self.append_public_event(actor, "Babylon 5 loses 1 influence for an Alliance Superfleet Military declaration override.".into(), after_declaration);
            }
            if !discard_batches.is_empty() && !skipped.is_empty() {
                // The next declaration prompt exists before its determined decline runs.
                // A simultaneous discard can suspend the command between those steps.
                self.snapshot["cursor"] = (cursor + 1).into();
                let order_serial = serial + 2;
                match self.order_isa_override_discards(
                    std::mem::take(&mut discard_batches),
                    order_serial,
                )? {
                    Some(after) => {
                        new_serial = new_serial
                            .checked_add(after - order_serial)
                            .filter(|next| *next < MAX_SAFE_INTEGER)
                            .ok_or_else(|| {
                                KernelError::InvalidSnapshot("discard decision counters")
                            })?;
                    }
                    None => return Ok(self.complete_success(command_id, version)),
                }
            }
            for (index, (seat, id)) in skipped.iter().enumerate() {
                self.record_forced_decline(*seat, id, after_declaration + 1 + index as u64);
            }
            if let Some(action) = action {
                if !self.begin_action_after_declarations(actor, action, new_sequence, new_serial)? {
                    return Ok(Admission::NeedsGameplay);
                }
            } else if let Some((cursor, next_actor, name, declarations)) = next {
                self.write_declaration_prompt(
                    cursor,
                    &next_actor,
                    &name,
                    declarations,
                    (new_sequence, new_serial),
                );
            }
            if !discard_batches.is_empty() {
                let serial = self.snapshot["nextSerial"]
                    .as_u64()
                    .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
                match self.order_isa_override_discards(discard_batches, serial)? {
                    Some(after) => self.snapshot["nextSerial"] = after.into(),
                    None => return Ok(self.complete_success(command_id, version)),
                }
            }
            self.complete_basic_action(actor, command_id, version, backup)
        })();
        if !matches!(&result, Ok(Admission::Recorded { .. }))
            && let Some(backup) = backup_override
        {
            self.snapshot = backup;
        }
        result
    }

    fn order_isa_override_discards(
        &mut self,
        batches: Vec<(String, Vec<Value>)>,
        mut serial: u64,
    ) -> Result<Option<u64>, KernelError> {
        for (owner, cards) in batches {
            let ids: Vec<_> = cards
                .iter()
                .map(|card| card["instanceId"].clone())
                .collect();
            let (next, suspended) =
                self.settle_basic_discard_orders(vec![(owner.clone(), cards)], serial)?;
            self.snapshot["activeSeat"] = owner.into();
            if let Some(mut frame) = suspended {
                frame["pendingIds"] = json!(ids);
                let prompt = self
                    .basic_discard_order_prompt(&frame, next)
                    .ok_or_else(|| KernelError::InvalidSnapshot("discard order"))?;
                self.snapshot["discardCommandContinuation"] = frame;
                self.snapshot["pending"] = prompt;
                self.snapshot["nextSerial"] = (next + 1).into();
                return Ok(None);
            }
            serial = next;
        }
        Ok(Some(serial))
    }

    pub(crate) fn basic_superfleet_discard_choices(&self) -> Option<u64> {
        let action_pending = match self.snapshot["pending"]["kind"].as_str()? {
            "declare" => false,
            "action" => true,
            _ => return None,
        };
        let conflict = self.snapshot["conflicts"].as_array()?.last()?;
        if conflict["declaredTurn"] != self.snapshot["turn"]
            || conflict.get("isaOverridePayment").is_none()
        {
            return None;
        }
        let cutoff = conflict["id"]
            .as_str()?
            .strip_prefix("conflict-")?
            .parse::<u64>()
            .ok()?;
        let actor_position = self.snapshot["initiative"]
            .as_array()?
            .iter()
            .position(|seat| *seat == conflict["initiatorSeat"])?;
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        if action_pending {
            if cursor != 0
                || actor_position + 1 != self.snapshot["initiative"].as_array()?.len()
                || self.snapshot["actionChances"]
                    .as_object()?
                    .values()
                    .any(|chance| chance["turn"] == self.snapshot["turn"])
            {
                return None;
            }
        } else if actor_position + 1 != cursor {
            return None;
        }
        let instances = self.snapshot["instances"].as_object()?;
        let mut affected_owner = false;
        let mut choices = 0u64;
        for (id, card) in instances {
            let Some(host) = card["attachedTo"].as_str() else {
                continue;
            };
            let fleet = instances.get(host)?;
            if self.basic_discarded_superfleet_flagship(id, card).is_some()
                && self
                    .basic_retired_superfleet_at(host, fleet, cutoff)
                    .is_some()
                && self
                    .basic_retired_superfleet_at(host, fleet, cutoff.checked_add(1)?)
                    .is_none()
            {
                choices = choices.checked_add(1)?;
                affected_owner |= card["ownerSeat"] == self.snapshot["activeSeat"];
            }
        }
        if choices > 0 && affected_owner {
            return Some(choices);
        }
        if action_pending
            && choices == 0
            && instances.iter().any(|(id, card)| {
                self.basic_discarded_superfleet(id, card).is_some()
                    && self.basic_retired_superfleet_at(id, card, cutoff).is_some()
                    && self
                        .basic_retired_superfleet_at(id, card, cutoff + 1)
                        .is_none()
            })
        {
            return Some(0);
        }
        None
    }

    fn apply_basic_isa_override(&mut self, conflict: &Value) -> Option<Vec<(String, Vec<Value>)>> {
        let source = conflict["isaOverridePayment"]["sourceId"].as_str()?;
        let serial = conflict["id"]
            .as_str()?
            .strip_prefix("conflict-")?
            .parse::<u64>()
            .ok()?;
        if self.basic_superfleet_override_source(conflict["initiatorSeat"].as_str()?, serial)??
            != source
        {
            return None;
        }
        let before = self.snapshot["babylon5Influence"].as_i64()?;
        if self.basic_babylon_influence_before(serial)? != before {
            return None;
        }
        let after = before.checked_sub(1)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut expired = Vec::new();
        for (id, card) in instances
            .iter()
            .filter(|(_, card)| card["zone"] == "support")
        {
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(rule) =
                crate::resident_sponsorship::basic_superfleet_rule(definition, ruleset)
            else {
                continue;
            };
            if after < rule["discardBelowBabylonInfluence"].as_i64()? {
                if card["neutralized"] != false {
                    return None;
                }
                let owner = card["ownerSeat"].as_str()?;
                let mut attachments = Vec::new();
                for (attached_id, child) in instances
                    .iter()
                    .filter(|(_, other)| other["attachedTo"] == *id)
                {
                    if child["zone"] == "discard" {
                        continue;
                    }
                    if child["ownerSeat"] != owner
                        || self.basic_attached_flagship(attached_id, child).is_none()
                        || instances
                            .values()
                            .any(|other| other["attachedTo"] == *attached_id)
                    {
                        return None;
                    }
                    attachments.push(attached_id.clone());
                }
                expired.push((id.clone(), owner.to_owned(), attachments));
            }
        }
        self.snapshot["babylon5Influence"] = after.into();
        let mut batches = Vec::new();
        for (id, owner, attachments) in expired {
            crate::resident_conflict_resolution::discard_basic_support(
                &mut self.snapshot["instances"][&id],
                3,
            );
            if attachments.is_empty() {
                self.snapshot["discardOrder"][&owner]
                    .as_array_mut()?
                    .insert(0, id.into());
                continue;
            }
            let mut batch = Vec::new();
            for child in attachments {
                let card = &mut self.snapshot["instances"][&child];
                card["zone"] = "discard".into();
                card["faceDown"] = false.into();
                card["discardedFromPlay"] = true.into();
                batch.push(json!({"instanceId":child,"generation":card["entryGeneration"]}));
            }
            batch.push(json!({"instanceId":id,"generation":3}));
            batches.push((owner, batch));
        }
        Some(batches)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reviewed_faction_target_prompt_revalidates_source_and_target_generations()
    -> Result<(), &'static str> {
        for (behavior, mark) in [
            ("conflict.attack-the-shadows", "shadow"),
            ("conflict.resist-the-vorlons", "vorlon"),
        ] {
            let mut state = ResidentMatch {
                snapshot: json!({
                    "manifest":{"rulesetId":"published-original-v1"},
                    "factions":[
                        {"seatId":"a","displayName":"A","ambassadorInstanceId":"amb-a"},
                        {"seatId":"b","displayName":"B","ambassadorInstanceId":"amb-b"},
                        {"seatId":"c","displayName":"C","ambassadorInstanceId":"amb-c"}
                    ],
                    "instances":{
                        "source":{"definitionId":"source-def","zone":"support","faceDown":true,
                            "ownerSeat":"a","controllerSeat":"a","entryGeneration":1},
                        "amb-a":{"definitionId":"unmarked","zone":"innerCircle","controllerSeat":"a","entryGeneration":1},
                        "amb-b":{"definitionId":"marked","zone":"innerCircle","controllerSeat":"b","entryGeneration":1},
                        "amb-c":{"definitionId":"marked","zone":"innerCircle","controllerSeat":"c","entryGeneration":1}
                    }
                }),
                version: 1,
                event_catalog: json!({
                    "source-def":{"primaryType":"conflict",
                        "behaviorRefsByRuleset":{"published-original-v1":behavior}},
                    "unmarked":{"primaryType":"character","startingAmbassador":true,"printedMarks":{}},
                    "marked":{"primaryType":"character","startingAmbassador":true,"printedMarks":{(mark):1}}
                }).as_object().cloned().map(Into::into),
                deck_catalog_order: None,
                sinclair_identity_keys: None,
                discard_execution: None,
            };
            let option = json!("faction-target:b");
            let prompt = state
                .printed_faction_target_prompt("a", "source", 4, 5)
                .ok_or("reviewed faction target prompt")?;
            assert_eq!(
                prompt["options"],
                json!([{"id":"faction-target:b","label":"B"},
                {"id":"faction-target:c","label":"C"}])
            );
            assert_eq!(prompt["resume"]["sourceGeneration"], 1);
            assert_eq!(prompt["resume"]["targetGenerations"], json!({}));
            assert_eq!(
                prompt["resume"]["partial"]["alternateParticipationAbilities"],
                json!(["diplomacy", "intrigue", "psi", "leadership", "military"])
            );
            assert_eq!(
                state.reviewed_faction_target_is_current("a", &prompt, &option),
                Some(true)
            );

            state.snapshot["instances"]["source"]["entryGeneration"] = 2.into();
            assert_eq!(
                state.reviewed_faction_target_is_current("a", &prompt, &option),
                Some(false)
            );
            state.snapshot["instances"]["source"]["entryGeneration"] = 1.into();
            state.snapshot["instances"]["amb-b"]["purgedPrintedMarks"] = json!({(mark):1});
            assert_eq!(
                state.reviewed_faction_target_is_current("a", &prompt, &option),
                Some(false)
            );
            state.snapshot["instances"]["amb-b"]["purgedPrintedMarks"] = json!({});

            // Seat IDs normally have no corresponding card entry. The reference
            // includes a generation if one happens to share the option's suffix.
            state.snapshot["instances"]["b"] = json!({"entryGeneration":7});
            let prompt = state
                .printed_faction_target_prompt("a", "source", 4, 5)
                .ok_or("reviewed target with a generation")?;
            assert_eq!(prompt["resume"]["targetGenerations"], json!({"b":7}));
            assert_eq!(
                state.reviewed_faction_target_is_current("a", &prompt, &option),
                Some(true)
            );
            state.snapshot["instances"]["b"]["entryGeneration"] = 8.into();
            assert_eq!(
                state.reviewed_faction_target_is_current("a", &prompt, &option),
                Some(false)
            );
        }
        Ok(())
    }
}
