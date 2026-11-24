//! A card's continuity and ongoing policies, read from its behavior in TypeScript's `??` order.

use super::{Engine, content::get_behavior, error::EngineResult};
use crate::model::{Behavior, CardInstance, ContinuityCardPolicy, OngoingCardPolicy};

/// `b?.contingency?.continuityPolicy ?? b?.character?.continuityPolicy ?? …`
fn continuity_policy(behavior: &Behavior) -> Option<ContinuityCardPolicy> {
    behavior
        .contingency
        .as_ref()
        .and_then(|kind| kind.continuity_policy)
        .or_else(|| behavior.character.as_ref()?.continuity_policy)
        .or_else(|| behavior.fleet.as_ref()?.continuity_policy)
        .or_else(|| behavior.enhancement.as_ref()?.continuity_policy)
        .or_else(|| behavior.agenda.as_ref()?.continuity_policy)
        .or_else(|| behavior.aftermath.as_ref()?.continuity_policy)
        .or_else(|| behavior.event.as_ref()?.continuity_policy)
        .or_else(|| behavior.conflict.as_ref()?.continuity_policy)
        .or_else(|| behavior.group.as_ref()?.continuity_policy)
        .or_else(|| behavior.location.as_ref()?.continuity_policy)
}

/// `b?.character?.ongoingPolicy ?? b?.fleet?.ongoingPolicy ?? …`
fn ongoing_policy(behavior: &Behavior) -> Option<OngoingCardPolicy> {
    behavior
        .character
        .as_ref()
        .and_then(|kind| kind.ongoing_policy)
        .or_else(|| behavior.fleet.as_ref()?.ongoing_policy)
        .or_else(|| behavior.group.as_ref()?.ongoing_policy)
        .or_else(|| behavior.enhancement.as_ref()?.ongoing_policy)
        .or_else(|| behavior.aftermath.as_ref()?.ongoing_policy)
        .or_else(|| behavior.event.as_ref()?.ongoing_policy)
        .or_else(|| behavior.agenda.as_ref()?.ongoing_policy)
        .or_else(|| behavior.conflict.as_ref()?.ongoing_policy)
}

impl Engine {
    // ts: Engine.continuityKind
    /// TypeScript also takes `undefined` (giving `undefined`); callers with an optional card map
    /// over it.
    pub(crate) fn continuity_kind(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<ContinuityCardPolicy>> {
        Ok(self
            .behavior(card)?
            .and_then(|behavior| continuity_policy(&behavior)))
    }

    // ts: Engine.continuitySources
    /// Face-up cards in play with this continuity policy, in instance order; blanked ones only
    /// when asked for.
    pub(crate) fn continuity_sources(
        &self,
        kind: ContinuityCardPolicy,
        include_blanked: bool,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && self.continuity_kind(source)? == Some(kind)
                && (include_blanked || !self.host_text_blanked(source)?)
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.ongoingKind
    /// A card with no live behavior (a dormant hive attachment) falls back to its printed one.
    /// TypeScript also takes `undefined`; callers with an optional card map over it.
    pub(crate) fn ongoing_kind(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<OngoingCardPolicy>> {
        let behavior = match self.behavior(card)? {
            Some(behavior) => Some(behavior),
            None => {
                let definition = self.def(card)?;
                let reference = definition
                    .behavior_refs_by_ruleset
                    .get(&self.state.manifest.ruleset_id)
                    .map(String::as_str);
                get_behavior(reference)?
            }
        };
        Ok(behavior.and_then(|behavior| ongoing_policy(&behavior)))
    }
}
