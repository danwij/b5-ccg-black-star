//! The Ambassador's Assistant options of the action menu (gameplay spine, milestone 15):
//! `canAssist`, `assistantTargets` and the previews of what assisting would give. The answer
//! itself is in `minor_actions`.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, safe_integer},
    sponsor_costs::Price,
};
use crate::model::{
    CardInstance, CardType, CharacterBehaviorCharacterPolicy, FactionState,
    js::{self, number_to_string},
};
use serde_json::{Value, json};

/// The races a printed assistant text can name, in the order TypeScript's pattern tries them.
const ASSISTANT_RACES: [&str; 7] = [
    "human",
    "minbari",
    "centauri",
    "narn",
    "non-aligned",
    "psi corps",
    "drakh",
];

/// `/(race)( Home Faction)? Ambassador['’]s Assistant\b/gi`: each match's race, as written, and
/// whether it names the home faction.
fn assistant_titles(name: &str) -> Vec<(&str, bool)> {
    let lower = name.to_ascii_lowercase();
    let mut titles = Vec::new();
    for (start, _) in lower.char_indices() {
        let Some(from) = lower.get(start..) else {
            continue;
        };
        for race in ASSISTANT_RACES {
            let Some(rest) = from.strip_prefix(race) else {
                continue;
            };
            let (rest, home) = match rest.strip_prefix(" home faction") {
                Some(rest) => (rest, true),
                None => (rest, false),
            };
            let tail = rest.strip_prefix(" ambassador").and_then(|rest| {
                rest.strip_prefix('\'')
                    .or_else(|| rest.strip_prefix('’'))?
                    .strip_prefix("s assistant")
            });
            if tail.is_some_and(|tail| {
                !tail.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
            }) && let Some(written) = name.get(start..start + race.len())
            {
                titles.push((written, home));
            }
        }
    }
    titles
}

