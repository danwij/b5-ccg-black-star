//! Card-text blanking and the reads it depends on (`stats.ts`, `copied-definition.ts`,
//! `card-effect-applicability.ts`, `faction-enhancement-targets.ts`, `action-lifetime.ts`).
//!
//! These TypeScript helpers read three pieces of module-level context keyed by the state: the
//! effect recipient (`withEffectRecipient`), and two recursion guards (`resolvingCopies`,
//! `virtualHostReads`). A [`Reader`] carries them explicitly: the recipient by value, the guards
//! shared by every reader of one query. Of the TypeScript read-scope caches, [`ReadCache`] keeps
//! blanking, table enhancements and agenda policies.

use super::content::BehaviorCow;
use super::{
    Engine,
    content::Content,
    error::EngineResult,
    helpers::action_active,
};
use crate::model::{
    AbilityName, ActionGrantKind, AgendaBehavior, BehaviorFinalPaymentKind, EnhancementBehavior, CardDefinition, CardInstance,
    CardInstanceCopiedCardScope, CardType, ConflictStateStatus,
    EnhancementBehaviorAttachmentPolicy, EnhancementOrContingencyOrAftermath, MarkName, MatchState,
    NextCardCostOrRestoreTextOrInterceptInfluence, ZoneName, js,
};
use std::{borrow::Cow, cell::RefCell, collections::HashMap, rc::Rc, sync::Arc};

/// One enhancement's rules, shared: each ability read copies the whole list of them, and the rules are large.
#[derive(Debug, Clone)]
pub(crate) enum SharedEnhancement {
    Pack(&'static EnhancementBehavior),
    Built(Arc<EnhancementBehavior>),
}

impl std::ops::Deref for SharedEnhancement {
    type Target = EnhancementBehavior;
    fn deref(&self) -> &EnhancementBehavior {
        match self {
            Self::Pack(rules) => rules,
            Self::Built(rules) => rules,
        }
    }
}

/// Reads already worked out in one `&self` engine read (`withProjectionStatCache`). A [`Reader`]
/// sees only the state and the content, and the borrow of the engine keeps both unchanged, so
/// everything is dropped when the scope closes. Only reads with no effect recipient and no open
/// recursion guard are kept. An engine copy starts with none.
#[derive(Debug, Default)]
pub(crate) struct ReadCache(RefCell<Option<Reads>>);

/// An `abilityModifierSources` read: the ability (or none) and the provider kind.
pub(crate) type ModifierKey = (Option<AbilityName>, super::abilities::SourceKind);

pub(crate) use crate::model::js::FastMap;

#[derive(Debug, Default)]
struct Reads {
    /// By card identity, for the state's own cards.
    blanked: FastMap<usize, bool>,
    /// The source's position in `instances`, and its effect.
    enhancements: Option<Vec<(usize, SharedEnhancement)>>,
    /// By seat.
    policies: FastMap<String, Vec<Cow<'static, AgendaBehavior>>>,
    /// By card and definition identity, for the state's own cards read with their catalog or
    /// copied definition.
    traits: FastMap<(usize, usize), Vec<String>>,
    /// By card identity, for the state's own cards.
    behaviors: FastMap<usize, Option<BehaviorCow>>,
    /// By card identity, for the state's own cards: the final-payment kind of its behavior.
    payment_kinds: FastMap<usize, Option<BehaviorFinalPaymentKind>>,
    /// By ability and provider kind: the positions in `instances` of `abilityModifierSources`.
    modifier_sources: FastMap<ModifierKey, Vec<usize>>,
    /// By card identity, conflict and ability: an ambassador's value once opposing.
    opposing_abilities: FastMap<(usize, String, AbilityName), f64>,
    /// By card and definition identity (as for `traits`), ability and `heavy_victory`:
    /// `preDamageAbility` with nothing being checked.
    abilities: FastMap<(usize, usize, Option<AbilityName>, bool), f64>,
    /// The positions in `instances` of the cards attached to each host.
    attachments: Option<FastMap<String, Vec<usize>>>,
    /// The positions in `instances` of the cards in the agenda zone.
    agendas: Option<Vec<usize>>,
    /// By viewer: the state `planning_world` rebuilds for what-if reads.
    planning_states: HashMap<String, Box<MatchState>>,
    #[cfg(feature = "repeat-probe")]
    scope: u64,
}

/// An open read scope, closed on drop (also on panic).
pub(super) struct OpenReads<'s>(&'s ReadCache);

impl Drop for OpenReads<'_> {
    fn drop(&mut self) {
        self.0.0.borrow_mut().take();
    }
}

impl Clone for ReadCache {
    fn clone(&self) -> Self {
        Self::default()
    }
}

impl ReadCache {
    /// Run `read` inside a scope, closing it afterwards (also on panic). A nested scope keeps
    /// the enclosing one.
    pub(crate) fn enter<T>(&self, read: impl FnOnce() -> T) -> T {
        let _open = self.open();
        read()
    }

    /// Opens a scope until the returned guard drops; `None` inside an open one, which stays.
    pub(super) fn open(&self) -> Option<OpenReads<'_>> {
        if self.0.borrow().is_some() {
            return None;
        }
        *self.0.borrow_mut() = Some(Reads {
            #[cfg(feature = "repeat-probe")]
            scope: super::repeat_probe::fresh_id(),
            ..Reads::default()
        });
        Some(OpenReads(self))
    }

    /// `read` of a card's final-payment kind, once per open scope for the state's own cards.
    pub(crate) fn payment_kind(
        &self,
        state: &MatchState,
        card: &CardInstance,
        read: impl FnOnce() -> EngineResult<Option<BehaviorFinalPaymentKind>>,
    ) -> EngineResult<Option<BehaviorFinalPaymentKind>> {
        if self.0.borrow().is_none() || !state.instances.holds(card) {
            return read();
        }
        let key = std::ptr::from_ref(card) as usize;
        let kept = self.0.borrow().as_ref().and_then(|reads| reads.payment_kinds.get(&key).copied());
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let kind = read()?;
        if let Some(reads) = self.0.borrow_mut().as_mut() {
            reads.payment_kinds.insert(key, kind);
        }
        Ok(kind)
    }

    /// The kept positions of an `abilityModifierSources` read in the open scope.
    pub(crate) fn modifier_sources(&self, key: ModifierKey) -> Option<Vec<usize>> {
        self.0.borrow().as_ref()?.modifier_sources.get(&key).cloned()
    }

    pub(crate) fn keep_modifier_sources(&self, key: ModifierKey, positions: Vec<usize>) {
        if let Some(reads) = self.0.borrow_mut().as_mut() {
            reads.modifier_sources.insert(key, positions);
        }
    }

    /// `read` of an ambassador's ability once it opposes `conflict`, once per open scope for the state's own cards.
    pub(crate) fn opposing_ability(
        &self,
        state: &MatchState,
        card: &CardInstance,
        conflict: &str,
        ability: AbilityName,
        read: impl FnOnce() -> EngineResult<f64>,
    ) -> EngineResult<f64> {
        if self.0.borrow().is_none() || !state.instances.holds(card) {
            return read();
        }
        let key = (std::ptr::from_ref(card) as usize, conflict.to_owned(), ability);
        let kept = self.0.borrow().as_ref().and_then(|reads| reads.opposing_abilities.get(&key).copied());
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let value = read()?;
        if let Some(reads) = self.0.borrow_mut().as_mut() {
            reads.opposing_abilities.insert(key, value);
        }
        Ok(value)
    }

    /// `rebuild` of a viewer's planning state, once per open scope.
    pub(crate) fn planning_state(
        &self,
        viewer: &str,
        rebuild: impl FnOnce() -> EngineResult<MatchState>,
    ) -> EngineResult<MatchState> {
        let kept = self.0.borrow().as_ref().and_then(|reads| reads.planning_states.get(viewer).cloned());
        if let Some(kept) = kept {
            return Ok(*kept);
        }
        let state = rebuild()?;
        if let Some(reads) = self.0.borrow_mut().as_mut() {
            reads.planning_states.insert(viewer.to_owned(), Box::new(state.clone()));
        }
        Ok(state)
    }

    /// The open scope's identity, or 0.
    #[cfg(feature = "repeat-probe")]
    pub(crate) fn probe_scope(&self) -> u64 {
        self.0.borrow().as_ref().map_or(0, |reads| reads.scope)
    }
}

