//! Portable card behavior catalog. Operation execution belongs to the rules engine.

use crate::field;
use serde::Deserialize;
use serde_json::Value;
use std::{borrow::Cow, collections::HashMap, error::Error, fmt};

#[derive(Debug)]
pub struct InvalidCardRules(String);

impl fmt::Display for InvalidCardRules {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl Error for InvalidCardRules {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CardSearchLists {
    pub direct_military_leadership: Vec<String>,
    pub character_ability_increase: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WirePack {
    schema_version: u32,
    aliases: HashMap<String, String>,
    original_host_damage_printings: Vec<String>,
    search: CardSearchLists,
    behaviors: Vec<Value>,
}

pub struct CardRulePack {
    data: WirePack,
    by_id: HashMap<String, usize>,
}

impl CardRulePack {
    /// Load the same pack used by the TypeScript build. Keep ordered payloads
    /// intact so rule-specific Rust interpreters can adopt them incrementally.
    pub fn builtin() -> Result<Self, InvalidCardRules> {
        Self::from_json(include_str!(
            "../../../packages/card-behaviors/src/card-rules.v1.json"
        ))
    }

    /// The built-in pack, parsed once per process: every reader shares this copy.
    pub fn shared() -> Result<&'static Self, &'static InvalidCardRules> {
        static PACK: std::sync::OnceLock<Result<CardRulePack, InvalidCardRules>> = std::sync::OnceLock::new();
        PACK.get_or_init(Self::builtin).as_ref()
    }

    pub fn from_json(json: &str) -> Result<Self, InvalidCardRules> {
        let data: WirePack =
            serde_json::from_str(json).map_err(|error| InvalidCardRules(error.to_string()))?;
        if data.schema_version != 1 {
            return Err(InvalidCardRules(format!(
                "unsupported card rules schema {}",
                data.schema_version
            )));
        }
        let mut by_id = HashMap::with_capacity(data.behaviors.len() + data.aliases.len());
        for (index, entry) in data.behaviors.iter().enumerate() {
            let id = entry["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .ok_or_else(|| {
                    InvalidCardRules(format!("invalid card behavior ID at index {index}"))
                })?;
            if by_id.insert(id.to_owned(), index).is_some() {
                return Err(InvalidCardRules(format!(
                    "duplicate card behavior ID: {id}"
                )));
            }
        }
        for (alias, target) in &data.aliases {
            // Check the target in the canonical list even if another alias has
            // already been indexed, so alias chains are never accepted.
            let index = by_id.get(target).copied().filter(|&index| {
                data.behaviors
                    .get(index)
                    .is_some_and(|behavior| field(behavior, "id") == target.as_str())
            });
            let Some(index) = index else {
                return Err(InvalidCardRules(format!(
                    "invalid card behavior alias target: {alias}"
                )));
            };
            if alias.is_empty() || by_id.insert(alias.to_owned(), index).is_some() {
                return Err(InvalidCardRules(format!(
                    "invalid or conflicting card behavior alias: {alias}"
                )));
            }
        }
        Ok(Self { data, by_id })
    }

    pub fn behaviors(&self) -> &[Value] {
        &self.data.behaviors
    }
    pub fn original_host_damage_printings(&self) -> &[String] {
        &self.data.original_host_damage_printings
    }
    pub fn search_lists(&self) -> &CardSearchLists {
        &self.data.search
    }
    fn behavior(&self, id: &str) -> Option<&Value> {
        self.by_id
            .get(id)
            .and_then(|&index| self.data.behaviors.get(index))
    }

