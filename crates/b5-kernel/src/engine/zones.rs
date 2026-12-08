//! Zone changes (`Engine.moveZone`, the boundary every production zone write crosses) and the
//! opening selection that places a seat's ambassador, hand and deck.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{at_mut, faction, length_i64, safe_integer},
    random::random_shuffle,
    setup::CommandError,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CharacterBehaviorCharacterPolicy, CharacterBehaviorRoundCharacter,
    ConflictState, ConflictStateStatus, DiscardOrderBatchOwners, DiscardOrderBatchOwnersCards,
    EnhancementBehaviorMagePolicy, FactionStateRoundGambler, JsRecord,
    OngoingCardPolicy, ZoneName, js,
};
use serde_json::Value;

/// A list names the same card twice.
pub(crate) fn repeats(ids: &[String]) -> bool {
    ids.iter()
        .enumerate()
        .any(|(index, id)| ids.iter().take(index).any(|earlier| earlier == id))
}

/// The fields `moveZone` removes from a card that leaves a play zone.
fn clear_in_play_state(card: &mut CardInstance) {
    card.cyborg_damage = None;
    card.cyborg_reconstruction = None;
    card.fast_transport = None;
    card.shadowwatch_support = None;
    card.demonstrative_victims = None;
    card.oqm_payment = None;
    card.master_race_permission = None;
    card.universal_ability = None;
    card.protected_character = None;
    card.named_event = None;
    card.racial_homeworld_race = None;
    if card.converted_card_type.is_some() {
        card.uncontrolled_global = None;
    }
    card.active_isa_aftermath_policy = None;
    card.converted_card_type = None;
    card.converted_subtypes = None;
    card.conversion_margin = None;
    card.council_penalty_active = None;
    card.discard_on_draw_turn = None;
    card.draw_penalty_turn = None;
    card.aftermath_control = None;
    card.action_start_payment_turn = None;
    card.action_duty_paid = None;
    card.action_duty_offered = None;
    card.ability_zero_until_turn = None;
    card.agenda_qualification_ready_round = None;
    card.draw_upkeep_turn = None;
    card.ready_counter_round = None;
    card.ready_healing_round = None;
    card.resolution_damage_turn = None;
    card.effect_counters = None;
    card.replacement_treatment_pending = None;
    card.medical_selection = None;
    card.medical_treatment = None;
}

const PLAY_ZONES: [ZoneName; 3] = [ZoneName::Support, ZoneName::InnerCircle, ZoneName::Agenda];

fn in_play_zone(zone: ZoneName) -> bool {
    PLAY_ZONES.contains(&zone)
}

impl Engine {
    // ts: Engine.effectApplicationAllows
    /// Outside an effect-application scope every recipient is allowed.
    pub(crate) fn effect_application_allows(&self, recipient: &str) -> EngineResult<bool> {
        let Some(scope) = self.context.effect_application.as_ref() else {
            return Ok(true);
        };
        let targets: Vec<&str> = scope.faction_targets.iter().map(String::as_str).collect();
        self.effect_source_applies(
            self.instance_ref(&scope.source_id)?, self.instance_ref(recipient)?, Some(&scope.actor), &targets,
        )
    }

