use crate::ResidentMatch;
use serde_json::{Value, json};

const ABILITIES: [&str; 5] = ["diplomacy", "intrigue", "psi", "leadership", "military"];

pub(crate) fn is_construction_captain(definition: &Value, ruleset: &str) -> bool {
    let Some((sections, activated)) = activated_behavior(definition, ruleset) else {
        return false;
    };
    // General Hague and Quadrant 14 discount fleets by two; Ragesh III
    // discounts any sponsorship by one. Each rotates for a token.
    sections.keys().all(|key| {
        key == "id" || key == "constructionDiscount" || key == "character" || key == "location"
    }) && (sections.get("constructionDiscount") == Some(&json!({"amount":2,"fleetsOnly":true}))
        || (sections.contains_key("location")
            && sections.get("constructionDiscount")
                == Some(&json!({"amount":1,"fleetsOnly":false}))))
        && activated["ops"] == json!([{"op":"addConstructionToken"}])
        && activated.get("sustainedBoost").is_none()
}

pub(crate) fn is_agitator_boost(definition: &Value, ruleset: &str) -> bool {
    let Some((sections, activated)) = activated_behavior(definition, ruleset) else {
        return false;
    };
    sections.keys().all(|key| key == "id" || key == "character")
        && activated["sustainedBoost"]
            == json!({"kind":"nonzero","amount":1,"allNamed":"Narn Agitator"})
}

pub(crate) fn is_printed_ability_character(definition: &Value, ruleset: &str) -> bool {
    is_construction_captain(definition, ruleset)
        || is_agitator_boost(definition, ruleset)
        || targeted_ability_kind(definition, ruleset).is_some()
        || passive_kind(definition, ruleset).is_some()
}

pub(crate) fn ability_any_race(definition: &Value, ruleset: &str) -> bool {
    matches!(
        targeted_ability_kind(definition, ruleset),
        Some("gaim" | "psi" | "convert" | "strike")
    ) || matches!(
        passive_kind(definition, ruleset),
        Some("rogue" | "tonia" | "markab" | "lyta" | "agents" | "david" | "sara")
    ) || (passive_kind(definition, ruleset) == Some("ignore")
        && definition["printedRace"] == "Neutral")
        // A location that is not race restricted may be sponsored by any
        // faction at its printed cost.
        || (definition["primaryType"] == "location"
            && definition["raceRestricted"] == false
            && is_printed_ability_character(definition, ruleset))
}

/// Markab Fleet costs double for every faction except Non-Aligned.
pub(crate) fn sponsor_cost_factor(definition: &Value, ruleset: &str, race: &Value) -> i64 {
    if passive_kind(definition, ruleset) == Some("markab") && race != "Non-Aligned" {
        2
    } else {
        1
    }
}

pub(crate) fn supported_ability_traits(definition: &Value, ruleset: &str) -> bool {
    match targeted_ability_kind(definition, ruleset) {
        Some("lead") => definition["boldTraits"] == json!(["Grey Council Member. Worker Caste."]),
        Some("gaim") => definition["boldTraits"] == json!(["Gaim."]),
        Some("psi") => definition["boldTraits"] == json!(["Media."]),
        Some("convert" | "strike") => definition["boldTraits"]
            .as_array()
            .is_some_and(Vec::is_empty),
        Some("minbari") => {
            definition["boldTraits"] == json!(["Grey Council Member. Warrior Caste."])
        }
        Some("shadow") => definition["boldTraits"] == json!(["Warrior Caste. Ranger."]),
        Some("hyach") => definition["boldTraits"] == json!(["Hyach."]),
        _ => passive_kind(definition, ruleset).is_some(),
    }
}

fn passive_kind(definition: &Value, ruleset: &str) -> Option<&'static str> {
    let id = definition["behaviorRefsByRuleset"][ruleset].as_str()?;
    let rules = crate::deck_validation::builtin_rules().ok()?;
    let behavior = rules.resolve_behavior(id)?;
    let sections = behavior.as_object()?;
    if sections.len() != 2 || !sections.contains_key("id") {
        return None;
    }
    let empty_traits = definition["boldTraits"]
        .as_array()
        .is_some_and(Vec::is_empty);
    if let Some(fleet) = sections.get("fleet") {
        let fleet = fleet.as_object()?;
        if definition["primaryType"] != "fleet" {
            return None;
        }
        let name = definition["name"].as_str()?;
        let race = definition["printedRace"].as_str()?;
        if fleet.len() == 1
            && fleet.get("halfDamageWhenAttacked") == Some(&json!(true))
            && name == "Brakiri Cruisers"
            && race == "Non-Aligned"
            && definition["boldTraits"] == json!(["Brakiri."])
        {
            return Some("cruisers");
        }
        if fleet.len() == 1
            && fleet.get("homeDefenseOnly") == Some(&json!(true))
            && matches!(
                name,
                "Garrison Fleet" | "Picket Fleet" | "Homeworld Fleet" | "Colonial Fleet"
            )
            && empty_traits
        {
            return Some("home");
        }
        if fleet.len() == 2
            && fleet.get("homeDefenseOnly") == Some(&json!(true))
            && fleet.get("homeDefenseUnlessAtWar") == Some(&json!(true))
            && matches!(name, "Colonial Fleet" | "Homeworld Fleet")
            && empty_traits
        {
            return Some("colonial");
        }
        if fleet.len() == 2
            && fleet.get("sponsorAnyRaceAtDoubleCost") == Some(&json!(true))
            && fleet.get("attackDamageResist") == Some(&json!(2))
            && name == "Markab Fleet"
            && race == "Non-Aligned"
            && empty_traits
        {
            return Some("markab");
        }
        if fleet.len() == 1
            && fleet.get("sponsorRequireTensionTowardOtherRace") == Some(&json!(5))
            && name == "Reserve Fleet"
            && race == "Human"
            && empty_traits
        {
            return Some("reserve");
        }
        if fleet.len() == 1
            && fleet.get("discountPerInnerCircleSpecies") == Some(&json!(2))
            && name == "Rag-Tag Fleet"
            && race == "Non-Aligned"
            && empty_traits
        {
            return Some("ragtag");
        }
        if fleet.len() == 1
            && fleet.get("attackDamageResistPerEnhancement") == Some(&json!(1))
            && name == "Force Omega"
            && race == "Drakh"
            && empty_traits
        {
            return Some("omega");
        }
        if fleet.len() == 1
            && fleet.get("participationRequiresPriorFleetSameRole") == Some(&json!(true))
            && name == "Third Battle Fleet"
            && race == "Centauri"
            && empty_traits
        {
            return Some("third");
        }
        if fleet.len() == 1
            && fleet.get("sponsorRequireIsaOrVorlonMarks") == Some(&json!(3))
            && name == "Warlock Destroyers"
            && race == "Human"
            && empty_traits
        {
            return Some("warlock");
        }
        return None;
    }
    if let Some(group) = sections.get("group") {
        let group = group.as_object()?;
        if definition["primaryType"] != "group" || group.len() != 1 || !empty_traits {
            return None;
        }
        let name = definition["name"].as_str()?;
        if group.get("abilityAura")
            == Some(
                &json!({"ability":"intrigue","amount":1,"printedRace":"Human","minPrintedAbility":2}),
            )
            && name == "Special Intelligence"
            && definition["printedRace"] == "Human"
        {
            return Some("intel");
        }
        if group.get("controlledCharactersAttackDamageResist")
            == Some(&json!({"amount":1,"requireNoMark":"strife"}))
            && name == "Monks"
            && definition["printedRace"].is_null()
        {
            return Some("monks");
        }
        if group.get("characterAbilityAuras")
            == Some(&json!([
                {"abilities":["leadership"],"amount":1,"whileControllerTargetOfWar":true}
            ]))
            && name == "Motivated Leaders"
            && definition["printedRace"].is_null()
        {
            return Some("motivated");
        }
        if group.get("sponsorDiscountLeadershipCharacters") == Some(&json!(2))
            && name == "War College"
            && definition["printedRace"].is_null()
        {
            return Some("college");
        }
        return None;
    }
    if let Some(location) = sections.get("location") {
        let location = location.as_object()?;
        if definition["primaryType"] != "location" || location.len() != 1 {
            return None;
        }
        let name = definition["name"].as_str()?;
        let race = definition["printedRace"].as_str()?;
        if location.get("characterSponsorDiscount")
            == Some(&json!({"amount":1,"usableWhileCaptured":true}))
            && name == "Melat"
            && race == "Non-Aligned"
            && definition["boldTraits"] == json!(["Pak'ma'ra Homeworld."])
        {
            return Some("melat");
        }
        if location.get("characterSponsorDiscount")
            == Some(&json!({"amount":2,"unlessRaceAmbassadorInPlay":true}))
            && name == "Minbari Protectorate"
            && race == "Minbari"
            && empty_traits
        {
            return Some("protectorate");
        }
        if location.get("halveEnhancementSponsorCost") == Some(&json!(true))
            && name == "Tolonius VII"
            && race == "Centauri"
            && empty_traits
        {
            return Some("tolonius");
        }
        return None;
    }
    let character = sections.get("character")?.as_object()?;
    if character.len() == 2
        && character.get("attackBonusPerTeepNeutralizedThisTurn") == Some(&json!(2))
        && character.get("extraSevereOnNeutralization") == Some(&json!(1))
        && definition["name"] == "Sara"
        && definition["printedRace"] == "Neutral"
        && empty_traits
    {
        return Some("sara");
    }
    if character.len() == 1
        && character.get("participationAvoidPsiCorps") == Some(&json!(true))
        && definition["name"] == "Miss Constance"
        && definition["printedRace"] == "Human"
        && definition["boldTraits"] == json!(["Mercenary."])
    {
        return Some("constance");
    }
    if character.len() == 1
        && character.get("innerCircleAbilityAura")
            == Some(&json!({"ability":"diplomacy","amount":-1,"excludeTrait":"Pak'ma'ra"}))
        && definition["name"] == "Luhf/Syhf"
        && definition["printedRace"] == "Non-Aligned"
        && definition["boldTraits"] == json!(["Pak'ma'ra."])
    {
        return Some("luhf");
    }
    if character.len() == 1
        && character.get("readyCharacterAbilityAura")
            == Some(
                &json!({"ability":"intrigue","amount":-1,"printedRace":"Centauri","zone":"support"}),
            )
        && definition["name"] == "Minister Virini"
        && definition["printedRace"] == "Centauri"
        && empty_traits
    {
        return Some("virini");
    }
    if character.len() == 1
        && character.get("countedAbilityModifiers")
            == Some(&json!([
                {"ability":"diplomacy","amount":1,"trait":"Wife of Londo"},
                {"ability":"intrigue","amount":1,"trait":"Wife of Londo"},
                {"ability":"diplomacy","amount":-1,"trait":"Wife of Londo","otherFaction":true},
                {"ability":"intrigue","amount":-1,"trait":"Wife of Londo","otherFaction":true}
            ]))
        && definition["name"] == "Lady Daggair"
        && definition["printedRace"] == "Centauri"
        && definition["boldTraits"] == json!(["Wife of Londo."])
    {
        return Some("daggair");
    }
    if character.len() == 1
        && character.get("cannotAttack") == Some(&json!(true))
        && definition["name"] == "Talia Winters"
        && definition["printedRace"] == "Human"
        && empty_traits
    {
        return Some("attack");
    }
    if character.len() == 2
        && character.get("cannotAttack") == Some(&json!(true))
        && character.get("cannotBeAttacked") == Some(&json!(true))
        && definition["name"] == "Minister Verano"
        && definition["printedRace"] == "Centauri"
        && empty_traits
    {
        return Some("both");
    }
    if character.len() == 1
        && character.get("attackDamageResist") == Some(&json!(3))
        && definition["name"] == "Rogue Telepath"
        && definition["printedRace"] == "Neutral"
        && empty_traits
    {
        return Some("rogue");
    }
    if character.len() == 1
        && character.get("ledFleetAttackDamageResist") == Some(&json!(1))
        && definition["name"] == "Warren Keffer"
        && definition["printedRace"] == "Human"
        && empty_traits
    {
        return Some("keffer");
    }
    if character.len() == 1
        && character.get("abilityPerInnerCircle")
            == Some(&json!({"ability":"diplomacy","trait":"Grey Council Member"}))
        && definition["name"] == "Grey Council Servitor"
        && definition["printedRace"] == "Minbari"
        && definition["boldTraits"] == json!(["Worker Caste."])
    {
        return Some("servitor");
    }
    if character.len() == 1
        && character.get("abilityPerInnerCircle")
            == Some(&json!({"ability":"intrigue","race":"Human"}))
        && definition["name"] == "Zack Allan"
        && definition["printedRace"] == "Human"
        && empty_traits
    {
        return Some("zack");
    }
    if character.len() == 1
        && character.get("abilityWhile")
            == Some(&json!({"ability":"diplomacy","amount":2,"whileAtWar":true}))
        && definition["name"] == "Tonia Wallis"
        && definition["printedRace"] == "Neutral"
        && definition["boldTraits"] == json!(["Media."])
    {
        return Some("tonia");
    }
    if character.len() == 1
        && character.get("extraSevereOnNeutralization") == Some(&json!(1))
        && definition["name"] == "Dhaliri"
        && definition["printedRace"] == "Minbari"
        && definition["boldTraits"] == json!(["Grey Council Member. Religious Caste."])
    {
        return Some("dhaliri");
    }
    if character.len() == 1
        && character.get("cannotPromote") == Some(&json!(true))
        && definition["name"] == "Telepath for Hire"
        && definition["printedRace"] == "Centauri"
        && definition["boldTraits"] == json!(["Mercenary."])
    {
        return Some("hire");
    }
    if character.len() == 1
        && character.get("ignoresDamageAbilityReduction") == Some(&json!(true))
        && matches!(
            (
                definition["name"].as_str(),
                definition["printedRace"].as_str()
            ),
            (Some("Julie Musante"), Some("Human")) | (Some("Cynthia & Rosa"), Some("Neutral"))
        )
        && empty_traits
    {
        return Some("ignore");
    }
    if character.len() == 1
        && character.get("abilityWhile")
            == Some(&json!({
                "ability":"leadership","amount":1,"whileLeading":true,
                "leadingFleetRace":"Non-Aligned","leadingFleetTrait":"Drazi"
            }))
        && definition["name"] == "Harkar"
        && definition["printedRace"] == "Non-Aligned"
        && definition["boldTraits"] == json!(["Drazi."])
    {
        return Some("harkar");
    }
    if character.len() == 1
        && character.get("abilityWhile")
            == Some(&json!({
                "ability":"leadership","amount":1,"whileLeading":true,
                "leadingFleetName":"Warleader's Fleet"
            }))
        && definition["name"] == "Warleader Shakiri"
        && definition["printedRace"] == "Minbari"
        && definition["boldTraits"] == json!(["Minbari Warleader. Warrior Caste."])
    {
        return Some("shakiri");
    }
    if character.len() == 2
        && character.get("cannotAttack") == Some(&json!(true))
        && character.get("sponsorDiscountOwnUnrestRace") == Some(&json!("Human"))
        && definition["name"] == "Sarah"
        && definition["printedRace"] == "Human"
        && empty_traits
    {
        return Some("sarah");
    }
    if character.len() == 1
        && character.get("maxDamageWhenAttackedExceptPsi") == Some(&json!(1))
        && definition["name"] == "Matthew Stoner"
        && definition["printedRace"] == "Human"
        && definition["boldTraits"] == json!(["Psi Corps Character."])
    {
        return Some("stoner");
    }
    if character.len() == 1
        && character.get("participationRequiresOwnOrTargetedConflict") == Some(&json!(true))
        && definition["name"] == "David"
        && definition["printedRace"] == "Neutral"
        && empty_traits
    {
        return Some("david");
    }
    if character.len() == 1
        && character.get("cannotSustainLeadingDamagedFleet") == Some(&json!(true))
        && definition["name"] == "Ambitious Captain"
        && definition["printedRace"] == "Centauri"
        && empty_traits
    {
        return Some("ambitious");
    }
    if character.len() == 2
        && character.get("sponsorAtNormalCostIfIsa") == Some(&json!(true))
        && character.get("attackModifiers")
            == Some(&json!({"ability":"psi","outgoing":2,"resist":2}))
        && definition["name"] == "Mr. Jones"
        && definition["printedRace"] == "Human"
        && empty_traits
    {
        return Some("jones");
    }
    if character.len() == 1
        && character.get("sponsorDiscountPerFactionMark") == Some(&json!("vorlon"))
        && definition["name"] == "Lyta Alexander"
        && definition["printedRace"] == "Neutral"
        && empty_traits
    {
        return Some("lyta");
    }
    if character.len() == 2
        && character.get("ignoresDamageAbilityReduction") == Some(&json!(true))
        && character.get("abilityPerMarksInPlay")
            == Some(&json!({"ability":"intrigue","mark":"conspiracy","per":2}))
        && definition["name"] == "Agents Durkani & Lyssa"
        && definition["printedRace"] == "Neutral"
        && definition["boldTraits"] == json!(["Explorer."])
    {
        return Some("agents");
    }
    if character.len() == 1
        && character.get("firstStrike") == Some(&json!(true))
        && definition["name"] == "Draal"
        && definition["printedRace"] == "Minbari"
        && definition["boldTraits"] == json!(["Religious Caste."])
    {
        return Some("draal");
    }
    None
}

impl ResidentMatch {
    /// Telepath for Hire cannot become an Inner Circle character.
    pub(crate) fn printed_cannot_promote(&self, card: &Value) -> bool {
        card["textBlank"] != true && self.printed_attack_ban(card) == Some("hire")
    }

    /// Brakiri Cruisers halve attack damage they suffer, rounded up.
    pub(crate) fn printed_half_damage(&self, card: &Value) -> bool {
        card["textBlank"] != true && self.printed_attack_ban(card) == Some("cruisers")
    }

    /// Dhaliri and Sara suffer one more point of severe damage when
    /// neutralized.
    pub(crate) fn neutralization_extra_severe(&self, card: &Value) -> u64 {
        u64::from(
            card["textBlank"] != true
                && matches!(self.printed_attack_ban(card), Some("dhaliri" | "sara")),
        )
    }

    /// Damage Sara adds to an attack she makes: two for each character her
    /// controller has in play that was neutralized earlier this turn and had
    /// Psi before it was damaged. Only neutralizations recorded before the
    /// attack count. A neutralization with no recorded position, or a Psi
    /// that cannot be derived for an earlier turn, is refused.
    pub(crate) fn teep_attack_bonus(
        &self,
        attacker: &Value,
        turn: u64,
        sequence: u64,
    ) -> Option<u64> {
        if attacker["textBlank"] == true || self.printed_attack_ban(attacker) != Some("sara") {
            return Some(0);
        }
        let controller = attacker["controllerSeat"].as_str()?;
        let current = self.snapshot["turn"].as_u64()?;
        let catalog = self.event_catalog.as_deref()?;
        let mut teeps = 0u64;
        for (id, other) in self.snapshot["instances"].as_object()? {
            if other["controllerSeat"] != controller
                || !matches!(other["zone"].as_str(), Some("support" | "innerCircle"))
                || other["neutralizedAtTurn"].as_u64() != Some(turn)
                || other["neutralizedAtGeneration"]
                    .as_u64()
                    .is_some_and(|generation| Some(generation) != other["entryGeneration"].as_u64())
                || catalog.get(other["definitionId"].as_str()?)?["primaryType"] != "character"
            {
                continue;
            }
            if other["neutralizedAtSequence"].as_u64()? >= sequence {
                continue;
            }
            if turn != current {
                return None;
            }
            if self.undamaged_strength(id, "psi", turn)? > 0 {
                teeps = teeps.checked_add(1)?;
            }
        }
        teeps.checked_mul(2)
    }

