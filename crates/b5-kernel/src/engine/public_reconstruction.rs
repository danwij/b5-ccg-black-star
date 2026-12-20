//! Stage F: `public-state-reconstruction.ts` and `monitored-public-state.ts`. State is copied
//! through the checked-in shape descriptors, so a new nested field fails until it is reviewed.

use super::monitored_contracts::fingerprint;
use super::{Engine, content::get_behavior, error::EngineError, error::EngineResult};
use crate::model::{self, AftermathPlayRecord, MatchState, MonitoredContract, MonitoredDealState};
use serde::{Serialize, Serializer, ser::SerializeStruct};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const SHAPES: &str = include_str!("../../../../packages/engine-kernel/src/public-state-shapes.json");
/// `MONITORED_POLICY_VERSION`.
pub(super) const POLICY_VERSION: &str = "owner-2026-11-18-v1";
const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

fn reject<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

pub(super) fn to_value<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value).map_err(|error| EngineError::InvalidContent(error.to_string()))
}

pub(super) fn shapes() -> EngineResult<&'static Value> {
    static SCHEMA: OnceLock<Option<Value>> = OnceLock::new();
    SCHEMA
        .get_or_init(|| serde_json::from_str(SHAPES).ok())
        .as_ref()
        .ok_or(EngineError::Invariant("public-state-shapes.json does not parse"))
}

/// The `MatchState` keys `Redactor::record` drops without reading: fields with no public shape
/// that the shapes omit or classify as boundary. The packet never reads them, so the world is
/// serialized without them (cards, receipts, events and the like are most of the state).
pub(super) fn unread_world_keys() -> EngineResult<&'static HashSet<String>> {
    static KEYS: OnceLock<Option<HashSet<String>>> = OnceLock::new();
    KEYS.get_or_init(|| {
        let schema = shapes().ok()?;
        let shape = schema.pointer("/schemas/MatchState")?;
        let classification = schema.pointer("/classification/MatchState");
        if shape.get("map").is_some() {
            return Some(HashSet::new());
        }
        let fields = shape.get("fields");
        let omitted = shape.get("omitted").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str);
        let boundary = classification
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(_, kind)| *kind == "boundary")
            .map(|(key, _)| key.as_str());
        Some(
            omitted
                .chain(boundary)
                .filter(|key| fields.and_then(|fields| fields.get(*key)).is_none())
                .map(str::to_owned)
                .collect(),
        )
    })
    .as_ref()
    .ok_or(EngineError::Invariant("public-state-shapes.json has no MatchState schema"))
}

/// `serde_json::to_value` of a struct, writing only the fields named in `names`, or all but those.
#[derive(Clone, Copy)]
pub(super) enum Fields<'k> {
    Only(&'k HashSet<String>),
    AllBut(&'k HashSet<String>),
}

pub(super) struct ChosenFields<'k> {
    fields: <serde_json::value::Serializer as Serializer>::SerializeStruct,
    chosen: Fields<'k>,
}

impl SerializeStruct for ChosenFields<'_> {
    type Ok = Value;
    type Error = serde_json::Error;

    fn serialize_field<T: Serialize + ?Sized>(&mut self, key: &'static str, value: &T) -> Result<(), Self::Error> {
        let written = match self.chosen {
            Fields::Only(names) => names.contains(key),
            Fields::AllBut(names) => !names.contains(key),
        };
        if written { self.fields.serialize_field(key, value) } else { Ok(()) }
    }

    fn end(self) -> Result<Value, Self::Error> {
        self.fields.end()
    }
}

/// Every shape but a struct serializes as `serde_json::to_value` does.
macro_rules! forward {
    ($($name:ident($($arg:ident: $type:ty),*) -> $result:ty;)*) => {
        $(fn $name(self, $($arg: $type),*) -> Result<$result, Self::Error> {
            serde_json::value::Serializer.$name($($arg),*)
        })*
    };
}

type Json = serde_json::value::Serializer;

impl<'k> Serializer for Fields<'k> {
    type Ok = Value;
    type Error = serde_json::Error;
    type SerializeSeq = <Json as Serializer>::SerializeSeq;
    type SerializeTuple = <Json as Serializer>::SerializeTuple;
    type SerializeTupleStruct = <Json as Serializer>::SerializeTupleStruct;
    type SerializeTupleVariant = <Json as Serializer>::SerializeTupleVariant;
    type SerializeMap = <Json as Serializer>::SerializeMap;
    type SerializeStruct = ChosenFields<'k>;
    type SerializeStructVariant = <Json as Serializer>::SerializeStructVariant;

