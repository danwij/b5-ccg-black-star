use crate::card_rules::{CardRulePack, InvalidCardRules};
use crate::{KernelError, MAX_SAFE_INTEGER, field};
use serde_json::{Map, Value};
use std::{collections::HashMap, sync::OnceLock};

static RULES: OnceLock<Result<CardRulePack, InvalidCardRules>> = OnceLock::new();

pub(crate) fn builtin_rules() -> Result<&'static CardRulePack, KernelError> {
    RULES
        .get_or_init(CardRulePack::builtin)
        .as_ref()
        .map_err(|_| KernelError::InvalidSnapshot("card rules pack"))
}

pub(crate) struct DeckEntry<'a> {
    pub definition_id: &'a str,
    pub count: u64,
}

pub(crate) struct Deck<'a> {
    pub race: &'a str,
    pub entries: Vec<DeckEntry<'a>>,
    pub total: u64,
}

pub(crate) enum DeckValidationError {
    Illegal(String),
    Data(KernelError),
}

fn illegal(message: &str) -> DeckValidationError {
    DeckValidationError::Illegal(message.into())
}

fn invalid(field: &'static str) -> DeckValidationError {
    DeckValidationError::Data(KernelError::InvalidSnapshot(field))
}

fn positive_safe_count(value: &Value) -> Option<u64> {
    value
        .as_f64()
        .filter(|n| *n > 0.0 && *n <= MAX_SAFE_INTEGER as f64 && n.fract() == 0.0)
        .map(|n| {
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a positive safe integer, so exact in u64"
            )]
            let count = n as u64;
            count
        })
}

pub(crate) fn validate_deck<'a>(
    input: &'a Value,
    seat_race: &str,
    ruleset: &str,
    minimum: u64,
    catalog: &Map<String, Value>,
) -> Result<Deck<'a>, DeckValidationError> {
    let (Some(race), Some(cards)) = (input["factionRace"].as_str(), input["cards"].as_array())
    else {
        return Err(illegal("Choose a valid deck."));
    };
    let entries = cards
        .iter()
        .map(|entry| {
            let (Some(definition_id), Some(count)) = (
                entry["definitionId"].as_str(),
                positive_safe_count(&entry["count"]),
            ) else {
                return Err(illegal(
                    "Each deck entry needs a card and a positive whole-number count.",
                ));
            };
            Ok(DeckEntry {
                definition_id,
                count,
            })
        })
        .collect::<Result<Vec<_>, _>>()?;

    if race != seat_race {
        return Err(illegal("The deck race does not match the seat."));
    }
    let rules = builtin_rules().map_err(DeckValidationError::Data)?;
    let mut total = 0;
    let mut counts = HashMap::new();
    let mut crusade_copies = 0;
    let mut ambassador_count = 0;
    for entry in &entries {
        let definition = catalog
            .get(entry.definition_id)
            .ok_or_else(|| illegal("The deck contains an unknown card."))?;
        if field(field(definition, "coverageByRuleset"), ruleset) != "enabled" {
            let name = definition["name"]
                .as_str()
                .ok_or_else(|| invalid("catalog.name"))?;
            return Err(illegal(&format!("{name} is not enabled for this ruleset.")));
        }
        let identity = definition["identityKey"]
            .as_str()
            .ok_or_else(|| invalid("catalog.identityKey"))?;
        // Each summand is a safe integer. A sum of two safe integers fits u64.
        let copies = counts.entry(identity).or_insert(0);
        total += entry.count;
        *copies += entry.count;
        if total > MAX_SAFE_INTEGER || *copies > MAX_SAFE_INTEGER {
            return Err(illegal("The deck card count is too large."));
        }
        if field(field(definition, "behaviorRefsByRuleset"), ruleset)
            .as_str()
            .and_then(|id| rules.resolve_behavior(id))
            .is_some_and(|behavior| field(&behavior, "crusade").is_object())
        {
            crusade_copies += entry.count;
        }
        if definition["startingAmbassador"] == true {
            ambassador_count += entry.count;
        }
    }
    if total < minimum {
        return Err(illegal(&format!(
            "Original constructed requires at least {minimum} cards."
        )));
    }
    if counts.values().any(|&count| count > 3) {
        return Err(illegal(
            "A deck can include at most three copies of a card identity.",
        ));
    }
    if crusade_copies > 1 {
        return Err(illegal(
            "A faction can include only one A Crusade setup enhancement.",
        ));
    }
    if seat_race == "Non-Aligned" {
        if ambassador_count < 2 {
            return Err(illegal("Non-Aligned needs two species ambassadors."));
        }
    } else if ambassador_count != 1 {
        return Err(illegal("The deck needs one legal starting ambassador."));
    }
    Ok(Deck {
        race,
        entries,
        total,
    })
}