    /// Resolve the persisted behavior reference using the shared TypeScript registry semantics.
    pub fn resolve_behavior(&self, id: &str) -> Option<Cow<'_, Value>> {
        if let Some(specification) = id.strip_prefix("copied-text:") {
            let specification: Value = serde_json::from_str(specification).ok()?;
            let donor = self.resolve_behavior(field(&specification, "donor").as_str()?)?;
            if !field(&donor, "character").is_object() {
                return Some(donor);
            }
            let original = field(&specification, "original")
                .as_str()
                .and_then(|id| self.resolve_behavior(id));
            let mut donor = donor.into_owned();
            let character = donor.get_mut("character")?.as_object_mut()?;
            for key in [
                "inherentTraits",
                "personalityGroup",
                "personalityNames",
                "drakhAmbassador",
            ] {
                if let Some(value) = original
                    .as_ref()
                    .and_then(|original| original["character"].get(key))
                {
                    character.insert(key.into(), value.clone());
                } else {
                    character.shift_remove(key);
                }
            }
            if field(&specification, "namedRotation") == true {
                if character
                    .get("activated")
                    .is_some_and(|action| action["rotate"] == true)
                {
                    character.shift_remove("activated");
                }
                if let Some(choices) = character
                    .get_mut("activatedChoices")
                    .and_then(Value::as_array_mut)
                {
                    choices.retain(|action| action["rotate"] != true);
                }
                character.shift_remove("additionalConflictSource");
            }
            return Some(Cow::Owned(donor));
        }
        if let Some((base, digits)) = id.split_once("@cost=")
            && is_generic_event_behavior(base)
            && decimal(digits)
        {
            let cost = digits
                .parse::<u64>()
                .ok()
                .filter(|cost| *cost <= crate::MAX_SAFE_INTEGER)?;
            let mut behavior = self.behavior(base)?.clone();
            behavior
                .get_mut("event")?
                .as_object_mut()?
                .insert("influenceCost".into(), cost.into());
            return Some(Cow::Owned(behavior));
        }
        self.behavior(id).map(Cow::Borrowed)
    }
}

#[cfg(feature = "resident")]
/// Borrow canonical sections and move sections out of dynamically resolved documents.
pub(crate) fn take_rule_field<'a>(rule: Cow<'a, Value>, field: &str) -> Option<Cow<'a, Value>> {
    match rule {
        Cow::Borrowed(document) => document.get(field).map(Cow::Borrowed),
        Cow::Owned(mut document) => document
            .as_object_mut()?
            .shift_remove(field)
            .map(Cow::Owned),
    }
}

