//! Content the engine reads: the match's card catalog and the card rule pack, typed.

use super::error::{EngineError, EngineResult};
use crate::model::{Behavior, CardDefinition, JsNumber};
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Map, Value};
use crate::model::js::FastMap;
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    sync::{Mutex, OnceLock},
};

/// The match's card catalog, in the TypeScript `Map`'s insertion order.
#[derive(Debug, Clone, Default)]
pub struct Content {
    catalog: IndexMap<String, CardDefinition>,
    /// By the number of an `owner:<number>` ID: its catalog position, so the usual lookup hashes no text.
    numbered: Vec<Option<usize>>,
    /// Ruleset, then the definitions whose behavior there is a hidden agenda (`agendaHidden`).
    hidden_agendas: HashMap<String, HashSet<String>>,
    /// Definitions with a reference `get_behavior` refuses, which readers still read to report it.
    unreadable: HashSet<String>,
    /// What each ruleset named by the catalog reads of it.
    rulesets: Vec<RulesetContent>,
    /// Training self-play only: menus leave out the impact previews, so a player decides without them.
    pub without_previews: bool,
}

/// The catalog as one ruleset reads it.
#[derive(Debug, Clone)]
struct RulesetContent {
    name: String,
    /// By catalog position: the printing's behavior here, read once.
    printed: Vec<Printed>,
    /// Definition ID: the definition with its behavior's personality group as `personalityKey`
    /// (`Engine.def`), for every definition whose behavior has one. Both inputs are fixed
    /// content, so `def` borrows these instead of copying the definition on each read.
    personalized: IndexMap<String, CardDefinition>,
    /// By catalog position: the position in `personalized`.
    personalized_at: Vec<Option<usize>>,
    /// By position in `personalized`: that copy's behavior, read once.
    personalized_printed: Vec<Printed>,
}

/// `get_behavior` of a catalog printing's reference under one ruleset.
#[derive(Debug, Clone, Copy)]
enum Printed {
    /// No reference, or one naming no behavior.
    Absent,
    /// The pack's (or the built set's) behavior, the same one `get_behavior` borrows.
    #[expect(clippy::borrowed_box, reason = "a `BehaviorCow` borrows the pack's boxes")]
    Behavior(&'static Box<Behavior>),
    /// A reference `get_behavior` builds anew or refuses: read it each time.
    Read,
}

/// The number of a canonical `owner:<number>` ID, as the owner's cards have. Larger numbers and any other ID
/// are looked up as text.
fn owner_number(id: &str) -> Option<usize> {
    let digits = id.as_bytes().strip_prefix(b"owner:")?;
    if digits.is_empty() || digits.len() > 4 || (digits.len() > 1 && digits.starts_with(b"0")) {
        return None;
    }
    digits.iter().try_fold(0, |number, digit| {
        digit.is_ascii_digit().then(|| number * 10 + usize::from(digit - b'0'))
    })
}

impl Content {
    /// Type a catalog as the resident addon receives it (`eventCatalog`).
    pub fn from_catalog(catalog: &Map<String, Value>) -> EngineResult<Self> {
        let mut typed: IndexMap<String, CardDefinition> = IndexMap::with_capacity(catalog.len());
        for (id, definition) in catalog {
            let definition = serde_json::from_value(definition.clone())
                .map_err(|error| EngineError::InvalidContent(format!("catalog {id}: {error}")))?;
            typed.insert(id.clone(), definition);
        }
        Self::from_typed_catalog(typed)
    }

    /// Type a catalog straight from its file: a JSON tree of it is about 30 MB at start-up.
    pub fn from_catalog_json(text: &[u8]) -> EngineResult<Self> {
        let typed: IndexMap<String, CardDefinition> =
            serde_json::from_slice(text).map_err(|error| EngineError::InvalidContent(format!("catalog: {error}")))?;
        // A streamed parse leaves growth slack in its Vecs and Strings (about 4 MB, held all run); clones are sized exactly.
        Self::from_typed_catalog(typed.into_iter().map(|(id, definition)| (id, definition.clone())).collect())
    }

