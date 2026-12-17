//! JavaScript value semantics over JSON, so the heuristic reads its observation as TypeScript does.
//!
//! The observation and the quotes in it are JSON. `v.at("key")` is `v?.key` (null when missing),
//! `.num()` reads a number (NaN otherwise, as `undefined` arithmetic gives), `.or(d)` is `?? d`,
//! `.truthy()` is JavaScript truthiness. Behaviors are JSON too (the typed behavior serialized),
//! so `behavior?.agenda?.major` is `b.at("agenda").at("major")`.
//!
//! shortcut: JSON cannot tell `undefined` from `null`, so `.num()` gives NaN for both, where
//! JavaScript gives 0 for `null + 1`. The heuristic guards its optional numbers with `??`
//! (`.or(d)`); upgrade if a probe finds a field read as a bare `null` number.

use b5_kernel::model::js;
use serde_json::{Map, Value};
use std::cmp::Ordering;

pub(crate) static NULL: Value = Value::Null;

pub(crate) trait Js {
    /// `v?.key`: the field, or null.
    fn at(&self, key: &str) -> &Value;
    /// `v?.[i]`: the element, or null.
    fn nth(&self, index: usize) -> &Value;
    /// `v !== undefined && v !== null`.
    fn has(&self) -> bool;
    /// JavaScript truthiness.
    fn truthy(&self) -> bool;
    /// A number; NaN for anything else (`Number(true)` is 1).
    fn num(&self) -> f64;
    /// `v ?? fallback` for a number.
    fn or(&self, fallback: f64) -> f64;
    /// The string, or "" (compare with `.is("x")` when the value may be missing).
    fn s(&self) -> &str;
    /// `v === "text"`.
    fn is(&self, text: &str) -> bool;
    /// The array's elements, or none (`v ?? []`).
    fn arr(&self) -> &[Value];
    /// The object's entries in insertion order, or none (`Object.entries(v ?? {})`).
    fn obj(&self) -> Option<&Map<String, Value>>;
}

impl Js for Value {
    fn at(&self, key: &str) -> &Value {
        self.get(key).unwrap_or(&NULL)
    }

    fn nth(&self, index: usize) -> &Value {
        self.get(index).unwrap_or(&NULL)
    }

    fn has(&self) -> bool {
        !self.is_null()
    }

    fn truthy(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(flag) => *flag,
            Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
            Value::String(text) => !text.is_empty(),
            Value::Array(_) | Value::Object(_) => true,
        }
    }

    fn num(&self) -> f64 {
        match self {
            Value::Number(number) => number.as_f64().unwrap_or(f64::NAN),
            Value::Bool(flag) => f64::from(u8::from(*flag)),
            Value::Null | Value::String(_) | Value::Array(_) | Value::Object(_) => f64::NAN,
        }
    }

    fn or(&self, fallback: f64) -> f64 {
        if self.is_null() { fallback } else { self.num() }
    }

    fn s(&self) -> &str {
        self.as_str().unwrap_or("")
    }

    fn is(&self, text: &str) -> bool {
        self.as_str() == Some(text)
    }

    fn arr(&self) -> &[Value] {
        self.as_array().map_or(&[], Vec::as_slice)
    }

    fn obj(&self) -> Option<&Map<String, Value>> {
        self.as_object()
    }
}

/// A JavaScript number as JSON (integral values as integers, NaN and infinities as null, as
/// `JSON.stringify` writes them).
pub(crate) fn n(value: f64) -> Value {
    b5_kernel::engine::num(value)
}

