//! A card's behavior as the rules see it (`Engine.behavior`, `Engine.calculateCardBehavior`): the
//! printed rule-pack behavior with the engine's conversions, grants, event mode, reveal blanking and
//! printed aftermath name applied.
//!
//! TypeScript builds the converted and blanked behaviors as object literals of types with hundreds
//! of optional fields; [`literal`] reads the same literal through serde, so the result has exactly
//! the fields the literal names.

use super::{
    Engine,
    blanking::hive_dormant_attachment,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::controlled,
};
use crate::model::{
    ActivatedBehaviorTarget, Behavior, CardInstance, CardInstanceEntryPromotionPresidentProfile,
    CardType, EnhancementBehaviorAttachmentPolicy, EnhancementOrContingencyOrAftermath, JsNumber,
    MarkAmount, MarkName, PublicCardAbilities, ZoneName,
};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::borrow::Cow;

/// Reads one ability of a recorded ability set.
type AbilityRead = fn(&PublicCardAbilities) -> Option<i64>;

/// The order `ABILITIES` (stats.ts) lists the abilities in, which is the order the Leaders' World
/// hive grant records them, so `Object.entries` of its `abilities` yields this order.
const ABILITIES: [(&str, AbilityRead); 5] = [
    ("diplomacy", |abilities| abilities.diplomacy),
    ("intrigue", |abilities| abilities.intrigue),
    ("psi", |abilities| abilities.psi),
    ("military", |abilities| abilities.military),
    ("leadership", |abilities| abilities.leadership),
];

/// A TypeScript object literal read as its declared type.
fn literal<T: DeserializeOwned>(value: Value) -> EngineResult<T> {
    serde_json::from_value(value)
        .map_err(|error| EngineError::InvalidContent(format!("behavior literal: {error}")))
}

// ts: printedAftermathBehavior (stats.ts)
/// The aftermath names the printing it was played as, so negation can refer to it.
pub(crate) fn printed_aftermath_behavior(
    mut original: Cow<'static, Behavior>,
    name: &str,
) -> Cow<'static, Behavior> {
    if let Some(aftermath) = original.to_mut().aftermath.as_mut() {
        aftermath.negation_printing_name = Some(name.to_owned());
    }
    original
}