    /// Content from a catalog already typed (self-play deserializes `catalog.json` straight into it,
    /// without a JSON tree). `from_catalog` ends here too, so both build the same content.
    pub fn from_typed_catalog(typed: IndexMap<String, CardDefinition>) -> EngineResult<Self> {
        let mut personalized: HashMap<String, IndexMap<String, CardDefinition>> = HashMap::new();
        let mut hidden_agendas: HashMap<String, HashSet<String>> = HashMap::new();
        let mut unreadable = HashSet::new();
        for (id, definition) in &typed {
            for (ruleset, reference) in definition.behavior_refs_by_ruleset.iter() {
                // A reference `get_behavior` refuses gets no entry, so `def` still reports it.
                let Ok(behavior) = get_behavior(Some(reference)) else {
                    unreadable.insert(id.clone());
                    continue;
                };
                let Some(behavior) = behavior else {
                    continue;
                };
                if behavior.agenda.as_ref().is_some_and(|agenda| agenda.hidden) {
                    hidden_agendas.entry(ruleset.clone()).or_default().insert(id.clone());
                }
                let Some(group) = behavior
                    .character
                    .as_ref()
                    .and_then(|character| character.personality_group.clone())
                    .filter(|group| !group.is_empty())
                else {
                    continue;
                };
                let mut copy = definition.clone();
                copy.personality_key = Some(group);
                personalized
                    .entry(ruleset.clone())
                    .or_default()
                    .insert(id.clone(), copy);
            }
        }
        let mut rulesets: Vec<&String> = typed
            .values()
            .flat_map(|definition| definition.behavior_refs_by_ruleset.keys())
            .collect();
        rulesets.sort();
        rulesets.dedup();
        let printed = |definition: &CardDefinition, ruleset: &str| {
            let reference = definition.behavior_refs_by_ruleset.get(ruleset);
            match get_behavior(reference.map(String::as_str)) {
                Ok(None) => Printed::Absent,
                Ok(Some(Cow::Borrowed(behavior))) => Printed::Behavior(behavior),
                Ok(Some(Cow::Owned(_))) | Err(_) => Printed::Read,
            }
        };
        let rulesets = rulesets
            .into_iter()
            .map(|name| {
                let personalized = personalized.remove(name).unwrap_or_default();
                RulesetContent {
                    printed: typed.values().map(|definition| printed(definition, name)).collect(),
                    personalized_at: typed.keys().map(|id| personalized.get_index_of(id)).collect(),
                    personalized_printed: personalized
                        .values()
                        .map(|definition| printed(definition, name))
                        .collect(),
                    personalized,
                    name: name.clone(),
                }
            })
            .collect();
        let mut numbered = Vec::new();
        for (position, id) in typed.keys().enumerate() {
            if let Some(number) = owner_number(id) {
                if numbered.len() <= number {
                    numbered.resize(number + 1, None);
                }
                if let Some(slot) = numbered.get_mut(number) {
                    *slot = Some(position);
                }
            }
        }
        Ok(Self {
            catalog: typed,
            numbered,
            hidden_agendas,
            unreadable,
            rulesets,
            without_previews: false,
        })
    }

    // ts: getBehavior(definition.behaviorRefsByRuleset[ruleset])
    /// A catalog printing's behavior is found by the printing's position, without hashing its
    /// reference; any other definition (a copy, a personalized or converted one) reads it anew.
    pub fn behavior(&self, ruleset: &str, definition: &CardDefinition) -> EngineResult<Option<BehaviorCow>> {
        let slot = self.ruleset(ruleset).and_then(|read| {
            match crate::model::js::position_of(&self.catalog, definition) {
                Some(position) => read.printed.get(position),
                None => crate::model::js::position_of(&read.personalized, definition)
                    .and_then(|position| read.personalized_printed.get(position)),
            }
            .copied()
        });
        match slot {
            Some(Printed::Absent) => Ok(None),
            Some(Printed::Behavior(behavior)) => Ok(Some(Cow::Borrowed(behavior))),
            Some(Printed::Read) | None => get_behavior(
                definition.behavior_refs_by_ruleset.get(ruleset).map(String::as_str),
            ),
        }
    }

    /// `catalog.get(id)`.
    pub fn definition(&self, id: &str) -> Option<&CardDefinition> {
        self.catalog.get_index(self.position(id)?).map(|(_, definition)| definition)
    }

    fn position(&self, id: &str) -> Option<usize> {
        match owner_number(id) {
            Some(number) => self.numbered.get(number).copied().flatten(),
            None => self.catalog.get_index_of(id),
        }
    }

    /// The catalog definition `id` with its personality group applied under `ruleset`, when its
    /// behavior there has one.
    pub fn personalized(&self, ruleset: &str, id: &str) -> Option<&CardDefinition> {
        let read = self.ruleset(ruleset)?;
        let position = read.personalized_at.get(self.position(id)?).copied().flatten()?;
        read.personalized.get_index(position).map(|(_, definition)| definition)
    }

