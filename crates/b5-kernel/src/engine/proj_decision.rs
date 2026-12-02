//! Seat projection: decision context (side conflict, inspected cards, Gestalt allocation).
use super::{
    Engine,
    error::{EngineError, EngineResult},
    zones::js_string,
};
use crate::model::{
    ChoiceOptionDamageAllocation, JsNumber, PendingChoice, PendingChoiceVisibility, SevereOrNormal, ZoneName, js,
};
use serde_json::Value;
use std::collections::BTreeMap;

/// `String(value ?? "")`: a missing or null value is the empty string, not `"undefined"`.
fn nullish_string(value: Option<&Value>) -> EngineResult<String> {
    match value {
        None | Some(Value::Null) => Ok(String::new()),
        other => js_string(other),
    }
}

/// `Number(text)` for the plain forms a command can carry: optional ASCII whitespace around
/// decimal digits, or an empty string (0). Anything else is left to the TypeScript engine.
fn js_number_text(text: &str) -> EngineResult<f64> {
    let trimmed = text.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\u{b}' | '\u{c}' | '\r'));
    if trimmed.is_empty() {
        return Ok(0.0);
    }
    if trimmed.bytes().all(|byte| byte.is_ascii_digit())
        && let Ok(number) = trimmed.parse::<f64>()
    {
        return Ok(number);
    }
    Err(EngineError::Unsupported("Number() of a string other than decimal digits"))
}

/// `Number(value)` for a loose JSON value; a missing value is `undefined`, which is NaN.
fn js_number(value: Option<&Value>) -> EngineResult<f64> {
    Ok(match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => js_number_text(text)?,
        Some(_) => return Err(EngineError::Unsupported("Number() of an array or object")),
    })
}

/// The `ZoneName` whose TypeScript string is `name`, for the zones an inspection can name.
fn zone_named(name: &str) -> Option<ZoneName> {
    match name {
        "deck" => Some(ZoneName::Deck),
        "hand" => Some(ZoneName::Hand),
        "support" => Some(ZoneName::Support),
        _ => None,
    }
}

