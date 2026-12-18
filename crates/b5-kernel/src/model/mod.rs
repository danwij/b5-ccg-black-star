//! The typed match state (Rust port plan, phase 1 step 3).
//!
//! `generated.rs` is produced from the TypeScript `MatchState` type by
//! `tools/kernel-parity/rust-model.mjs`; this module holds the hand-written support it uses.
//! Records are [`JsRecord`]s, insertion-ordered maps that refuse array-index keys (JavaScript
//! would enumerate those first); structs reject fields the types do not declare; and
//! optional fields keep missing and `null` apart:
//!
//! | TypeScript          | Rust                | Missing | `null`        |
//! | ------------------- | ------------------- | ------- | ------------- |
//! | `field: T`          | `T`                 | error   | error         |
//! | `field: T \| null`  | `Option<T>`         | error   | `None`        |
//! | `field?: T`         | `Option<T>`         | `None`  | error         |
//! | `field?: T \| null` | `Option<Option<T>>` | `None`  | `Some(None)`  |
//! | `unknown`           | `Value`             | error   | `Value::Null` |

// Kept byte-for-byte as generated, so `rust-model.mjs --check` can compare it.
#[rustfmt::skip]
mod generated;
pub mod js;

pub use generated::*;
pub use js::{ArrayIndexKey, JsNumber, JsRecord};

use serde::de::value::{MapDeserializer, SeqDeserializer};
use serde::de::{IntoDeserializer, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::Value;
use std::cell::Cell;

/// Reads an optional field that is present. A missing field takes the `default` instead, so only
/// a present value reaches this function, and `null` is read as the inner type's `null` (an error
/// for non-nullable types, `Some(None)` for nullable ones).
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    if !REDACTED_NULLS.with(Cell::get) {
        return T::deserialize(deserializer).map(Some);
    }
    // A redacted `null` in a field that cannot hold one reads as missing; a nullable field keeps it.
    let value = Value::deserialize(deserializer)?;
    let null = value.is_null();
    let read = if null { T::deserialize(value) } else { T::deserialize(Redacted(value)) };
    match read {
        Ok(read) => Ok(Some(read)),
        Err(_) if null => Ok(None),
        Err(error) => Err(serde::de::Error::custom(error)),
    }
}

thread_local! {
    /// Set only while [`MatchState::from_redacted_value`] reads a public reconstruction.
    static REDACTED_NULLS: Cell<bool> = const { Cell::new(false) };
}

/// Read `T` with [`MatchState::from_redacted_value`]'s treatment of redacted `null`s.
pub fn read_redacted<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, serde_json::Error> {
    REDACTED_NULLS.with(|flag| flag.set(true));
    let _reset = RedactedNulls;
    T::deserialize(Redacted(value))
}

/// [`read_redacted`] for a field that may be missing: a redacted `null` it cannot hold reads as missing.
pub fn read_redacted_optional<T: serde::de::DeserializeOwned>(value: Value) -> Result<Option<T>, serde_json::Error> {
    REDACTED_NULLS.with(|flag| flag.set(true));
    let _reset = RedactedNulls;
    present(Redacted(value))
}

/// A redacted value, whose `null` reads as an empty string where a string is required: like
/// TypeScript's `null` there, it is the ID of no card.
struct Redacted(Value);

impl<'de> IntoDeserializer<'de, serde_json::Error> for Redacted {
    type Deserializer = Self;

    fn into_deserializer(self) -> Self {
        self
    }
}

impl<'de> Deserializer<'de> for Redacted {
    type Error = serde_json::Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        match self.0 {
            Value::Array(items) => {
                let mut items = SeqDeserializer::new(items.into_iter().map(Redacted));
                let read = visitor.visit_seq(&mut items)?;
                items.end()?;
                Ok(read)
            }
            Value::Object(fields) => {
                let mut fields = MapDeserializer::new(fields.into_iter().map(|(key, value)| (key, Redacted(value))));
                let read = visitor.visit_map(&mut fields)?;
                fields.end()?;
                Ok(read)
            }
            scalar @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => scalar.deserialize_any(visitor),
        }
    }

    fn deserialize_str<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        self.deserialize_string(visitor)
    }

    fn deserialize_string<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        if self.0.is_null() { visitor.visit_str("") } else { self.deserialize_any(visitor) }
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        if self.0.is_null() { visitor.visit_none() } else { visitor.visit_some(self) }
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(self, _: &'static str, visitor: V) -> Result<V::Value, Self::Error> {
        visitor.visit_newtype_struct(self)
    }

    fn deserialize_enum<V: Visitor<'de>>(
        self,
        name: &'static str,
        variants: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Self::Error> {
        self.0.deserialize_enum(name, variants, visitor)
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char bytes byte_buf unit unit_struct
        seq tuple tuple_struct map struct identifier ignored_any
    }
}

/// Clears [`REDACTED_NULLS`] when the read ends, also on an error.
struct RedactedNulls;

