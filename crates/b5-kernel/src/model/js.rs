//! JavaScript value semantics shared by the typed model. Each helper has one definition here.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// A JavaScript `number`: an IEEE 754 double, written to JSON the way `JSON.stringify` writes it
/// for integral values. Integral values below 1e21 in magnitude are written without a fraction or
/// exponent, so `3` stays `3` and `-0` becomes `0`; other finite values use the shortest
/// round-trip form; non-finite values become `null`, as in JavaScript. The exponent spelling of
/// very large or very small fractional values (`1e-7` against JavaScript's `1e-7`, `1.5e300`
/// against `1.5e+300`) is checked by the numeric golden vectors of the round-trip gate.
#[derive(Debug, Clone, Copy, Default, PartialEq, PartialOrd)]
pub struct JsNumber(pub f64);

/// Below this magnitude JavaScript prints an integral number in plain digits.
const PLAIN_INTEGER_LIMIT: f64 = 1e21;

impl JsNumber {
    /// The value as an exact integer when it is integral and within the plain-digit range.
    pub fn as_integer(self) -> Option<i128> {
        let value = self.0;
        if !value.is_finite() || value.fract() != 0.0 || value.abs() >= PLAIN_INTEGER_LIMIT {
            return None;
        }
        // Lossless: an integral f64 below 1e21 fits i128 exactly.
        Some(value as i128)
    }
}

impl From<f64> for JsNumber {
    fn from(value: f64) -> Self {
        Self(value)
    }
}

impl From<JsNumber> for f64 {
    fn from(value: JsNumber) -> Self {
        value.0
    }
}

impl Serialize for JsNumber {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        if let Some(integer) = self.as_integer() {
            return match i64::try_from(integer) {
                Ok(small) => serializer.serialize_i64(small),
                Err(_) => serializer.serialize_i128(integer),
            };
        }
        if self.0.is_finite() {
            serializer.serialize_f64(self.0)
        } else {
            serializer.serialize_unit()
        }
    }
}

impl<'de> Deserialize<'de> for JsNumber {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        f64::deserialize(deserializer).map(Self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    fn written(value: f64) -> Result<String, Box<dyn Error>> {
        Ok(serde_json::to_string(&JsNumber(value))?)
    }

    #[test]
    fn writes_numbers_like_json_stringify() -> Result<(), Box<dyn Error>> {
        assert_eq!(written(3.0)?, "3");
        assert_eq!(written(-0.0)?, "0");
        assert_eq!(written(-12.0)?, "-12");
        assert_eq!(written(2.5)?, "2.5");
        assert_eq!(written(0.1 + 0.2)?, "0.30000000000000004");
        assert_eq!(written(9_007_199_254_740_993.0)?, "9007199254740992");
        assert_eq!(written(1e20)?, "100000000000000000000");
        assert_eq!(written(f64::NAN)?, "null");
        assert_eq!(written(f64::INFINITY)?, "null");
        Ok(())
    }

    #[test]
    fn reads_integers_and_fractions() -> Result<(), Box<dyn Error>> {
        let read: Vec<JsNumber> = serde_json::from_str("[0, -7, 2.5, 18446744073709551616]")?;
        assert_eq!(
            read,
            vec![
                JsNumber(0.0),
                JsNumber(-7.0),
                JsNumber(2.5),
                JsNumber(18_446_744_073_709_551_616.0)
            ]
        );
        Ok(())
    }
}