    forward! {
        serialize_bool(value: bool) -> Value;
        serialize_i8(value: i8) -> Value;
        serialize_i16(value: i16) -> Value;
        serialize_i32(value: i32) -> Value;
        serialize_i64(value: i64) -> Value;
        serialize_i128(value: i128) -> Value;
        serialize_u8(value: u8) -> Value;
        serialize_u16(value: u16) -> Value;
        serialize_u32(value: u32) -> Value;
        serialize_u64(value: u64) -> Value;
        serialize_u128(value: u128) -> Value;
        serialize_f32(value: f32) -> Value;
        serialize_f64(value: f64) -> Value;
        serialize_char(value: char) -> Value;
        serialize_str(value: &str) -> Value;
        serialize_bytes(value: &[u8]) -> Value;
        serialize_none() -> Value;
        serialize_unit() -> Value;
        serialize_unit_struct(name: &'static str) -> Value;
        serialize_unit_variant(name: &'static str, index: u32, variant: &'static str) -> Value;
        serialize_seq(len: Option<usize>) -> Self::SerializeSeq;
        serialize_tuple(len: usize) -> Self::SerializeTuple;
        serialize_tuple_struct(name: &'static str, len: usize) -> Self::SerializeTupleStruct;
        serialize_tuple_variant(name: &'static str, index: u32, variant: &'static str, len: usize) -> Self::SerializeTupleVariant;
        serialize_map(len: Option<usize>) -> Self::SerializeMap;
        serialize_struct_variant(name: &'static str, index: u32, variant: &'static str, len: usize) -> Self::SerializeStructVariant;
    }

    fn serialize_some<T: Serialize + ?Sized>(self, value: &T) -> Result<Value, Self::Error> {
        serde_json::value::Serializer.serialize_some(value)
    }

    fn serialize_newtype_struct<T: Serialize + ?Sized>(self, name: &'static str, value: &T) -> Result<Value, Self::Error> {
        serde_json::value::Serializer.serialize_newtype_struct(name, value)
    }

    fn serialize_newtype_variant<T: Serialize + ?Sized>(
        self,
        name: &'static str,
        index: u32,
        variant: &'static str,
        value: &T,
    ) -> Result<Value, Self::Error> {
        serde_json::value::Serializer.serialize_newtype_variant(name, index, variant, value)
    }

    fn serialize_struct(self, name: &'static str, len: usize) -> Result<Self::SerializeStruct, Self::Error> {
        Ok(ChosenFields { fields: serde_json::value::Serializer.serialize_struct(name, len)?, chosen: self })
    }
}

/// Where a public copy is, spelled out only for an error message.
#[derive(Clone, Copy)]
pub(super) enum Path<'p> {
    Root(&'p str),
    Field(&'p Path<'p>, &'p str),
    Item(&'p Path<'p>, usize),
}

impl std::fmt::Display for Path<'_> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Root(root) => formatter.write_str(root),
            Self::Field(parent, key) => write!(formatter, "{parent}.{key}"),
            Self::Item(parent, index) => write!(formatter, "{parent}[{index}]"),
        }
    }
}

/// The hidden cards' IDs and every card's key.
pub(super) struct Secrets<'a> {
    texts: HashSet<&'a str>,
    lengths: Vec<usize>,
}

impl<'a> Secrets<'a> {
    pub(super) fn new(texts: impl IntoIterator<Item = &'a str>) -> Self {
        let texts: HashSet<&str> = texts.into_iter().filter(|secret| !secret.is_empty()).collect();
        let mut lengths: Vec<usize> = texts.iter().map(|secret| secret.len()).collect();
        lengths.sort_unstable();
        lengths.dedup();
        Self { texts, lengths }
    }

    pub(super) fn of(state: &'a MatchState, visible: &HashSet<&str>) -> Self {
        let hidden = state.instances.values().filter(|card| !visible.contains(card.id.as_str()));
        Self::new(hidden.map(|card| card.id.as_str()).chain(state.instances.values().map(|card| card.secret_key.as_str())))
    }

    /// `privateReferenceMatcher`: the secret itself, or the secret next to a colon.
    pub(super) fn match_text(&self, value: &str) -> bool {
        // A secret next to a colon is a prefix of the text after one colon or a suffix of the text before it.
        self.texts.contains(value)
            || value.match_indices(':').any(|(colon, _)| {
                let before = value.get(..colon).unwrap_or_default();
                let after = value.get(colon + 1..).unwrap_or_default();
                self.lengths.iter().any(|length| {
                    after.get(..*length).is_some_and(|head| self.texts.contains(head))
                        || before.len().checked_sub(*length).and_then(|start| before.get(start..))
                            .is_some_and(|tail| self.texts.contains(tail))
                })
            })
    }
}

#[derive(Default)]
pub(super) struct Redactor<'a> {
    /// Absent while validating a received packet.
    pub(super) secrets: Option<&'a Secrets<'a>>,
    /// The instances a recipient may see; absent while validating a received packet.
    pub(super) visible: Option<&'a HashSet<&'a str>>,
    pub(super) unknown: bool,
}