impl Drop for RedactedNulls {
    fn drop(&mut self) {
        REDACTED_NULLS.with(|flag| flag.set(false));
    }
}

/// Reads a required nullable field. Naming a function here also stops serde from treating the
/// missing field as `None`, so a missing field is an error.
fn required_nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

impl PendingChoice {
    /// `pending.resume.flow` when it is a string (the resume payload is untyped until its flow is).
    pub fn flow(&self) -> Option<&str> {
        self.resume.get("flow").and_then(Value::as_str)
    }
}

impl PublicCardMarks {
    /// `marks[mark]`: the value stored for one mark, if any.
    pub fn get(&self, mark: MarkName) -> Option<i64> {
        match mark {
            MarkName::Conspiracy => self.conspiracy,
            MarkName::Destiny => self.destiny,
            MarkName::Doom => self.doom,
            MarkName::Strife => self.strife,
            MarkName::Shadow => self.shadow,
            MarkName::Vorlon => self.vorlon,
        }
    }
}

impl PublicCardAbilities {
    /// `abilities[ability]`: the value stored for one ability, if any.
    pub fn get(&self, ability: AbilityName) -> Option<i64> {
        match ability {
            AbilityName::Diplomacy => self.diplomacy,
            AbilityName::Intrigue => self.intrigue,
            AbilityName::Military => self.military,
            AbilityName::Psi => self.psi,
            AbilityName::Leadership => self.leadership,
        }
    }
}

/// `ABILITIES` in `stats.ts`, in its order.
pub const ABILITIES: [AbilityName; 5] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Military,
    AbilityName::Leadership,
];

// serde's generated readers and writers are compiled again in every crate that calls them, and the
// model's are most of its code. Other crates read and write the model through the functions below,
// which are compiled here once.

/// Plain (non-generic) JSON readers.
macro_rules! json_readers {
    ($($model:ty),+) => {$(
        impl $model {
            pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
                serde_json::from_str(text)
            }

            pub fn from_value(value: Value) -> Result<Self, serde_json::Error> {
                serde_json::from_value(value)
            }
        }
    )+};
}

/// Plain (non-generic) JSON writers.
macro_rules! json_writers {
    ($($model:ty),+) => {$(
        impl $model {
            pub fn to_value(&self) -> Result<Value, serde_json::Error> {
                serde_json::to_value(self)
            }
        }
    )+};
}

json_readers!(MatchCommand);
json_writers!(Behavior, CardDefinition, CommandResult, ConflictBehavior);

impl PendingChoice {
    /// The options as JSON.
    pub fn options_value(&self) -> Result<Value, serde_json::Error> {
        serde_json::to_value(&self.options)
    }
}

impl MonitoredDealState {
    /// Deals that hold only these contracts.
    pub fn from_contracts(contracts: Value) -> Result<Self, serde_json::Error> {
        Ok(Self { contexts: Vec::new(), drafts: Vec::new(), contracts: serde_json::from_value(contracts)?, processed_event_ids: Vec::new() })
    }
}

