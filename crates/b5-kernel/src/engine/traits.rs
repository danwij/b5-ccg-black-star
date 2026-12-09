//! Effective boldface traits (`effectiveTraits` in `stats.ts`) and the helpers only it uses
//! (`presidentialClark`, `activeRangers`, `babylon5Fleet`, and `normalizedCharacterRoles` from
//! `rules-api/character-roles.ts`).
//!
//! The regular expressions are spelled out. Without the `u` flag, `/i` folds only ASCII letters
//! for an ASCII pattern, `\b` and `\w` are ASCII, `.` excludes the four line terminators and `\s`
//! is JavaScript's whitespace set ([`js_whitespace`]).

use super::{
    Engine,
    blanking::{ACTIVE, Reader, in_zone, inactive_character_body},
    content::get_behavior,
    error::EngineResult,
};
use crate::model::{CardDefinition, CardInstance, CardType, ZoneName};

/// JavaScript's `\s` and `String.prototype.trim` set: Unicode White_Space without U+0085, plus
/// U+FEFF.
pub(crate) fn js_whitespace(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// The characters `.` does not match.
fn line_terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `/^.+\s+$/` on `prefix`: a non-empty run without line terminators, then whitespace to the end.
fn dot_plus_space_plus(prefix: &str) -> bool {
    let trailing = prefix.trim_end_matches(js_whitespace).len();
    // The shortest head is the best candidate: a longer one only adds characters `.` may refuse.
    let head = if trailing > 0 {
        trailing
    } else {
        match prefix.chars().next() {
            Some(first) => first.len_utf8(),
            None => return false,
        }
    };
    head < prefix.len()
        && prefix
            .get(..head)
            .is_some_and(|head| !head.chars().any(line_terminator))
}

/// The text before an ASCII-case-insensitive `suffix` (whose first byte is ASCII), if it ends with it.
fn strip_suffix_ignore_ascii_case<'t>(text: &'t str, suffix: &str) -> Option<&'t str> {
    let start = text.len().checked_sub(suffix.len())?;
    let tail = text.as_bytes().get(start..)?;
    if tail.eq_ignore_ascii_case(suffix.as_bytes()) {
        text.get(..start)
    } else {
        None
    }
}

/// `text.includes(needle)` with ASCII case folding, for an ASCII `needle`.
fn contains_ignore_ascii_case(text: &str, needle: &str) -> bool {
    let needle = needle.as_bytes();
    text.as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}

/// `/\bDrakh Ambassador\b(?!['’]s)/i`.
pub(crate) fn names_drakh_ambassador(text: &str) -> bool {
    const NEEDLE: &[u8] = b"drakh ambassador";
    let bytes = text.as_bytes();
    let is_word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    let possessive = |rest: &[u8]| {
        let rest = rest
            .strip_prefix(b"'")
            .or_else(|| rest.strip_prefix("\u{2019}".as_bytes()));
        rest.and_then(|rest| rest.first())
            .is_some_and(|byte| byte.eq_ignore_ascii_case(&b's'))
    };
    (0..bytes.len().saturating_sub(NEEDLE.len() - 1)).any(|start| {
        let end = start + NEEDLE.len();
        bytes
            .get(start..end)
            .is_some_and(|window| window.eq_ignore_ascii_case(NEEDLE))
            && start
                .checked_sub(1)
                .and_then(|before| bytes.get(before))
                .is_none_or(|byte| !is_word(*byte))
            && bytes.get(end).is_none_or(|byte| !is_word(*byte))
            && !possessive(bytes.get(end..).unwrap_or_default())
    })
}