impl Engine {
    // ts: Engine.behavior
    /// The card's behavior. TypeScript also takes `undefined` (giving `undefined`); callers with an
    /// optional card map over it. The read-scope cache (`scopedCardBehavior`) is not translated.
    pub(crate) fn behavior<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<Cow<'static, Behavior>>> {
        self.calculate_card_behavior(card)
    }

    // ts: Engine.chrysalisWaiver
    /// A seat controls an active card whose character text waives Chrysalis's Vorlon marks.
    pub(crate) fn chrysalis_waiver(&self, actor: &str) -> EngineResult<bool> {
        for card in controlled(&self.state, actor) {
            if self.in_play(card)
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|character| character.chrysalis_waiver == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.hasActivePreeminence
    /// An active, unblanked Preeminence enhancement is attached to the agenda.
    pub(crate) fn has_active_preeminence(&self, agenda: &CardInstance) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(agenda.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        enhancement.attachment_policy
                            == Some(EnhancementBehaviorAttachmentPolicy::Preeminence)
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.leadersWorldTheoAllowed
    /// Leaders' World lets a character neutralized before this turn use its abilities this turn.
    pub(crate) fn leaders_world_theo_allowed(&self, card: &CardInstance) -> EngineResult<bool> {
        let Some(grant) = card.leaders_world_theo.as_ref() else {
            return Ok(false);
        };
        if grant.used == Some(true)
            || grant.generation != card.entry_generation
            || grant.turn != self.state.turn
            || !self.in_play(card)
            || !card.neutralized
            || !card
                .neutralized_at_turn
                .is_some_and(|turn| turn < self.state.turn)
        {
            return Ok(false);
        }
        // `convertedCardType ?? def(card).primaryType`: a conversion is never a character.
        Ok(card.converted_card_type.is_none()
            && self.def(card)?.primary_type == CardType::Character)
    }

    // ts: Engine.calculateCardBehavior
    pub(crate) fn calculate_card_behavior<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<Cow<'static, Behavior>>> {
        if hive_dormant_attachment(&self.state, card) {
            return Ok(None);
        }
        let converted_in_play = card.converted_card_type
            == Some(EnhancementOrContingencyOrAftermath::Enhancement)
            && self.in_play(card);
        if converted_in_play
            && let Some(hive) = card
                .leaders_world_hive
                .as_ref()
                .filter(|hive| hive.generation == card.entry_generation)
        {
            let host_abilities: Vec<Value> = ABILITIES
                .iter()
                .filter_map(|(ability, read)| {
                    read(&hive.abilities)
                        .map(|amount| json!({ "ability": ability, "amount": amount }))
                })
                .collect();
            return literal(json!({
                "id": "converted.hive-character",
                "enhancement": { "attachTo": "character", "hostAbilities": host_abilities },
            }))
            .map(|behavior| Some(Cow::Owned(behavior)));
        }
        let rumor_entering =
            self.context.entry_promotion_rumor_entering.as_deref() == Some(card.id.as_str());
        let rumor_in_play = converted_in_play
            && card
                .entry_promotion_rumor
                .as_ref()
                .is_some_and(|rumor| rumor.generation == card.entry_generation);
        if rumor_entering || rumor_in_play {
            return literal(json!({
                "id": "converted.rumor-mongers-character",
                "enhancement": { "attachTo": "any-in-play" },
            }))
            .map(|behavior| Some(Cow::Owned(behavior)));
        }

        let reference = self
            .def(card)?
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .cloned();
        let Some(mut original) = get_behavior(reference.as_deref())? else {
            // Every later step reads `original` only through `?.`; the declaration read below
            // still runs in TypeScript and has no effect on an absent behavior.
            self.reader().declaration_blanks(card)?;
            return Ok(None);
        };

        // Valarius shares an enhancement with a faction: it attaches to no host, and an Omega
        // grant of attack resistance targets nothing instead of the host.
        if card
            .valarius_faction
            .as_ref()
            .is_some_and(|grant| grant.generation == card.entry_generation)
            && original.enhancement.is_some()
        {
            let shared_omega = original
                .enhancement
                .as_ref()
                .and_then(|enhancement| enhancement.activated.as_ref())
                .is_some_and(|activated| {
                    activated
                        .ops
                        .iter()
                        .any(|op| op.op() == "grantActionAttackResistance")
                });
            if let Some(enhancement) = original.to_mut().enhancement.as_mut() {
                enhancement.attach_to = None;
                if shared_omega && let Some(activated) = enhancement.activated.as_mut() {
                    activated.target = ActivatedBehaviorTarget::NoneValue;
                    activated.target_attached_host = Some(false);
                }
            }
        }

        if original.character.is_some()
            && self.leaders_world_theo_allowed(card)?
            && let Some(character) = original.to_mut().character.as_mut()
        {
            if let Some(activated) = character.activated.as_mut() {
                activated.allow_neutralized = Some(true);
            }
            for choice in character.activated_choices.iter_mut().flatten() {
                choice.allow_neutralized = Some(true);
            }
        }

        let mode = original.event.as_ref().and_then(|event| {
            event
                .modes
                .as_ref()?
                .iter()
                .find(|mode| Some(&mode.id) == card.event_mode.as_ref())
        });
        if let Some(event) = mode.map(|mode| mode.event.clone()) {
            original.to_mut().event = Some(event);
        }

        let president = card
            .entry_promotion_president
            .as_ref()
            .filter(|president| president.generation == card.entry_generation);
        if let Some(president) = president
            && original
                .character
                .as_ref()
                .is_some_and(|character| character.entry_promotion_president == Some(true))
            && let Some(character) = original.to_mut().character.as_mut()
        {
            character.initiate_hand_conflict_extra = Some(true);
            if president.profile == CardInstanceEntryPromotionPresidentProfile::John {
                character.first_new_mark_extra = Some(JsNumber::from(1.0));
            } else {
                character.destiny_to_diplomacy_leadership = Some(true);
            }
        }

        if original.agenda.is_some()
            && card.zone == ZoneName::Agenda
            && (card
                .major_agenda_generation
                .is_some_and(|generation| generation == card.entry_generation)
                || self.has_active_preeminence(card)?)
            && let Some(agenda) = original.to_mut().agenda.as_mut()
        {
            agenda.major = true;
            agenda.blocks_standard_victory = true;
        }

        if original
            .event
            .as_ref()
            .is_some_and(|event| event.chrysalis == Some(true))
            && self.chrysalis_waiver(&card.owner_seat)?
            && let Some(event) = original.to_mut().event.as_mut()
        {
            event.require_faction_marks = Some(MarkAmount {
                mark: MarkName::Vorlon,
                amount: 0,
            });
        }

        // The latest reveal of this printing's declaration decides whether its text was blanked.
        let revealed = if original.conflict.is_some() {
            self.state.conflicts.iter().rev().find(|conflict| {
                conflict.card_instance_id.as_deref() == Some(card.id.as_str())
                    && conflict.declaration_blanked_at_reveal.is_some()
                    && conflict
                        .declaration_source_generation
                        .is_none_or(|generation| generation == card.entry_generation)
            })
        } else {
            None
        };
        let declaration_blanked = match revealed {
            Some(conflict) => conflict.declaration_blanked_at_reveal == Some(true),
            None => self.reader().declaration_blanks(card)?,
        };
        if declaration_blanked {
            if let Some(agenda) = original.agenda.as_ref() {
                return literal(json!({
                    "id": original.id,
                    "agenda": {
                        "hidden": agenda.hidden,
                        "major": agenda.major,
                        "blocksStandardVictory": agenda.blocks_standard_victory,
                    },
                }))
                .map(|behavior| Some(Cow::Owned(behavior)));
            }
            if let Some(conflict) = original.conflict.as_ref() {
                return literal(json!({
                    "id": original.id,
                    "conflict": {
                        "conflictType": conflict.conflict_type,
                        "resolveFirst": false,
                        "rewardMargin": null,
                        "multiSide": false,
                        "war": conflict.war,
                        "automaticOpposition": 0,
                    },
                }))
                .map(|behavior| Some(Cow::Owned(behavior)));
            }
        }
        if original.aftermath.is_some() {
            let name = self.def(card)?.name.clone();
            return Ok(Some(printed_aftermath_behavior(original, &name)));
        }
        Ok(Some(original))
    }
}
