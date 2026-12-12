use crate::deck_validation::builtin_rules;
use crate::match_random::MatchRandom;
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

const SINCLAIR_NAME: &str = "Jeffrey Sinclair";

pub(crate) struct Opening<'a> {
    pub(crate) ambassador: &'a str,
    pub(crate) hand: Vec<&'a str>,
    pub(crate) setup: AmbassadorSetup,
    crusade: Option<Crusade<'a>>,
}

impl Opening<'_> {
    pub(crate) fn crusade_host(&self) -> Option<&str> {
        self.crusade.as_ref().map(|crusade| crusade.host)
    }
}

struct Crusade<'a> {
    host: &'a str,
    pile: Vec<&'a str>,
}

#[derive(Default)]
pub(crate) struct AmbassadorSetup {
    pub(crate) influence: Option<i64>,
    unrest: Option<i64>,
    pub(crate) gambler: bool,
    home_faction: bool,
    pub(crate) assumes_sinclair_replacement: bool,
}

impl AmbassadorSetup {
    pub(crate) fn for_definition(definition: &Value, ruleset: &str) -> Option<Self> {
        let reference = &definition["behaviorRefsByRuleset"][ruleset];
        if reference.is_null() {
            return Some(Self::default());
        }
        let behavior = builtin_rules()
            .ok()?
            .resolve_behavior(reference.as_str()?)?;
        // These behaviors have been checked against the setup reconciliation
        // hooks. Other card behavior remains delegated until reviewed.
        if !matches!(
            behavior["id"].as_str()?,
            "character.londo-mollari-gambler"
                | "character.gkar-four-cards"
                | "character.refa-home-ambassador"
                | "character.neroon-home-ambassador"
                | "character.clark-home-ambassador"
                | "character.jeffrey-sinclair"
                | "character.captain-sheridan-opening"
                | "character.captain-sheridan-combat"
        ) {
            return None;
        }
        let character = &behavior["character"];
        Some(Self {
            influence: character["startingInfluence"].as_i64(),
            unrest: character["startingUnrest"].as_i64(),
            gambler: character["roundCharacter"] == "gambler",
            home_faction: character["startingHomeFaction"] == true,
            assumes_sinclair_replacement: character["assumesSinclairReplacement"] == true,
        })
    }

    fn gambler_state(&self, ambassador: &str, generation: &Value) -> Option<Value> {
        self.gambler.then(
            || json!({"id":ambassador,"generation":generation,"cardsDrawn":0,"marksSeen":false}),
        )
    }

    fn apply(&self, seat: &mut Value, ambassador: &str, generation: &Value) {
        if let Some(influence) = self.influence {
            seat["influenceRating"] = influence.into();
        }
        if let Some(gambler) = self.gambler_state(ambassador, generation) {
            seat["roundGambler"] = gambler;
        }
        if let Some(unrest) = self.unrest {
            seat["unrest"] = unrest.into();
        }
    }

    pub(crate) fn matches_seat(&self, seat: &Value, ambassador: &str, generation: &Value) -> bool {
        self.influence
            .is_none_or(|rating| seat["influenceRating"] == rating)
            && self.unrest.is_none_or(|unrest| seat["unrest"] == unrest)
            && (!self.home_faction || seat["homeFaction"] == true)
            && (!self.gambler
                || seat.get("roundGambler") == self.gambler_state(ambassador, generation).as_ref())
    }
}

pub(crate) fn gambler_marks_seen(definition: &Value) -> bool {
    ["destiny", "doom", "conspiracy", "strife"]
        .iter()
        .any(|mark| {
            definition["printedMarks"][mark]
                .as_f64()
                .is_some_and(|amount| amount > 0.0)
        })
}

