//! Cards leaving play (gameplay spine, milestone 7): `removeInstance` with its attached cards,
//! the linked-location follow-up and the discard ordering of a move into a discard pile.
//! Protections, reactions and card mechanisms on leaving play that are not translated are sound
//! guards: each is refused whenever a card or a record that could make TypeScript act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal, safe_integer},
};
use crate::model::{CardType, ContinuityCardPolicy, MarkName, PublicCardAbilities, ZoneName, js};
use serde_json::json;

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

impl Engine {
    pub(crate) fn transfer_ordinary_character(&mut self, id: &str, recipient: &str) -> EngineResult<()> {
        faction(&self.state, recipient)?;
        let card = self.instance(id)?;
        guard(self.context.effect_application.is_some(), "transferControl: an effect recipient")?;
        guard(!self.in_play(card) || self.def(card)?.primary_type != CardType::Character,
            "transferControl: outside the ordinary character path")?;
        if !self.flagship_control_allowed(card, recipient)? {
            let message = if self.behavior(card)?.is_some_and(|behavior| behavior.max_controlled_copies.is_some()) {
                "This player may control only one copy of this card."
            } else {
                "You may only control one Flagship at a time."
            };
            return Err(EngineError::Rejected(message.to_owned()));
        }
        let prior = card.controller_seat.clone();
        let name = self.def(card)?.name.clone();
        guard(self.state.factions.iter().filter(|seat| seat.seat_id != recipient).any(|seat| {
            seat.assistant_discounts.iter().flatten().any(|grant| {
                grant.any_sponsor == Some(true)
                    && grant.ambassador_id == id
                    && grant.generation == card.entry_generation
            })
        }), "transferControl: a carried assistant discount")?;
        self.instance_mut(id)?.control_until_eot_prior_seat = None;
        self.remember_character_controllers()?;
        self.instance_mut(id)?.controller_seat = recipient.to_owned();
        self.remember_character_controllers()?;
        if prior != recipient {
            self.log("public", &format!("{} gains control of {name}.", self.name(recipient)), None)?;
        }
        Ok(())
    }