/// The recursion guards TypeScript keeps per state for the duration of a read.
#[derive(Debug, Default)]
struct Guards {
    resolving_copies: RefCell<Vec<String>>,
    virtual_host_reads: RefCell<Vec<String>>,
}

thread_local! {
    /// Empty guards no reader holds any more, for the next fresh reader.
    static SPARE_GUARDS: RefCell<Vec<Rc<Guards>>> = const { RefCell::new(Vec::new()) };
}

/// The guards shared by every reader of one query. A fresh reader takes recycled empty guards:
/// `Engine::reader` runs on nearly every read, and a new allocation each time showed as heap time.
#[derive(Debug, Clone)]
struct SharedGuards(Rc<Guards>);

impl SharedGuards {
    fn fresh() -> Self {
        let spare = SPARE_GUARDS.try_with(|spare| spare.borrow_mut().pop()).ok().flatten();
        Self(spare.unwrap_or_default())
    }
}

impl std::ops::Deref for SharedGuards {
    type Target = Guards;
    fn deref(&self) -> &Guards {
        &self.0
    }
}

impl Drop for SharedGuards {
    fn drop(&mut self) {
        // Only guards no other reader shares, left empty, can start another query.
        if Rc::strong_count(&self.0) == 1
            && self.0.resolving_copies.borrow().is_empty()
            && self.0.virtual_host_reads.borrow().is_empty()
        {
            let _ = SPARE_GUARDS.try_with(|spare| {
                let mut spare = spare.borrow_mut();
                if spare.len() < 64 {
                    spare.push(Rc::clone(&self.0));
                }
            });
        }
    }
}

/// A strict-equality key for `attachedTo === hostId`, where the host may be undefined, null or an ID.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HostKey<'a> {
    Undefined,
    Null,
    Id(&'a str),
}

impl HostKey<'_> {
    /// `card.attachedTo === hostId`; `attachedTo` is a required `string | null`.
    fn matches(self, attached_to: Option<&str>) -> bool {
        match self {
            Self::Undefined => false,
            Self::Null => attached_to.is_none(),
            Self::Id(id) => attached_to == Some(id),
        }
    }
}

/// Reads with the TypeScript module context made explicit.
#[derive(Debug, Clone)]
pub(crate) struct Reader<'a> {
    pub state: &'a MatchState,
    pub content: &'a Content,
    pub(crate) recipient: Option<&'a CardInstance>,
    guards: SharedGuards,
    /// ts: continuityVictoryStates, which is keyed by the engine's own state.
    pub(crate) heavy_victory: bool,
    cache: Option<&'a ReadCache>,
    /// The state version a repeat is judged by.
    #[cfg(feature = "repeat-probe")]
    probe_version: u64,
}

pub(crate) type TextActive<'r, 'a> = &'r dyn Fn(&'a CardInstance) -> EngineResult<bool>;

pub(crate) fn in_zone(card: &CardInstance, zones: &[ZoneName]) -> bool {
    zones.contains(&card.zone)
}

pub(crate) const ACTIVE: &[ZoneName] = &[ZoneName::Support, ZoneName::InnerCircle];
pub(crate) const IN_PLAY: &[ZoneName] =
    &[ZoneName::Support, ZoneName::InnerCircle, ZoneName::Agenda];

// ts: rumorEnhancement (stats.ts)
/// A Rumor Mongers card is an enhancement, not a second character body or text provider.
pub(crate) fn rumor_enhancement(card: &CardInstance) -> bool {
    card.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Enhancement)
        && card
            .entry_promotion_rumor
            .as_ref()
            .is_some_and(|rumor| rumor.generation == card.entry_generation)
        && in_zone(card, ACTIVE)
}

// ts: hiveCharacterEnhancement (stats.ts)
pub(crate) fn hive_character_enhancement(card: &CardInstance) -> bool {
    card.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Enhancement)
        && card
            .leaders_world_hive
            .as_ref()
            .is_some_and(|hive| hive.generation == card.entry_generation)
        && in_zone(card, ACTIVE)
}

// ts: inactiveCharacterBody (stats.ts)
pub(crate) fn inactive_character_body(card: &CardInstance) -> bool {
    rumor_enhancement(card) || hive_character_enhancement(card)
}

/// Whether `card` is one of `state`'s own instances, not a copy.
pub(crate) fn own_instance(state: &MatchState, card: &CardInstance) -> bool {
    state.instances.holds(card)
}

/// Whether `activeStatSources` lists the card.
pub(crate) fn active_stat_source(state: &MatchState, card: &CardInstance) -> bool {
    !inactive_character_body(card) && !hive_dormant_attachment(state, card)
}

// ts: hiveDormantAttachment (stats.ts)
pub(crate) fn hive_dormant_attachment(state: &MatchState, card: &CardInstance) -> bool {
    // An unattached card has no host to look up (no instance has an empty id).
    let Some(host) = card
        .attached_to
        .as_deref()
        .and_then(|host| state.instances.get(host))
    else {
        return false;
    };
    let Some(original) = host.leaders_world_hive_attachments.as_ref() else {
        return false;
    };
    hive_character_enhancement(host)
        && original.generation == host.entry_generation
        && original
            .attachments
            .iter()
            .any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
}

// ts: unstuckPlaceholder (card-effect-applicability.ts)
pub(crate) fn unstuck_placeholder(card: Option<&CardInstance>) -> bool {
    card.is_some_and(|card| {
        card.unstuck_in_time
            .as_ref()
            .is_some_and(|unstuck| unstuck.generation == card.entry_generation)
            && in_zone(card, ACTIVE)
    })
}

// ts: isaMemberSeats (stats.ts)
pub(crate) fn isa_member_seats(state: &MatchState) -> Vec<&str> {
    if !state.isa.exists {
        return Vec::new();
    }
    state
        .factions
        .iter()
        .filter(|seat| !seat.eliminated && state.isa.members.contains(&seat.seat_id))
        .map(|seat| seat.seat_id.as_str())
        .collect()
}

/// `[...new Set(values)]`: first occurrences, in order.
pub(crate) fn unique<'v>(values: impl IntoIterator<Item = &'v String>) -> Vec<&'v String> {
    let mut seen: Vec<&String> = Vec::new();
    for value in values {
        if !seen.contains(&value) {
            seen.push(value);
        }
    }
    seen
}

impl Engine {
    /// A reader of this engine's state with no effect recipient and fresh recursion guards.
    /// A reader of another state with this engine's content: a hypothetical board.
    pub(crate) fn reader_over<'a>(&'a self, state: &'a MatchState) -> Reader<'a> {
        Reader {
            state,
            content: &self.content,
            recipient: None,
            guards: SharedGuards::fresh(),
            heavy_victory: false,
            cache: None,
            #[cfg(feature = "repeat-probe")]
            probe_version: super::repeat_probe::fresh_id() << 24,
        }
    }