    /// The few rulesets are found by comparing names, without hashing.
    fn ruleset(&self, name: &str) -> Option<&RulesetContent> {
        self.rulesets.iter().find(|read| read.name == name)
    }

    /// Whether definition `id`'s behavior under `ruleset` is a hidden agenda (an unknown ID's is
    /// not); `None` when its reference does not read, so the caller reads it and reports why.
    pub fn hidden_agenda(&self, ruleset: &str, id: &str) -> Option<bool> {
        (!self.unreadable.contains(id))
            .then(|| self.hidden_agendas.get(ruleset).is_some_and(|ids| ids.contains(id)))
    }

    /// Every definition in catalog order (`deps.catalog.values()`).
    pub fn definitions(&self) -> impl Iterator<Item = &CardDefinition> {
        self.catalog.values()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WirePack {
    aliases: IndexMap<String, String>,
    behaviors: Vec<Behavior>,
}

/// A card's behavior as the engine reads it: borrowed from the rule pack, or built for the card.
/// The behavior is boxed because `Behavior` holds every optional part inline (about 27 KB), and a
/// `Cow<'static, Behavior>` moves all of it on every return even when it only borrows.
pub type BehaviorCow = Cow<'static, Box<Behavior>>;

// ts: behaviorRegistry (packages/card-behaviors/src/rule-pack.ts)
/// Behaviors by ID and by alias, from the same pack the TypeScript build loads.
fn registry() -> EngineResult<&'static FastMap<String, Box<Behavior>>> {
    static REGISTRY: OnceLock<Result<FastMap<String, Box<Behavior>>, String>> = OnceLock::new();
    REGISTRY
        .get_or_init(|| {
            let pack: WirePack = serde_json::from_str(include_str!(
                "../../../../packages/card-behaviors/src/card-rules.v1.json"
            ))
            .map_err(|error| format!("card rule pack: {error}"))?;
            let mut by_id = FastMap::with_capacity_and_hasher(pack.behaviors.len() + pack.aliases.len(), Default::default());
            for behavior in pack.behaviors {
                if behavior.id.is_empty() || by_id.contains_key(&behavior.id) {
                    return Err("Invalid or duplicate card behavior ID.".to_owned());
                }
                by_id.insert(behavior.id.clone(), Box::new(behavior));
            }
            let mut aliased = Vec::with_capacity(pack.aliases.len());
            for (alias, target) in pack.aliases {
                let entry = by_id
                    .get(&target)
                    .filter(|_| !alias.is_empty() && !by_id.contains_key(&alias))
                    .ok_or_else(|| format!("Invalid card behavior alias: {alias}"))?;
                aliased.push((alias, entry.clone()));
            }
            by_id.extend(aliased);
            Ok(by_id)
        })
        .as_ref()
        .map_err(|reason| EngineError::InvalidContent(reason.clone()))
}

/// The rule pack's ops as written, which `JSON.stringify` repeats in TypeScript's key order.
#[derive(Deserialize)]
struct RawPack {
    aliases: IndexMap<String, String>,
    behaviors: Vec<Value>,
}

// ts: JSON.stringify(ops) of Engine.finishAftermathPlay, for a play that changes no op
/// The serialized aftermath ops of a behavior, found by ID or alias.
pub(crate) fn aftermath_ops_json(id: &str) -> EngineResult<String> {
    static OPS: OnceLock<Result<HashMap<String, String>, String>> = OnceLock::new();
    OPS.get_or_init(|| {
        let pack: RawPack = serde_json::from_str(include_str!(
            "../../../../packages/card-behaviors/src/card-rules.v1.json"
        ))
        .map_err(|error| format!("card rule pack: {error}"))?;
        let mut by_id = HashMap::new();
        for behavior in &pack.behaviors {
            let name = behavior.get("id").and_then(Value::as_str);
            let ops = behavior.get("aftermath").and_then(|a| a.get("ops"));
            if let (Some(name), Some(ops)) = (name, ops) {
                by_id.insert(name.to_owned(), ops.to_string());
            }
        }
        let aliased: Vec<(String, String)> = pack
            .aliases
            .iter()
            .filter_map(|(alias, target)| {
                by_id.get(target).map(|ops| (alias.clone(), ops.clone()))
            })
            .collect();
        by_id.extend(aliased);
        Ok(by_id)
    })
    .as_ref()
    .map_err(|reason| EngineError::InvalidContent(reason.clone()))?
    .get(id)
    .cloned()
    .ok_or(EngineError::Invariant("an aftermath behavior's ops"))
}

/// A `copied-text:` behavior reference, as `copiedTextBehaviorRef` writes it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CopiedText {
    donor: Option<String>,
    original: Option<String>,
    named_rotation: Option<bool>,
}

// ts: genericEventBehavior (packages/card-behaviors/src/index.ts)
/// Shared event templates priced by the printing (the TypeScript regular expression, spelled out).
pub fn generic_event_behavior(id: &str) -> bool {
    let Some(name) = id.strip_prefix("event.") else {
        return false;
    };
    for prefix in ["draw-", "damage-", "gain-", "lose-", "transfer-"] {
        if let Some(amount) = name.strip_prefix(prefix) {
            return !amount.is_empty() && amount.bytes().all(|byte| byte.is_ascii_digit());
        }
    }
    let fixed = [
        "mark-conspiracy",
        "mark-destiny",
        "mark-doom",
        "mark-strife",
        "mark-shadow",
        "mark-vorlon",
        "perm-dip-1",
        "perm-dip-2",
        "perm-int-1",
        "perm-int-2",
        "perm-lead-1",
        "perm-lead-2",
        "shadow-inf-1",
        "vorlon-inf-1",
        "power-plus-1",
        "power-minus-1",
        "unrest-plus-1",
        "boost-diplomacy",
        "boost-psi",
        "half-damage-attack-fleet",
        "half-damage-diplomacy",
        "half-damage-intrigue",
        "cannot-be-attacked-fleet",
    ];
    if fixed.contains(&name) {
        return true;
    }
    // temp-(dip|int|lead|psi)-[12](-per-(destiny|conspiracy|doom))?
    let Some(rest) = name.strip_prefix("temp-") else {
        return false;
    };
    let Some(rest) = ["dip-", "int-", "lead-", "psi-"]
        .iter()
        .find_map(|ability| rest.strip_prefix(ability))
    else {
        return false;
    };
    let Some(rest) = rest.strip_prefix('1').or_else(|| rest.strip_prefix('2')) else {
        return false;
    };
    matches!(rest, "" | "-per-destiny" | "-per-conspiracy" | "-per-doom")
}

/// `^(event\.[\w-]+)@cost=(\d+)$`: the template and its digits.
fn priced(id: &str) -> Option<(&str, &str)> {
    let (template, digits) = id.split_once("@cost=")?;
    let name = template.strip_prefix("event.")?;
    let word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-';
    let valid = !name.is_empty()
        && name.bytes().all(word)
        && !digits.is_empty()
        && digits.bytes().all(|byte| byte.is_ascii_digit());
    valid.then_some((template, digits))
}

/// `Number(digits)` when it is a safe integer.
fn safe_integer(digits: &str) -> Option<f64> {
    const MAX_SAFE: u128 = 9_007_199_254_740_991;
    let value: u128 = digits.parse().ok()?;
    // Below 2^53 the conversion is exact.
    (value <= MAX_SAFE).then_some(value as f64)
}

// ts: getBehavior (packages/card-behaviors/src/index.ts)
/// A copied-text or priced generic-event reference builds a new behavior from the static pack;
/// each distinct reference is built once and kept for the process, so later reads borrow it
/// instead of copying a whole behavior. Plain references already borrow the pack.
pub fn get_behavior(id: Option<&str>) -> EngineResult<Option<BehaviorCow>> {
    super::repeat_probe::probed!("get_behavior", super::repeat_probe::Point { version: 0, scope: 0 }, (id), super::repeat_probe::out_behavior, {
    let Some(id) = id.filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let copied = id.starts_with("copied-text:");
    // Without `@` no price can apply, so `compute_behavior` would only look the ID up; this skips its substring searches.
    if !copied && !id.contains('@') {
        return Ok(registry()?.get(id).map(Cow::Borrowed));
    }
    if !copied && !id.contains("@cost=") {
        return compute_behavior(id);
    }
    // The pack is fixed for the process, so a built behavior never changes; the references come
    // from the catalog, so the kept set is bounded by its distinct printings.
    type Built = FastMap<String, Option<&'static Box<Behavior>>>;
    static BUILT: OnceLock<Mutex<Built>> = OnceLock::new();
    let built = BUILT.get_or_init(|| Mutex::new(Built::default()));
    let poisoned = || EngineError::Invariant("the built behavior cache lock");
    if let Some(kept) = built.lock().map_err(|_| poisoned())?.get(id) {
        return Ok(kept.map(Cow::Borrowed));
    }
    // Built outside the lock: a copied-text reference reads its donor through `get_behavior`.
    let kept: Option<&'static Box<Behavior>> = match compute_behavior(id)? {
        None => None,
        Some(Cow::Borrowed(behavior)) => Some(behavior),
        Some(Cow::Owned(behavior)) => Some(Box::leak(Box::new(behavior))),
    };
    let mut built = built.lock().map_err(|_| poisoned())?;
    Ok(built.entry(id.to_owned()).or_insert(kept).map(Cow::Borrowed))
    })
}

