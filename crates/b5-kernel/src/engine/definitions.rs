//! Card definitions as the engine sees them: the effective printing (`Reader::effective_instance_definition`),
//! with the engine's personality, identity and conversion overrides.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{CardDefinition, CardInstance, CardType, IdentityClass};

/// `def`'s result: the effective printing, or an owned copy once the engine changes it. Boxed,
/// so the value moved through every return is three words instead of a 936-byte
/// `Cow<CardDefinition>`.
#[derive(Clone, Debug)]
pub(crate) struct Def<'a> {
    borrowed: &'a CardDefinition,
    owned: Option<Box<CardDefinition>>,
}

impl<'a> Def<'a> {
    /// `Cow::Borrowed`.
    pub(crate) fn borrowed(definition: &'a CardDefinition) -> Self {
        Def { borrowed: definition, owned: None }
    }

    /// The borrowed definition, if the engine has not changed it.
    pub(crate) fn as_borrowed(&self) -> Option<&'a CardDefinition> {
        self.owned.is_none().then_some(self.borrowed)
    }

    /// `Cow::into_owned`.
    pub(crate) fn into_owned(self) -> CardDefinition {
        self.owned.map_or_else(|| self.borrowed.clone(), |owned| *owned)
    }

    /// As a `Cow`, for the case probe's values.
    pub(crate) fn into_cow(self) -> std::borrow::Cow<'a, CardDefinition> {
        match self.owned {
            Some(owned) => std::borrow::Cow::Owned(*owned),
            None => std::borrow::Cow::Borrowed(self.borrowed),
        }
    }

    /// `Cow::to_mut`: copies the borrowed definition once.
    pub(crate) fn to_mut(&mut self) -> &mut CardDefinition {
        let borrowed = self.borrowed;
        self.owned.get_or_insert_with(|| Box::new(borrowed.clone()))
    }
}

impl std::ops::Deref for Def<'_> {
    type Target = CardDefinition;
    fn deref(&self) -> &CardDefinition {
        self.owned.as_deref().unwrap_or(self.borrowed)
    }
}

impl AsRef<CardDefinition> for Def<'_> {
    fn as_ref(&self) -> &CardDefinition {
        self
    }
}

impl Engine {
    // ts: Engine.def
    /// The definition the rules use for this card: its effective printing, with the behavior's
    /// personality group, unique-agenda identity, and a conversion's type and subtypes.
    #[cfg_attr(feature = "repeat-probe", track_caller)]
    pub(crate) fn def<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Def<'a>> {
        #[cfg(feature = "repeat-probe")]
        super::repeat_probe::lookup("def", &card.id, std::panic::Location::caller());
        super::repeat_probe::probed!("def", self.probe_point(), (&card.id, super::repeat_probe::address(card)), |result: &EngineResult<Def<'_>>| super::repeat_probe::out_def(result.as_ref().ok()), {
        let base = self
            .content
            .definition(&card.definition_id)
            .ok_or_else(|| {
                EngineError::Rejected(format!("Missing definition {}.", card.definition_id))
            })?;
        let mut definition = Def::borrowed(self.reader().effective_instance_definition(card, base)?);
        // The catalog's own printing with a personality group: borrow the copy the content made
        // once (`Content::personalized`) instead of copying the definition on every read.
        let personalized = definition.as_borrowed().is_some_and(|read| std::ptr::eq(read, base))
            .then(|| {
                self.content
                    .personalized(&self.state.manifest.ruleset_id, &card.definition_id)
            })
            .flatten();
        if let Some(personalized) = personalized {
            definition = Def::borrowed(personalized);
        } else {
            let group = self
                .content
                .behavior(&self.state.manifest.ruleset_id, &definition)?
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