    pub(crate) fn reader(&self) -> Reader<'_> {
        let recipient = self.context.effect_recipient.borrow();
        let recipient = recipient.as_ref().and_then(|id| self.state.instances.get(id));
        Reader {
            state: &self.state,
            content: &self.content,
            recipient,
            guards: SharedGuards::fresh(),
            heavy_victory: self.context.continuity_victory,
            cache: recipient.is_none().then_some(&self.read_cache),
            #[cfg(feature = "repeat-probe")]
            probe_version: self.probe.version(),
        }
    }

    // ts: the abandonedSources branch of Engine.markTotal and Engine.canRotateCard, with
    // withEffectRecipient and withoutProjectionStatCache
    /// Read a card as the effect recipient while abandoned sources could change which effects
    /// apply to it.
    pub(crate) fn as_effect_recipient<T>(&self, card: &CardInstance, read: impl FnOnce() -> T) -> T {
        if self.state.abandoned_sources.as_ref().is_none_or(Vec::is_empty) {
            return read();
        }
        let prior = self.context.effect_recipient.replace(Some(card.id.clone()));
        let result = read();
        self.context.effect_recipient.replace(prior);
        result
    }

    /// A reader of a changed copy of the state, which the shared cache knows nothing about.
    pub(crate) fn reader_of<'s>(&'s self, state: &'s MatchState) -> Reader<'s> {
        Reader {
            state,
            cache: None,
            #[cfg(feature = "repeat-probe")]
            probe_version: super::repeat_probe::fresh_id() << 24,
            ..self.reader()
        }
    }

    // ts: Engine.hostTextBlanked
    pub(crate) fn host_text_blanked(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.bluff_reveal_banned(card) {
            return Ok(true);
        }
        self.reader().card_text_blanked(card)
    }
}

impl<'a> Reader<'a> {
    /// The same read with another effect recipient (`withEffectRecipient`), sharing the guards.
    pub(crate) fn with_recipient(&self, recipient: Option<&'a CardInstance>) -> Reader<'a> {
        Reader {
            recipient,
            ..self.clone()
        }
    }

    #[cfg(feature = "repeat-probe")]
    pub(crate) fn probe_point(&self) -> super::repeat_probe::Point {
        super::repeat_probe::Point {
            version: self.probe_version,
            scope: self.cache.map_or(0, ReadCache::probe_scope),
        }
    }

    pub(crate) fn is_recipient(&self, card: &CardInstance) -> bool {
        self.recipient
            .is_some_and(|recipient| std::ptr::eq(recipient, card))
    }

    // ts: effectiveCatalogDefinition (copied-definition.ts)
    pub(crate) fn effective_catalog_definition(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<&'a CardDefinition>> {
        super::repeat_probe::probed!("effective_catalog_definition", self.probe_point(), (&card.id, super::repeat_probe::address(card)), |result: &EngineResult<Option<&CardDefinition>>| result.as_ref().ok().copied().flatten().map_or(0, |definition| super::repeat_probe::address(definition) as u64), {
        match self.content.definition(&card.definition_id) {
            Some(base) => self.effective_instance_definition(card, base).map(Some),
            None => Ok(None),
        }
        })
    }

    // ts: effectiveInstanceDefinition (copied-definition.ts)
    /// The printing, or the definition copied onto this entry of the card. A text copy applies
    /// only while its granting attachment is in play, rotated, unneutralized, its actions are
    /// live and its own text is not blanked.
    pub(crate) fn effective_instance_definition<'d>(
        &self,
        card: &'a CardInstance,
        base: &'d CardDefinition,
    ) -> EngineResult<&'d CardDefinition>
    where
        'a: 'd,
    {
        let Some(copy) = card.copied_card.as_ref() else {
            return Ok(base);
        };
        if copy.generation != card.entry_generation {
            return Ok(base);
        }
        if copy.scope != CardInstanceCopiedCardScope::Text {
            return Ok(&copy.definition);
        }
        // The engine always reads with its state and catalog; only the granting source can be missing.
        let Some(granting) = copy.granting_source.as_ref() else {
            return Ok(base);
        };
        let Some(source) = self.state.instances.get(&granting.id) else {
            return Ok(base);
        };
        let action_id = copy.action_id.as_deref();
        if source.entry_generation != granting.generation
            || source.attached_to.as_deref() != Some(card.id.as_str())
            || source.face_down
            || !in_zone(source, ACTIVE)
            || !source.rotated
            || source.neutralized
            || !js::truthy_str(action_id)
            || !action_active(self.state, action_id)
            || !action_active(self.state, copy.granting_action_id.as_deref())
        {
            return Ok(base);
        }
        let actions = || self.state.source_actions.iter().flatten();
        if !actions().any(|action| {
            Some(action.id.as_str()) == action_id
                && action.source_id == card.id
                && action.generation == card.entry_generation
        }) {
            return Ok(base);
        }
        if let Some(granting_action) = copy
            .granting_action_id
            .as_deref()
            .filter(|id| !id.is_empty())
        {
            let granted = actions().any(|action| {
                action.id == granting_action
                    && action.source_id == source.id
                    && action.generation == source.entry_generation
                    && (action.rotation_sequence.is_none()
                        || action.preserved
                        || action.rotation_sequence == source.rotation_sequence)
            });
            if !granted {
                return Ok(base);
            }
        }
        if self.guards.resolving_copies.borrow().contains(&card.id) {
            return Ok(base);
        }
        self.guards
            .resolving_copies
            .borrow_mut()
            .push(card.id.clone());
        let blanked = self.card_text_blanked(source);
        self.guards
            .resolving_copies
            .borrow_mut()
            .retain(|id| id != &card.id);
        Ok(if blanked? { base } else { &copy.definition })
    }

    /// `getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[rulesetId])`.
    pub(crate) fn card_behavior(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<BehaviorCow>> {
        super::repeat_probe::probed!("card_behavior", self.probe_point(), (&card.id, super::repeat_probe::address(card)), super::repeat_probe::out_behavior, {
        let Some(cache) = self.cacheable() else {
            return self.uncached_card_behavior(card);
        };
        let key = own_instance(self.state, card).then(|| std::ptr::from_ref(card) as usize);
        let Some(key) = key else {
            return self.uncached_card_behavior(card);
        };
        let kept = cache.0.borrow().as_ref().and_then(|reads| reads.behaviors.get(&key).cloned());
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let behavior = self.uncached_card_behavior(card)?;
        if let Some(reads) = cache.0.borrow_mut().as_mut() {
            reads.behaviors.insert(key, behavior.clone());
        }
        Ok(behavior)
        })
    }

    fn uncached_card_behavior(&self, card: &'a CardInstance) -> EngineResult<Option<BehaviorCow>> {
        match self.effective_catalog_definition(card)? {
            Some(definition) => self.content.behavior(&self.state.manifest.ruleset_id, definition),
            None => Ok(None),
        }
    }

    // ts: cardTextBlanked (stats.ts)
    pub(crate) fn card_text_blanked(&self, card: &'a CardInstance) -> EngineResult<bool> {
        super::repeat_probe::probed!("card_text_blanked", self.probe_point(), (&card.id, super::repeat_probe::address(card)), super::repeat_probe::out_debug, {
        if let Some(recipient) = self.recipient {
            let unblanked = self.with_recipient(None);
            let text_active = |source: &'a CardInstance| -> EngineResult<bool> {
                Ok(!unblanked.uncached_card_text_blanked(source)?)
            };
            if !self.card_effect_applies(card, recipient, Some(&text_active))? {
                return Ok(true);
            }
        }
        let Some(cache) = self.cacheable() else {
            return self.uncached_card_text_blanked(card);
        };
        let key = own_instance(self.state, card).then(|| std::ptr::from_ref(card) as usize);
        if let Some(key) = key
            && let Some(kept) = cache.0.borrow().as_ref().and_then(|reads| reads.blanked.get(&key).copied())
        {
            return Ok(kept);
        }
        let blanked = self.uncached_card_text_blanked(card)?;
        if let Some(key) = key
            && let Some(reads) = cache.0.borrow_mut().as_mut()
        {
            reads.blanked.insert(key, blanked);
        }
        Ok(blanked)
        })
    }

