//! The match's random stream (`makeRng`, stats.ts; `privateRandomWord`, private-random.ts):
//! a 32-bit LCG on `randomState`, or an HMAC-SHA256 counter stream when the match has a private
//! random key. Every draw is logged in `randomLog`, which the shadow harness compares.

use super::error::{EngineError, EngineResult};
use crate::model::{MatchState, PrivateRandomState, PrivateRandomStateAlgorithm, js};
use hmac::{Hmac, Mac};
use sha2::Sha256;

const DOMAIN: &[u8] = b"b5/game-random/v1\0";

fn invalid() -> EngineError {
    EngineError::Rejected("Invalid private random state.".to_owned())
}

/// `/^[0-9a-f]{64}$/` decoded to bytes.
pub(super) fn key_bytes(key: &str) -> Option<[u8; 32]> {
    let digit = |byte: u8| match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        _ => None,
    };
    let encoded = key.as_bytes();
    let mut bytes = [0; 32];
    if encoded.len() != 2 * bytes.len() {
        return None;
    }
    for (byte, pair) in bytes.iter_mut().zip(encoded.chunks_exact(2)) {
        let &[high, low] = pair else {
            return None;
        };
        *byte = (digit(high)? << 4) | digit(low)?;
    }
    Some(bytes)
}

// ts: privateRandomWord (private-random.ts)
/// The next word of the keyed stream: the first four bytes (big-endian) of
/// HMAC-SHA256(key, domain || counter as a big-endian u64), then the counter advances.
fn private_random_word(state: &mut PrivateRandomState) -> EngineResult<u32> {
    let counter = u64::try_from(state.counter).map_err(|_| invalid())?;
    if state.algorithm != PrivateRandomStateAlgorithm::HmacSha256CounterV1
        || counter as f64 >= js::MAX_SAFE_INTEGER
    {
        return Err(invalid());
    }
    let key = key_bytes(&state.key).ok_or_else(invalid)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).map_err(|_| invalid())?;
    mac.update(DOMAIN);
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let word = digest
        .first_chunk::<4>()
        .map(|bytes| u32::from_be_bytes(*bytes))
        .ok_or_else(invalid)?;
    state.counter += 1;
    Ok(word)
}

// ts: makeRng(state).float (stats.ts)
/// The next draw in [0, 1), logged as `label:word`.
pub(crate) fn random_float(state: &mut MatchState, label: &str) -> EngineResult<f64> {
    let word = match state.private_random.as_mut() {
        Some(private) => private_random_word(private)?,
        None => {
            // `(Math.imul(1664525, randomState) + 1013904223) >>> 0`
            let current = u32::try_from(state.random_state)
                .map_err(|_| EngineError::Unrepresentable("randomState".to_owned()))?;
            current.wrapping_mul(1_664_525).wrapping_add(1_013_904_223)
        }
    };
    state.random_state = i64::from(word);
    state.random_log.push(format!("{label}:{word}"));
    Ok(f64::from(word) / 4_294_967_296.0)
}

// ts: makeRng(state).shuffle (stats.ts)
/// A Fisher–Yates shuffle of a copy, drawing from the end.
pub(crate) fn random_shuffle<T>(
    state: &mut MatchState,
    mut items: Vec<T>,
    label: &str,
) -> EngineResult<Vec<T>> {
    for i in (1..items.len()).rev() {
        // `i + 1` is at most the item count, far below 2^53.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "the floor of a value in [0, i + 1): a small non-negative integer"
        )]
        let j = js::floor(random_float(state, label)? * (i + 1) as f64) as usize;
        items.swap(i, j);
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    #[test]
    fn lcg_matches_the_typescript_recurrence() {
        // (Math.imul(1664525, 0) + 1013904223) >>> 0 and its successor, computed in Node.
        let mut word: u32 = 0;
        word = word.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        assert_eq!(word, 1_013_904_223);
        word = word.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        assert_eq!(word, 1_196_435_762);
    }
}