    /// True when an in-play attachment stops the host's abilities increasing.
    fn host_blocks_increases(&self, host: &str) -> Option<bool> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let rules = crate::deck_validation::builtin_rules().ok()?;
        for card in self.snapshot["instances"].as_object()?.values() {
            if card["attachedTo"] != host
                || card["neutralized"] == true
                || card["textBlank"] == true
                || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str() else {
                continue;
            };
            if rules.resolve_behavior(reference)?["aftermath"]["hostCannotIncreaseAbilitiesExceptHealing"]
                == true
            {
                return Some(true);
            }
        }
        Some(false)
    }

    /// Damage this card ignores in each attack it suffers (Rogue Telepath).
    pub(crate) fn printed_attack_resist(&self, card: &Value) -> u64 {
        if card["textBlank"] == true {
            return 0;
        }
        match self.printed_attack_ban(card) {
            Some("rogue") => 3,
            Some("markab") => 2,
            _ => 0,
        }
    }

    /// True when the card's damage does not lower its abilities (Julie Musante,
    /// Cynthia & Rosa). Neutralization still zeroes every ability.
    pub(crate) fn ignores_damage_reduction(&self, card: &Value) -> bool {
        card["textBlank"] != true
            && matches!(self.printed_attack_ban(card), Some("ignore" | "agents"))
    }

    /// Draal strikes before the other side of an attack answers.
    pub(crate) fn has_first_strike(&self, card: &Value) -> bool {
        card["textBlank"] != true && self.printed_attack_ban(card) == Some("draal")
    }

    /// Most damage a card suffers from one attack made with `ability`
    /// (Matthew Stoner: one, except from Psi attacks). Applies after every
    /// reduction and only to the attacked card.
    pub(crate) fn attacked_damage_cap(&self, card: &Value, ability: &str) -> Option<u64> {
        (card["textBlank"] != true
            && ability != "psi"
            && self.printed_attack_ban(card) == Some("stoner"))
        .then_some(1)
    }

    /// `(outgoing, resist)` Mr. Jones gains in an attack made with `ability`,
    /// whether he attacks or answers.
    pub(crate) fn psi_attack_modifier(&self, card: &Value, ability: &str) -> (u64, u64) {
        if card["textBlank"] != true
            && ability == "psi"
            && self.printed_attack_ban(card) == Some("jones")
        {
            (2, 2)
        } else {
            (0, 0)
        }
    }

    /// Ambitious Captain cannot sustain leading a fleet that has any damage.
    pub(crate) fn cannot_sustain_leading(&self, leader: &Value, fleet: &Value) -> bool {
        leader["textBlank"] != true
            && self.printed_attack_ban(leader) == Some("ambitious")
            && (fleet["normalDamage"] != 0 || fleet["severeDamage"] != 0)
    }

    /// True when the conflict was declared by the seat or aims at it, its
    /// race, a location it controls or a card it controls. An archived
    /// conflict cannot prove who controlled a target then, so it is `None`.
    fn conflict_involves_seat(&self, conflict: &Value, seat: &str, archived: bool) -> Option<bool> {
        if conflict["initiatorSeat"] == seat {
            return Some(true);
        }
        let seat_race = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|faction| faction["seatId"] == seat)?["race"]
            .as_str()?;
        if conflict["targetFactionSeat"] == seat
            || conflict["pairTargets"]
                .as_array()
                .is_some_and(|targets| targets.iter().any(|target| target == seat))
            || conflict["targetRace"].as_str() == Some(seat_race)
        {
            return Some(true);
        }
        if archived {
            return None;
        }
        let controlled = |key: &str| {
            conflict[key].as_str().is_some_and(|id| {
                let target = &self.snapshot["instances"][id];
                target["controllerSeat"] == seat && target["uncontrolledGlobal"] != true
            })
        };
        Some(controlled("targetLocationId") || controlled("targetCardId"))
    }

    /// David takes part, or leads a fleet that does, only in a conflict its
    /// controller declared or that targets the controller. `false` also covers
    /// anything an archived conflict cannot prove.
    pub(crate) fn participation_admits(
        &self,
        card: &Value,
        conflict: &Value,
        archived: bool,
    ) -> bool {
        self.participation_admits_as(card, conflict, None, archived)
    }

    /// As [`Self::participation_admits`], knowing the role the card would take
    /// (`None` for a leader, which no role restriction touches).
    /// Miss Constance cannot oppose a conflict a Psi Corps faction declared,
    /// nor support one that targets a Psi Corps faction or card.
    pub(crate) fn participation_admits_as(
        &self,
        card: &Value,
        conflict: &Value,
        role: Option<&str>,
        archived: bool,
    ) -> bool {
        if card["textBlank"] == true {
            return true;
        }
        match self.printed_attack_ban(card) {
            Some("david") => card["controllerSeat"]
                .as_str()
                .and_then(|seat| self.conflict_involves_seat(conflict, seat, archived))
                .unwrap_or(false),
            Some("constance") => {
                // Joining as a fleet's leader is judged by the printed
                // participation text alone, not by this role restriction.
                let oppose = role == Some("oppose");
                let support = role == Some("support");
                (!oppose
                    || self
                        .seat_is_psi_corps(conflict["initiatorSeat"].as_str())
                        .is_some_and(|psi_corps| !psi_corps))
                    && (!support
                        || (self
                            .seat_is_psi_corps(conflict["targetFactionSeat"].as_str())
                            .is_some_and(|psi_corps| !psi_corps)
                            && self
                                .conflict_target_psi_corps(conflict)
                                .is_some_and(|psi_corps| !psi_corps)))
            }
            _ => true,
        }
    }

    /// Whether a seat is a Psi Corps faction; no seat named is not one. A
    /// seat flag that is not a boolean cannot be read.
    fn seat_is_psi_corps(&self, seat: Option<&str>) -> Option<bool> {
        let Some(seat) = seat else {
            return Some(false);
        };
        match &self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|faction| faction["seatId"] == seat)?["psiCorps"]
        {
            Value::Bool(flag) => Some(*flag),
            Value::Null => Some(false),
            _ => None,
        }
    }

    /// Whether the card a conflict targets is a Psi Corps card: printed Psi
    /// Corps race, trait or card flag. Rewritten traits and anything that
    /// could change the answer are refused.
    fn conflict_target_psi_corps(&self, conflict: &Value) -> Option<bool> {
        let Some(id) = conflict["targetCardId"].as_str() else {
            return Some(false);
        };
        let Some(card) = self.snapshot["instances"].get(id) else {
            return Some(false);
        };
        if conflict["targetCardGeneration"]
            .as_u64()
            .is_some_and(|generation| Some(generation) != card["entryGeneration"].as_u64())
        {
            return Some(false);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        if self.traits_rewritten(id, card, definition)? {
            return None;
        }
        let behavior = match definition["behaviorRefsByRuleset"][ruleset].as_str() {
            Some(reference) => Some(
                crate::deck_validation::builtin_rules()
                    .ok()?
                    .resolve_behavior(reference)?,
            ),
            None => None,
        };
        let flagged = |section: &str, key: &str| {
            behavior
                .as_ref()
                .is_some_and(|behavior| behavior[section][key] == true)
        };
        if card["textBlank"] != true && flagged("character", "cannotBePsiCorps") {
            return Some(false);
        }
        let psi_corps = definition["printedRace"] == "Psi Corps"
            || definition["boldTraits"].as_array()?.iter().any(|name| {
                name.as_str()
                    .is_some_and(|text| text.to_ascii_lowercase().contains("psi corps"))
            })
            || ["agenda", "group", "fleet", "enhancement"]
                .iter()
                .any(|section| flagged(section, "psiCorpsCard"));
        // An attached enhancement can say its host cannot be Psi Corps; the
        // port does not read that, so a Psi Corps answer with any attachment
        // in play is refused rather than guessed.
        if psi_corps
            && self.snapshot["instances"]
                .as_object()?
                .values()
                .any(|other| other["attachedTo"] == id && other["neutralized"] != true)
        {
            return None;
        }
        Some(psi_corps)
    }

    /// Third Battle Fleet may support or oppose only after another fleet has
    /// taken the same role in that conflict. Fleets that have left play, or
    /// joined no earlier, do not count; the answer is the same for archived
    /// conflicts because the earlier join is read from the action record.
    pub(crate) fn prior_fleet_admits(
        &self,
        fleet: &str,
        card: &Value,
        conflict: &Value,
        role: &str,
        rotation: u64,
    ) -> bool {
        if card["textBlank"] == true
            || self.printed_attack_ban(card) != Some("third")
            || !matches!(role, "support" | "oppose")
        {
            return true;
        }
        self.prior_fleet_check(fleet, conflict, role, rotation)
            .unwrap_or(false)
    }

    fn prior_fleet_check(
        &self,
        fleet: &str,
        conflict: &Value,
        role: &str,
        rotation: u64,
    ) -> Option<bool> {
        let catalog = self.event_catalog.as_deref()?;
        let actions = self.snapshot["sourceActions"].as_array()?;
        for entry in conflict["fleetRoleEntries"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
        {
            let other = entry["id"].as_str()?;
            if other == fleet || entry["role"] != role {
                continue;
            }
            let card = self.snapshot["instances"].get(other)?;
            if !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                || catalog.get(card["definitionId"].as_str()?)?["primaryType"] != "fleet"
            {
                continue;
            }
            let action = actions
                .iter()
                .find(|action| action["id"] == entry["cardActionId"])?;
            if action["rotationSequence"].as_u64()? < rotation {
                return Some(true);
            }
        }
        Some(false)
    }

    /// Force Omega ignores one point of damage per in-play enhancement attached
    /// to it. `None` means the attachments could not be read.
    pub(crate) fn attached_enhancement_resist(&self, card: &Value) -> Option<u64> {
        if card["textBlank"] == true || self.printed_attack_ban(card) != Some("omega") {
            return Some(0);
        }
        let id = card["id"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let mut count = 0u64;
        for attached in self.snapshot["instances"].as_object()?.values() {
            if attached["attachedTo"] != id
                || attached["neutralized"] == true
                || !matches!(attached["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            if catalog.get(attached["definitionId"].as_str()?)?["primaryType"] == "enhancement" {
                count = count.checked_add(1)?;
            }
        }
        Some(count)
    }

    /// Damage a controlled character ignores when attacked because of Monks:
    /// one point for each of the controller's Monks while it has no Strife
    /// Mark. Only the attacked side benefits.
    pub(crate) fn group_attack_resist(&self, card: &Value) -> Option<u64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        if catalog.get(card["definitionId"].as_str()?)?["primaryType"] != "character" {
            return Some(0);
        }
        let seat = card["controllerSeat"].as_str()?;
        let strife = match &card["marks"]["strife"] {
            Value::Null => 0,
            mark => mark.as_i64()?,
        };
        let mut total = 0u64;
        for source in self.snapshot["instances"].as_object()?.values() {
            if source["controllerSeat"] != seat
                || source["textBlank"] == true
                || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            let definition = catalog.get(source["definitionId"].as_str()?)?;
            if definition["name"] == "Monks"
                && passive_kind(definition, ruleset) == Some("monks")
                && strife == 0
            {
                total = total.checked_add(1)?;
            }
        }
        Some(total)
    }

    /// Harkar and Warleader Shakiri gain +1 Leadership while leading the
    /// fleet their text names. A neutralized or rewritten fleet fails closed.
    pub(crate) fn leading_bonus(
        &self,
        card: &Value,
        definition: &Value,
        fleet: Option<&str>,
    ) -> Option<i64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let kind = passive_kind(definition, ruleset);
        if card["textBlank"] == true || !matches!(kind, Some("harkar" | "shakiri")) {
            return Some(0);
        }
        let Some(fleet_id) = fleet else {
            return Some(0);
        };
        let fleet_card = self.snapshot["instances"].get(fleet_id)?;
        if fleet_card["neutralized"] == true {
            return None;
        }
        let fleet_def = self
            .event_catalog
            .as_ref()?
            .get(fleet_card["definitionId"].as_str()?)?;
        if fleet_def["primaryType"] != "fleet" {
            return Some(0);
        }
        if self.traits_rewritten(fleet_id, fleet_card, fleet_def)? {
            return None;
        }
        let matches = if kind == Some("harkar") {
            fleet_def["printedRace"] == "Non-Aligned"
                && fleet_def["boldTraits"]
                    .as_array()?
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|text| text.to_ascii_lowercase().contains("drazi"))
        } else {
            fleet_def["name"] == "Warleader's Fleet"
        };
        Some(i64::from(
            matches && !self.host_blocks_increases(card["id"].as_str()?)?,
        ))
    }

    /// True while a war conflict declared this turn targets the seat, its
    /// location, or one of its cards.
    fn controller_targeted_by_war(&self, seat: &str) -> Option<bool> {
        let turn = self.snapshot["turn"].as_u64()?;
        for conflict in self.snapshot["conflicts"].as_array()? {
            if conflict["war"] != true
                || conflict["declaredTurn"].as_u64() != Some(turn)
                || !matches!(conflict["status"].as_str(), Some("initiated" | "resolved"))
            {
                continue;
            }
            let controlled = |key: &str| {
                conflict[key]
                    .as_str()
                    .is_some_and(|id| self.snapshot["instances"][id]["controllerSeat"] == seat)
            };
            if conflict["targetFactionSeat"] == seat
                || controlled("targetLocationId")
                || controlled("targetCardId")
            {
                return Some(true);
            }
        }
        Some(false)
    }

    /// True when an older turn's ability could differ from the live board
    /// because a turn-scoped aura (Motivated Leaders) is in play.
    pub(crate) fn historical_aura_unsafe(&self, card: &Value, ability: &str) -> bool {
        // Agents Durkani & Lyssa follow the Conspiracy Marks in play, which the
        // board no longer shows for an earlier turn.
        if ability == "intrigue"
            && card["textBlank"] != true
            && self.printed_attack_ban(card) == Some("agents")
        {
            return true;
        }
        if ability != "leadership" {
            return false;
        }
        let (Some(seat), Some(catalog), Some(instances)) = (
            card["controllerSeat"].as_str(),
            self.event_catalog.as_deref(),
            self.snapshot["instances"].as_object(),
        ) else {
            return true;
        };
        instances.values().any(|source| {
            source["controllerSeat"] == seat
                && source["definitionId"]
                    .as_str()
                    .and_then(|id| catalog.get(id))
                    .is_none_or(|definition| definition["name"] == "Motivated Leaders")
        })
    }

    /// Seat-dependent sponsor terms printed on the card: the extra discount
    /// (Sarah, Rag-Tag Fleet) or `None` when the sponsorship is not legal
    /// (Reserve Fleet) or cannot be derived.
    pub(crate) fn printed_sponsor_discount(&self, actor: &str, definition: &Value) -> Option<i64> {
        self.own_sponsor_terms(actor, definition)?
            .checked_add(self.war_college_discount(actor, definition)?)?
            .checked_add(self.location_sponsor_discount(actor, definition)?)
    }

    /// Two less for each of the seat's War Colleges when sponsoring a
    /// character with printed Leadership, never below the printed cost. A
    /// War College with blanked text could not be priced from the printed
    /// text, so it is refused.
    fn war_college_discount(&self, actor: &str, definition: &Value) -> Option<i64> {
        if definition["primaryType"] != "character"
            || definition["printedAbilities"]["leadership"]
                .as_i64()
                .unwrap_or(0)
                <= 0
        {
            return Some(0);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let mut total = 0i64;
        for source in self.snapshot["instances"].as_object()?.values() {
            if source["controllerSeat"] != actor
                || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
                || source["neutralized"] == true
            {
                continue;
            }
            let source_def = catalog.get(source["definitionId"].as_str()?)?;
            if source_def["name"] != "War College"
                || passive_kind(source_def, ruleset) != Some("college")
            {
                continue;
            }
            if source["textBlank"] == true {
                return None;
            }
            total = total.checked_add(2)?;
        }
        Some(total.min(definition["printedCost"].as_i64()?))
    }

    /// What the seat's locations take off a sponsorship: Melat one and Minbari
    /// Protectorate two (unless an Ambassador of the character's race is in
    /// play) per character, and Tolonius VII half, rounded down, of an
    /// enhancement's cost. Neutralized locations give nothing to characters;
    /// a text-blanked or captured location, whose text the port cannot
    /// price, or a loyalty or trait rewrite that could change the Ambassador
    /// test, is refused. Never more than the printed cost.
    fn location_sponsor_discount(&self, actor: &str, definition: &Value) -> Option<i64> {
        let card_type = definition["primaryType"].as_str()?;
        if !matches!(card_type, "character" | "enhancement") {
            return Some(0);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        // A card with no printed cost has nothing to discount.
        let printed = definition["printedCost"].as_i64().unwrap_or(0);
        let mut total = 0i64;
        let mut halve = false;
        for source in self.snapshot["instances"].as_object()?.values() {
            if source["controllerSeat"] != actor
                || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            let Some(source_def) = source["definitionId"]
                .as_str()
                .and_then(|definition| catalog.get(definition))
            else {
                continue;
            };
            if source_def["primaryType"] != "location" {
                continue;
            }
            let kind = passive_kind(source_def, ruleset);
            if !matches!(kind, Some("melat" | "protectorate" | "tolonius")) {
                continue;
            }
            if source["capturedFromSeat"].is_string() {
                return None;
            }
            if source["textBlank"] == true {
                return None;
            }
            match kind {
                Some("tolonius") => halve = true,
                _ if card_type != "character" || source["neutralized"] == true => {}
                Some("melat") => total = total.checked_add(1)?,
                _ => {
                    if !self.race_ambassador_in_play(definition)? {
                        total = total.checked_add(2)?;
                    }
                }
            }
        }
        if halve && card_type == "enhancement" {
            total = total.checked_add(printed / 2)?;
        }
        Some(total.min(printed.max(0)))
    }

    /// Some seat's Ambassador in play is loyal to the race the character is
    /// sponsored as. Neutral and raceless characters never have one. Rewritten
    /// loyalties or traits make the answer unknowable here.
    fn race_ambassador_in_play(&self, definition: &Value) -> Option<bool> {
        let race = match definition["printedRace"].as_str() {
            None | Some("Neutral") => return Some(false),
            Some(race) => race,
        };
        if self.loyalty_ruled_globally()? {
            return None;
        }
        let catalog = self.event_catalog.as_deref()?;
        for seat in self.snapshot["factions"].as_array()? {
            let Some(id) = seat["ambassadorInstanceId"].as_str() else {
                continue;
            };
            let Some(card) = self.snapshot["instances"].get(id) else {
                continue;
            };
            if !matches!(card["zone"].as_str(), Some("support" | "innerCircle")) {
                continue;
            }
            let ambassador = catalog.get(card["definitionId"].as_str()?)?;
            if self.traits_rewritten(id, card, ambassador)? {
                return None;
            }
            if ambassador["printedRace"] == race {
                return Some(true);
            }
        }
        Some(false)
    }

    /// Native Marks of one kind on the seat's cards in play, as the printed
    /// sponsorship terms of Lyta Alexander and Warlock Destroyers count them.
    fn native_mark_sum(&self, seat: &str, mark: &str) -> Option<i64> {
        let mut total = 0i64;
        for card in self.snapshot["instances"].as_object()?.values() {
            if card["controllerSeat"] != seat
                || !matches!(
                    card["zone"].as_str(),
                    Some("support" | "innerCircle" | "agenda")
                )
            {
                continue;
            }
            let amount = match &card["marks"][mark] {
                Value::Null => 0,
                value => value.as_i64()?,
            };
            total = total.checked_add(amount)?;
        }
        Some(total)
    }

    /// Conspiracy Marks the seat's cards in play carry: native plus printed
    /// less purged. Anything that could move a Mark off its printed card
    /// (attachments, grants, a face-down or copied card, Marks-hiding text)
    /// is refused rather than guessed.
    fn seat_conspiracy_marks(&self, seat: &str) -> Option<u64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let rules = crate::deck_validation::builtin_rules().ok()?;
        let instances = self.snapshot["instances"].as_object()?;
        let occupied = |value: &Value| match value {
            Value::Null => false,
            Value::Array(items) => !items.is_empty(),
            Value::Object(items) => !items.is_empty(),
            _ => true,
        };
        let count = |value: &Value| match value {
            Value::Null => Some(0u64),
            Value::Object(marks) => match marks.get("conspiracy") {
                None | Some(Value::Null) => Some(0),
                Some(amount) => amount.as_u64(),
            },
            _ => None,
        };
        let mut total = 0u64;
        for (id, card) in instances {
            if card["controllerSeat"] != seat
                || !matches!(
                    card["zone"].as_str(),
                    Some("support" | "innerCircle" | "agenda")
                )
            {
                continue;
            }
            if card["faceDown"] == true
                || card["attachedTo"].is_string()
                || occupied(&card["temporaryMarkGrants"])
                || occupied(&card["contextualMarkGrants"])
                || occupied(&card["purgedAttachedMarks"])
                || occupied(&card["unstuckInTime"])
                || occupied(&card["copiedCard"])
                || instances
                    .values()
                    .any(|other| other["attachedTo"] == id.as_str())
            {
                return None;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            if let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str() {
                let behavior = rules.resolve_behavior(reference)?;
                let (character, enhancement, group) = (
                    &behavior["character"],
                    &behavior["enhancement"],
                    &behavior["group"],
                );
                if behavior.get("symbolicMarks").is_some()
                    || character.get("ignoredMarks").is_some()
                    || enhancement.get("hostGrantsPrintedMarks").is_some()
                    || enhancement.get("hostMarks").is_some()
                    || enhancement.get("hostMarkWhileParticipatingUsing").is_some()
                    || behavior["aftermath"]
                        .get("hostGrantsPrintedMarks")
                        .is_some()
                    || group.get("ambassadorGrantsPrintedMarks").is_some()
                    || group.get("entryCharacterMarks").is_some()
                {
                    return None;
                }
            }
            let printed = match definition.get("printedMarks") {
                None | Some(Value::Null) => 0,
                Some(marks) if marks.is_object() => count(marks)?,
                Some(_) => return None,
            };
            total = total
                .checked_add(count(&card["marks"])?)?
                .checked_add(printed.saturating_sub(count(&card["purgedPrintedMarks"])?))?;
        }
        Some(total)
    }

    fn own_sponsor_terms(&self, actor: &str, definition: &Value) -> Option<i64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let kind = passive_kind(definition, ruleset);
        if !matches!(
            kind,
            Some("sarah" | "ragtag" | "reserve" | "lyta" | "warlock")
        ) {
            return Some(0);
        }
        let seats = self.snapshot["factions"].as_array()?;
        let seat = seats.iter().find(|seat| seat["seatId"] == actor)?;
        let printed = definition["printedCost"].as_i64()?;
        match kind {
            Some("lyta") => Some(self.native_mark_sum(actor, "vorlon")?.clamp(0, printed)),
            Some("warlock") => {
                let isa = &self.snapshot["isa"];
                let member = match &isa["exists"] {
                    Value::Null | Value::Bool(false) => false,
                    Value::Bool(true) => isa["members"]
                        .as_array()?
                        .iter()
                        .any(|member| member == actor),
                    _ => return None,
                };
                (member || self.native_mark_sum(actor, "vorlon")? >= 3).then_some(0)
            }
            Some("sarah") => {
                let unrest = match &seat["unrest"] {
                    Value::Null => 0,
                    value => value.as_i64()?,
                };
                Some(if seat["race"] == "Human" {
                    unrest.clamp(0, printed)
                } else {
                    0
                })
            }
            Some("reserve") => {
                let race = seat["race"].as_str()?;
                let tension = |other: &str| {
                    self.snapshot["tensions"][format!("{race}->{other}")]
                        .as_i64()
                        .unwrap_or(2)
                };
                seats
                    .iter()
                    .filter(|other| other["seatId"] != actor && other["race"] != seat["race"])
                    .any(|other| other["race"].as_str().is_some_and(|r| tension(r) >= 5))
                    .then_some(0)
            }
            _ => {
                let catalog = self.event_catalog.as_deref()?;
                let mut species = std::collections::BTreeSet::new();
                for (id, member) in self.snapshot["instances"].as_object()? {
                    if member["controllerSeat"] != actor || member["zone"] != "innerCircle" {
                        continue;
                    }
                    let member_def = catalog.get(member["definitionId"].as_str()?)?;
                    if member_def["primaryType"] != "character" {
                        continue;
                    }
                    if self.traits_rewritten(id, member, member_def)?
                        || self.loyalty_ruled_globally()?
                    {
                        return None;
                    }
                    if member_def["printedRace"] == "Non-Aligned" {
                        match &member_def["species"] {
                            Value::Null => {}
                            Value::Array(names) => {
                                for name in names {
                                    species.insert(name.as_str()?.to_owned());
                                }
                            }
                            _ => return None,
                        }
                    }
                }
                i64::try_from(species.len() / 2)
                    .ok()
                    .map(|discount| discount.min(printed))
            }
        }
    }

    /// True when a fleet with a printed home-defense restriction may join the
    /// conflict. Anything this cannot derive from the live board (a lifting
    /// attachment, an Onslaught-style conflict, or control that may have
    /// changed since an archived conflict) is refused.
    pub(crate) fn home_defense_admits(
        &self,
        fleet: &str,
        card: &Value,
        conflict: &Value,
        archived: bool,
    ) -> bool {
        self.home_defense_check(fleet, card, conflict, archived)
            .unwrap_or(false)
    }

    fn home_defense_check(
        &self,
        fleet: &str,
        card: &Value,
        conflict: &Value,
        archived: bool,
    ) -> Option<bool> {
        let kind = self.printed_attack_ban(card);
        if !matches!(kind, Some("home" | "colonial")) || card["textBlank"] == true {
            return Some(true);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let rules = crate::deck_validation::builtin_rules().ok()?;
        for attached in self.snapshot["instances"].as_object()?.values() {
            if attached["attachedTo"] != fleet {
                continue;
            }
            let definition = catalog.get(attached["definitionId"].as_str()?)?;
            if let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str()
                && rules.resolve_behavior(reference)?["enhancement"]["liftHomeDefenseRestriction"]
                    .is_boolean()
            {
                return None;
            }
        }
        if let Some(reference) = conflict["behaviorId"].as_str()
            && rules.resolve_behavior(reference)?["conflict"]["continuityPolicy"]
                == "onslaught-conflict"
        {
            return None;
        }
        let seat = card["controllerSeat"].as_str()?;
        let seat_race = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|faction| faction["seatId"] == seat)?["race"]
            .as_str()?;
        if conflict["targetFactionSeat"] == seat
            || conflict["pairTargets"]
                .as_array()
                .is_some_and(|targets| targets.iter().any(|target| target == seat))
            || conflict["targetRace"].as_str() == Some(seat_race)
        {
            return Some(true);
        }
        if archived {
            return None;
        }
        let at_war = kind == Some("colonial")
            && self.snapshot["relations"]
                .as_array()?
                .iter()
                .any(|relation| {
                    relation["kind"] == "war"
                        && relation["parties"]
                            .as_array()
                            .is_some_and(|parties| parties.iter().any(|party| party == seat))
                });
        let controlled = |key: &str| {
            conflict[key].as_str().is_some_and(|id| {
                let target = &self.snapshot["instances"][id];
                target["controllerSeat"] == seat && target["uncontrolledGlobal"] != true
            })
        };
        Some(at_war || controlled("targetLocationId") || controlled("targetCardId"))
    }

    /// Damage a fleet ignores per ready Warren Keffer leading it. Historical
    /// replays that include such a leader fail closed.
    pub(crate) fn led_fleet_resist(
        &self,
        leaders: &[crate::resident_participation::BasicFleetLeader<'_>],
        archived: bool,
    ) -> Option<u64> {
        let mut total = 0u64;
        for leader in leaders {
            let card = self.snapshot["instances"].get(leader.id)?;
            if self.printed_attack_ban(card) != Some("keffer") {
                continue;
            }
            if archived {
                return None;
            }
            if card["neutralized"] != true
                && card["textBlank"] != true
                && matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
            {
                total = total.checked_add(1)?;
            }
        }
        Some(total)
    }

    /// Passive bonus from the controller's Inner Circle (Zack Allan, Servitor).
    /// Members whose traits or loyalty may have been rewritten fail closed.
    pub(crate) fn inner_circle_bonus(
        &self,
        card: &Value,
        definition: &Value,
        ability: &str,
    ) -> Option<i64> {
        self.own_passive_bonus(card, definition, ability)?
            .checked_add(self.aura_bonus(card, definition, ability)?)
    }

    /// Characters in play (either row) with a printed trait, from the given
    /// seat's side or from every other seat. Rewritten traits fail closed.
    fn counted_members(&self, seat: &str, other_faction: bool, trait_text: &str) -> Option<i64> {
        let catalog = self.event_catalog.as_deref()?;
        let mut count = 0i64;
        for (id, member) in self.snapshot["instances"].as_object()? {
            if (member["controllerSeat"] == seat) == other_faction
                || !matches!(member["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            let member_def = catalog.get(member["definitionId"].as_str()?)?;
            if member_def["primaryType"] != "character" {
                continue;
            }
            if self.traits_rewritten(id, member, member_def)? {
                return None;
            }
            if has_printed_trait(member_def, trait_text) {
                count = count.checked_add(1)?;
            }
        }
        Some(count)
    }

    fn traits_rewritten(&self, id: &str, member: &Value, member_def: &Value) -> Option<bool> {
        Some(
            member["suppressedBoldTraits"]
                .as_array()
                .is_some_and(|traits| !traits.is_empty())
                || member["acquiredTraits"]
                    .as_array()
                    .is_some_and(|traits| !traits.is_empty())
                || member["loyaltyRace"]
                    .as_str()
                    .is_some_and(|race| Some(race) != member_def["printedRace"].as_str())
                || self.attachment_rewrites_identity(id)?,
        )
    }

    /// True when any in-play card or seat rule changes every character's
    /// loyalty (Councilor Na'Far, a Psi Corps seat).
    fn loyalty_ruled_globally(&self) -> Option<bool> {
        if self.snapshot["factions"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|seat| seat["psiCorps"] == true)
        {
            return Some(true);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let rules = crate::deck_validation::builtin_rules().ok()?;
        for card in self.snapshot["instances"].as_object()?.values() {
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str() else {
                continue;
            };
            if definition["primaryType"] == "character"
                && rules
                    .resolve_behavior(reference)?
                    .get("character")
                    .and_then(|section| section.get("factionCharacterLoyalty"))
                    .is_some()
            {
                return Some(true);
            }
        }
        Some(false)
    }

    /// Auras that change other characters' Diplomacy, Intrigue or Leadership:
    /// Special Intelligence (+1 Intrigue), Luhf/Syhf and Minister Virini (-1),
    /// and Motivated Leaders (+1 Leadership while a war targets its controller).
    fn aura_bonus(&self, card: &Value, definition: &Value, ability: &str) -> Option<i64> {
        if definition["primaryType"] != "character"
            || !matches!(ability, "diplomacy" | "intrigue" | "leadership")
            || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return Some(0);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let seat = card["controllerSeat"].as_str()?;
        let mut total = 0i64;
        let mut checked = None;
        for source in self.snapshot["instances"].as_object()?.values() {
            let source_def = catalog.get(source["definitionId"].as_str()?)?;
            let kind = match source_def["name"].as_str() {
                Some(
                    "Special Intelligence" | "Luhf/Syhf" | "Minister Virini" | "Motivated Leaders",
                ) => passive_kind(source_def, ruleset),
                _ => None,
            };
            let Some(kind) = kind else {
                continue;
            };
            if source["textBlank"] == true
                || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
            {
                continue;
            }
            let (applies, amount) = match (kind, ability) {
                ("intel", "intrigue") => (
                    source["neutralized"] != true
                        && source["controllerSeat"] == seat
                        && definition["printedRace"] == "Human"
                        && definition["printedAbilities"]["intrigue"]
                            .as_i64()
                            .unwrap_or(0)
                            >= 2,
                    1i64,
                ),
                ("luhf", "diplomacy") => (
                    source["zone"] == "innerCircle"
                        && card["zone"] == "innerCircle"
                        && source["controllerSeat"] == seat
                        && !has_printed_trait(definition, "pak'ma'ra"),
                    -1,
                ),
                ("virini", "intrigue") => (
                    source["neutralized"] != true
                        && source["rotated"] != true
                        && card["zone"] == "support"
                        && definition["printedRace"] == "Centauri",
                    -1,
                ),
                ("motivated", "leadership") => (
                    source["controllerSeat"] == seat
                        && self.controller_targeted_by_war(seat)?
                        && !self.host_blocks_increases(card["id"].as_str()?)?,
                    1,
                ),
                _ => (false, 0),
            };
            if !applies {
                continue;
            }
            // Loyalty and traits read from the printed card are only safe when
            // nothing has rewritten them.
            if checked.is_none() && kind != "motivated" {
                let id = card["id"].as_str()?;
                if self.traits_rewritten(id, card, definition)? || self.loyalty_ruled_globally()? {
                    return None;
                }
                checked = Some(());
            }
            total = total.checked_add(amount)?;
        }
        Some(total)
    }

    fn own_passive_bonus(&self, card: &Value, definition: &Value, ability: &str) -> Option<i64> {
        if !matches!(
            definition["name"].as_str(),
            Some(
                "Zack Allan"
                    | "Grey Council Servitor"
                    | "Tonia Wallis"
                    | "Lady Daggair"
                    | "Harkar"
                    | "Warleader Shakiri"
                    | "Agents Durkani & Lyssa"
            )
        ) {
            return Some(0);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let kind = passive_kind(definition, ruleset);
        if kind == Some("agents") {
            if ability != "intrigue" || card["textBlank"] == true {
                return Some(0);
            }
            let mut marks = 0u64;
            for seat in self.snapshot["factions"].as_array()? {
                marks = marks.checked_add(self.seat_conspiracy_marks(seat["seatId"].as_str()?)?)?;
            }
            return i64::try_from(marks / 2).ok();
        }
        if matches!(kind, Some("harkar" | "shakiri")) {
            if ability != "leadership" {
                return Some(0);
            }
            return self.leading_bonus(card, definition, card["leaderOf"].as_str());
        }
        if kind == Some("daggair") {
            if !matches!(ability, "diplomacy" | "intrigue") || card["textBlank"] == true {
                return Some(0);
            }
            let seat = card["controllerSeat"].as_str()?;
            let mut total = self.counted_members(seat, false, "wife of londo")?;
            if self.host_blocks_increases(card["id"].as_str()?)? {
                total = 0;
            }
            return total.checked_sub(self.counted_members(seat, true, "wife of londo")?);
        }
        if kind == Some("tonia") {
            if ability != "diplomacy" || card["textBlank"] == true {
                return Some(0);
            }
            let seat = card["controllerSeat"].as_str()?;
            let at_war = self.snapshot["relations"]
                .as_array()?
                .iter()
                .any(|relation| {
                    relation["kind"] == "war"
                        && relation["parties"]
                            .as_array()
                            .is_some_and(|parties| parties.iter().any(|party| party == seat))
                });
            if !at_war || self.host_blocks_increases(card["id"].as_str()?)? {
                return Some(0);
            }
            return Some(2);
        }
        let (wanted, race_count) = match (kind, ability) {
            (Some("servitor"), "diplomacy") => ("grey council member", false),
            (Some("zack"), "intrigue") => ("human", true),
            _ => return Some(0),
        };
        if card["textBlank"] == true {
            return Some(0);
        }
        let seat = card["controllerSeat"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut count = 0i64;
        for (id, member) in instances {
            if member["zone"] != "innerCircle" || member["controllerSeat"] != seat {
                continue;
            }
            let member_def = catalog.get(member["definitionId"].as_str()?)?;
            if member_def["primaryType"] != "character" {
                continue;
            }
            if member["suppressedBoldTraits"]
                .as_array()
                .is_some_and(|traits| !traits.is_empty())
                || member["acquiredTraits"]
                    .as_array()
                    .is_some_and(|traits| !traits.is_empty())
                || member["loyaltyRace"]
                    .as_str()
                    .is_some_and(|race| Some(race) != member_def["printedRace"].as_str())
                || self.attachment_rewrites_identity(id)?
            {
                return None;
            }
            let matches = if race_count {
                member_def["printedRace"] == "Human"
            } else {
                member_def["boldTraits"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .chain(
                        member_def["normalizedTraits"]
                            .as_array()
                            .into_iter()
                            .flatten(),
                    )
                    .filter_map(Value::as_str)
                    .any(|text| text.to_ascii_lowercase().contains(wanted))
            };
            if matches {
                count = count.checked_add(1)?;
            }
        }
        Some(count)
    }

    fn attachment_rewrites_identity(&self, host: &str) -> Option<bool> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        let rules = crate::deck_validation::builtin_rules().ok()?;
        for card in self.snapshot["instances"].as_object()?.values() {
            if card["attachedTo"] != host {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(reference) = definition["behaviorRefsByRuleset"][ruleset].as_str() else {
                continue;
            };
            let behavior = rules.resolve_behavior(reference)?;
            let effect = &behavior["enhancement"];
            if [
                "hostBoldTraits",
                "hostRace",
                "hostLoyalties",
                "hostImplantsPsiWard",
            ]
            .iter()
            .any(|key| effect.get(*key).is_some())
            {
                return Some(true);
            }
        }
        Some(false)
    }
}

fn targeted_ability_kind(definition: &Value, ruleset: &str) -> Option<&'static str> {
    let (sections, activated) = character_or_fleet_activation(definition, ruleset)?;
    let character = sections.contains_key("character");
    let fleet = sections.contains_key("fleet");
    if character
        && sections.keys().all(|key| key == "id" || key == "character")
        && activated["target"] == "character"
        && activated.get("excludeSelf").is_none()
        && activated["ops"]
            == json!([{"op":"continuousAbility","ability":"leadership","amount":1,"until":"endOfTurn"}])
        && definition["name"] == "Durlan"
    {
        return Some("lead");
    }
    if character
        && activated["target"] == "character"
        && activated["excludeSelf"] == true
        && activated["sustainedBoost"] == json!({"kind":"nonzero","amount":1,"targetTrait":"Gaim"})
    {
        return Some("gaim");
    }
    if character
        && activated["target"] == "controlled-character"
        && activated["excludeSelf"] == true
        && activated["sustainedBoost"] == json!({"kind":"sourcePsi"})
    {
        return Some("psi");
    }
    if character
        && activated["target"] == "character"
        && activated["ops"]
            == json!([{"op":"grantAbilityConversion","conversion":{"source":"leadership","as":"intrigue"}}])
    {
        return Some("convert");
    }
    if fleet
        && sections.keys().all(|key| key == "id" || key == "fleet")
        && activated["target"] == "fleet"
        && activated["excludeSelf"] == true
        && activated["fleetTargetAnyFaction"] == true
        && activated["ops"]
            == json!([{"op":"grantAttackOutgoingBonus","amount":2,"until":"endOfTurn"}])
    {
        return Some("strike");
    }
    let group = sections.contains_key("group")
        && sections.keys().all(|key| key == "id" || key == "group")
        && activated["target"] == "character";
    if group
        && activated["ops"]
            == json!([{"op":"continuousAbility","ability":"diplomacy","amount":2,"until":"whileSourceRotated"}])
        && definition["name"] == "Diplomatic Corps"
    {
        return Some("dip2");
    }
    if group
        && activated["ops"]
            == json!([{"op":"continuousAbility","ability":"intrigue","amount":2,"until":"whileSourceRotated"}])
        && definition["name"] == "Extended Contacts"
    {
        return Some("int2");
    }
    if group
        && activated["ops"]
            == json!([{"op":"continuousAbility","ability":"leadership","amount":2,"until":"whileSourceRotated"}])
        && definition["name"] == "Military Cadre"
    {
        return Some("lead2");
    }
    if group
        && activated["requireTeep"] == true
        && activated["ops"]
            == json!([{"op":"continuousAbility","ability":"psi","amount":2,"until":"whileSourceRotated"}])
        && definition["name"] == "Psi Academy"
    {
        return Some("psi2");
    }
    if group
        && activated["sustainedBoost"]
            == json!({"kind":"nonzero","amount":3,"targetTrait":"Media","whileRotated":true})
        && definition["name"] == "Network Support"
        && definition["boldTraits"] == json!(["Media."])
    {
        return Some("media");
    }
    if character
        && sections.keys().all(|key| key == "id" || key == "character")
        && activated["target"] == "character"
        && activated["targetPrintedRace"] == "Minbari"
        && activated["ops"] == json!([{"op":"rotateTarget"}])
        && definition["name"] == "Hedronn"
    {
        return Some("minbari");
    }
    if character
        && sections.keys().all(|key| key == "id" || key == "character")
        && activated["target"] == "any-in-play"
        && activated["targetPrintedRace"] == "Shadow"
        && activated["currentAbilityTarget"] == json!({"source":"psi","target":"highest"})
        && activated["ops"] == json!([{"op":"rotateTargetIfReady"}])
        && definition["name"] == "Movekk"
    {
        return Some("shadow");
    }
    if character
        && sections.keys().all(|key| key == "id" || key == "character")
        && activated["target"] == "character"
        && activated["currentAbilityTarget"]
            == json!({"source":"psi","target":"highest","ready":true,"nonAmbassador":true})
        && activated["ops"] == json!([{"op":"rotateTargetIfReady"}])
        && definition["name"] == "Hyach Matriarch"
    {
        return Some("hyach");
    }
    if group
        && activated["maxTargetHighestAbility"] == 4
        && activated["ops"] == json!([{"op":"rotateTarget"}])
        && definition["name"] == "Narn Rabble"
    {
        return Some("weak");
    }
    let location = sections.contains_key("location")
        && sections.keys().all(|key| key == "id" || key == "location");
    if location
        && definition["name"] == "Mars Colony"
        && definition["printedRace"] == "Human"
        && activated
            == json!({
                "rotate":true,"target":"controlled-character","validateTargets":true,
                "sustainedBoost":{"kind":"ability","ability":"diplomacy","amount":2,"whileRotated":true},
                "ops":[],
            })
    {
        return Some("mars");
    }
    if location
        && definition["name"] == "Centauri Beta I"
        && definition["printedRace"] == "Centauri"
        && activated
            == json!({
                "rotate":true,"target":"character","targetPrintedRace":"Centauri",
                "requireTargetCurrentAbility":{"ability":"leadership","equals":0},
                "validateTargets":true,
                "sustainedBoost":{"kind":"ability","ability":"leadership","amount":3},
                "ops":[],
            })
    {
        return Some("beta");
    }
    if location
        && definition["name"] == "Immolan V"
        && definition["printedRace"] == "Centauri"
        && activated
            == json!({
                "rotate":true,"target":"none","requireAmbassadorSupporting":true,
                "validateTargets":true,
                "sustainedBoost":{"kind":"ability","ability":"intrigue","amount":3,"actorAmbassador":true},
                "ops":[],
            })
    {
        return Some("immolan");
    }
    for (name, ability, key, kind) in [
        (
            "Commercial Telepaths",
            "diplomacy",
            "commercial-telepaths",
            "teldip",
        ),
        ("Secret Police", "intrigue", "secret-police", "telint"),
        (
            "Military Telepaths",
            "leadership",
            "military-telepaths",
            "tellead",
        ),
    ] {
        if group
            && definition["name"] == name
            && activated["validateTargets"] == true
            && activated["sustainedBoost"]
                == json!({
                    "kind":"ability","ability":ability,"targetHalfPsi":true,
                    "exclusiveTargetKey":key,"whileRotated":true,
                })
            && activated["ops"] == json!([])
        {
            return Some(kind);
        }
    }
    None
}

pub(crate) fn ability_needs_target(kind: &str) -> bool {
    matches!(
        kind,
        "lead"
            | "gaim"
            | "psi"
            | "convert"
            | "strike"
            | "dip2"
            | "int2"
            | "lead2"
            | "psi2"
            | "media"
            | "minbari"
            | "weak"
            | "shadow"
            | "hyach"
            | "teldip"
            | "telint"
            | "tellead"
            | "mars"
            | "beta"
    )
}

/// Printed bold or normalized trait text, matched like `hasCharacterTrait`.
fn has_printed_trait(definition: &Value, wanted: &str) -> bool {
    definition["boldTraits"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(
            definition["normalizedTraits"]
                .as_array()
                .into_iter()
                .flatten(),
        )
        .filter_map(Value::as_str)
        .any(|text| text.to_ascii_lowercase().contains(wanted))
}

/// Sponsor cost of a limited passive-aura group: Special Intelligence (same
/// race only) and the racially neutral Monks and Motivated Leaders.
pub(crate) fn aura_group_cost(definition: &Value, ruleset: &str, race: &Value) -> Option<i64> {
    let same_race = match passive_kind(definition, ruleset) {
        Some("intel") => definition["printedRace"] == *race,
        Some("monks" | "motivated" | "college") => definition["printedRace"].is_null(),
        _ => false,
    };
    if !same_race
        || definition["identityClass"] != "limited"
        || !definition["printedMarks"].as_object()?.is_empty()
        || definition["marksGranted"]
            .as_object()?
            .values()
            .any(|amount| amount != 0)
        || !definition["subtypes"].as_array()?.is_empty()
        || !definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
        || definition["startingAmbassador"] != false
        || definition["undefinedInfluenceCost"] == true
    {
        return None;
    }
    definition["printedCost"].as_i64().filter(|cost| *cost > 0)
}

pub(crate) fn forced_rotation_group_cost(
    definition: &Value,
    ruleset: &str,
    race: &Value,
) -> Option<i64> {
    if targeted_ability_kind(definition, ruleset) != Some("weak")
        || definition["primaryType"] != "group"
        || definition["printedRace"] != "Narn"
        || definition["printedRace"] != *race
        || definition["identityClass"] != "limited"
        || !definition["printedMarks"].as_object()?.is_empty()
        || definition["marksGranted"]
            .as_object()?
            .values()
            .any(|amount| amount != 0)
        || !definition["subtypes"].as_array()?.is_empty()
        || !definition["boldTraits"].as_array()?.is_empty()
        || !definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
        || definition["startingAmbassador"] != false
        || definition["undefinedInfluenceCost"] == true
    {
        return None;
    }
    definition["printedCost"].as_i64().filter(|cost| *cost > 0)
}

pub(crate) fn rotate_boost_group_cost(definition: &Value, ruleset: &str) -> Option<i64> {
    let kind = targeted_ability_kind(definition, ruleset)?;
    let identity = if matches!(kind, "teldip" | "telint" | "tellead") {
        "multiple"
    } else {
        "limited"
    };
    if definition["primaryType"] != "group"
        || !definition["printedRace"].is_null()
        || definition["identityClass"] != identity
        || !definition["printedMarks"].as_object()?.is_empty()
        || definition["marksGranted"]
            .as_object()?
            .values()
            .any(|amount| amount != 0)
        || !definition["subtypes"].as_array()?.is_empty()
        || !definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
        || definition["startingAmbassador"] != false
        || definition["undefinedInfluenceCost"] == true
    {
        return None;
    }
    let traits_match = match kind {
        "media" => definition["boldTraits"] == json!(["Media."]),
        "dip2" | "int2" | "lead2" | "psi2" | "teldip" | "telint" | "tellead" => {
            definition["boldTraits"]
                .as_array()
                .is_some_and(Vec::is_empty)
        }
        _ => false,
    };
    traits_match.then_some(())?;
    definition["printedCost"].as_i64().filter(|cost| *cost > 0)
}

fn character_or_fleet_activation(
    definition: &Value,
    ruleset: &str,
) -> Option<(serde_json::Map<String, Value>, Value)> {
    let id = definition["behaviorRefsByRuleset"][ruleset].as_str()?;
    let rules = crate::deck_validation::builtin_rules().ok()?;
    let behavior = rules.resolve_behavior(id)?;
    let sections = behavior.as_object()?.clone();
    let activated = sections
        .get("character")
        .or_else(|| sections.get("fleet"))
        .or_else(|| sections.get("group"))
        .or_else(|| sections.get("location"))?
        .get("activated")?
        .clone();
    (activated["rotate"] == true).then_some((sections, activated))
}

fn activated_behavior(
    definition: &Value,
    ruleset: &str,
) -> Option<(serde_json::Map<String, Value>, Value)> {
    let id = definition["behaviorRefsByRuleset"][ruleset].as_str()?;
    let rules = crate::deck_validation::builtin_rules().ok()?;
    let behavior = rules.resolve_behavior(id)?;
    let sections = behavior.as_object()?.clone();
    let activated = sections
        .get("character")
        .or_else(|| sections.get("location"))?
        .get("activated")?
        .clone();
    (activated["rotate"] == true && activated["target"] == "none").then_some((sections, activated))
}

impl ResidentMatch {
    pub(crate) fn printed_ability_option(
        &self,
        actor: &str,
        id: &str,
        card: &Value,
    ) -> Option<Value> {
        if card["controllerSeat"] != actor
            || card["rotated"] != false
            || card["neutralized"] == true
            || card["textBlank"] == true
            || card["faceDown"] != false
            || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return None;
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let (kind, label) = if is_construction_captain(definition, ruleset) {
            ("token", "Rotate to add a construction token.")
        } else if is_agitator_boost(definition, ruleset) {
            ("boost", "Rotate to boost your Narn Agitators.")
        } else {
            let kind = targeted_ability_kind(definition, ruleset)?;
            if self.ability_targets(actor, id, kind)?.is_empty() {
                return None;
            }
            (
                kind,
                match kind {
                    "lead" => "Rotate to give a character +1 Leadership.",
                    "gaim" => "Rotate to boost another Gaim character.",
                    "psi" => "Rotate to add your Psi to another teep.",
                    "convert" => "Rotate to let a character use Leadership as Intrigue.",
                    "strike" => "Rotate to give another fleet +2 attack damage.",
                    "dip2" => {
                        "Rotate to give a character +2 Diplomacy while this group is rotated."
                    }
                    "int2" => "Rotate to give a character +2 Intrigue while this group is rotated.",
                    "lead2" => {
                        "Rotate to give a character +2 Leadership while this group is rotated."
                    }
                    "psi2" => "Rotate to give a teep +2 Psi while this group is rotated.",
                    "media" => "Rotate to boost a Media character while this group is rotated.",
                    "minbari" => "Rotate to rotate a Minbari character for no effect.",
                    "weak" => "Rotate to rotate a character of ability 4 or less for no effect.",
                    "shadow" => "Rotate to rotate a weaker Shadow card for no effect.",
                    "hyach" => "Rotate to rotate a weaker ready character for no effect.",
                    "teldip" => {
                        "Rotate to give a character Diplomacy equal to half its Psi while this group is rotated."
                    }
                    "telint" => {
                        "Rotate to give a character Intrigue equal to half its Psi while this group is rotated."
                    }
                    "tellead" => {
                        "Rotate to give a character Leadership equal to half its Psi while this group is rotated."
                    }
                    "mars" => {
                        "Rotate to give one of your characters +2 Diplomacy while this location is rotated."
                    }
                    "beta" => "Rotate to give a Centauri with no Leadership +3 Leadership.",
                    "immolan" => "Rotate to give your supporting Ambassador +3 Intrigue.",
                    _ => return None,
                },
            )
        };
        let name = definition["name"].as_str()?;
        Some(json!({
            "id":format!("ability:{id}:{kind}"),
            "label":format!("{name}: {label}"),
        }))
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn apply_printed_ability(
        &mut self,
        actor: &str,
        source: &str,
        kind: &str,
        turn: u64,
        rotation: u64,
        payment_key: &str,
        target: Option<&str>,
    ) -> Option<()> {
        let card = self.snapshot["instances"].get(source)?;
        let generation = card["entryGeneration"].as_u64()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let legal = match kind {
            "token" => is_construction_captain(definition, ruleset),
            "boost" => is_agitator_boost(definition, ruleset),
            "lead" | "gaim" | "psi" | "convert" | "strike" | "dip2" | "int2" | "lead2" | "psi2"
            | "media" | "minbari" | "weak" | "shadow" | "hyach" | "teldip" | "telint"
            | "tellead" | "mars" | "beta" | "immolan" => {
                targeted_ability_kind(definition, ruleset) == Some(kind)
            }
            _ => false,
        };
        if !legal
            || card["controllerSeat"] != actor
            || card["rotated"] != false
            || card["neutralized"] == true
            || card["textBlank"] == true
            || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return None;
        }
        let name = definition["name"].as_str()?.to_owned();
        let action_id = format!("card-action-{}", rotation.checked_add(1)?);
        let sequence = self.snapshot["sequence"].as_u64()?.checked_add(1)?;
        if kind == "token" {
            let tokens = self.snapshot["instances"][source]["constructionTokens"]
                .as_i64()
                .unwrap_or(0)
                .checked_add(1)?;
            self.snapshot["instances"][source]["constructionTokens"] = tokens.into();
            self.append_public_event(
                actor,
                format!("{name} has {tokens} construction tokens."),
                sequence,
            );
        } else if kind == "boost" {
            self.boost_named_agitators(actor, turn)?;
        } else if kind == "immolan" {
            // The target is the acting seat's Ambassador, never chosen.
            let ambassador = self.ability_targets(actor, source, kind)?.pop()?;
            self.apply_targeted_ability(source, &ambassador, kind, turn, rotation, &action_id)?;
        } else {
            let target = target?;
            if !self
                .ability_targets(actor, source, kind)?
                .iter()
                .any(|id| id == target)
            {
                return None;
            }
            self.apply_targeted_ability(source, target, kind, turn, rotation, &action_id)?;
        }
        let card = &mut self.snapshot["instances"][source];
        card["rotated"] = true.into();
        card["rotationSequence"] = rotation.into();
        self.append_action_record(
            "nativeCharacterRotations",
            json!({"id":source,"generation":generation,"turn":turn,"sequence":rotation}),
        );
        self.append_action_record(
            "sourceActions",
            json!({
                "id":action_id,"sourceId":source,"generation":generation,"turn":turn,
                "rotationSequence":rotation,"key":"ability","ability":kind,
                "canceled":false,"preserved":false,
            }),
        );
        self.append_action_record(
            "nativeCharacterActions",
            json!({
                "actor":actor,"id":source,"generation":generation,"kind":"ability",
                "paymentKey":payment_key,"turn":turn,"actionId":action_id,
                "rotationSequence":rotation,
            }),
        );
        Some(())
    }

    pub(crate) fn ability_targets(
        &self,
        actor: &str,
        source: &str,
        kind: &str,
    ) -> Option<Vec<String>> {
        let turn = self.snapshot["turn"].as_u64()?;
        let source_card = self.snapshot["instances"].get(source)?.clone();
        let source_definition = self
            .event_catalog
            .as_ref()?
            .get(source_card["definitionId"].as_str()?)?
            .clone();
        let source_psi = if matches!(kind, "psi" | "shadow" | "hyach") {
            self.basic_conflict_strength(&source_card, &source_definition, "psi", turn)?
        } else {
            0
        };
        let rows = self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter_map(|(id, card)| {
                (matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                    && card["faceDown"] != true
                    && card["textBlank"] != true)
                    .then_some((
                        id.clone(),
                        card["definitionId"].as_str()?.to_owned(),
                        card["controllerSeat"].as_str()?.to_owned(),
                    ))
            })
            .collect::<Vec<_>>();
        let mut targets = Vec::new();
        for (id, definition_id, controller) in rows {
            if kind != "lead" && kind != "convert" && id == source {
                continue;
            }
            let definition = self.event_catalog.as_deref()?.get(&definition_id)?;
            let character = definition["primaryType"] == "character";
            let fleet = definition["primaryType"] == "fleet";
            let named_trait = |needle: &str| {
                definition["boldTraits"].as_array().is_some_and(|traits| {
                    traits.iter().any(|trait_name| {
                        trait_name
                            .as_str()
                            .is_some_and(|text| text.to_ascii_lowercase().contains(needle))
                    })
                })
            };
            let gaim = named_trait("gaim");
            let media = named_trait("media");
            let card = self.snapshot["instances"].get(&id)?;
            let ready = card["rotated"] != true && card["neutralized"] != true;
            let printed_race = definition["printedRace"].as_str();
            let ambassador = self.snapshot["factions"]
                .as_array()?
                .iter()
                .any(|seat| seat["ambassadorInstanceId"] == id.as_str());
            let include = match kind {
                "lead" | "convert" | "dip2" | "int2" | "lead2" => character,
                "gaim" => character && gaim,
                "media" => character && media,
                "psi2" => character && self.undamaged_strength(&id, "psi", turn)? > 0,
                "psi" => {
                    character
                        && controller == actor
                        && source_psi > 0
                        && self.undamaged_strength(&id, "psi", turn)? > 0
                }
                "strike" => fleet,
                "minbari" => character && ready && printed_race == Some("Minbari"),
                "weak" => {
                    character && ready && self.highest_ability(&id, turn, true).unwrap_or(5) <= 4
                }
                "hyach" => {
                    character
                        && ready
                        && !ambassador
                        && self.highest_ability(&id, turn, false).unwrap_or(source_psi) < source_psi
                }
                "shadow" => {
                    (character || fleet)
                        && printed_race == Some("Shadow")
                        && self.highest_ability(&id, turn, false).unwrap_or(source_psi) < source_psi
                }
                "teldip" | "telint" | "tellead" => {
                    character && !self.telepath_target_taken(&id, source, &source_definition)?
                }
                "mars" => character && controller == actor,
                "beta" => {
                    character
                        && printed_race == Some("Centauri")
                        && self.basic_conflict_strength(card, definition, "leadership", turn)? == 0
                }
                "immolan" => {
                    character
                        && self.snapshot["factions"].as_array()?.iter().any(|seat| {
                            seat["seatId"] == actor && seat["ambassadorInstanceId"] == id.as_str()
                        })
                        && self.ambassador_supporting(&id, actor)?
                }
                _ => false,
            };
            if include {
                targets.push(id);
            }
        }
        Some(targets)
    }

    /// Another copy of the same telepath group already sustains a bonus on
    /// the target (the target must not already be targeted by that group).
    fn telepath_target_taken(
        &self,
        target: &str,
        source: &str,
        source_definition: &Value,
    ) -> Option<bool> {
        let catalog = self.event_catalog.as_deref()?;
        let name = source_definition["name"].as_str()?;
        let Some(modifiers) = self.snapshot["instances"][target]["continuous"].as_array() else {
            return Some(false);
        };
        for modifier in modifiers {
            let Some(other) = modifier["sourceId"].as_str() else {
                continue;
            };
            if other == source
                || modifier["until"] != "whileSourceRotated"
                || !self.sustained_modifier_active(modifier)
            {
                continue;
            }
            let other_card = self.snapshot["instances"].get(other)?;
            let other_definition = catalog.get(other_card["definitionId"].as_str()?)?;
            if other_definition["name"] == name {
                return Some(true);
            }
        }
        Some(false)
    }

    fn grant_half_psi(
        &mut self,
        target: &str,
        source: &str,
        ability: &str,
        turn: u64,
        action_id: &str,
    ) -> Option<()> {
        let card = self.snapshot["instances"][target].clone();
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        let psi = self.basic_conflict_strength(&card, &definition, "psi", turn)?;
        let amount = psi.max(0).checked_add(1)? / 2;
        if amount == 0 || self.host_blocks_increases(target)? {
            return Some(());
        }
        self.grant_while_rotated(target, source, ability, amount, action_id)
    }

    fn highest_ability(&self, id: &str, turn: u64, pre_damage: bool) -> Option<i64> {
        let card = self.snapshot["instances"].get(id)?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        let mut scored = card.clone();
        if pre_damage {
            scored["neutralized"] = false.into();
            scored["normalDamage"] = 0.into();
        }
        let mut best = 0i64;
        for ability in ABILITIES {
            let amount = self
                .basic_conflict_strength(&scored, &definition, ability, turn)
                .unwrap_or(0);
            best = best.max(amount);
        }
        Some(best)
    }

    fn undamaged_strength(&self, id: &str, ability: &str, turn: u64) -> Option<i64> {
        let mut card = self.snapshot["instances"].get(id)?.clone();
        card["neutralized"] = false.into();
        card["normalDamage"] = 0.into();
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        self.basic_conflict_strength(&card, definition, ability, turn)
    }

    pub(crate) fn ability_target_prompt(
        &self,
        actor: &str,
        source: &str,
        kind: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let targets = self.ability_targets(actor, source, kind)?;
        if targets.len() < 2 {
            return None;
        }
        let mut options = Vec::new();
        for id in &targets {
            let card = self.snapshot["instances"].get(id)?;
            let name = self
                .event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?["name"]
                .as_str()?;
            options.push(json!({"id":id,"label":name}));
        }
        let card = self.snapshot["instances"].get(source)?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose the target.",
            "publicPrompt":"A player is choosing a target.",
            "options":options,"min":1,"max":1,
            "resume":{
                "flow":"ability-target","source":source,"kind":kind,
                "rotation":serial,"sequence":sequence,"generation":card["entryGeneration"],
            },
            "questionSourceId":source,
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn apply_targeted_ability(
        &mut self,
        source: &str,
        target: &str,
        kind: &str,
        turn: u64,
        rotation: u64,
        action_id: &str,
    ) -> Option<()> {
        match kind {
            "lead" => self.grant_continuous(target, "leadership", 1),
            "gaim" => self.grant_nonzero_continuous(target, turn),
            "psi" => {
                let card = self.snapshot["instances"][source].clone();
                let definition = self
                    .event_catalog
                    .as_ref()?
                    .get(card["definitionId"].as_str()?)?
                    .clone();
                let amount = self.basic_conflict_strength(&card, &definition, "psi", turn)?;
                (amount > 0).then_some(())?;
                self.grant_continuous(target, "psi", amount)
            }
            "convert" => {
                if !self.snapshot["instances"][target]["abilityConversions"].is_array() {
                    self.snapshot["instances"][target]["abilityConversions"] = json!([]);
                }
                self.snapshot["instances"][target]["abilityConversions"]
                    .as_array_mut()?
                    .push(json!({
                        "source":"leadership","as":"intrigue","untilTurn":turn,
                        "cardActionId":action_id,
                    }));
                Some(())
            }
            "strike" => {
                let current = self.snapshot["instances"][target]["attackOutgoingBonusUntilEot"]
                    .as_i64()
                    .unwrap_or(0);
                self.snapshot["instances"][target]["attackOutgoingBonusUntilEot"] =
                    current.checked_add(2)?.into();
                Some(())
            }
            "dip2" => self.grant_while_rotated(target, source, "diplomacy", 2, action_id),
            "int2" => self.grant_while_rotated(target, source, "intrigue", 2, action_id),
            "lead2" => self.grant_while_rotated(target, source, "leadership", 2, action_id),
            "psi2" => self.grant_while_rotated(target, source, "psi", 2, action_id),
            "media" => self.grant_while_rotated_nonzero(target, source, turn, 3, action_id),
            "minbari" | "weak" | "hyach" => {
                self.rotate_for_no_effect(target, turn, rotation, false)
            }
            "shadow" => self.rotate_for_no_effect(target, turn, rotation, true),
            "teldip" => self.grant_half_psi(target, source, "diplomacy", turn, action_id),
            "telint" => self.grant_half_psi(target, source, "intrigue", turn, action_id),
            "tellead" => self.grant_half_psi(target, source, "leadership", turn, action_id),
            "mars" | "beta" | "immolan" if self.host_blocks_increases(target)? => Some(()),
            "mars" => self.grant_while_rotated(target, source, "diplomacy", 2, action_id),
            "beta" => self.grant_continuous(target, "leadership", 3),
            "immolan" => self.grant_continuous(target, "intrigue", 3),
            _ => None,
        }?;
        Some(())
    }

    /// The seat's Ambassador, still in play and not neutralized, supports a
    /// conflict that is under way (Immolan V).
    fn ambassador_supporting(&self, id: &str, actor: &str) -> Option<bool> {
        let card = self.snapshot["instances"].get(id)?;
        if card["controllerSeat"] != actor
            || card["neutralized"] == true
            || !matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return Some(false);
        }
        Some(
            self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .any(|conflict| {
                    conflict["status"] == "initiated"
                        && conflict["commitments"].as_array().is_some_and(|entries| {
                            entries.iter().any(|entry| {
                                entry["instanceId"] == id && entry["role"] == "support"
                            })
                        })
                }),
        )
    }

    fn rotate_for_no_effect(
        &mut self,
        target: &str,
        turn: u64,
        rotation: u64,
        skip_unready: bool,
    ) -> Option<()> {
        let card = self.snapshot["instances"].get(target)?;
        if card["rotated"] == true || card["neutralized"] == true {
            return skip_unready.then_some(());
        }
        let generation = card["entryGeneration"].as_u64()?;
        let character = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?["primaryType"]
            == "character";
        let sequence = rotation.checked_add(1)?;
        let action_id = format!("card-action-{}", rotation.checked_add(2)?);
        let card = &mut self.snapshot["instances"][target];
        card["rotated"] = true.into();
        card["rotationSequence"] = sequence.into();
        if character {
            self.append_action_record(
                "nativeCharacterRotations",
                json!({"id":target,"generation":generation,"turn":turn,"sequence":sequence}),
            );
        }
        self.append_action_record(
            "sourceActions",
            json!({
                "id":action_id,"sourceId":target,"generation":generation,"turn":turn,
                "rotationSequence":sequence,"key":"ability","ability":"forced",
                "canceled":false,"preserved":false,
            }),
        );
        Some(())
    }

    pub(crate) fn printed_cannot_attack(&self, card: &Value) -> bool {
        card["textBlank"] != true
            && matches!(
                self.printed_attack_ban(card),
                Some("attack" | "both" | "sarah")
            )
    }

    pub(crate) fn printed_cannot_be_attacked(&self, card: &Value) -> bool {
        self.printed_attack_ban(card) == Some("both")
    }

    fn printed_attack_ban(&self, card: &Value) -> Option<&'static str> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        passive_kind(definition, ruleset)
    }

    fn grant_while_rotated(
        &mut self,
        target: &str,
        source: &str,
        ability: &str,
        amount: i64,
        action_id: &str,
    ) -> Option<()> {
        let generation = self.snapshot["instances"][source]["entryGeneration"].clone();
        if !self.snapshot["instances"][target]["continuous"].is_array() {
            self.snapshot["instances"][target]["continuous"] = json!([]);
        }
        self.snapshot["instances"][target]["continuous"]
            .as_array_mut()?
            .push(json!({
                "ability":ability,"amount":amount,"until":"whileSourceRotated",
                "sourceId":source,"sourceGeneration":generation,"cardActionId":action_id,
            }));
        Some(())
    }

    fn grant_while_rotated_nonzero(
        &mut self,
        target: &str,
        source: &str,
        turn: u64,
        amount: i64,
        action_id: &str,
    ) -> Option<()> {
        let card = self.snapshot["instances"][target].clone();
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        let mut grants = Vec::new();
        for ability in ABILITIES {
            if self
                .basic_conflict_strength(&card, &definition, ability, turn)
                .is_some_and(|strength| strength > 0)
            {
                grants.push(ability);
            }
        }
        for ability in grants {
            self.grant_while_rotated(target, source, ability, amount, action_id)?;
        }
        Some(())
    }

    pub(crate) fn sustained_modifier_active(&self, modifier: &Value) -> bool {
        if modifier["until"] != "whileSourceRotated" {
            return true;
        }
        let Some(source_id) = modifier["sourceId"].as_str() else {
            return false;
        };
        let Some(source) = self.snapshot["instances"].get(source_id) else {
            return false;
        };
        if source["neutralized"] == true
            || modifier["sourceGeneration"] != source["entryGeneration"]
            || !matches!(source["zone"].as_str(), Some("support" | "innerCircle"))
        {
            return false;
        }
        let Some(action_id) = modifier["cardActionId"].as_str() else {
            return source["rotated"] == true;
        };
        self.snapshot["sourceActions"]
            .as_array()
            .is_some_and(|actions| {
                actions.iter().any(|action| {
                    action["id"] == action_id
                        && action["sourceId"] == source_id
                        && action["canceled"] != true
                        && action["stopped"] != true
                        && action["generation"] == source["entryGeneration"]
                        && (action["preserved"] == true
                            || (source["rotated"] == true
                                && source["rotationSequence"] == action["rotationSequence"]))
                })
            })
    }

    fn grant_continuous(&mut self, target: &str, ability: &str, amount: i64) -> Option<()> {
        if !self.snapshot["instances"][target]["continuous"].is_array() {
            self.snapshot["instances"][target]["continuous"] = json!([]);
        }
        self.snapshot["instances"][target]["continuous"]
            .as_array_mut()?
            .push(json!({"ability":ability,"amount":amount,"until":"endOfTurn"}));
        Some(())
    }

    fn grant_nonzero_continuous(&mut self, target: &str, turn: u64) -> Option<()> {
        let card = self.snapshot["instances"][target].clone();
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        let mut grants = Vec::new();
        for ability in ABILITIES {
            if self
                .basic_conflict_strength(&card, &definition, ability, turn)
                .is_some_and(|strength| strength > 0)
            {
                grants.push(ability);
            }
        }
        for ability in grants {
            self.grant_continuous(target, ability, 1)?;
        }
        Some(())
    }

    pub(crate) fn converts_leadership_to_intrigue(&self, card: &Value) -> bool {
        let Some(turn) = self.snapshot["turn"].as_u64() else {
            return false;
        };
        card["abilityConversions"].as_array().is_some_and(|grants| {
            grants.iter().any(|grant| {
                grant["source"] == "leadership"
                    && grant["as"] == "intrigue"
                    && grant["untilTurn"] == turn
                    && self.conversion_action_active(grant["cardActionId"].as_str())
            })
        })
    }

    fn conversion_action_active(&self, id: Option<&str>) -> bool {
        let Some(id) = id else {
            return true;
        };
        self.snapshot["sourceActions"]
            .as_array()
            .is_some_and(|actions| {
                actions.iter().any(|action| {
                    action["id"] == id && action["canceled"] != true && action["stopped"] != true
                })
            })
    }

    fn boost_named_agitators(&mut self, actor: &str, turn: u64) -> Option<()> {
        let candidates = self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter_map(|(id, card)| {
                (card["controllerSeat"] == actor
                    && matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                    && card["neutralized"] != true
                    && card["textBlank"] != true)
                    .then_some((id.clone(), card["definitionId"].as_str()?.to_owned()))
            })
            .collect::<Vec<_>>();
        let ids = candidates
            .into_iter()
            .filter_map(|(id, definition_id)| {
                (self.event_catalog.as_deref()?.get(&definition_id)?["name"] == "Narn Agitator")
                    .then_some(id)
            })
            .collect::<Vec<_>>();
        for id in ids {
            let card = self.snapshot["instances"][&id].clone();
            let definition = self
                .event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?
                .clone();
            let mut grants = Vec::new();
            for ability in ABILITIES {
                if self
                    .basic_conflict_strength(&card, &definition, ability, turn)
                    .is_some_and(|strength| strength > 0)
                {
                    grants.push(ability);
                }
            }
            let continuous = self.snapshot["instances"][&id]["continuous"].as_array_mut()?;
            for ability in grants {
                continuous.push(json!({"ability":ability,"amount":1,"until":"endOfTurn"}));
            }
        }
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{KernelError, ResidentMatch};

    fn character(name: &str, behavior: &str, race: &str, cost: i64, identity: &str) -> Value {
        json!({
            "name":name,"primaryType":"character","subtypes":[],"printedRace":race,
            "startingAmbassador":false,"printedCost":cost,"printedMarks":{},"marksGranted":{},
            "boldTraits":[],"identityClass":identity,"undefinedInfluenceCost":false,
            "behaviorRefsByRuleset":{"published-original-v1":behavior},
            "printedAbilities":{"diplomacy":2,"intrigue":0,"psi":0,"leadership":1,"military":0}
        })
    }

    #[test]
    fn hague_adds_a_construction_token_when_rotated() -> Result<(), KernelError> {
        let definition = character(
            "General Hague",
            "character.general-hague",
            "Human",
            10,
            "limited",
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Human")
            ),
            Some(10)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            )
            .is_none()
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],
            "factions":[{"seatId":"a","race":"Human","displayName":"Human"}],
            "instances":{"hague":{
                "id":"hague","definitionId":"hague","ownerSeat":"a","controllerSeat":"a",
                "zone":"support","entryGeneration":2,"faceDown":false,"rotated":false,
                "neutralized":false,"continuous":[],"normalDamage":0
            }}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("hague".into(), definition);
        table.event_catalog = Some(catalog.into());
        let card = table.snapshot["instances"]["hague"].clone();
        let option = table
            .printed_ability_option("a", "hague", &card)
            .ok_or(KernelError::InvalidSnapshot("hague option"))?;
        assert_eq!(option["id"], "ability:hague:token");
        assert!(
            table
                .apply_printed_ability("a", "hague", "token", 2, 8, "pay", None)
                .is_some()
        );
        assert_eq!(
            table.snapshot["instances"]["hague"]["constructionTokens"],
            1
        );
        assert_eq!(table.snapshot["instances"]["hague"]["rotated"], true);
        assert_eq!(
            table.snapshot["events"][0]["summary"],
            "General Hague has 1 construction tokens."
        );
        assert_eq!(table.snapshot["sourceActions"][0]["key"], "ability");
        Ok(())
    }

    #[test]
    fn agitator_boosts_each_nonzero_ability_of_your_agitators() -> Result<(), KernelError> {
        let definition = character(
            "Narn Agitator",
            "character.narn-agitator",
            "Narn",
            4,
            "multiple",
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(4)
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],
            "factions":[{"seatId":"a","race":"Narn"}],
            "instances":{
                "one":{
                    "id":"one","definitionId":"agitator","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"faceDown":false,"rotated":false,
                    "neutralized":false,"continuous":[],"normalDamage":0,"printedDelta":{}
                },
                "two":{
                    "id":"two","definitionId":"agitator","ownerSeat":"a","controllerSeat":"a",
                    "zone":"innerCircle","entryGeneration":2,"faceDown":false,"rotated":false,
                    "neutralized":false,"continuous":[],"normalDamage":0,"printedDelta":{}
                },
                "other":{
                    "id":"other","definitionId":"other","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"faceDown":false,"rotated":false,
                    "neutralized":false,"continuous":[],"normalDamage":0,"printedDelta":{}
                }
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("agitator".into(), definition);
        catalog.insert(
            "other".into(),
            json!({"name":"Aide","primaryType":"character","printedAbilities":{"diplomacy":3,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        assert!(
            table
                .apply_printed_ability("a", "one", "boost", 2, 8, "pay", None)
                .is_some()
        );
        let boosted = &table.snapshot["instances"]["two"]["continuous"];
        assert_eq!(boosted.as_array().map(Vec::len), Some(2));
        assert!(boosted.as_array().is_some_and(|rows| {
            rows.iter()
                .any(|row| row["ability"] == "diplomacy" && row["amount"] == 1)
        }));
        assert!(
            boosted
                .as_array()
                .is_some_and(|rows| rows.iter().all(|row| row["ability"] != "intrigue"))
        );
        assert!(
            table.snapshot["instances"]["other"]["continuous"]
                .as_array()
                .is_some_and(Vec::is_empty)
        );
        let scored = table.snapshot["instances"]["one"].clone();
        let definition = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["agitator"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&scored, &definition, "diplomacy", 2),
            Some(3)
        );
        Ok(())
    }

    fn played(id: &str, definition: &str, seat: &str) -> Value {
        json!({
            "id":id,"definitionId":definition,"ownerSeat":seat,"controllerSeat":seat,
            "zone":"support","entryGeneration":2,"faceDown":false,"rotated":false,
            "neutralized":false,"continuous":[],"normalDamage":0,"printedDelta":{}
        })
    }

    #[test]
    fn durlan_gives_one_leadership_for_the_turn() -> Result<(), KernelError> {
        let mut definition = character(
            "Durlan",
            "character.rotate-boost-lead-1",
            "Minbari",
            8,
            "limited",
        );
        definition["boldTraits"] = json!(["Grey Council Member. Worker Caste."]);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(8)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            )
            .is_none()
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Minbari"}],
            "instances":{"durlan":played("durlan","durlan","a"),"ally":played("ally","ally","a")}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("durlan".into(), definition);
        catalog.insert(
            "ally".into(),
            json!({"name":"Aide","primaryType":"character","boldTraits":[],
                "printedAbilities":{"diplomacy":0,"intrigue":0,"psi":0,"leadership":1,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        let prompt = table
            .ability_target_prompt("a", "durlan", "lead", 4, 8)
            .ok_or(KernelError::InvalidSnapshot("durlan prompt"))?;
        assert_eq!(prompt["resume"]["flow"], "ability-target");
        assert_eq!(prompt["options"].as_array().map(Vec::len), Some(2));
        assert!(
            table
                .apply_printed_ability("a", "durlan", "lead", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        let ally = table.snapshot["instances"]["ally"].clone();
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["ally"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&ally, &scored, "leadership", 2),
            Some(2)
        );
        Ok(())
    }

    #[test]
    fn gaim_merchant_boosts_another_gaim_nonzero_ability() -> Result<(), KernelError> {
        let mut definition = character(
            "Gaim Merchant",
            "character.gaim-merchant",
            "Non-Aligned",
            5,
            "limited",
        );
        definition["boldTraits"] = json!(["Gaim."]);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Human")
            ),
            Some(5)
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Human"},{"seatId":"b","race":"Narn"}],
            "instances":{
                "merchant":played("merchant","merchant","a"),
                "gaim":played("gaim","gaim","b"),
                "human":played("human","human","a")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("merchant".into(), definition);
        catalog.insert(
            "gaim".into(),
            json!({"name":"Envoy","primaryType":"character","boldTraits":["Gaim Ambassador."],
                "printedAbilities":{"diplomacy":2,"intrigue":0,"psi":0,"leadership":1,"military":0}}),
        );
        catalog.insert(
            "human".into(),
            json!({"name":"Aide","primaryType":"character","boldTraits":["Human."],
                "printedAbilities":{"diplomacy":4,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        assert!(
            table
                .apply_printed_ability("a", "merchant", "gaim", 2, 8, "pay", Some("gaim"))
                .is_some()
        );
        assert!(
            table.snapshot["instances"]["gaim"]["continuous"]
                .as_array()
                .is_some_and(|rows| rows.len() == 2)
        );
        assert!(
            table.snapshot["instances"]["human"]["continuous"]
                .as_array()
                .is_some_and(Vec::is_empty)
        );
        Ok(())
    }

    #[test]
    fn renegade_telepath_adds_current_psi_to_a_wounded_teep() -> Result<(), KernelError> {
        let mut definition = character(
            "Renegade Telepath",
            "character.renegade-telepath",
            "Neutral",
            8,
            "limited",
        );
        definition["boldTraits"] = json!(["Media."]);
        definition["printedAbilities"]["psi"] = 4.into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(8)
        );
        let mut wounded = played("teep", "teep", "a");
        wounded["normalDamage"] = 5.into();
        wounded["neutralized"] = true.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Narn"}],
            "instances":{"renegade":played("renegade","renegade","a"),"teep":wounded}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("renegade".into(), definition);
        catalog.insert(
            "teep".into(),
            json!({"name":"Teep","primaryType":"character","boldTraits":[],
                "printedAbilities":{"diplomacy":0,"intrigue":0,"psi":2,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        assert!(
            table
                .apply_printed_ability("a", "renegade", "psi", 2, 8, "pay", Some("teep"))
                .is_some()
        );
        assert_eq!(
            table.snapshot["instances"]["teep"]["continuous"][0]["amount"],
            4
        );
        Ok(())
    }

    #[test]
    fn black_ops_lets_leadership_count_as_intrigue() -> Result<(), KernelError> {
        let definition = character(
            "Black Ops Consultant",
            "character.black-ops-consultant",
            "Neutral",
            6,
            "limited",
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(6)
        );
        let mut agent = played("agent", "agent", "a");
        agent["lastEntryMethod"] = "sponsor".into();
        agent["sponsoredBySeat"] = "a".into();
        agent["sponsoredAtTurn"] = 1.into();
        agent["severeDamage"] = 0.into();
        let sponsorship =
            crate::resident_sponsorship::sponsorship_records("a", "agent", "agent", 1, 3, 1)[1]
                .clone();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"operations":[],"eventPlays":[],"aftermathPlays":[],
            "ongoingSponsorships":[sponsorship],
            "factions":[{"seatId":"a","race":"Minbari","unrest":1,"displayName":"Minbari"}],
            "conflicts":[{
                "id":"conflict-5","type":"intrigue","status":"initiated","declaredTurn":2,
                "initiatorSeat":"a","alternateParticipationAbilities":[],
                "alternateOppositionAbilities":[],"commitments":[]
            }],
            "instances":{"ops":played("ops","ops","a"),"agent":agent}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("ops".into(), definition);
        let mut agent_definition = character(
            "Agent",
            "character.black-ops-consultant",
            "Minbari",
            3,
            "limited",
        );
        agent_definition["behaviorRefsByRuleset"]["published-original-v1"] = Value::Null;
        agent_definition["printedAbilities"] =
            json!({"diplomacy":0,"intrigue":0,"psi":0,"leadership":4,"military":0});
        catalog.insert("agent".into(), agent_definition);
        table.event_catalog = Some(catalog.into());
        assert!(
            table
                .apply_printed_ability("a", "ops", "convert", 2, 8, "pay", Some("agent"))
                .is_some()
        );
        let conflict = &table.snapshot["conflicts"][0];
        let options = table
            .basic_ordinary_conflict_options("a", conflict, "Inquiry")
            .ok_or(KernelError::InvalidSnapshot("intrigue options"))?;
        assert!(
            options
                .iter()
                .any(|option| option["id"] == "support:agent:conflict-5:leadership")
        );
        assert!(
            options
                .iter()
                .all(|option| option["id"] != "support:agent:conflict-5")
        );
        let selection = json!({"sourceAbility":"leadership","asAbility":"intrigue"});
        let participant = table
            .basic_participant(
                "a",
                "agent",
                "conflict-5",
                "support",
                (8, 0),
                Some(&selection),
            )
            .ok_or(KernelError::InvalidSnapshot("leadership as intrigue"))?;
        assert_eq!(participant.strength, 4);
        Ok(())
    }

    #[test]
    fn command_ship_adds_two_attack_damage_to_another_fleet() -> Result<(), KernelError> {
        let mut definition = character(
            "Command Ship",
            "fleet.command-ship",
            "Neutral",
            5,
            "limited",
        );
        definition["primaryType"] = "fleet".into();
        definition["printedAbilities"] =
            json!({"military":6,"diplomacy":0,"intrigue":0,"psi":0,"leadership":0});
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(5)
        );
        let left = crate::resident_sponsorship::sponsorship_records("a", "ship", "ship", 1, 5, 1)
            [1]
        .clone();
        let right =
            crate::resident_sponsorship::sponsorship_records("b", "target", "ship", 2, 5, 1)[1]
                .clone();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":1,"status":"playing","sequence":4,
            "receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"operations":[],"eventPlays":[],"sourceActions":[],
            "factions":[{"seatId":"a","race":"Narn"},{"seatId":"b","race":"Centauri"}],
            "ongoingSponsorships":[left, right],
            "instances":{
                "ship":json!({
                    "id":"ship","definitionId":"ship","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                    "sponsoredBySeat":"a","sponsoredAtTurn":1,"faceDown":false,"rotated":false,
                    "neutralized":false,"normalDamage":0,"severeDamage":0,"continuous":[],
                    "printedDelta":{}
                }),
                "target":json!({
                    "id":"target","definitionId":"ship","ownerSeat":"b","controllerSeat":"b",
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                    "sponsoredBySeat":"b","sponsoredAtTurn":1,"faceDown":false,"rotated":false,
                    "neutralized":false,"normalDamage":0,"severeDamage":0,"continuous":[],
                    "printedDelta":{}
                })
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("ship".into(), definition);
        table.event_catalog = Some(catalog.into());
        assert!(
            table
                .apply_printed_ability("a", "ship", "strike", 1, 8, "pay", Some("target"))
                .is_some()
        );
        assert_eq!(
            table.snapshot["instances"]["target"]["attackOutgoingBonusUntilEot"],
            2
        );
        let conflict = json!({
            "id":"conflict-3","type":"military","declaredTurn":1,"origin":"card","war":false
        });
        let boosted = table.snapshot["instances"]["target"].clone();
        let defender = table.snapshot["instances"]["ship"].clone();
        let attack = table
            .military_attack_exchange(
                "target",
                "ship",
                &conflict,
                8,
                12,
                false,
                [&boosted, &defender],
            )
            .ok_or(KernelError::InvalidSnapshot("bonus attack"))?;
        assert_eq!(attack.target_damage["severeDamage"], 2);
        Ok(())
    }

    fn supporting_group(name: &str, behavior: &str, cost: i64, traits: Value) -> Value {
        json!({
            "name":name,"primaryType":"group","subtypes":[],"printedRace":null,
            "printedCost":cost,"printedMarks":{},"marksGranted":{},"boldTraits":traits,
            "identityClass":"limited","undefinedInfluenceCost":false,"startingAmbassador":false,
            "behaviorRefsByRuleset":{"published-original-v1":behavior},"printedAbilities":{}
        })
    }

    fn group_table(
        group_id: &str,
        definition: Value,
        ally: Value,
    ) -> Result<ResidentMatch, KernelError> {
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Human"}],
            "instances":{
                "group":played("group", group_id, "a"),
                "ally":played("ally","ally","a")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert(group_id.into(), definition);
        catalog.insert("ally".into(), ally);
        table.event_catalog = Some(catalog.into());
        Ok(table)
    }

    #[test]
    fn diplomatic_corps_adds_diplomacy_only_while_rotated() -> Result<(), KernelError> {
        let definition =
            supporting_group("Diplomatic Corps", "group.rotate-boost-dip-2", 8, json!([]));
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(8)
        );
        let mut table = group_table(
            "corps",
            definition,
            json!({"name":"Aide","primaryType":"character","boldTraits":[],
                "printedAbilities":{"diplomacy":1,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        )?;
        assert!(
            table
                .apply_printed_ability("a", "group", "dip2", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        let ally = table.snapshot["instances"]["ally"].clone();
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["ally"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&ally, &scored, "diplomacy", 2),
            Some(3)
        );
        table.snapshot["instances"]["group"]["rotated"] = false.into();
        assert_eq!(
            table.basic_conflict_strength(&ally, &scored, "diplomacy", 2),
            Some(1)
        );
        Ok(())
    }

    #[test]
    fn extended_contacts_adds_intrigue_while_rotated() -> Result<(), KernelError> {
        let definition = supporting_group(
            "Extended Contacts",
            "group.rotate-boost-int-2",
            8,
            json!([]),
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Human")
            ),
            Some(8)
        );
        let mut table = group_table(
            "contacts",
            definition,
            json!({"name":"Aide","primaryType":"character","boldTraits":[],
                "printedAbilities":{"diplomacy":0,"intrigue":4,"psi":0,"leadership":0,"military":0}}),
        )?;
        assert!(
            table
                .apply_printed_ability("a", "group", "int2", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        let ally = table.snapshot["instances"]["ally"].clone();
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["ally"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&ally, &scored, "intrigue", 2),
            Some(6)
        );
        Ok(())
    }

    #[test]
    fn military_cadre_adds_leadership_while_rotated() -> Result<(), KernelError> {
        let definition =
            supporting_group("Military Cadre", "group.rotate-boost-lead-2", 8, json!([]));
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(8)
        );
        let mut table = group_table(
            "cadre",
            definition,
            json!({"name":"Aide","primaryType":"character","boldTraits":[],
                "printedAbilities":{"diplomacy":0,"intrigue":0,"psi":0,"leadership":2,"military":0}}),
        )?;
        assert!(
            table
                .apply_printed_ability("a", "group", "lead2", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        let ally = table.snapshot["instances"]["ally"].clone();
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["ally"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&ally, &scored, "leadership", 2),
            Some(4)
        );
        Ok(())
    }

    #[test]
    fn psi_academy_boosts_a_teep_while_rotated() -> Result<(), KernelError> {
        let definition = supporting_group("Psi Academy", "group.rotate-boost-psi-2", 4, json!([]));
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Centauri")
            ),
            Some(4)
        );
        let mut wounded = played("teep", "teep", "a");
        wounded["normalDamage"] = 3.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Centauri"}],
            "instances":{
                "group":played("group","academy","a"),
                "teep":wounded,
                "plain":played("plain","plain","a")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("academy".into(), definition);
        catalog.insert(
            "teep".into(),
            json!({"name":"Teep","primaryType":"character","boldTraits":[],
            "printedAbilities":{"diplomacy":0,"intrigue":0,"psi":2,"leadership":0,"military":0}}),
        );
        catalog.insert(
            "plain".into(),
            json!({"name":"Aide","primaryType":"character","boldTraits":[],
            "printedAbilities":{"diplomacy":3,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        let targets = table
            .ability_targets("a", "group", "psi2")
            .ok_or(KernelError::InvalidSnapshot("teeps"))?;
        assert_eq!(targets, vec!["teep".to_owned()]);
        assert!(
            table
                .apply_printed_ability("a", "group", "psi2", 2, 8, "pay", Some("teep"))
                .is_some()
        );
        table.snapshot["instances"]["teep"]["normalDamage"] = 0.into();
        let teep = table.snapshot["instances"]["teep"].clone();
        let scored = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["teep"]
            .clone();
        assert_eq!(
            table.basic_conflict_strength(&teep, &scored, "psi", 2),
            Some(4)
        );
        Ok(())
    }

    #[test]
    fn network_support_boosts_nonzero_media_abilities_while_rotated() -> Result<(), KernelError> {
        let definition = supporting_group(
            "Network Support",
            "group.network-support",
            6,
            json!(["Media."]),
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(6)
        );
        let mut table = group_table(
            "network",
            definition,
            json!({"name":"Reporter","primaryType":"character","boldTraits":["Media."],
                "printedAbilities":{"diplomacy":2,"intrigue":0,"psi":0,"leadership":1,"military":0}}),
        )?;
        let mut human = played("human", "human", "a");
        human["definitionId"] = "human".into();
        table.snapshot["instances"]["human"] = human;
        table.event_catalog.as_mut().map(std::sync::Arc::make_mut).ok_or(KernelError::InvalidSnapshot("catalog"))?.insert(
            "human".into(),
            json!({"name":"Aide","primaryType":"character","boldTraits":["Human."],
                "printedAbilities":{"diplomacy":4,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        assert!(
            table
                .apply_printed_ability("a", "group", "media", 2, 8, "pay", Some("human"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "group", "media", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        let rows = table.snapshot["instances"]["ally"]["continuous"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("boost"))?;
        assert_eq!(rows.len(), 2);
        assert!(
            rows.iter()
                .all(|row| row["amount"] == 3 && row["until"] == "whileSourceRotated")
        );
        Ok(())
    }

    fn abilities(diplomacy: i64, intrigue: i64, psi: i64, leadership: i64, military: i64) -> Value {
        json!({
            "diplomacy":diplomacy,"intrigue":intrigue,"psi":psi,
            "leadership":leadership,"military":military
        })
    }

    #[test]
    fn hedrnn_rotates_another_minbari_for_no_effect() -> Result<(), KernelError> {
        let mut definition = character(
            "Hedronn",
            "character.rotate-minbari-target",
            "Minbari",
            9,
            "limited",
        );
        definition["boldTraits"] = json!(["Grey Council Member. Warrior Caste."]);
        definition["printedAbilities"] = abilities(6, 3, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(9)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            )
            .is_none()
        );
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Minbari"}],
            "instances":{
                "hedronn":played("hedronn","hedronn","a"),
                "ally":played("ally","minbari","a"),
                "second":played("second","minbari","a"),
                "other":played("other","narn","a")
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("hedronn".into(), definition);
        catalog.insert(
            "minbari".into(),
            json!({"name":"Aide","primaryType":"character","printedRace":"Minbari","boldTraits":[],
                "printedAbilities":{"diplomacy":2,"intrigue":0,"psi":0,"leadership":1,"military":0}}),
        );
        catalog.insert(
            "narn".into(),
            json!({"name":"Narn","primaryType":"character","printedRace":"Narn","boldTraits":[],
                "printedAbilities":{"diplomacy":2,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        let prompt = table
            .ability_target_prompt("a", "hedronn", "minbari", 4, 8)
            .ok_or(KernelError::InvalidSnapshot("hedronn prompt"))?;
        assert_eq!(prompt["options"].as_array().map(Vec::len), Some(2));
        assert!(
            table
                .apply_printed_ability("a", "hedronn", "minbari", 2, 8, "pay", Some("other"))
                .is_none()
        );
        assert_eq!(table.snapshot["instances"]["hedronn"]["rotated"], false);
        assert!(
            table
                .apply_printed_ability("a", "hedronn", "minbari", 2, 8, "pay", Some("ally"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["hedronn"]["rotated"], true);
        assert_eq!(
            table.snapshot["instances"]["hedronn"]["rotationSequence"],
            8
        );
        assert_eq!(table.snapshot["instances"]["ally"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["ally"]["rotationSequence"], 9);
        assert_eq!(table.snapshot["instances"]["second"]["rotated"], false);
        assert!(
            table.snapshot["sourceActions"]
                .as_array()
                .is_some_and(|actions| {
                    actions.iter().any(|action| {
                        action["sourceId"] == "ally"
                            && action["key"] == "ability"
                            && action["rotationSequence"] == 9
                            && action["turn"] == 2
                    })
                })
        );
        assert!(
            table.snapshot["nativeCharacterRotations"]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|row| row["id"] == "ally"))
        );
        Ok(())
    }

    #[test]
    fn narn_rabble_rotates_a_character_of_ability_four_or_less() -> Result<(), KernelError> {
        let mut definition =
            supporting_group("Narn Rabble", "group.rotate-weak-character", 7, json!([]));
        definition["printedRace"] = "Narn".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Narn")
            ),
            Some(7)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Human")
            )
            .is_none()
        );
        let mut wounded = played("wounded", "strong", "a");
        wounded["normalDamage"] = 2.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Narn"}],
            "instances":{
                "rabble":played("rabble","rabble","a"),
                "weak":played("weak","weak","a"),
                "strong":played("strong","strong","a"),
                "wounded":wounded
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("rabble".into(), definition);
        catalog.insert(
            "weak".into(),
            json!({"name":"Clerk","primaryType":"character","printedRace":"Narn","boldTraits":[],
                "printedAbilities":{"diplomacy":4,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        catalog.insert(
            "strong".into(),
            json!({"name":"Captain","primaryType":"character","printedRace":"Narn","boldTraits":[],
                "printedAbilities":{"diplomacy":6,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        let targets = table
            .ability_targets("a", "rabble", "weak")
            .ok_or(KernelError::InvalidSnapshot("rabble targets"))?;
        assert_eq!(targets, vec!["weak".to_owned()]);
        assert!(
            table
                .apply_printed_ability("a", "rabble", "weak", 2, 8, "pay", Some("strong"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "rabble", "weak", 2, 8, "pay", Some("weak"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["rabble"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["weak"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["weak"]["rotationSequence"], 9);
        assert_eq!(table.snapshot["instances"]["strong"]["rotated"], false);
        assert_eq!(table.snapshot["instances"]["wounded"]["rotated"], false);
        Ok(())
    }

    #[test]
    fn movekk_rotates_a_weaker_shadow_card() -> Result<(), KernelError> {
        let mut definition = character("Movekk", "character.movekk", "Minbari", 8, "limited");
        definition["boldTraits"] = json!(["Warrior Caste. Ranger."]);
        definition["printedAbilities"] = abilities(1, 0, 5, 1, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(8)
        );
        let mut wounded = played("wounded", "shadow", "b");
        wounded["normalDamage"] = 3.into();
        let mut spent = played("spent", "shadow", "b");
        spent["rotated"] = true.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Minbari"},{"seatId":"b","race":"Shadow"}],
            "instances":{
                "movekk":played("movekk","movekk","a"),
                "weak":played("weak","shadow","b"),
                "strong":played("strong","tall","b"),
                "wounded":wounded,
                "fleet":played("fleet","fleet","b"),
                "human":played("human","human","a"),
                "spent":spent
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("movekk".into(), definition);
        catalog.insert(
            "shadow".into(),
            json!({"name":"Shadow","primaryType":"character","printedRace":"Shadow","boldTraits":[],
                "printedAbilities":{"diplomacy":4,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        catalog.insert(
            "tall".into(),
            json!({"name":"Tall","primaryType":"character","printedRace":"Shadow","boldTraits":[],
                "printedAbilities":{"diplomacy":6,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        catalog.insert(
            "fleet".into(),
            json!({"name":"Shadow Fleet","primaryType":"fleet","printedRace":"Shadow","boldTraits":[],
                "printedAbilities":{"diplomacy":0,"intrigue":0,"psi":0,"leadership":0,"military":1}}),
        );
        catalog.insert(
            "human".into(),
            json!({"name":"Aide","primaryType":"character","printedRace":"Human","boldTraits":[],
                "printedAbilities":{"diplomacy":1,"intrigue":0,"psi":0,"leadership":0,"military":0}}),
        );
        table.event_catalog = Some(catalog.into());
        let targets = table
            .ability_targets("a", "movekk", "shadow")
            .ok_or(KernelError::InvalidSnapshot("shadow targets"))?;
        assert!(targets.iter().any(|id| id == "weak"));
        assert!(targets.iter().any(|id| id == "wounded"));
        assert!(targets.iter().any(|id| id == "fleet"));
        assert!(targets.iter().any(|id| id == "spent"));
        assert!(targets.iter().all(|id| id != "strong" && id != "human"));
        assert!(
            table
                .apply_printed_ability("a", "movekk", "shadow", 2, 8, "pay", Some("strong"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "movekk", "shadow", 2, 8, "pay", Some("fleet"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["movekk"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["fleet"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["fleet"]["rotationSequence"], 9);
        assert!(
            table.snapshot["nativeCharacterRotations"]
                .as_array()
                .is_none_or(|rows| rows.iter().all(|row| row["id"] != "fleet"))
        );
        assert!(
            table.snapshot["sourceActions"]
                .as_array()
                .is_some_and(|actions| {
                    actions
                        .iter()
                        .any(|action| action["sourceId"] == "fleet" && action["key"] == "ability")
                })
        );
        Ok(())
    }

    fn sponsored(id: &str, definition: &str, seat: &str, cost: i64) -> (Value, Value) {
        let mut card = played(id, definition, seat);
        card["lastEntryMethod"] = "sponsor".into();
        card["sponsoredBySeat"] = seat.into();
        card["sponsoredAtTurn"] = 1.into();
        card["severeDamage"] = 0.into();
        let record =
            crate::resident_sponsorship::sponsorship_records(seat, id, definition, 1, cost, 1)[1]
                .clone();
        (card, record)
    }

    #[test]
    fn talia_cannot_attack_and_verano_cannot_be_attacked() -> Result<(), KernelError> {
        let talia = character(
            "Talia Winters",
            "character.cannot-attack",
            "Human",
            6,
            "limited",
        );
        let verano = character(
            "Minister Verano",
            "character.cannot-attack-or-be-attacked",
            "Centauri",
            8,
            "limited",
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &talia,
                "published-original-v1",
                &json!("Human")
            ),
            Some(6)
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &verano,
                "published-original-v1",
                &json!("Centauri")
            ),
            Some(8)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &talia,
                "published-original-v1",
                &json!("Narn")
            )
            .is_none()
        );
        let (talia_card, talia_record) = sponsored("talia", "talia", "a", 6);
        let (verano_card, verano_record) = sponsored("verano", "verano", "b", 8);
        let (striker_card, striker_record) = sponsored("striker", "striker", "a", 3);
        let (foe_card, foe_record) = sponsored("foe", "foe", "b", 3);
        let mut striker = character("Striker", "character.cannot-attack", "Human", 3, "limited");
        striker["behaviorRefsByRuleset"]["published-original-v1"] = Value::Null;
        let mut foe = character("Foe", "character.cannot-attack", "Centauri", 3, "limited");
        foe["behaviorRefsByRuleset"]["published-original-v1"] = Value::Null;
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"operations":[],"eventPlays":[],"aftermathPlays":[],
            "ongoingSponsorships":[talia_record, verano_record, striker_record, foe_record],
            "factions":[
                {"seatId":"a","race":"Human","unrest":0,"displayName":"Human"},
                {"seatId":"b","race":"Centauri","unrest":0,"displayName":"Centauri"}
            ],
            "conflicts":[{
                "id":"conflict-5","type":"diplomacy","status":"initiated","declaredTurn":2,
                "initiatorSeat":"a","alternateParticipationAbilities":[],
                "alternateOppositionAbilities":[],
                "commitments":[
                    {"instanceId":"verano","seatId":"b","role":"oppose","asAbility":"diplomacy",
                        "sourceAbility":"diplomacy","entryGeneration":2},
                    {"instanceId":"foe","seatId":"b","role":"oppose","asAbility":"diplomacy",
                        "sourceAbility":"diplomacy","entryGeneration":2}
                ]
            }],
            "instances":{
                "talia":talia_card,"verano":verano_card,"striker":striker_card,"foe":foe_card
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("talia".into(), talia);
        catalog.insert("verano".into(), verano);
        catalog.insert("striker".into(), striker);
        catalog.insert("foe".into(), foe);
        table.event_catalog = Some(catalog.into());
        let talia_in_play = table.snapshot["instances"]["talia"].clone();
        assert!(
            table
                .printed_ability_option("a", "talia", &talia_in_play)
                .is_none()
        );
        let conflict = &table.snapshot["conflicts"][0];
        let options = table
            .basic_ordinary_conflict_options("a", conflict, "Inquiry")
            .ok_or(KernelError::InvalidSnapshot("attack options"))?;
        assert!(options.iter().all(|option| {
            !option["id"]
                .as_str()
                .unwrap_or("")
                .starts_with("attack:talia:")
        }));
        assert!(
            options
                .iter()
                .any(|option| option["id"] == "attack:striker:foe:conflict-5")
        );
        assert!(
            options
                .iter()
                .all(|option| option["id"] != "attack:striker:verano:conflict-5")
        );
        Ok(())
    }

    #[test]
    fn hyach_matriarch_rotates_a_weaker_ready_non_ambassador() -> Result<(), KernelError> {
        let mut definition = character(
            "Hyach Matriarch",
            "character.hyach-matriarch",
            "Non-Aligned",
            9,
            "limited",
        );
        definition["boldTraits"] = json!(["Hyach."]);
        definition["printedAbilities"] = abilities(0, 0, 8, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Non-Aligned")
            ),
            Some(9)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &definition,
                "published-original-v1",
                &json!("Human")
            )
            .is_none()
        );
        let mut wounded = played("wounded", "giant", "a");
        wounded["normalDamage"] = 5.into();
        let mut spent = played("spent", "weak", "a");
        spent["rotated"] = true.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],
            "factions":[{"seatId":"a","race":"Non-Aligned","ambassadorInstanceId":"envoy"}],
            "instances":{
                "matriarch":played("matriarch","matriarch","a"),
                "weak":played("weak","weak","a"),
                "peer":played("peer","peer","a"),
                "envoy":played("envoy","weak","a"),
                "wounded":wounded,
                "spent":spent
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("matriarch".into(), definition);
        for (name, psi) in [("weak", 5), ("peer", 8), ("giant", 9)] {
            catalog.insert(
                name.into(),
                json!({"name":name,"primaryType":"character","printedRace":"Human","boldTraits":[],
                    "printedAbilities":abilities(0, 0, psi, 0, 0)}),
            );
        }
        table.event_catalog = Some(catalog.into());
        let targets = table
            .ability_targets("a", "matriarch", "hyach")
            .ok_or(KernelError::InvalidSnapshot("hyach targets"))?;
        assert!(targets.iter().any(|id| id == "weak"));
        assert!(targets.iter().any(|id| id == "wounded"));
        assert!(
            targets
                .iter()
                .all(|id| id != "peer" && id != "spent" && id != "envoy" && id != "matriarch")
        );
        assert!(
            table
                .apply_printed_ability("a", "matriarch", "hyach", 2, 8, "pay", Some("peer"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "matriarch", "hyach", 2, 8, "pay", Some("weak"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["matriarch"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["weak"]["rotated"], true);
        assert_eq!(table.snapshot["instances"]["weak"]["rotationSequence"], 9);
        Ok(())
    }

    #[test]
    fn rogue_telepath_ignores_three_points_of_attack_damage() -> Result<(), KernelError> {
        let mut rogue = character(
            "Rogue Telepath",
            "character.attack-resist-3",
            "Neutral",
            6,
            "limited",
        );
        rogue["printedAbilities"] = abilities(0, 2, 4, 0, 0);
        for race in ["Human", "Centauri", "Narn"] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &rogue,
                    "published-original-v1",
                    &json!(race)
                ),
                Some(6)
            );
        }
        let mut striker = character("Striker", "character.none", "Human", 3, "limited");
        striker["behaviorRefsByRuleset"]["published-original-v1"] = Value::Null;
        striker["printedAbilities"] = abilities(5, 0, 0, 0, 0);
        let mut plain = character("Plain", "character.none", "Centauri", 3, "limited");
        plain["behaviorRefsByRuleset"]["published-original-v1"] = Value::Null;
        plain["printedAbilities"] = abilities(6, 0, 0, 0, 0);
        let (striker_card, striker_record) = sponsored("striker", "striker", "a", 3);
        let (rogue_card, _) = sponsored("rogue", "rogue", "b", 6);
        let (plain_card, _) = sponsored("plain", "plain", "b", 3);
        let rogue_record =
            crate::resident_sponsorship::sponsorship_records("b", "rogue", "rogue", 2, 6, 1)[1]
                .clone();
        let plain_record =
            crate::resident_sponsorship::sponsorship_records("b", "plain", "plain", 3, 3, 1)[1]
                .clone();
        let table = {
            let mut table = ResidentMatch::from_value(json!({
                "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
                "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
                "events":[],"operations":[],"eventPlays":[],"aftermathPlays":[],
                "ongoingSponsorships":[striker_record, rogue_record, plain_record],
                "factions":[
                    {"seatId":"a","race":"Human","unrest":0},
                    {"seatId":"b","race":"Centauri","unrest":0}
                ],
                "instances":{"striker":striker_card.clone(),"rogue":rogue_card.clone(),"plain":plain_card.clone()}
            }))?;
            let mut catalog = serde_json::Map::new();
            catalog.insert("striker".into(), striker);
            catalog.insert("rogue".into(), rogue);
            catalog.insert("plain".into(), plain);
            table.event_catalog = Some(catalog.into());
            table
        };
        let conflict = json!({
            "id":"conflict-5","type":"diplomacy","status":"initiated","declaredTurn":2,
            "origin":"card","war":false,"initiatorSeat":"a",
            "alternateParticipationAbilities":[],"alternateOppositionAbilities":[],
            "commitments":[]
        });
        let hit = table
            .basic_attack_exchange(
                "striker",
                "rogue",
                &conflict,
                8,
                12,
                false,
                None,
                false,
                None,
                [&striker_card, &rogue_card],
            )
            .ok_or(KernelError::InvalidSnapshot("rogue attack"))?;
        assert_eq!(hit.target_damage["normalDamage"], 2);
        assert_eq!(hit.target_damage["neutralized"], false);
        let control = table
            .basic_attack_exchange(
                "striker",
                "plain",
                &conflict,
                8,
                12,
                false,
                None,
                false,
                None,
                [&striker_card, &plain_card],
            )
            .ok_or(KernelError::InvalidSnapshot("plain attack"))?;
        assert_eq!(control.target_damage["normalDamage"], 5);
        Ok(())
    }

    #[test]
    fn warren_keffer_cuts_damage_to_the_fleet_he_leads() -> Result<(), KernelError> {
        let mut keffer = character(
            "Warren Keffer",
            "character.led-fleet-resist-1",
            "Human",
            5,
            "limited",
        );
        keffer["printedAbilities"] = abilities(0, 0, 0, 2, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &keffer,
                "published-original-v1",
                &json!("Human")
            ),
            Some(5)
        );
        assert!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &keffer,
                "published-original-v1",
                &json!("Narn")
            )
            .is_none()
        );
        let mut ship = character(
            "Command Ship",
            "fleet.command-ship",
            "Neutral",
            5,
            "limited",
        );
        ship["primaryType"] = "fleet".into();
        ship["printedAbilities"] = abilities(0, 0, 0, 0, 6);
        let attacker_record =
            crate::resident_sponsorship::sponsorship_records("a", "ship", "ship", 1, 5, 1)[1]
                .clone();
        let defender_record =
            crate::resident_sponsorship::sponsorship_records("b", "target", "ship", 2, 5, 1)[1]
                .clone();
        let keffer_record =
            crate::resident_sponsorship::sponsorship_records("b", "keffer", "keffer", 3, 5, 1)[1]
                .clone();
        let fleet = |id: &str, seat: &str| {
            json!({
                "id":id,"definitionId":"ship","ownerSeat":seat,"controllerSeat":seat,
                "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                "sponsoredBySeat":seat,"sponsoredAtTurn":1,"faceDown":false,"rotated":false,
                "neutralized":false,"normalDamage":0,"severeDamage":0,"continuous":[],
                "printedDelta":{}
            })
        };
        let mut leader = played("keffer", "keffer", "b");
        leader["lastEntryMethod"] = "sponsor".into();
        leader["sponsoredBySeat"] = "b".into();
        leader["sponsoredAtTurn"] = 1.into();
        leader["severeDamage"] = 0.into();
        leader["rotated"] = true.into();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":1,"status":"playing","sequence":4,
            "receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"operations":[],"eventPlays":[],
            "sourceActions":[{
                "id":"card-action-3","sourceId":"keffer","generation":2,"turn":1,
                "rotationSequence":3,"key":"lead","leadingFleetId":"target"
            }],
            "factions":[{"seatId":"a","race":"Narn"},{"seatId":"b","race":"Human"}],
            "ongoingSponsorships":[attacker_record, defender_record, keffer_record],
            "instances":{"ship":fleet("ship","a"),"target":fleet("target","b"),"keffer":leader}
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("ship".into(), ship);
        catalog.insert("keffer".into(), keffer);
        table.event_catalog = Some(catalog.into());
        let conflict = json!({
            "id":"conflict-3","type":"military","declaredTurn":1,"origin":"card","war":false
        });
        let [attacker, defender] = [
            table.snapshot["instances"]["ship"].clone(),
            table.snapshot["instances"]["target"].clone(),
        ];
        let led = table
            .military_attack_exchange(
                "ship",
                "target",
                &conflict,
                8,
                12,
                false,
                [&attacker, &defender],
            )
            .ok_or(KernelError::InvalidSnapshot("led attack"))?;
        assert_eq!(led.target_damage["normalDamage"], 5);
        assert_eq!(led.target_damage["neutralized"], false);
        table.snapshot["sourceActions"] = json!([]);
        table.snapshot["instances"]["keffer"]["rotated"] = false.into();
        let bare = table
            .military_attack_exchange(
                "ship",
                "target",
                &conflict,
                8,
                12,
                false,
                [&attacker, &defender],
            )
            .ok_or(KernelError::InvalidSnapshot("bare attack"))?;
        assert_eq!(bare.target_damage["neutralized"], true);
        Ok(())
    }

    fn circle_table(
        definition_id: &str,
        race: &str,
        definition: Value,
    ) -> Result<ResidentMatch, KernelError> {
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],
            "factions":[{"seatId":"a","race":race},{"seatId":"b","race":"Narn"}],
            "instances":{
                "self":played("self",definition_id,"a"),
                "one":played("one","human_council","a"),
                "two":played("two","human_plain","a"),
                "narn":played("narn","narn_council","a"),
                "foe":played("foe","human_council","b")
            }
        }))?;
        for id in ["one", "two", "narn", "foe"] {
            table.snapshot["instances"][id]["zone"] = "innerCircle".into();
        }
        let mut catalog = serde_json::Map::new();
        catalog.insert(definition_id.into(), definition);
        let member = |race: &str, traits: Value| {
            json!({"name":"Member","primaryType":"character","printedRace":race,"boldTraits":traits,
                "normalizedTraits":[],"printedAbilities":abilities(0, 0, 0, 0, 0)})
        };
        catalog.insert(
            "human_council".into(),
            member("Human", json!(["Grey Council Member."])),
        );
        catalog.insert("human_plain".into(), member("Human", json!([])));
        catalog.insert(
            "narn_council".into(),
            member("Narn", json!(["Grey Council Member."])),
        );
        table.event_catalog = Some(catalog.into());
        Ok(table)
    }

    #[test]
    fn zack_allan_gains_intrigue_for_each_human_in_the_inner_circle() -> Result<(), KernelError> {
        let mut zack = character("Zack Allan", "character.zack-allan", "Human", 6, "limited");
        zack["printedAbilities"] = abilities(1, 1, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &zack,
                "published-original-v1",
                &json!("Human")
            ),
            Some(6)
        );
        let mut table = circle_table("zack", "Human", zack.clone())?;
        let card = table.snapshot["instances"]["self"].clone();
        assert_eq!(
            table.basic_conflict_strength(&card, &zack, "intrigue", 2),
            Some(3)
        );
        assert_eq!(
            table.basic_conflict_strength(&card, &zack, "diplomacy", 2),
            Some(1)
        );
        table.snapshot["instances"]["two"]["loyaltyRace"] = "Narn".into();
        assert!(
            table
                .basic_conflict_strength(&card, &zack, "intrigue", 2)
                .is_none()
        );
        Ok(())
    }

    #[test]
    fn grey_council_servitor_gains_diplomacy_and_neutralizes_at_the_higher_value()
    -> Result<(), KernelError> {
        let mut servitor = character(
            "Grey Council Servitor",
            "character.grey-council-servitor",
            "Minbari",
            6,
            "limited",
        );
        servitor["boldTraits"] = json!(["Worker Caste."]);
        servitor["printedAbilities"] = abilities(1, 2, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &servitor,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(6)
        );
        let mut table = circle_table("servitor", "Minbari", servitor.clone())?;
        let card = table.snapshot["instances"]["self"].clone();
        assert_eq!(
            table.basic_conflict_strength(&card, &servitor, "diplomacy", 2),
            Some(3)
        );
        assert_eq!(
            table.basic_conflict_strength(&card, &servitor, "intrigue", 2),
            Some(2)
        );
        let (mut sponsored_card, record) = sponsored("self", "servitor", "a", 6);
        sponsored_card["zone"] = "support".into();
        table.snapshot["ongoingSponsorships"] = json!([record]);
        table.snapshot["instances"]["self"] = sponsored_card;
        let (spared, _) = table
            .basic_damage_outcome("self", 2, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("spared"))?;
        assert_eq!(spared["neutralized"], false);
        let (lost, _) = table
            .basic_damage_outcome("self", 3, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("lost"))?;
        assert_eq!(lost["neutralized"], true);
        Ok(())
    }

    #[test]
    fn tonia_wallis_gains_diplomacy_only_while_her_faction_is_at_war() -> Result<(), KernelError> {
        let mut tonia = character(
            "Tonia Wallis",
            "character.dip-while-at-war-2",
            "Neutral",
            5,
            "limited",
        );
        tonia["boldTraits"] = json!(["Media."]);
        tonia["printedAbilities"] = abilities(1, 0, 0, 1, 0);
        for race in ["Human", "Narn"] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &tonia,
                    "published-original-v1",
                    &json!(race)
                ),
                Some(5)
            );
        }
        let mut wrong_traits = tonia.clone();
        wrong_traits["boldTraits"] = json!([]);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &wrong_traits,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let mut table = circle_table("tonia", "Human", tonia.clone())?;
        let (mut sponsored_card, record) = sponsored("self", "tonia", "a", 5);
        sponsored_card["zone"] = "support".into();
        table.snapshot["ongoingSponsorships"] = json!([record]);
        table.snapshot["instances"]["self"] = sponsored_card;
        table.snapshot["relations"] = json!([]);
        let strength = |table: &ResidentMatch, ability: &str| {
            let card = table.snapshot["instances"]["self"].clone();
            table.basic_conflict_strength(&card, &tonia, ability, 2)
        };
        assert_eq!(strength(&table, "diplomacy"), Some(1));
        // A war between two other seats does not count.
        table.snapshot["relations"] = json!([{"kind":"war","parties":["b","c"]}]);
        assert_eq!(strength(&table, "diplomacy"), Some(1));
        table.snapshot["relations"] = json!([{"kind":"war","parties":["a","b"]}]);
        assert_eq!(strength(&table, "diplomacy"), Some(3));
        assert_eq!(strength(&table, "leadership"), Some(1));
        // The neutralization threshold rises with the bonus.
        let (spared, _) = table
            .basic_damage_outcome("self", 2, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("spared"))?;
        assert_eq!(spared["neutralized"], false);
        let (lost, _) = table
            .basic_damage_outcome("self", 3, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("lost"))?;
        assert_eq!(lost["neutralized"], true);
        // Blanked text loses the bonus.
        table.snapshot["instances"]["self"]["textBlank"] = true.into();
        assert_eq!(strength(&table, "diplomacy"), Some(1));
        Ok(())
    }

    #[test]
    fn dhaliri_suffers_one_more_severe_damage_when_neutralized() -> Result<(), KernelError> {
        let mut dhaliri = character("Dhaliri", "character.dhaliri", "Minbari", 8, "limited");
        dhaliri["boldTraits"] = json!(["Grey Council Member. Religious Caste."]);
        dhaliri["printedAbilities"] = abilities(6, 2, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &dhaliri,
                "published-original-v1",
                &json!("Minbari")
            ),
            Some(8)
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &dhaliri,
                "published-original-v1",
                &json!("Narn")
            ),
            None
        );
        let mut table = circle_table("dhaliri", "Minbari", dhaliri)?;
        let (mut sponsored_card, record) = sponsored("self", "dhaliri", "a", 8);
        sponsored_card["zone"] = "support".into();
        table.snapshot["ongoingSponsorships"] = json!([record]);
        table.snapshot["instances"]["self"] = sponsored_card;
        let (spared, _) = table
            .basic_damage_outcome("self", 5, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("spared"))?;
        assert_eq!(spared["neutralized"], false);
        assert_eq!(spared["severeDamage"], 0);
        let (exact, _) = table
            .basic_damage_outcome("self", 6, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("exact"))?;
        assert_eq!(exact["neutralized"], true);
        assert_eq!(exact["severeDamage"], 1);
        let (over, _) = table
            .basic_damage_outcome("self", 8, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("over"))?;
        assert_eq!(over["severeDamage"], 3);
        // Blanked text suffers only the ordinary overkill.
        table.snapshot["instances"]["self"]["textBlank"] = true.into();
        let (blank, _) = table
            .basic_damage_outcome("self", 8, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("blank"))?;
        assert_eq!(blank["severeDamage"], 2);
        Ok(())
    }

    #[test]
    fn telepath_for_hire_cannot_be_promoted_unless_text_is_blank() -> Result<(), KernelError> {
        let mut hire = character(
            "Telepath for Hire",
            "character.cannot-promote",
            "Centauri",
            1,
            "multiple",
        );
        hire["boldTraits"] = json!(["Mercenary."]);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &hire,
                "published-original-v1",
                &json!("Centauri")
            ),
            Some(1)
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &hire,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        // A same-shaped control card with another name is not enabled.
        let mut control = hire.clone();
        control["name"] = "Fixture Control".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &control,
                "published-original-v1",
                &json!("Centauri")
            ),
            None
        );
        let mut table = circle_table("hire", "Centauri", hire)?;
        let card = table.snapshot["instances"]["self"].clone();
        assert!(table.printed_cannot_promote(&card));
        let peer = table.snapshot["instances"]["two"].clone();
        assert!(!table.printed_cannot_promote(&peer));
        table.snapshot["instances"]["self"]["textBlank"] = true.into();
        let blanked = table.snapshot["instances"]["self"].clone();
        assert!(!table.printed_cannot_promote(&blanked));
        Ok(())
    }

    fn half_psi_table(
        group: &str,
        name: &str,
        behavior: &str,
        copies: &[&str],
    ) -> Result<ResidentMatch, KernelError> {
        let mut definition = supporting_group(name, behavior, 6, json!([]));
        definition["identityClass"] = "multiple".into();
        let mut instances = serde_json::Map::new();
        for copy in copies {
            instances.insert((*copy).into(), played(copy, group, "a"));
        }
        let mut teep = played("teep", "teep", "a");
        teep["normalDamage"] = 0.into();
        instances.insert("teep".into(), teep);
        instances.insert("zero".into(), played("zero", "zero", "a"));
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"factions":[{"seatId":"a","race":"Human"}],
            "instances":instances
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert(group.into(), definition);
        catalog.insert(
            "teep".into(),
            json!({"name":"Teep","primaryType":"character","boldTraits":[],
                "printedAbilities":abilities(1, 1, 5, 1, 0)}),
        );
        catalog.insert(
            "zero".into(),
            json!({"name":"Plain","primaryType":"character","boldTraits":[],
                "printedAbilities":abilities(2, 0, 0, 0, 0)}),
        );
        table.event_catalog = Some(catalog.into());
        Ok(table)
    }

    #[test]
    fn telepath_groups_add_half_psi_while_rotated_to_one_target_each() -> Result<(), KernelError> {
        let cases = [
            (
                "Commercial Telepaths",
                "group.commercial-telepaths",
                "teldip",
                "diplomacy",
            ),
            ("Secret Police", "group.secret-police", "telint", "intrigue"),
            (
                "Military Telepaths",
                "group.military-telepaths",
                "tellead",
                "leadership",
            ),
        ];
        for (name, behavior, kind, ability) in cases {
            let mut table = half_psi_table("grp", name, behavior, &["first", "second"])?;
            for seat in ["Human", "Narn"] {
                assert_eq!(
                    crate::resident_sponsorship::basic_sponsorship_cost(
                        &table
                            .event_catalog
                            .as_ref()
                            .ok_or(KernelError::InvalidSnapshot("catalog"))?["grp"],
                        "published-original-v1",
                        &json!(seat)
                    ),
                    Some(6),
                    "{name} is sponsorable by any race"
                );
            }
            let mut limited = table
                .event_catalog
                .as_ref()
                .ok_or(KernelError::InvalidSnapshot("catalog"))?["grp"]
                .clone();
            limited["identityClass"] = "limited".into();
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &limited,
                    "published-original-v1",
                    &json!("Human")
                ),
                None,
                "{name} is a multiple card"
            );
            let scored = |table: &ResidentMatch, id: &str, ability: &str| {
                let card = table.snapshot["instances"][id].clone();
                let definition =
                    table.event_catalog.as_deref()?[card["definitionId"].as_str()?].clone();
                table.basic_conflict_strength(&card, &definition, ability, 2)
            };
            // Both copies may target the Psi 5 teep before either has acted.
            let first_targets = table
                .ability_targets("a", "first", kind)
                .ok_or(KernelError::InvalidSnapshot("targets"))?;
            assert!(first_targets.contains(&"teep".to_owned()));
            assert!(first_targets.contains(&"zero".to_owned()));
            assert!(
                table
                    .apply_printed_ability("a", "first", kind, 2, 8, "pay", Some("teep"))
                    .is_some()
            );
            // ceil(5 / 2) = 3 on top of the printed ability.
            let printed = 1;
            assert_eq!(scored(&table, "teep", ability), Some(printed + 3));
            // Another copy cannot target a character this name already targets.
            let second_targets = table
                .ability_targets("a", "second", kind)
                .ok_or(KernelError::InvalidSnapshot("targets"))?;
            assert!(
                !second_targets.contains(&"teep".to_owned()),
                "{name} exclusive"
            );
            assert!(second_targets.contains(&"zero".to_owned()));
            // Readying the group ends the bonus and frees the target.
            table.snapshot["instances"]["first"]["rotated"] = false.into();
            assert_eq!(scored(&table, "teep", ability), Some(printed));
            let freed = table
                .ability_targets("a", "second", kind)
                .ok_or(KernelError::InvalidSnapshot("targets"))?;
            assert!(freed.contains(&"teep".to_owned()));
        }
        Ok(())
    }

    #[test]
    fn telepath_group_gives_nothing_to_a_zero_psi_target() -> Result<(), KernelError> {
        let mut table = half_psi_table("grp", "Secret Police", "group.secret-police", &["first"])?;
        // The nearest illegal use: a group of another kind cannot take this kind.
        assert!(
            table
                .apply_printed_ability("a", "first", "teldip", 2, 8, "pay", Some("teep"))
                .is_none()
        );
        assert_eq!(table.snapshot["instances"]["first"]["rotated"], false);
        assert!(
            table
                .apply_printed_ability("a", "first", "telint", 2, 8, "pay", Some("zero"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["zero"]["continuous"], json!([]));
        assert_eq!(table.snapshot["instances"]["first"]["rotated"], true);
        Ok(())
    }

    fn person(name: &str, race: &str, traits: Value, diplomacy: i64, intrigue: i64) -> Value {
        json!({"name":name,"primaryType":"character","printedRace":race,"boldTraits":traits,
            "normalizedTraits":[],"printedAbilities":abilities(diplomacy, intrigue, 0, 0, 0)})
    }

    /// Table of `(instance, definition, seat, zone)` rows for aura tests.
    fn aura_table(
        cards: &[(&str, &str, &str, &str)],
        definitions: Vec<(&str, Value)>,
    ) -> Result<ResidentMatch, KernelError> {
        let mut instances = serde_json::Map::new();
        for (id, definition, seat, zone) in cards {
            let mut card = played(id, definition, seat);
            card["zone"] = (*zone).into();
            instances.insert((*id).into(), card);
        }
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],
            "factions":[{"seatId":"a","race":"Human"},{"seatId":"b","race":"Narn"}],
            "instances":instances
        }))?;
        let mut catalog = serde_json::Map::new();
        for (id, definition) in definitions {
            catalog.insert(id.into(), definition);
        }
        table.event_catalog = Some(catalog.into());
        Ok(table)
    }

    fn rated(table: &ResidentMatch, id: &str, ability: &str) -> Option<i64> {
        let card = table.snapshot["instances"].get(id)?.clone();
        let definition = table
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?
            .clone();
        table.basic_conflict_strength(&card, &definition, ability, 2)
    }

    #[test]
    fn special_intelligence_adds_intrigue_to_capable_controlled_humans() -> Result<(), KernelError>
    {
        let mut group = supporting_group(
            "Special Intelligence",
            "group.human-int-aura-1",
            8,
            json!([]),
        );
        group["printedRace"] = "Human".into();
        for (seat, expected) in [("Human", Some(8)), ("Narn", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &group,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let mut renamed = group.clone();
        renamed["name"] = "Special Ignorance".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let mut table = aura_table(
            &[
                ("intel", "intel", "a", "support"),
                ("sharp", "sharp", "a", "innerCircle"),
                ("dull", "dull", "a", "support"),
                ("alien", "alien", "a", "support"),
                ("rival", "sharp", "b", "support"),
            ],
            vec![
                ("intel", group),
                ("sharp", person("Sharp", "Human", json!([]), 1, 2)),
                ("dull", person("Dull", "Human", json!([]), 1, 1)),
                ("alien", person("Alien", "Narn", json!([]), 1, 3)),
            ],
        )?;
        assert_eq!(rated(&table, "sharp", "intrigue"), Some(3));
        assert_eq!(rated(&table, "sharp", "diplomacy"), Some(1));
        // The printed threshold of 2 is required, the race is required, and
        // only the group controller's characters benefit.
        assert_eq!(rated(&table, "dull", "intrigue"), Some(1));
        assert_eq!(rated(&table, "alien", "intrigue"), Some(3));
        assert_eq!(rated(&table, "rival", "intrigue"), Some(2));
        // A neutralized or blanked group stops helping.
        table.snapshot["instances"]["intel"]["neutralized"] = true.into();
        assert_eq!(rated(&table, "sharp", "intrigue"), Some(2));
        table.snapshot["instances"]["intel"]["neutralized"] = false.into();
        table.snapshot["instances"]["intel"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "sharp", "intrigue"), Some(2));
        table.snapshot["instances"]["intel"]["textBlank"] = false.into();
        // Rewritten loyalty cannot be derived, so the answer fails closed.
        table.snapshot["instances"]["sharp"]["loyaltyRace"] = "Narn".into();
        assert_eq!(rated(&table, "sharp", "intrigue"), None);
        Ok(())
    }

    #[test]
    fn luhf_syhf_lowers_inner_circle_diplomacy_except_for_pakmaras() -> Result<(), KernelError> {
        let mut luhf = character(
            "Luhf/Syhf",
            "character.luhf-syhf",
            "Non-Aligned",
            6,
            "limited",
        );
        luhf["boldTraits"] = json!(["Pak'ma'ra."]);
        luhf["printedAbilities"] = abilities(0, 6, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &luhf,
                "published-original-v1",
                &json!("Non-Aligned")
            ),
            Some(6)
        );
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &luhf,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let mut table = aura_table(
            &[
                ("luhf", "luhf", "a", "innerCircle"),
                ("envoy", "envoy", "a", "innerCircle"),
                ("kin", "kin", "a", "innerCircle"),
                ("bench", "envoy", "a", "support"),
                ("rival", "envoy", "b", "innerCircle"),
                ("empty", "empty", "a", "innerCircle"),
            ],
            vec![
                ("luhf", luhf.clone()),
                ("envoy", person("Envoy", "Human", json!([]), 3, 0)),
                (
                    "kin",
                    person("Kin", "Non-Aligned", json!(["Pak'ma'ra."]), 3, 0),
                ),
                ("empty", person("Empty", "Human", json!([]), 0, 1)),
            ],
        )?;
        assert_eq!(rated(&table, "envoy", "diplomacy"), Some(2));
        assert_eq!(rated(&table, "envoy", "intrigue"), Some(0));
        assert_eq!(rated(&table, "luhf", "diplomacy"), Some(0));
        assert_eq!(rated(&table, "luhf", "intrigue"), Some(6));
        // Pak'ma'ra, other seats and the support row are untouched, and the
        // result never drops below zero.
        assert_eq!(rated(&table, "kin", "diplomacy"), Some(3));
        assert_eq!(rated(&table, "rival", "diplomacy"), Some(3));
        assert_eq!(rated(&table, "bench", "diplomacy"), Some(3));
        assert_eq!(rated(&table, "empty", "diplomacy"), Some(0));
        // Passive text survives neutralization but not blanking or leaving the
        // Inner Circle.
        table.snapshot["instances"]["luhf"]["neutralized"] = true.into();
        assert_eq!(rated(&table, "envoy", "diplomacy"), Some(2));
        table.snapshot["instances"]["luhf"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "envoy", "diplomacy"), Some(3));
        table.snapshot["instances"]["luhf"]["textBlank"] = false.into();
        table.snapshot["instances"]["luhf"]["zone"] = "support".into();
        assert_eq!(rated(&table, "envoy", "diplomacy"), Some(3));
        table.snapshot["instances"]["luhf"]["zone"] = "innerCircle".into();
        // A rewritten trait cannot be derived, so the answer fails closed.
        table.snapshot["instances"]["envoy"]["acquiredTraits"] = json!(["Pak'ma'ra"]);
        assert_eq!(rated(&table, "envoy", "diplomacy"), None);
        Ok(())
    }

    #[test]
    fn luhf_syhf_lowers_the_neutralization_threshold() -> Result<(), KernelError> {
        let mut luhf = character(
            "Luhf/Syhf",
            "character.luhf-syhf",
            "Non-Aligned",
            6,
            "limited",
        );
        luhf["boldTraits"] = json!(["Pak'ma'ra."]);
        let mut envoy = character("Envoy", "x", "Human", 4, "limited");
        envoy["behaviorRefsByRuleset"] = json!({});
        envoy["printedAbilities"] = abilities(3, 0, 0, 0, 0);
        let mut table = aura_table(
            &[("luhf", "luhf", "a", "innerCircle")],
            vec![("luhf", luhf), ("envoy", envoy)],
        )?;
        let (mut card, record) = sponsored("envoy", "envoy", "a", 4);
        card["zone"] = "innerCircle".into();
        card["rowRevision"] = 1.into();
        table.snapshot["ongoingSponsorships"] = json!([record]);
        table.snapshot["instances"]["envoy"] = card;
        let (hit, _) = table
            .basic_damage_outcome("envoy", 2, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("two"))?;
        assert_eq!(hit["neutralized"], true);
        assert_eq!(hit["severeDamage"], 0);
        table.snapshot["instances"]["luhf"]["textBlank"] = true.into();
        let (spared, _) = table
            .basic_damage_outcome("envoy", 2, 2, 9)
            .ok_or(KernelError::InvalidSnapshot("spared"))?;
        assert_eq!(spared["neutralized"], false);
        Ok(())
    }

    #[test]
    fn minister_virini_lowers_support_centauri_intrigue_while_ready() -> Result<(), KernelError> {
        let mut virini = character(
            "Minister Virini",
            "character.minister-virini",
            "Centauri",
            8,
            "limited",
        );
        virini["printedAbilities"] = abilities(5, 3, 0, 0, 0);
        for (seat, expected) in [("Centauri", Some(8)), ("Human", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &virini,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let mut table = aura_table(
            &[
                ("virini", "virini", "a", "support"),
                ("noble", "noble", "a", "support"),
                ("court", "noble", "a", "innerCircle"),
                ("rival", "noble", "b", "support"),
                ("human", "human", "a", "support"),
                ("pawn", "pawn", "a", "support"),
            ],
            vec![
                ("virini", virini),
                ("noble", person("Noble", "Centauri", json!([]), 1, 2)),
                ("human", person("Human", "Human", json!([]), 1, 2)),
                ("pawn", person("Pawn", "Centauri", json!([]), 1, 0)),
            ],
        )?;
        assert_eq!(rated(&table, "noble", "intrigue"), Some(1));
        assert_eq!(rated(&table, "noble", "diplomacy"), Some(1));
        // Every controller's support Centauri is affected, Virini included.
        assert_eq!(rated(&table, "rival", "intrigue"), Some(1));
        assert_eq!(rated(&table, "virini", "intrigue"), Some(2));
        assert_eq!(rated(&table, "virini", "diplomacy"), Some(5));
        // Inner Circle Centauri and other races are untouched; zero stays zero.
        assert_eq!(rated(&table, "court", "intrigue"), Some(2));
        assert_eq!(rated(&table, "human", "intrigue"), Some(2));
        assert_eq!(rated(&table, "pawn", "intrigue"), Some(0));
        // Only a ready, un-neutralized Virini with live text lowers anything.
        table.snapshot["instances"]["virini"]["rotated"] = true.into();
        assert_eq!(rated(&table, "noble", "intrigue"), Some(2));
        table.snapshot["instances"]["virini"]["rotated"] = false.into();
        table.snapshot["instances"]["virini"]["neutralized"] = true.into();
        assert_eq!(rated(&table, "noble", "intrigue"), Some(2));
        table.snapshot["instances"]["virini"]["neutralized"] = false.into();
        table.snapshot["instances"]["virini"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "noble", "intrigue"), Some(2));
        Ok(())
    }

    #[test]
    fn lady_daggair_counts_wives_of_londo_in_every_faction() -> Result<(), KernelError> {
        let mut daggair = character(
            "Lady Daggair",
            "character.lady-daggair",
            "Centauri",
            8,
            "limited",
        );
        daggair["boldTraits"] = json!(["Wife of Londo."]);
        daggair["printedAbilities"] = abilities(2, 3, 0, 0, 0);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &daggair,
                "published-original-v1",
                &json!("Centauri")
            ),
            Some(8)
        );
        let mut wrong_traits = daggair.clone();
        wrong_traits["boldTraits"] = json!([]);
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &wrong_traits,
                "published-original-v1",
                &json!("Centauri")
            ),
            None
        );
        let wife = person("Wife", "Centauri", json!(["Wife of Londo."]), 0, 0);
        let mut table = aura_table(
            &[("lady", "lady", "a", "support")],
            vec![
                ("lady", daggair),
                ("wife", wife),
                ("other", person("Other", "Human", json!([]), 0, 0)),
            ],
        )?;
        // She counts herself.
        assert_eq!(rated(&table, "lady", "diplomacy"), Some(3));
        assert_eq!(rated(&table, "lady", "intrigue"), Some(4));
        // Another of your wives, in either row, adds one more each.
        for (id, zone) in [("mine", "support"), ("mine-too", "innerCircle")] {
            let mut card = played(id, "wife", "a");
            card["zone"] = zone.into();
            table.snapshot["instances"][id] = card;
        }
        assert_eq!(rated(&table, "lady", "diplomacy"), Some(5));
        assert_eq!(rated(&table, "lady", "intrigue"), Some(6));
        // Other factions' wives subtract one each; cards out of play and
        // non-wives do not count.
        for (id, seat, zone, definition) in [
            ("theirs", "b", "support", "wife"),
            ("gone", "b", "discard", "wife"),
            ("plain", "b", "support", "other"),
        ] {
            let mut card = played(id, definition, seat);
            card["zone"] = zone.into();
            table.snapshot["instances"][id] = card;
        }
        assert_eq!(rated(&table, "lady", "diplomacy"), Some(4));
        assert_eq!(rated(&table, "lady", "intrigue"), Some(5));
        assert_eq!(rated(&table, "lady", "military"), Some(0));
        // Blanked text loses the count; a rewritten trait fails closed.
        table.snapshot["instances"]["lady"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "lady", "diplomacy"), Some(2));
        table.snapshot["instances"]["lady"]["textBlank"] = false.into();
        table.snapshot["instances"]["theirs"]["suppressedBoldTraits"] = json!(["Wife of Londo."]);
        assert_eq!(rated(&table, "lady", "diplomacy"), None);
        Ok(())
    }

    #[test]
    fn brakiri_cruisers_halve_attack_damage_rounded_up() -> Result<(), KernelError> {
        let mut cruisers = character(
            "Brakiri Cruisers",
            "fleet.half-attack-damage",
            "Non-Aligned",
            6,
            "multiple",
        );
        cruisers["primaryType"] = "fleet".into();
        cruisers["boldTraits"] = json!(["Brakiri."]);
        cruisers["printedAbilities"] = abilities(0, 0, 0, 0, 4);
        for (seat, expected) in [("Non-Aligned", Some(6)), ("Human", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &cruisers,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let mut plain = character("Plain Fleet", "x", "Non-Aligned", 6, "multiple");
        plain["behaviorRefsByRuleset"] = json!({});
        plain["primaryType"] = "fleet".into();
        plain["printedAbilities"] = abilities(0, 0, 0, 0, 4);
        let mut heavy = plain.clone();
        heavy["name"] = "Heavy Fleet".into();
        heavy["printedAbilities"] = abilities(0, 0, 0, 0, 7);
        let run = fleet_exchange;
        // Seven damage becomes four against Cruisers (military 4): exactly
        // neutralizing them. A plain fleet takes all seven.
        let (hit, _) = run(&heavy, &cruisers, false, false)?;
        assert_eq!(hit["neutralized"], true);
        assert_eq!(hit["severeDamage"], 0);
        let (plain_hit, _) = run(&heavy, &plain, false, false)?;
        assert_eq!(plain_hit["severeDamage"], 3);
        // Cruisers' own strike is not halved, but the strike they take back is.
        let (own, back) = run(&cruisers, &heavy, false, false)?;
        assert_eq!(own["normalDamage"], 4);
        assert_eq!(back["neutralized"], true);
        assert_eq!(back["severeDamage"], 0);
        let (_, plain_back) = run(&plain, &heavy, false, false)?;
        assert_eq!(plain_back["severeDamage"], 3);
        // Blanked text loses the protection in both directions.
        let (blank_hit, _) = run(&heavy, &cruisers, true, false)?;
        assert_eq!(blank_hit["severeDamage"], 3);
        let (_, blank_back) = run(&cruisers, &heavy, false, true)?;
        assert_eq!(blank_back["severeDamage"], 3);
        Ok(())
    }

    /// Runs one military exchange between two Non-Aligned seats' fleets and
    /// returns (damage to the target, damage sent back to the attacker).
    fn fleet_exchange(
        attacker_def: &Value,
        target_def: &Value,
        blank_target: bool,
        blank_attacker: bool,
    ) -> Result<(Value, Value), KernelError> {
        fleet_exchange_in(
            attacker_def,
            target_def,
            blank_target,
            blank_attacker,
            ["Non-Aligned", "Non-Aligned"],
            Vec::new(),
        )
    }

    /// The same exchange with chosen seat races and extra board cards, given
    /// as `(instance, definition)` pairs keyed by the instance's definition id.
    fn fleet_exchange_in(
        attacker_def: &Value,
        target_def: &Value,
        blank_target: bool,
        blank_attacker: bool,
        races: [&str; 2],
        extras: Vec<(Value, Value)>,
    ) -> Result<(Value, Value), KernelError> {
        let conflict = json!({
            "id":"conflict-3","type":"military","declaredTurn":1,"origin":"card","war":false
        });
        {
            let records = [
                crate::resident_sponsorship::sponsorship_records("a", "atk", "atk", 1, 6, 1)[1]
                    .clone(),
                crate::resident_sponsorship::sponsorship_records("b", "def", "def", 2, 6, 1)[1]
                    .clone(),
            ];
            let fleet = |id: &str, definition: &str, seat: &str, blank: bool| {
                json!({
                    "id":id,"definitionId":definition,"ownerSeat":seat,"controllerSeat":seat,
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                    "sponsoredBySeat":seat,"sponsoredAtTurn":1,"faceDown":false,"rotated":false,
                    "neutralized":false,"normalDamage":0,"severeDamage":0,"continuous":[],
                    "printedDelta":{},"textBlank":blank
                })
            };
            let mut instances = serde_json::Map::new();
            instances.insert("atk".into(), fleet("atk", "atk", "a", blank_attacker));
            instances.insert("def".into(), fleet("def", "def", "b", blank_target));
            let mut catalog = serde_json::Map::new();
            catalog.insert("atk".into(), attacker_def.clone());
            catalog.insert("def".into(), target_def.clone());
            for (instance, definition) in extras {
                let id = instance["id"]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("extra id"))?
                    .to_owned();
                let key = instance["definitionId"]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("extra definition"))?
                    .to_owned();
                instances.insert(id, instance);
                catalog.insert(key, definition);
            }
            let mut table = ResidentMatch::from_value(json!({
                "matchId":"m","version":1,"turn":1,"status":"playing","sequence":4,
                "receipts":{},"pending":null,
                "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
                "events":[],"operations":[],"eventPlays":[],"sourceActions":[],
                "factions":[{"seatId":"a","race":races[0]},{"seatId":"b","race":races[1]}],
                "ongoingSponsorships":records,
                "instances":instances
            }))?;
            table.event_catalog = Some(catalog.into());
            let [attacker, defender] = [
                table.snapshot["instances"]["atk"].clone(),
                table.snapshot["instances"]["def"].clone(),
            ];
            let attack = table
                .military_attack_exchange(
                    "atk",
                    "def",
                    &conflict,
                    8,
                    12,
                    false,
                    [&attacker, &defender],
                )
                .ok_or(KernelError::InvalidSnapshot("fleet exchange"))?;
            let returned = attack.returned_damage().cloned().unwrap_or(json!({}));
            Ok((attack.target_damage.clone(), returned))
        }
    }

    fn plain_fleet(name: &str, military: i64) -> Value {
        let mut fleet = character(name, "x", "Non-Aligned", 6, "multiple");
        fleet["behaviorRefsByRuleset"] = json!({});
        fleet["primaryType"] = "fleet".into();
        fleet["printedAbilities"] = abilities(0, 0, 0, 0, military);
        fleet
    }

    #[test]
    fn markab_fleet_ignores_two_damage_and_costs_double_for_other_factions()
    -> Result<(), KernelError> {
        let mut markab = character(
            "Markab Fleet",
            "fleet.markab-any-double-resist-2",
            "Non-Aligned",
            6,
            "limited",
        );
        markab["primaryType"] = "fleet".into();
        markab["printedAbilities"] = abilities(0, 0, 0, 0, 2);
        for (seat, expected) in [
            ("Non-Aligned", Some(6)),
            ("Human", Some(12)),
            ("Narn", Some(12)),
        ] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &markab,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected,
                "{seat}"
            );
        }
        let mut renamed = markab.clone();
        renamed["name"] = "Markab Armada".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let heavy = plain_fleet("Heavy Fleet", 7);
        let plain = plain_fleet("Plain Fleet", 2);
        // Seven damage less two leaves five against military 2; a plain fleet
        // keeps all seven.
        let (hit, _) = fleet_exchange(&heavy, &markab, false, false)?;
        assert_eq!(hit["severeDamage"], 3);
        let (plain_hit, _) = fleet_exchange(&heavy, &plain, false, false)?;
        assert_eq!(plain_hit["severeDamage"], 5);
        // The resistance also applies to the strike Markab take back.
        let (_, back) = fleet_exchange(&markab, &heavy, false, false)?;
        assert_eq!(back["severeDamage"], 3);
        // Damage of two or less is ignored completely.
        let weak = plain_fleet("Weak Fleet", 2);
        let (none, _) = fleet_exchange(&weak, &markab, false, false)?;
        assert_eq!(none, json!({}));
        let (plain_weak, _) = fleet_exchange(&weak, &plain, false, false)?;
        assert_ne!(plain_weak, json!({}));
        // Blanked text loses the resistance.
        let (blank, _) = fleet_exchange(&heavy, &markab, true, false)?;
        assert_eq!(blank["severeDamage"], 5);
        Ok(())
    }

    fn home_defense_table(
        behavior: &str,
        name: &str,
        cost: i64,
        identity: &str,
    ) -> Result<ResidentMatch, KernelError> {
        let mut fleet = character(name, behavior, "Centauri", cost, identity);
        fleet["primaryType"] = "fleet".into();
        fleet["printedAbilities"] = abilities(0, 0, 0, 0, 4);
        let record =
            crate::resident_sponsorship::sponsorship_records("a", "fleet", "home", 1, cost, 1)[1]
                .clone();
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":1,"status":"playing","receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "factions":[{"seatId":"a","race":"Centauri"},{"seatId":"b","race":"Human"}],
            "relations":[],"ongoingSponsorships":[record],"sourceActions":[],
            "instances":{
                "fleet":{
                    "id":"fleet","definitionId":"home","ownerSeat":"a","controllerSeat":"a",
                    "zone":"support","entryGeneration":2,"lastEntryMethod":"sponsor",
                    "sponsoredBySeat":"a","sponsoredAtTurn":1,"faceDown":false,"rotated":false,
                    "neutralized":false,"normalDamage":0,"severeDamage":0,"continuous":[],
                    "printedDelta":{}
                },
                "mine":{"id":"mine","definitionId":"place","ownerSeat":"a","controllerSeat":"a","zone":"support"},
                "theirs":{"id":"theirs","definitionId":"place","ownerSeat":"b","controllerSeat":"b","zone":"support"}
            }
        }))?;
        let mut catalog = serde_json::Map::new();
        catalog.insert("home".into(), fleet);
        table.event_catalog = Some(catalog.into());
        Ok(table)
    }

    #[test]
    fn home_defense_fleets_join_only_conflicts_that_target_their_controller()
    -> Result<(), KernelError> {
        for (behavior, name, cost, identity, expected) in [
            ("fleet.home-defense", "Garrison Fleet", 4, "multiple", 4),
            ("fleet.home-defense", "Picket Fleet", 3, "multiple", 3),
            ("fleet.home-defense", "Homeworld Fleet", 7, "limited", 7),
            ("fleet.home-defense", "Colonial Fleet", 6, "limited", 6),
        ] {
            let mut table = home_defense_table(behavior, name, cost, identity)?;
            let definition = table
                .event_catalog
                .as_ref()
                .ok_or(KernelError::InvalidSnapshot("catalog"))?["home"]
                .clone();
            for seat in ["Centauri", "Human"] {
                let expected = (seat == "Centauri").then_some(expected);
                assert_eq!(
                    crate::resident_sponsorship::basic_sponsorship_cost(
                        &definition,
                        "published-original-v1",
                        &json!(seat)
                    ),
                    expected,
                    "{name} {seat}"
                );
            }
            let conflict = |extra: Value| {
                let mut conflict = json!({
                    "id":"conflict-1","type":"military","declaredTurn":1,"origin":"card",
                    "war":false,"targetFactionSeat":"b"
                });
                if let (Some(base), Some(more)) = (conflict.as_object_mut(), extra.as_object()) {
                    for (key, value) in more {
                        base.insert(key.clone(), value.clone());
                    }
                }
                conflict
            };
            let joins = |table: &ResidentMatch, conflict: &Value, archived: bool| {
                table
                    .basic_fleet_join("fleet", conflict, "oppose", 4, archived)
                    .is_some()
            };
            // The nearest illegal use: a conflict aimed at someone else.
            assert!(!joins(&table, &conflict(json!({})), false), "{name} away");
            for (label, extra) in [
                ("faction", json!({"targetFactionSeat":"a"})),
                ("race", json!({"targetRace":"Centauri"})),
                ("pair", json!({"pairTargets":["a","b"]})),
                ("location", json!({"targetLocationId":"mine"})),
                ("card", json!({"targetCardId":"mine"})),
            ] {
                assert!(
                    joins(&table, &conflict(extra), false),
                    "{name} targeted by {label}"
                );
            }
            assert!(!joins(
                &table,
                &conflict(json!({"targetLocationId":"theirs"})),
                false
            ));
            // Control that may have changed since an archived conflict fails
            // closed, while a faction target still admits the fleet.
            let fleet_card = table.snapshot["instances"]["fleet"].clone();
            assert_eq!(
                table.home_defense_check(
                    "fleet",
                    &fleet_card,
                    &conflict(json!({"targetLocationId":"mine"})),
                    true
                ),
                None
            );
            assert_eq!(
                table.home_defense_check(
                    "fleet",
                    &fleet_card,
                    &conflict(json!({"targetFactionSeat":"a"})),
                    true
                ),
                Some(true)
            );
            // War does not lift the restriction for these fleets.
            table.snapshot["relations"] = json!([{"kind":"war","parties":["a","b"]}]);
            assert!(!joins(&table, &conflict(json!({})), false), "{name} war");
            // Blanked text removes the restriction.
            table.snapshot["instances"]["fleet"]["textBlank"] = true.into();
            assert!(joins(&table, &conflict(json!({})), false), "{name} blank");
        }
        Ok(())
    }

    #[test]
    fn colonial_fleet_may_also_join_any_conflict_while_its_controller_is_at_war()
    -> Result<(), KernelError> {
        let mut table = home_defense_table(
            "fleet.home-defense-unless-war",
            "Colonial Fleet",
            4,
            "multiple",
        )?;
        let away = json!({
            "id":"conflict-1","type":"military","declaredTurn":1,"origin":"card",
            "war":false,"targetFactionSeat":"b"
        });
        assert!(
            table
                .basic_fleet_join("fleet", &away, "oppose", 4, false)
                .is_none()
        );
        table.snapshot["relations"] = json!([{"kind":"war","parties":["b","c"]}]);
        assert!(
            table
                .basic_fleet_join("fleet", &away, "oppose", 4, false)
                .is_none()
        );
        table.snapshot["relations"] = json!([{"kind":"war","parties":["a","c"]}]);
        assert!(
            table
                .basic_fleet_join("fleet", &away, "oppose", 4, false)
                .is_some()
        );
        assert!(
            table
                .basic_fleet_join("fleet", &away, "support", 4, false)
                .is_some()
        );
        // An archived conflict cannot prove the war was on at the time.
        assert!(
            table
                .basic_fleet_join("fleet", &away, "oppose", 4, true)
                .is_none()
        );
        Ok(())
    }

    /// One Diplomacy attack by a 6-Diplomacy Human striker (seat a) on
    /// `target_def` (seat b). `tweak` may change the target card, the board
    /// instances and the catalog before the attack. Returns the damage to the
    /// target and the damage sent back to the striker.
    fn duel(
        target_def: &Value,
        target_race: &str,
        tweak: impl FnOnce(
            &mut Value,
            &mut serde_json::Map<String, Value>,
            &mut serde_json::Map<String, Value>,
        ),
    ) -> Result<(Value, Option<Value>), KernelError> {
        let mut striker = character("Striker", "x", "Human", 3, "limited");
        striker["behaviorRefsByRuleset"] = json!({});
        striker["printedAbilities"] = abilities(6, 0, 0, 0, 0);
        clash(
            "diplomacy",
            (&striker, "Human"),
            target_def,
            target_race,
            tweak,
        )
    }

    /// An attack in a `kind` conflict by seat a's `striker` on seat b's
    /// `target_def`, with the same `tweak` hook as `duel`.
    fn clash(
        kind: &str,
        (striker, striker_race): (&Value, &str),
        target_def: &Value,
        target_race: &str,
        tweak: impl FnOnce(
            &mut Value,
            &mut serde_json::Map<String, Value>,
            &mut serde_json::Map<String, Value>,
        ),
    ) -> Result<(Value, Option<Value>), KernelError> {
        let striker = striker.clone();
        let striker_cost = striker["printedCost"]
            .as_i64()
            .ok_or(KernelError::InvalidSnapshot("striker cost"))?;
        let cost = target_def["printedCost"]
            .as_i64()
            .ok_or(KernelError::InvalidSnapshot("cost"))?;
        let (striker_card, striker_record) = sponsored("striker", "striker", "a", striker_cost);
        let (mut target_card, target_record) = sponsored("target", "target", "b", cost);
        let mut instances = serde_json::Map::new();
        let mut catalog = serde_json::Map::new();
        catalog.insert("striker".into(), striker);
        catalog.insert("target".into(), target_def.clone());
        tweak(&mut target_card, &mut instances, &mut catalog);
        instances.insert("striker".into(), striker_card.clone());
        instances.insert("target".into(), target_card.clone());
        // Earlier damage on a sponsored character must come from ordinary combat.
        let history = if target_card["normalDamage"] == 0 {
            json!([])
        } else {
            json!([{"asAbility":kind,"targetId":"target","targetGeneration":2,
                "attackerId":"other","attackerGeneration":2}])
        };
        let mut table = ResidentMatch::from_value(json!({
            "matchId":"m","version":1,"turn":2,"sequence":4,"receipts":{},"pending":null,
            "manifest":{"schemaVersion":1,"rulesetId":"published-original-v1"},
            "events":[],"operations":[],"eventPlays":[],"aftermathPlays":[],
            "ongoingSponsorships":[striker_record, target_record],
            "factions":[
                {"seatId":"a","race":striker_race,"unrest":0},
                {"seatId":"b","race":target_race,"unrest":0}
            ],
            "attackHistory":history,
            "instances":instances
        }))?;
        table.event_catalog = Some(catalog.into());
        let conflict = json!({
            "id":"conflict-5","type":kind,"status":"initiated","declaredTurn":2,
            "origin":"card","war":false,"initiatorSeat":"a",
            "alternateParticipationAbilities":[],"alternateOppositionAbilities":[],
            "commitments":[]
        });
        let attack = table
            .basic_attack_exchange(
                "striker",
                "target",
                &conflict,
                8,
                12,
                false,
                None,
                false,
                None,
                [&striker_card, &target_card],
            )
            .ok_or(KernelError::InvalidSnapshot("duel"))?;
        Ok((
            attack.target_damage.clone(),
            attack.returned_damage().cloned(),
        ))
    }

    fn duel_damage(
        target: &Value,
        tweak: impl FnOnce(
            &mut Value,
            &mut serde_json::Map<String, Value>,
            &mut serde_json::Map<String, Value>,
        ),
    ) -> Result<Value, KernelError> {
        Ok(duel(target, "Centauri", tweak)?.0["normalDamage"].clone())
    }

    fn plain_target(name: &str, race: &str, diplomacy: i64) -> Value {
        let mut target = character(name, "x", race, 3, "limited");
        target["behaviorRefsByRuleset"] = json!({});
        target["printedAbilities"] = abilities(diplomacy, 0, 0, 0, 0);
        target
    }

    #[test]
    fn julie_musante_and_cynthia_rosa_keep_their_abilities_while_damaged() -> Result<(), KernelError>
    {
        let mut julie = character(
            "Julie Musante",
            "character.julie-musante",
            "Human",
            5,
            "limited",
        );
        julie["printedAbilities"] = abilities(3, 0, 0, 0, 0);
        let mut cynthia = character(
            "Cynthia & Rosa",
            "character.cynthia-and-rosa",
            "Neutral",
            7,
            "limited",
        );
        cynthia["printedAbilities"] = abilities(1, 0, 5, 0, 0);
        for (seat, julie_cost, cynthia_cost) in
            [("Human", Some(5), Some(7)), ("Narn", None, Some(7))]
        {
            for (definition, expected) in [(&julie, julie_cost), (&cynthia, cynthia_cost)] {
                assert_eq!(
                    crate::resident_sponsorship::basic_sponsorship_cost(
                        definition,
                        "published-original-v1",
                        &json!(seat)
                    ),
                    expected,
                    "{} {seat}",
                    definition["name"]
                );
            }
        }
        let mut renamed = julie.clone();
        renamed["name"] = "Julie Musanté".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let mut table = aura_table(
            &[
                ("julie", "julie", "a", "support"),
                ("cynthia", "cynthia", "a", "innerCircle"),
                ("plain", "plain", "a", "support"),
            ],
            vec![
                ("julie", julie.clone()),
                ("cynthia", cynthia),
                ("plain", person("Plain", "Human", json!([]), 3, 0)),
            ],
        )?;
        for id in ["julie", "cynthia", "plain"] {
            table.snapshot["instances"][id]["normalDamage"] = 2.into();
        }
        assert_eq!(rated(&table, "julie", "diplomacy"), Some(3));
        assert_eq!(rated(&table, "cynthia", "psi"), Some(5));
        assert_eq!(rated(&table, "cynthia", "diplomacy"), Some(1));
        // An ordinary character with the same damage loses two points.
        assert_eq!(rated(&table, "plain", "diplomacy"), Some(1));
        table.snapshot["instances"]["julie"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "julie", "diplomacy"), Some(1));
        table.snapshot["instances"]["julie"]["textBlank"] = false.into();
        // Being neutralized still zeroes every ability.
        table.snapshot["instances"]["julie"]["neutralized"] = true.into();
        assert_eq!(rated(&table, "julie", "diplomacy"), Some(0));
        Ok(())
    }

    /// Two points of earlier ordinary-combat damage on the target of a duel.
    fn wound(card: &mut Value) {
        card["normalDamage"] = 2.into();
        card["lastNormalDamageTurn"] = 1.into();
        card["lastDamageTurn"] = 1.into();
        card["normalDamageTaken"] = json!({"turn":1,"amount":2});
    }

    #[test]
    fn julie_musante_hits_back_with_full_strength_when_damaged() -> Result<(), KernelError> {
        let mut julie = character(
            "Julie Musante",
            "character.julie-musante",
            "Human",
            5,
            "limited",
        );
        julie["printedAbilities"] = abilities(3, 0, 0, 0, 0);
        let wounded = |card: &mut Value,
                       _: &mut serde_json::Map<String, Value>,
                       _: &mut serde_json::Map<String, Value>| wound(card);
        let (_, back) = duel(&julie, "Human", wounded)?;
        let back = back.ok_or(KernelError::InvalidSnapshot("julie back"))?;
        assert_eq!(back["normalDamage"], 3);
        // The same wounds on an ordinary character weaken the counterstrike.
        let plain = plain_target("Plain", "Human", 3);
        let (_, back) = duel(&plain, "Human", wounded)?;
        let back = back.ok_or(KernelError::InvalidSnapshot("plain back"))?;
        assert_eq!(back["normalDamage"], 1);
        // Blanked text restores the reduction.
        let (_, back) = duel(&julie, "Human", |card, _, _| {
            wound(card);
            card["textBlank"] = true.into();
        })?;
        let back = back.ok_or(KernelError::InvalidSnapshot("blank back"))?;
        assert_eq!(back["normalDamage"], 1);
        Ok(())
    }

    #[test]
    fn harkar_and_shakiri_gain_leadership_only_while_leading_their_fleet() -> Result<(), KernelError>
    {
        let mut harkar = character(
            "Harkar",
            "character.lead-while-drazi-na-1",
            "Non-Aligned",
            7,
            "limited",
        );
        harkar["boldTraits"] = json!(["Drazi."]);
        harkar["printedAbilities"] = abilities(2, 0, 0, 3, 0);
        let mut shakiri = character(
            "Warleader Shakiri",
            "character.lead-while-warleader-fleet-1",
            "Minbari",
            11,
            "limited",
        );
        shakiri["boldTraits"] = json!(["Minbari Warleader. Warrior Caste."]);
        shakiri["printedAbilities"] = abilities(6, 1, 0, 5, 0);
        for (definition, race, other) in [
            (&harkar, "Non-Aligned", "Human"),
            (&shakiri, "Minbari", "Narn"),
        ] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    definition,
                    "published-original-v1",
                    &json!(race)
                ),
                definition["printedCost"].as_i64()
            );
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    definition,
                    "published-original-v1",
                    &json!(other)
                ),
                None
            );
        }
        let fleet = |name: &str, race: &str, traits: Value| {
            let mut fleet = plain_fleet(name, 5);
            fleet["printedRace"] = race.into();
            fleet["boldTraits"] = traits;
            fleet
        };
        let mut table = aura_table(
            &[
                ("harkar", "harkar", "a", "support"),
                ("shakiri", "shakiri", "a", "support"),
                ("drazi", "drazi", "a", "support"),
                ("plain", "plain", "a", "support"),
                ("foreign", "foreign", "a", "support"),
                ("warleader", "warleader", "a", "support"),
                ("minbari", "minbari", "a", "support"),
            ],
            vec![
                ("harkar", harkar),
                ("shakiri", shakiri),
                (
                    "drazi",
                    fleet("Drazi War Fleet", "Non-Aligned", json!(["Drazi."])),
                ),
                ("plain", fleet("Plain Fleet", "Non-Aligned", json!([]))),
                (
                    "foreign",
                    fleet("Drazi Escorts", "Human", json!(["Drazi."])),
                ),
                (
                    "warleader",
                    fleet("Warleader's Fleet", "Minbari", json!([])),
                ),
                ("minbari", fleet("Grey Council Fleet", "Minbari", json!([]))),
            ],
        )?;
        table.snapshot["factions"][0]["ambassadorInstanceId"] = "harkar".into();
        let card = table.snapshot["instances"]["harkar"].clone();
        let preview = |table: &ResidentMatch, id: &str, fleet: Option<&str>| {
            let card = table.snapshot["instances"][id].clone();
            table.basic_leadership_strength_in(id, &card, fleet)
        };
        assert_eq!(preview(&table, "harkar", Some("drazi")), Some(4));
        assert_eq!(preview(&table, "harkar", Some("plain")), Some(3));
        assert_eq!(preview(&table, "harkar", Some("foreign")), Some(3));
        assert_eq!(preview(&table, "harkar", Some("warleader")), Some(3));
        assert_eq!(preview(&table, "harkar", None), Some(3));
        assert_eq!(table.basic_leadership_rating("harkar", &card), Some(3));
        // Once paired, the stored pairing carries the bonus everywhere.
        table.snapshot["instances"]["harkar"]["leaderOf"] = "drazi".into();
        let card = table.snapshot["instances"]["harkar"].clone();
        assert_eq!(table.basic_leadership_rating("harkar", &card), Some(4));
        assert_eq!(rated(&table, "harkar", "leadership"), Some(4));
        assert_eq!(rated(&table, "harkar", "diplomacy"), Some(2));
        table.snapshot["instances"]["harkar"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "harkar", "leadership"), Some(3));
        table.snapshot["instances"]["harkar"]["textBlank"] = false.into();
        // A rewritten fleet loyalty or a lost fleet cannot be derived.
        table.snapshot["instances"]["drazi"]["loyaltyRace"] = "Human".into();
        assert_eq!(rated(&table, "harkar", "leadership"), None);
        table.snapshot["instances"]["drazi"]["loyaltyRace"] = Value::Null;
        table.snapshot["instances"]["drazi"]["neutralized"] = true.into();
        assert_eq!(rated(&table, "harkar", "leadership"), None);
        table.snapshot["instances"]["drazi"]["neutralized"] = false.into();

        table.snapshot["factions"][0]["ambassadorInstanceId"] = "shakiri".into();
        assert_eq!(preview(&table, "shakiri", Some("warleader")), Some(6));
        assert_eq!(preview(&table, "shakiri", Some("minbari")), Some(5));
        assert_eq!(preview(&table, "shakiri", Some("drazi")), Some(5));
        table.snapshot["instances"]["shakiri"]["leaderOf"] = "warleader".into();
        assert_eq!(rated(&table, "shakiri", "leadership"), Some(6));
        assert_eq!(rated(&table, "shakiri", "intrigue"), Some(1));
        table.snapshot["instances"]["shakiri"]["leaderOf"] = "minbari".into();
        assert_eq!(rated(&table, "shakiri", "leadership"), Some(5));
        Ok(())
    }

    #[test]
    fn sarah_cannot_attack_and_is_cheaper_by_human_unrest() -> Result<(), KernelError> {
        let mut sarah = character("Sarah", "character.sarah", "Human", 7, "limited");
        sarah["printedAbilities"] = abilities(0, 5, 0, 0, 0);
        for (seat, expected) in [("Human", Some(7)), ("Narn", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &sarah,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let mut renamed = sarah.clone();
        renamed["name"] = "Sara".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let mut table = aura_table(
            &[("sarah", "sarah", "a", "support")],
            vec![("sarah", sarah.clone())],
        )?;
        let card = table.snapshot["instances"]["sarah"].clone();
        assert!(table.printed_cannot_attack(&card));
        assert!(!table.printed_cannot_be_attacked(&card));
        let mut blank = card.clone();
        blank["textBlank"] = true.into();
        assert!(!table.printed_cannot_attack(&blank));
        // The Human player pays one less for each point of Human unrest, but
        // never less than nothing; other seats are not discounted.
        for (unrest, expected) in [(0, 0), (3, 3), (7, 7), (11, 7)] {
            table.snapshot["factions"][0]["unrest"] = unrest.into();
            assert_eq!(
                table.printed_sponsor_discount("a", &sarah),
                Some(expected),
                "unrest {unrest}"
            );
            assert_eq!(
                table.relationship_discount("a", "amb", "amb", &sarah),
                Some(expected)
            );
        }
        table.snapshot["factions"][1]["unrest"] = 4.into();
        assert_eq!(table.printed_sponsor_discount("b", &sarah), Some(0));
        Ok(())
    }

    #[test]
    fn reserve_fleet_needs_five_tension_toward_another_race() -> Result<(), KernelError> {
        let mut reserve = character(
            "Reserve Fleet",
            "fleet.sponsor-tension-5",
            "Human",
            5,
            "limited",
        );
        reserve["primaryType"] = "fleet".into();
        reserve["printedAbilities"] = abilities(0, 0, 0, 0, 6);
        for (seat, expected) in [("Human", Some(5)), ("Narn", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &reserve,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let mut table = aura_table(&[], vec![("reserve", reserve.clone())])?;
        let terms =
            |table: &ResidentMatch| table.relationship_discount("a", "amb", "other", &reserve);
        // Default tension is 2.
        assert_eq!(terms(&table), None);
        table.snapshot["tensions"] = json!({"Human->Narn":4});
        assert_eq!(terms(&table), None);
        table.snapshot["tensions"] = json!({"Human->Narn":5});
        assert_eq!(terms(&table), Some(0));
        table.snapshot["tensions"] = json!({"Human->Narn":9});
        assert_eq!(terms(&table), Some(0));
        // Only tension from the sponsor's own race counts.
        table.snapshot["tensions"] = json!({"Narn->Human":9});
        assert_eq!(terms(&table), None);
        // Another seat of the same race is not "another race".
        table.snapshot["factions"] = json!([
            {"seatId":"a","race":"Human"},{"seatId":"b","race":"Human"}
        ]);
        table.snapshot["tensions"] = json!({"Human->Human":9});
        assert_eq!(terms(&table), None);
        // Any other race will do.
        table.snapshot["factions"] = json!([
            {"seatId":"a","race":"Human"},{"seatId":"b","race":"Narn"},
            {"seatId":"c","race":"Centauri"}
        ]);
        table.snapshot["tensions"] = json!({"Human->Narn":3,"Human->Centauri":6});
        assert_eq!(terms(&table), Some(0));
        Ok(())
    }

    #[test]
    fn rag_tag_fleet_costs_one_less_per_two_non_aligned_inner_circle_species()
    -> Result<(), KernelError> {
        let mut fleet = character(
            "Rag-Tag Fleet",
            "fleet.rag-tag",
            "Non-Aligned",
            6,
            "multiple",
        );
        fleet["primaryType"] = "fleet".into();
        fleet["printedAbilities"] = abilities(0, 0, 0, 0, 3);
        for (seat, expected) in [("Non-Aligned", Some(6)), ("Human", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &fleet,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let member = |race: &str, species: &str| {
            let mut member = person("Member", race, json!([]), 1, 0);
            member["species"] = json!([species]);
            member
        };
        let mut table = aura_table(
            &[
                ("abbai", "abbai", "a", "innerCircle"),
                ("brakiri", "brakiri", "a", "innerCircle"),
                ("drazi", "drazi", "a", "innerCircle"),
                ("drazi-twin", "drazi", "a", "innerCircle"),
                ("llort", "llort", "a", "support"),
                ("human", "human", "a", "innerCircle"),
                ("foe", "foe", "b", "innerCircle"),
            ],
            vec![
                ("abbai", member("Non-Aligned", "Abbai")),
                ("brakiri", member("Non-Aligned", "Brakiri")),
                ("drazi", member("Non-Aligned", "Drazi")),
                ("llort", member("Non-Aligned", "Llort")),
                ("human", member("Human", "Human")),
                ("foe", member("Non-Aligned", "Pak'ma'ra")),
            ],
        )?;
        let discount = |table: &ResidentMatch| table.printed_sponsor_discount("a", &fleet);
        // Three species, one of them twice; the support row, a Human and
        // another seat's character do not count.
        assert_eq!(discount(&table), Some(1));
        assert_eq!(
            table.relationship_discount("a", "amb", "other", &fleet),
            Some(1)
        );
        table.snapshot["instances"]["llort"]["zone"] = "innerCircle".into();
        assert_eq!(discount(&table), Some(2));
        // Losing Brakiri leaves three species, then two: both floor to one.
        table.snapshot["instances"]["brakiri"]["zone"] = "support".into();
        assert_eq!(discount(&table), Some(1));
        table.snapshot["instances"]["llort"]["zone"] = "support".into();
        assert_eq!(discount(&table), Some(1));
        table.snapshot["instances"]["abbai"]["zone"] = "support".into();
        assert_eq!(discount(&table), Some(0));
        // A rewritten loyalty cannot be derived, so the sponsorship fails closed.
        table.snapshot["instances"]["abbai"]["zone"] = "innerCircle".into();
        table.snapshot["instances"]["abbai"]["loyaltyRace"] = "Human".into();
        assert_eq!(discount(&table), None);
        Ok(())
    }

    #[test]
    fn force_omega_ignores_one_damage_per_attached_enhancement() -> Result<(), KernelError> {
        let mut omega = character(
            "Force Omega",
            "fleet.resist-per-enhancement-1",
            "Drakh",
            6,
            "limited",
        );
        omega["primaryType"] = "fleet".into();
        omega["printedAbilities"] = abilities(0, 0, 0, 0, 10);
        for (seat, expected) in [("Drakh", Some(6)), ("Human", None)] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &omega,
                    "published-original-v1",
                    &json!(seat)
                ),
                expected
            );
        }
        let heavy = plain_fleet("Heavy Fleet", 12);
        let module = |id: &str, host: &str, zone: &str, neutralized: bool| {
            (
                json!({
                    "id":id,"definitionId":"module","ownerSeat":"b","controllerSeat":"b",
                    "zone":zone,"attachedTo":host,"neutralized":neutralized
                }),
                json!({"name":"Fleet Module","primaryType":"enhancement"}),
            )
        };
        let hit = |extras: Vec<(Value, Value)>, blank: bool| {
            fleet_exchange_in(
                &heavy,
                &omega,
                blank,
                false,
                ["Non-Aligned", "Drakh"],
                extras,
            )
        };
        let (bare, _) = hit(Vec::new(), false)?;
        assert_eq!(bare["severeDamage"], 2);
        let (one, _) = hit(vec![module("m1", "def", "support", false)], false)?;
        assert_eq!(one["severeDamage"], 1);
        let (two, _) = hit(
            vec![
                module("m1", "def", "support", false),
                module("m2", "def", "innerCircle", false),
            ],
            false,
        )?;
        assert_eq!(two["severeDamage"], 0);
        // Neutralized, discarded or elsewhere-attached enhancements do not count.
        let (idle, _) = hit(
            vec![
                module("m1", "def", "support", true),
                module("m2", "def", "discard", false),
                module("m3", "atk", "support", false),
            ],
            false,
        )?;
        assert_eq!(idle["severeDamage"], 2);
        // Anything that is not an enhancement does not count either.
        let (mut other, mut definition) = module("m1", "def", "support", false);
        definition["primaryType"] = "contingency".into();
        other["definitionId"] = "module".into();
        let (not_enhancement, _) = hit(vec![(other, definition)], false)?;
        assert_eq!(not_enhancement["severeDamage"], 2);
        // Blanked text loses the resistance.
        let (blank, _) = hit(vec![module("m1", "def", "support", false)], true)?;
        assert_eq!(blank["severeDamage"], 2);
        // The resistance also cuts the strike Omega takes back.
        let (_, back) = fleet_exchange_in(
            &omega,
            &heavy,
            false,
            false,
            ["Drakh", "Non-Aligned"],
            vec![{
                let mut attached = module("m1", "atk", "support", false);
                attached.0["ownerSeat"] = "a".into();
                attached.0["controllerSeat"] = "a".into();
                attached
            }],
        )?;
        assert_eq!(back["severeDamage"], 1);
        Ok(())
    }

    #[test]
    fn monks_cut_one_damage_from_attacks_on_controlled_characters_without_strife()
    -> Result<(), KernelError> {
        let monks = supporting_group("Monks", "group.monks-resist-1", 7, json!([]));
        for seat in ["Human", "Narn", "Centauri"] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &monks,
                    "published-original-v1",
                    &json!(seat)
                ),
                Some(7)
            );
        }
        let mut renamed = monks.clone();
        renamed["name"] = "Monk".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let target = plain_target("Target", "Centauri", 9);
        let with_monks = |seat: &'static str, zone: &'static str, copies: usize| {
            let monks = monks.clone();
            move |_: &mut Value,
                  instances: &mut serde_json::Map<String, Value>,
                  catalog: &mut serde_json::Map<String, Value>| {
                catalog.insert("monks".into(), monks);
                for copy in 0..copies {
                    let mut card = played(&format!("monks-{copy}"), "monks", seat);
                    card["zone"] = zone.into();
                    instances.insert(format!("monks-{copy}"), card);
                }
            }
        };
        assert_eq!(duel_damage(&target, |_, _, _| {})?, 6);
        assert_eq!(duel_damage(&target, with_monks("b", "support", 1))?, 5);
        assert_eq!(duel_damage(&target, with_monks("b", "innerCircle", 1))?, 5);
        assert_eq!(duel_damage(&target, with_monks("b", "support", 2))?, 4);
        // Another seat's Monks, a discarded Monks and a blanked Monks do nothing.
        assert_eq!(duel_damage(&target, with_monks("a", "support", 1))?, 6);
        assert_eq!(duel_damage(&target, with_monks("b", "discard", 1))?, 6);
        let blanked = with_monks("b", "support", 1);
        assert_eq!(
            duel_damage(&target, move |card, instances, catalog| {
                blanked(card, instances, catalog);
                instances["monks-0"]["textBlank"] = true.into();
            })?,
            6
        );
        // A Strife Mark on the defender removes the protection.
        let marked = with_monks("b", "support", 1);
        assert_eq!(
            duel_damage(&target, move |card, instances, catalog| {
                marked(card, instances, catalog);
                card["marks"] = json!({"strife":1});
            })?,
            6
        );
        // The protection is only for the attacked character, not the striker's
        // counterstrike damage.
        let (_, plain_back) = duel(&target, "Centauri", |_, _, _| {})?;
        let (_, monk_back) = duel(&target, "Centauri", with_monks("a", "support", 1))?;
        assert_eq!(plain_back, monk_back);
        Ok(())
    }

    #[test]
    fn motivated_leaders_add_leadership_while_a_war_targets_their_controller()
    -> Result<(), KernelError> {
        let group = supporting_group("Motivated Leaders", "group.motivated-leaders", 5, json!([]));
        for seat in ["Human", "Narn", "Minbari"] {
            assert_eq!(
                crate::resident_sponsorship::basic_sponsorship_cost(
                    &group,
                    "published-original-v1",
                    &json!(seat)
                ),
                Some(5)
            );
        }
        let mut renamed = group.clone();
        renamed["name"] = "Motivated Followers".into();
        assert_eq!(
            crate::resident_sponsorship::basic_sponsorship_cost(
                &renamed,
                "published-original-v1",
                &json!("Human")
            ),
            None
        );
        let leader = |leadership: i64| {
            let mut leader = person("Leader", "Human", json!([]), 1, 0);
            leader["printedAbilities"] = abilities(1, 0, 0, leadership, 0);
            leader
        };
        let mut table = aura_table(
            &[
                ("motive", "motive", "a", "support"),
                ("lead", "lead", "a", "support"),
                ("circle", "circle", "a", "innerCircle"),
                ("rival", "lead", "b", "support"),
                ("gone", "lead", "a", "discard"),
                ("place", "place", "a", "support"),
                ("rock", "place", "b", "support"),
            ],
            vec![
                ("motive", group),
                ("lead", leader(3)),
                ("circle", leader(2)),
                ("place", person("Place", "Human", json!([]), 0, 0)),
            ],
        )?;
        table.snapshot["conflicts"] = json!([]);
        let war = |extra: Value| {
            let mut conflict = json!({
                "id":"conflict-1","type":"military","status":"initiated","declaredTurn":2,
                "war":true
            });
            if let (Some(base), Some(more)) = (conflict.as_object_mut(), extra.as_object()) {
                for (key, value) in more {
                    base.insert(key.clone(), value.clone());
                }
            }
            json!([conflict])
        };
        let leadership = |table: &ResidentMatch| {
            ["lead", "circle", "rival"].map(|id| rated(table, id, "leadership"))
        };
        assert_eq!(leadership(&table), [Some(3), Some(2), Some(3)]);
        table.snapshot["conflicts"] = war(json!({"targetFactionSeat":"a"}));
        assert_eq!(leadership(&table), [Some(4), Some(3), Some(3)]);
        // Only leadership changes.
        assert_eq!(rated(&table, "lead", "diplomacy"), Some(1));
        table.snapshot["conflicts"] = war(json!({"targetFactionSeat":"a","status":"resolved"}));
        assert_eq!(rated(&table, "lead", "leadership"), Some(4));
        // The nearest illegal uses: not a war, not this turn, not targeted, or
        // not yet under way.
        for (label, extra) in [
            ("peace", json!({"targetFactionSeat":"a","war":false})),
            ("old", json!({"targetFactionSeat":"a","declaredTurn":1})),
            ("elsewhere", json!({"targetFactionSeat":"b"})),
            (
                "pending",
                json!({"targetFactionSeat":"a","status":"declared"}),
            ),
        ] {
            table.snapshot["conflicts"] = war(extra);
            assert_eq!(rated(&table, "lead", "leadership"), Some(3), "{label}");
        }
        // The rival's controller is the one targeted here.
        table.snapshot["conflicts"] = war(json!({"targetFactionSeat":"b"}));
        assert_eq!(rated(&table, "rival", "leadership"), Some(3));
        // A targeted location or card controlled by the group's controller counts.
        table.snapshot["conflicts"] = war(json!({"targetLocationId":"place"}));
        assert_eq!(rated(&table, "lead", "leadership"), Some(4));
        table.snapshot["conflicts"] = war(json!({"targetLocationId":"rock"}));
        assert_eq!(rated(&table, "lead", "leadership"), Some(3));
        table.snapshot["conflicts"] = war(json!({"targetCardId":"place"}));
        assert_eq!(rated(&table, "lead", "leadership"), Some(4));
        // Blanked or discarded text stops helping.
        table.snapshot["instances"]["motive"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "lead", "leadership"), Some(3));
        table.snapshot["instances"]["motive"]["textBlank"] = false.into();
        table.snapshot["instances"]["motive"]["zone"] = "discard".into();
        assert_eq!(rated(&table, "lead", "leadership"), Some(3));
        table.snapshot["instances"]["motive"]["zone"] = "support".into();
        // Earlier turns cannot be reconstructed while the aura could have applied.
        let card = table.snapshot["instances"]["lead"].clone();
        let definition = table
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get("lead"))
            .cloned()
            .ok_or(KernelError::InvalidSnapshot("lead"))?;
        assert_eq!(
            table.basic_conflict_strength(&card, &definition, "leadership", 1),
            None
        );
        Ok(())
    }

    fn cost_for(definition: &Value, race: &str) -> Option<i64> {
        crate::resident_sponsorship::basic_sponsorship_cost(
            definition,
            "published-original-v1",
            &json!(race),
        )
    }

    fn with_marks(table: &mut ResidentMatch, id: &str, marks: Value) {
        table.snapshot["instances"][id]["marks"] = marks;
    }

    #[test]
    fn matthew_stoner_takes_at_most_one_damage_from_attacks_other_than_psi()
    -> Result<(), KernelError> {
        let mut stoner = character(
            "Matthew Stoner",
            "character.matthew-stoner",
            "Human",
            6,
            "limited",
        );
        stoner["boldTraits"] = json!(["Psi Corps Character."]);
        stoner["printedAbilities"] = abilities(2, 4, 1, 0, 0);
        assert_eq!(cost_for(&stoner, "Human"), Some(6));
        assert_eq!(cost_for(&stoner, "Narn"), None);
        let mut renamed = stoner.clone();
        renamed["name"] = "Matt Stoner".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut striker = character("Striker", "x", "Narn", 3, "limited");
        striker["behaviorRefsByRuleset"] = json!({});
        let strike = |ability: usize| {
            let mut striker = striker.clone();
            let mut values = [0, 30, 0, 0, 0];
            values[ability] = 6;
            striker["printedAbilities"] =
                abilities(values[0], values[1], values[2], values[3], values[4]);
            striker
        };
        // Diplomacy and Intrigue attacks do one point; the same blow on a
        // card without the text neutralizes (6 against a best ability of 4).
        for (kind, index) in [("diplomacy", 0), ("intrigue", 1)] {
            let striker = strike(index);
            let (hit, back) = clash(kind, (&striker, "Narn"), &stoner, "Human", |_, _, _| {})?;
            assert_eq!(hit["neutralized"], false, "{kind}");
            assert_eq!(hit["normalDamage"], 1, "{kind}");
            let mut plain = stoner.clone();
            plain["behaviorRefsByRuleset"] = json!({});
            plain["boldTraits"] = json!([]);
            let (hit, _) = clash(kind, (&striker, "Narn"), &plain, "Human", |_, _, _| {})?;
            assert_eq!(hit["neutralized"], true, "{kind} plain");
            // The cap is on damage suffered, not on the answer Stoner gives.
            if kind == "diplomacy" {
                let back = back.ok_or(KernelError::InvalidSnapshot("stoner answer"))?;
                assert_eq!(back["normalDamage"], 2);
            }
        }
        // A Psi attack is not capped, and blanked text is not either.
        let psi = strike(2);
        let (hit, _) = clash("psi", (&psi, "Narn"), &stoner, "Human", |_, _, _| {})?;
        assert_eq!(hit["neutralized"], true);
        let striker = strike(0);
        let (hit, _) = clash(
            "diplomacy",
            (&striker, "Narn"),
            &stoner,
            "Human",
            |card, _, _| {
                card["textBlank"] = true.into();
            },
        )?;
        assert_eq!(hit["neutralized"], true);
        // A blow already below the cap is not raised to it.
        let mut weak = striker.clone();
        weak["printedAbilities"] = abilities(1, 30, 0, 0, 0);
        let (hit, _) = clash("diplomacy", (&weak, "Narn"), &stoner, "Human", |_, _, _| {})?;
        assert_eq!(hit["normalDamage"], 1);
        // Damage left over from an earlier attack still counts toward Stoner's
        // neutralization even though each attack adds at most one.
        let (hit, _) = clash(
            "diplomacy",
            (&striker, "Narn"),
            &stoner,
            "Human",
            |card, _, _| {
                wound(card);
            },
        )?;
        assert_eq!(hit["normalDamage"], 3);
        Ok(())
    }

    #[test]
    fn mr_jones_adds_two_to_psi_damage_given_and_taken_and_resists_two() -> Result<(), KernelError>
    {
        let mut jones = character("Mr. Jones", "character.mr-jones", "Human", 9, "multiple");
        jones["printedAbilities"] = abilities(2, 2, 7, 0, 0);
        assert_eq!(cost_for(&jones, "Human"), Some(9));
        let mut renamed = jones.clone();
        renamed["name"] = "Mister Jones".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut plain_jones = jones.clone();
        plain_jones["behaviorRefsByRuleset"] = json!({});
        let person = |abilities: Value, race: &str| {
            let mut card = character("Target", "x", race, 3, "limited");
            card["behaviorRefsByRuleset"] = json!({});
            card["printedAbilities"] = abilities;
            card
        };
        let foe = person(abilities(0, 30, 3, 0, 0), "Centauri");
        let hits =
            |striker: &Value| clash("psi", (striker, "Human"), &foe, "Centauri", |_, _, _| {});
        // Jones attacking with Psi: two more out, two fewer back.
        let (hit, back) = hits(&jones)?;
        assert_eq!(hit["normalDamage"], 9);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("jones back"))?["normalDamage"],
            1
        );
        let (hit, back) = hits(&plain_jones)?;
        assert_eq!(hit["normalDamage"], 7);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("plain back"))?["normalDamage"],
            3
        );
        // Jones attacked with Psi: two fewer taken, two more given.
        let psi_striker = person(abilities(0, 30, 6, 0, 0), "Human");
        let (hit, back) = clash(
            "psi",
            (&psi_striker, "Human"),
            &jones,
            "Human",
            |_, _, _| {},
        )?;
        assert_eq!(hit["normalDamage"], 4);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("answer"))?["normalDamage"],
            9
        );
        let (hit, back) = clash(
            "psi",
            (&psi_striker, "Human"),
            &plain_jones,
            "Human",
            |_, _, _| {},
        )?;
        assert_eq!(hit["normalDamage"], 6);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("answer"))?["normalDamage"],
            7
        );
        // Blanked text takes the modifier away; so does a different ability.
        let (hit, back) = clash(
            "psi",
            (&psi_striker, "Human"),
            &jones,
            "Human",
            |card, _, _| {
                card["textBlank"] = true.into();
            },
        )?;
        assert_eq!(hit["normalDamage"], 6);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("answer"))?["normalDamage"],
            7
        );
        let talker = person(abilities(6, 30, 0, 0, 0), "Human");
        let (hit, back) = clash(
            "diplomacy",
            (&talker, "Human"),
            &jones,
            "Human",
            |_, _, _| {},
        )?;
        assert_eq!(hit["normalDamage"], 6);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("answer"))?["normalDamage"],
            2
        );
        Ok(())
    }

    #[test]
    fn draal_strikes_before_the_other_side_answers() -> Result<(), KernelError> {
        let draal = |values: [i64; 5]| {
            let mut card = character(
                "Draal",
                "character.draal-first-strike",
                "Minbari",
                6,
                "limited",
            );
            card["boldTraits"] = json!(["Religious Caste."]);
            card["printedAbilities"] =
                abilities(values[0], values[1], values[2], values[3], values[4]);
            card
        };
        let plain = |values: [i64; 5], race: &str| {
            let mut card = character("Plain", "x", race, 6, "limited");
            card["behaviorRefsByRuleset"] = json!({});
            card["printedAbilities"] =
                abilities(values[0], values[1], values[2], values[3], values[4]);
            card
        };
        assert_eq!(cost_for(&draal([3, 0, 0, 0, 0]), "Minbari"), Some(6));
        assert_eq!(cost_for(&draal([3, 0, 0, 0, 0]), "Human"), None);
        let mut renamed = draal([3, 0, 0, 0, 0]);
        renamed["name"] = "Draal the Elder".into();
        assert_eq!(cost_for(&renamed, "Minbari"), None);
        let nothing = |_: &mut Value,
                       _: &mut serde_json::Map<String, Value>,
                       _: &mut serde_json::Map<String, Value>| {};
        let damage = |value: &Option<Value>| value.as_ref().map(|hit| hit["normalDamage"].clone());
        // Draal attacks a survivor: the answer is weakened by the wounds just
        // dealt (6 - 3 = 3); without first strike it is the full 6.
        let target = plain([6, 30, 0, 0, 0], "Centauri");
        let (hit, back) = clash(
            "diplomacy",
            (&draal([3, 10, 0, 0, 0]), "Minbari"),
            &target,
            "Centauri",
            nothing,
        )?;
        assert_eq!(hit["normalDamage"], 3);
        assert_eq!(damage(&back), Some(json!(3)));
        let (hit, back) = clash(
            "diplomacy",
            (&plain([3, 10, 0, 0, 0], "Minbari"), "Minbari"),
            &target,
            "Centauri",
            nothing,
        )?;
        assert_eq!(hit["normalDamage"], 3);
        assert_eq!(damage(&back), Some(json!(6)));
        // Draal neutralizes the target first: nothing comes back.
        let fragile = plain([6, 0, 0, 0, 0], "Centauri");
        let (hit, back) = clash(
            "diplomacy",
            (&draal([7, 10, 0, 0, 0]), "Minbari"),
            &fragile,
            "Centauri",
            nothing,
        )?;
        assert_eq!(hit["neutralized"], true);
        assert_eq!(back, None);
        let (_, back) = clash(
            "diplomacy",
            (&plain([7, 10, 0, 0, 0], "Minbari"), "Minbari"),
            &fragile,
            "Centauri",
            nothing,
        )?;
        assert_eq!(damage(&back), Some(json!(6)));
        // Draal is attacked: it answers first, and the attacker strikes with
        // what the answer left (6 - 3 = 3).
        let striker = plain([6, 30, 0, 0, 0], "Human");
        let (hit, back) = clash(
            "diplomacy",
            (&striker, "Human"),
            &draal([3, 10, 0, 0, 0]),
            "Minbari",
            nothing,
        )?;
        assert_eq!(hit["normalDamage"], 3);
        assert_eq!(damage(&back), Some(json!(3)));
        let (hit, _) = clash(
            "diplomacy",
            (&striker, "Human"),
            &plain([3, 10, 0, 0, 0], "Minbari"),
            "Minbari",
            nothing,
        )?;
        assert_eq!(hit["normalDamage"], 6);
        // Draal's answer neutralizes the attacker before it strikes at all.
        let brittle = plain([6, 0, 0, 0, 0], "Human");
        let (hit, back) = clash(
            "diplomacy",
            (&brittle, "Human"),
            &draal([7, 10, 0, 0, 0]),
            "Minbari",
            nothing,
        )?;
        assert_eq!(hit.get("normalDamage"), None);
        assert_eq!(
            back.ok_or(KernelError::InvalidSnapshot("answer"))?["neutralized"],
            true
        );
        let (hit, _) = clash(
            "diplomacy",
            (&brittle, "Human"),
            &plain([7, 10, 0, 0, 0], "Minbari"),
            "Minbari",
            nothing,
        )?;
        assert_eq!(hit["normalDamage"], 6);
        // Two first strikers hit at the same time, as two ordinary cards do.
        let both = clash(
            "diplomacy",
            (&draal([3, 10, 0, 0, 0]), "Minbari"),
            &draal([6, 30, 0, 0, 0]),
            "Minbari",
            nothing,
        )?;
        let neither = clash(
            "diplomacy",
            (&plain([3, 10, 0, 0, 0], "Minbari"), "Minbari"),
            &plain([6, 30, 0, 0, 0], "Minbari"),
            "Minbari",
            nothing,
        )?;
        assert_eq!(both, neither);
        // Blanked text loses the first strike.
        let (hit, _) = clash(
            "diplomacy",
            (&striker, "Human"),
            &draal([3, 10, 0, 0, 0]),
            "Minbari",
            |card, _, _| {
                card["textBlank"] = true.into();
            },
        )?;
        assert_eq!(hit["normalDamage"], 6);
        Ok(())
    }

    #[test]
    fn ambitious_captain_cannot_sustain_leading_a_damaged_fleet() -> Result<(), KernelError> {
        let captain = character(
            "Ambitious Captain",
            "character.ambitious-captain",
            "Centauri",
            6,
            "limited",
        );
        assert_eq!(cost_for(&captain, "Centauri"), Some(6));
        assert_eq!(cost_for(&captain, "Human"), None);
        let mut renamed = captain.clone();
        renamed["name"] = "Ambitious Cadet".into();
        assert_eq!(cost_for(&renamed, "Centauri"), None);
        let mut table = aura_table(
            &[
                ("captain", "captain", "a", "support"),
                ("rival", "rival", "a", "support"),
                ("fleet", "fleet", "a", "support"),
                ("other", "fleet", "a", "support"),
            ],
            vec![
                ("captain", captain),
                ("rival", person("Rival", "Centauri", json!([]), 1, 0)),
                ("fleet", plain_fleet("Fleet", 4)),
            ],
        )?;
        table.snapshot["instances"]["captain"]["leaderOf"] = "fleet".into();
        table.snapshot["instances"]["rival"]["leaderOf"] = "other".into();
        for id in ["fleet", "other"] {
            table.snapshot["instances"][id]["severeDamage"] = 0.into();
        }
        let sources = |table: &ResidentMatch| {
            let mut ids: Vec<String> = table
                .basic_sustain_sources()
                .iter()
                .filter_map(|id| id.as_str().map(str::to_owned))
                .collect();
            ids.sort();
            ids
        };
        assert_eq!(sources(&table), ["captain", "rival"]);
        // Damage to the led fleet, normal or severe, stops only the Captain.
        for field in ["normalDamage", "severeDamage"] {
            table.snapshot["instances"]["fleet"][field] = 1.into();
            table.snapshot["instances"]["other"][field] = 2.into();
            assert_eq!(sources(&table), ["rival"], "{field}");
            table.snapshot["instances"]["captain"]["textBlank"] = true.into();
            assert_eq!(sources(&table), ["captain", "rival"], "{field} blank");
            table.snapshot["instances"]["captain"]["textBlank"] = false.into();
            table.snapshot["instances"]["fleet"][field] = 0.into();
            table.snapshot["instances"]["other"][field] = 0.into();
        }
        assert_eq!(sources(&table), ["captain", "rival"]);
        Ok(())
    }

    #[test]
    fn lyta_alexander_costs_one_less_per_vorlon_mark_in_play() -> Result<(), KernelError> {
        let lyta = character(
            "Lyta Alexander",
            "character.lyta-vorlon-discount",
            "Neutral",
            8,
            "limited",
        );
        for seat in ["Human", "Narn", "Vorlon"] {
            assert_eq!(cost_for(&lyta, seat), Some(8), "{seat}");
        }
        let mut renamed = lyta.clone();
        renamed["name"] = "Lyta Alexandra".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut table = aura_table(
            &[
                ("support", "member", "a", "support"),
                ("circle", "member", "a", "innerCircle"),
                ("agenda", "member", "a", "agenda"),
                ("hand", "member", "a", "hand"),
                ("foe", "member", "b", "support"),
            ],
            vec![("member", person("Member", "Human", json!([]), 1, 0))],
        )?;
        let discount = |table: &ResidentMatch| {
            (
                table.printed_sponsor_discount("a", &lyta),
                table.relationship_discount("a", "amb", "other", &lyta),
            )
        };
        assert_eq!(discount(&table), (Some(0), Some(0)));
        with_marks(&mut table, "support", json!({"vorlon":2}));
        assert_eq!(discount(&table), (Some(2), Some(2)));
        with_marks(&mut table, "circle", json!({"vorlon":1,"shadow":4}));
        with_marks(&mut table, "agenda", json!({"vorlon":1}));
        assert_eq!(discount(&table).0, Some(4));
        // Marks in hand or on another seat's cards do not count.
        with_marks(&mut table, "hand", json!({"vorlon":5}));
        with_marks(&mut table, "foe", json!({"vorlon":5}));
        assert_eq!(discount(&table).0, Some(4));
        assert_eq!(table.printed_sponsor_discount("b", &lyta), Some(5));
        // Never below nothing: more Marks than the cost stop at the cost.
        with_marks(&mut table, "support", json!({"vorlon":20}));
        assert_eq!(discount(&table).0, Some(8));
        assert_eq!(table.printed_sponsor_discount("a", &renamed), Some(0));
        Ok(())
    }

    #[test]
    fn warlock_destroyers_need_isa_membership_or_three_vorlon_marks() -> Result<(), KernelError> {
        let mut warlock = character(
            "Warlock Destroyers",
            "fleet.warlock-destroyers",
            "Human",
            8,
            "limited",
        );
        warlock["primaryType"] = "fleet".into();
        warlock["printedAbilities"] = abilities(0, 0, 0, 0, 10);
        assert_eq!(cost_for(&warlock, "Human"), Some(8));
        assert_eq!(cost_for(&warlock, "Narn"), None);
        let mut renamed = warlock.clone();
        renamed["name"] = "Warlock Cruisers".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut table = aura_table(
            &[
                ("one", "member", "a", "support"),
                ("two", "member", "a", "innerCircle"),
                ("foe", "member", "b", "support"),
            ],
            vec![("member", person("Member", "Human", json!([]), 1, 0))],
        )?;
        let terms = |table: &ResidentMatch, seat: &str| {
            table.relationship_discount(seat, "amb", "other", &warlock)
        };
        assert_eq!(terms(&table, "a"), None);
        with_marks(&mut table, "one", json!({"vorlon":2}));
        assert_eq!(terms(&table, "a"), None);
        with_marks(&mut table, "two", json!({"vorlon":1}));
        assert_eq!(terms(&table, "a"), Some(0));
        // Marks on another seat's card do not help this seat.
        with_marks(&mut table, "two", json!({}));
        with_marks(&mut table, "foe", json!({"vorlon":9}));
        assert_eq!(terms(&table, "a"), None);
        // ...while the other seat's own Marks do count for that seat.
        assert_eq!(terms(&table, "b"), Some(0));
        // Membership of the ISA is enough without any Marks; leaving it or
        // an ISA that does not exist is not.
        with_marks(&mut table, "foe", json!({}));
        table.snapshot["isa"] = json!({"exists":true,"members":["a"]});
        assert_eq!(terms(&table, "a"), Some(0));
        assert_eq!(terms(&table, "b"), None);
        table.snapshot["isa"] = json!({"exists":true,"members":["b"]});
        assert_eq!(terms(&table, "a"), None);
        table.snapshot["isa"] = json!({"exists":false,"members":["a"]});
        assert_eq!(terms(&table, "a"), None);
        Ok(())
    }

    #[test]
    fn war_college_cuts_two_from_each_leadership_character_it_sponsors() -> Result<(), KernelError>
    {
        let college = supporting_group("War College", "group.war-college", 6, json!([]));
        for seat in ["Human", "Narn", "Minbari"] {
            assert_eq!(cost_for(&college, seat), Some(6), "{seat}");
        }
        let mut renamed = college.clone();
        renamed["name"] = "Staff College".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let leader = |cost: i64, leadership: i64| {
            let mut card = character("Leader", "x", "Human", cost, "limited");
            card["behaviorRefsByRuleset"] = json!({});
            card["printedAbilities"] = abilities(1, 0, 0, leadership, 0);
            card
        };
        let mut table = aura_table(
            &[
                ("one", "college", "a", "support"),
                ("two", "college", "a", "innerCircle"),
                ("rival", "college", "b", "support"),
                ("gone", "college", "a", "discard"),
                ("ruin", "college", "a", "support"),
                ("fake", "staff", "a", "support"),
            ],
            vec![("college", college), ("staff", renamed)],
        )?;
        table.snapshot["instances"]["ruin"]["neutralized"] = true.into();
        table.snapshot["instances"]["two"]["zone"] = "hand".into();
        let discount = |table: &ResidentMatch, seat: &str, card: &Value| {
            table.relationship_discount(seat, "amb", "other", card)
        };
        // One live College in the support row: two less, only for Leadership.
        assert_eq!(discount(&table, "a", &leader(9, 3)), Some(2));
        assert_eq!(discount(&table, "a", &leader(9, 0)), Some(0));
        assert_eq!(discount(&table, "b", &leader(9, 3)), Some(2));
        let mut fleet = leader(9, 3);
        fleet["primaryType"] = "fleet".into();
        assert_eq!(discount(&table, "a", &fleet), Some(0));
        // A second College in the Inner Circle doubles it; never below free.
        table.snapshot["instances"]["two"]["zone"] = "innerCircle".into();
        assert_eq!(discount(&table, "a", &leader(9, 3)), Some(4));
        assert_eq!(discount(&table, "a", &leader(3, 3)), Some(3));
        assert_eq!(discount(&table, "a", &leader(1, 3)), Some(1));
        // A College that is neutralized, discarded, not this seat's, or has
        // a different name does nothing.
        table.snapshot["instances"]["two"]["zone"] = "discard".into();
        table.snapshot["instances"]["one"]["controllerSeat"] = "b".into();
        table.snapshot["instances"]["rival"]["controllerSeat"] = "b".into();
        assert_eq!(discount(&table, "a", &leader(9, 3)), Some(0));
        table.snapshot["instances"]["one"]["controllerSeat"] = "a".into();
        table.snapshot["instances"]["one"]["neutralized"] = true.into();
        assert_eq!(discount(&table, "a", &leader(9, 3)), Some(0));
        table.snapshot["instances"]["one"]["neutralized"] = false.into();
        assert_eq!(discount(&table, "a", &leader(9, 3)), Some(2));
        // Blanked text could not be priced, so the sponsorship is refused.
        table.snapshot["instances"]["one"]["textBlank"] = true.into();
        assert_eq!(discount(&table, "a", &leader(9, 3)), None);
        assert_eq!(discount(&table, "a", &leader(9, 0)), Some(0));
        Ok(())
    }

    #[test]
    fn agents_durkani_and_lyssa_gain_intrigue_per_two_conspiracy_marks_and_ignore_damage()
    -> Result<(), KernelError> {
        let mut agents = character(
            "Agents Durkani & Lyssa",
            "character.agents-durkani-and-lyssa",
            "Neutral",
            7,
            "limited",
        );
        agents["boldTraits"] = json!(["Explorer."]);
        agents["printedAbilities"] = abilities(0, 3, 0, 0, 0);
        for seat in ["Human", "Narn"] {
            assert_eq!(cost_for(&agents, seat), Some(7), "{seat}");
        }
        let mut renamed = agents.clone();
        renamed["name"] = "Agents Durkani".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut table = aura_table(
            &[
                ("agents", "agents", "a", "support"),
                ("mine", "member", "a", "innerCircle"),
                ("theirs", "member", "b", "support"),
                ("pile", "member", "b", "discard"),
            ],
            vec![
                ("agents", agents.clone()),
                ("member", person("Member", "Human", json!([]), 1, 0)),
            ],
        )?;
        assert_eq!(rated(&table, "agents", "intrigue"), Some(3));
        with_marks(&mut table, "mine", json!({"conspiracy":1}));
        assert_eq!(rated(&table, "agents", "intrigue"), Some(3));
        // Marks of every seat count together, one point per two.
        with_marks(&mut table, "theirs", json!({"conspiracy":2,"doom":9}));
        assert_eq!(rated(&table, "agents", "intrigue"), Some(4));
        with_marks(&mut table, "agents", json!({"conspiracy":2}));
        assert_eq!(rated(&table, "agents", "intrigue"), Some(5));
        // Marks outside play do not count, and only Intrigue changes.
        with_marks(&mut table, "pile", json!({"conspiracy":8}));
        assert_eq!(rated(&table, "agents", "intrigue"), Some(5));
        assert_eq!(rated(&table, "agents", "diplomacy"), Some(0));
        // Damage never lowers either the printed or the Mark-based part.
        table.snapshot["instances"]["agents"]["normalDamage"] = 2.into();
        assert_eq!(rated(&table, "agents", "intrigue"), Some(5));
        // Blanked text loses both effects.
        table.snapshot["instances"]["agents"]["textBlank"] = true.into();
        assert_eq!(rated(&table, "agents", "intrigue"), Some(1));
        table.snapshot["instances"]["agents"]["textBlank"] = false.into();
        // A face-down or Mark-granted card cannot be counted safely.
        table.snapshot["instances"]["theirs"]["faceDown"] = true.into();
        assert_eq!(rated(&table, "agents", "intrigue"), None);
        table.snapshot["instances"]["theirs"]["faceDown"] = false.into();
        table.snapshot["instances"]["mine"]["temporaryMarkGrants"] =
            json!([{"mark":"conspiracy","amount":1,"turn":2}]);
        assert_eq!(rated(&table, "agents", "intrigue"), None);
        table.snapshot["instances"]["mine"]["temporaryMarkGrants"] = json!([]);
        assert_eq!(rated(&table, "agents", "intrigue"), Some(5));
        // An earlier turn cannot be rebuilt from today's Marks.
        let card = table.snapshot["instances"]["agents"].clone();
        assert_eq!(
            table.basic_conflict_strength(&card, &agents, "intrigue", 1),
            None
        );
        Ok(())
    }

    #[test]
    fn david_joins_only_conflicts_its_controller_declared_or_that_target_it()
    -> Result<(), KernelError> {
        let mut david = character("David", "character.david", "Neutral", 5, "limited");
        david["printedAbilities"] = abilities(2, 0, 4, 0, 0);
        for seat in ["Human", "Narn"] {
            assert_eq!(cost_for(&david, seat), Some(5), "{seat}");
        }
        let mut renamed = david.clone();
        renamed["name"] = "Davide".into();
        assert_eq!(cost_for(&renamed, "Human"), None);
        let mut table = aura_table(
            &[
                ("david", "david", "a", "support"),
                ("davide", "davide", "a", "support"),
                ("place", "place", "a", "support"),
                ("rock", "place", "b", "support"),
            ],
            vec![
                ("david", david),
                ("davide", renamed),
                ("place", person("Place", "Human", json!([]), 0, 0)),
            ],
        )?;
        let conflict = |extra: Value| {
            let mut conflict = json!({
                "id":"conflict-1","type":"psi","status":"initiated","declaredTurn":2,
                "initiatorSeat":"b"
            });
            if let (Some(base), Some(more)) = (conflict.as_object_mut(), extra.as_object()) {
                for (key, value) in more {
                    base.insert(key.clone(), value.clone());
                }
            }
            conflict
        };
        let admits = |table: &ResidentMatch, id: &str, conflict: &Value, archived: bool| {
            table.participation_admits(&table.snapshot["instances"][id], conflict, archived)
        };
        // Someone else's conflict aimed elsewhere is the nearest illegal use.
        assert!(!admits(&table, "david", &conflict(json!({})), false));
        assert!(!admits(
            &table,
            "david",
            &conflict(json!({"targetFactionSeat":"b"})),
            false
        ));
        assert!(!admits(
            &table,
            "david",
            &conflict(json!({"targetLocationId":"rock"})),
            false
        ));
        for (label, extra) in [
            ("declared", json!({"initiatorSeat":"a"})),
            ("faction", json!({"targetFactionSeat":"a"})),
            ("race", json!({"targetRace":"Human"})),
            ("pair", json!({"pairTargets":["a","b"]})),
            ("location", json!({"targetLocationId":"place"})),
            ("card", json!({"targetCardId":"place"})),
        ] {
            assert!(admits(&table, "david", &conflict(extra), false), "{label}");
        }
        // An archived conflict cannot prove who controlled a target then.
        assert!(!admits(
            &table,
            "david",
            &conflict(json!({"targetLocationId":"place"})),
            true
        ));
        assert!(admits(
            &table,
            "david",
            &conflict(json!({"targetFactionSeat":"a"})),
            true
        ));
        assert!(admits(
            &table,
            "david",
            &conflict(json!({"initiatorSeat":"a"})),
            true
        ));
        // Blanked text, or another card, has no such limit.
        assert!(!admits(&table, "david", &conflict(json!({})), false));
        table.snapshot["instances"]["david"]["textBlank"] = true.into();
        assert!(admits(&table, "david", &conflict(json!({})), false));
        assert!(admits(&table, "davide", &conflict(json!({})), false));
        Ok(())
    }

    #[test]
    fn third_battle_fleet_follows_another_fleet_in_the_same_role() -> Result<(), KernelError> {
        let mut table =
            home_defense_table("fleet.third-battle", "Third Battle Fleet", 11, "limited")?;
        let definition = table
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?["home"]
            .clone();
        assert_eq!(cost_for(&definition, "Centauri"), Some(11));
        assert_eq!(cost_for(&definition, "Human"), None);
        let mut renamed = definition.clone();
        renamed["name"] = "Fourth Battle Fleet".into();
        assert_eq!(cost_for(&renamed, "Centauri"), None);
        if let Some(catalog) = table.event_catalog.as_mut().map(std::sync::Arc::make_mut) {
            catalog.insert("plain".into(), plain_fleet("Escort Fleet", 5));
        }
        table.snapshot["instances"]["other"] = played("other", "plain", "a");
        table.snapshot["sourceActions"] = json!([
            {"id":"card-action-1","key":"oppose","sourceId":"other","rotationSequence":2}
        ]);
        let conflict = |entries: Value| {
            json!({
                "id":"conflict-1","type":"military","declaredTurn":1,"origin":"card",
                "war":false,"initiatorSeat":"b","targetFactionSeat":"a",
                "fleetRoleEntries":entries
            })
        };
        let prior =
            json!([{"id":"other","generation":2,"role":"oppose","cardActionId":"card-action-1"}]);
        let joins = |table: &ResidentMatch, conflict: &Value, role: &str| {
            table
                .basic_fleet_join("fleet", conflict, role, 4, false)
                .is_some()
        };
        // Alone in the conflict it cannot join; after a fleet opposes it may
        // oppose but not support.
        assert!(!joins(&table, &conflict(json!([])), "oppose"));
        assert!(!joins(&table, &conflict(json!([])), "support"));
        assert!(joins(&table, &conflict(prior.clone()), "oppose"));
        assert!(!joins(&table, &conflict(prior.clone()), "support"));
        // A fleet that joined later, or has left play, is not an earlier one.
        table.snapshot["sourceActions"][0]["rotationSequence"] = 6.into();
        assert!(!joins(&table, &conflict(prior.clone()), "oppose"));
        table.snapshot["sourceActions"][0]["rotationSequence"] = 2.into();
        table.snapshot["instances"]["other"]["zone"] = "discard".into();
        assert!(!joins(&table, &conflict(prior.clone()), "oppose"));
        table.snapshot["instances"]["other"]["zone"] = "innerCircle".into();
        assert!(joins(&table, &conflict(prior.clone()), "oppose"));
        // Blanked text lifts the requirement.
        table.snapshot["instances"]["fleet"]["textBlank"] = true.into();
        assert!(joins(&table, &conflict(json!([])), "oppose"));
        assert!(joins(&table, &conflict(json!([])), "support"));
        Ok(())
    }

    fn place(
        name: &str,
        behavior: &str,
        race: &str,
        restricted: bool,
        cost: i64,
        traits: Value,
    ) -> Value {
        json!({
            "name":name,"primaryType":"location","subtypes":[],"printedRace":race,
            "raceRestricted":restricted,"startingAmbassador":false,"printedCost":cost,
            "printedMarks":{},"marksGranted":{},"boldTraits":traits,"identityClass":"limited",
            "undefinedInfluenceCost":false,
            "behaviorRefsByRuleset":{"published-original-v1":behavior},
            "printedAbilities":{"military":5}
        })
    }

    fn rename(definition: &Value) -> Value {
        let mut renamed = definition.clone();
        renamed["name"] = "Another Place".into();
        renamed
    }

    fn pick(table: &ResidentMatch, actor: &str, source: &str, kind: &str) -> Vec<String> {
        let mut targets = table
            .ability_targets(actor, source, kind)
            .unwrap_or_default();
        targets.sort();
        targets
    }

    fn option_id(table: &ResidentMatch, source: &str) -> Option<String> {
        let card = table.snapshot["instances"].get(source)?.clone();
        table
            .printed_ability_option("a", source, &card)?
            .get("id")?
            .as_str()
            .map(str::to_owned)
    }

    #[test]
    fn mars_colony_gives_one_controlled_character_two_diplomacy_while_rotated()
    -> Result<(), KernelError> {
        let mars = place(
            "Mars Colony",
            "location.mars-colony",
            "Human",
            true,
            6,
            json!([]),
        );
        assert_eq!(cost_for(&mars, "Human"), Some(6));
        assert_eq!(cost_for(&mars, "Narn"), None);
        assert_eq!(cost_for(&rename(&mars), "Human"), None);
        let mut table = aura_table(
            &[
                ("mars", "mars", "a", "support"),
                ("fake", "fake", "a", "support"),
                ("aide", "aide", "a", "innerCircle"),
                ("foe", "aide", "b", "support"),
                ("spare", "mars", "a", "hand"),
            ],
            vec![
                ("mars", mars.clone()),
                ("fake", rename(&mars)),
                ("aide", person("Aide", "Human", json!([]), 3, 0)),
            ],
        )?;
        assert_eq!(
            option_id(&table, "mars").as_deref(),
            Some("ability:mars:mars")
        );
        assert_eq!(option_id(&table, "fake"), None);
        // Only characters the location's controller has are legal targets.
        assert_eq!(pick(&table, "a", "mars", "mars"), vec!["aide".to_owned()]);
        assert!(
            table
                .apply_printed_ability("a", "mars", "mars", 2, 8, "pay", Some("foe"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "mars", "mars", 2, 8, "pay", Some("mars"))
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("a", "mars", "mars", 2, 8, "pay", None)
                .is_none()
        );
        assert!(
            table
                .apply_printed_ability("b", "mars", "mars", 2, 8, "pay", Some("aide"))
                .is_none()
        );
        assert_eq!(rated(&table, "aide", "diplomacy"), Some(3));
        assert!(
            table
                .apply_printed_ability("a", "mars", "mars", 2, 8, "pay", Some("aide"))
                .is_some()
        );
        assert_eq!(table.snapshot["instances"]["mars"]["rotated"], true);
        assert_eq!(rated(&table, "aide", "diplomacy"), Some(5));
        assert_eq!(rated(&table, "foe", "diplomacy"), Some(3));
        // Rotated already, the location has no second use; readying it ends
        // the bonus.
        assert_eq!(option_id(&table, "mars"), None);
        table.snapshot["instances"]["mars"]["rotated"] = false.into();
        assert_eq!(rated(&table, "aide", "diplomacy"), Some(3));
        // Blanked text offers nothing.
        table.snapshot["instances"]["mars"]["textBlank"] = true.into();
        assert_eq!(option_id(&table, "mars"), None);
        assert!(
            table
                .apply_printed_ability("a", "mars", "mars", 2, 8, "pay", Some("aide"))
                .is_none()
        );
        Ok(())
    }

    #[test]
    fn centauri_beta_gives_a_leadershipless_centauri_three_leadership() -> Result<(), KernelError> {
        let beta = place(
            "Centauri Beta I",
            "location.centauri-beta-i",
            "Centauri",
            false,
            6,
            json!([]),
        );
        for seat in ["Centauri", "Human"] {
            assert_eq!(cost_for(&beta, seat), Some(6), "{seat}");
        }
        assert_eq!(cost_for(&rename(&beta), "Centauri"), None);
        let mut leader = person("Leader", "Centauri", json!([]), 1, 0);
        leader["printedAbilities"] = abilities(1, 0, 0, 2, 0);
        let mut table = aura_table(
            &[
                ("beta", "beta", "a", "support"),
                ("fake", "fake", "a", "support"),
                ("zero", "zero", "a", "innerCircle"),
                ("foe", "zero", "b", "support"),
                ("lead", "leader", "a", "support"),
                ("human", "human", "a", "support"),
            ],
            vec![
                ("beta", beta.clone()),
                ("fake", rename(&beta)),
                ("zero", person("Zero", "Centauri", json!([]), 2, 0)),
                ("leader", leader),
                ("human", person("Human", "Human", json!([]), 2, 0)),
            ],
        )?;
        assert_eq!(
            option_id(&table, "beta").as_deref(),
            Some("ability:beta:beta")
        );
        assert_eq!(option_id(&table, "fake"), None);
        // A Centauri with no Leadership, whoever controls it, and nobody else.
        assert_eq!(
            pick(&table, "a", "beta", "beta"),
            vec!["foe".to_owned(), "zero".to_owned()]
        );
        for refused in ["lead", "human", "beta"] {
            assert!(
                table
                    .apply_printed_ability("a", "beta", "beta", 2, 8, "pay", Some(refused))
                    .is_none(),
                "{refused}"
            );
        }
        assert_eq!(rated(&table, "zero", "leadership"), Some(0));
        assert!(
            table
                .apply_printed_ability("a", "beta", "beta", 2, 8, "pay", Some("zero"))
                .is_some()
        );
        assert_eq!(rated(&table, "zero", "leadership"), Some(3));
        assert_eq!(rated(&table, "foe", "leadership"), Some(0));
        assert_eq!(table.snapshot["instances"]["beta"]["rotated"], true);
        assert_eq!(option_id(&table, "beta"), None);
        Ok(())
    }

    #[test]
    fn immolan_v_gives_the_supporting_ambassador_three_intrigue() -> Result<(), KernelError> {
        let immolan = place(
            "Immolan V",
            "location.immolan-v",
            "Centauri",
            false,
            6,
            json!([]),
        );
        assert_eq!(cost_for(&immolan, "Narn"), Some(6));
        assert_eq!(cost_for(&rename(&immolan), "Narn"), None);
        let mut table = aura_table(
            &[
                ("immolan", "immolan", "a", "support"),
                ("amb", "amb", "a", "innerCircle"),
                ("foeamb", "amb", "b", "innerCircle"),
                ("other", "amb", "a", "innerCircle"),
            ],
            vec![
                ("immolan", immolan),
                ("amb", person("Envoy", "Human", json!([]), 4, 2)),
            ],
        )?;
        table.snapshot["factions"][0]["ambassadorInstanceId"] = "amb".into();
        table.snapshot["factions"][1]["ambassadorInstanceId"] = "foeamb".into();
        let supporting = |instance: &str, role: &str, status: &str| {
            json!([{"id":"conflict-1","status":status,
                "commitments":[{"instanceId":instance,"role":role,"entryGeneration":2}]}])
        };
        // The Ambassador must be supporting a conflict under way.
        table.snapshot["conflicts"] = json!([]);
        assert!(pick(&table, "a", "immolan", "immolan").is_empty());
        for (instance, role, status) in [
            ("amb", "oppose", "initiated"),
            ("amb", "attack", "initiated"),
            ("amb", "support", "resolved"),
            ("other", "support", "initiated"),
            ("foeamb", "support", "initiated"),
        ] {
            table.snapshot["conflicts"] = supporting(instance, role, status);
            assert!(
                pick(&table, "a", "immolan", "immolan").is_empty(),
                "{instance} {role} {status}"
            );
            assert!(
                table
                    .apply_printed_ability("a", "immolan", "immolan", 2, 8, "pay", None)
                    .is_none(),
                "{instance} {role} {status}"
            );
        }
        table.snapshot["conflicts"] = supporting("amb", "support", "initiated");
        assert_eq!(
            pick(&table, "a", "immolan", "immolan"),
            vec!["amb".to_owned()]
        );
        // Nobody else's Ambassador, and not while the Ambassador is neutralized.
        table.snapshot["instances"]["amb"]["neutralized"] = true.into();
        assert!(pick(&table, "a", "immolan", "immolan").is_empty());
        table.snapshot["instances"]["amb"]["neutralized"] = false.into();
        assert_eq!(rated(&table, "amb", "intrigue"), Some(2));
        assert_eq!(
            option_id(&table, "immolan").as_deref(),
            Some("ability:immolan:immolan")
        );
        assert!(
            table
                .apply_printed_ability("a", "immolan", "immolan", 2, 8, "pay", None)
                .is_some()
        );
        assert_eq!(rated(&table, "amb", "intrigue"), Some(5));
        assert_eq!(rated(&table, "foeamb", "intrigue"), Some(2));
        assert_eq!(table.snapshot["instances"]["immolan"]["rotated"], true);
        Ok(())
    }

    fn plain_person(race: &str, cost: i64) -> Value {
        let mut card = character("Aide", "x", race, cost, "limited");
        card["behaviorRefsByRuleset"] = json!({});
        card
    }

    #[test]
    fn melat_takes_one_off_each_character_it_sponsors() -> Result<(), KernelError> {
        let melat = place(
            "Melat",
            "location.melat",
            "Non-Aligned",
            true,
            6,
            json!(["Pak'ma'ra Homeworld."]),
        );
        assert_eq!(cost_for(&melat, "Non-Aligned"), Some(6));
        assert_eq!(cost_for(&melat, "Human"), None);
        assert_eq!(cost_for(&rename(&melat), "Non-Aligned"), None);
        let mut table = aura_table(
            &[
                ("one", "melat", "a", "support"),
                ("two", "melat", "a", "innerCircle"),
                ("rival", "melat", "b", "support"),
                ("fake", "fake", "a", "support"),
            ],
            vec![("melat", melat.clone()), ("fake", rename(&melat))],
        )?;
        table.snapshot["instances"]["two"]["zone"] = "discard".into();
        table.snapshot["instances"]["fake"]["zone"] = "discard".into();
        let discount = |table: &ResidentMatch, seat: &str, card: &Value| {
            table.relationship_discount(seat, "amb", "other", card)
        };
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), Some(1));
        assert_eq!(discount(&table, "a", &plain_person("Narn", 5)), Some(1));
        assert_eq!(discount(&table, "b", &plain_person("Human", 5)), Some(1));
        // Characters only, and never more than the card costs.
        let gear = json!({"name":"Gear","primaryType":"enhancement","printedCost":5,
            "boldTraits":[],"behaviorRefsByRuleset":{}});
        assert_eq!(discount(&table, "a", &gear), Some(0));
        assert_eq!(discount(&table, "a", &plain_person("Human", 0)), Some(0));
        // Two Melats stack, a discarded one or another name does nothing.
        table.snapshot["instances"]["two"]["zone"] = "innerCircle".into();
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), Some(2));
        table.snapshot["instances"]["two"]["zone"] = "discard".into();
        table.snapshot["instances"]["one"]["neutralized"] = true.into();
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), Some(0));
        table.snapshot["instances"]["one"]["neutralized"] = false.into();
        table.snapshot["instances"]["fake"]["zone"] = "support".into();
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), Some(1));
        // Blanked or captured text cannot be priced here, so it is refused.
        table.snapshot["instances"]["one"]["textBlank"] = true.into();
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), None);
        table.snapshot["instances"]["one"]["textBlank"] = false.into();
        table.snapshot["instances"]["one"]["capturedFromSeat"] = "b".into();
        assert_eq!(discount(&table, "a", &plain_person("Human", 5)), None);
        Ok(())
    }

    #[test]
    fn minbari_protectorate_takes_two_off_unless_the_race_has_an_ambassador()
    -> Result<(), KernelError> {
        let protectorate = place(
            "Minbari Protectorate",
            "location.minbari-protectorate",
            "Minbari",
            true,
            4,
            json!([]),
        );
        assert_eq!(cost_for(&protectorate, "Minbari"), Some(4));
        assert_eq!(cost_for(&protectorate, "Narn"), None);
        assert_eq!(cost_for(&rename(&protectorate), "Minbari"), None);
        let mut table = aura_table(
            &[
                ("prot", "prot", "a", "support"),
                ("narn", "narn", "b", "innerCircle"),
                ("lost", "narn", "b", "discard"),
            ],
            vec![
                ("prot", protectorate),
                ("narn", person("Ambassador", "Narn", json!([]), 3, 0)),
            ],
        )?;
        table.snapshot["factions"][1]["ambassadorInstanceId"] = "narn".into();
        let discount = |table: &ResidentMatch, card: &Value| {
            table.relationship_discount("a", "amb", "other", card)
        };
        // A Narn Ambassador is in play: Narn characters get nothing, other
        // races (and Neutral, which has no Ambassador) still get two.
        assert_eq!(discount(&table, &plain_person("Narn", 9)), Some(0));
        assert_eq!(discount(&table, &plain_person("Minbari", 9)), Some(2));
        assert_eq!(discount(&table, &plain_person("Neutral", 9)), Some(2));
        assert_eq!(discount(&table, &plain_person("Minbari", 1)), Some(1));
        let gear = json!({"name":"Gear","primaryType":"enhancement","printedCost":9,
            "boldTraits":[],"behaviorRefsByRuleset":{}});
        assert_eq!(discount(&table, &gear), Some(0));
        // Out of play, or no longer the seat's Ambassador, it no longer counts.
        table.snapshot["instances"]["narn"]["zone"] = "discard".into();
        assert_eq!(discount(&table, &plain_person("Narn", 9)), Some(2));
        table.snapshot["instances"]["narn"]["zone"] = "innerCircle".into();
        assert_eq!(discount(&table, &plain_person("Narn", 9)), Some(0));
        // A rewritten loyalty or trait makes the test unknowable: refused.
        table.snapshot["instances"]["narn"]["loyaltyRace"] = "Human".into();
        assert_eq!(discount(&table, &plain_person("Narn", 9)), None);
        table.snapshot["instances"]["narn"]["loyaltyRace"] = Value::Null;
        table.snapshot["factions"][1]["psiCorps"] = true.into();
        assert_eq!(discount(&table, &plain_person("Narn", 9)), None);
        Ok(())
    }

    #[test]
    fn tolonius_vii_halves_enhancement_cost_rounded_up() -> Result<(), KernelError> {
        let tolonius = place(
            "Tolonius VII",
            "location.tolonius-vii",
            "Centauri",
            false,
            8,
            json!([]),
        );
        assert_eq!(cost_for(&tolonius, "Narn"), Some(8));
        assert_eq!(cost_for(&rename(&tolonius), "Narn"), None);
        let mut table = aura_table(
            &[
                ("tol", "tol", "a", "support"),
                ("twin", "tol", "a", "innerCircle"),
                ("fake", "fake", "a", "support"),
            ],
            vec![("tol", tolonius.clone()), ("fake", rename(&tolonius))],
        )?;
        table.snapshot["instances"]["twin"]["zone"] = "discard".into();
        table.snapshot["instances"]["fake"]["zone"] = "discard".into();
        let gear = |cost: i64| {
            json!({"name":"Gear","primaryType":"enhancement","printedCost":cost,
                "boldTraits":[],"behaviorRefsByRuleset":{}})
        };
        let discount = |table: &ResidentMatch, seat: &str, card: &Value| {
            table.relationship_discount(seat, "amb", "other", card)
        };
        // Half, rounded up, is what is left: 5 pays 3, 4 pays 2, 1 pays 1.
        assert_eq!(discount(&table, "a", &gear(5)), Some(2));
        assert_eq!(discount(&table, "a", &gear(4)), Some(2));
        assert_eq!(discount(&table, "a", &gear(1)), Some(0));
        assert_eq!(discount(&table, "a", &gear(0)), Some(0));
        // Characters and other seats' sponsorships are untouched.
        assert_eq!(discount(&table, "a", &plain_person("Human", 6)), Some(0));
        assert_eq!(discount(&table, "b", &gear(6)), Some(0));
        // A second copy does not halve again; a neutralized one still does.
        table.snapshot["instances"]["twin"]["zone"] = "support".into();
        assert_eq!(discount(&table, "a", &gear(6)), Some(3));
        table.snapshot["instances"]["tol"]["neutralized"] = true.into();
        assert_eq!(discount(&table, "a", &gear(6)), Some(3));
        // Another name, or no live Tolonius, does nothing.
        table.snapshot["instances"]["tol"]["zone"] = "discard".into();
        table.snapshot["instances"]["twin"]["zone"] = "discard".into();
        table.snapshot["instances"]["fake"]["zone"] = "support".into();
        assert_eq!(discount(&table, "a", &gear(6)), Some(0));
        table.snapshot["instances"]["twin"]["zone"] = "support".into();
        table.snapshot["instances"]["twin"]["textBlank"] = true.into();
        assert_eq!(discount(&table, "a", &gear(6)), None);
        Ok(())
    }

    #[test]
    fn quadrant_14_and_ragesh_iii_add_construction_tokens_and_discount_by_kind()
    -> Result<(), KernelError> {
        let quadrant = place(
            "Quadrant 14",
            "location.quadrant-14",
            "Narn",
            false,
            6,
            json!([]),
        );
        let ragesh = place(
            "Ragesh III",
            "location.ragesh-iii",
            "Centauri",
            false,
            6,
            json!([]),
        );
        // The same place with no printed behavior is an ordinary location.
        let mut bare = quadrant.clone();
        bare["behaviorRefsByRuleset"] = json!({});
        for definition in [&quadrant, &ragesh] {
            assert_eq!(cost_for(definition, "Human"), Some(6));
        }
        assert_eq!(cost_for(&bare, "Human"), None);
        let mut table = aura_table(
            &[
                ("quad", "quad", "a", "support"),
                ("rag", "rag", "a", "support"),
                ("fake", "fake", "a", "support"),
            ],
            vec![("quad", quadrant), ("rag", ragesh), ("fake", bare)],
        )?;
        let fleet = json!({"name":"Escort","primaryType":"fleet","printedCost":5,
            "boldTraits":[],"behaviorRefsByRuleset":{}});
        let character = plain_person("Human", 5);
        // No tokens yet, so nothing to spend.
        assert!(table.construction_source_ids("a", &fleet).is_empty());
        assert_eq!(option_id(&table, "fake"), None);
        for (source, kind) in [("quad", "token"), ("rag", "token")] {
            assert_eq!(
                option_id(&table, source),
                Some(format!("ability:{source}:{kind}"))
            );
            assert!(
                table
                    .apply_printed_ability("a", source, kind, 2, 8, "pay", None)
                    .is_some(),
                "{source}"
            );
            assert_eq!(table.snapshot["instances"][source]["constructionTokens"], 1);
            assert_eq!(table.snapshot["instances"][source]["rotated"], true);
            assert_eq!(option_id(&table, source), None);
        }
        // Quadrant 14 helps fleets only; Ragesh III helps any card.
        let mut for_fleet = table.construction_source_ids("a", &fleet);
        for_fleet.sort();
        assert_eq!(for_fleet, vec!["quad".to_owned(), "rag".to_owned()]);
        assert_eq!(
            table.construction_source_ids("a", &character),
            vec!["rag".to_owned()]
        );
        assert!(table.construction_source_ids("b", &fleet).is_empty());
        // A captured location is refused rather than priced.
        table.snapshot["instances"]["quad"]["capturedFromSeat"] = "b".into();
        assert!(table.construction_source_ids("a", &fleet).is_empty());
        assert!(table.explain_construction_discounts().is_none());
        // Blanked text cannot gather tokens.
        table.snapshot["instances"]["rag"]["rotated"] = false.into();
        table.snapshot["instances"]["rag"]["textBlank"] = true.into();
        assert_eq!(option_id(&table, "rag"), None);
        Ok(())
    }

    fn sara_table(teeps: &[(&str, &str, u64, u64)]) -> Result<ResidentMatch, KernelError> {
        let mut sara = character("Sara", "character.sara", "Neutral", 6, "limited");
        sara["printedAbilities"] = abilities(1, 0, 4, 0, 0);
        let mut rows = vec![
            ("sara", "sara", "a", "support"),
            ("fake", "fake", "a", "support"),
        ];
        for (id, _, _, _) in teeps {
            rows.push((id, "teep", "a", "support"));
        }
        let mut table = aura_table(
            &rows,
            vec![
                ("sara", sara.clone()),
                ("fake", {
                    let mut renamed = sara;
                    renamed["name"] = "Sarah".into();
                    renamed
                }),
                ("teep", {
                    let mut teep = person("Teep", "Human", json!([]), 1, 0);
                    teep["printedAbilities"] = abilities(1, 0, 3, 0, 0);
                    teep
                }),
            ],
        )?;
        for (id, seat, turn, sequence) in teeps {
            let card = &mut table.snapshot["instances"][*id];
            card["controllerSeat"] = (*seat).into();
            crate::resident_damage::mark_neutralized_fields(card, 2, *turn, *sequence);
        }
        Ok(table)
    }

    #[test]
    fn sara_adds_two_damage_per_teep_neutralized_earlier_this_turn() -> Result<(), KernelError> {
        let bonus = |table: &ResidentMatch, id: &str, turn: u64, sequence: u64| {
            table.teep_attack_bonus(&table.snapshot["instances"][id], turn, sequence)
        };
        let sara = {
            let mut sara = character("Sara", "character.sara", "Neutral", 6, "limited");
            sara["printedAbilities"] = abilities(1, 0, 4, 0, 0);
            sara
        };
        for race in ["Human", "Narn"] {
            assert_eq!(cost_for(&sara, race), Some(6), "{race}");
        }
        let mut table = sara_table(&[("t1", "a", 2, 5), ("t2", "a", 2, 7)])?;
        assert_eq!(bonus(&table, "sara", 2, 12), Some(4));
        assert_eq!(bonus(&table, "fake", 2, 12), Some(0));
        // Only teeps neutralized before this attack count.
        assert_eq!(bonus(&table, "sara", 2, 6), Some(2));
        assert_eq!(bonus(&table, "sara", 2, 5), Some(0));
        // Another seat's teep, an earlier turn's, a re-entered card's, or one
        // with no Psi do not count.
        table.snapshot["instances"]["t1"]["controllerSeat"] = "b".into();
        assert_eq!(bonus(&table, "sara", 2, 12), Some(2));
        table.snapshot["instances"]["t1"]["controllerSeat"] = "a".into();
        table.snapshot["instances"]["t2"]["neutralizedAtGeneration"] = 1.into();
        assert_eq!(bonus(&table, "sara", 2, 12), Some(2));
        table.snapshot["instances"]["t2"]["neutralizedAtGeneration"] = 2.into();
        table.snapshot["instances"]["t2"]["zone"] = "discard".into();
        assert_eq!(bonus(&table, "sara", 2, 12), Some(2));
        table.snapshot["instances"]["t2"]["zone"] = "support".into();
        if let Some(catalog) = table.event_catalog.as_mut().map(std::sync::Arc::make_mut) {
            catalog.insert("teep".into(), person("Teep", "Human", json!([]), 1, 0));
        }
        assert_eq!(bonus(&table, "sara", 2, 12), Some(0));
        // Blanked text takes the bonus away. A neutralization from an earlier
        // turn cannot have its Psi rebuilt, so it is refused rather than guessed.
        table.snapshot["instances"]["sara"]["textBlank"] = true.into();
        let mut table = sara_table(&[("t1", "a", 1, 5)])?;
        assert_eq!(bonus(&table, "sara", 2, 12), Some(0));
        assert_eq!(bonus(&table, "sara", 1, 12), None);
        table.snapshot["instances"]["t1"]["neutralizedAtSequence"] = Value::Null;
        table.snapshot["instances"]["t1"]["neutralizedAtTurn"] = 2.into();
        assert_eq!(bonus(&table, "sara", 2, 12), None);
        Ok(())
    }

    #[test]
    fn sara_hits_harder_and_suffers_extra_severe_damage() -> Result<(), KernelError> {
        let mut sara = character("Sara", "character.sara", "Neutral", 6, "limited");
        sara["printedAbilities"] = abilities(1, 0, 4, 0, 0);
        let mut plain = sara.clone();
        plain["behaviorRefsByRuleset"] = json!({});
        plain["printedRace"] = "Human".into();
        let foe = plain_target("Foe", "Centauri", 0);
        let mut foe = foe;
        foe["printedAbilities"] = abilities(0, 30, 3, 0, 0);
        let teeps = |card: &mut Value,
                     instances: &mut serde_json::Map<String, Value>,
                     catalog: &mut serde_json::Map<String, Value>| {
            let _ = card;
            catalog.insert(
                "teep".into(),
                json!({"name":"Teep","primaryType":"character","boldTraits":[],
                    "printedAbilities":abilities(1, 0, 3, 0, 0)}),
            );
            for (id, sequence) in [("t1", 5), ("t2", 7)] {
                let mut teep = played(id, "teep", "a");
                crate::resident_damage::mark_neutralized_fields(&mut teep, 2, 2, sequence);
                instances.insert(id.into(), teep);
            }
        };
        let (hit, _) = clash("psi", (&sara, "Human"), &foe, "Centauri", |_, _, _| {})?;
        assert_eq!(hit["normalDamage"], 4);
        let (hit, _) = clash("psi", (&sara, "Human"), &foe, "Centauri", teeps)?;
        assert_eq!(hit["normalDamage"], 8);
        let (hit, _) = clash("psi", (&plain, "Human"), &foe, "Centauri", teeps)?;
        assert_eq!(hit["normalDamage"], 4);
        // The extra severe point comes only from the printed Sara text.
        let table = sara_table(&[])?;
        assert_eq!(
            table.neutralization_extra_severe(&table.snapshot["instances"]["sara"]),
            1
        );
        assert_eq!(
            table.neutralization_extra_severe(&table.snapshot["instances"]["fake"]),
            0
        );
        let mut blanked = table.snapshot["instances"]["sara"].clone();
        blanked["textBlank"] = true.into();
        assert_eq!(table.neutralization_extra_severe(&blanked), 0);
        Ok(())
    }

    #[test]
    fn miss_constance_will_not_oppose_psi_corps_or_support_against_them() -> Result<(), KernelError>
    {
        let mut constance = character(
            "Miss Constance",
            "character.miss-constance",
            "Human",
            1,
            "limited",
        );
        constance["boldTraits"] = json!(["Mercenary."]);
        constance["printedAbilities"] = abilities(1, 0, 5, 0, 0);
        assert_eq!(cost_for(&constance, "Human"), Some(1));
        assert_eq!(cost_for(&constance, "Narn"), None);
        let mut fake = constance.clone();
        fake["name"] = "Mister Constance".into();
        assert_eq!(cost_for(&fake, "Human"), None);
        let mut table = aura_table(
            &[
                ("con", "con", "a", "support"),
                ("fake", "fake", "a", "support"),
                ("plain", "plain", "b", "support"),
                ("agent", "agent", "b", "support"),
                ("corps", "corps", "b", "support"),
            ],
            vec![
                ("con", constance),
                ("fake", fake),
                ("plain", person("Clerk", "Narn", json!([]), 1, 0)),
                (
                    "agent",
                    person("Agent", "Human", json!(["Psi Corps Agent."]), 1, 0),
                ),
                ("corps", person("Telepath", "Psi Corps", json!([]), 1, 0)),
            ],
        )?;
        if let Some(factions) = table.snapshot["factions"].as_array_mut() {
            factions.push(json!({"seatId":"c","race":"Human","psiCorps":true}));
        }
        let conflict = |extra: Value| {
            let mut conflict = json!({
                "id":"conflict-1","type":"psi","status":"initiated","declaredTurn":2,
                "initiatorSeat":"b"
            });
            if let (Some(base), Some(more)) = (conflict.as_object_mut(), extra.as_object()) {
                for (key, value) in more {
                    base.insert(key.clone(), value.clone());
                }
            }
            conflict
        };
        let admits = |table: &ResidentMatch, id: &str, conflict: &Value, role: Option<&str>| {
            table.participation_admits_as(&table.snapshot["instances"][id], conflict, role, false)
        };
        // Opposing a Psi Corps faction's conflict is the nearest illegal use.
        assert!(admits(&table, "con", &conflict(json!({})), Some("oppose")));
        assert!(!admits(
            &table,
            "con",
            &conflict(json!({"initiatorSeat":"c"})),
            Some("oppose")
        ));
        // Supporting against a Psi Corps faction or card is refused.
        assert!(admits(&table, "con", &conflict(json!({})), Some("support")));
        assert!(admits(
            &table,
            "con",
            &conflict(json!({"targetFactionSeat":"b","targetCardId":"plain"})),
            Some("support")
        ));
        assert!(!admits(
            &table,
            "con",
            &conflict(json!({"targetFactionSeat":"c"})),
            Some("support")
        ));
        for target in ["agent", "corps"] {
            let psi = conflict(json!({"targetCardId":target,"targetCardGeneration":2}));
            assert!(!admits(&table, "con", &psi, Some("support")), "{target}");
            // A target that has since re-entered play is a different card.
            let stale = conflict(json!({"targetCardId":target,"targetCardGeneration":1}));
            assert!(admits(&table, "con", &stale, Some("support")), "{target}");
            assert!(admits(&table, "con", &psi, Some("oppose")), "{target}");
        }
        // Attacking, joining as a fleet leader, other cards and blanked text
        // are not restricted.
        let against = conflict(json!({"initiatorSeat":"c","targetFactionSeat":"c"}));
        assert!(admits(&table, "con", &against, Some("attack")));
        assert!(admits(&table, "con", &against, None));
        assert!(admits(&table, "fake", &against, Some("support")));
        assert!(admits(&table, "fake", &against, Some("oppose")));
        assert!(!admits(&table, "con", &against, Some("support")));
        table.snapshot["instances"]["con"]["textBlank"] = true.into();
        assert!(admits(&table, "con", &against, Some("support")));
        assert!(admits(&table, "con", &against, Some("oppose")));
        Ok(())
    }
}