pub(crate) fn supports_basic_ambassador_behavior(definition: &Value, ruleset: &str) -> bool {
    let reference = &definition["behaviorRefsByRuleset"][ruleset];
    if reference.is_null() {
        return true;
    }
    if definition["startingAmbassador"] != true
        || definition["primaryType"] != "character"
        || !definition["subtypes"].as_array().is_some_and(Vec::is_empty)
        || !definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
    {
        return false;
    }
    let Some(traits) = definition["boldTraits"].as_array() else {
        return false;
    };
    let Some(rule) = reference
        .as_str()
        .and_then(|id| builtin_rules().ok()?.resolve_behavior(id))
    else {
        return false;
    };
    let (printed_traits, supported_fields, allowed_marks): (&str, &[&str], &[&str]) =
        match rule["id"].as_str() {
            Some("character.captain-sheridan-opening") => (
                "Human Starting Ambassador.",
                &[
                    "openingExtraCards",
                    "assumesSinclairReplacement",
                    "namedSuccessor",
                ],
                &[],
            ),
            Some("character.gkar-four-cards") => (
                "Narn Starting Ambassador. Member of the Kha'Ri.",
                &["openingExtraCards", "replacementDiscardCost"],
                &[],
            ),
            Some("character.neroon-home-ambassador") => (
                "Starting Minbari Home Faction Ambassador. Grey Council Member. Warrior Caste.",
                &["startingHomeFaction"],
                &[],
            ),
            Some("character.refa-home-ambassador") => (
                "Starting Centauri Home Faction Ambassador.",
                &["startingHomeFaction"],
                &["doom"],
            ),
            Some("character.clark-home-ambassador") => (
                "Starting Human Home Faction Ambassador. Earth Alliance Vice President.",
                &[
                    "startingHomeFaction",
                    "startingUnrest",
                    "sponsorInnerCircleMinimum",
                ],
                &["conspiracy", "doom", "shadow"],
            ),
            _ => return false,
        };
    // G'Kar's discard requirement belongs to personality replacement. Basic
    // actions on this board use the starting ambassador's printed abilities.
    traits.len() == 1
        && traits[0] == printed_traits
        && rule.as_object().is_some_and(|rule| rule.len() == 2)
        && definition["printedMarks"].as_object().is_some_and(|marks| {
            marks.iter().all(|(name, count)| {
                allowed_marks.contains(&name.as_str()) && count.as_u64().is_some()
            })
        })
        && rule["character"].as_object().is_some_and(|character| {
            character
                .keys()
                .all(|field| supported_fields.contains(&field.as_str()))
        })
}

pub(crate) fn basic_printed_delenn(definition: &Value, ruleset: &str) -> bool {
    definition["identityKey"] == "owner:348"
        && definition["primaryType"] == "character"
        && definition["startingAmbassador"] == true
        && definition["printedRace"] == "Minbari"
        && definition["behaviorRefsByRuleset"][ruleset].is_null()
        && definition["printedMarks"] == json!({"destiny": 1, "vorlon": 1})
        && definition["boldTraits"]
            == json!(["Minbari Starting Ambassador. Grey Council Member. Religious Caste."])
}

pub(crate) fn supports_basic_ambassador_rotation(definition: &Value, ruleset: &str) -> bool {
    if definition["behaviorRefsByRuleset"][ruleset].is_null() {
        return definition["printedMarks"].as_object().is_some_and(|marks| {
            marks.iter().all(|(mark, count)| {
                matches!(mark.as_str(), "shadow" | "vorlon") && count.as_u64().is_some()
            })
        }) || basic_printed_delenn(definition, ruleset);
    }
    supports_basic_ambassador_behavior(definition, ruleset)
        || crate::resident_replacement::basic_sheridan_in_hand(definition, ruleset)
}

enum OpeningError {
    Illegal(&'static str),
    Unported,
    Invalid(KernelError),
    CrusadeChoice(Value),
}

fn choice_count(value: &Value) -> Option<usize> {
    match value.as_i64().unwrap_or(0) {
        -3 => Some(0),
        0 => Some(3),
        1 => Some(4),
        _ => None,
    }
}

fn eligible<'a>(instances: &'a Map<String, Value>, actor: &str, id: &str) -> Option<&'a Value> {
    instances
        .get(id)
        .filter(|card| card["ownerSeat"] == actor && card["zone"] == "submitted")
}