impl Redactor<'_> {
    fn private(&mut self, value: &str) -> bool {
        let found = self.secrets.is_some_and(|secrets| secrets.match_text(value));
        self.unknown |= found;
        found
    }

    /// The effects an aftermath play applied, as `redactor`'s seat may see them.
    pub(super) fn aftermath_effects(&mut self, play: &AftermathPlayRecord) -> EngineResult<Vec<Value>> {
        let effect = shapes()?.pointer("/roots/EffectOp").ok_or(EngineError::Invariant("no EffectOp shape"))?;
        let mut ops: Vec<Value> = serde_json::from_str(&play.ops_json)
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        for op in &mut ops {
            self.project_or_null(op, effect, &Path::Root("aftermath-effect"))?;
        }
        Ok(ops)
    }

    // ts: project (public-state-reconstruction.ts), in place. `false` is JavaScript `undefined`.
    fn project(&mut self, value: &mut Value, shape: &Value, path: &Path<'_>) -> EngineResult<bool> {
        if value.is_null() {
            return Ok(true);
        }
        if shape == "boundary" {
            return Ok(false);
        }
        if shape == "scalar" {
            match value {
                Value::String(text) => {
                    if self.private(text) {
                        *value = Value::Null;
                    }
                }
                Value::Bool(_) | Value::Number(_) => {}
                Value::Null | Value::Array(_) | Value::Object(_) => return reject(format!("Invalid public scalar at {path}.")),
            }
            return Ok(true);
        }
        if let Some(name) = shape.get("ref").and_then(Value::as_str) {
            if name == "CardInstance"
                && let Some(visible) = self.visible
                && value.get("faceDown") == Some(&Value::Bool(true))
                && !value.get("id").and_then(Value::as_str).is_some_and(|id| visible.contains(id))
            {
                self.unknown = true;
                *value = Value::Null;
                return Ok(true);
            }
            let schema = shapes()?;
            let Some(target) = schema.get("schemas").and_then(|all| all.get(name)) else {
                return reject("Unknown public record schema.");
            };
            let classification = schema.get("classification").and_then(|all| all.get(name));
            return self.record(value, target, path, classification).map(|()| true);
        }
        if let Some(options) = shape.get("union").and_then(Value::as_array) {
            for option in options {
                // A shape that does not fit may already have changed its copy.
                let mut attempt = value.clone();
                if let Ok(kept) = self.project(&mut attempt, option, path) {
                    *value = attempt;
                    return Ok(kept);
                }
            }
            return reject(format!("Invalid public record at {path}."));
        }
        self.record(value, shape, path, None).map(|()| true)
    }

    /// [`Self::project`] where `undefined` reads as null.
    pub(super) fn project_or_null(&mut self, value: &mut Value, shape: &Value, path: &Path<'_>) -> EngineResult<()> {
        if !self.project(value, shape, path)? {
            *value = Value::Null;
        }
        Ok(())
    }

    // ts: projectRecord
    fn record(&mut self, value: &mut Value, shape: &Value, path: &Path<'_>, classification: Option<&Value>) -> EngineResult<()> {
        if !shape.is_object() || shape.get("ref").is_some() || shape.get("union").is_some() {
            return self.project_or_null(value, shape, path);
        }
        if let Some(item) = shape.get("array") {
            let Some(list) = value.as_array_mut() else {
                return reject(format!("Invalid public array at {path}."));
            };
            for (index, entry) in list.iter_mut().enumerate() {
                self.project_or_null(entry, item, &Path::Item(path, index))?;
            }
            return Ok(());
        }
        let Some(object) = value.as_object_mut() else {
            return reject(format!("Invalid public object at {path}."));
        };
        let mut failed = None;
        object.retain(|key, entry| {
            failed.is_some()
                || self.field(key, entry, shape, path, classification).unwrap_or_else(|error| {
                    failed = Some(error);
                    true
                })
        });
        failed.map_or(Ok(()), Err)
    }

    /// Whether a record keeps this field, once its private parts are gone.
    fn field(
        &mut self, key: &str, entry: &mut Value, shape: &Value, path: &Path<'_>, classification: Option<&Value>,
    ) -> EngineResult<bool> {
        if matches!(key, "__proto__" | "constructor" | "prototype") {
            return reject("Invalid public key.");
        }
        let child = shape.get("map").or_else(|| shape.get("fields").and_then(|fields| fields.get(key)));
        let Some(child) = child else {
            let boundary = classification.and_then(|all| all.get(key)).is_some_and(|kind| kind == "boundary");
            let omitted = shape
                .get("omitted")
                .and_then(Value::as_array)
                .is_some_and(|list| list.iter().any(|name| name == key));
            if boundary || omitted {
                return Ok(false);
            }
            return reject(format!("Unreviewed public field at {path}.{key}."));
        };
        if self.private(key) {
            return Ok(false);
        }
        self.project(entry, child, &Path::Field(path, key))
    }

    pub(super) fn copy(&mut self, mut value: Value, root: &str) -> EngineResult<Value> {
        let shape = shapes()?
            .get("roots")
            .and_then(|roots| roots.get(root))
            .ok_or(EngineError::Invariant("an unknown public root shape"))?;
        self.project_or_null(&mut value, shape, &Path::Root(root))?;
        Ok(value)
    }
}

/// The nonempty-string and non-negative-integer rules every field of the TypeScript schema has.
fn plain_fields(value: &Value) -> bool {
    match value {
        Value::String(text) => !text.is_empty(),
        Value::Number(number) => number.as_i64().is_some_and(|n| (0..=MAX_SAFE_INTEGER).contains(&n)),
        Value::Array(list) => list.iter().all(plain_fields),
        Value::Object(object) => object.values().all(plain_fields),
        Value::Bool(_) | Value::Null => true,
    }
}

fn unique<'a>(values: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = HashSet::new();
    values.into_iter().all(|value| seen.insert(value))
}

fn items<'a>(value: &'a Value, pointer: &str) -> &'a [Value] {
    value.pointer(pointer).and_then(Value::as_array).map_or(&[][..], Vec::as_slice)
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn number(value: &Value, pointer: &str) -> Option<i64> {
    value.pointer(pointer).and_then(Value::as_i64)
}

