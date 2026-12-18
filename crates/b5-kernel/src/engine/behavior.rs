//! A card's behavior as the rules see it (`Engine.behavior`, `Engine.calculateCardBehavior`): the
//! printed rule-pack behavior with the engine's conversions, grants, event mode, reveal blanking and
//! printed aftermath name applied.
//!
//! TypeScript builds the converted and blanked behaviors as object literals of types with hundreds
//! of optional fields; `helpers::literal` reads the same literal through serde.

use super::content::BehaviorCow;
use super::{
    Engine,
    blanking::{hive_dormant_attachment, own_instance},
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    ActivatedBehaviorTarget, Behavior, CardInstance, CardInstanceEntryPromotionPresidentProfile,
    CardType, EnhancementBehaviorAttachmentPolicy, EnhancementOrContingencyOrAftermath, JsNumber,
    MarkAmount, MarkName, MatchState, PublicCardAbilities, ZoneName,
};
use serde_json::{Value, json};
use std::{borrow::Cow, cell::RefCell, collections::HashMap};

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

// ts: printedAftermathBehavior (stats.ts)
/// The aftermath names the printing it was played as, so negation can refer to it.
pub(crate) fn printed_aftermath_behavior(
    mut original: BehaviorCow,
    name: &str,
) -> BehaviorCow {
    if let Cow::Borrowed(behavior) = original
        && behavior.aftermath.is_some()
    {
        return Cow::Borrowed(printed_rule_pack_aftermath(behavior, name));
    }
    if let Some(aftermath) = original.to_mut().aftermath.as_mut() {
        aftermath.negation_printing_name = Some(name.to_owned());
    }
    original
}

/// Behavior identity to its printed variants by printing name.
type PrintedAftermaths = HashMap<usize, Vec<(String, &'static Box<Behavior>)>>;

thread_local! {
    /// Printed aftermath variants of rule-pack behaviors, by behavior identity and printing name
    /// (`printedAftermaths` in stats.ts, kept for the thread rather than one read scope).
    static PRINTED_AFTERMATHS: RefCell<PrintedAftermaths> = RefCell::new(HashMap::new());
}

/// The rule-pack `behavior` with its aftermath naming `name`, built once per thread and pair.
/// Each pair is leaked: a rule pack has a bounded number of aftermath behaviors and printings,
/// and the copy is then shared like the rule pack instead of cloned on every read.
#[expect(clippy::borrowed_box, reason = "a `BehaviorCow` borrows the rule pack's boxes")]
fn printed_rule_pack_aftermath(behavior: &'static Box<Behavior>, name: &str) -> &'static Box<Behavior> {
    let build = || -> &'static Box<Behavior> {
        let mut printed = behavior.clone();
        if let Some(aftermath) = printed.aftermath.as_mut() {
            aftermath.negation_printing_name = Some(name.to_owned());
        }
        Box::leak(Box::new(printed))
    };
    let key = std::ptr::from_ref(behavior) as usize;
    PRINTED_AFTERMATHS
        .try_with(|kept| {
            let mut kept = kept.borrow_mut();
            let names = kept.entry(key).or_default();
            if let Some((_, printed)) = names.iter().find(|(kept, _)| kept == name) {
                return *printed;
            }
            let printed = build();
            names.push((name.to_owned(), printed));
            printed
        })
        .unwrap_or_else(|_| build())
}

/// Card behaviors already worked out in one `&self` engine read (`scopedCardBehavior` in
/// stats.ts). A behavior reads only the state, the content and the command context, and none of
/// them can change while the read borrows the engine. Only behaviors borrowed from the rule pack
/// are kept, for the state's own cards (keyed by identity, as TypeScript's `Map<CardInstance>`):
/// a built behavior is worked out again rather than copied. An engine copy starts with none.
#[derive(Debug, Default)]
pub(crate) struct BehaviorScope(RefCell<Option<Memo>>);

/// A card identity, and its rule-pack behavior or none.
type Memo = super::blanking::FastMap<usize, Option<&'static Box<Behavior>>>;

/// The scopes one `share_reads` opened.
pub(crate) struct SharedReads<'s> {
    _behaviors: Option<OpenBehaviors<'s>>,
    _reads: Option<super::blanking::OpenReads<'s>>,
}

/// An open behavior memo, closed on drop (also on panic).
struct OpenBehaviors<'s>(&'s BehaviorScope);

impl Drop for OpenBehaviors<'_> {
    fn drop(&mut self) {
        self.0.0.borrow_mut().take();
    }
}

impl Clone for BehaviorScope {
    fn clone(&self) -> Self {
        Self::default()
    }
}

impl BehaviorScope {
    /// The memo key of `card`, inside a scope and when it is one of `state`'s own cards.
    fn key(&self, state: &MatchState, card: &CardInstance) -> Option<usize> {
        let open = self.0.borrow().is_some();
        (open && own_instance(state, card))
            .then(|| std::ptr::from_ref(card) as usize)
    }

    fn get(&self, key: usize) -> Option<Option<&'static Box<Behavior>>> {
        self.0.borrow().as_ref()?.get(&key).copied()
    }

    fn keep(&self, key: usize, behavior: Option<&BehaviorCow>) {
        let kept = match behavior {
            None => None,
            Some(Cow::Borrowed(behavior)) => Some(*behavior),
            Some(Cow::Owned(_)) => return,
        };
        if let Some(memo) = self.0.borrow_mut().as_mut() {
            memo.insert(key, kept);
        }
    }

    /// Run `read` inside a scope, closing it afterwards (also on panic). A nested scope keeps
    /// the enclosing one.
    fn enter<T>(&self, read: impl FnOnce() -> T) -> T {
        let _open = self.open();
        read()
    }

    fn open(&self) -> Option<OpenBehaviors<'_>> {
        if self.0.borrow().is_some() {
            return None;
        }
        *self.0.borrow_mut() = Some(Memo::default());
        Some(OpenBehaviors(self))
    }
}

