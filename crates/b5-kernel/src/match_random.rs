use crate::MAX_SAFE_INTEGER;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;

struct PrivateStream {
    mac: Hmac<Sha256>,
    counter: u64,
}

impl PrivateStream {
    fn from_value(value: &Value) -> Option<Self> {
        if value["algorithm"] != "hmac-sha256-counter-v1" {
            return None;
        }
        let counter = value["counter"]
            .as_u64()
            .filter(|n| *n <= MAX_SAFE_INTEGER)?;
        let encoded = value["key"].as_str()?.as_bytes();
        let mut key = [0; 32];
        if encoded.len() != 2 * key.len() {
            return None;
        }
        for (byte, pair) in key.iter_mut().zip(encoded.chunks_exact(2)) {
            *byte = hex_digit(pair[0])? << 4 | hex_digit(pair[1])?;
        }
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC accepts a 32-byte key");
        mac.update(b"b5/game-random/v1\0");
        Some(Self { mac, counter })
    }

    fn next_word(&mut self) -> Option<u32> {
        if self.counter >= MAX_SAFE_INTEGER {
            return None;
        }
        let mut mac = self.mac.clone();
        mac.update(&self.counter.to_be_bytes());
        let digest = mac.finalize().into_bytes();
        self.counter += 1;
        Some(u32::from_be_bytes(
            digest[..4].try_into().expect("SHA-256 prefix"),
        ))
    }
}

fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        _ => None,
    }
}

/// Stages random draws until their command can commit. A failed command drops
/// the staged counter and log along with the rest of its uncommitted work.
pub(crate) struct MatchRandom {
    word: u32,
    private: Option<PrivateStream>,
    log: Vec<String>,
}

impl MatchRandom {
    pub(crate) fn new(word: u32, private: &Value) -> Option<Self> {
        let private = if private.is_null() {
            None
        } else {
            Some(PrivateStream::from_value(private)?)
        };
        Some(Self {
            word,
            private,
            log: Vec::new(),
        })
    }

    pub(crate) fn draw(&mut self, label: &str) -> Option<u32> {
        self.word = match &mut self.private {
            Some(stream) => stream.next_word()?,
            None => self
                .word
                .wrapping_mul(1_664_525)
                .wrapping_add(1_013_904_223),
        };
        self.log.push(format!("{label}:{}", self.word));
        Some(self.word)
    }

    pub(crate) fn shuffle<T>(&mut self, items: &mut [T], label: &str) -> Option<()> {
        self.log.reserve(items.len().saturating_sub(1));
        for index in (1..items.len()).rev() {
            let word = self.draw(label)?;
            let target = ((u64::from(word) * (index as u64 + 1)) >> 32) as usize;
            items.swap(index, target);
        }
        Some(())
    }

    pub(crate) fn commit(self, snapshot: &mut Value) {
        snapshot["randomState"] = self.word.into();
        if let Some(stream) = self.private {
            snapshot["privateRandom"]["counter"] = stream.counter.into();
        }
        snapshot["randomLog"]
            .as_array_mut()
            .expect("checked random log")
            .extend(self.log.into_iter().map(Value::String));
    }
}