// ts: normalizedCharacterRoles (rules-api/character-roles.ts)
/// Semantic aliases of printed character titles. These never designate a faction leader.
pub(crate) fn normalized_character_roles(
    primary_type: CardType,
    race: Option<&str>,
    traits: &[&str],
) -> Vec<String> {
    if primary_type != CardType::Character {
        return Vec::new();
    }
    let titles: Vec<&str> = traits
        .iter()
        .flat_map(|text| text.split(['.', ',', ';']))
        .map(|part| part.trim_matches(js_whitespace))
        .collect();
    let mut roles = Vec::new();
    // /^.+\s+Ambassador$/i
    if race == Some("Non-Aligned")
        && titles.iter().any(|title| {
            strip_suffix_ignore_ascii_case(title, "ambassador").is_some_and(dot_plus_space_plus)
        })
    {
        roles.push("Species Ambassador".to_owned());
    }
    // /^(?:.+\s+)?Ambassador['’]s Assistant$/i
    if titles.iter().any(|title| {
        ["ambassador's assistant", "ambassador\u{2019}s assistant"]
            .iter()
            .filter_map(|suffix| strip_suffix_ignore_ascii_case(title, suffix))
            .any(|prefix| prefix.is_empty() || dot_plus_space_plus(prefix))
    }) {
        roles.push("Ambassador's Assistant".to_owned());
    }
    roles
}

// ts: babylon5Fleet (stats.ts)
pub(crate) fn babylon5_fleet(definition: &CardDefinition) -> bool {
    definition.primary_type == CardType::Fleet
        && (definition.printed_race.as_deref() == Some("Babylon 5")
            || definition
                .subtypes
                .iter()
                .any(|subtype| subtype.to_lowercase() == "babylon 5"))
}

impl<'a> Reader<'a> {
    /// The live Support and Inner Circle cards.
    fn active_cards(&self) -> impl Iterator<Item = &'a CardInstance> + '_ {
        self.state
            .instances
            .values()
            .filter(|card| in_zone(card, ACTIVE))
    }