/// `getBehavior` for a non-empty reference, building copied-text and priced behaviors anew.
fn compute_behavior(id: &str) -> EngineResult<Option<BehaviorCow>> {
    let registry = registry()?;
    if let Some(spec) = id.strip_prefix("copied-text:") {
        // Only `copiedTextBehaviorRef` writes these, with `JSON.stringify`: a malformed one is a hand-written state.
        let spec: CopiedText = serde_json::from_str(spec).map_err(|_| {
            EngineError::Invariant("getBehavior: malformed copied-text reference")
        })?;
        let donor = get_behavior(spec.donor.as_deref())?;
        let original = get_behavior(spec.original.as_deref())?;
        let Some(donor) = donor else {
            return Ok(None);
        };
        let Some(donor_character) = donor.character.as_ref() else {
            return Ok(Some(donor));
        };
        let original_character = original
            .as_ref()
            .and_then(|behavior| behavior.character.as_ref());
        let mut character = donor_character.clone();
        character.inherent_traits =
            original_character.and_then(|value| value.inherent_traits.clone());
        character.personality_group =
            original_character.and_then(|value| value.personality_group.clone());
        character.personality_names =
            original_character.and_then(|value| value.personality_names.clone());
        character.drakh_ambassador = original_character.and_then(|value| value.drakh_ambassador);
        if spec.named_rotation.unwrap_or(false) {
            if character
                .activated
                .as_ref()
                .is_some_and(|activated| activated.rotate)
            {
                character.activated = None;
            }
            if let Some(choices) = character.activated_choices.as_mut() {
                choices.retain(|action| !action.rotate);
            }
            character.additional_conflict_source = None;
        }
        let mut behavior = donor.into_owned();
        behavior.character = Some(character);
        return Ok(Some(Cow::Owned(behavior)));
    }
    if let Some((template, digits)) =
        priced(id).filter(|(template, _)| generic_event_behavior(template))
    {
        let base = registry.get(template);
        return Ok(match (base, safe_integer(digits)) {
            (Some(base), Some(cost)) if base.event.is_some() => {
                let mut behavior = base.clone();
                if let Some(event) = behavior.event.as_mut() {
                    event.influence_cost = JsNumber(cost);
                }
                Some(Cow::Owned(behavior))
            }
            _ => None,
        });
    }
    Ok(registry.get(id).map(Cow::Borrowed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hidden_agendas_are_read_once_per_ruleset() -> EngineResult<()> {
        let definition = |id: &str, reference: &str| {
            json!({"id": id, "printingIds": [], "name": id, "primaryType": "agenda", "subtypes": [], "printedRace": "Human",
                "species": [], "personalityKey": null, "identityKey": id, "printedCost": 2, "printedAbilities": {},
                "printedMarks": {}, "boldTraits": [], "identityClass": "multiple", "printedText": "",
                "effectiveTextByRuleset": {}, "behaviorRefsByRuleset": {"published-original-v1": reference},
                "clarificationIds": [], "imageRefs": [], "provenance": [], "coverageByRuleset": {}, "coverageNote": "",
                "startingAmbassador": false, "raceRestricted": false, "damageResistance": false, "marksGranted": {},
                "grantOngoing": false, "picturedMarksOnly": false})
        };
        let mut catalog = Map::new();
        catalog.insert("hidden".into(), definition("hidden", "agenda.hidden-major"));
        catalog.insert("plain".into(), definition("plain", "event.draw-2"));
        let content = Content::from_catalog(&catalog)?;
        assert_eq!(content.hidden_agenda("published-original-v1", "hidden"), Some(true));
        assert_eq!(content.hidden_agenda("published-original-v1", "plain"), Some(false));
        assert_eq!(content.hidden_agenda("other-ruleset", "hidden"), Some(false));
        assert_eq!(content.hidden_agenda("published-original-v1", "unknown"), Some(false));
        Ok(())
    }

    #[test]
    fn only_canonical_owner_ids_are_found_by_number() {
        assert_eq!(owner_number("owner:0"), Some(0));
        assert_eq!(owner_number("owner:1692"), Some(1692));
        for id in ["owner:", "owner:007", "owner:+5", "owner:12345", "owner:1a", "Owner:5", "fixture.human.ambassador", ""] {
            assert_eq!(owner_number(id), None, "{id}");
        }
    }

    #[test]
    fn printed_behaviors_match_get_behavior() -> EngineResult<()> {
        let ruleset = "published-original-v1";
        let mut catalog = Map::new();
        for (id, reference) in [
            ("plain", "event.draw-2"),
            ("priced", "event.draw-2@cost=4"),
            ("character", "character.prime-minister-mollari"),
            ("unknown", "no-such-behavior"),
        ] {
            catalog.insert(id.into(), json!({"id": id, "printingIds": [], "name": id, "primaryType": "event",
                "subtypes": [], "printedRace": "Human", "species": [], "personalityKey": null, "identityKey": id,
                "printedCost": 2, "printedAbilities": {}, "printedMarks": {}, "boldTraits": [],
                "identityClass": "multiple", "printedText": "", "effectiveTextByRuleset": {},
                "behaviorRefsByRuleset": {ruleset: reference}, "clarificationIds": [], "imageRefs": [],
                "provenance": [], "coverageByRuleset": {}, "coverageNote": "", "startingAmbassador": false,
                "raceRestricted": false, "damageResistance": false, "marksGranted": {}, "grantOngoing": false,
                "picturedMarksOnly": false}));
        }
        let content = Content::from_catalog(&catalog)?;
        let address = |behavior: Option<BehaviorCow>| behavior.map(|read| std::ptr::from_ref(&**read) as usize);
        let personalized = content
            .personalized(ruleset, "character")
            .ok_or(EngineError::Invariant("test: personalized copy"))?;
        let mut definitions: Vec<&CardDefinition> = content.definitions().collect();
        definitions.push(personalized);
        let copy = personalized.clone();
        definitions.push(&copy);
        for definition in definitions {
            let reference = definition.behavior_refs_by_ruleset.get(ruleset).map(String::as_str);
            let expected = get_behavior(reference)?;
            let found = content.behavior(ruleset, definition)?;
            assert_eq!(found.as_ref().map(|read| &read.id), expected.as_ref().map(|read| &read.id), "{}", definition.id);
            if matches!(expected, Some(Cow::Borrowed(_))) {
                assert_eq!(address(found), address(expected), "{}: the same behavior", definition.id);
            }
            assert!(content.behavior("other-ruleset", definition)?.is_none(), "{}", definition.id);
        }
        Ok(())
    }

    #[test]
    fn generic_event_templates_match_the_typescript_pattern() {
        for id in [
            "event.draw-2",
            "event.damage-10",
            "event.mark-doom",
            "event.temp-psi-2-per-doom",
            "event.temp-lead-1",
            "event.perm-int-2",
            "event.vorlon-inf-1",
            "event.cannot-be-attacked-fleet",
        ] {
            assert!(generic_event_behavior(id), "{id}");
        }
        for id in [
            "event.draw-",
            "event.draw-2a",
            "event.temp-psi-3",
            "event.temp-psi-2-per-strife",
            "event.mark-other",
            "character.draw-2",
            "event.perm-psi-1",
        ] {
            assert!(!generic_event_behavior(id), "{id}");
        }
    }

    #[test]
    fn behaviors_resolve_by_id_alias_and_price() -> EngineResult<()> {
        let registry = registry()?;
        assert!(registry.len() > 1000);
        let draw = get_behavior(Some("event.draw-2"))?
            .ok_or(EngineError::Invariant("test: event.draw-2"))?;
        let priced = get_behavior(Some("event.draw-2@cost=4"))?
            .ok_or(EngineError::Invariant("test: priced"))?;
        assert_eq!(
            priced.event.as_ref().map(|event| event.influence_cost),
            Some(JsNumber(4.0))
        );
        assert_eq!(priced.id, draw.id);
        assert!(get_behavior(Some("event.draw-2@cost=99999999999999999999"))?.is_none());
        assert!(get_behavior(Some("no-such-behavior"))?.is_none());
        assert!(get_behavior(Some(""))?.is_none());
        Ok(())
    }
}