fn decimal(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_generic_event_behavior(id: &str) -> bool {
    let Some(name) = id.strip_prefix("event.") else {
        return false;
    };
    if let Some((kind, amount)) = name.split_once('-')
        && matches!(kind, "draw" | "damage" | "gain" | "lose" | "transfer")
    {
        return decimal(amount);
    }
    if let Some(spec) = name.strip_prefix("temp-") {
        let mut parts = spec.split('-');
        return matches!(parts.next(), Some("dip" | "int" | "lead" | "psi"))
            && matches!(parts.next(), Some("1" | "2"))
            && (parts.next().is_none_or(|part| {
                part == "per" && matches!(parts.next(), Some("destiny" | "conspiracy" | "doom"))
            }))
            && parts.next().is_none();
    }
    if let Some(spec) = name.strip_prefix("perm-") {
        return spec.split_once('-').is_some_and(|(ability, amount)| {
            matches!(ability, "dip" | "int" | "lead") && matches!(amount, "1" | "2")
        });
    }
    matches!(
        name,
        "mark-conspiracy"
            | "mark-destiny"
            | "mark-doom"
            | "mark-strife"
            | "mark-shadow"
            | "mark-vorlon"
            | "shadow-inf-1"
            | "vorlon-inf-1"
            | "power-plus-1"
            | "power-minus-1"
            | "unrest-plus-1"
            | "boost-diplomacy"
            | "boost-psi"
            | "half-damage-attack-fleet"
            | "half-damage-diplomacy"
            | "half-damage-intrigue"
            | "cannot-be-attacked-fleet"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_the_shared_typescript_pack() -> Result<(), InvalidCardRules> {
        let pack = CardRulePack::builtin()?;
        assert!(!pack.behaviors().is_empty());
        for entry in pack.behaviors() {
            let id = entry["id"]
                .as_str()
                .ok_or_else(|| InvalidCardRules(format!("Behavior has no string ID: {entry}")))?;
            let indexed = pack.behavior(id).ok_or_else(|| {
                InvalidCardRules(format!("Behavior is missing from the index: {id}"))
            })?;
            assert!(std::ptr::eq(indexed, entry));
        }
        for (alias, id) in &pack.data.aliases {
            let alias_entry = pack
                .behavior(alias)
                .ok_or_else(|| InvalidCardRules(format!("Behavior alias is missing: {alias}")))?;
            let target = pack
                .behavior(id)
                .ok_or_else(|| InvalidCardRules(format!("Alias target is missing: {id}")))?;
            assert!(std::ptr::eq(alias_entry, target));
        }
        assert!(!pack.search_lists().direct_military_leadership.is_empty());
        Ok(())
    }

    #[test]
    fn resolves_priced_and_copied_behavior_references() -> Result<(), InvalidCardRules> {
        let pack = CardRulePack::builtin()?;
        let priced = pack
            .resolve_behavior("event.gain-2@cost=004")
            .ok_or_else(|| InvalidCardRules("priced event missing".into()))?;
        assert_eq!(priced["id"], "event.gain-2");
        assert_eq!(priced["event"]["influenceCost"], 4);
        assert_eq!(priced["event"]["ops"][0]["amount"], 2);
        assert_eq!(
            pack.behavior("event.gain-2")
                .map(|rule| &rule["event"]["influenceCost"]),
            Some(&Value::from(0))
        );
        for unsupported in [
            "event.gain-2@cost=-1",
            "event.gain-one@cost=4",
            "event.gain-2@cost=9007199254740992",
            "event.gain-2@cost=4x",
        ] {
            assert!(
                pack.resolve_behavior(unsupported).is_none(),
                "{unsupported}"
            );
        }

        let sample = serde_json::json!({
            "schemaVersion":1, "originalHostDamagePrintings":[],
            "search":{"directMilitaryLeadership":[],"characterAbilityIncrease":[]},
            "aliases":{},
            "behaviors":[
                {"id":"donor","character":{"activated":{"rotate":true},"activatedChoices":[{"rotate":true},{"rotate":false}],
                    "additionalConflictSource":{"kind":"donor"},"inherentTraits":["donor"],"personalityNames":["donor"]}},
                {"id":"original","character":{"inherentTraits":["original"],"drakhAmbassador":true}}
            ]
        });
        let sample = CardRulePack::from_json(&sample.to_string())?;
        let copied = sample
            .resolve_behavior(
                r#"copied-text:{"donor":"donor","original":"original","namedRotation":true}"#,
            )
            .ok_or_else(|| InvalidCardRules("copied character missing".into()))?;
        assert_eq!(
            copied["character"]["inherentTraits"],
            serde_json::json!(["original"])
        );
        assert_eq!(copied["character"]["drakhAmbassador"], true);
        for removed in ["activated", "additionalConflictSource", "personalityNames"] {
            assert!(copied["character"].get(removed).is_none(), "{removed}");
        }
        assert_eq!(
            copied["character"]["activatedChoices"],
            serde_json::json!([{"rotate":false}])
        );
        assert_eq!(
            sample
                .behavior("donor")
                .map(|rule| &rule["character"]["activated"]["rotate"]),
            Some(&Value::Bool(true))
        );
        assert!(sample.resolve_behavior("copied-text:{bad}").is_none());
        Ok(())
    }

    #[test]
    fn rejects_ambiguous_catalogs() {
        let sample = serde_json::json!({
            "schemaVersion":1, "originalHostDamagePrintings":[],
            "search":{"directMilitaryLeadership":[],"characterAbilityIncrease":[]},
            "aliases":{"old":"known"}, "behaviors":[{"id":"known"}]
        });
        assert!(CardRulePack::from_json(&sample.to_string()).is_ok());
        for (field, bad) in [
            ("schemaVersion", serde_json::json!(2)),
            (
                "behaviors",
                serde_json::json!([{"id":"known"},{"id":"known"}]),
            ),
            ("aliases", serde_json::json!({"old":"known","older":"old"})),
        ] {
            let mut input = sample.clone();
            input[field] = bad;
            assert!(CardRulePack::from_json(&input.to_string()).is_err());
        }
    }
}