fn definition<'a>(
    catalog: &'a Map<String, Value>,
    card: &Value,
) -> Result<&'a Value, OpeningError> {
    card["definitionId"]
        .as_str()
        .and_then(|id| catalog.get(id))
        .ok_or(OpeningError::Invalid(KernelError::InvalidSnapshot(
            "opening catalog",
        )))
}

pub(crate) fn crusade_trait(definition: &Value, ruleset: &str) -> Option<String> {
    let behavior = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    behavior["crusade"]["pileTrait"].as_str().map(str::to_owned)
}

pub(crate) fn has_crusade_trait(definition: &Value, ruleset: &str, keyword: &str) -> bool {
    let behavior = definition["behaviorRefsByRuleset"][ruleset]
        .as_str()
        .and_then(|reference| builtin_rules().ok()?.resolve_behavior(reference));
    // Setup has no acquired, attached or suppressed traits. The contextual
    // character roles do not generate any of the four Crusade keywords.
    [
        definition["boldTraits"].as_array(),
        definition["normalizedTraits"].as_array(),
        behavior
            .as_deref()
            .and_then(|rule| rule["character"]["inherentTraits"].as_array()),
        behavior
            .as_deref()
            .and_then(|rule| rule["enhancement"]["inherentTraits"].as_array()),
    ]
    .into_iter()
    .flatten()
    .flatten()
    .any(|trait_name| {
        trait_name
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(keyword))
    })
}