impl Engine {
    // ts: Engine.pendingSideConflictId
    pub(crate) fn pending_side_conflict_id(&self, pending: &PendingChoice) -> EngineResult<Option<String>> {
        let flow = nullish_string(pending.resume.get("flow"))?;
        if flow == "participation-side" {
            let action = nullish_string(pending.resume.get("action"))?;
            let parts: Vec<&str> = action.split(':').collect();
            return Ok(parts.get(2..).filter(|rest| !rest.is_empty()).map(|rest| rest.join(":")));
        }
        if flow == "activate-group-support-side" || flow == "event-strength-choice" {
            return Ok(match pending.resume.get("targetId") {
                Some(Value::String(target)) => Some(target.clone()),
                _ => None,
            });
        }
        if flow == "tension-fleet-support" || flow == "strength-participation" {
            let mut ids: Vec<&str> = Vec::new();
            for id in pending
                .options
                .iter()
                .filter_map(|option| option.conflict_id.as_deref())
                .filter(|id: &&str| js::truthy_str(Some(*id)))
            {
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
            return Ok(if ids.len() == 1 { ids.first().map(|id| (*id).to_owned()) } else { None });
        }
        Ok(None)
    }

    // ts: Engine.inspectionChoiceCards
    /// The (option ID, card instance ID) pairs of the inspected cards that are still where the
    /// inspection left them, in option order.
    pub(crate) fn inspection_choice_cards(&self, pending: &PendingChoice) -> EngineResult<Vec<(String, String)>> {
        let zone = match pending.resume.get("flow").and_then(Value::as_str) {
            Some("inspection-order" | "inspection-bottom" | "retain-top-entry") => Some(ZoneName::Deck),
            Some("inspected-hand-entry" | "inspection-keep-event" | "inspection-hand-top") => Some(ZoneName::Hand),
            Some("follow-discard") => match pending.resume.get("zone") {
                Some(Value::String(name)) => zone_named(name),
                _ => None,
            },
            Some("conflict-verdict-choice") => match pending.resume.get("mode").and_then(Value::as_str) {
                Some("deep-scan") => Some(ZoneName::Hand),
                Some("no-surprises") => Some(ZoneName::Support),
                _ => None,
            },
            _ => None,
        };
        let (Some(zone), PendingChoiceVisibility::Chooser, Some(Value::Array(entries))) =
            (zone, pending.visibility, pending.resume.get("entries"))
        else {
            return Ok(Vec::new());
        };

        // Map semantics: a later entry with the same id replaces an earlier one.
        let mut inspected: BTreeMap<&str, &Value> = BTreeMap::new();
        for entry in entries {
            if !entry.is_object() {
                return Err(EngineError::Unsupported("inspectionChoiceCards: entry that is not an object"));
            }
            if let Some(Value::String(id)) = entry.get("id") {
                inspected.insert(id.as_str(), entry);
            }
        }

        let mut cards = Vec::new();
        for option in &pending.options {
            let Some(entry) = inspected.get(option.id.as_str()) else {
                continue;
            };
            let Some(card) = self.state.instances.get(option.id.as_str()) else {
                continue;
            };
            let key_matches = matches!(entry.get("key"), Some(Value::String(key)) if *key == card.secret_key);
            let generation_matches = matches!(
                entry.get("generation"),
                Some(Value::Number(generation)) if generation.as_f64() == Some(card.entry_generation as f64)
            );
            if card.zone == zone && key_matches && generation_matches {
                cards.push((option.id.clone(), card.id.clone()));
            }
        }
        Ok(cards)
    }

    // ts: Engine.gestaltAllocationPreview
    pub(crate) fn gestalt_allocation_preview(&self, pending: &PendingChoice, option_id: &str) -> EngineResult<Option<Value>> {
        if pending.resume.get("flow").and_then(Value::as_str) != Some("gestalt-allocation")
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let Some(batch) = self.state.attack_damage_batch.as_ref() else {
            return Ok(None);
        };
        let Some(proposal) = usize::try_from(batch.index).ok().and_then(|index| batch.proposals.get(index)) else {
            return Ok(None);
        };
        let proposal_matches = matches!(pending.resume.get("proposalId"), Some(Value::String(id)) if *id == proposal.id);
        if !proposal_matches || proposal.kind != SevereOrNormal::Normal {
            return Ok(None);
        }

        let stage_is_amount = pending.resume.get("stage").and_then(Value::as_str) == Some("amount");
        let amount = if stage_is_amount {
            js_number_text(option_id)?
        } else if option_id == "keep" {
            js_number(pending.resume.get("remaining"))?
        } else {
            1.0
        };
        let target_key = if stage_is_amount {
            js_string(pending.resume.get("targetId"))?
        } else if option_id == "keep" {
            proposal.recipient_id.clone()
        } else {
            option_id.to_owned()
        };
        let Some(target) = self.state.instances.get(target_key.as_str()) else {
            return Ok(None);
        };
        if !self.in_play(target) || !amount.is_finite() || amount.fract() != 0.0 {
            return Ok(None);
        }

        let remaining = js_number(pending.resume.get("remaining"))?;
        let allocations: &[Value] = match pending.resume.get("allocations") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(items)) => items,
            Some(_) => return Err(EngineError::Unsupported("gestaltAllocationPreview: allocations that are not an array")),
        };
        let mut allocated = 0.0;
        for allocation in allocations {
            if !allocation.is_object() {
                return Err(EngineError::Unsupported("gestaltAllocationPreview: allocation that is not an object"));
            }
            let id_matches = matches!(allocation.get("id"), Some(Value::String(id)) if *id == target.id);
            let generation_matches = matches!(
                allocation.get("generation"),
                Some(Value::Number(generation)) if generation.as_f64() == Some(target.entry_generation as f64)
            );
            if id_matches && generation_matches {
                let Some(Value::Number(amount)) = allocation.get("amount") else {
                    return Err(EngineError::Unsupported("gestaltAllocationPreview: a non-numeric allocated amount"));
                };
                allocated += amount.as_f64().unwrap_or(f64::NAN);
            }
        }
        let damage = target.normal_damage as f64 + allocated;
        let threshold = self.neutralization_threshold(target)?;

        let preview = ChoiceOptionDamageAllocation {
            target_ref: target.id.clone(),
            seat_id: target.controller_seat.clone(),
            amount: JsNumber(amount),
            remaining: JsNumber(remaining),
            damage: JsNumber(damage),
            threshold: JsNumber(threshold),
        };
        serde_json::to_value(&preview)
            .map(Some)
            .map_err(|error| EngineError::Unrepresentable(format!("a gestalt allocation preview: {error}")))
    }
}