    // ts: Engine.rememberCharacterControllers
    /// Record who has controlled each in-play character whose former controllers matter.
    pub(crate) fn remember_character_controllers(&mut self) -> EngineResult<()> {
        let mut watched = Vec::new();
        for definition in self.content.definitions() {
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            if let Some(name) = super::content::get_behavior(reference)?
                .as_ref()
                .and_then(|behavior| behavior.character.as_ref())
                .and_then(|c| c.double_strife_against_former_controller_of.clone())
                .filter(|name| !name.is_empty())
            {
                watched.push(name);
            }
        }
        if watched.is_empty() {
            return Ok(());
        }
        let mut seen: Vec<(String, String)> = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character && watched.contains(&definition.name)
            {
                seen.push((definition.name.clone(), card.controller_seat.clone()));
            }
        }
        for (name, seat) in seen {
            let record = self
                .state
                .named_character_controllers
                .get_or_insert_with(Default::default);
            match record.get_mut(&name) {
                Some(seats) => {
                    if !seats.contains(&seat) {
                        seats.push(seat);
                    }
                }
                None => {
                    record.insert(name, vec![seat])?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.attachedDescendants
    pub(crate) fn attached_descendants(&self, host: &str) -> EngineResult<Vec<String>> {
        let mut result = Vec::new();
        self.visit_attached(host, &mut result, host)?;
        Ok(result)
    }

    fn visit_attached(&self, id: &str, result: &mut Vec<String>, root: &str) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() != Some(id) || !self.in_play(card) {
                continue;
            }
            if card.id == root || result.contains(&card.id) {
                return Err(EngineError::Rejected("Attachment cycle.".to_owned()));
            }
            result.push(card.id.clone());
            self.visit_attached(&card.id, result, root)?;
        }
        Ok(())
    }

    // ts: Engine.removeInstance
    /// Remove a card from play (or from wherever it is) into the discard pile or out of the game.
    pub(crate) fn remove_instance(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.removal_card(id)?;
        let discard = zone == ZoneName::Discard;
        // ts: Engine.lateConflictLockedPresident; a recorded presidency is not translated.
        guard(
            self.state.instances.values().any(|source| {
                source.linked_instance_id.as_deref() == Some(id)
                    && source
                        .effect_counters
                        .as_ref()
                        .is_some_and(|c| c.get("president-generation").is_some())
            }),
            "lateConflictLockedPresident",
        )?;
        if discard && card.zone == ZoneName::Agenda
            && self.behavior(card)?.is_some_and(|behavior| behavior.agenda.as_ref().is_some_and(|agenda| agenda.major))
        {
            // Major protection holds even when its text is blanked. A forced major removal
            // has a different command route and cannot pass through this ordinary discard.
            self.remember_character_controllers()?;
            return Ok(());
        }
        guard(card.zone == ZoneName::Agenda, "removeInstance: an agenda")?;
        self.remember_character_controllers()?;
        let card = self.removal_card(id)?;
        if discard
            && self.continuity_kind(card)? == Some(ContinuityCardPolicy::Heavy)
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && !self.context.continuity_discard_heavy
        {
            return Ok(());
        }
        // ts: Engine.agendaGroupProtected
        if discard && self.def(card)?.primary_type == CardType::Group && self.in_play(card) {
            let traits = self.effective_bold_traits(card)?;
            if self
                .reader()
                .active_agenda_policies(&card.controller_seat)?
                .iter()
                .any(|policy| {
                    policy
                        .protected_group_trait
                        .as_ref()
                        .filter(|wanted| !wanted.is_empty())
                        .is_some_and(|wanted| {
                            let wanted = wanted.to_lowercase();
                            traits.iter().any(|t| t.to_lowercase().contains(&wanted))
                        })
                })
            {
                return Ok(());
            }
        }
        if discard && self.def(card)?.primary_type == CardType::Enhancement && self.in_play(card) {
            // ts: Engine.protectEnhancementDiscard
            if self.behavior(card)?.is_some_and(|b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| truthy(e.presidential_coup))
            }) {
                return Ok(());
            }
            if self.protect_enhancement_discard(id)? {
                return Ok(());
            }
        }
        if let Some(context) = self.context.conflict_reward_context_id.clone() {
            if zone == ZoneName::Removed {
                self.mark_conflict_irreversible(
                    &context,
                    "A printed conflict effect removed a card from the game.",
                );
            } else if self.in_play(self.removal_card(id)?) {
                return Err(EngineError::Unsupported(
                    "applyOps: discardEnhancementReversibly",
                ));
            }
        }
        self.with_discard_batch(|engine| engine.remove_from_zone(id, zone))
    }

    // ts: Engine.markConflictIrreversible
    pub(super) fn mark_conflict_irreversible(&mut self, context: &str, reason: &str) {
        if let Some(conflict) = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == context)
        {
            conflict.irreversible_effect_reason = Some(reason.to_owned());
        }
    }

    fn removal_card(&self, id: &str) -> EngineResult<&crate::model::CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("a removed card is missing"))
    }

    fn removal_card_mut(&mut self, id: &str) -> EngineResult<&mut crate::model::CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("a removed card is missing"))
    }

    /// The batched body of `removeInstance`.
    fn remove_from_zone(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        let card = self.removal_card(id)?;
        let definition = self.def(card)?;
        let definition_type = definition.primary_type;
        let personality = definition.personality_key.clone();
        let identity_class = definition.identity_class;
        let zathras = self.is_zathras(&definition);
        let prior_host = card
            .attached_to
            .clone()
            .filter(|host| self.state.instances.contains_key(host));
        let mut destination = zone;
        if destination == ZoneName::Discard
            && matches!(
                card.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            )
            && self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| truthy(c.remove_from_game_when_leaving_play))
            })
        {
            destination = ZoneName::Removed;
        }
        // ts: Engine.omenBeforeDiscard; a face-down transfer source is not translated.
        let card = self.removal_card(id)?;
        if destination == ZoneName::Discard
            && self.in_play(card)
            && definition_type == CardType::Character
        {
            for source in self.state.instances.values() {
                guard(
                    source.face_down
                        && self.in_play(source)
                        && self.continuity_kind(source)? == Some(ContinuityCardPolicy::Tunnel),
                    "omenBeforeDiscard",
                )?;
            }
        }
        let card = self.removal_card(id)?;
        let was_location = definition_type == CardType::Location
            && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle);
        if destination == ZoneName::Removed && zathras {
            self.removal_card_mut(id)?.zathras_removed_by_effect = Some(true);
        } else if destination == ZoneName::Removed
            && let Some(key) = personality.filter(|key| !key.is_empty())
            && serde_json::to_value(identity_class).is_ok_and(|class| class != "multiple")
        {
            self.state.removed_personalities.push(key);
        }
        self.release_mark_grants(id)?;
        // `damageSourceId` is set only while attack damage resolves, which is not translated, so
        // no fixed-fleet discard follows.
        let card = self.removal_card(id)?;
        if destination == ZoneName::Discard
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && let Some(reaction) = self
                .behavior(card)?
                .and_then(|b| b.character.as_ref().and_then(|c| c.discard_damage.clone()))
        {
            let entry = literal(json!({
                "sourceId": card.id,
                "generation": card.entry_generation,
                "actor": card.controller_seat,
                "amount": reaction.amount,
                "race": reaction.race,
                "own": false,
                "optional": true,
            }))?;
            self.state
                .character_reactions
                .get_or_insert_with(Vec::new)
                .push(entry);
        }
        let generation = self.removal_card(id)?.entry_generation;
        for stored_id in self.instance_ids() {
            let stored = self.removal_card(&stored_id)?;
            let Some(link) = &stored.continuity_stops else {
                continue;
            };
            if link.generation != stored.entry_generation {
                continue;
            }
            let attached = stored.attached_to.as_deref() == Some(id);
            if link.host_id == id && link.host_generation == generation {
                self.removal_card_mut(&stored_id)?.continuity_stops = None;
                if attached {
                    self.move_zone(&stored_id, ZoneName::Discard)?;
                }
            } else if attached && self.state.instances.get(&link.host_id).is_some_and(|stop| {
                self.in_play(stop) && stop.entry_generation == link.host_generation
            }) {
                let stop_id = link.host_id.clone();
                let stored = self.removal_card_mut(&stored_id)?;
                stored.attached_to = Some(stop_id);
                stored.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
                let link = stored.continuity_stops.as_mut()
                    .ok_or_else(|| EngineError::Invariant("Continuity Stops storage link changed"))?;
                link.converted_here = true;
            }
        }
        for attached in self.attached_descendants(id)? {
            self.move_zone(&attached, ZoneName::Discard)?;
        }
        // ts: Engine.agendaRoundDiscard; a recorded claim is not translated.
        if destination == ZoneName::Discard {
            let seizing = self.agenda_round_sources(
                crate::model::AgendaBehaviorAgendaRoundPolicy::Seizing,
                None,
            )?;
            guard(
                seizing.iter().any(|source| {
                    source.agenda_round_data.as_ref().is_some_and(|data| {
                        data.seizing_claims
                            .as_ref()
                            .is_some_and(|claims| !claims.is_empty())
                    })
                }),
                "agendaRoundDiscard",
            )?;
        }
        self.move_zone(id, destination)?;
        let card = self.removal_card_mut(id)?;
        card.attached_to = None;
        card.host_ability_selection = None;
        card.host_ability_snapshot = None;
        card.aftermath_control = None;
        card.aftermath_development = None;
        card.construction_tokens = None;
        card.linked_instance_id = None;
        card.leader_of = None;
        card.additional_leader_of = None;
        card.continuous = Vec::new();
        card.ability_conversions = None;
        card.participation_guards = None;
        card.acquired_traits = None;
        card.alwyn_ability = None;
        card.group_suppressions = None;
        let card = self.removal_card(id)?;
        let counted = self.behavior(card)?.is_some_and(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.sponsor_count_species.as_deref())
                .is_some_and(|species| !species.is_empty())
        });
        let card = self.removal_card_mut(id)?;
        if counted {
            card.effect_counters = None;
        }
        card.loyalty_race = None;
        card.printed_delta = PublicCardAbilities {
            diplomacy: None,
            intrigue: None,
            military: None,
            psi: None,
            leadership: None,
        };
        card.enhanced_faction_seat = None;
        card.combat_restrictions = Some(Vec::new());
        card.sustained_ability = None;
        card.neutralized_at_generation = Some(None);
        card.ready_skips = None;
        card.entry_generation += 1;
        self.reconcile_attached_mark_purges()?;
        if was_location {
            self.notify_linked_location_left(id)?;
        }
        if let Some(host) = prior_host
            && self.in_play(self.removal_card(&host)?)
        {
            self.check_neutralization(&host)?;
        }
        Ok(())
    }

    /// Take back the ambassador marks the leaving card granted.
    fn release_mark_grants(&mut self, id: &str) -> EngineResult<()> {
        let links: Vec<(String, MarkName, f64)> = self
            .state
            .grant_links
            .iter()
            .filter(|link| link.source_instance_id == id)
            .map(|link| (link.recipient_seat.clone(), link.mark, link.amount.0))
            .collect();
        for (seat, mark, amount) in links {
            let Some(host) = self
                .ambassador_card(faction(&self.state, &seat)?)
                .map(|card| card.id.clone())
            else {
                continue;
            };
            let marks = &mut self.removal_card_mut(&host)?.marks;
            let slot = match mark {
                MarkName::Conspiracy => &mut marks.conspiracy,
                MarkName::Destiny => &mut marks.destiny,
                MarkName::Doom => &mut marks.doom,
                MarkName::Strife => &mut marks.strife,
                MarkName::Shadow => &mut marks.shadow,
                MarkName::Vorlon => &mut marks.vorlon,
            };
            let left = js::max(0.0, slot.unwrap_or(0) as f64 - amount);
            *slot = Some(safe_integer(left, "a released mark")?);
        }
        self.state
            .grant_links
            .retain(|link| link.source_instance_id != id);
        Ok(())
    }

    // ts: Engine.notifyLinkedLocationLeft
    /// Seat of Power: discard the host when the linked location is captured or leaves play.
    fn notify_linked_location_left(&mut self, location: &str) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let enhancement = self.removal_card(&id)?;
            if enhancement.linked_instance_id.as_deref() != Some(location)
                || !self.behavior(enhancement)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| truthy(e.discard_host_when_linked_location_leaves))
                })
            {
                continue;
            }
            let host = enhancement.attached_to.clone();
            self.removal_card_mut(&id)?.linked_instance_id = None;
            let Some(host) = host.filter(|host| {
                self.state.instances.get(host).is_some_and(|card| {
                    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                })
            }) else {
                continue;
            };
            self.remove_instance(&host, ZoneName::Discard)?;
            let name = self.def(self.removal_card(&host)?)?.name.clone();
            self.log(
                "public",
                &format!("{name} is discarded (linked location left play)."),
                None,
            )?;
        }
        Ok(())
    }
}
