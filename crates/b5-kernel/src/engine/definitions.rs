//! Card definitions as the engine sees them: the effective printing (`Reader::effective_instance_definition`),
//! with the engine's personality, identity and conversion overrides.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
};
use crate::model::{CardDefinition, CardInstance, CardType, IdentityClass};
use std::borrow::Cow;

impl Engine {
    // ts: Engine.def
    /// The definition the rules use for this card: its effective printing, with the behavior's
    /// personality group, unique-agenda identity, and a conversion's type and subtypes.
    #[cfg_attr(feature = "repeat-probe", track_caller)]
    pub(crate) fn def<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Cow<'a, CardDefinition>> {
        #[cfg(feature = "repeat-probe")]
        super::repeat_probe::lookup("def", &card.id, std::panic::Location::caller());
        super::repeat_probe::probed!("def", self.probe_point(), (&card.id, super::repeat_probe::address(card)), |result: &EngineResult<Cow<'_, CardDefinition>>| super::repeat_probe::out_definition(result.as_ref().ok()), {
        let base = self
            .content
            .definition(&card.definition_id)
            .ok_or_else(|| {
                EngineError::Rejected(format!("Missing definition {}.", card.definition_id))
            })?;
        let mut definition = self.reader().effective_instance_definition(card, base)?;
        // The catalog's own printing with a personality group: borrow the copy the content made
        // once (`Content::personalized`) instead of copying the definition on every read.
        let personalized = matches!(&definition, Cow::Borrowed(read) if std::ptr::eq(*read, base))
            .then(|| {
                self.content
                    .personalized(&self.state.manifest.ruleset_id, &card.definition_id)
            })
            .flatten();
        if let Some(personalized) = personalized {
            definition = Cow::Borrowed(personalized);
        } else {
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
        })
    }

    // ts: Engine.assumeSinclairReplacement
    /// Sheridan has replaced Sinclair: every Jeffrey Sinclair identity is banned, in catalog order.
    pub(crate) fn assume_sinclair_replacement(&mut self) {
        self.state.sheridan_succeeded_sinclair = Some(true);
        self.state.sinclair_assumed_replaced = Some(true);
        for definition in self.content.definitions() {
            if definition.name == "Jeffrey Sinclair"
                && !self
                    .state
                    .banned_identity_keys
                    .contains(&definition.identity_key)
            {
                self.state
                    .banned_identity_keys
                    .push(definition.identity_key.clone());
            }
        }
    }

    // ts: Engine.loyalTo
    /// `race` is `None` for a `null` race; an `undefined` race is never loyal (callers that can
    /// pass one answer `false`). `cardLoyalTo` applies the effective printing to `def` again.
    pub(crate) fn loyal_to(&self, card: &CardInstance, race: Option<&str>) -> EngineResult<bool> {
        let definition = self.def(card)?;
        self.reader().card_loyal_to(card, &definition, race)
    }
}