impl Engine {
    // ts: Engine.assistantFor
    pub(crate) fn assistant_for(&self, seat: &FactionState, source: &CardInstance) -> EngineResult<bool> {
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(false);
        };
        if self.def(source)?.primary_type != CardType::Character
            || !self.in_play(ambassador)
            || !self.in_play(source)
        {
            return Ok(false);
        }
        // ts: Engine.characterActionAuthority
        let authority = !unstuck_placeholder(Some(source))
            && (source.controller_seat == seat.seat_id || {
                if self.foreign_character_frames().iter().any(|frame| {
                    frame.target_id == source.id
                        && frame.target_generation == source.entry_generation
                }) {
                    return Err(EngineError::Unsupported("assistantFor: a foreign actor"));
                }
                false
            });
        if authority
            && !self.host_text_blanked(ambassador)?
            && self.behavior(ambassador)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.character_policy == Some(CharacterBehaviorCharacterPolicy::Juphar)
                })
            })
            && self.is_species_member(source, "Drazi")?
        {
            return Ok(true);
        }
        let behavior = self.behavior(source)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let conditional = match character.and_then(|c| c.assistant_if_ambassador_trait.as_ref()) {
            Some(name) if !name.is_empty() && !self.host_text_blanked(source)? => Some(name),
            _ => None,
        };
        if let Some(name) = conditional
            && character
                .and_then(|c| c.assistant_faction_race.as_deref())
                .is_none_or(|race| race.is_empty() || race == seat.race)
            && authority
            && self.has_character_trait(
                Some(ambassador),
                self.def(ambassador)?.as_ref(),
                name,
            )?
        {
            return Ok(true);
        }
        for name in self.effective_bold_traits(source)? {
            for (race, home) in assistant_titles(&name) {
                let drakh = |engine: &Engine| -> EngineResult<bool> {
                    Ok(seat.drakh && engine.loyal_to(ambassador, Some("Drakh"))?)
                };
                let assists = if home {
                    seat.home_faction && race == seat.race
                } else if race == "Psi Corps" {
                    seat.psi_corps
                } else if race == "Drakh" {
                    drakh(self)?
                } else if race != seat.race || (race == "Non-Aligned" && !authority) {
                    false
                } else {
                    !seat.home_faction && !seat.psi_corps
                };
                if assists {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.nonAlignedAssistant
    pub(crate) fn non_aligned_assistant(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        Ok(faction(&self.state, actor)?.race == "Non-Aligned"
            && source.controller_seat == actor
            && self.effective_bold_traits(source)?.iter().any(|name| {
                assistant_titles(name)
                    .iter()
                    .any(|(race, home)| !home && race.eq_ignore_ascii_case("Non-Aligned"))
            }))
    }

    // ts: Engine.assistantTargets
    /// The faction ambassador when `source` may assist it, then, for a Non-Aligned assistant,
    /// the faction's species ambassadors.
    fn assistant_targets(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        if self.def(source)?.primary_type != CardType::Character || !self.in_play(source) {
            return Ok(Vec::new());
        }
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat);
        let mut targets = Vec::new();
        if let Some(ambassador) = ambassador
            && self.in_play(ambassador)
            && self.assistant_for(seat, source)?
        {
            targets.push(ambassador);
        }
        if self.non_aligned_assistant(actor, source)? {
            for card in controlled(&self.state.instances, actor) {
                if ambassador.is_none_or(|ambassador| card.id != ambassador.id)
                    && self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Character
                    && self.loyal_to(card, Some("Non-Aligned"))?
                    && self.species_ambassador(card)?
                {
                    targets.push(card);
                }
            }
        }
        Ok(targets)
    }

    // ts: Engine.assistantImprovement
    pub(crate) fn assistant_improvement(&self, source: &CardInstance) -> EngineResult<f64> {
        let mut dedicated = 1.0;
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(source.id.as_str())
                && self.in_play(card)
                && !card.neutralized
                && !self.host_text_blanked(card)?
            {
                let amount = self
                    .behavior(card)?
                    .and_then(|b| b.aftermath.as_ref()?.assistant_amount)
                    .map_or(1.0, |amount| amount.0);
                dedicated = js::max(dedicated, amount);
            }
        }
        let extra = if self.host_text_blanked(source)? {
            0.0
        } else {
            self.behavior(source)?
                .and_then(|b| b.character.as_ref()?.assistant_extra)
                .map_or(0.0, |extra| extra.0)
        };
        Ok(dedicated + extra)
    }

    // ts: Engine.assistantAbilityBonuses
    /// Whether the printed Diplomacy bonus applies, and the amount for each ability.
    pub(crate) fn assistant_boost_amounts(
        &self,
        source: &CardInstance,
    ) -> EngineResult<(bool, Value)> {
        let dedicated = self.assistant_improvement(source)?;
        let printed = if dedicated == 1.0 && !self.host_text_blanked(source)? {
            self.behavior(source)?
                .and_then(|b| b.character.as_ref()?.assistant_diplomacy_bonus)
                .map(|bonus| bonus.0)
                .filter(|bonus| *bonus != 0.0)
        } else {
            None
        };
        let number = |value: f64| safe_integer(value, "an assistant bonus");
        Ok((
            printed.is_some(),
            json!({
                "diplomacy": number(printed.unwrap_or(dedicated))?,
                "intrigue": number(dedicated)?,
                "psi": 0,
                "leadership": number(dedicated)?,
            }),
        ))
    }

    // ts: Engine.canAssist, with its targets
    pub(crate) fn assistable_targets(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        if self.def(source)?.primary_type != CardType::Character
            || !self.in_play(source)
            || self.character_action_rotated(source)?
            || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(source, "assist")?
        {
            return Ok(Vec::new());
        }
        self.assistant_targets(actor, source)
    }

    // ts: Engine.collectActionOptions, the two assist options of one ambassador
    /// `options` holds the options collected so far, whose sponsorship quotes name the sponsors.
    pub(crate) fn assist_options(
        &self,
        actor: &str,
        assistant: &CardInstance,
        ambassador: &CardInstance,
        options: &[Value],
    ) -> EngineResult<Vec<Value>> {
        let seat = faction(&self.state, actor)?;
        let improvement = self.assistant_improvement(assistant)?;
        let mut recruitment = Vec::new();
        for card in self.hand(actor)? {
            if card.alternate_price.is_some() || self.def(card)?.primary_type != CardType::Character
            {
                continue;
            }
            let id = format!("sponsor:{}", card.id);
            let quoted = options.iter().any(|option| {
                option["id"].as_str() == Some(id.as_str())
                    && option["sponsorshipQuotes"].as_array().is_some_and(|quotes| {
                        quotes
                            .iter()
                            .any(|q| q["sponsorRef"].as_str() == Some(ambassador.id.as_str()))
                    })
            });
            if !quoted {
                continue;
            }
            let Price::Cost(cost) = self.sponsor_instance_cost(
                seat,
                card,
                card.sponsorship_host_id.as_deref(),
                Some(&ambassador.id),
                improvement,
            )?
            else {
                return Err(EngineError::Unsupported("assist: an illegal quoted price"));
            };
            recruitment.push(json!({
                "cardRef": card.id,
                "cost": safe_integer(cost, "an assisted price")?,
            }));
        }
        // `unlockedFleetRefs`: hand fleets with no option yet that the discount would let the
        // ambassador sponsor.
        let mut unlocked = Vec::new();
        for card in self.hand(actor)? {
            if card.alternate_price.is_some()
                || self.def(card)?.primary_type != CardType::Fleet
                || assistant.id == ambassador.id
            {
                continue;
            }
            let listed = [format!("sponsor:{}", card.id), format!("united-fleet:{}", card.id)];
            if options.iter().any(|option| {
                listed.iter().any(|id| option["id"].as_str() == Some(id.as_str()))
            }) {
                continue;
            }
            if !self.can_sponsor(seat, card, false, true)?
                || !self
                    .sponsorship_sponsors(seat, card)?
                    .iter()
                    .any(|source| source.id == ambassador.id)
            {
                continue;
            }
            let price = self.sponsor_instance_cost(
                seat,
                card,
                card.sponsorship_host_id.as_deref(),
                Some(&ambassador.id),
                improvement,
            )?;
            if let Price::Cost(cost) = price {
                let total = cost + self.host_rotate_influence_cost(assistant)?;
                if self.sponsor_affordable(seat, card, ambassador, Some(Price::Cost(total)))? {
                    unlocked.push(card.id.clone());
                }
            }
        }
        let mut preview = json!({
            "ambassadorRef": ambassador.id,
            "abilityBonuses": self.assistant_boost_amounts(assistant)?.1,
            "discountedRecruitment": recruitment,
        });
        if !unlocked.is_empty()
            && let Some(fields) = preview.as_object_mut()
        {
            fields.insert("unlockedFleetRefs".to_owned(), json!(unlocked));
        }
        // Preserve existing faction-ambassador choices; other recipients carry an entry generation.
        let suffix = if seat.ambassador_instance_id.as_deref() == Some(ambassador.id.as_str()) {
            String::new()
        } else {
            format!(":{}:{}", ambassador.id, ambassador.entry_generation)
        };
        let source_name = self.def(assistant)?.name.clone();
        let target_name = self.def(ambassador)?.name.clone();
        Ok(["abilities", "discount"]
            .into_iter()
            .map(|mode| {
                let label = if mode == "abilities" {
                    format!("Rotate {source_name} to enhance {target_name}'s abilities.")
                } else {
                    format!(
                        "Rotate {source_name} to reduce {target_name}'s next sponsorship by {}.",
                        number_to_string(improvement)
                    )
                };
                json!({
                    "id": format!("assist:{}:{mode}{suffix}", assistant.id),
                    "assistant": preview,
                    "label": label,
                })
            })
            .collect())
    }
}
