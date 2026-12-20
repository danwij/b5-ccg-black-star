//! Ports of `packages/engine-kernel/src/private-reference-matcher.test.ts`. The Rust matcher is
//! `public_reconstruction::Secrets::match_text`; this module hangs off `engine` so that file stays untouched.

use super::public_reconstruction::Secrets;

// ts: recognizes exact and colon-adjacent references without hiding ordinary substrings
#[test]
fn recognizes_exact_and_colon_adjacent_references_without_hiding_ordinary_substrings() {
    let secrets = Secrets::new(["card:17", "private-key"]);
    for value in ["card:17", "prefix:card:17suffix", "prefixcard:17:tail", "private-key", "x:private-key-x", "xprivate-key:y"] {
        assert!(secrets.match_text(value), "{value:?}");
    }
    for value in ["", "card:18", "xcard:17x", "private", "xprivate-keyx"] {
        assert!(!secrets.match_text(value), "{value:?}");
    }
}

// ts: treats metacharacters, backslashes and Unicode in private identifiers literally
#[test]
fn treats_metacharacters_backslashes_and_unicode_in_private_identifiers_literally() {
    for secret in ["[a].*", "a|b", "a+b?", "$foo^", "(x){2}", "a\\b", "\u{4e16}:\u{754c}", "a\nb"] {
        let secrets = Secrets::new([secret]);
        assert!(secrets.match_text(secret), "{secret:?}");
        assert!(secrets.match_text(&format!("prefix{secret}:suffix")), "{secret:?}");
        assert!(secrets.match_text(&format!("prefix:{secret}suffix")), "{secret:?}");
        assert!(!secrets.match_text(&format!("x{secret}x")), "{secret:?}");
    }
    assert!(!Secrets::new([]).match_text(":"));
    assert!(!Secrets::new([""]).match_text("anything"));
}

// ts: preserves the previous boundary across overlapping references and varied strings
#[test]
fn preserves_the_previous_boundary_across_overlapping_references_and_varied_strings() {
    let list = ["i1", "i12", "i:2", "a.b", "a|b", "[x]", "\\", ":", "\u{4e16}:\u{754c}"];
    let secrets = Secrets::new(list);
    let atoms: Vec<&str> = ["", ":", "prefix", "suffix"].into_iter().chain(list).collect();
    for a in &atoms {
        for b in &atoms {
            for glue in ["", ":", "-", ":x:"] {
                let value = format!("{a}{glue}{b}");
                let expected = list.iter().any(|s| value == *s || value.contains(&format!("{s}:")) || value.contains(&format!(":{s}")));
                assert_eq!(secrets.match_text(&value), expected, "{value:?}");
            }
        }
    }
}