    // ts: activeRangers (stats.ts), outside a read scope
    pub(crate) fn active_rangers(&self) -> EngineResult<bool> {
        for source in self.active_cards() {
            if source.face_down {
                continue;
            }
            let policy = self.card_behavior(source)?.is_some_and(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|enhancement| enhancement.rangers_isa_policy == Some(true))
            });
            if policy && !self.card_text_blanked(source)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: presidentialClark (stats.ts)
    /// `definition` is already the effective definition; applying the copy rule again is idempotent.
    pub(crate) fn presidential_clark(
        &self,
        card: &CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        if definition.name != "William Morgan Clark" || !in_zone(card, ACTIVE) {
            return Ok(false);
        }
        for source in self.active_cards() {
            let coup = self.card_behavior(source)?.is_some_and(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|enhancement| enhancement.presidential_coup == Some(true))
            });
            if coup {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: effectiveTraits (stats.ts)
    /// Printed traits plus reviewed "treat as" effects, without modifying catalog provenance.
    pub(crate) fn effective_traits(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Vec<String>> {
        super::repeat_probe::probed!("effective_traits", self.probe_point(), (&card.id, super::repeat_probe::address(card), &definition.id, super::repeat_probe::address(definition)), super::repeat_probe::out_debug, {
        let abandoned = self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (abandoned || self.recipient.is_some()) && !self.is_recipient(card) {
            return self
                .recipient_stat_read(card, |reader| reader.effective_traits(card, definition));
        }
        self.kept_traits(card, definition, || self.uncached_effective_traits(card, definition))
        })
    }

    fn uncached_effective_traits(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Vec<String>> {
        let definition = self.effective_instance_definition(card, definition)?;
        if inactive_character_body(card) {
            return Ok(Vec::new());
        }
        let state = self.state;
        let behavior = get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&state.manifest.ruleset_id)
                .map(String::as_str),
        )?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let in_play = matches!(
            card.zone,
            ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
        );
        let acquired: Vec<&str> = if in_play {
            card.acquired_traits
                .iter()
                .flatten()
                .filter(|grant| grant.generation == card.entry_generation)
                .map(|grant| grant.r#trait.as_str())
                .collect()
        } else {
            Vec::new()
        };
        let blanked = self.card_text_blanked(card)?;
        let mut aliases: Vec<&str> = Vec::new();
        if !blanked {
            aliases.extend(
                character
                    .and_then(|c| c.inherent_traits.as_ref())
                    .into_iter()
                    .flatten()
                    .map(String::as_str),
            );
        }
        aliases.extend(
            enhancement
                .and_then(|e| e.inherent_traits.as_ref())
                .into_iter()
                .flatten()
                .map(String::as_str),
        );
        let attachments = self.effect_attachments(Some(&card.id))?;
        let mut granted_behaviors = Vec::new();
        for source in &attachments {
            if source.attached_to.as_deref() != Some(card.id.as_str())
                || source.neutralized
                || !in_zone(source, ACTIVE)
                || self.card_text_blanked(source)?
            {
                continue;
            }
            granted_behaviors.push(self.card_behavior(source)?);
        }
        let granted: Vec<&str> = granted_behaviors
            .iter()
            .flatten()
            .filter_map(|b| b.enhancement.as_ref()?.host_bold_traits.as_ref())
            .flatten()
            .map(String::as_str)
            .collect();
        let printed_and_gained = || {
            definition
                .bold_traits
                .iter()
                .map(String::as_str)
                .chain(aliases.iter().copied())
                .chain(granted.iter().copied())
                .chain(acquired.iter().copied())
        };

        let mut drakh_assistant: Vec<&str> = Vec::new();
        if definition.primary_type == CardType::Character
            && self.card_loyal_to(card, &definition, Some("Drakh"))?
            && !state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
            && !card
                .suppressed_bold_traits
                .iter()
                .any(|text| names_drakh_ambassador(text))
            && (character.is_some_and(|c| c.drakh_ambassador == Some(true))
                || printed_and_gained().any(names_drakh_ambassador))
        {
            for source in self.active_cards() {
                if source.face_down || self.card_text_blanked(source)? {
                    continue;
                }
                let entire = self.card_behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .group
                        .as_ref()
                        .is_some_and(|group| group.drakh_entire == Some(true))
                });
                if entire {
                    drakh_assistant.push("Drakh Ambassador's Assistant");
                    break;
                }
            }
        }

        let mut contextual_assistant: Vec<&str> = Vec::new();
        if !blanked && character.is_some_and(|c| c.assistant_without_ivanova == Some(true)) {
            let mut ivanova = false;
            for other in self.active_cards() {
                let name = self.effective_catalog_definition(other)?;
                if name.as_ref().is_some_and(|definition| {
                    ["Susan Ivanova", "Commander Ivanova"].contains(&definition.name.as_str())
                }) {
                    ivanova = true;
                    break;
                }
            }
            if !ivanova {
                contextual_assistant.push("Human Ambassador's Assistant");
            }
        }

        let mut lose_mercenary = false;
        if in_play {
            for other in self.active_cards() {
                if other.controller_seat != card.controller_seat
                    || other.face_down
                    || self.card_text_blanked(other)?
                {
                    continue;
                }
                let loses = self.card_behavior(other)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.faction_mercenaries_lose_text == Some(true))
                });
                if loses {
                    lose_mercenary = true;
                    break;
                }
            }
        }

        let contextual_corps: Vec<&str> = if character
            .is_some_and(|c| c.psi_corps_faction_identity == Some(true))
            && state
                .factions
                .iter()
                .any(|seat| seat.seat_id == card.controller_seat && seat.psi_corps)
            && !blanked
        {
            vec!["Psi Corps"]
        } else {
            Vec::new()
        };

        let isa: Vec<&str> = if self.active_rangers()?
            && (babylon5_fleet(&definition)
                || printed_and_gained()
                    .any(|text| crate::model::js::contains_word_ignore_ascii_case(text, "ranger")))
        {
            vec!["ISA"]
        } else {
            Vec::new()
        };

        let mut forbid_corps =
            !blanked && character.is_some_and(|c| c.cannot_be_psi_corps == Some(true));
        if !forbid_corps {
            for source in &attachments {
                if source.attached_to.as_deref() != Some(card.id.as_str())
                    || source.neutralized
                    || !in_zone(source, ACTIVE)
                    || self.card_text_blanked(source)?
                {
                    continue;
                }
                let forbids = self.card_behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_cannot_be_psi_corps == Some(true))
                });
                if forbids {
                    forbid_corps = true;
                    break;
                }
            }
        }

        let president = self.presidential_clark(card, &definition)?;
        let role_traits: Vec<&str> = printed_and_gained()
            .chain(drakh_assistant.iter().copied())
            .collect();
        let roles = normalized_character_roles(
            definition.primary_type,
            definition.printed_race.as_deref(),
            &role_traits,
        );
        let homeworld = card
            .racial_homeworld_race
            .as_deref()
            .filter(|race| !race.is_empty() && in_zone(card, ACTIVE))
            .map(|race| format!("{race} Homeworld"));

        let candidates = president
            .then_some("Earth Alliance President")
            .into_iter()
            .chain(definition.bold_traits.iter().map(String::as_str))
            .chain(
                definition
                    .normalized_traits
                    .iter()
                    .flatten()
                    .map(String::as_str),
            )
            .chain(aliases.iter().copied())
            .chain(granted.iter().copied())
            .chain(acquired.iter().copied())
            .chain(isa)
            .chain(contextual_corps)
            .chain(drakh_assistant.iter().copied())
            .chain(contextual_assistant)
            .chain(roles.iter().map(String::as_str))
            .chain(homeworld.as_deref());
        let suppressed: Vec<String> = card
            .suppressed_bold_traits
            .iter()
            .map(|text| text.to_lowercase())
            .collect();
        let mut traits: Vec<String> = Vec::new();
        for text in candidates {
            if traits.iter().any(|seen| seen == text) {
                continue;
            }
            // /^Mercenary[.]?$/i, /Earth Alliance Vice President/i, /psi corps/i
            let mercenary =
                text.eq_ignore_ascii_case("mercenary") || text.eq_ignore_ascii_case("mercenary.");
            if (lose_mercenary && mercenary)
                || (president && contains_ignore_ascii_case(text, "earth alliance vice president"))
                || (forbid_corps && contains_ignore_ascii_case(text, "psi corps"))
                || suppressed.contains(&text.to_lowercase())
            {
                // `[...new Set(…)].filter(…)`: a duplicate of a filtered trait is filtered too.
                continue;
            }
            traits.push(text.to_owned());
        }
        Ok(traits)
    }
}