fn plan_crusade<'a>(
    actor: &str,
    seat: &Value,
    args: &'a Value,
    opening: (&str, &[&str]),
    instances: &Map<String, Value>,
    catalog: &Map<String, Value>,
    ruleset: &str,
) -> Result<Option<Crusade<'a>>, OpeningError> {
    use OpeningError::{Illegal, Unported};
    if args["crusadeId"].is_null() || args["crusadeId"] == "" {
        return Ok(None);
    }
    let host = args["crusadeId"].as_str().ok_or(Unported)?;
    let card = eligible(instances, actor, host)
        .ok_or(Illegal("Choose A Crusade from the submitted deck."))?;
    let keyword = crusade_trait(definition(catalog, card)?, ruleset)
        .ok_or(Illegal("That card is not a Crusade setup enhancement."))?;
    let (ambassador, hand) = opening;
    if host == ambassador || hand.contains(&host) {
        return Err(Illegal(
            "A Crusade is not one of the three opening-hand cards (D04).",
        ));
    }
    if !matches!(
        keyword.as_str(),
        "Crusade" | "Legacy" | "Explorer" | "Corporate"
    ) {
        return Err(Unported);
    }
    let mut candidates = Vec::new();
    let mut pool: usize = 0;
    for (id, card) in instances
        .iter()
        .filter(|(_, card)| card["ownerSeat"] == actor && card["zone"] == "submitted")
    {
        if id == host {
            continue;
        }
        let def = definition(catalog, card)?;
        if crusade_trait(def, ruleset).is_some() {
            return Err(Illegal(
                "A faction can include only one A Crusade setup enhancement.",
            ));
        }
        if id == ambassador || hand.contains(&id.as_str()) {
            continue;
        }
        pool += 1;
        if has_crusade_trait(def, ruleset, &keyword) {
            candidates.push((id.as_str(), &def["name"]));
        }
    }
    const MIN_PILE: &str =
        "Crusade pile must contain at least 20 eligible cards after extraction (D04).";
    const MIN_DECK: &str =
        "After Crusade extraction, at least 70 cards must remain in the draw deck (D04).";
    let maximum = candidates.len().min(pool.saturating_sub(70));
    if candidates.len() < 20 {
        return Err(Illegal(MIN_PILE));
    }
    if maximum < 20 {
        return Err(Illegal(MIN_DECK));
    }
    let Some(chosen) = args.get("pileIds") else {
        let name = seat["displayName"].as_str().unwrap_or(actor);
        let mut resume = json!({
            "flow":"crusade-pile",
            "ambassadorId":ambassador,
            "otherIds":args["otherIds"].as_array().map(Vec::as_slice).unwrap_or_default(),
            "crusadeId":host,
        });
        if seat["race"] == "Non-Aligned" {
            resume["secondaryAmbassadorId"] = args["secondaryAmbassadorId"].clone();
        }
        resume["trait"] = keyword.as_str().into();
        resume["questionSourceId"] = host.into();
        resume["questionSourceIdentity"] = json!({
            "id":host,"definitionId":card["definitionId"],"ownerSeat":actor,
            "controllerSeat":card["controllerSeat"],"zone":"submitted","public":false,"knownTo":[],
        });
        let options: Vec<_> = candidates
            .iter()
            .map(|(id, name)| json!({"id":id,"label":name}))
            .collect();
        return Err(OpeningError::CrusadeChoice(json!({
            "questionSourceId":host,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"chooser",
            "prompt":format!("Choose {keyword} cards for your Crusade pile. Keep at least 20 in the pile and at least 70 in your deck."),
            "publicPrompt":format!("{name} is choosing a Crusade pile."),
            "options":options,"min":20,"max":maximum,"resume":resume,
        })));
    };
    let chosen = chosen
        .as_array()
        .ok_or(Illegal("Choose each Crusade pile card once."))?;
    let mut unique = HashSet::new();
    let mut pile = Vec::with_capacity(chosen.len());
    for id in chosen {
        let id = id
            .as_str()
            .filter(|id| unique.insert(*id))
            .ok_or(Illegal("Choose each Crusade pile card once."))?;
        pile.push(id);
    }
    let eligible_ids: HashSet<_> = candidates.into_iter().map(|(id, _)| id).collect();
    if pile.iter().any(|id| !eligible_ids.contains(id)) {
        return Err(Illegal(
            "Crusade pile cards must have the matching boldface keyword.",
        ));
    }
    if pile.len() < 20 {
        return Err(Illegal(MIN_PILE));
    }
    if pile.len() > maximum {
        return Err(Illegal(MIN_DECK));
    }
    Ok(Some(Crusade { host, pile }))
}