    // ts: Engine.takeOverBlocks
    /// Under an active Take Over enhancement on its faction, only Techno-mages may join the Inner
    /// Circle. The terms are pure reads, so the board scan runs before the trait read it guards.
    pub(crate) fn take_over_blocks(&self, id: &str) -> EngineResult<bool> {
        let card = self.instance_ref(id)?;
        if self.def(card)?.primary_type != CardType::Character
            || faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(card.id.as_str())
        {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().and_then(|e| e.mage_policy)
                        == Some(EnhancementBehaviorMagePolicy::TakeOver)
                })
            {
                return Err(EngineError::Unsupported("factionEnhancementTargets"));
            }
        }
        Ok(false)
    }

    fn instance_ref(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    fn instance_mut_ref(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.moveZone
    /// Move a card, clearing what belongs to its old zone. Branches that need a gameplay helper
    /// not translated yet return `Unsupported`.
    pub(crate) fn move_zone(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance_ref(id)?;
        if unstuck_placeholder(Some(card))
            && zone != card.zone
            && !self.context.unstuck_transition
            && !faction(&self.state, &card.controller_seat)?.eliminated
        {
            return Err(EngineError::Rejected(
                "Unstuck in Time cannot be affected by that movement.".to_owned(),
            ));
        }
        let custody = self
            .state
            .private_zone_custody
            .as_ref()
            .and_then(|custody| custody.get(id))
            .cloned();
        let custody_seat = match &custody {
            Some(entry) if entry.generation == card.entry_generation => entry.seat_id.clone(),
            _ => card.owner_seat.clone(),
        };
        if !matches!(
            zone,
            ZoneName::Hand | ZoneName::Deck | ZoneName::Submitted | ZoneName::Crusade
        ) && custody.is_some()
        {
            if card.zone == ZoneName::Deck {
                let order: Vec<String> = self
                    .state
                    .deck_order
                    .get(&custody_seat)
                    .into_iter()
                    .flatten()
                    .filter(|entry| entry.as_str() != id)
                    .cloned()
                    .collect();
                self.set_deck_order(&custody_seat, order)?;
            }
            if let Some(custody) = self.state.private_zone_custody.as_mut() {
                custody.remove(id);
            }
        }
        let card = self.instance_ref(id)?;
        let leaving_play = self.in_play(card) && !in_play_zone(zone);
        let departing_marks = leaving_play
            && (card.provided_host_marks_state.is_some() || card.provided_ambassador_marks.is_some());
        if leaving_play {
            self.leaving_play_guards(id)?;
            self.count_burned_location(id, zone)?;
            self.release_lethke_top(id, zone == ZoneName::Outside)?;
            self.release_galen_pile(id)?;
        }
        let from = self.instance_ref(id)?.zone;
        if zone == ZoneName::Discard && from != ZoneName::Discard {
            self.note_discard_origin(id)?;
        }
        let card = self.instance_mut_ref(id)?;
        if leaving_play {
            card.valarius_faction = None;
        }
        if !in_play_zone(zone) {
            card.reaction_entry_applications = None;
            card.aid_entry_paid = None;
            card.politics_refuge = None;
            card.colony_text_permission = None;
            card.agenda_victory_home = None;
            card.agenda_victory_home_capture_revision = None;
        }
        if zone != ZoneName::Hand {
            card.shadow_war_sponsorship = None;
        }
        if from != zone && (from == ZoneName::Deck || zone == ZoneName::Deck) {
            self.forget_deck_order(&custody_seat);
        }
        if zone == ZoneName::InnerCircle && from != zone {
            if self.take_over_blocks(id)? {
                return Err(EngineError::Rejected(
                    "Only Techno-mages may join this Inner Circle.".to_owned(),
                ));
            }
            let card = self.instance_ref(id)?;
            let cannot = !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|character| character.cannot_inner_circle == Some(true))
                });
            if cannot {
                return Err(EngineError::Unsupported("promotionPermission"));
            }
        }
        let card = self.instance_mut_ref(id)?;
        if from != zone {
            card.discarded_from_play = (zone == ZoneName::Discard).then_some(in_play_zone(from));
            card.alternate_price = None;
        }
        if leaving_play {
            card.sponsorship_investment = None;
        }
        if from != zone
            && matches!(from, ZoneName::Support | ZoneName::InnerCircle)
            && matches!(zone, ZoneName::Support | ZoneName::InnerCircle)
        {
            card.row_revision = Some(card.row_revision.unwrap_or(0) + 1);
        }
        if leaving_play {
            self.remember_departing_first_supporter(id)?;
        }
        let card = self.instance_mut_ref(id)?;
        if zone == ZoneName::Hand {
            card.event_mode = None;
            card.selected_attack_id = None;
            card.selected_participation = None;
        }
        if from == ZoneName::Hand && zone != ZoneName::Hand {
            card.sponsorship_faction_destination = None;
        }
        if in_play_zone(from) && !in_play_zone(zone) {
            clear_in_play_state(card);
        }
        if leaving_play && self.loyal_sponsor_chaos(id)? {
            self.instance_mut_ref(id)?.chaos = 0;
        }
        if self.context.command_checkpoint.is_none() && self.context.discard_batch.is_none() {
            self.reconcile_discard_ledger()?;
        }
        if from == zone {
            return Ok(());
        }
        if from == ZoneName::Discard {
            for item in self.state.end_turn_event_returns.iter_mut().flatten() {
                if item.source_id == id && !item.resolved {
                    item.canceled = Some(true);
                }
            }
            self.remove_discard_order_entry(id)?;
        }
        let card = self.instance_mut_ref(id)?;
        card.zone = zone;
        if card.ongoing_promotion.is_some() && !in_play_zone(zone) {
            self.reconcile_ongoing_promotions()?;
        }
        if departing_marks {
            self.reconcile_provided_host_marks()?;
        }
        let card = self.instance_ref(id)?;
        let rating = card.aftermath_influence_amount.is_some();
        let sponsored = self.behavior(card)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| {
                enhancement
                    .direct_sponsor_rating_bonus
                    .is_some_and(|bonus| js::truthy_number(bonus.0))
            })
        });
        if rating || sponsored {
            self.reconcile_direct_rating()?;
        }
        if zone == ZoneName::Discard {
            let card = self.instance_mut_ref(id)?;
            card.face_down = false;
            card.controller_seat = card.owner_seat.clone();
            match self.context.discard_batch.as_mut() {
                Some(batch) => batch.push(id.to_owned()),
                None => self.settle_discard_batch(&[id.to_owned()])?,
            }
        }
        if leaving_play {
            self.clear_copy_state(id)?;
        }
        Ok(())
    }

    /// Save an inspection conflict's first supporter while its original entry is still in play.
    fn remember_departing_first_supporter(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance_ref(id)?;
        let generation = card.entry_generation;
        let uses_entry = |conflict: &ConflictState| {
            matches!(
                conflict.status,
                ConflictStateStatus::Initiated | ConflictStateStatus::Declared
            ) && conflict
                .first_rotated_supporter
                .as_ref()
                .is_some_and(|supporter| supporter.id == id && supporter.generation == generation)
        };
        if self.state.conflicts.iter().any(uses_entry) {
            let base_psi = safe_integer(self.resting_ability(card, AbilityName::Psi)?, "basePsi")?;
            for conflict in self.state.conflicts.iter_mut().filter(|conflict| uses_entry(conflict)) {
                if let Some(supporter) = &mut conflict.first_rotated_supporter {
                    supporter.base_psi = base_psi;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.moveZone, a location discarded or removed counts for each other faction's
    // Let the Galaxy Burn (Engine.leadersWorldBurnSources)
    fn count_burned_location(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        let card = self.instance_ref(id)?;
        let location = match card.converted_card_type {
            Some(_) => false,
            None => self.def(card)?.primary_type == CardType::Location,
        };
        if !matches!(zone, ZoneName::Discard | ZoneName::Removed)
            || !location
            || card.uncontrolled_global == Some(true)
            || self.context.leaders_world_replacing_location.as_deref() == Some(id)
        {
            return Ok(());
        }
        let controller = card.controller_seat.clone();
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.zone == ZoneName::Agenda
                && !source.face_down
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.leaders_world_burn == Some(true)))
                && source.controller_seat != controller
            {
                sources.push(source.id.clone());
            }
        }
        for source in sources {
            let counters = self.instance_mut(&source)?.effect_counters.get_or_insert_with(Default::default);
            let burned = counters.get("burn").copied().unwrap_or(0) + 1;
            counters.insert("burn".to_owned(), burned).map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        }
        Ok(())
    }

    // ts: Engine.monitoredEntryExit
    /// A committed entry leaving play during an optional action may breach a monitored deal.
    fn monitored_entry_exit(&self, card: &CardInstance) -> EngineResult<()> {
        if self.state.monitored_deals.is_none() || !self.in_play(card) {
            return Ok(());
        }
        if self.context.event_payment_source.is_none()
            && self.context.current_source_action_id.is_none()
            && self.context.native_character_actor.is_none()
        {
            return Ok(());
        }
        let actor = self.context.conditional_effect_actor.clone()
            .or_else(|| self.context.native_character_actor.as_ref().map(|native| native.actor.clone()))
            .or_else(|| self.context.executing_command.as_ref().map(|command| command.actor.clone()));
        let Some(actor) = actor else {
            return Ok(());
        };
        let responsible = self.monitored_responsible_actor(&actor, Some(card));
        self.monitored_assert(&responsible, &super::monitored_contracts::Action::AbandonEntryDuty {
            id: card.id.clone(),
            generation: card.entry_generation,
        })
    }

    /// The reactions of a card leaving play that come before its state is cleared. Each is a
    /// guard that holds whenever TypeScript could act.
    fn leaving_play_guards(&self, id: &str) -> EngineResult<()> {
        let card = self.instance_ref(id)?;
        let refuse = |condition: bool, path: &'static str| {
            if condition {
                Err(EngineError::Unsupported(path))
            } else {
                Ok(())
            }
        };
        self.monitored_entry_exit(card)?;
        for conflict in &self.state.conflicts {
            if conflict.target_card_id.as_deref() == Some(id) {
                refuse(
                    get_behavior(Some(&conflict.behavior_id))?
                        .as_ref()
                        .and_then(|b| b.conflict.as_ref())
                        .is_some_and(|c| c.pawn_conflict == Some(true)),
                    "oppositionAbilities",
                )?;
            }
        }
        refuse(
            card.retained_deck_entry.is_some() && card.definition_id != "owner:796",
            "releaseRetainedDeckEntry",
        )
    }

    fn release_galen_pile(&mut self, source: &str) -> EngineResult<()> {
        let card = self.instance_ref(source)?;
        if self.ongoing_kind(card)? != Some(OngoingCardPolicy::Galen) {
            return Ok(());
        }
        let stored = card.stored_instance_ids.clone();
        for id in stored {
            if self.state.instances.get(&id).is_some_and(|entry| {
                entry.zone == ZoneName::Outside && entry.stored_on_instance_id.as_deref() == Some(source)
            }) {
                self.instance_mut_ref(&id)?.stored_on_instance_id = None;
                self.move_zone(&id, ZoneName::Discard)?;
                self.instance_mut_ref(&id)?.face_down = false;
            }
        }
        self.instance_mut_ref(source)?.stored_instance_ids.clear();
        Ok(())
    }

    /// Return the original retained entry once, whether the source changes control or not.
    pub(super) fn release_lethke_top(&mut self, source: &str, to_deck: bool) -> EngineResult<()> {
        let card = self.instance_ref(source)?;
        let Some(entry) = card.retained_deck_entry.as_deref().cloned() else { return Ok(()); };
        if card.definition_id != "owner:796" {
            return Err(EngineError::Unsupported("releaseRetainedDeckEntry"));
        }
        self.instance_mut_ref(source)?.retained_deck_entry = None;
        let Some(card) = self.state.instances.get(&entry.id).filter(|card| {
            card.zone == ZoneName::Outside && card.entry_generation == entry.generation
                && card.stored_on_instance_id.as_deref() == Some(source)
        }) else { return Ok(()); };
        let owner = card.owner_seat.clone();
        self.instance_mut_ref(&entry.id)?.stored_on_instance_id = None;
        if !to_deck {
            return self.move_zone(&entry.id, ZoneName::Discard);
        }
        let seats: Vec<_> = self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect();
        for seat in seats {
            let order = self.state.deck_order.get(&seat).into_iter().flatten()
                .filter(|id| id.as_str() != entry.id).cloned().collect();
            self.set_deck_order(&seat, order)?;
        }
        self.move_zone(&entry.id, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut_ref(&entry.id)?;
        card.face_down = true;
        card.attached_to = None;
        card.controller_seat = owner.clone();
        card.secret_key = format!("deck-{owner}-{serial}");
        let mut order = vec![entry.id];
        order.extend(self.state.deck_order.get(&owner).into_iter().flatten().cloned());
        self.set_deck_order(&owner, order)?;
        Ok(())
    }

    /// The card's printed enhancement gets chaos from another loyal sponsor (read from the
    /// printed behavior, not the converted one).
    fn loyal_sponsor_chaos(&self, id: &str) -> EngineResult<bool> {
        let definition = self.def(self.instance_ref(id)?)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(get_behavior(reference)?
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref())
            .and_then(|e| e.chaos_on_other_loyal_sponsor)
            .is_some_and(|chaos| js::truthy_number(chaos.0)))
    }

    // ts: removeDiscardOrderEntry (discard-order.ts)
    fn remove_discard_order_entry(&mut self, id: &str) -> EngineResult<()> {
        let owner = self.instance_ref(id)?.owner_seat.clone();
        let pile = self.checked_discard_pile(&owner, &[])?;
        let unknown: Vec<String> = self
            .state
            .discard_unknown
            .as_ref()
            .and_then(|unknown| unknown.get(&owner))
            .cloned()
            .unwrap_or_default();
        let unlisted = unknown.iter().any(|entry| entry == id);
        if !unlisted && !pile.iter().any(|entry| entry == id) {
            return Err(EngineError::Rejected(
                "That card has no discard-order entry.".to_owned(),
            ));
        }
        self.state
            .discard_order
            .get_or_insert_with(JsRecord::new)
            .insert(
                owner.clone(),
                pile.into_iter().filter(|entry| entry != id).collect(),
            )?;
        if unlisted {
            self.state
                .discard_unknown
                .get_or_insert_with(JsRecord::new)
                .insert(
                    owner,
                    unknown.into_iter().filter(|entry| entry != id).collect(),
                )?;
        }
        Ok(())
    }

    // ts: checkedPile (discard-order.ts), with a legacy unordered tail allowed
    pub(crate) fn checked_discard_pile(&self, owner: &str, incoming: &[String]) -> EngineResult<Vec<String>> {
        let rejected = |message: &str| Err(EngineError::Rejected(message.to_owned()));
        let pile: Vec<String> = self
            .state
            .discard_order
            .as_ref()
            .and_then(|order| order.get(owner))
            .cloned()
            .unwrap_or_default();
        if repeats(&pile) {
            return rejected("Duplicate discard-order entry.");
        }
        for id in &pile {
            if !self.state.instances.get(id).is_some_and(|card| {
                card.zone == ZoneName::Discard && card.owner_seat == owner && !incoming.contains(id)
            }) {
                return rejected("Discard order does not match the current owner and zone.");
            }
        }
        let actual: Vec<&String> = self
            .state
            .instances
            .values()
            .filter(|card| {
                card.zone == ZoneName::Discard
                    && card.owner_seat == owner
                    && !incoming.contains(&card.id)
            })
            .map(|card| &card.id)
            .collect();
        let unknown: &[String] = self
            .state
            .discard_unknown
            .as_ref()
            .and_then(|unknown| unknown.get(owner))
            .map_or(&[], Vec::as_slice);
        if repeats(unknown)
            || unknown
                .iter()
                .any(|id| pile.contains(id) || !actual.contains(&id))
        {
            return rejected("Invalid legacy discard tail.");
        }
        if actual.len() != pile.len() + unknown.len()
            || actual
                .iter()
                .any(|id| !pile.contains(id) && !unknown.contains(id))
        {
            return rejected(
                "Discard history is unavailable; do not infer order from instance enumeration.",
            );
        }
        Ok(pile)
    }

    // ts: Engine.settleDiscardBatch
    /// Order the cards that entered discard piles. Several cards of one owner need the owner's
    /// ordering choice during a command.
    pub(crate) fn settle_discard_batch(&mut self, ids: &[String]) -> EngineResult<()> {
        self.settle_discard_batch_with(ids, None)
    }

    // ts: Engine.settleDiscardBatch, with the batch's discard origins
    pub(crate) fn settle_discard_batch_with(
        &mut self,
        ids: &[String],
        origins: Option<&std::collections::HashMap<String, crate::model::DiscardOrigin>>,
    ) -> EngineResult<()> {
        if ids.is_empty() {
            return Ok(());
        }
        // ts: prepareDiscardOrder (discard-order.ts)
        if repeats(ids) {
            return Err(EngineError::Rejected(
                "A discard batch repeats a card.".to_owned(),
            ));
        }
        let mut owners: Vec<(String, Vec<String>)> = Vec::new();
        for id in ids {
            let card = self.instance_ref(id)?;
            if card.zone != ZoneName::Discard {
                return Err(EngineError::Rejected(
                    "Ordering requires a card in its discard pile.".to_owned(),
                ));
            }
            match owners.iter_mut().find(|(owner, _)| *owner == card.owner_seat) {
                Some((_, cards)) => cards.push(id.clone()),
                None => owners.push((card.owner_seat.clone(), vec![id.clone()])),
            }
        }
        let mut batch = Vec::with_capacity(owners.len());
        for (owner, cards) in owners {
            let previous = self.checked_discard_pile(&owner, &cards)?;
            let mut references = Vec::with_capacity(cards.len());
            for id in &cards {
                references.push(DiscardOrderBatchOwnersCards {
                    instance_id: id.clone(),
                    generation: self.instance_ref(id)?.entry_generation,
                });
            }
            batch.push(DiscardOrderBatchOwners {
                owner_seat: owner,
                previous_top_to_bottom: previous,
                cards: references,
            });
        }
        // Outside a command no chooser is authenticated, so the order stays unknown.
        let administrative = self.context.command_checkpoint.is_none()
            || self.context.executing_command.is_none();
        for owner in batch {
            let cards = super::discard_order::batch_card_ids(&owner);
            if administrative && cards.len() > 1 {
                let mut unknown = self
                    .state
                    .discard_unknown
                    .as_ref()
                    .and_then(|unknown| unknown.get(&owner.owner_seat))
                    .cloned()
                    .unwrap_or_default();
                unknown.extend(cards);
                self.state
                    .discard_unknown
                    .get_or_insert_with(JsRecord::new)
                    .insert(owner.owner_seat, unknown)?;
            } else if cards.len() > 1 {
                self.order_discard_batch(owner, ids)?;
            } else {
                self.finish_discard_order(&owner, &cards)?;
            }
        }
        self.enqueue_discard_responses(ids, origins);
        Ok(())
    }

    /// What `moveZone` removes from a card that left play, and the copies it granted.
    fn clear_copy_state(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance_mut_ref(id)?;
        card.copied_card = None;
        card.drone_fleet_plan = None;
        card.shadow_of_shadow_selected_source = None;
        card.shadow_of_shadow_admission = None;
        card.changeling_net = None;
        let copies: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|target| {
                target.copied_card.as_ref().is_some_and(|copy| {
                    serde_json::to_value(copy.scope).is_ok_and(|scope| scope == "text")
                        && copy.granting_source.as_ref().is_some_and(|g| g.id == id)
                })
            })
            .map(|target| target.id.clone())
            .collect();
        for target in copies {
            self.instance_mut_ref(&target)?.copied_card = None;
        }
        Ok(())
    }

    // ts: Engine.selectOpening
    /// Place the seat's starting ambassador in the Inner Circle, its opening cards in hand and
    /// the shuffled rest in its deck. The selection that completes every seat's opening starts
    /// the match (`freezeAndStart`), which belongs to the gameplay spine.
    pub(crate) fn select_opening(
        &mut self,
        actor: &str,
        args: &serde_json::Map<String, Value>,
    ) -> EngineResult<Option<CommandError>> {
        if self.state.pending.as_ref().and_then(|p| p.flow()) == Some("crusade-pile") {
            return Ok(Some(CommandError::illegal(
                "Finish the Crusade pile choice first.",
            )));
        }
        if self.state.decks_submitted.get(actor) != Some(&true) {
            return Ok(Some(CommandError::illegal("Submit a deck first.")));
        }
        let race = faction(&self.state, actor)?.race.clone();
        let home_faction = faction(&self.state, actor)?.home_faction;
        let ambassador_id = js_string(args.get("ambassadorId"))?;
        // `(args.otherIds as string[] | undefined) ?? []`: the IDs are used as given.
        let others: Vec<String> = match args.get("otherIds") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(str::to_owned)
                        .ok_or(EngineError::Unsupported(
                            "selectOpening: a non-string opening ID",
                        ))
                })
                .collect::<EngineResult<_>>()?,
            Some(_) => {
                return Err(EngineError::Unsupported(
                    "selectOpening: otherIds not a list",
                ));
            }
        };
        let ambassador = match self.state.instances.get(&ambassador_id) {
            Some(card) if card.owner_seat == actor && card.zone == ZoneName::Submitted => card,
            _ => {
                return Ok(Some(CommandError::illegal(
                    "Choose a starting ambassador from the deck.",
                )));
            }
        };
        let definition = self.def(ambassador)?;
        let behavior = self.behavior(ambassador)?;
        let character = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.clone());
        let assumes = character
            .as_ref()
            .is_some_and(|c| c.assumes_sinclair_replacement == Some(true));
        let sinclair_in_play = assumes && {
            let mut found = false;
            for card in self.state.instances.values() {
                if self.in_play(card) && self.def(card)?.name == "Jeffrey Sinclair" {
                    found = true;
                    break;
                }
            }
            found
        };
        if (self.state.sinclair_assumed_replaced == Some(true)
            && definition.name == "Jeffrey Sinclair")
            || sinclair_in_play
        {
            return Ok(Some(CommandError::illegal(
                "Captain Sheridan treats Jeffrey Sinclair as already replaced.",
            )));
        }
        if !definition.starting_ambassador
            || definition.printed_race.as_deref() != Some(race.as_str())
        {
            return Ok(Some(CommandError::illegal(
                "That card is not this faction's starting ambassador.",
            )));
        }
        if character
            .as_ref()
            .is_some_and(|c| c.starting_home_faction == Some(true))
            && !home_faction
        {
            return Ok(Some(CommandError::illegal(
                "That starting ambassador requires a Home Faction.",
            )));
        }
        let extra = character
            .as_ref()
            .and_then(|c| c.opening_extra_cards)
            .map_or(0.0, |n| n.0);
        let opening = 3.0 + extra;
        if others.len() as f64 != opening {
            let message = if opening == 0.0 {
                "This ambassador has no other opening cards."
            } else if opening == 3.0 {
                "Choose three opening cards besides the ambassador."
            } else {
                "Choose four opening cards besides the ambassador."
            };
            return Ok(Some(CommandError::illegal(message)));
        }
        let mut distinct: Vec<&String> = Vec::new();
        for id in &others {
            if !distinct.contains(&id) {
                distinct.push(id);
            }
        }
        if distinct.len() as f64 != opening {
            return Ok(Some(CommandError::illegal(if opening == 3.0 {
                "Choose three different physical opening cards."
            } else {
                "Choose four different physical opening cards."
            })));
        }
        let mut types: Vec<CardType> = Vec::new();
        for id in &others {
            let card = match self.state.instances.get(id) {
                Some(card)
                    if card.owner_seat == actor
                        && card.zone == ZoneName::Submitted
                        && card.id != ambassador_id =>
                {
                    card
                }
                _ => {
                    return Ok(Some(CommandError::illegal(
                        "Opening cards must come from the remaining deck.",
                    )));
                }
            };
            let behavior = self.behavior(card)?;
            let forbidden = behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .event
                    .as_ref()
                    .is_some_and(|event| event.forbid_opening == Some(true))
                    || behavior.character.as_ref().is_some_and(|character| {
                        character.character_policy == Some(CharacterBehaviorCharacterPolicy::Sprach)
                    })
            });
            if forbidden {
                return Ok(Some(CommandError::illegal(
                    "That card cannot be selected for the starting hand.",
                )));
            }
            if behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .contingency
                    .as_ref()
                    .is_some_and(|contingency| contingency.opening_type_exempt == Some(true))
            }) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            if types.contains(&kind) {
                return Ok(Some(CommandError::illegal(if opening == 3.0 {
                    "The three opening cards need distinct primary types."
                } else {
                    "The four opening cards need distinct primary types."
                })));
            }
            types.push(kind);
        }
        let mut secondary: Option<String> = None;
        if race == "Non-Aligned" {
            let id = js_string(args.get("secondaryAmbassadorId"))?;
            let Some(card) = self
                .state
                .instances
                .get(&id)
                .filter(|card| card.owner_seat == actor)
            else {
                return Ok(Some(CommandError::illegal(
                    "Choose a secondary species ambassador.",
                )));
            };
            let secondary_definition = self.def(card)?;
            if !secondary_definition.starting_ambassador
                || secondary_definition.species.first() == definition.species.first()
            {
                return Ok(Some(CommandError::illegal(
                    "The secondary ambassador must be a different species.",
                )));
            }
            secondary = Some(id);
        }
        let crusade = match self.crusade_selection(
            actor,
            args,
            &ambassador_id,
            &others,
            secondary.as_deref(),
        )? {
            Err(error) => return Ok(Some(error)),
            Ok(CrusadeSelection::Prompted) => return Ok(None),
            Ok(CrusadeSelection::None) => None,
            Ok(CrusadeSelection::Chosen { id, pile }) => Some((id, pile)),
        };
        let starting_influence = character.as_ref().and_then(|c| c.starting_influence);
        let gambler = character.as_ref().and_then(|c| c.round_character)
            == Some(CharacterBehaviorRoundCharacter::Gambler);
        let starting_unrest = character.as_ref().and_then(|c| c.starting_unrest);
        self.move_zone(&ambassador_id, ZoneName::InnerCircle)?;
        let card = self.instance_mut_ref(&ambassador_id)?;
        card.face_down = false;
        let generation = card.entry_generation;
        let seat_index = self
            .state
            .factions
            .iter()
            .position(|seat| seat.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))?;
        at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.ambassador_instance_id =
            Some(ambassador_id.clone());
        if assumes {
            self.assume_sinclair_replacement();
        }
        if let Some(influence) = starting_influence {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.influence_rating =
                safe_integer(influence.0, "influenceRating")?;
        }
        if gambler {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.round_gambler =
                Some(FactionStateRoundGambler {
                    id: ambassador_id.clone(),
                    generation,
                    cards_drawn: 0,
                    marks_seen: false,
                });
        }
        if let Some(unrest) = starting_unrest {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.unrest =
                safe_integer(unrest.0, "unrest")?;
        }
        for id in &others {
            self.move_zone(id, ZoneName::Hand)?;
            self.instance_mut_ref(id)?.face_down = true;
        }
        if let Some(id) = secondary.filter(|id| !others.contains(id) && *id != ambassador_id) {
            self.move_zone(&id, ZoneName::Hand)?;
            self.instance_mut_ref(&id)?.face_down = true;
        }
        if let Some((crusade_id, chosen)) = &crusade {
            // D04: play with ambassador; not a starting-hand card. The chosen subset is the pile.
            self.move_zone(crusade_id, ZoneName::Support)?;
            let card = self.instance_mut_ref(crusade_id)?;
            card.face_down = false;
            card.rotated = false;
            self.state
                .crusade_host_id
                .insert(actor.to_owned(), Some(crusade_id.clone()))?;
            let pile = random_shuffle(
                &mut self.state,
                chosen.clone(),
                &format!("crusade-pile:{actor}"),
            )?;
            for id in &pile {
                self.move_zone(id, ZoneName::Crusade)?;
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let card = self.instance_mut_ref(id)?;
                card.face_down = true;
                card.secret_key = format!("crusade-{serial}");
            }
            self.state.crusade_order.insert(actor.to_owned(), pile)?;
        }
        let rest: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Submitted)
            .map(|card| card.id.clone())
            .collect();
        let shuffled = random_shuffle(&mut self.state, rest, &format!("shuffle:{actor}"))?;
        self.set_deck_order(actor, shuffled.clone())?;
        for id in &shuffled {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut_ref(id)?;
            card.face_down = true;
            card.secret_key = format!("secret-{serial}");
        }
        self.state
            .openings_selected
            .insert(actor.to_owned(), true)?;
        let summary = format!(
            "{} selected an opening{}.",
            self.name(actor),
            if crusade.is_some() {
                " with a Crusade pile"
            } else {
                ""
            }
        );
        self.log("public", &summary, None)?;
        if self
            .state
            .factions
            .iter()
            .all(|seat| self.state.openings_selected.get(&seat.seat_id) == Some(&true))
        {
            self.freeze_and_start()?;
        }
        Ok(None)
    }
}

