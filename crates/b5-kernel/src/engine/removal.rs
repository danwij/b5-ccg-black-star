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

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

impl Engine {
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

    // ts: Engine.reconcileDrakhEnhancementCustody
    pub(super) fn reconcile_drakh_enhancement_custody(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.in_play(source) {
                continue;
            }
            let definition = self.def(source)?;
            let reference = definition.behavior_refs_by_ruleset.get(&self.state.manifest.ruleset_id).map(String::as_str);
            let drakh_only = super::content::get_behavior(reference)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| truthy(e.drakh_sponsorship_only))
            });
            if drakh_only && !faction(&self.state, &source.controller_seat)?.drakh {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileResolutionPsiDeparture
    /// In Resolution a character that leaves at its resting Psi is discarded once it reaches it.
    pub(super) fn reconcile_resolution_psi_departure(&mut self) -> EngineResult<()> {
        if self.state.phase != crate::model::PhaseName::Resolution {
            return Ok(());
        }
        self.with_discard_batch(|engine| {
            let ids: Vec<String> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let source = engine.instance(&id)?;
                let threshold = engine.behavior(source)?.and_then(|b| {
                    b.character.as_ref().and_then(|c| c.resolution_discard_at_resting_psi)
                });
                let Some(threshold) = threshold else { continue };
                if !engine.in_play(source) || engine.host_text_blanked(source)? {
                    continue;
                }
                let definition = engine.def(source)?;
                let psi = engine.reader().pre_damage_ability(source, &definition, crate::model::AbilityName::Psi, &[])?;
                if psi >= threshold.0 {
                    engine.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })
    }

    // ts: Engine.removeInstance
    /// Remove a card from play (or from wherever it is) into the discard pile or out of the game.
    pub(crate) fn remove_instance(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        self.remove_instance_forcing(id, zone, false)
    }

    /// `force_major` also discards a major agenda.
    pub(super) fn remove_instance_forcing(&mut self, id: &str, zone: ZoneName, force_major: bool) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.removal_card(id)?;
        let discard = zone == ZoneName::Discard;
        if self.late_conflict_locked_president(card)? {
            return Ok(());
        }
        if discard && !force_major && card.zone == ZoneName::Agenda
            && self.behavior(card)?.is_some_and(|behavior| behavior.agenda.as_ref().is_some_and(|agenda| agenda.major))
        {
            // Major protection holds even when its text is blanked.
            self.remember_character_controllers()?;
            return Ok(());
        }
        if discard && card.zone == ZoneName::Agenda && !card.face_down && !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| truthy(a.cannot_be_discarded)))
        {
            return Ok(());
        }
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
        let card = self.removal_card(id)?;
        if discard && card.zone == ZoneName::Agenda {
            let seat = card.controller_seat.clone();
            if self.has_friendless_attachments(card)?
                || self.statement_locks_agenda(id)?
                || self.agenda_disrupted(&seat)?
                || self.agenda_change_locked(&seat)?
                    && self.context.conditional_effect_actor.as_deref().unwrap_or(&seat) == seat
            {
                return Ok(());
            }
        }
        if let Some(context) = self.context.conflict_reward_context_id.clone()
            && self.context.aftermath_play_context_id.is_none()
            && !self.context.recording_conflict_discard
        {
            if zone == ZoneName::Removed {
                self.mark_conflict_irreversible(
                    &context,
                    "A printed conflict effect removed a card from the game.",
                );
            } else if self.in_play(self.removal_card(id)?) {
                let controller = self.removal_card(id)?.controller_seat.clone();
                let actor = self.context.conditional_effect_actor.clone().unwrap_or(controller);
                let op = literal(json!({ "op": "discardEnhancementReversibly" }))?;
                self.context.recording_conflict_discard = true;
                let result = self.apply_ops(&actor, id, &[op], &[id.to_owned()]);
                self.context.recording_conflict_discard = false;
                return result;
            }
        }
        self.with_discard_batch(|engine| engine.remove_from_zone(id, zone))
    }

    // ts: Engine.statementLocksAgenda
    pub(super) fn statement_locks_agenda(&self, id: &str) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.attached_to.as_deref() == Some(id)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    truthy(b.aftermath.as_ref().and_then(|a| a.host_agenda_major_only_replacement))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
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
        // An existing agenda-bestowed mark stays with the ambassador; this is not a new mark gain.
        let mut retained_vorlon = None;
        if card.zone == ZoneName::Agenda && !card.face_down && !self.host_text_blanked(card)?
            && let Some(agenda) = self.behavior(card)?.as_ref().and_then(|b| b.agenda.as_ref())
            && truthy(agenda.retain_vorlon_mark_if_ulkesh)
            && self.purge_mark_blocked(MarkName::Vorlon)?
            && let Some(ambassador) = self.ambassador_card(faction(&self.state, &card.controller_seat)?)
        {
            let amount = agenda.ambassador_marks.as_ref().and_then(|marks| marks.vorlon).unwrap_or(0);
            retained_vorlon = Some((ambassador.id.clone(), amount)).filter(|(_, amount)| *amount != 0);
        }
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
        if destination == ZoneName::Discard {
            self.omen_before_discard(id)?;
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
        let card = self.removal_card(id)?;
        let mut fixed_actor = None;
        if destination == ZoneName::Discard
            && definition_type == CardType::Fleet
            && self.in_play(card)
            && let Some(source) = self.damage_source_id()
        {
            let source = self.state.instances.get(source);
            let definition = source.and_then(|source| self.content.definition(&source.definition_id));
            if self.definition_played_mark(definition, MarkName::Shadow)? {
                fixed_actor = Some(card.controller_seat.clone());
            }
        }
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
                    .ok_or(EngineError::Invariant("Continuity Stops storage link changed"))?;
                link.converted_here = true;
            }
        }
        for attached in self.attached_descendants(id)? {
            self.move_zone(&attached, ZoneName::Discard)?;
        }
        if destination == ZoneName::Discard {
            self.settle_seizing_discard(id)?;
        }
        self.move_zone(id, destination)?;
        if let Some(actor) = fixed_actor {
            self.fixed_fleet_discard(&actor)?;
        }
        if let Some((ambassador, amount)) = retained_vorlon {
            let host = self.removal_card_mut(&ambassador)?;
            host.marks.vorlon = Some(host.marks.vorlon.unwrap_or(0) + amount);
            let benefit = json!({
                "kind": "markGrant", "seatId": host.controller_seat, "amount": amount, "mark": "vorlon",
                "targetInstanceId": host.id, "targetEntryGeneration": host.entry_generation, "sourceInstanceId": id,
            });
            self.record_benefit(benefit)?;
        }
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

    // ts: Engine.damageSourceId
    /// The single card behind the current damage, or else the source of the effect being applied.
    pub(super) fn damage_source_id(&self) -> Option<&str> {
        match self.context.damage_source_refs.as_deref() {
            Some([source]) => Some(&source.id),
            Some(_) => None,
            None => self.context.effect_application.as_ref().map(|scope| scope.source_id.as_str()),
        }
    }

    // ts: Engine.fixedFleetDiscard
    /// Fixed in Their Ways: once a turn, a fleet lost to a Shadow-marked card gives a Vorlon mark.
    fn fixed_fleet_discard(&mut self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        for id in self.instance_ids() {
            let source = self.removal_card(&id)?;
            if !self.in_play(source)
                || source.face_down
                || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().and_then(|e| e.recovery_service)
                        == Some(crate::model::EnhancementBehaviorRecoveryService::Fixed)
                })
                || !self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
                || source.recovery_data.as_ref().is_some_and(|data| data.turn == Some(turn))
            {
                continue;
            }
            self.removal_card_mut(&id)?.recovery_data = Some(Box::new(literal(json!({"turn": turn}))?));
            let op = literal(json!({"op": "addMark", "mark": "vorlon", "amount": 1}))?;
            self.apply_ops(actor, &id, &[op], &[])?;
        }
        Ok(())
    }

    /// Take back the ambassador marks the leaving card granted.
    pub(super) fn release_mark_grants(&mut self, id: &str) -> EngineResult<()> {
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
    pub(super) fn notify_linked_location_left(&mut self, location: &str) -> EngineResult<()> {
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