impl MatchState {
    /// Read a saved state's text.
    pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }

    /// The state's JSON text, as bytes.
    pub fn to_json(&self) -> Result<Vec<u8>, serde_json::Error> {
        serde_json::to_vec(self)
    }

    /// Read a checkpoint as produced by the TypeScript `Engine.snapshot()`.
    pub fn from_value(value: Value) -> Result<Self, serde_json::Error> {
        serde_json::from_value(value)
    }

    /// Read a public reconstruction (ts: nativePublicState), where the redactor has replaced
    /// hidden references with `null`: in an optional field that cannot hold `null` it reads as
    /// missing, as TypeScript's optional reads see no value. Required fields still fail.
    pub fn from_redacted_value(value: Value) -> Result<Self, serde_json::Error> {
        read_redacted(value)
    }

    /// Write the checkpoint back to JSON. Struct fields come out in declaration order, record
    /// entries in insertion order.
    pub fn to_value(&self) -> Result<Value, serde_json::Error> {
        serde_json::to_value(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Serialize;
    use serde_json::json;
    use std::error::Error;

    // The attribute pattern the generator emits for each kind of field.
    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Fields {
        #[serde(rename = "required")]
        required: String,
        #[serde(rename = "nullable", deserialize_with = "required_nullable")]
        nullable: Option<JsNumber>,
        #[serde(
            rename = "optional",
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "present"
        )]
        optional: Option<bool>,
        #[serde(
            rename = "optionalNullable",
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "present"
        )]
        optional_nullable: Option<Option<String>>,
        #[serde(
            rename = "opaque",
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "present"
        )]
        opaque: Option<Value>,
        #[serde(rename = "record")]
        record: JsRecord<JsNumber>,
    }

    fn round_trip(value: Value) -> Result<Value, Box<dyn Error>> {
        let fields: Fields = serde_json::from_value(value)?;
        Ok(serde_json::to_value(fields)?)
    }

    #[test]
    fn keeps_missing_and_null_apart() -> Result<(), Box<dyn Error>> {
        let all = json!({"required":"a","nullable":null,"optional":true,"optionalNullable":null,"opaque":null,"record":{}});
        assert_eq!(round_trip(all.clone())?, all);
        let missing = json!({"required":"a","nullable":2,"record":{}});
        assert_eq!(round_trip(missing.clone())?, missing);
        let fields: Fields = serde_json::from_value(
            json!({"required":"a","nullable":null,"optionalNullable":null,"opaque":null,"record":{}}),
        )?;
        assert_eq!(fields.optional_nullable, Some(None));
        assert_eq!(fields.opaque, Some(Value::Null));
        Ok(())
    }

    #[test]
    fn rejects_missing_required_null_optional_and_unknown_fields() {
        for value in [
            json!({"nullable":null,"record":{}}),
            json!({"required":"a","record":{}}),
            json!({"required":"a","nullable":null,"optional":null,"record":{}}),
            json!({"required":"a","nullable":null,"record":{},"extra":1}),
        ] {
            assert!(
                serde_json::from_value::<Fields>(value.clone()).is_err(),
                "{value}"
            );
        }
    }

    #[test]
    fn keeps_record_insertion_order() -> Result<(), Box<dyn Error>> {
        let value = json!({"required":"a","nullable":null,"record":{"z":1,"a":2,"m":3}});
        let text = serde_json::to_string(&serde_json::from_value::<Fields>(value)?)?;
        assert!(text.ends_with(r#""record":{"z":1,"a":2,"m":3}}"#), "{text}");
        Ok(())
    }

    /// Load each value as `T` and export it again; return the index and reason of each failure.
    fn content_round_trip<T>(values: &[Value]) -> Vec<String>
    where
        T: serde::de::DeserializeOwned + Serialize,
    {
        values
            .iter()
            .enumerate()
            .filter_map(|(index, value)| {
                let typed = match serde_json::from_value::<T>(value.clone()) {
                    Ok(typed) => typed,
                    Err(error) => return Some(format!("{index}: load: {error}")),
                };
                match serde_json::to_value(typed) {
                    // Value equality ignores object key order; record order is kept by JsRecord.
                    Ok(exported) if &exported == value => None,
                    Ok(_) => Some(format!("{index}: exported differently")),
                    Err(error) => Some(format!("{index}: export: {error}")),
                }
            })
            .collect()
    }

    #[test]
    fn every_rule_pack_behavior_round_trips() -> Result<(), Box<dyn Error>> {
        let pack: Value = serde_json::from_str(include_str!(
            "../../../../packages/card-behaviors/src/card-rules.v1.json"
        ))?;
        let behaviors = pack
            .get("behaviors")
            .and_then(Value::as_array)
            .ok_or("the rule pack has no behaviors")?;
        assert!(behaviors.len() > 1000);
        let failures = content_round_trip::<Behavior>(behaviors);
        assert!(
            failures.is_empty(),
            "{} of {}: {:?}",
            failures.len(),
            behaviors.len(),
            &failures[..failures.len().min(10)]
        );
        Ok(())
    }

    /// Every object in `value` (at any depth) with a string `op`.
    fn op_objects<'v>(value: &'v Value, into: &mut Vec<&'v Value>) {
        match value {
            Value::Array(items) => items.iter().for_each(|item| op_objects(item, into)),
            Value::Object(fields) => {
                if fields.get("op").is_some_and(Value::is_string) {
                    into.push(value);
                }
                fields.values().for_each(|field| op_objects(field, into));
            }
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
        }
    }

    #[test]
    fn effect_op_accessor_names_each_rule_pack_op() -> Result<(), Box<dyn Error>> {
        let pack: Value = serde_json::from_str(include_str!(
            "../../../../packages/card-behaviors/src/card-rules.v1.json"
        ))?;
        let mut objects = Vec::new();
        op_objects(&pack, &mut objects);
        let mut checked = 0;
        for object in objects {
            // Other object types also have an `op`; only effect ops are this accessor's concern.
            let Ok(op) = serde_json::from_value::<EffectOp>(object.clone()) else {
                continue;
            };
            assert_eq!(Some(op.op()), object["op"].as_str(), "{object}");
            checked += 1;
        }
        assert!(checked > 1000, "only {checked} effect ops in the rule pack");
        Ok(())
    }

    #[test]
    fn every_generated_catalog_definition_round_trips() -> Result<(), Box<dyn Error>> {
        let catalog: Vec<Value> = serde_json::from_str(include_str!(
            "../../../../packages/card-catalog/src/generated/owner-pool.json"
        ))?;
        assert!(catalog.len() > 1000);
        let failures = content_round_trip::<CardDefinition>(&catalog);
        assert!(
            failures.is_empty(),
            "{} of {}: {:?}",
            failures.len(),
            catalog.len(),
            &failures[..failures.len().min(10)]
        );
        Ok(())
    }
}
