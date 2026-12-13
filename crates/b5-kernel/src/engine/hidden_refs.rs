//! Opaque names for cards a seat may not identify (hidden-refs.ts, and `hiddenRef`,
//! `concealHiddenRefs`, `revealHiddenRefs` in engine.ts). They exist only at a table with a
//! private random key; without one every view and command is unchanged.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    random::key_bytes,
};
use crate::model::{CardInstance, JsRecord, MatchCommand, ZoneName};
use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::Sha256;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

const DOMAIN: &[u8] = b"b5/hidden-ref/v1\0";
const INSTANCE: &str = "inst-";
const HIDDEN: &str = "hid-";
/// Digest bytes kept in a name, and the hex digits they make after `hid-`.
const HIDDEN_BYTES: usize = 10;
const HIDDEN_DIGITS: usize = 20;

fn invalid() -> EngineError {
    EngineError::Rejected("Invalid private random state.".to_owned())
}

// ts: hiddenAlias (hidden-refs.ts)
/// `hid-` and the first 20 hex digits of HMAC-SHA256(key, domain || id || 0 || secret key).
fn hidden_alias(key: &[u8; 32], id: &str, secret_key: &str) -> EngineResult<String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).map_err(|_| invalid())?;
    mac.update(DOMAIN);
    mac.update(id.as_bytes());
    mac.update(&[0]);
    mac.update(secret_key.as_bytes());
    let digest = mac.finalize().into_bytes();
    let mut name = String::from(HIDDEN);
    for byte in digest.iter().take(HIDDEN_BYTES) {
        write!(name, "{byte:02x}").map_err(|_| invalid())?;
    }
    Ok(name)
}

/// Replaces every `prefix` + `tail` token, where `tail` measures the token's tail at the start
/// of the rest of the text (0: no token here), as a global JavaScript regex replace does.
fn replace_tokens(
    text: &str,
    prefix: &str,
    tail: impl Fn(&[u8]) -> usize,
    mut replace: impl FnMut(&str) -> EngineResult<Option<String>>,
) -> EngineResult<String> {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(prefix) {
        let (before, from) = rest.split_at(at);
        out.push_str(before);
        let (_, body) = from.split_at(prefix.len());
        let length = tail(body.as_bytes());
        if length == 0 {
            out.push_str(prefix);
            rest = body;
            continue;
        }
        // The prefix and its tail are ASCII, so this is a character boundary.
        let (token, after) = from.split_at(prefix.len() + length);
        match replace(token)? {
            Some(name) => out.push_str(&name),
            None => out.push_str(token),
        }
        rest = after;
    }
    out.push_str(rest);
    Ok(out)
}

/// `/inst-\d+/g`
fn instance_tail(bytes: &[u8]) -> usize {
    bytes.iter().take_while(|byte| byte.is_ascii_digit()).count()
}

/// `/hid-[0-9a-f]{20}/g`
fn hidden_tail(bytes: &[u8]) -> usize {
    let digits = bytes
        .iter()
        .take(HIDDEN_DIGITS)
        .take_while(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        .count();
    if digits == HIDDEN_DIGITS { HIDDEN_DIGITS } else { 0 }
}

// ts: mapStrings (hidden-refs.ts)
/// Every string value and object key through `text`, keeping the order of keys.
fn map_strings(value: &Value, text: &mut impl FnMut(&str) -> EngineResult<String>) -> EngineResult<Value> {
    Ok(match value {
        Value::String(string) => Value::String(text(string)?),
        Value::Array(items) => {
            Value::Array(items.iter().map(|item| map_strings(item, text)).collect::<EngineResult<_>>()?)
        }
        Value::Object(fields) => {
            let mut mapped = Map::with_capacity(fields.len());
            for (key, item) in fields {
                let key = text(key)?;
                mapped.insert(key, map_strings(item, text)?);
            }
            Value::Object(mapped)
        }
        other @ (Value::Null | Value::Bool(_) | Value::Number(_)) => other.clone(),
    })
}

/// Instance ids this view shows together with the card's identity.
fn collect_known(value: &Value, known: &mut HashSet<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| collect_known(item, known)),
        Value::Object(fields) => {
            if let Some(Value::String(view_ref)) = fields.get("viewRef")
                && fields.get("hidden") != Some(&Value::Bool(true))
            {
                known.insert(view_ref.clone());
            }
            if let Some(Value::String(option)) = fields.get("optionId")
                && matches!(fields.get("definitionId"), Some(Value::String(_)))
            {
                known.insert(option.clone());
            }
            fields.values().for_each(|item| collect_known(item, known));
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
    }
}