    /// The scope's cache, when this read may use it: the result then depends on the state alone.
    pub(super) fn cacheable(&self) -> Option<&'a ReadCache> {
        self.cache.filter(|_| {
            self.recipient.is_none()
                && self.guards.resolving_copies.borrow().is_empty()
                && self.guards.virtual_host_reads.borrow().is_empty()
        })
    }

    /// `read` of `effectiveTraits` (traits.ts), once per read scope when the result depends on
    /// the state alone: the state's own card, read with a definition that lives as long as the
    /// scope (its catalog or copied definition).
    pub(crate) fn kept_traits(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        read: impl FnOnce() -> EngineResult<Vec<String>>,
    ) -> EngineResult<Vec<String>> {
        let Some((cache, key)) = self.kept_key(card, definition) else {
            return read();
        };
        let kept = cache.0.borrow().as_ref().and_then(|reads| reads.traits.get(&key).cloned());
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let traits = read()?;
        if let Some(reads) = cache.0.borrow_mut().as_mut() {
            reads.traits.insert(key, traits.clone());
        }
        Ok(traits)
    }

    /// The scope's cache and the card and definition identities, when a read of `card` with
    /// `definition` depends on the state alone: the state's own card, read with a definition that
    /// lives as long as the scope (its catalog or copied definition).
    fn kept_key(&self, card: &CardInstance, definition: &CardDefinition) -> Option<(&'a ReadCache, (usize, usize))> {
        let cache = self.cacheable()?;
        let lasting = self
            .content
            .definition(&card.definition_id)
            .is_some_and(|catalog| std::ptr::eq(catalog, definition))
            || card.copied_card.as_ref().is_some_and(|copy| std::ptr::eq(&copy.definition, definition));
        (own_instance(self.state, card) && lasting)
            .then(|| (cache, (std::ptr::from_ref(card) as usize, std::ptr::from_ref(definition) as usize)))
    }

    /// `read` of `preDamageAbility` (stats.ts) with nothing being checked, once per read scope
    /// under the terms of `kept_traits`.
    pub(crate) fn kept_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: Option<AbilityName>,
        read: impl Fn() -> EngineResult<f64>,
    ) -> EngineResult<f64> {
        let Some((cache, (card_key, definition_key))) = self.kept_key(card, definition) else {
            return read();
        };
        let key = (card_key, definition_key, ability, self.heavy_victory);
        let kept = cache.0.borrow().as_ref().and_then(|reads| reads.abilities.get(&key).copied());
        if let Some(kept) = kept {
            if check_abilities() {
                let fresh = read()?;
                if fresh.to_bits() != kept.to_bits() {
                    return Err(super::error::EngineError::Invariant("B5_CHECK_ABILITIES: a kept ability value differs from a fresh read"));
                }
                let checks = ABILITY_CHECKS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                if checks.is_multiple_of(100_000) {
                    report_ability_checks(checks);
                }
            }
            return Ok(kept);
        }
        let value = read()?;
        if let Some(reads) = cache.0.borrow_mut().as_mut() {
            reads.abilities.insert(key, value);
        }
        Ok(value)
    }

    // ts: tableEnhancements (stats.ts)
    /// `uncached_table_enhancements`, once per read scope.
    pub(crate) fn table_enhancements(
        &self,
    ) -> EngineResult<Vec<(&'a CardInstance, SharedEnhancement)>> {
        super::repeat_probe::probed!("table_enhancements", self.probe_point(), (), |result: &EngineResult<Vec<(&CardInstance, SharedEnhancement)>>| super::repeat_probe::hash_of(&result.as_ref().ok().map(|found| found.iter().map(|(card, effect)| (card.id.clone(), format!("{:?}", **effect))).collect::<Vec<_>>())), {
        let Some(cache) = self.cacheable() else {
            return self.uncached_table_enhancements();
        };
        let kept = cache.0.borrow().as_ref().and_then(|reads| reads.enhancements.clone());
        if let Some(kept) = kept {
            return Ok(kept
                .into_iter()
                .filter_map(|(id, effect)| Some((self.state.instances.get_index(id)?.1, effect)))
                .collect());
        }
        let effects = self.uncached_table_enhancements()?;
        if let Some(reads) = cache.0.borrow_mut().as_mut() {
            reads.enhancements =
                effects.iter().map(|(source, effect)| Some((self.state.instances.position(source)?, effect.clone()))).collect();
        }
        Ok(effects)
        })
    }

    // ts: activeAgendaPolicies (stats.ts)
    /// `uncached_active_agenda_policies`, once per seat and read scope.
    pub(crate) fn active_agenda_policies(
        &self,
        seat_id: &str,
    ) -> EngineResult<Vec<Cow<'static, AgendaBehavior>>> {
        let Some(cache) = self.cacheable() else {
            return self.uncached_active_agenda_policies(seat_id);
        };
        let kept = cache.0.borrow().as_ref().and_then(|reads| reads.policies.get(seat_id).cloned());
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let policies = self.uncached_active_agenda_policies(seat_id)?;
        if let Some(reads) = cache.0.borrow_mut().as_mut() {
            reads.policies.insert(seat_id.to_owned(), policies.clone());
        }
        Ok(policies)
    }

    // ts: uncachedCardTextBlanked (stats.ts)
    fn uncached_card_text_blanked(&self, card: &'a CardInstance) -> EngineResult<bool> {
        let state = self.state;
        if rumor_enhancement(card) || hive_dormant_attachment(state, card) {
            return Ok(true);
        }
        if card
            .continuity_stops
            .as_ref()
            .is_some_and(|stops| stops.converted_here && stops.generation == card.entry_generation)
        {
            return Ok(true);
        }
        let behavior = self.card_behavior(card)?;
        let enhancement = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref());
        if enhancement.is_some_and(|effect| effect.presidential_coup.unwrap_or(false)) {
            return Ok(false);
        }
        let character_unblankable = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.as_ref())
            .is_some_and(|character| character.cannot_be_blanked.unwrap_or(false));
        let agenda_unblankable = behavior
            .as_ref()
            .and_then(|behavior| behavior.agenda.as_ref())
            .is_some_and(|agenda| agenda.cannot_be_blanked.unwrap_or(false));
        let enhancement_unblankable =
            enhancement.is_some_and(|effect| effect.cannot_be_blanked.unwrap_or(false));
        if (!hive_character_enhancement(card) && character_unblankable)
            || agenda_unblankable
            || enhancement_unblankable
        {
            return Ok(false);
        }
        if self.zathras_text_restored(card) {
            return Ok(false);
        }
        if self.card_irrevocable(card)? {
            return Ok(false);
        }
        let rotation = card.rotation_sequence.unwrap_or(0);
        if card.rotated
            && card.reaction_nuclear_blanks.iter().flatten().any(|blank| {
                blank.generation == card.entry_generation && blank.rotation == rotation
            })
        {
            return Ok(true);
        }
        for action in state.source_actions.iter().flatten() {
            let Some(boost) = action.boost.as_ref() else {
                continue;
            };
            let targeted = || {
                boost.targets.iter().any(|target| {
                    target.id == card.id && target.generation == card.entry_generation
                })
            };
            if !boost.spec.blank_text.unwrap_or(false) || !targeted() {
                continue;
            }
            if boost.spec.mindwalkers.unwrap_or(false) {
                let provider = state
                    .instances
                    .get(boost.spec.permission_source_id.as_deref().unwrap_or(""));
                let Some(provider) = provider else {
                    continue;
                };
                if Some(provider.entry_generation) != boost.spec.permission_source_generation
                    || !in_zone(provider, ACTIVE)
                    || self.card_text_blanked(provider)?
                {
                    continue;
                }
            }
            if !action_active(state, Some(&action.id)) {
                continue;
            }
            let Some(source) = state.instances.get(&action.source_id) else {
                continue;
            };
            if source.entry_generation == action.generation
                && in_zone(source, ACTIVE)
                && source.rotated
                && (action.preserved || source.rotation_sequence == action.rotation_sequence)
                && targeted()
            {
                return Ok(true);
            }
        }
        if self.has_active_group_suppression(card) {
            return Ok(true);
        }
        if card.zone == ZoneName::Agenda {
            let host = match state
                .factions
                .iter()
                .find(|seat| seat.seat_id == card.controller_seat)
            {
                None => HostKey::Undefined,
                Some(seat) => seat
                    .ambassador_instance_id
                    .as_deref()
                    .map_or(HostKey::Null, HostKey::Id),
            };
            for source in self.blanking_attachments(host) {
                if !in_zone(source, ACTIVE) || !host.matches(source.attached_to.as_deref()) {
                    continue;
                }
                let disrupts = self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.aftermath.as_ref()?.disrupt_host_faction_agenda)
                    .unwrap_or(false);
                if disrupts && !self.card_text_blanked(source)? {
                    return Ok(true);
                }
            }
        }
        if card.neutralized
            && card.neutralization_blanking.iter().flatten().any(|effect| {
                effect.generation == card.entry_generation
                    && effect.sequence == card.neutralized_at_sequence
            })
        {
            return Ok(true);
        }
        if self.declaration_blanks(card)? {
            return Ok(true);
        }
        let is_location = self
            .effective_catalog_definition(card)?
            .is_some_and(|definition| definition.primary_type == CardType::Location);
        let unrest = state
            .factions
            .iter()
            .find(|seat| seat.seat_id == card.controller_seat)
            .map_or(0, |seat| seat.unrest);
        if is_location && unrest >= 4 {
            for source in self.effect_attachments(Some(&card.id))? {
                if source.attached_to.as_deref() != Some(card.id.as_str())
                    || !in_zone(source, ACTIVE)
                    || source.neutralized
                {
                    continue;
                }
                let independence = self.card_behavior(source)?.and_then(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .and_then(|effect| effect.attachment_policy)
                }) == Some(EnhancementBehaviorAttachmentPolicy::Independence);
                if independence && !self.card_text_blanked(source)? {
                    return Ok(true);
                }
            }
        }
        let captured = js::truthy_str(card.captured_from_seat.as_deref())
            && card.suppressed_until_turn.is_none();
        let inherent_capture_exception = captured
            && (card
                .colony_text_permission
                .as_ref()
                .is_some_and(|permission| {
                    permission.generation == card.entry_generation
                        && permission.controller == card.controller_seat
                })
                || behavior
                    .as_ref()
                    .and_then(|behavior| behavior.location.as_ref()?.usable_text_while_captured)
                    .unwrap_or(false));
        let restored_capture = inherent_capture_exception
            || (captured && {
                let mut restored = false;
                for source in self.effect_attachments(Some(&card.id))? {
                    if self.host_effect_applies(source, card)?
                        && in_zone(source, ACTIVE)
                        && !source.neutralized
                        && !self.card_text_blanked(source)?
                        && self
                            .card_behavior(source)?
                            .and_then(|behavior| {
                                behavior
                                    .enhancement
                                    .as_ref()?
                                    .restore_captured_location_text
                            })
                            .unwrap_or(false)
                    {
                        restored = true;
                        break;
                    }
                }
                restored
            });
        if (card.suppressed
            && !restored_capture
            && self.action_grant_amount(card, ActionGrantKind::ClearSuppression, None)? == 0)
            || self.has_live_text_suppression(card)
        {
            return Ok(true);
        }
        for source in self.effect_attachments(Some(&card.id))? {
            let suppressed = (source.suppressed || self.has_live_text_suppression(source))
                && !self.zathras_text_restored(source);
            if hive_dormant_attachment(state, source)
                || source
                    .continuity_stops
                    .as_ref()
                    .is_some_and(|stops| stops.converted_here)
                || source.attached_to.as_deref() != Some(card.id.as_str())
                || source.neutralized
                || suppressed
                || !in_zone(source, ACTIVE)
            {
                continue;
            }
            if self.effective_catalog_definition(source)?.is_none() {
                continue;
            }
            let Some(behavior) = self.card_behavior(source)? else {
                continue;
            };
            let blanks = behavior
                .enhancement
                .as_ref()
                .is_some_and(|effect| effect.blank_host_while_attached.unwrap_or(false))
                || behavior.aftermath.as_ref().is_some_and(|aftermath| {
                    aftermath.friendless_forgotten.unwrap_or(false)
                        || aftermath.blank_host_while_attached.unwrap_or(false)
                });
            if blanks {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `card.textSuppressions?.some(live this turn or later)`.
    fn has_live_text_suppression(&self, card: &CardInstance) -> bool {
        card.text_suppressions.iter().flatten().any(|effect| {
            effect.generation == card.entry_generation
                && action_active(self.state, effect.card_action_id.as_deref())
                && effect.turn >= self.state.turn
        })
    }

    // ts: activeGroupSuppressions (stats.ts), as a non-empty test
    pub(crate) fn has_active_group_suppression(&self, card: &CardInstance) -> bool {
        self.active_group_suppressions(card).next().is_some()
    }

    /// The highest Ready cost of the card's group suppressions, 0 without one.
    pub(crate) fn group_suppression_ready_cost(&self, card: &CardInstance) -> i64 {
        self.active_group_suppressions(card).map(|effect| effect.ready_cost).fold(0, i64::max)
    }

    // ts: activeGroupSuppressions (stats.ts)
    fn active_group_suppressions<'c>(
        &self,
        card: &'c CardInstance,
    ) -> impl Iterator<Item = &'c crate::model::CardInstanceGroupSuppressions> {
        let rotation = card.rotation_sequence.unwrap_or(0);
        card.group_suppressions.iter().flatten().filter(move |effect| {
            card.rotated
                && effect.generation == card.entry_generation
                && effect.rotation_sequence == rotation
                && action_active(self.state, effect.action_id.as_deref())
        })
    }

    // ts: zathrasTextRestored (stats.ts)
    fn zathras_text_restored(&self, card: &CardInstance) -> bool {
        let state = self.state;
        state.zathras_effects.iter().flatten().any(|effect| {
            let Some(source) = state.instances.get(&effect.source_id) else {
                return false;
            };
            if effect.kind != NextCardCostOrRestoreTextOrInterceptInfluence::RestoreText
                || effect.target != card.id
                || !effect
                    .target_generation
                    .is_some_and(|generation| generation == card.entry_generation)
                || !action_active(state, effect.card_action_id.as_deref())
                || source.entry_generation != effect.source_generation
                || !in_zone(source, ACTIVE)
                || source.neutralized
            {
                return false;
            }
            let action = state
                .source_actions
                .iter()
                .flatten()
                .find(|action| Some(action.id.as_str()) == effect.card_action_id.as_deref());
            action.is_some_and(|action| action.preserved)
                || (source.rotated
                    && action
                        .is_none_or(|action| action.rotation_sequence == source.rotation_sequence))
        })
    }

    // ts: cardIrrevocable (stats.ts)
    pub(crate) fn card_irrevocable(&self, card: &'a CardInstance) -> EngineResult<bool> {
        if !in_zone(card, IN_PLAY) || card.face_down {
            return Ok(false);
        }
        if card.sponsored_irrevocable.is_some() {
            return Ok(true);
        }
        let definition = self.effective_catalog_definition(card)?;
        let behavior = match definition {
            Some(definition) => self.content.behavior(&self.state.manifest.ruleset_id, definition)?,
            None => None,
        };
        let effect = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref());
        if behavior
            .as_ref()
            .is_some_and(|behavior| behavior.crusade.is_some())
            && !card.suppressed
            && !self.has_live_text_suppression(card)
        {
            return Ok(true);
        }
        if let Some(threshold) = effect.and_then(|effect| effect.irrevocable_at_isa_members) {
            return Ok(threshold <= js_length(isa_member_seats(self.state).len()));
        }
        Ok(
            definition.is_some_and(|definition| definition.irrevocable.unwrap_or(false))
                || effect.is_some_and(|effect| effect.irrevocable.unwrap_or(false)),
        )
    }

    // ts: scanAttachments / blankingAttachments (stats.ts)
    /// The cards whose `attachedTo` strictly equals `host`, in instance order.
    fn blanking_attachments(&self, host: HostKey<'_>) -> Vec<&'a CardInstance> {
        let scan = || self.state.instances.values().filter(|source| host.matches(source.attached_to.as_deref())).collect::<Vec<_>>();
        // Where cards are depends on the state alone, so an open recursion guard does not matter here.
        if let HostKey::Id(id) = host
            && let Some(cache) = self.cache
            && let Some(reads) = cache.0.borrow_mut().as_mut()
        {
            let hosts = reads.attachments.get_or_insert_with(|| {
                let mut hosts: FastMap<String, Vec<usize>> = FastMap::default();
                for (position, card) in self.state.instances.values().enumerate() {
                    if let Some(host) = &card.attached_to {
                        hosts.entry(host.clone()).or_default().push(position);
                    }
                }
                hosts
            });
            let positions = hosts.get(id).into_iter().flatten();
            let kept = positions.filter_map(|position| Some(self.state.instances.get_index(*position)?.1)).collect();
            debug_assert_eq!(kept, scan(), "the kept attachments of {id}");
            return kept;
        }
        scan()
    }

    // ts: attachedCards (stats.ts)
    pub(crate) fn attached_cards(&self, host_id: &str) -> Vec<&'a CardInstance> {
        self.blanking_attachments(HostKey::Id(host_id))
    }

    /// A reader of another state object (`{ ...state, instances }`): TypeScript keys its read
    /// context by the state, so the copy starts with no recipient and fresh recursion guards.
    pub(crate) fn detached(state: &'a MatchState, content: &'a Content) -> Reader<'a> {
        Reader {
            state,
            content,
            recipient: None,
            guards: SharedGuards::fresh(),
            heavy_victory: false,
            cache: None,
            #[cfg(feature = "repeat-probe")]
            probe_version: super::repeat_probe::fresh_id() << 24,
        }
    }

    // ts: effectAttachments (stats.ts)
    pub(crate) fn effect_attachments(
        &self,
        host_id: Option<&'a str>,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let host = host_id
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id));
        match (host, host_id) {
            (Some(host), _) => self.host_effect_sources(host),
            (None, Some(id)) => Ok(self.blanking_attachments(HostKey::Id(id))),
            (None, None) => Ok(self.blanking_attachments(HostKey::Undefined)),
        }
    }

    // ts: hostEffectApplies (stats.ts)
    pub(crate) fn host_effect_applies(
        &self,
        source: &'a CardInstance,
        host: &'a CardInstance,
    ) -> EngineResult<bool> {
        if source.attached_to.as_deref() == Some(host.id.as_str()) {
            return Ok(true);
        }
        if !source
            .valarius_faction
            .as_ref()
            .is_some_and(|grant| grant.generation == source.entry_generation)
        {
            return Ok(false);
        }
        Ok(self
            .host_effect_sources(host)?
            .iter()
            .any(|candidate| candidate.id == source.id))
    }

    // ts: hostEffectSources (stats.ts)
    /// A host's attachments, plus, for a Centauri-loyal fleet in play, the Valarius-shared
    /// enhancements of its controller.
    pub(crate) fn host_effect_sources(
        &self,
        host: &'a CardInstance,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let physical = self.blanking_attachments(HostKey::Id(&host.id));
        let Some(definition) = self.effective_catalog_definition(host)? else {
            return Ok(physical);
        };
        if definition.primary_type != CardType::Fleet || !in_zone(host, ACTIVE) {
            return Ok(physical);
        }
        if self.guards.virtual_host_reads.borrow().contains(&host.id) {
            return Ok(physical);
        }
        self.guards
            .virtual_host_reads
            .borrow_mut()
            .push(host.id.clone());
        let shared = self.valarius_shared(host, definition);
        self.guards
            .virtual_host_reads
            .borrow_mut()
            .retain(|id| id != &host.id);
        let Some(shared) = shared? else {
            return Ok(physical);
        };
        let mut sources = physical;
        for source in shared {
            if !sources.iter().any(|card| card.id == source.id) {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    /// The Valarius-shared sources of a fleet host, or `None` when the host is not Centauri-loyal.
    fn valarius_shared(
        &self,
        host: &'a CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Option<Vec<&'a CardInstance>>> {
        if !self.card_loyal_to(host, definition, Some("Centauri"))? {
            return Ok(None);
        }
        let unblanked = self.with_recipient(None);
        let text_active = |entry: &'a CardInstance| -> EngineResult<bool> {
            Ok(!unblanked.card_text_blanked(entry)?)
        };
        let mut shared = Vec::new();
        for source in self.state.instances.values() {
            let granted = source.valarius_faction.as_ref().is_some_and(|grant| {
                grant.generation == source.entry_generation && grant.seat_id == host.controller_seat
            });
            if granted
                && in_zone(source, ACTIVE)
                && !source.face_down
                && self.card_effect_applies(source, host, Some(&text_active))?
            {
                shared.push(source);
            }
        }
        Ok(Some(shared))
    }

    // ts: cardLoyalTo (stats.ts)
    /// `race` is `None` for a `null` race, which matches a null loyalty (`includes(null)`). An
    /// `undefined` race is never loyal; callers that can pass one answer `false` themselves.
    pub(crate) fn card_loyal_to(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        race: Option<&str>,
    ) -> EngineResult<bool> {
        let definition = self.effective_instance_definition(card, definition)?;
        Ok(self
            .effective_loyalties(card, definition)?
            .iter()
            .any(|loyalty| loyalty.as_deref() == race))
    }

    // ts: recipientStatRead (stats.ts)
    /// Read `card`'s stats as the effect recipient when abandoned sources or another recipient
    /// could change which effects apply to it.
    pub(crate) fn recipient_stat_read<T>(
        &self,
        card: &'a CardInstance,
        run: impl FnOnce(&Reader<'a>) -> T,
    ) -> T {
        let abandoned = self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (!abandoned && !unstuck_placeholder(Some(card)) && self.recipient.is_none())
            || self.is_recipient(card)
        {
            return run(self);
        }
        run(&self.with_recipient(Some(card)))
    }

    // ts: effectiveLoyalties (stats.ts)
    /// R1 loyalty, with the printed Pak enhancement's explicit four-loyalty exception.
    pub(crate) fn effective_loyalties(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Vec<Option<String>>> {
        let abandoned = self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (abandoned || self.recipient.is_some()) && !self.is_recipient(card) {
            return self
                .recipient_stat_read(card, |reader| reader.effective_loyalties(card, definition));
        }
        let definition = self.effective_instance_definition(card, definition)?;
        let state = self.state;
        let drakh = definition.printed_race.as_deref() == Some("Drakh");
        if definition.primary_type == CardType::Character && !drakh && in_zone(card, ACTIVE) {
            if definition.name != "Ambassador Kosh" {
                for source in self.active_stat_sources() {
                    if source.controller_seat != card.controller_seat || !in_zone(source, ACTIVE) {
                        continue;
                    }
                    let loyalty = self.card_behavior(source)?.and_then(|behavior| {
                        behavior
                            .character
                            .as_ref()?
                            .faction_character_loyalty
                            .clone()
                    });
                    if let Some(loyalty) = loyalty.filter(|loyalty| !loyalty.is_empty())
                        && !self.card_text_blanked(source)?
                    {
                        return Ok(vec![Some(loyalty)]);
                    }
                }
            }
            let sources = self.effect_attachments(Some(&card.id))?;
            let mut chosen = None;
            for source in &sources {
                let implants = self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.enhancement.as_ref()?.host_implants_psi_ward)
                    .unwrap_or(false);
                if implants
                    && !source.neutralized
                    && in_zone(source, ACTIVE)
                    && !self.card_text_blanked(source)?
                {
                    chosen = Some(*source);
                    break;
                }
            }
            if chosen.is_none() {
                for source in &sources {
                    if source.neutralized || !in_zone(source, ACTIVE) {
                        continue;
                    }
                    let hosts = self.card_behavior(source)?.is_some_and(|behavior| {
                        behavior.enhancement.as_ref().is_some_and(|effect| {
                            js::truthy_str(effect.host_race.as_deref())
                                || effect.host_loyalties.is_some()
                        })
                    });
                    if hosts && !self.card_text_blanked(source)? {
                        chosen = Some(*source);
                        break;
                    }
                }
            }
            if let Some(source) = chosen {
                let behavior = self.card_behavior(source)?;
                let effect = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.enhancement.as_ref());
                return Ok(
                    match effect.and_then(|effect| effect.host_loyalties.as_ref()) {
                        Some(loyalties) => loyalties.iter().cloned().map(Some).collect(),
                        None => vec![effect.and_then(|effect| effect.host_race.clone())],
                    },
                );
            }
        }
        let psi_corps_identity = self.content.behavior(&state.manifest.ruleset_id, definition)?
            .and_then(|behavior| behavior.character.as_ref()?.psi_corps_faction_identity)
            .unwrap_or(false);
        if psi_corps_identity
            && state
                .factions
                .iter()
                .any(|seat| seat.seat_id == card.controller_seat && seat.psi_corps)
            && !self.card_text_blanked(card)?
        {
            return Ok(vec![Some("Human".to_owned())]);
        }
        let character_or_location = matches!(
            definition.primary_type,
            CardType::Character | CardType::Location
        );
        Ok(vec![
            if character_or_location && !drakh && in_zone(card, ACTIVE) {
                card.loyalty_race
                    .clone()
                    .or_else(|| definition.printed_race.clone())
            } else {
                definition.printed_race.clone()
            },
        ])
    }

    // ts: activeStatSources (stats.ts), outside a read scope
    /// Structural candidates: every instance that is not an inactive body or dormant attachment.
    pub(crate) fn active_stat_sources(&self) -> impl Iterator<Item = &'a CardInstance> + '_ {
        self.state.instances.values().filter(|card| active_stat_source(self.state, card))
    }

    /// The cards in the agenda zone, in instance order.
    pub(crate) fn agenda_zone(&self) -> Vec<&'a CardInstance> {
        let scan = || {
            let cards = self.state.instances.values().enumerate();
            cards.filter(|(_, card)| card.zone == ZoneName::Agenda).map(|(position, _)| position).collect::<Vec<_>>()
        };
        let kept = self.cache.and_then(|cache| Some(cache.0.borrow_mut().as_mut()?.agendas.get_or_insert_with(scan).clone()));
        let positions = kept.unwrap_or_else(scan);
        debug_assert_eq!(positions, scan(), "the kept agendas");
        positions.into_iter().filter_map(|position| Some(self.state.instances.get_index(position)?.1)).collect()
    }

    // ts: declarationBlanks (stats.ts)
    pub(crate) fn declaration_blanks(&self, card: &'a CardInstance) -> EngineResult<bool> {
        if !isa_member_seats(self.state).contains(&card.controller_seat.as_str()) {
            return Ok(false);
        }
        let Some(definition) = self.effective_catalog_definition(card)? else {
            return Ok(false);
        };
        let ruleset = &self.state.manifest.ruleset_id;
        let agenda = self.content.behavior(ruleset, definition)?;
        let require_mark = agenda
            .as_ref()
            .and_then(|behavior| behavior.agenda.as_ref())
            .and_then(|agenda| agenda.require_mark);
        let named = [
            "Chosen of God",
            "Defense in Depth",
            "Full Mobilization",
            "Seizing Advantage",
            "Show the Colors",
            "War Footing",
        ]
        .contains(&definition.name.as_str());
        let marked_agenda = definition.primary_type == CardType::Agenda && {
            let text = definition
                .effective_text_by_ruleset
                .get(ruleset)
                .unwrap_or(&definition.printed_text);
            definition.printed_marks.shadow.unwrap_or(0) > 0
                || definition.printed_marks.vorlon.unwrap_or(0) > 0
                || definition.printed_vorlon_requirement.unwrap_or(0) > 0
                || matches!(require_mark, Some(MarkName::Shadow | MarkName::Vorlon))
                || (js::truthy_str(definition.printed_race.as_deref())
                    && js::contains_word_ignore_ascii_case(text, "count"))
        };
        if !named && !marked_agenda {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if !in_zone(source, ACTIVE) || source.face_down {
                continue;
            }
            let declares = self
                .card_behavior(source)?
                .and_then(|behavior| behavior.enhancement.as_ref()?.declaration_of_principles)
                .unwrap_or(false);
            if declares && !self.card_text_blanked(source)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: actionGrantAmount (action-lifetime.ts)
    pub(crate) fn action_grant_amount(
        &self,
        target: &CardInstance,
        kind: ActionGrantKind,
        ability: Option<super::abilities::StatAbility>,
    ) -> EngineResult<i64> {
        let state = self.state;
        let mut total = 0;
        for grant in state.action_grants.iter().flatten() {
            let current = grant.turn == state.turn
                || (grant.kind == ActionGrantKind::SuppressStrife && grant.turn >= state.turn);
            let ability_matches = match (grant.ability, ability) {
                (Some(granted), Some(wanted)) => granted == wanted,
                _ => true,
            };
            if grant.kind == kind
                && grant.target_id == target.id
                && grant.generation == target.entry_generation
                && current
                && ability_matches
                && action_active(state, Some(&grant.action_id))
            {
                total += grant.amount.unwrap_or(1);
            }
        }
        Ok(total)
    }

    // ts: cardEffectApplies (card-effect-applicability.ts), with the context blanking passes
    /// Recipient immunity does not blank its sources for other recipients.
    pub(crate) fn card_effect_applies(
        &self,
        source: &'a CardInstance,
        recipient: &'a CardInstance,
        text_active: Option<TextActive<'_, 'a>>,
    ) -> EngineResult<bool> {
        let state = self.state;
        if unstuck_placeholder(Some(recipient)) {
            return Ok(false);
        }
        let Some(abandoned_sources) = state
            .abandoned_sources
            .as_ref()
            .filter(|sources| !sources.is_empty())
        else {
            return Ok(true);
        };
        let mut abandoned = false;
        for reference in abandoned_sources {
            let Some(card) = state.instances.get(&reference.id) else {
                continue;
            };
            if card.entry_generation == reference.generation
                && in_zone(card, IN_PLAY)
                && !card.face_down
                && card.attached_to.as_deref() == Some(recipient.id.as_str())
                && !card.suppressed
                && text_active.map_or(Ok(true), |active| active(card))?
            {
                abandoned = true;
                break;
            }
        }
        if !abandoned {
            return Ok(true);
        }
        if source.attached_to.as_deref() == Some(recipient.id.as_str()) && in_zone(source, IN_PLAY)
        {
            return Ok(true);
        }
        let seat = recipient.controller_seat.as_str();
        let host = source
            .attached_to
            .as_deref()
            .and_then(|id| state.instances.get(id));
        let targets = self.faction_enhancement_seats(source, text_active)?;
        if targets.contains(&seat) {
            return Ok(false);
        }
        let attacked = state.conflicts.iter().any(|conflict| {
            (conflict.card_instance_id.as_deref() == Some(source.id.as_str())
                || conflict
                    .generated_source
                    .as_ref()
                    .and_then(|generated| generated.entry.as_ref())
                    .is_some_and(|entry| entry.id == source.id))
                && !js::truthy_str(conflict.target_card_id.as_deref())
                && !js::truthy_str(conflict.target_location_id.as_deref())
                && conflict.target_faction_seat.as_deref() == Some(seat)
                && conflict.status != ConflictStateStatus::Canceled
        });
        if attacked {
            return Ok(false);
        }
        let behavior = self.card_behavior(source)?;
        let global = source.uncontrolled_global.unwrap_or(false)
            || source
                .converted_subtypes
                .iter()
                .flatten()
                .any(|kind| kind.to_lowercase() == "global")
            || behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_ref()?.global)
                .unwrap_or(false);
        if in_zone(source, IN_PLAY) && !global {
            let source_seat = match host.filter(|host| in_zone(host, IN_PLAY)) {
                Some(host) => host.controller_seat.as_str(),
                None => source
                    .enhanced_faction_seat
                    .as_deref()
                    .unwrap_or(source.controller_seat.as_str()),
            };
            if source_seat == seat {
                return Ok(false);
            }
        }
        // The blanking callers pass no acting seat, so the resolving-event exception never applies.
        Ok(true)
    }

    // ts: factionEnhancementSeats (faction-enhancement-targets.ts), with no default target
    pub(crate) fn faction_enhancement_seats(
        &self,
        source: &'a CardInstance,
        text_active: Option<TextActive<'_, 'a>>,
    ) -> EngineResult<Vec<&'a str>> {
        self.faction_enhancement_seats_with(source, text_active, Identity::OrDefinitionId, None)
    }

    /// `factionEnhancementSeats` with the stat readers' context: text active while not blanked
    /// (for the current recipient) and `effectiveCatalogDefinition(...)!.identityKey`.
    pub(crate) fn strict_faction_enhancement_seats(
        &self,
        source: &'a CardInstance,
    ) -> EngineResult<Vec<&'a str>> {
        let text_active =
            |entry: &'a CardInstance| -> EngineResult<bool> { Ok(!self.card_text_blanked(entry)?) };
        self.faction_enhancement_seats_with(source, Some(&text_active), Identity::Strict, None)
    }

    // ts: factionEnhancementSeats (faction-enhancement-targets.ts)
    /// R1 enhancement targeting: the defense-treaty beneficiaries, the ISA relay members, or the
    /// enhanced seat (else `default_target`) unless a relayed copy already reaches it.
    pub(crate) fn faction_enhancement_seats_with(
        &self,
        source: &'a CardInstance,
        text_active: Option<TextActive<'_, 'a>>,
        identity: Identity,
        default_target: Option<DefaultTarget<'_, 'a>>,
    ) -> EngineResult<Vec<&'a str>> {
        let state = self.state;
        if !in_zone(source, IN_PLAY) {
            return Ok(Vec::new());
        }
        let live = |seat: &str| {
            state
                .factions
                .iter()
                .any(|faction| faction.seat_id == seat && !faction.eliminated)
        };
        if let Some(treaty) = source
            .defense_treaty
            .as_ref()
            .filter(|treaty| treaty.generation == source.entry_generation)
        {
            let (first, second) = treaty.beneficiaries.as_ref().unwrap_or(&treaty.seats);
            return Ok(unique([first, second])
                .into_iter()
                .map(String::as_str)
                .filter(|seat| live(seat))
                .collect());
        }
        if source.isa_enhancement_relay.is_some() {
            return self.relay_seats(source, text_active);
        }
        // `source.enhancedFactionSeat ?? context.defaultTarget?.(source)`
        let target = match source.enhanced_faction_seat.as_deref() {
            Some(seat) => Some(seat),
            None => match default_target {
                Some(default) => default(source)?,
                None => None,
            },
        };
        let Some(target) = target.filter(|seat| !seat.is_empty()) else {
            return Ok(Vec::new());
        };
        if !live(target) {
            return Ok(Vec::new());
        }
        let own = self.identity_with(source, identity)?;
        for other in state.instances.values() {
            if other.id == source.id || other.isa_enhancement_relay.is_none() {
                continue;
            }
            if self.identity_with(other, identity)? == own
                && self.relay_seats(other, text_active)?.contains(&target)
            {
                return Ok(Vec::new());
            }
        }
        Ok(vec![target])
    }

    /// The identity `cardEffectApplies` gives `factionEnhancementSeats`: the effective identity
    /// key, or the definition ID without a definition.
    fn identity_with(&self, card: &'a CardInstance, identity: Identity) -> EngineResult<String> {
        match identity {
            Identity::OrDefinitionId => self.identity_of(card),
            Identity::Strict => self
                .effective_catalog_definition(card)?
                .map(|definition| definition.identity_key.clone())
                // `effectiveCatalogDefinition(card)!.identityKey`: TypeScript throws a TypeError here.
                .ok_or(super::error::EngineError::Invariant(
                    "factionEnhancementSeats: a card without a catalog definition",
                )),
        }
    }

    pub(crate) fn identity_of(&self, card: &'a CardInstance) -> EngineResult<String> {
        Ok(self.effective_catalog_definition(card)?.map_or_else(
            || card.definition_id.clone(),
            |definition| definition.identity_key.clone(),
        ))
    }

    // ts: relaySeats (faction-enhancement-targets.ts)
    /// Live ISA members, while the relay sits on its generation-bound host whose text is active.
    pub(crate) fn relay_seats(
        &self,
        source: &'a CardInstance,
        text_active: Option<TextActive<'_, 'a>>,
    ) -> EngineResult<Vec<&'a str>> {
        let state = self.state;
        let Some(receipt) = source.isa_enhancement_relay.as_ref() else {
            return Ok(Vec::new());
        };
        if !in_zone(source, IN_PLAY)
            || source.attached_to.as_deref() != Some(receipt.host_id.as_str())
            || !state.isa.exists
        {
            return Ok(Vec::new());
        }
        let Some(host) = state.instances.get(&receipt.host_id) else {
            return Ok(Vec::new());
        };
        // `factionEnhancementSeats` passes `!context.textActive || context.textActive(entry)`.
        let active = text_active.map_or(Ok(true), |active| active(host))?;
        if !in_zone(host, IN_PLAY)
            || host.face_down
            || host.entry_generation != receipt.host_generation
            || !active
        {
            return Ok(Vec::new());
        }
        Ok(unique(&state.isa.members)
            .into_iter()
            .map(String::as_str)
            .filter(|seat| {
                state
                    .factions
                    .iter()
                    .any(|faction| faction.seat_id == *seat && !faction.eliminated)
            })
            .collect())
    }
}

