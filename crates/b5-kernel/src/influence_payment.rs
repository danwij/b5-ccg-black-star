//! Select a payment before the engine mutates balances or consumes grants.

#[cfg(feature = "resident")]
use serde_json::{Value, json};

#[derive(Debug, PartialEq)]
#[repr(u32)]
pub enum PaymentRejection {
    Balance = 1,
    IncorrectTotal = 2,
    InsufficientInfluence = 3,
}

pub fn plan_influence_payment(
    amount: f64,
    available_ordinary: f64,
    available_temporary: f64,
    spendable_under_limit: f64,
    split: Option<(f64, f64)>,
) -> Result<(f64, f64), PaymentRejection> {
    if amount > spendable_under_limit {
        return Err(PaymentRejection::Balance);
    }

    let (ordinary, temporary) = split.unwrap_or_else(|| {
        // JavaScript Math.min propagates NaN and favors negative zero.
        let ordinary = if available_ordinary.is_nan() || amount.is_nan() {
            f64::NAN
        } else if available_ordinary == 0.0 && amount == 0.0 {
            if available_ordinary.is_sign_negative() || amount.is_sign_negative() {
                -0.0
            } else {
                0.0
            }
        } else {
            available_ordinary.min(amount)
        };
        (ordinary, amount - ordinary)
    });
    if ordinary + temporary != amount {
        return Err(PaymentRejection::IncorrectTotal);
    }
    if ordinary > available_ordinary || temporary > available_temporary {
        return Err(PaymentRejection::InsufficientInfluence);
    }
    Ok((ordinary, temporary))
}

#[cfg(feature = "resident")]
fn exact_units(value: f64) -> Option<i64> {
    if !value.is_finite() {
        return None;
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a saturating conversion; the round trip below keeps only exact integers"
    )]
    let units = value as i64;
    (units as f64 == value).then_some(units)
}

#[cfg(feature = "resident")]
/// Ordinary influence is spent before a For the Good allowance.
pub(crate) fn plan_basic_spend(seat: &Value, amount: i64) -> Option<(i64, i64)> {
    if amount < 0 {
        return None;
    }
    if amount == 0 {
        return Some((0, 0));
    }
    let available = seat["influenceRating"]
        .as_i64()?
        .checked_sub(seat["appliedInfluence"].as_i64()?)?;
    if available < 0 {
        return None;
    }
    let temporary = seat
        .get("temporaryInfluence")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if temporary < 0 {
        return None;
    }
    let (ordinary, temporary_spent) = plan_influence_payment(
        amount as f64,
        available as f64,
        temporary as f64,
        f64::INFINITY,
        None,
    )
    .ok()?;
    let ordinary = exact_units(ordinary)?;
    let temporary_spent = exact_units(temporary_spent)?;
    (ordinary.checked_add(temporary_spent)? == amount).then_some((ordinary, temporary_spent))
}

#[cfg(feature = "resident")]
/// A receipt's ordinary and temporary parts must add up to its amount.
pub(crate) fn influence_split(receipt: &Value, amount: i64) -> Option<(i64, i64)> {
    let ordinary = receipt["ordinary"].as_i64()?;
    let temporary = receipt["temporary"].as_i64()?;
    (ordinary >= 0 && temporary >= 0 && ordinary.checked_add(temporary)? == amount)
        .then_some((ordinary, temporary))
}

#[cfg(feature = "resident")]
/// Reduce the active scheduled influence rows that funded `temporary`.
pub(crate) fn consume_scheduled_temporary(
    seat: &mut Value,
    temporary: i64,
    charge_continuity: bool,
) -> Result<(), crate::KernelError> {
    if temporary == 0 {
        return Ok(());
    }
    if temporary < 0 {
        return Err(crate::KernelError::InvalidSnapshot("temporary influence"));
    }
    let invalid = || crate::KernelError::InvalidSnapshot("temporary influence");
    let current = seat["temporaryInfluence"].as_i64().ok_or_else(invalid)?;
    let next = current.checked_sub(temporary).ok_or_else(invalid)?;
    let mut left = temporary;
    let rows = seat
        .get_mut("scheduledInfluence")
        .and_then(Value::as_array_mut)
        .ok_or_else(invalid)?;
    for row in rows.iter_mut() {
        if left == 0 {
            break;
        }
        if row["activated"] != true || row.get("purpose").is_some() || row["suspended"] == true {
            continue;
        }
        let remaining = row["remaining"].as_i64().ok_or_else(invalid)?;
        if remaining < 0 {
            return Err(invalid());
        }
        let used = left.min(remaining);
        row["remaining"] = (remaining - used).into();
        left -= used;
    }
    if left != 0 {
        return Err(invalid());
    }
    seat["temporaryInfluence"] = next.into();
    if charge_continuity {
        let invalid = || crate::KernelError::InvalidSnapshot("continuity application");
        let applied = seat
            .pointer_mut("/continuityApplication/applied")
            .ok_or_else(invalid)?;
        let paid = applied.as_i64().ok_or_else(invalid)?;
        *applied = paid.checked_add(temporary).ok_or_else(invalid)?.into();
    }
    Ok(())
}

#[cfg(feature = "resident")]
pub(crate) fn ordinary_payment_receipt(
    actor: &str,
    serial: u64,
    sequence: u64,
    turn: u64,
    amount: u64,
) -> Value {
    json!({"id":format!("payment-{serial}"),"actor":actor,"payer":actor,"amount":amount,
        "ordinary":amount,"temporary":0,"restricted":[],"turn":turn,"sequence":sequence,"refunded":false})
}
