//! Portable card behavior catalog. Operation execution belongs to the rules engine.

use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, error::Error, fmt};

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
            let index = by_id
                .get(target)
                .copied()
                .filter(|&index| data.behaviors[index]["id"] == target.as_str());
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
    pub fn behavior(&self, id: &str) -> Option<&Value> {
        self.by_id.get(id).map(|&index| &self.data.behaviors[index])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_the_shared_typescript_pack() {
        let pack = CardRulePack::builtin().unwrap();
        assert!(!pack.behaviors().is_empty());
        for entry in pack.behaviors() {
            assert!(std::ptr::eq(
                pack.behavior(entry["id"].as_str().unwrap()).unwrap(),
                entry
            ));
        }
        for (alias, id) in &pack.data.aliases {
            assert!(std::ptr::eq(
                pack.behavior(alias).unwrap(),
                pack.behavior(id).unwrap()
            ));
        }
        assert!(!pack.search_lists().direct_military_leadership.is_empty());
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