/// How `factionEnhancementSeats` identifies a card: `?.identityKey ?? definitionId`, or
/// `!.identityKey` (a TypeError without a definition).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Identity {
    OrDefinitionId,
    Strict,
}

/// `context.defaultTarget`: the seat an untargeted enhancement applies to, if any.
pub(crate) type DefaultTarget<'r, 'a> =
    &'r dyn Fn(&'a CardInstance) -> EngineResult<Option<&'a str>>;

/// An array length compared with a JavaScript number.
fn js_length(length: usize) -> i64 {
    i64::try_from(length).unwrap_or(i64::MAX)
}

static ABILITY_CHECKS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Whether `B5_CHECK_ABILITIES` asks every kept ability value to be recomputed and compared.
fn check_abilities() -> bool {
    static CHECK: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CHECK.get_or_init(|| std::env::var_os("B5_CHECK_ABILITIES").is_some())
}

#[expect(clippy::print_stderr, reason = "the B5_CHECK_ABILITIES progress report")]
fn report_ability_checks(checks: u64) {
    eprintln!("ability-check: {checks} kept values recomputed, none differed");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_unshared_empty_guards_are_reused() {
        let first = SharedGuards::fresh();
        let address = Rc::as_ptr(&first.0);
        drop(first);
        let reused = SharedGuards::fresh();
        assert!(std::ptr::eq(Rc::as_ptr(&reused.0), address), "empty guards are recycled");

        let shared = reused.clone();
        drop(reused);
        assert!(!std::ptr::eq(Rc::as_ptr(&SharedGuards::fresh().0), address), "shared guards stay with their query");

        shared.resolving_copies.borrow_mut().push("card".to_owned());
        drop(shared);
        let after = SharedGuards::fresh();
        assert!(!std::ptr::eq(Rc::as_ptr(&after.0), address), "guards left mid-read are not reused");
        assert!(after.resolving_copies.borrow().is_empty());
    }
}