// ts: coherent (monitored-public-state.ts), on the wire form of a contract the typed model accepted.
fn coherent(contract: &Value) -> bool {
    let clauses = items(contract, "/terms/clauses");
    let parties = items(contract, "/terms/parties");
    let progress = items(contract, "/progress");
    let penalties = items(contract, "/penalties");
    let fulfillments = items(contract, "/fulfillments");
    let distinct = |values: &[Value], key: &str| unique(values.iter().map(|value| text(value, key)));
    let party = |seat: &str| parties.iter().any(|entry| entry == seat);
    let clause = |id: &str| clauses.iter().find(|entry| text(entry, "id") == id);
    let source_kind = |kind: &str| matches!(kind, "support" | "commit" | "vote");
    let periods = |entry: &Value| number(entry, "/recurrence/periods").unwrap_or(1);
    let accepted = number(contract, "/acceptedAt/turn").unwrap_or_default();
    if parties.len() != 2
        || parties.first() == parties.get(1)
        || clauses.is_empty()
        || !distinct(clauses, "id")
        || text(contract, "fingerprint") != contract.get("terms").map(fingerprint).unwrap_or_default()
        || progress.len() != clauses.len()
        || !distinct(progress, "clauseId")
        || !distinct(penalties, "id")
        || !distinct(penalties, "seat")
        || !distinct(fulfillments, "id")
    {
        return false;
    }
    let penalties_hold = penalties.iter().all(|penalty| {
        let ids = items(penalty, "/clauseIds");
        party(text(penalty, "seat"))
            && !ids.is_empty()
            && ids.iter().all(|id| id.as_str().is_some_and(|id| clause(id).is_some()))
    });
    let clauses_hold = clauses.iter().all(|entry| {
        let (id, kind) = (text(entry, "id"), text(entry, "kind"));
        let (obligated, beneficiary) = (text(entry, "obligatedSeat"), text(entry, "beneficiarySeat"));
        if !party(obligated) || !party(beneficiary) || obligated == beneficiary {
            return false;
        }
        let Some(state) = progress.iter().find(|state| text(state, "clauseId") == id) else {
            return false;
        };
        let (period, status) = (number(state, "/period").unwrap_or_default(), text(state, "status"));
        let until_turn = entry
            .pointer("/until/kind")
            .is_some_and(|kind| kind == "turn")
            .then(|| number(entry, "/until/turn"))
            .flatten();
        let received = fulfillments
            .iter()
            .any(|receipt| text(receipt, "clauseId") == id && number(receipt, "/period") == Some(period));
        if period >= periods(entry) || status == "fulfilled" && !received {
            return false;
        }
        if entry.get("recurrence").is_some() {
            let first = number(entry, "/recurrence/firstTurn").unwrap_or_default();
            let last = first.saturating_add(periods(entry) - 1);
            let one_off = kind == "vote"
                || matches!(kind, "support" | "commit") && entry.pointer("/conflict/kind").is_none_or(|k| k != "next");
            if last > MAX_SAFE_INTEGER
                || first < accepted
                || until_turn.is_some_and(|turn| last > turn)
                || periods(entry) > 1 && one_off
            {
                return false;
            }
        }
        if !source_kind(kind) && matches!(status, "fulfilled" | "impossible")
            || kind != "vote" && (state.get("requiredVotes").is_some() || state.get("voteUnits").is_some())
            || until_turn.is_some_and(|turn| turn < accepted)
        {
            return false;
        }
        if kind == "vote" {
            let ids = items(entry, "/entitlementIds");
            if ids.is_empty() || !unique(ids.iter().filter_map(Value::as_str)) {
                return false;
            }
        }
        let mut visited = HashSet::from([id]);
        let mut current = entry;
        while current.pointer("/condition/kind").is_some_and(|kind| kind == "clause-fulfilled") {
            let parent_id = current.pointer("/condition/clauseId").and_then(Value::as_str).unwrap_or_default();
            let Some(parent) = clause(parent_id) else {
                return false;
            };
            if !visited.insert(parent_id) || !source_kind(text(parent, "kind")) {
                return false;
            }
            current = parent;
        }
        true
    });
    penalties_hold
        && clauses_hold
        && fulfillments.iter().all(|receipt| {
            clause(text(receipt, "clauseId")).is_some_and(|entry| {
                source_kind(text(entry, "kind")) && number(receipt, "/period").unwrap_or_default() < periods(entry)
            })
        })
}

// ts: validateMonitoredPublicSnapshot
pub(super) fn validate_monitored_snapshot(value: &Value) -> EngineResult<()> {
    let invalid = || EngineError::Rejected("Invalid public monitored snapshot schema or policy.".to_owned());
    let object = value.as_object().ok_or_else(invalid)?;
    if object.get("policyVersion").is_none_or(|version| version != POLICY_VERSION)
        || object.keys().any(|key| !matches!(key.as_str(), "policyVersion" | "contracts" | "commitmentSequences"))
        || !plain_fields(value)
    {
        return Err(invalid());
    }
    let contracts = object.get("contracts").and_then(Value::as_array).ok_or_else(invalid)?;
    for contract in contracts {
        serde_json::from_value::<MonitoredContract>(contract.clone()).map_err(|_| invalid())?;
    }
    if !unique(items(value, "/commitmentSequences").iter().map(|entry| text(entry, "key"))) {
        return reject("Duplicate public monitored commitment timing.");
    }
    if !unique(contracts.iter().map(|entry| text(entry, "id")))
        || !unique(contracts.iter().map(|entry| text(entry, "contextId")))
        || !contracts.iter().all(coherent)
    {
        return reject("Invalid public monitored contract dependencies or receipts.");
    }
    Ok(())
}

// ts: hydrate (nativePublicState): public source memories are projected card records.
fn hydrate(value: &mut Value) {
    match value {
        Value::Array(list) => list.iter_mut().for_each(hydrate),
        Value::Object(object) => {
            if object.get("definitionId").is_some_and(Value::is_string)
                && object.get("entryGeneration").is_some_and(Value::is_number)
                && object.get("zone").is_some_and(Value::is_string)
            {
                let id = object.get("id").and_then(Value::as_str).unwrap_or_default();
                let secret = json!(format!("simulation-{id}"));
                object.insert("secretKey".into(), secret);
                object.entry("storedInstanceIds").or_insert_with(|| json!([]));
            }
            object.values_mut().for_each(hydrate);
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
    }
}

fn trailing_serial(id: &str) -> i64 {
    let digits = id.len() - id.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    id.get(id.len() - digits..).and_then(|tail| tail.parse().ok()).unwrap_or(0)
}

/// The public shapes omit `key` from these records. TypeScript compares the missing key with real ones, which
/// never match; an empty key does the same here.
pub(super) fn blank_omitted_keys(field: &str, value: &mut Value) {
    fn blank(records: Option<&mut Value>) {
        for record in records.and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
            record.entry("key").or_insert_with(|| json!(""));
        }
    }
    match field {
        "actionBans" => blank(Some(value)),
        "operations" => {
            for operation in value.as_array_mut().into_iter().flatten() {
                blank(operation.pointer_mut("/sponsorActionReceipt/discards"));
            }
        }
        _ => {}
    }
}

/// A part of a reconstructed world, read by `read` with redacted `null`s missing from optional fields that
/// cannot hold `null`, and empty in required references: a hidden card's ID finds no card. A `null` in
/// any other required field is a value the typed model cannot hold.
pub(super) fn read_public<T>(mut value: Value, read: impl FnOnce(Value) -> Result<T, serde_json::Error>) -> EngineResult<T> {
    hydrate(&mut value);
    read(value).map_err(|error| {
        if error.to_string().starts_with("invalid type: null") {
            EngineError::Unrepresentable(format!("reconstruction: a redacted required reference: {error}"))
        } else {
            EngineError::InvalidContent(error.to_string())
        }
    })
}

fn read_reconstruction<T: serde::de::DeserializeOwned>(base: Value) -> EngineResult<T> {
    read_public(base, model::read_redacted)
}