impl Engine {
    fn hidden_key(&self) -> EngineResult<Option<[u8; 32]>> {
        match self.state.private_random.as_ref() {
            Some(private) => Ok(Some(key_bytes(&private.key).ok_or_else(invalid)?)),
            None => Ok(None),
        }
    }

    // ts: Engine.hiddenRef
    /// What a seat is told in place of a card it may not identify.
    pub(crate) fn hidden_ref(&self, card: &CardInstance) -> EngineResult<String> {
        match self.hidden_key()? {
            Some(key) => hidden_alias(&key, &card.id, &card.secret_key),
            None => Ok(card.secret_key.clone()),
        }
    }

    // ts: Engine.concealHiddenRefs
    /// Last step of every live view: the id of another seat's hidden card becomes its opaque
    /// name, unless this same view shows the card's identity.
    pub(crate) fn conceal_hidden_refs(&self, view: Value, you: Option<&str>) -> EngineResult<Value> {
        let Some(key) = self.hidden_key()? else {
            return Ok(view);
        };
        let mut known = HashSet::new();
        collect_known(&view, &mut known);
        map_strings(&view, &mut |text| {
            if !text.contains(INSTANCE) {
                return Ok(text.to_owned());
            }
            replace_tokens(text, INSTANCE, instance_tail, |id| {
                let Some(card) = self.state.instances.get(id) else {
                    return Ok(None);
                };
                if known.contains(id) {
                    return Ok(None);
                }
                let private_zone =
                    matches!(card.zone, ZoneName::Hand | ZoneName::Deck | ZoneName::Submitted | ZoneName::Crusade);
                let holder = if private_zone { self.zone_seat(card) } else { card.controller_seat.as_str() };
                if Some(holder) == you || !(private_zone || card.face_down || card.zone == ZoneName::Outside) {
                    return Ok(None);
                }
                hidden_alias(&key, &card.id, &card.secret_key).map(Some)
            })
        })
    }

    // ts: Engine.revealHiddenRefs
    /// The command with every opaque name in its arguments turned back into the instance id.
    pub(crate) fn reveal_hidden_refs(&self, command: &MatchCommand) -> EngineResult<Option<MatchCommand>> {
        let Some(key) = self.hidden_key()? else {
            return Ok(None);
        };
        let args = serde_json::to_value(&command.args).map_err(|_| invalid())?;
        if !args.to_string().contains(HIDDEN) {
            return Ok(None);
        }
        let mut ids = HashMap::new();
        for card in self.state.instances.values() {
            ids.insert(hidden_alias(&key, &card.id, &card.secret_key)?, card.id.clone());
        }
        let args = map_strings(&args, &mut |text| {
            if !text.contains(HIDDEN) {
                return Ok(text.to_owned());
            }
            replace_tokens(text, HIDDEN, hidden_tail, |name| Ok(ids.get(name).cloned()))
        })?;
        let args: JsRecord<Value> = serde_json::from_value(args).map_err(|_| invalid())?;
        Ok(Some(MatchCommand { args, ..command.clone() }))
    }
}

#[cfg(test)]
mod tests {
    use super::{hidden_alias, hidden_tail, instance_tail, replace_tokens};

    #[test]
    fn tokens_are_replaced_like_a_global_regex() -> Result<(), Box<dyn std::error::Error>> {
        let upper = |token: &str| Ok(Some(token.to_uppercase()));
        assert_eq!(replace_tokens("a:inst-12:inst-x:inst-3é", "inst-", instance_tail, upper)?, "a:INST-12:inst-x:INST-3é");
        let name = format!("hid-{}", "0a".repeat(10));
        assert_eq!(replace_tokens(&format!("bluff:{name}ff hid-12"), "hid-", hidden_tail, upper)?, format!("bluff:{}ff hid-12", name.to_uppercase()));
        Ok(())
    }

    #[test]
    fn the_alias_matches_the_typescript_engine() -> Result<(), Box<dyn std::error::Error>> {
        // hiddenAlias("5a".repeat(32), "inst-9001", "secret-7") in hidden-refs.ts.
        assert_eq!(hidden_alias(&[0x5a; 32], "inst-9001", "secret-7")?, "hid-2ea9dd88c4332c8b0b80");
        Ok(())
    }
}
