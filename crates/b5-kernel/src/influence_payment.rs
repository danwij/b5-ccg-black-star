//! Select a payment before the engine mutates balances or consumes grants.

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