/// The deals of a packet's monitored snapshot.
fn public_deals(monitored: &Value) -> Value {
    json!({"contexts": [], "drafts": [], "contracts": monitored.get("contracts"), "processedEventIds": []})
}

pub(super) fn monitored_contracts(monitored: &Value) -> EngineResult<MonitoredDealState> {
    read_public(public_deals(monitored), model::read_redacted)
}

pub(super) fn commitment_sequences(monitored: &Value) -> Vec<Value> {
    items(monitored, "/commitmentSequences").to_vec()
}

impl Engine {
    fn agenda_hidden(&self, reference: Option<&String>) -> EngineResult<bool> {
        let Some(behavior) = get_behavior(reference.map(String::as_str))? else {
            return Ok(false);
        };
        Ok(behavior.agenda.as_ref().is_some_and(|agenda| agenda.hidden))
    }

    /// The definitions of the cards whose faces are known on the table.
    pub(super) fn shown_definitions(&self, visible: &HashSet<&str>) -> HashSet<&str> {
        self.state
            .instances
            .values()
            .filter(|card| visible.contains(card.id.as_str()) && !card.face_down)
            .filter(|card| !matches!(card.zone, model::ZoneName::Hand | model::ZoneName::Deck))
            .map(|card| card.definition_id.as_str())
            .collect()
    }

    fn behavior_reference(&self, id: &str) -> Option<&String> {
        self.content.definition(id).and_then(|d| d.behavior_refs_by_ruleset.get(&self.state.manifest.ruleset_id))
    }

    pub(super) fn shown_behaviors(&self, shown: &HashSet<&str>) -> HashSet<&str> {
        shown.iter().filter_map(|id| self.behavior_reference(id).map(String::as_str)).collect()
    }

    /// Sponsoring a hidden agenda records its true definition in authority history. A packet keeps only
    /// its public occurrence, never the unrevealed identity.
    pub(super) fn definition_concealed(&self, shown: &HashSet<&str>, id: &str) -> EngineResult<bool> {
        if shown.contains(id) {
            return Ok(false);
        }
        match self.content.hidden_agenda(&self.state.manifest.ruleset_id, id) {
            Some(hidden) => Ok(hidden),
            None => self.agenda_hidden(self.behavior_reference(id)),
        }
    }

    /// `usedUnique` and `everEnteredNames` without the cards still concealed.
    pub(super) fn public_history(&self, shown: &HashSet<&str>) -> EngineResult<(Vec<String>, Vec<String>)> {
        let state = &self.state;
        let (mut identities, mut names) = (HashSet::new(), HashSet::new());
        for definition in self.content.definitions() {
            let hidden_conflict =
                definition.primary_type == model::CardType::Conflict && !shown.contains(definition.id.as_str());
            if !hidden_conflict && !self.definition_concealed(shown, &definition.id)? {
                identities.insert(definition.identity_key.as_str());
                names.insert(definition.name.as_str());
            }
        }
        let kept = |list: &[String], known: &HashSet<&str>| -> Vec<String> {
            list.iter().filter(|entry| known.contains(entry.as_str())).cloned().collect()
        };
        Ok((kept(&state.used_unique, &identities), kept(&state.ever_entered_names, &names)))
    }

    // ts: capturePublicState / capturePublicStateFromView
    pub fn capture_public_state(&self, recipient: &str) -> EngineResult<Value> {
        self.capture_public_state_from(recipient, &self.project(recipient)?)
    }

    /// The packet from a view this state projected for `recipient`; another seat's or an older view is refused.
    pub fn capture_public_state_from(&self, recipient: &str, view: &Value) -> EngineResult<Value> {
        self.read_cache.enter(|| self.scoped_capture(recipient, view))
    }

    /// A packet's `world`, without the fields in `unread`.
    fn public_match_fields(
        &self, redact: &mut Redactor<'_>, shown: &HashSet<&str>, unread: &HashSet<String>,
    ) -> EngineResult<Value> {
        let behaviors = self.shown_behaviors(shown);
        let mut world = self.state
            .serialize(Fields::AllBut(unread))
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        let mut history = Vec::new();
        for entry in items(&world, "/sponsoredCardHistory") {
            let mut entry = entry.clone();
            if self.definition_concealed(shown, text(&entry, "definitionId"))?
                && let Some(fields) = entry.as_object_mut()
            {
                fields.insert("definitionId".into(), Value::Null);
            }
            history.push(entry);
        }
        let uses: Vec<Value> = items(&world, "/conflictGameUses")
            .iter()
            .filter(|entry| behaviors.contains(text(entry, "behaviorId")))
            .cloned()
            .collect();
        if let Some(fields) = world.as_object_mut() {
            fields.insert("conflictGameUses".into(), Value::Array(uses));
            if fields.contains_key("sponsoredCardHistory") {
                fields.insert("sponsoredCardHistory".into(), Value::Array(history));
            }
        }
        redact.copy(world, "MatchState")
    }

    fn public_factions(&self, redact: &mut Redactor<'_>) -> EngineResult<Vec<Value>> {
        self.state.factions.iter().map(|seat| redact.copy(to_value(seat)?, "FactionState")).collect()
    }

    /// The `world` and `factions` of the packet `recipient` would get of this match, without the world
    /// fields in `unread`: all the planner's rule fingerprint reads.
    pub fn public_rules(&self, recipient: &str, unread: &[&str]) -> EngineResult<Value> {
        self.read_cache.enter(|| {
            let visible = self.visible_cards(recipient)?;
            let mut left_out = unread_world_keys()?.clone();
            left_out.extend(unread.iter().map(|key| (*key).to_owned()));
            Ok(self.public_rules_of(&visible, &left_out)?.0)
        })
    }