impl Engine {
    // ts: Engine.effectiveBoldTraits
    pub(crate) fn effective_bold_traits(&self, card: &CardInstance) -> EngineResult<Vec<String>> {
        let definition = self.def(card)?;
        self.reader().effective_traits(card, &definition)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drakh_ambassador_pattern_follows_the_regular_expression() {
        assert!(names_drakh_ambassador("Drakh Ambassador"));
        assert!(names_drakh_ambassador("the DRAKH ambassador."));
        assert!(!names_drakh_ambassador("Drakh Ambassador's Assistant"));
        assert!(!names_drakh_ambassador(
            "Drakh Ambassador\u{2019}S Assistant"
        ));
        assert!(!names_drakh_ambassador("Drakh Ambassadors"));
        assert!(!names_drakh_ambassador("XDrakh Ambassador"));
        assert!(names_drakh_ambassador("Drakh Ambassador'x"));
    }

    #[test]
    fn character_roles_follow_the_title_patterns() {
        let roles =
            |race, traits: &[&str]| normalized_character_roles(CardType::Character, race, traits);
        assert_eq!(
            roles(Some("Non-Aligned"), &["Pak'ma'ra Ambassador"]),
            ["Species Ambassador"]
        );
        assert!(roles(Some("Non-Aligned"), &["Ambassador"]).is_empty());
        assert!(roles(Some("Human"), &["Pak'ma'ra Ambassador"]).is_empty());
        assert_eq!(
            roles(None, &["Ambassador's Assistant"]),
            ["Ambassador's Assistant"]
        );
        assert_eq!(
            roles(None, &["Narn Ambassador\u{2019}s Assistant. Telepath"]),
            ["Ambassador's Assistant"]
        );
        assert!(roles(None, &["NarnAmbassador's Assistant"]).is_empty());
        assert!(
            normalized_character_roles(CardType::Fleet, None, &["Ambassador's Assistant"])
                .is_empty()
        );
    }

    #[test]
    fn dot_plus_space_plus_matches_javascript() {
        assert!(dot_plus_space_plus("Narn "));
        assert!(dot_plus_space_plus("  "));
        assert!(!dot_plus_space_plus(" "));
        assert!(!dot_plus_space_plus("Narn"));
        assert!(!dot_plus_space_plus("\n "));
        assert!(dot_plus_space_plus("a\n"));
    }
}