impl Engine {
    // ts: Engine.behavior
    /// The card's behavior. TypeScript also takes `undefined` (giving `undefined`); callers with an
    /// optional card map over it. The read-scope cache (`scopedCardBehavior`) is not translated.
    pub fn behavior<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<BehaviorCow>> {
        let key = self.behavior_scope.key(&self.state, card);
        if let Some(kept) = key.and_then(|key| self.behavior_scope.get(key)) {
            return Ok(kept.map(Cow::Borrowed));
        }
        let behavior = self.calculate_card_behavior(card)?;
        if let Some(key) = key {
            self.behavior_scope.keep(key, behavior.as_ref());
        }
        Ok(behavior)
    }

    /// Shares repeated facts (behaviors, agenda policies, blanked text) for the rest of a `&self` read,
    /// which cannot change the state: `let _reads = self.share_reads();`.
    pub(crate) fn share_reads(&self) -> SharedReads<'_> {
        SharedReads { _behaviors: self.behavior_scope.open(), _reads: self.read_cache.open() }
    }

    /// Run a read with one card-behavior memo for all of it (`scopedCardBehavior` in stats.ts).
    pub(crate) fn with_behavior_scope<T>(&self, read: impl FnOnce() -> T) -> T {
        self.behavior_scope.enter(read)
    }

    // ts: Engine.chrysalisWaiver
    /// A seat controls an active card whose character text waives Chrysalis's Vorlon marks.
    pub(crate) fn chrysalis_waiver(&self, actor: &str) -> EngineResult<bool> {
        for card in controlled(&self.state.instances, actor) {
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
                    behavior.enhancement.as_deref().is_some_and(|enhancement| {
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
    ) -> EngineResult<Option<BehaviorCow>> {
        super::repeat_probe::probed!("calculate_card_behavior", self.probe_point(), (&card.id, super::repeat_probe::address(card)), super::repeat_probe::out_behavior, {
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

        let original = {
            // `def` without its personality, identity and conversion changes: none touches the behavior reference.
            let definition = self.reader().effective_catalog_definition(card)?.ok_or_else(|| {
                EngineError::Rejected(format!("Missing definition {}.", card.definition_id))
            })?;
            self.content.behavior(&self.state.manifest.ruleset_id, definition)?
        };
        let Some(mut original) = original else {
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
            original.to_mut().event = Some(Box::new(event));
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
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_rule_pack_aftermath_is_printed_once_per_name() -> EngineResult<()> {
        use super::super::error::EngineError;
        use super::{Cow, printed_aftermath_behavior};
        use crate::engine::content::get_behavior;
        let Some(Cow::Borrowed(original)) = get_behavior(Some("aftermath.collar-gun"))? else {
            return Err(EngineError::Rejected("aftermath.collar-gun is not a rule-pack behavior".to_owned()));
        };
        let first = printed_aftermath_behavior(Cow::Borrowed(original), "One");
        let again = printed_aftermath_behavior(Cow::Borrowed(original), "One");
        let other = printed_aftermath_behavior(Cow::Borrowed(original), "Two");
        let mut owned = original.clone();
        if let Some(aftermath) = owned.aftermath.as_mut() {
            aftermath.negation_printing_name = Some("One".to_owned());
        }
        assert!(matches!((&first, &again), (Cow::Borrowed(a), Cow::Borrowed(b)) if std::ptr::eq(*a, *b)));
        assert_eq!(**first, *owned, "same behavior as the per-read copy");
        assert_eq!(other.aftermath.as_ref().and_then(|a| a.negation_printing_name.as_deref()), Some("Two"));
        assert_eq!(original.aftermath.as_ref().and_then(|a| a.negation_printing_name.as_deref()), None, "rule pack unchanged");
        Ok(())
    }

    use super::*;
    use crate::engine::{content::get_behavior, error::EngineError};

    #[test]
    fn the_behavior_memo_keeps_borrowed_behaviors_inside_one_read() -> EngineResult<()> {
        let Some(Cow::Borrowed(draw)) = get_behavior(Some("event.draw-2"))? else {
            return Err(EngineError::Invariant("test: a borrowed rule-pack behavior"));
        };
        let scope = BehaviorScope::default();
        scope.keep(1, Some(&Cow::Borrowed(draw)));
        assert_eq!(scope.get(1), None, "outside a read nothing is kept");
        let copied = scope.enter(|| {
            scope.keep(1, Some(&Cow::Borrowed(draw)));
            scope.keep(2, None);
            scope.keep(3, Some(&Cow::Owned(draw.clone())));
            assert!(scope.get(1).flatten().is_some_and(|kept| std::ptr::eq(kept, draw)));
            assert_eq!(scope.get(2), Some(None), "no behavior is a kept answer");
            assert_eq!(scope.get(3), None, "a built behavior is worked out again");
            // A nested read keeps the enclosing memo.
            scope.enter(|| assert!(scope.get(1).is_some()));
            scope.clone()
        });
        assert_eq!(scope.get(1), None, "closed after the read");
        assert!(copied.0.borrow().is_none(), "an engine copy starts with none");
        let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            scope.enter(|| panic!("read failed"))
        }));
        assert!(panicked.is_err());
        assert!(scope.0.borrow().is_none(), "closed after a panic");
        Ok(())
    }
}