    /// [`Self::public_rules`] of the cards in `visible`, and whether a redaction met an unknown reference.
    pub(super) fn public_rules_of(&self, visible: &HashSet<&str>, unread: &HashSet<String>) -> EngineResult<(Value, bool)> {
        let secrets = Secrets::of(&self.state, visible);
        let mut redact = Redactor { secrets: Some(&secrets), visible: Some(visible), unknown: false };
        let world = self.public_match_fields(&mut redact, &self.shown_definitions(visible), unread)?;
        let factions = self.public_factions(&mut redact)?;
        Ok((json!({"world": world, "factions": factions}), redact.unknown))
    }

    fn scoped_capture(&self, recipient: &str, view: &Value) -> EngineResult<Value> {
        super::repeat_probe::probed!("capture_public_state", self.probe_point(), (recipient, view.to_string()), super::repeat_probe::out_debug, {
        let state = &self.state;
        check_view(state, recipient, view)?;
        let hidden = |card: &Value| card.get("hidden") == Some(&Value::Bool(true));
        let visible = view_cards(view);
        let secrets = Secrets::of(state, &visible);
        let mut redact = Redactor { secrets: Some(&secrets), visible: Some(&visible), unknown: false };
        let mut cards = Vec::new();
        for card in state.instances.values().filter(|card| visible.contains(card.id.as_str())) {
            cards.push(redact.copy(to_value(card)?, "CardInstance")?);
        }
        let mut conflicts = Vec::new();
        for conflict in &state.conflicts {
            let wire = to_value(conflict)?;
            if wire.get("faceDown") != Some(&Value::Bool(true)) || text(&wire, "initiatorSeat") == recipient {
                conflicts.push(redact.copy(wire, "ConflictState")?);
            }
        }
        let shown = self.shown_definitions(&visible);
        let world = self.public_match_fields(&mut redact, &shown, unread_world_keys()?)?;
        let (used, entered) = self.public_history(&shown)?;
        let monitored = self.public_monitored_snapshot()?;
        let mut aftermath = Map::new();
        for play in &state.aftermath_plays {
            aftermath.insert(play.id.clone(), Value::Array(redact.aftermath_effects(play)?));
        }
        let factions = self.public_factions(&mut redact)?;
        let continuation = match &state.pending {
            Some(pending)
                if pending.chooser_seat == recipient
                    && pending.resume.get("flow").is_some_and(|flow| flow == "action") =>
            {
                "ordinary-action"
            }
            Some(_) => "boundary",
            None => "none",
        };
        let mut stored = Map::new();
        for card in state.instances.values() {
            let count = card.stored_instance_ids.len();
            if visible.contains(card.id.as_str()) && count > 0 {
                stored.insert(card.id.clone(), json!(count));
            }
        }
        let concealed_cards = items(view, "/cards").iter().filter(|card| hidden(card)).count();
        let field = |key: &str| view.get(key).cloned().unwrap_or(Value::Null);
        let mut packet = json!({
            "schema": "b5.public-state.v1",
            "binding": {
                "recipient": recipient,
                "version": field("version"),
                "manifestHash": state.manifest.manifest_hash,
                "decisionId": state.pending.as_ref().map(|pending| pending.decision_id.clone()),
            },
            "manifest": field("manifest"),
            "world": world,
            "history": {"usedUnique": used, "everEnteredNames": entered},
            "aftermathEffects": aftermath,
            "factions": factions,
            "cards": cards,
            "conflicts": conflicts,
            "decision": field("pending"),
            "continuation": continuation,
            "unknown": {
                "hands": field("opponentHandCounts"),
                "decks": field("deckCounts"),
                "stored": stored,
                "concealedCards": concealed_cards,
                "references": redact.unknown,
            },
        });
        if let (Some(monitored), Some(fields)) = (monitored, packet.as_object_mut()) {
            fields.insert("monitored".into(), monitored);
        }
        Ok(packet)
        })
    }

    /// ts: nativePublicState. `self.state` is the fresh state TypeScript builds for the packet's
    /// factions (match setup stays with the caller); the result is the analysis world.
    pub fn reconstruct_public_state(mut self, packet: &Value, expected: &Value) -> EngineResult<MatchState> {
        let bound = packet.get("binding").unwrap_or(&Value::Null);
        if text(packet, "schema") != "b5.public-state.v1"
            || packet.pointer("/manifest/manifestHash") != bound.get("manifestHash")
            || ["recipient", "version", "manifestHash", "decisionId"]
                .iter()
                .any(|key| bound.get(key) != expected.get(key))
        {
            return reject("Stale or incompatible public reconstruction.");
        }
        let recipient = text(bound, "recipient").to_owned();
        let mut check = Redactor::default();
        let mut factions = Vec::new();
        for seat in items(packet, "/factions") {
            factions.push(check.copy(seat.clone(), "FactionState")?);
        }
        let mut base = to_value(&self.state)?;
        let fields = base.as_object_mut().ok_or(EngineError::Invariant("a state is an object"))?;
        if let Value::Object(world) = check.copy(packet.get("world").cloned().unwrap_or(Value::Null), "MatchState")? {
            fields.extend(world);
        }
        let effect = shapes()?.pointer("/roots/EffectOp").ok_or(EngineError::Invariant("no EffectOp shape"))?;
        if let Some(plays) = fields.get_mut("aftermathPlays").and_then(Value::as_array_mut) {
            for play in plays {
                let saved = packet.get("aftermathEffects").and_then(|all| all.get(text(play, "id")));
                let Some(mut ops) = saved.and_then(Value::as_array).cloned() else {
                    return reject("Missing public aftermath effects.");
                };
                for op in &mut ops {
                    check.project_or_null(op, effect, &Path::Root("aftermath-effect"))?;
                }
                if let Some(play) = play.as_object_mut() {
                    play.insert("opsJson".into(), json!(Value::Array(ops).to_string()));
                }
            }
        }
        for key in ["usedUnique", "everEnteredNames"] {
            let saved = packet.get("history").and_then(|history| history.get(key));
            fields.insert(key.into(), saved.cloned().unwrap_or_else(|| json!([])));
        }
        fields.insert("matchId".into(), json!("public-state-analysis"));
        fields.insert("factions".into(), Value::Array(factions));
        let mut instances = Map::new();
        for entry in items(packet, "/cards") {
            let mut card = check.copy(entry.clone(), "CardInstance")?;
            let (id, zone) = (text(&card, "id").to_owned(), text(&card, "zone").to_owned());
            if self.content.definition(text(&card, "definitionId")).is_none() {
                return reject("Unknown reconstructed card definition.");
            }
            let foreign_hand = zone == "hand" && text(&card, "ownerSeat") != recipient;
            let Some(card_fields) = card.as_object_mut() else {
                return reject("Invalid public object at CardInstance.");
            };
            card_fields.insert("secretKey".into(), json!(format!("simulation-{id}")));
            card_fields.insert("storedInstanceIds".into(), json!([]));
            if foreign_hand {
                card_fields.insert("revealedHandKey".into(), json!(format!("simulation-{id}")));
            }
            if instances.insert(id, card).is_some() {
                return reject("Duplicate reconstructed card reference.");
            }
        }
        fields.insert("instances".into(), Value::Object(instances));
        let mut conflicts = Vec::new();
        for conflict in items(packet, "/conflicts") {
            conflicts.push(check.copy(conflict.clone(), "ConflictState")?);
        }
        fields.insert("conflicts".into(), Value::Array(conflicts));
        hydrate(&mut base);
        for (key, value) in base.as_object_mut().into_iter().flatten() {
            blank_omitted_keys(key, value);
        }
        let mut sequences = Vec::new();
        if let Some(monitored) = packet.get("monitored") {
            validate_monitored_snapshot(monitored)?;
            sequences = commitment_sequences(monitored);
            if let Some(fields) = base.as_object_mut() {
                fields.insert("monitoredDeals".into(), public_deals(monitored));
            }
        }
        *self.state = read_reconstruction(base)?;
        self.prime_monitored_public_state_with(&sequences)?;
        self.state.next_serial = self.next_public_serial();
        self.state.pending = None;
        if text(packet, "continuation") == "ordinary-action" {
            self.state.pending = action_choice(&recipient, packet.pointer("/decision/decision"))?;
        }
        Ok(*self.state)
    }

