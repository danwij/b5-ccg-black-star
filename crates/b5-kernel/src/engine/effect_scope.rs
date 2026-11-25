//! Which seats and recipients a card's effect reaches, as the engine asks it
//! (`Engine.effectSourceApplies`, `Engine.factionEnhancementTargets`): `cardEffectApplies` and
//! `factionEnhancementSeats` with the engine's text test, identity and default target.

use super::{
    Engine,
    blanking::{IN_PLAY, in_zone, unique, unstuck_placeholder},
    error::EngineResult,
};
use crate::model::{
    CardInstance, CardType, CharacterBehaviorLeadersWorldCharacter, ConflictStateStatus, ZoneName,
    js,
};

impl Engine {
    // ts: Engine.effectSourceApplies
    /// `cardEffectApplies` with the acting seat, extra faction targets, and the engine's text test
    /// (`hostTextBlanked` read without an effect recipient).
    pub(crate) fn effect_source_applies(
        &self,
        source: &CardInstance,
        recipient: &CardInstance,
        actor: Option<&str>,
        faction_targets: &[&str],
    ) -> EngineResult<bool> {
        let state = &self.state;
        let text_active =
            |card: &CardInstance| -> EngineResult<bool> { Ok(!self.host_text_blanked(card)?) };
        // ts: cardEffectApplies (card-effect-applicability.ts)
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
                && text_active(card)?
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
        let reader = self.reader();
        let targets = reader.faction_enhancement_seats(source, Some(&text_active))?;
        if faction_targets.contains(&seat) || targets.contains(&seat) {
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
        let definition = reader.effective_catalog_definition(source)?;
        let behavior = reader.card_behavior(source)?;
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
        // A currently resolving event belongs to its actual playing faction.
        if actor == Some(seat)
            && definition
                .as_ref()
                .is_some_and(|definition| definition.primary_type == CardType::Event)
            && matches!(
                source.zone,
                ZoneName::Hand | ZoneName::Submitted | ZoneName::Support
            )
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.factionEnhancementTargets
    /// `factionEnhancementSeats` with the engine's identity (`def(card).identityKey`) and the
    /// controller as default target of a fleet-military enhancement.
    pub(crate) fn faction_enhancement_targets(
        &self,
        source: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        let state = &self.state;
        let text_active =
            |card: &CardInstance| -> EngineResult<bool> { Ok(!self.host_text_blanked(card)?) };
        // ts: factionEnhancementSeats (faction-enhancement-targets.ts)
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
                .filter(|seat| live(seat))
                .cloned()
                .collect());
        }
        let reader = self.reader();
        if source.isa_enhancement_relay.is_some() {
            return Ok(reader
                .relay_seats(source, Some(&text_active))?
                .into_iter()
                .map(str::to_owned)
                .collect());
        }
        // `enhancedFactionSeat ?? defaultTarget(source)`: only a missing seat falls back.
        let target = match source.enhanced_faction_seat.as_deref() {
            Some(seat) => Some(seat),
            None => {
                let fleets = self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        enhancement.controlled_fleets_military_while.is_some()
                    })
                });
                fleets.then_some(source.controller_seat.as_str())
            }
        };
        let Some(target) = target.filter(|seat| !seat.is_empty()) else {
            return Ok(Vec::new());
        };
        if !live(target) {
            return Ok(Vec::new());
        }
        let identity = self.def(source)?.identity_key.clone();
        for other in state.instances.values() {
            if other.id == source.id || other.isa_enhancement_relay.is_none() {
                continue;
            }
            if self.def(other)?.identity_key == identity
                && reader
                    .relay_seats(other, Some(&text_active))?
                    .contains(&target)
            {
                return Ok(Vec::new());
            }
        }
        Ok(vec![target.to_owned()])
    }

    // ts: Engine.effectUntargetable
    pub(crate) fn effect_untargetable(&self, card: &CardInstance) -> EngineResult<bool> {
        if unstuck_placeholder(Some(card)) {
            return Ok(true);
        }
        if !self.in_play(card) || card.face_down || self.host_text_blanked(card)? {
            return Ok(false);
        }
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            behavior
                .location
                .as_ref()
                .and_then(|location| location.effect_untargetable)
                .unwrap_or(false)
                || behavior.character.as_ref().is_some_and(|character| {
                    character.leaders_world_character
                        == Some(CharacterBehaviorLeadersWorldCharacter::Kosh)
                })
        }))
    }
}
