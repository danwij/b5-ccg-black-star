//! Card definitions as the engine sees them: the catalog printing, a copied definition, and the
//! engine's personality, identity and conversion overrides.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::action_active,
};
use crate::model::{
    CardDefinition, CardInstance, CardInstanceCopiedCardScope, CardType, IdentityClass, MatchState,
    ZoneName, js,
};
use std::borrow::Cow;

// ts: effectiveInstanceDefinition (packages/engine-kernel/src/copied-definition.ts)
/// The printing, or the definition copied onto this entry of the card. A text copy applies only
/// while its granting attachment is in play, rotated, unneutralized and its actions are live.
fn effective_instance_definition<'a>(
    state: &'a MatchState,
    card: &'a CardInstance,
    base: &'a CardDefinition,
) -> EngineResult<Cow<'a, CardDefinition>> {
    let Some(copy) = card.copied_card.as_ref() else {
        return Ok(Cow::Borrowed(base));
    };
    if copy.generation != card.entry_generation {
        return Ok(Cow::Borrowed(base));
    }
    if copy.scope != CardInstanceCopiedCardScope::Text {
        return Ok(Cow::Borrowed(&copy.definition));
    }
    // The engine always passes its state and catalog, so only the granting source can be missing.
    let Some(granting) = copy.granting_source.as_ref() else {
        return Ok(Cow::Borrowed(base));
    };
    let Some(source) = state.instances.get(&granting.id) else {
        return Ok(Cow::Borrowed(base));
    };
    let attached_here = source.attached_to.as_deref() == Some(card.id.as_str());
    let in_play = matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle);
    let action_id = copy.action_id.as_deref();
    if source.entry_generation != granting.generation
        || !attached_here
        || source.face_down
        || !in_play
        || !source.rotated
        || source.neutralized
        || !js::truthy_str(action_id)
        || !action_active(state, action_id)
        || !action_active(state, copy.granting_action_id.as_deref())
    {
        return Ok(Cow::Borrowed(base));
    }
    let actions = || state.source_actions.iter().flatten();
    if !actions().any(|action| {
        Some(action.id.as_str()) == action_id
            && action.source_id == card.id
            && action.generation == card.entry_generation
    }) {
        return Ok(Cow::Borrowed(base));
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
            return Ok(Cow::Borrowed(base));
        }
    }
    // Whether the granting source's text is blanked decides between the base and the copy.
    Err(EngineError::Unsupported("cardTextBlanked"))
}

impl Engine {
    // ts: Engine.def
    /// The definition the rules use for this card: its effective printing, with the behavior's
    /// personality group, unique-agenda identity, and a conversion's type and subtypes.
    pub(crate) fn def<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Cow<'a, CardDefinition>> {
        let base = self
            .content
            .definition(&card.definition_id)
            .ok_or_else(|| {
                EngineError::Rejected(format!("Missing definition {}.", card.definition_id))
            })?;
        let mut definition = effective_instance_definition(&self.state, card, base)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        let group = get_behavior(reference)?
            .and_then(|behavior| behavior.character.as_ref()?.personality_group.clone())
            .filter(|group| !group.is_empty());
        if let Some(group) = group {
            definition.to_mut().personality_key = Some(group);
        }
        let unique = self
            .state
            .unique_agenda_keys
            .as_ref()
            .is_some_and(|keys| keys.contains(&definition.identity_key));
        if unique {
            definition.to_mut().identity_class = IdentityClass::Unique;
        }
        if let Some(converted) = card.converted_card_type {
            let primary: CardType = serde_json::to_value(converted)
                .and_then(serde_json::from_value)
                .map_err(|error| {
                    EngineError::InvalidContent(format!("converted card type: {error}"))
                })?;
            let subtypes = card
                .converted_subtypes
                .clone()
                .unwrap_or_else(|| vec!["Global".to_owned()]);
            let converted = definition.to_mut();
            converted.primary_type = primary;
            converted.subtypes = subtypes;
        }
        Ok(definition)
    }
}