    /// The last steps of [`Self::reconstruct_public_state`], for a state without a choice.
    pub(super) fn finish_seat_world(&mut self, sequences: &[Value]) -> EngineResult<()> {
        self.prime_monitored_public_state_with(sequences)?;
        self.state.next_serial = self.next_public_serial();
        self.state.pending = None;
        Ok(())
    }

    fn next_public_serial(&self) -> i64 {
        let state = &self.state;
        let ids = state.conflicts.iter().map(|conflict| conflict.id.as_str())
            .chain(state.source_actions.iter().flatten().map(|action| action.id.as_str()))
            .chain(state.operations.iter().map(|operation| operation.id.as_str()))
            .chain(state.instances.values().map(|card| card.id.as_str()));
        1 + ids.map(trailing_serial).max().unwrap_or(0).max(0)
    }

    // ts: Engine.primeMonitoredPublicState, with the recipient's public commitment timing
    pub(super) fn prime_monitored_public_state_with(&mut self, sequences: &[Value]) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() {
            return Ok(());
        }
        self.state.monitored_seen = None;
        self.prime_monitored_public_state()?;
        if sequences.is_empty() {
            return Ok(());
        }
        let actual: HashMap<String, String> = self.public_commitments()?.into_iter().collect();
        let mut seen = HashSet::new();
        for entry in sequences {
            let key = text(entry, "key");
            let actor = entry.get("actor").and_then(Value::as_str);
            let sequence = number(entry, "/sequence");
            if !seen.insert(key)
                || actual.get(key).map(String::as_str) != actor
                || sequence.is_none_or(|n| n < 0 || n > self.state.sequence)
            {
                return reject("Invalid public monitored commitment timing.");
            }
        }
        if let Some(primed) = self.state.monitored_seen.as_mut() {
            for commitment in &mut primed.commitments {
                let given = sequences
                    .iter()
                    .find(|entry| text(entry, "key") == commitment.key && text(entry, "actor") == commitment.actor);
                commitment.sequence = given.and_then(|entry| number(entry, "/sequence")).unwrap_or(0);
            }
        }
        Ok(())
    }
}

/// A view `capture_public_state_from` accepts: of `recipient`, at this state's version, manifest and decision.
pub(super) fn check_view(state: &MatchState, recipient: &str, view: &Value) -> EngineResult<()> {
    if view.get("recipient").and_then(Value::as_str) != Some(recipient)
        || view.get("version").and_then(Value::as_i64) != Some(state.version)
        || view.pointer("/manifest/manifestHash").and_then(Value::as_str) != Some(state.manifest.manifest_hash.as_str())
        || view.pointer("/pending/decisionId").and_then(Value::as_str)
            != state.pending.as_ref().map(|pending| pending.decision_id.as_str())
    {
        return reject("Stale or incompatible native reconstruction view.");
    }
    if !state.factions.iter().any(|seat| seat.seat_id == recipient) {
        return reject("Unknown reconstruction recipient.");
    }
    Ok(())
}

/// The cards a view shows face up: those a packet carries.
pub(super) fn view_cards(view: &Value) -> HashSet<&str> {
    let hidden = |card: &Value| card.get("hidden") == Some(&Value::Bool(true));
    items(view, "/cards")
        .iter()
        .chain(items(view, "/hand"))
        .filter(|card| !hidden(card) && !text(card, "definitionId").is_empty())
        .map(|card| text(card, "viewRef"))
        .collect()
}