fn plan<'a>(
    actor: &str,
    seat: &Value,
    args: &'a Value,
    instances: &Map<String, Value>,
    catalog: &Map<String, Value>,
    ruleset: &str,
    sinclair_assumed_replaced: bool,
) -> Result<Opening<'a>, OpeningError> {
    use OpeningError::{Illegal, Unported};
    let rules = builtin_rules().map_err(OpeningError::Invalid)?;
    let behavior = |definition: &Value| {
        definition["behaviorRefsByRuleset"][ruleset]
            .as_str()
            .and_then(|id| rules.resolve_behavior(id))
    };
    let ambassador = args["ambassadorId"].as_str().unwrap_or("");
    let card = eligible(instances, actor, ambassador)
        .ok_or(Illegal("Choose a starting ambassador from the deck."))?;
    let ambassador_definition = definition(catalog, card)?;
    let ambassador_rules = behavior(ambassador_definition);
    if sinclair_assumed_replaced && ambassador_definition["name"] == SINCLAIR_NAME {
        return Err(Illegal(
            "Captain Sheridan treats Jeffrey Sinclair as already replaced.",
        ));
    }
    if ambassador_rules
        .as_deref()
        .is_some_and(|rules| rules["character"]["assumesSinclairReplacement"] == true)
    {
        for card in instances
            .values()
            .filter(|card| card["zone"] == "innerCircle")
        {
            if definition(catalog, card)?["name"] == SINCLAIR_NAME {
                return Err(Illegal(
                    "Captain Sheridan treats Jeffrey Sinclair as already replaced.",
                ));
            }
        }
    }
    if ambassador_definition["startingAmbassador"] != true
        || ambassador_definition["printedRace"] != seat["race"]
    {
        return Err(Illegal(
            "That card is not this faction's starting ambassador.",
        ));
    }
    let character = ambassador_rules
        .as_deref()
        .map(|rules| &rules["character"])
        .unwrap_or(&Value::Null);
    if character["startingHomeFaction"] == true && seat["homeFaction"] != true {
        return Err(Illegal("That starting ambassador requires a Home Faction."));
    }
    let count = choice_count(&character["openingExtraCards"]).ok_or(Unported)?;
    let others = match &args["otherIds"] {
        Value::Null => &[][..],
        Value::Array(values) => values.as_slice(),
        _ => return Err(Unported),
    };
    if others.len() != count {
        return Err(Illegal(match count {
            0 => "This ambassador has no other opening cards.",
            3 => "Choose three opening cards besides the ambassador.",
            _ => "Choose four opening cards besides the ambassador.",
        }));
    }
    let mut unique = HashSet::new();
    let mut hand = Vec::new();
    for other in others {
        let Some(other) = other.as_str() else {
            return Err(Unported);
        };
        if !unique.insert(other) {
            return Err(Illegal(if count == 3 {
                "Choose three different physical opening cards."
            } else {
                "Choose four different physical opening cards."
            }));
        }
        hand.push(other);
    }
    let mut types = HashSet::new();
    for &id in &hand {
        let card = eligible(instances, actor, id)
            .filter(|_| id != ambassador)
            .ok_or(Illegal("Opening cards must come from the remaining deck."))?;
        let def = definition(catalog, card)?;
        if let Some(rule) = behavior(def) {
            if rule["event"]["forbidOpening"] == true
                || rule["character"]["characterPolicy"] == "sprach"
            {
                return Err(Illegal(
                    "That card cannot be selected for the starting hand.",
                ));
            }
            if rule["contingency"]["openingTypeExempt"] == true {
                continue;
            }
        }
        if !types.insert(def["primaryType"].as_str()) {
            return Err(Illegal(if count == 3 {
                "The three opening cards need distinct primary types."
            } else {
                "The four opening cards need distinct primary types."
            }));
        }
    }
    if seat["race"] == "Non-Aligned" {
        let secondary = args["secondaryAmbassadorId"].as_str().unwrap_or("");
        let card = instances
            .get(secondary)
            .filter(|card| card["ownerSeat"] == actor)
            .ok_or(Illegal("Choose a secondary species ambassador."))?;
        let def = definition(catalog, card)?;
        // R2:p81:e4: the second starting ambassador may share the first one's species, but not be the same card.
        if def["startingAmbassador"] != true || secondary == ambassador {
            return Err(Illegal(
                "The secondary ambassador must be another starting ambassador.",
            ));
        }
        if secondary != ambassador && !hand.contains(&secondary) {
            hand.push(secondary);
        }
    }

    let crusade = plan_crusade(
        actor,
        seat,
        args,
        (ambassador, &hand),
        instances,
        catalog,
        ruleset,
    )?;
    Ok(Opening {
        ambassador,
        hand,
        setup: AmbassadorSetup::for_definition(ambassador_definition, ruleset).ok_or(Unported)?,
        crusade,
    })
}

impl ResidentMatch {
    pub(crate) fn note_retired_gambler_draw(&mut self, actor: &str, card: &str) {
        let Some(seat) = self.snapshot["factions"].as_array().and_then(|seats| {
            seats
                .iter()
                .position(|seat| seat["seatId"] == actor && seat["roundGambler"].is_object())
        }) else {
            return;
        };
        let marked = self.snapshot["instances"][card]["definitionId"]
            .as_str()
            .and_then(|id| self.event_catalog.as_deref()?.get(id))
            .is_some_and(gambler_marks_seen);
        let gambler = &mut self.snapshot["factions"][seat]["roundGambler"];
        let count = gambler["cardsDrawn"]
            .as_u64()
            .expect("validated Gambler draw count");
        gambler["cardsDrawn"] = (count + 1).into();
        if marked {
            gambler["marksSeen"] = true.into();
        }
    }