/// What `selectOpening`'s Crusade arguments ask for.
enum CrusadeSelection {
    /// No `crusadeId`.
    None,
    /// No `pileIds` yet: the seat is asked to choose the pile (the command succeeds here).
    Prompted,
    /// A legal pile, in the order chosen.
    Chosen { id: String, pile: Vec<String> },
}

impl Engine {
    /// The Crusade part of `selectOpening` (D04): validate the Crusade and its pile, or ask for
    /// the pile. An illegal selection is the `Err` of the inner result.
    fn crusade_selection(
        &mut self,
        actor: &str,
        args: &serde_json::Map<String, Value>,
        ambassador_id: &str,
        others: &[String],
        secondary: Option<&str>,
    ) -> EngineResult<Result<CrusadeSelection, CommandError>> {
        fn illegal(message: &str) -> EngineResult<Result<CrusadeSelection, CommandError>> {
            Ok(Err(CommandError::illegal(message)))
        }
        if !js_truthy(args.get("crusadeId")) {
            return Ok(Ok(CrusadeSelection::None));
        }
        let crusade_id = js_string(args.get("crusadeId"))?;
        let Some(crusade) = self
            .state
            .instances
            .get(&crusade_id)
            .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Submitted)
        else {
            return illegal("Choose A Crusade from the submitted deck.");
        };
        let Some(trait_name) = self
            .behavior(crusade)?
            .and_then(|behavior| behavior.crusade.as_ref().map(|c| c.pile_trait.clone()))
        else {
            return illegal("That card is not a Crusade setup enhancement.");
        };
        if others.contains(&crusade_id)
            || crusade_id == ambassador_id
            || secondary == Some(crusade_id.as_str())
        {
            return illegal("A Crusade is not one of the three opening-hand cards (D04).");
        }
        for card in self.state.instances.values() {
            if card.owner_seat == actor
                && card.zone == ZoneName::Submitted
                && card.id != crusade_id
                && self.behavior(card)?.is_some_and(|b| b.crusade.is_some())
            {
                return illegal("A faction can include only one A Crusade setup enhancement.");
            }
        }
        // `new Set([ambassador, crusade, ...others, secondary])`.
        let mut reserved: Vec<&str> = vec![ambassador_id, crusade_id.as_str()];
        reserved.extend(others.iter().map(String::as_str));
        reserved.extend(secondary);
        reserved.sort_unstable();
        reserved.dedup();
        let wanted = trait_name.to_lowercase();
        let mut eligible: Vec<(String, String)> = Vec::new();
        let mut submitted = 0usize;
        for card in self.state.instances.values() {
            if card.owner_seat != actor || card.zone != ZoneName::Submitted {
                continue;
            }
            submitted += 1;
            if reserved.contains(&card.id.as_str()) {
                continue;
            }
            if self
                .effective_bold_traits(card)?
                .iter()
                .any(|entry| entry.to_lowercase() == wanted)
            {
                eligible.push((card.id.clone(), self.def(card)?.name.clone()));
            }
        }
        // Small integers, so `Math.min(eligible.length, pool - 70)` is exact in `i64`.
        let pool = length_i64(submitted, "Crusade submitted count")?
            - length_i64(reserved.len(), "Crusade reserved count")?;
        let maximum = length_i64(eligible.len(), "Crusade eligible count")?.min(pool - 70);
        if eligible.len() < 20 {
            return illegal(
                "Crusade pile must contain at least 20 eligible cards after extraction (D04).",
            );
        }
        if maximum < 20 {
            return illegal(
                "After Crusade extraction, at least 70 cards must remain in the draw deck (D04).",
            );
        }
        let Some(pile_value) = args.get("pileIds") else {
            let mut resume = serde_json::Map::new();
            resume.insert("flow".to_owned(), Value::from("crusade-pile"));
            resume.insert("ambassadorId".to_owned(), Value::from(ambassador_id));
            resume.insert("otherIds".to_owned(), Value::from(others.to_vec()));
            resume.insert("crusadeId".to_owned(), Value::from(crusade_id.as_str()));
            if let Some(secondary) = secondary {
                resume.insert("secondaryAmbassadorId".to_owned(), Value::from(secondary));
            }
            resume.insert("trait".to_owned(), Value::from(trait_name.as_str()));
            let options: Vec<Value> = eligible
                .iter()
                .map(|(id, label)| serde_json::json!({ "id": id, "label": label }))
                .collect();
            let prompt = format!(
                "Choose {trait_name} cards for your Crusade pile. Keep at least 20 in the pile and at least 70 in your deck."
            );
            let partial = serde_json::json!({
                "questionSourceId": crusade_id,
                "chooserSeat": actor,
                "kind": "list",
                "optional": false,
                "visibility": "chooser",
                "prompt": prompt,
                "publicPrompt": format!("{} is choosing a Crusade pile.", self.name(actor)),
                "options": options,
                "min": 20,
                "max": maximum,
            });
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(Ok(CrusadeSelection::Prompted));
        };
        let Value::Array(items) = pile_value else {
            return illegal("Choose each Crusade pile card once.");
        };
        let mut pile: Vec<String> = Vec::with_capacity(items.len());
        for item in items {
            if let Value::String(id) = item
                && !pile.contains(id)
            {
                pile.push(id.clone());
            } else {
                return illegal("Choose each Crusade pile card once.");
            }
        }
        if pile
            .iter()
            .any(|id| !eligible.iter().any(|(eligible, _)| eligible == id))
        {
            return illegal("Crusade pile cards must have the matching boldface keyword.");
        }
        if pile.len() < 20 {
            return illegal(
                "Crusade pile must contain at least 20 eligible cards after extraction (D04).",
            );
        }
        if length_i64(pile.len(), "Crusade pile size")? > maximum {
            return illegal(
                "After Crusade extraction, at least 70 cards must remain in the draw deck (D04).",
            );
        }
        Ok(Ok(CrusadeSelection::Chosen {
            id: crusade_id,
            pile,
        }))
    }
}

/// `String(value)` for a JSON command argument (`undefined` when missing). Arrays and objects
/// stringify by JavaScript rules the port does not need yet.
pub(crate) fn js_string(value: Option<&Value>) -> EngineResult<String> {
    Ok(match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) => "null".to_owned(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number
            .as_f64()
            .map_or_else(|| number.to_string(), js::number_to_string),
        Some(_) => return Err(EngineError::Unsupported("String() of an array or object")),
    })
}

/// JavaScript truthiness of a JSON command argument (missing is `undefined`).
pub(crate) fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(js::truthy_number),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}
