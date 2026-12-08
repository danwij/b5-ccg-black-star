//! Consultants: store a Limited character from hand on the group, or deploy a stored one for half
//! its printed cost (`collectActionOptions` consultants part, `consultantsStore`,
//! `consultantsDeploy`).

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
};
use crate::model::{CardType, IdentityClass, ZoneName};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    /// The seat's first controlled Consultants group.
    fn consultants_group(&self, actor: &str) -> EngineResult<Option<String>> {
        for card in controlled(&self.state.instances, actor) {
            if self.behavior(card)?.is_some_and(|b| b.group.as_ref().is_some_and(|g| g.consultants == Some(true))) {
                return Ok(Some(card.id.clone()));
            }
        }
        Ok(None)
    }

    // ts: Engine.collectActionOptions, the Consultants options
    pub(crate) fn consultants_options(&self, actor: &str) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        let Some(group_id) = self.consultants_group(actor)? else {
            return Ok(options);
        };
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character && definition.identity_class == IdentityClass::Limited {
                options.push((
                    format!("consultants-store:{group_id}:{}", card.id),
                    format!("Store {} on Consultants.", definition.name),
                ));
            }
        }
        for stored_id in &self.instance(&group_id)?.stored_instance_ids {
            let Some(stored) = self.state.instances.get(stored_id) else {
                continue;
            };
            if self.bluff_reveal_banned(stored) {
                continue;
            }
            let definition = self.def(stored)?;
            let Some(cost) = definition.printed_cost else {
                continue;
            };
            if self.incoming_entry_affordable(actor, stored, (cost as f64 / 2.0).ceil())? {
                options.push((format!("consultants-deploy:{}", stored.id), format!("Deploy {} via Consultants.", definition.name)));
            }
        }
        Ok(options)
    }

    /// The `consultants-store:<group>:<card>` answer.
    pub(crate) fn consultants_store_option(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let group_id = parts.next().unwrap_or_default().to_owned();
        let card_id = parts.next().unwrap_or_default().to_owned();
        self.consultants_store(actor, &group_id, &card_id)
    }

    // ts: Engine.consultantsStore
    pub(crate) fn consultants_store(&mut self, actor: &str, group_id: &str, card_id: &str) -> EngineResult<()> {
        let group = self.state.instances.get(group_id);
        let is_group = match group {
            Some(group) => {
                self.behavior(group)?.is_some_and(|b| b.group.as_ref().is_some_and(|g| g.consultants == Some(true)))
                    && group.controller_seat == actor
            }
            None => false,
        };
        if !is_group {
            return rejected("Consultants must be in play under your control.");
        }
        let in_hand = self.state.instances.get(card_id).is_some_and(|card| self.zone_seat(card) == actor && card.zone == ZoneName::Hand);
        if !in_hand {
            return rejected("Store a Limited character from hand.");
        }
        let definition = self.def(self.instance(card_id)?)?.into_owned();
        if definition.primary_type != CardType::Character || definition.identity_class != IdentityClass::Limited {
            return rejected("Only Limited non-Unique characters may be stored on Consultants.");
        }
        self.move_zone(card_id, ZoneName::Outside)?;
        let card = self.instance_mut(card_id)?;
        card.face_down = true;
        card.stored_on_instance_id = Some(group_id.to_owned());
        self.instance_mut(group_id)?.stored_instance_ids.push(card_id.to_owned());
        let summary = format!("{} stores {} on Consultants.", self.name(actor), definition.name);
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.consultantsDeploy
    pub(crate) fn consultants_deploy(&mut self, actor: &str, stored_id: &str) -> EngineResult<()> {
        let Some(group_id) = self.consultants_group(actor)? else {
            return rejected("Consultants is not in play.");
        };
        let listed = self.state.instances.get(stored_id).is_some_and(|stored| !self.bluff_reveal_banned(stored))
            && self.instance(&group_id)?.stored_instance_ids.iter().any(|id| id == stored_id);
        if !listed {
            return rejected("Choose a stored Limited character.");
        }
        let stored = self.instance(stored_id)?;
        let definition = self.def(stored)?.into_owned();
        if definition.identity_class != IdentityClass::Limited {
            return rejected("Consultants deploy only Limited non-Unique characters.");
        }
        let Some(cost) = definition.printed_cost else {
            return rejected("That character has no printed cost.");
        };
        let pay = (cost as f64 / 2.0).ceil();
        let seat = faction(&self.state, actor)?;
        if definition.race_restricted
            && definition.printed_race.as_deref().is_some_and(|race| !race.is_empty() && race != seat.race)
        {
            return rejected("You could not legally sponsor that character.");
        }
        let zathras = self.is_zathras(&definition);
        if zathras && !self.identity_allows(&definition, None)? {
            return rejected("At most twelve Zathras may be in play.");
        }
        if !zathras
            && self.state.instances.values().any(|other| {
                !matches!(other.zone, ZoneName::Outside | ZoneName::Discard | ZoneName::Deck | ZoneName::Hand)
                    && other.definition_id == stored.definition_id
            })
        {
            return rejected("That Limited character is already in play.");
        }
        if let Some(error) = self.reaction_card_payment(actor, stored_id, pay)? {
            return Err(EngineError::Rejected(error));
        }
        self.instance_mut(&group_id)?.stored_instance_ids.retain(|id| id != stored_id);
        self.instance_mut(stored_id)?.stored_on_instance_id = None;
        self.enter_play_by(stored_id, ZoneName::Support, actor, actor, EntryMethod::Consultants)?;
        let generation = self.instance(&group_id)?.entry_generation;
        self.instance_mut(stored_id)?.consultant_deployment =
            Some(crate::model::CardInstanceConsultantDeployment { group_id, generation }.into());
        let summary = format!("{} deploys {} via Consultants (not sponsorship).", self.name(actor), definition.name);
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