/// The ordinary action choice a rebuilt state keeps: `recipient`'s, from a view's `pending.decision`.
pub(super) fn action_choice(recipient: &str, decision: Option<&Value>) -> EngineResult<Option<model::PendingChoice>> {
    let Some(decision) = decision.filter(|decision| text(decision, "chooserSeat") == recipient) else {
        return Ok(None);
    };
    let pick = |key: &str| decision.get(key).cloned().unwrap_or(Value::Null);
    let options: Vec<Value> = items(decision, "/options")
        .iter()
        .map(|option| json!({"id": option.get("id"), "label": option.get("label")}))
        .collect();
    let pending = json!({
        "decisionId": pick("decisionId"), "chooserSeat": recipient, "kind": pick("kind"),
        "optional": pick("optional"), "visibility": "public", "prompt": pick("prompt"),
        "publicPrompt": pick("prompt"), "options": options, "min": pick("min"), "max": pick("max"),
        "resume": {"flow": "action"},
    });
    serde_json::from_value(pending).map(Some).map_err(|error| EngineError::InvalidContent(error.to_string()))
}

/// Whether a packet of this state for `recipient` continues an ordinary action (its `continuation`).
pub(super) fn ordinary_action(state: &MatchState, recipient: &str) -> bool {
    state.pending.as_ref().is_some_and(|pending| {
        pending.chooser_seat == recipient && pending.resume.get("flow").is_some_and(|flow| flow == "action")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::OperationRecord;

    fn operation(source: Value) -> Value {
        json!({"id": "op-1", "kind": "damage", "seatId": "seat-1", "amount": 1, "reversible": true,
            "reversed": false, "sourceInstanceId": source, "retrievalHandKey": null})
    }

    #[test]
    fn a_redacted_operation_source_reads_as_missing() -> EngineResult<()> {
        assert!(serde_json::from_value::<OperationRecord>(operation(Value::Null)).is_err());
        let read: OperationRecord = read_reconstruction(operation(Value::Null))?;
        assert_eq!(read.source_instance_id, None);
        assert_eq!(read.retrieval_hand_key, Some(None));
        let kept: OperationRecord = read_reconstruction(operation(json!("inst-3")))?;
        assert_eq!(kept.source_instance_id.as_deref(), Some("inst-3"));
        Ok(())
    }

    #[test]
    fn an_unreviewed_card_field_is_refused() {
        // The typed state cannot hold such a field, so no case reaches this check.
        let copied = Redactor::default().copy(json!({"unreviewed": "not-approved"}), "CardInstance");
        assert!(
            matches!(&copied, Err(EngineError::Rejected(message)) if message == "Unreviewed public field at CardInstance.unreviewed."),
            "{copied:?}"
        );
    }

    #[test]
    fn the_world_keys_left_unserialized_never_reach_the_packet() -> EngineResult<()> {
        let keys = unread_world_keys()?;
        assert!(keys.contains("instances") && keys.contains("receipts") && keys.contains("events"));
        let secrets = Secrets::new(["x"]);
        let mut empty = Redactor { secrets: Some(&secrets), ..Redactor::default() };
        let without = empty.copy(json!({}), "MatchState")?;
        for key in keys {
            let mut redact = Redactor { secrets: Some(&secrets), ..Redactor::default() };
            let with = redact.copy(json!({ key.as_str(): "x" }), "MatchState")?;
            assert_eq!(with, without, "{key}");
            assert!(!redact.unknown, "{key}");
        }
        Ok(())
    }

    #[test]
    fn a_secret_next_to_a_colon_is_found_as_by_substring_search() {
        let secrets = HashSet::from(["inst-1", "inst-12", "k", "a:b", "é"]);
        let substring = |value: &str| {
            secrets.contains(value)
                || value.contains(':')
                    && secrets.iter().any(|secret| {
                        value.match_indices(*secret).any(|(at, _)| {
                            value.get(..at).is_some_and(|head| head.ends_with(':'))
                                || value.get(at + secret.len()..).is_some_and(|tail| tail.starts_with(':'))
                        })
                    })
        };
        for value in [
            "inst-1", "inst-1:x", "x:inst-1", "x:inst-12", "x:inst-123", "inst-12:", ":inst-1", "xinst-1:y", "x:yinst-1",
            "a:b", "a:b:c", "za:b", "k", "x:k", "kk:", "é:", ":é", "xé:", "::", ":", "", "inst-2:inst-3", "x:inst-1z",
        ] {
            assert_eq!(Secrets::new(secrets.iter().copied()).match_text(value), substring(value), "{value:?}");
        }
        let path = Path::Item(&Path::Field(&Path::Root("MatchState"), "conflicts"), 2);
        assert_eq!(path.to_string(), "MatchState.conflicts[2]");
    }

    #[test]
    fn an_omitted_key_reads_as_empty() {
        let mut bans = json!([{"id": "ban-1"}, {"id": "ban-2", "key": "kept"}]);
        blank_omitted_keys("actionBans", &mut bans);
        assert_eq!(bans, json!([{"id": "ban-1", "key": ""}, {"id": "ban-2", "key": "kept"}]));
    }

    #[test]
    fn a_redacted_required_reference_reads_as_empty() -> EngineResult<()> {
        // A participant that went back to a hidden hand, as an aftermath still remembers it.
        let commitment = json!({"instanceId": null, "seatId": "seat-2", "role": "support"});
        let mut value = operation(json!("inst-3"));
        value["id"] = Value::Null;
        assert_eq!(read_reconstruction::<OperationRecord>(value)?.id, "");
        let read: model::JsRecord<Vec<std::collections::BTreeMap<String, String>>> =
            read_reconstruction(json!({"commitments": [commitment]}))?;
        let id = read.get("commitments").and_then(|all| all.first()).and_then(|entry| entry.get("instanceId"));
        assert_eq!(id.map(String::as_str), Some(""));
        Ok(())
    }

    #[test]
    fn a_redacted_required_amount_is_unrepresentable() {
        let mut value = operation(json!("inst-3"));
        value["amount"] = Value::Null;
        let read = read_reconstruction::<OperationRecord>(value);
        assert!(
            matches!(&read, Err(EngineError::Unrepresentable(message)) if message.starts_with("reconstruction: a redacted required reference")),
            "{read:?}"
        );
    }
}

#[cfg(test)]
#[path = "monitored_public_state_tests.rs"]
mod monitored_public_state_tests;