    /// The host attests that the installed lookup contains the complete
    /// TypeScript catalog in its insertion order, so catalog-wide rules can run.
    pub fn with_complete_catalog(mut self) -> Result<Self, KernelError> {
        let catalog = self
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("complete catalog"))?;
        let mut keys = Vec::new();
        let mut unique = HashSet::new();
        for definition in catalog
            .values()
            .filter(|definition| definition["name"] == SINCLAIR_NAME)
        {
            let key = definition["identityKey"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("Sinclair identity key"))?;
            if unique.insert(key) {
                keys.push(key.to_owned());
            }
        }
        self.sinclair_identity_keys = Some(keys);
        Ok(self)
    }

    pub(crate) fn select_opening(
        &mut self,
        actor: &str,
        id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object() || !self.supports_openings() {
            return Ok(Admission::NeedsGameplay);
        }
        if !self.snapshot["pending"].is_null() {
            return Ok(self.reject_opening(id, "Finish the Crusade pile choice first."));
        }
        self.run_opening(actor, id, args, None)
    }

    pub(crate) fn supports_openings(&self) -> bool {
        self.snapshot["configFrozen"] == false && self.supports_setup_board(SetupBoard::Openings)
    }

    fn run_opening(
        &mut self,
        actor: &str,
        id: &str,
        args: &Value,
        answer: Option<&Value>,
    ) -> Result<Admission, KernelError> {
        let factions = self.snapshot["factions"]
            .as_array()
            .expect("checked setup factions");
        let Some(seat_index) = factions.iter().position(|seat| seat["seatId"] == actor) else {
            return Ok(Admission::NeedsGameplay);
        };
        if self.snapshot["decksSubmitted"][actor] != true {
            return Ok(self.reject_opening(id, "Submit a deck first."));
        }
        let Some(catalog) = &self.event_catalog else {
            return Ok(Admission::NeedsGameplay);
        };
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("manifest.rulesetId"))?;
        let instances = self.snapshot["instances"]
            .as_object()
            .expect("checked setup instances");
        let mut opening = match plan(
            actor,
            &factions[seat_index],
            args,
            instances,
            catalog,
            ruleset,
            self.snapshot["sinclairAssumedReplaced"] == true,
        ) {
            Ok(opening) => opening,
            Err(OpeningError::Illegal(message)) => return Ok(self.reject_opening(id, message)),
            Err(OpeningError::Unported) => return Ok(Admission::NeedsGameplay),
            Err(OpeningError::Invalid(error)) => return Err(error),
            Err(OpeningError::CrusadeChoice(prompt)) => {
                return self.prompt_crusade(actor, id, args, prompt);
            }
        };
        let another_unopened_seat = factions.iter().any(|seat| {
            seat["seatId"].as_str().is_some_and(|seat| {
                seat != actor && self.snapshot["openingsSelected"][seat] != true
            })
        });
        let banned_identities = if opening.setup.assumes_sinclair_replacement {
            let Some(keys) = &self.sinclair_identity_keys else {
                return Ok(Admission::NeedsGameplay);
            };
            Some(json!(keys))
        } else {
            None
        };
        let mut rest: Vec<_> = instances
            .iter()
            .filter(|(id, card)| {
                card["ownerSeat"] == actor
                    && card["zone"] == "submitted"
                    && id.as_str() != opening.ambassador
                    && !opening.hand.contains(&id.as_str())
                    && !opening.crusade.as_ref().is_some_and(|crusade| {
                        id.as_str() == crusade.host || crusade.pile.contains(&id.as_str())
                    })
            })
            .map(|(id, _)| id.clone())
            .collect();
        let mut serial = self.snapshot["nextSerial"]
            .as_u64()
            .expect("checked serial");
        let new_keys = rest.len()
            + opening
                .crusade
                .as_ref()
                .map_or(0, |crusade| crusade.pile.len());
        if serial
            .checked_add(new_keys as u64)
            .is_none_or(|next| next > MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let rng = self.snapshot["randomState"]
            .as_u64()
            .and_then(|word| u32::try_from(word).ok())
            .ok_or(KernelError::InvalidSnapshot("randomState"))?;
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let name = factions[seat_index]["displayName"]
            .as_str()
            .unwrap_or(actor);
        let message = if opening.crusade.is_some() {
            format!("{name} selected an opening with a Crusade pile.")
        } else {
            format!("{name} selected an opening.")
        };
        let mut random = if rest.len() < 2 && another_unopened_seat {
            None
        } else {
            let Some(mut random) = MatchRandom::new(rng, &self.snapshot["privateRandom"]) else {
                return Ok(self.reject_opening(id, "Invalid private random state."));
            };
            if let Some(crusade) = &mut opening.crusade {
                if random
                    .shuffle(&mut crusade.pile, &format!("crusade-pile:{actor}"))
                    .is_none()
                {
                    return Ok(self.reject_opening(id, "Invalid private random state."));
                }
            }
            if random
                .shuffle(&mut rest, &format!("shuffle:{actor}"))
                .is_none()
            {
                return Ok(self.reject_opening(id, "Invalid private random state."));
            }
            Some(random)
        };
        let first_conflict = if another_unopened_seat {
            None
        } else {
            let start = self.plan_first_conflict(
                actor,
                &opening,
                random.as_mut().expect("prepared initiative RNG"),
                (sequence, serial + new_keys as u64),
            )?;
            match start {
                crate::resident_turn_one::StartPlan::Unsupported => {
                    return Ok(Admission::NeedsGameplay);
                }
                crate::resident_turn_one::StartPlan::InvalidRandom => {
                    return Ok(self.reject_opening(id, "Invalid private random state."));
                }
                crate::resident_turn_one::StartPlan::Ready(start) => Some(start),
            }
        };

        let backup = first_conflict
            .as_ref()
            .filter(|start| start.starts_with_forced_pass())
            .map(|_| self.snapshot.clone());
        self.reconcile_empty_setup()?;
        self.snapshot["currentArgs"] = answer.unwrap_or(args).clone();
        if answer.is_some() {
            self.snapshot["pending"] = Value::Null;
        }
        self.snapshot["instances"][opening.ambassador]["zone"] = "innerCircle".into();
        self.snapshot["instances"][opening.ambassador]["faceDown"] = false.into();
        let generation = self.snapshot["instances"][opening.ambassador]["entryGeneration"].clone();
        self.snapshot["factions"][seat_index]["ambassadorInstanceId"] = opening.ambassador.into();
        if let Some(banned_identities) = banned_identities {
            self.snapshot["sheridanSucceededSinclair"] = true.into();
            self.snapshot["sinclairAssumedReplaced"] = true.into();
            self.snapshot["bannedIdentityKeys"] = banned_identities;
        }
        opening.setup.apply(
            &mut self.snapshot["factions"][seat_index],
            opening.ambassador,
            &generation,
        );
        for id in opening.hand {
            self.snapshot["instances"][id]["zone"] = "hand".into();
            self.snapshot["instances"][id]["faceDown"] = true.into();
        }
        if let Some(random) = random {
            random.commit(&mut self.snapshot)?;
        }
        if let Some(crusade) = opening.crusade {
            self.snapshot["instances"][crusade.host]["zone"] = "support".into();
            self.snapshot["crusadeHostId"][actor] = crusade.host.into();
            self.snapshot["crusadeOrder"][actor] = json!(crusade.pile);
            for id in crusade.pile {
                let card = &mut self.snapshot["instances"][id];
                card["zone"] = "crusade".into();
                card["faceDown"] = true.into();
                card["secretKey"] = format!("crusade-{serial}").into();
                serial += 1;
            }
        }
        self.snapshot["deckOrder"][actor] = json!(rest);
        for id in rest {
            let card = &mut self.snapshot["instances"][&id];
            card["zone"] = "deck".into();
            card["faceDown"] = true.into();
            card["secretKey"] = format!("secret-{serial}").into();
            serial += 1;
        }
        self.snapshot["nextSerial"] = serial.into();
        self.snapshot["openingsSelected"][actor] = true.into();
        self.append_public_event(actor, message, sequence);
        if let Some(first_conflict) = first_conflict {
            self.begin_first_conflict(actor, first_conflict);
        }
        self.complete_basic_action(actor, id, version, backup)
    }

    fn prompt_crusade(
        &mut self,
        actor: &str,
        id: &str,
        args: &Value,
        mut prompt: Value,
    ) -> Result<Admission, KernelError> {
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .expect("checked setup serial");
        let next = serial
            .checked_add(1)
            .filter(|next| *next <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        let version = self.next_version()?;
        prompt["decisionId"] = format!("dec-{sequence}-{serial}").into();
        self.reconcile_empty_setup()?;
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["nextSerial"] = next.into();
        self.snapshot["pending"] = prompt;
        self.snapshot["activeSeat"] = actor.into();
        Ok(self.complete_success(id, version))
    }

    pub(crate) fn submit_crusade_choice(
        &mut self,
        actor: &str,
        id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object()
            || self.snapshot["pending"]["resume"]["flow"] != "crusade-pile"
            || !self.supports_openings()
        {
            return Ok(Admission::NeedsGameplay);
        }
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_opening(id, "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Ok(self.reject_command(
                id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let Some(mut opening) = self.crusade_choice_opening(actor, pending) else {
            return Ok(Admission::NeedsGameplay);
        };
        let options = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(ids) => ids.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let min = pending["min"].as_u64().expect("validated Crusade minimum");
        let max = pending["max"].as_u64().expect("validated Crusade maximum");
        if !(min..=max).contains(&(options.len() as u64)) {
            return Ok(self.reject_opening(id, "Choose a legal number of options."));
        }
        let allowed = pending["options"]
            .as_array()
            .expect("validated Crusade options");
        if options
            .iter()
            .any(|id| !allowed.iter().any(|option| &option["id"] == id))
        {
            return Ok(self.reject_command(id, "hidden-reject", "That is not a legal choice."));
        }
        opening["pileIds"] = json!(options);
        self.run_opening(actor, id, &opening, Some(args))
    }

    fn crusade_choice_opening(&self, actor: &str, pending: &Value) -> Option<Value> {
        let resume = &pending["resume"];
        let mut args = json!({
            "ambassadorId":resume["ambassadorId"],"otherIds":resume["otherIds"],"crusadeId":resume["crusadeId"],
        });
        if let Some(secondary) = resume.get("secondaryAmbassadorId") {
            args["secondaryAmbassadorId"] = secondary.clone();
        }
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        if self.snapshot["decksSubmitted"][actor] != true {
            return None;
        }
        let result = plan(
            actor,
            seat,
            &args,
            self.snapshot["instances"].as_object()?,
            self.event_catalog.as_deref()?,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
            self.snapshot["sinclairAssumedReplaced"] == true,
        );
        let Err(OpeningError::CrusadeChoice(mut expected)) = result else {
            return None;
        };
        expected["decisionId"] = pending["decisionId"].clone();
        (expected == *pending).then_some(args)
    }

    fn reject_opening(&mut self, id: &str, message: &str) -> Admission {
        self.reject_command(id, "illegal", message)
    }

    pub(crate) fn reject_command(&mut self, id: &str, code: &str, message: &str) -> Admission {
        let result = json!({
            "ok":false,"commandId":id,"version":self.version,
            "error":{"code":code,"message":message},"events":[],
        });
        self.record_receipt(id, result)
    }
}