/// A comparator's number as an ordering (`sort((a, b) => x)`); NaN compares equal.
pub(crate) fn ord(value: f64) -> Ordering {
    if value < 0.0 {
        Ordering::Less
    } else if value > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// `a.localeCompare(b)`.
/// shortcut: outside printable ASCII the ICU order is not translated and UTF-16 order is used;
/// card references are ASCII, upgrade if names ever reach a sort.
pub(crate) fn lc(a: &str, b: &str) -> Ordering {
    js::locale_compare(a, b).unwrap_or_else(|| js::compare_utf16(a, b))
}

/// `Math.max(...values)` (-Infinity for none, NaN if any is NaN).
pub(crate) fn max_of(values: impl IntoIterator<Item = f64>) -> f64 {
    js::max_of(values)
}

/// `Math.min(...values)` (Infinity for none, NaN if any is NaN).
pub(crate) fn min_of(values: impl IntoIterator<Item = f64>) -> f64 {
    js::min_of(values)
}

/// `Math.max(a, b)` with JavaScript NaN rules (never `f64::max`).
pub(crate) fn max(a: f64, b: f64) -> f64 {
    js::max(a, b)
}

/// `Math.min(a, b)` with JavaScript NaN rules (never `f64::min`).
pub(crate) fn min(a: f64, b: f64) -> f64 {
    js::min(a, b)
}


/// `Record<string, number>` factors: a JSON object of numbers in insertion order.
pub(crate) fn factors(entries: &[(&str, f64)]) -> Value {
    Value::Object(entries.iter().map(|(key, value)| ((*key).to_owned(), n(*value))).collect())
}

/// `f[key] += amount` (a missing key gives NaN, as `undefined + n` does).
pub(crate) fn fadd(factors: &mut Value, key: &str, amount: f64) {
    if let Some(map) = factors.as_object_mut() {
        let next = map.get(key).map_or(f64::NAN, Js::num) + amount;
        map.insert(key.to_owned(), n(next));
    }
}

/// `f[key] = amount`.
pub(crate) fn fset(factors: &mut Value, key: &str, amount: f64) {
    if let Some(map) = factors.as_object_mut() {
        map.insert(key.to_owned(), n(amount));
    }
}

/// `Object.values(f).reduce((n, v) => n + v, 0)`.
pub(crate) fn fsum(factors: &Value) -> f64 {
    factors.obj().map_or(0.0, |map| map.values().map(Js::num).sum())
}

/// `{...a, ...b}` for objects.
pub(crate) fn spread(a: &Value, b: &Value) -> Value {
    let mut out = a.obj().cloned().unwrap_or_default();
    for (key, value) in b.obj().into_iter().flatten() {
        out.insert(key.clone(), value.clone());
    }
    Value::Object(out)
}

/// `JSON.stringify(v)` for keys (`new Map(... JSON.stringify(...))`).
pub(crate) fn stringify(value: &Value) -> String {
    js::stringify(value)
}


/// `list.sort(compare)`: a stable merge sort. Unlike `slice::sort_by` it accepts a comparator
/// that is not a total order (NaN scores compare equal) without panicking, as JavaScript does.
pub(crate) fn sort_by<T: Clone>(list: &mut [T], mut compare: impl FnMut(&T, &T) -> Ordering) {
    let mut width = 1;
    while width < list.len() {
        let mut merged: Vec<T> = Vec::with_capacity(list.len());
        for start in (0..list.len()).step_by(width * 2) {
            let middle = (start + width).min(list.len());
            let end = (start + width * 2).min(list.len());
            let (mut left, mut right) = (start, middle);
            while left < middle && right < end {
                let (Some(a), Some(b)) = (list.get(left), list.get(right)) else { break };
                if compare(b, a) == Ordering::Less {
                    merged.push(b.clone());
                    right += 1;
                } else {
                    merged.push(a.clone());
                    left += 1;
                }
            }
            merged.extend(list.get(left..middle).into_iter().flatten().cloned());
            merged.extend(list.get(right..end).into_iter().flatten().cloned());
        }
        list.clone_from_slice(&merged);
        width *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn follows_javascript_semantics() {
        let v = json!({"a": 0, "b": "x", "c": null, "d": [1, 2]});
        assert!(!v.at("a").truthy() && v.at("b").truthy() && !v.at("c").truthy() && !v.at("zz").truthy());
        assert!(v.at("zz").num().is_nan());
        assert_eq!(v.at("c").or(3.0), 3.0);
        assert_eq!(v.at("a").or(3.0), 0.0);
        assert_eq!(v.at("d").arr().len(), 2);
        assert!(v.at("b").is("x") && !v.at("zz").is(""));
        let mut f = factors(&[("x", 1.0)]);
        fadd(&mut f, "x", 2.0);
        assert_eq!(fsum(&f), 3.0);
        fadd(&mut f, "missing", 1.0);
        assert!(fsum(&f).is_nan());
        let mut list = vec![(3.0, 'a'), (f64::NAN, 'b'), (1.0, 'c'), (3.0, 'd'), (2.0, 'e')];
        sort_by(&mut list, |a, b| ord(a.0 - b.0));
        assert_eq!(list.iter().filter(|e| !e.0.is_nan()).map(|e| e.1).collect::<String>().len(), 4);
        let mut stable = vec![(1, 'a'), (0, 'b'), (1, 'c'), (0, 'd')];
        sort_by(&mut stable, |a, b| a.0.cmp(&b.0));
        assert_eq!(stable.iter().map(|e| e.1).collect::<String>(), "bdac");
    }
}
