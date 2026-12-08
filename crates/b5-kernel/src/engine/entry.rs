//! A card entering play from a hand: `enterPlay` for the methods `sponsor` (gameplay spine,
//! milestone 21), `replace` (milestone 26) and `putIntoPlay` (milestone 39). A clause only particular cards reach is
//! `Unsupported`.
//!
//! The other entry methods are not translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    sponsor_discounts::typed_sponsorship_matches,
    sponsor_costs::js_name,
};
use crate::model::{IdentityClass, 
    AgendaBehaviorAgendaRoundPolicy, CardDefinition, CardInstance, CardInstanceFleetMode,
    CardInstanceLastEntryMethod, CardType, MarkName, PendingChoice, TurnRuleKind, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn yes(flag: Option<bool>) -> bool {
    flag == Some(true)
}

/// The translated `enterPlay` methods, with the arguments only one of them passes.
#[derive(Debug, Clone, Copy)]
pub(crate) enum EntryMethod<'a> {
    Sponsor { sponsor_id: Option<&'a str> },
    /// `explicit` is TypeScript's `explicitNamedEntry`: a free replacement.
    Replace { explicit: bool },
    PutIntoPlay,
    /// `putIntoPlay` with TypeScript's `explicitNamedEntry` (Honored Position's named card).
    PutNamedIntoPlay,
    /// TypeScript's `consultants` entry: a deployment, not a sponsorship.
    Consultants,
    /// `putIntoPlay` with TypeScript's `copiedEntry`: the copied definition stays with the new entry.
    PutCopyIntoPlay,
    ReturnToPlay,
    /// A return that TypeScript's `dayOfDead` flag lets past the Presidential Coup,
    /// replacement-only and mark rules.
    ReturnReplacementOnly,
}

impl EntryMethod<'_> {
    fn sponsored(self) -> bool {
        matches!(self, Self::Sponsor { .. })
    }

    /// TypeScript's `explicitNamedEntry`.
    fn explicit_named(self) -> bool {
        matches!(self, Self::Replace { explicit: true } | Self::PutNamedIntoPlay)
    }
}

impl Engine {
    // ts: Engine.sheridanHistorySatisfied
    pub(crate) fn sheridan_history_satisfied(&self) -> EngineResult<bool> {
        if self.state.sheridan_succeeded_sinclair == Some(true) {
            return Ok(true);
        }
        for seat in &self.state.factions {
            if seat.race == "Human"
                && let Some(ambassador) = self.ambassador_card(seat)
                && matches!(self.def(ambassador)?.name.as_str(), "John Sheridan" | "Captain Sheridan")
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.enterPlay, its checks
    fn entry_checks(
        &self,
        card: &CardInstance,
        controller: &str,
        sponsoring: &str,
        method: EntryMethod<'_>,
    ) -> EngineResult<()> {
        if !self.round_control_allowed(controller, card)? {
            return rejected("This faction cannot control that card.");
        }
        let definition = self.def(card)?;
        if !method.sponsored()
            && self
                .behavior(card)?
                .and_then(|b| b.character.as_ref().and_then(|c| c.character_policy))
                .as_ref()
                .and_then(js_name)
                .as_deref()
                == Some("sprach")
        {
            return rejected("Kevin Sprach must be sponsored.");
        }
        if self.plague_bans(&definition)? {
            return rejected("That species cannot enter play after Plague.");
        }
        let behavior = self.behavior(card)?;
        let b = behavior.as_deref();
        let character = b.and_then(|b| b.character.as_ref());
        let enhancement = b.and_then(|b| b.enhancement.as_ref());
        let location = b.and_then(|b| b.location.as_ref());
        if enhancement.is_some_and(|e| yes(e.vorlon_proxy)) {
            let own = self.faction_mark_total(faction(&self.state, controller)?, MarkName::Vorlon)?;
            for other in active_factions(&self.state) {
                if other.seat_id != controller && self.faction_mark_total(other, MarkName::Vorlon)? >= own {
                    return rejected("Vorlon Proxy requires strictly more Vorlon Marks than every other faction.");
                }
            }
        }
        if let Some(cap) = enhancement.and_then(|e| e.max_copies_in_play) {
            let mut count = 0.0;
            for other in self.state.instances.values() {
                if other.id != card.id
                    && self.in_play(other)
                    && self.def(other)?.identity_key == definition.identity_key
                {
                    count += 1.0;
                }
            }
            if count >= cap.0 {
                return rejected("The card limit is already in play.");
            }
        }
        if enhancement.and_then(|e| js_name(&e.attachment_policy)).as_deref()
            == Some("preeminence")
            && !self.state.shadow_war_has_begun.unwrap_or(false)
            && !self.state.shadow_war
        {
            return rejected("The Shadow War has not begun.");
        }
        if definition.name == "Defense in Depth"
            && !self.play_definition_allowed(&definition, Some(controller))?
        {
            return rejected("Corporations Go On prevents playing Defense in Depth.");
        }
        // `propagandaRaces` is empty exactly when no active faction is a war enemy.
        if enhancement.is_some_and(|e| yes(e.propaganda)) {
            let enemies = self.war_enemy_seats(controller);
            if !active_factions(&self.state).any(|seat| enemies.contains(&seat.seat_id.as_str())) {
                return rejected("Propaganda requires an enemy race.");
            }
        }
        if !matches!(method, EntryMethod::ReturnReplacementOnly)
            && definition.name == "Luis Santiago"
            && self.state.presidential_coup_played.unwrap_or(false)
        {
            return rejected("Presidential Coup prevents Luis Santiago from entering play.");
        }
        if self.entry_mark_gain_prohibited(&definition, controller)? {
            return rejected("That entry would gain a prohibited faction mark.");
        }
        if self
            .state
            .banned_identity_keys
            .contains(&definition.identity_key)
            && !(method.explicit_named() && definition.name == "Jeffrey Sinclair")
        {
            return rejected("That card identity cannot reenter play.");
        }
        if character.is_some_and(|c| yes(c.assumes_sinclair_replacement)) {
            for other in self.state.instances.values() {
                if other.id != card.id && self.in_play(other)
                    && self.def(other)?.name == "Jeffrey Sinclair"
                {
                    return rejected("Jeffrey Sinclair is already in play.");
                }
            }
        }
        if !self.ranger_one_available_except(&definition, Some(card.id.as_str()))? {
            return rejected("Only one Ranger One may be in play.");
        }
        if character.is_some_and(|c| yes(c.entilzha_entry_gate))
            && !(card.definition_id == "owner:456" && method.explicit_named())
            && !self.sheridan_history_satisfied()?
        {
            return rejected("Entil'zha requires John Sheridan to have replaced Jeffrey Sinclair.");
        }
        if location.is_some_and(|l| yes(l.multiple_homeworld))
            && !self.homeworld_entry_legal(controller)?
        {
            return rejected("That race already has a racial Homeworld in play.");
        }
        if location.is_some_and(|l| yes(l.racial_homeworld))
            && !self.identity_allows(&definition, None)?
        {
            return rejected("That racial Homeworld cannot enter play.");
        }
        let seat = faction(&self.state, controller)?;
        if character.is_some_and(|c| yes(c.drakh_ambassador))
            && ((!method.sponsored() && !self.context.expendable_entry && !self.context.unstuck_entry) || !seat.drakh)
        {
            return rejected("Drakh Ambassador cards must be sponsored into a Drakh faction.");
        }
        if self.is_zathras(&definition) {
            let mut count = 0usize;
            for other in self.state.instances.values() {
                if other.id != card.id
                    && self.in_play(other)
                    && self.is_zathras(self.def(other)?.as_ref())
                {
                    count += 1;
                }
            }
            if count >= 12 {
                return rejected("At most twelve Zathras may be in play.");
            }
        }
        if card.zathras_removed_by_effect == Some(true) {
            return rejected("This Zathras was removed by an effect other than replacement.");
        }
        if let Some(race) = character.and_then(|c| c.required_controller_race.as_deref())
            && !race.is_empty()
            && seat.race != race
        {
            return rejected("This character requires a different faction race.");
        }
        if method.sponsored() && !self.sponsor_quota_allows(sponsoring, card)? {
            return rejected("This player already sponsored a live copy of this group.");
        }
        if enhancement.is_some_and(|e| yes(e.drakh_sponsorship_only)) {
            let entry_sponsor = match method {
                EntryMethod::Sponsor { sponsor_id } => sponsor_id.and_then(|sponsor| self.state.instances.get(sponsor)),
                EntryMethod::Replace { .. } | EntryMethod::PutIntoPlay | EntryMethod::PutNamedIntoPlay | EntryMethod::Consultants | EntryMethod::PutCopyIntoPlay | EntryMethod::ReturnToPlay | EntryMethod::ReturnReplacementOnly => None,
            };
            let allowed = match entry_sponsor {
                Some(sponsor) => {
                    self.in_play(sponsor)
                        && self.def(sponsor)?.primary_type == CardType::Character
                        && self.loyal_to(sponsor, Some("Drakh"))?
                        && sponsor.controller_seat == sponsoring
                        && seat.drakh
                        && faction(&self.state, sponsoring)?.drakh
                }
                None => false,
            };
            if !allowed {
                return rejected("This Drakh enhancement must be sponsored by a Drakh faction.");
            }
        }
        if !self.flagship_control_allowed(card, controller)? {
            return rejected(if b.is_some_and(|b| b.max_controlled_copies.is_some()) {
                "This player may control only one copy of this card."
            } else {
                "You may only control one Flagship at a time."
            });
        }
        if character.is_some_and(|c| yes(c.chrysalis_required)) && !self.context.chrysalis_replacement.get() {
            return rejected("Chrysalis is required to bring this character into play.");
        }
        let replace = matches!(method, EntryMethod::Replace { .. } | EntryMethod::ReturnReplacementOnly);
        if !replace && character.is_some_and(|c| yes(c.replace_entry_only)) {
            return rejected("This character may enter only through replacement.");
        }
        if !replace
            && let Some(need) = character.and_then(|c| c.entry_faction_marks_required.as_ref())
        {
            let met = if method.sponsored() {
                let actual = if need.mark == MarkName::Conspiracy {
                    Some(self.sponsorship_conspiracy(faction(&self.state, controller)?, &*self.def(card)?)?)
                } else {
                    None
                };
                self.entry_mark_requirement_met(controller, need, actual)?
            } else {
                self.faction_mark_total(faction(&self.state, controller)?, need.mark)?
                    >= self.required_play_marks(need, 0.0)?
            };
            if !met {
                return rejected("Required entry marks are missing.");
            }
        }
        Ok(())
    }

    /// The consumption of the discounts a sponsorship used: banked and typed discounts,
    /// construction tokens and the next-sponsorship grant.
    fn consume_sponsor_discounts(
        &mut self,
        sponsoring: &str,
        definition: &CardDefinition,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let sources: Vec<String> = self
            .construction_sources(sponsoring, definition)?
            .into_iter()
            .map(|source| source.id.clone())
            .collect();
        let index = self.seat_index(sponsoring)?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        seat.banked_sponsorship_discount = Some(0);
        // A used discount goes, as does any from another turn.
        if let Some(grants) = seat.typed_sponsorship_discounts.as_mut() {
            grants.retain(|grant| {
                grant.turn == turn && !typed_sponsorship_matches(definition, grant)
            });
        }
        for grant in seat.sponsor_action_grants.iter_mut().flatten() {
            if grant.consumed != Some(true)
                && js_name(&grant.kind).as_deref() == Some("next-discount")
                && grant.turn == turn
            {
                grant.consumed = Some(true);
            }
        }
        for source in sources {
            self.instance_mut(&source)?.construction_tokens = Some(0);
        }
        Ok(())
    }

    // ts: Engine.enterPlay, with `method` "sponsor"
    pub(crate) fn enter_play_sponsored(
        &mut self,
        id: &str,
        zone: ZoneName,
        controller: &str,
        sponsoring: &str,
        sponsor_id: Option<&str>,
    ) -> EngineResult<()> {
        let method = EntryMethod::Sponsor { sponsor_id };
        self.enter_play_by(id, zone, controller, sponsoring, method)
    }

    // ts: Engine.returnToPlayFromDiscard
    pub(crate) fn return_to_play_from_discard(&mut self) -> EngineResult<()> {
        let mut next = self.clone();
        let outcome = next.return_each_from_discard();
        // A paused reveal keeps its question.
        if matches!(outcome, Ok(()) | Err(EngineError::Paused)) {
            *self = next;
        }
        outcome
    }

    fn return_each_from_discard(&mut self) -> EngineResult<()> {
        let next = self;
        let seats: Vec<_> = active_factions(&next.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat in seats {
            let mut selected = None;
            for card in next.state.instances.values() {
                if card.owner_seat != seat || card.zone != ZoneName::Discard {
                    continue;
                }
                let definition = next.def(card)?;
                if definition.primary_type != CardType::Character
                    || !next.ranger_one_available(&definition)?
                    || (next.behavior(card)?.is_some_and(|b| {
                        b.character.as_ref().is_some_and(|c| c.entilzha_entry_gate == Some(true))
                    }) && !next.sheridan_history_satisfied()?)
                {
                    continue;
                }
                let zathras = next.is_zathras(&definition);
                if zathras
                    && (card.zathras_removed_by_effect == Some(true)
                        || !next.identity_allows(&definition, None)?)
                {
                    continue;
                }
                if definition.identity_class == IdentityClass::Limited
                    && !zathras
                    && next.state.instances.values().any(|other| {
                        other.id != card.id
                            && other.definition_id == card.definition_id
                            && matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle)
                    })
                {
                    continue;
                }
                selected = Some(card.id.clone());
                break;
            }
            if let Some(id) = selected {
                if next.try_discard_retrieve(&seat, &id)? {
                    continue;
                }
                next.enter_play_by(&id, ZoneName::Support, &seat, &seat, EntryMethod::ReturnReplacementOnly)?;
                let name = next.def(next.instance(&id)?)?.name.clone();
                next.instance_mut(&id)?.temporary_until_end_of_turn = true;
                next.log(
                    "public",
                    &format!("{} returns {name} to play (Day of the Dead).", next.name(&seat)),
                    None,
                )?;
            }
        }
        Ok(())
    }

    // ts: Engine.enterPlay
    pub(crate) fn enter_play_by(
        &mut self,
        id: &str,
        zone: ZoneName,
        controller: &str,
        sponsoring: &str,
        method: EntryMethod<'_>,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("enterPlay: the card"))?;
        // TypeScript pays after the first check and before the others.
        if method.sponsored() && self.round_control_allowed(controller, card)? {
            let host = card.sponsorship_host_id.clone();
            self.pay_aid_entry_remainder(sponsoring, id, host.as_deref())?;
        }
        self.entry_checks(self.instance(id)?, controller, sponsoring, method)?;
        let card = self.instance(id)?;
        if self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| yes(e.propaganda))) {
            let card = self.instance_mut(id)?;
            card.designated_race = None;
            card.designated_player = None;
        }
        let card = self.instance(id)?;
        let behavior = self.behavior(card)?;
        let b = behavior.as_deref();
        let definition = self.def(card)?.into_owned();
        if b.and_then(|behavior| behavior.character.as_ref())
            .is_some_and(|character| yes(character.assumes_sinclair_replacement))
        {
            self.assume_sinclair_replacement();
        }
        if method.sponsored() && !self.context.preserve_sponsor_discounts {
            self.consume_sponsor_discounts(sponsoring, &definition)?;
        }
        self.remember_character_controllers()?;
        self.move_zone(id, zone)?;
        self.instance_mut(id)?.controller_seat = controller.to_owned();
        self.remember_character_controllers()?;
        self.entry_records(id, controller, sponsoring, &definition, method)?;
        let primary = definition.primary_type;
        let mut irrevocable = None;
        if let EntryMethod::Sponsor { sponsor_id } = method {
            let sponsor_generation = sponsor_id
                .and_then(|sponsor| self.state.instances.get(sponsor))
                .map(|sponsor| (sponsor.id.clone(), sponsor.entry_generation));
            let character_enhancement = primary == CardType::Enhancement
                && definition
                    .subtypes
                    .iter()
                    .any(|kind| kind.to_lowercase() == "character");
            if character_enhancement && let Some((sponsor, _)) = &sponsor_generation {
                let source = self
                    .state
                    .instances
                    .get(sponsor)
                    .ok_or(EngineError::Invariant("enterPlay: the sponsor"))?;
                // `sponsoredIrrevocable` names the sponsor as it is after the discount reset.
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character.as_ref().is_some_and(|c| {
                            yes(c.sponsored_character_enhancements_irrevocable)
                        })
                    })
                {
                    irrevocable = Some(Box::new(crate::model::CharacterSearchRequestDoomedTrace {
                        source_id: source.id.clone(),
                        source_generation: source.entry_generation,
                    }));
                }
                self.instance_mut(sponsor)?.source_chaos_discount = None;
            }
        }
        self.reset_entering_card(id, controller, method)?;
        if irrevocable.is_some() {
            self.instance_mut(id)?.sponsored_irrevocable = irrevocable;
        }
        self.entry_effects(id, controller, sponsoring, &definition, b.map(|b| &**b), method)
    }

    /// The footing allowance, the sponsored history and the ISA fleet Chaos.
    fn entry_records(
        &mut self,
        id: &str,
        controller: &str,
        sponsoring: &str,
        definition: &CardDefinition,
        method: EntryMethod<'_>,
    ) -> EngineResult<()> {
        let race = &faction(&self.state, controller)?.race;
        if definition.primary_type == CardType::Fleet
            && js_name(&definition.identity_class).as_deref() == Some("limited")
            && definition.printed_race.as_ref() == Some(race)
        {
            let mut footing = None;
            for agenda in controlled(&self.state.instances, controller) {
                if agenda.zone == ZoneName::Agenda
                    && !agenda.face_down
                    && !self.host_text_blanked(agenda)?
                    && self.behavior(agenda)?.is_some_and(|b| {
                        b.agenda
                            .as_ref()
                            .and_then(|a| a.limited_fleet_copies)
                            .map_or(1.0, |copies| copies.0)
                            > 1.0
                    })
                {
                    footing = Some((agenda.id.clone(), agenda.entry_generation));
                    break;
                }
            }
            if let Some((source_id, source_generation)) = footing {
                let identity = &definition.identity_key;
                let mut copies = 0;
                for card in controlled(&self.state.instances, controller) {
                    if self.in_play(card) && &self.def(card)?.identity_key == identity {
                        copies += 1;
                    }
                }
                let allowed = self.state.fleet_copy_allowances.iter().flatten().any(|grant| {
                    grant.actor == controller && &grant.identity_key == identity
                });
                if copies > 1 && !allowed {
                    self.state.fleet_copy_allowances.get_or_insert_default().push(
                        crate::model::FleetCopyAllowances {
                            actor: controller.to_owned(),
                            source_id,
                            source_generation,
                            identity_key: identity.clone(),
                        },
                    );
                }
            }
        }
        if !method.sponsored() {
            return Ok(());
        }
        let record = literal(json!({
            "definitionId": self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("enterPlay: the card"))?
                .definition_id,
            "playerSeat": sponsoring,
            "turn": self.state.turn,
        }))?;
        self.state
            .sponsored_card_history
            .get_or_insert_default()
            .push(record);
        if definition.primary_type == CardType::Fleet
            && self.active_isa_members().iter().any(|seat| seat == sponsoring)
        {
            let amount = if super::sponsor_costs::babylon5_fleet(definition) { 2 } else { 1 };
            let mut sources = Vec::new();
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| yes(c.isa_fleet_sponsor_chaos))
                    })
                {
                    sources.push(source.id.clone());
                }
            }
            for source in sources {
                self.instance_mut(&source)?.chaos += amount;
            }
        }
        Ok(())
    }

    /// The fields an entry resets, and the new entry generation.
    fn reset_entering_card(
        &mut self,
        id: &str,
        controller: &str,
        method: EntryMethod<'_>,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("enterPlay: the card"))?;
        let behavior = self.behavior(card)?;
        let b = behavior.as_deref();
        let enhancement = b.and_then(|b| b.enhancement.as_ref());
        let hidden = b
            .and_then(|b| b.agenda.as_ref())
            .is_some_and(|a| a.hidden);
        let global = enhancement.is_some_and(|e| yes(e.global));
        let self_faction = enhancement.is_some_and(|e| {
            yes(e.target_self_faction)
                && (yes(e.corporations_go_on)
                    || yes(e.propaganda)
                    || e.mage_policy.is_some()
                    || yes(e.vorlon_proxy))
        });
        let variable = enhancement.is_some_and(|e| yes(e.variable_sponsor_application));
        let species = enhancement.is_some_and(|e| e.sponsor_count_species.is_some());
        let turn = self.state.turn;
        let purged_attached = literal(json!({}))?;
        let purged_printed = literal(json!({}))?;
        let printed_delta = literal(json!({}))?;
        let card = self.instance_mut(id)?;
        card.uncontrolled_global = Some(global);
        if variable {
            card.sponsorship_investment = Some(0);
        }
        card.face_down = hidden;
        card.rotated = false;
        card.neutralized = false;
        card.enhanced_faction_seat = self_faction.then(|| controller.to_owned());
        card.isa_enhancement_relay = None;
        card.combat_restrictions = Some(Vec::new());
        card.sustained_ability = None;
        card.neutralized_at_generation = Some(None);
        card.ready_skips = None;
        card.attack_damage_resist_until_eot = Some(0);
        let generation = card.entry_generation;
        if let Some(play) = card.shadow_play.as_mut()
            && play.generation == generation
            && play.turn == turn
        {
            play.generation += 1;
        }
        if let Some(play) = card.vorlon_play.as_mut()
            && play.generation == generation
            && play.turn == turn
        {
            play.generation += 1;
        }
        if let Some(paid) = card.aid_entry_paid.as_mut()
            && paid.generation == generation
            && paid.turn == turn
        {
            paid.generation += 1;
        }
        if let Some(applications) = card.reaction_entry_applications.as_mut()
            && applications.generation == generation
            && applications.turn == turn
        {
            applications.generation += 1;
        }
        if method.sponsored()
            && let Some(shared) = card.valarius_faction.as_mut()
            && shared.generation == generation
        {
            shared.generation += 1;
        }
        if matches!(method, EntryMethod::PutCopyIntoPlay)
            && let Some(copy) = card.copied_card.as_mut()
            && copy.generation == generation
        {
            copy.generation += 1;
        }
        card.entry_generation += 1;
        card.acquired_traits = None;
        card.alwyn_ability = None;
        card.group_suppressions = None;
        if species {
            card.effect_counters = None;
        }
        card.consultant_deployment = None;
        card.retained_deck_entry = None;
        card.aftermath_influence_amount = None;
        card.global_draw_uses = None;
        card.event_mode = None;
        card.source_chaos_discount = None;
        card.sponsorship_location_use = None;
        card.sponsored_irrevocable = None;
        card.normal_damage = 0;
        card.last_normal_damage_turn = None;
        card.last_damage_turn = None;
        card.medical_selection = None;
        card.medical_treatment = None;
        card.peace_tension_choice = None;
        card.table_draw_loss_turn = None;
        card.normal_damage_taken = None;
        card.neutralization_blanking = None;
        card.severe_damage = 0;
        card.ignore_normal_damage_until_eot = Some(false);
        card.sponsorship_host_id = None;
        card.sponsorship_host_generation = None;
        card.purged_attached_marks = Some(purged_attached);
        card.temporary_mark_grants = Some(Vec::new());
        card.contextual_mark_grants = Some(Vec::new());
        card.purged_printed_marks = Some(purged_printed);
        card.text_suppressions = Some(Vec::new());
        card.continuous = Vec::new();
        card.ability_conversions = None;
        card.participation_guards = None;
        card.loyalty_race = None;
        card.printed_delta = printed_delta;
        card.zeroed = false;
        card.last_entry_method = Some(match method {
            EntryMethod::Sponsor { .. } => CardInstanceLastEntryMethod::Sponsor,
            EntryMethod::Replace { .. } => CardInstanceLastEntryMethod::Replace,
            EntryMethod::PutIntoPlay | EntryMethod::PutNamedIntoPlay | EntryMethod::PutCopyIntoPlay => CardInstanceLastEntryMethod::PutIntoPlay,
            EntryMethod::Consultants => CardInstanceLastEntryMethod::Consultants,
            EntryMethod::ReturnToPlay | EntryMethod::ReturnReplacementOnly => CardInstanceLastEntryMethod::ReturnToPlay,
        });
        Ok(())
    }

    /// Everything after the reset: the type's own entry steps, uniqueness and the card's own
    /// sponsorship effects.
    fn entry_effects(
        &mut self,
        id: &str,
        controller: &str,
        sponsoring: &str,
        definition: &CardDefinition,
        b: Option<&crate::model::Behavior>,
        method: EntryMethod<'_>,
    ) -> EngineResult<()> {
        let sponsored = method.sponsored();
        let sponsor_id = match method {
            EntryMethod::Sponsor { sponsor_id } => sponsor_id,
            EntryMethod::Replace { .. } | EntryMethod::PutIntoPlay | EntryMethod::PutNamedIntoPlay | EntryMethod::Consultants | EntryMethod::PutCopyIntoPlay | EntryMethod::ReturnToPlay | EntryMethod::ReturnReplacementOnly => None,
        };
        let primary = definition.primary_type;
        let character = b.and_then(|b| b.character.as_ref());
        let enhancement = b.and_then(|b| b.enhancement.as_ref());
        let location = b.and_then(|b| b.location.as_ref());
        let group = b.and_then(|b| b.group.as_ref());
        if primary == CardType::Agenda {
            self.agenda_round_enter(id)?;
            self.agenda_victory_entry(id)?;
        }
        self.entry_marks_gained(controller, definition, b)?;
        self.search_reaction_card_played(sponsoring, id, false)?;
        if enhancement.and_then(|e| js_name(&e.mage_policy)).as_deref() == Some("take-over") {
            let members: Vec<String> = controlled(&self.state.instances, controller)
                .filter(|member| member.zone == ZoneName::InnerCircle)
                .map(|member| member.id.clone())
                .collect();
            for member in members {
                if self.take_over_blocks(&member)? {
                    self.move_zone(&member, ZoneName::Support)?;
                }
            }
        }
        let card = self.instance_mut(id)?;
        card.fleet_mode = None;
        card.construction_tokens = None;
        if sponsored
            && b.and_then(|b| b.fleet.as_ref())
                .is_some_and(|f| yes(f.sponsor_mode_choice))
        {
            self.prompt_fleet_mode(id, controller)?;
        }
        let turn = self.state.turn;
        let card = self.instance_mut(id)?;
        card.sponsored_at_turn = sponsored.then_some(turn);
        card.sponsored_by_seat = sponsored.then(|| sponsoring.to_owned());
        card.chosen_effect_race = None;
        card.chosen_attack_target_label = None;
        if primary == CardType::Location {
            card.suppressed = false;
            card.suppressed_until_turn = None;
            card.captured_from_seat = None;
            card.capture_method = None;
            card.suppression_cleared_until_eot = false;
            if location.is_some_and(|l| yes(l.uncontrolled)) {
                card.uncontrolled_global = Some(true);
            }
            if let Some(mark) = location.and_then(|l| l.on_entry_ambassador_mark)
                && self
                    .ambassador_card(faction(&self.state, controller)?)
                    .is_some()
            {
                let op = literal(json!({
                    "op": "addMark",
                    "mark": mark,
                    "amount": 1,
                    "toActorAmbassador": true,
                }))?;
                self.apply_ops(controller, id, &[op], &[])?;
            }
            if let Some(replaced) = location.and_then(|l| l.replace_named_location.as_ref()) {
                let mut departing = Vec::new();
                for other in self.state.instances.values() {
                    if other.id != id && self.in_play(other) {
                        let definition = self.def(other)?;
                        if definition.name == replaced.name {
                            departing.push((other.id.clone(), other.controller_seat.clone(), definition.identity_key.clone()));
                        }
                    }
                }
                for (other, actor, identity) in departing {
                    if replaced.discard_controller_hand {
                        let hand: Vec<_> = self.hand(&actor)?.into_iter().filter(|held| held.id != id)
                            .map(|held| held.id.clone()).collect();
                        self.with_discard_batch(|engine| {
                            for held in &hand {
                                engine.remove_instance(held, ZoneName::Discard)?;
                            }
                            Ok(())
                        })?;
                    }
                    self.remove_instance(&other, ZoneName::Discard)?;
                    if replaced.ban_reentry && !self.state.banned_identity_keys.contains(&identity) {
                        self.state.banned_identity_keys.push(identity);
                    }
                }
            }
        }
        let name = definition.name.to_lowercase();
        if !self
            .state
            .ever_entered_names
            .iter()
            .any(|entered| entered.to_lowercase() == name)
        {
            self.state.ever_entered_names.push(definition.name.clone());
        }
        if js_name(&definition.identity_class).as_deref() == Some("unique") {
            self.consume_unique(id)?;
        }
        self.issue_entry_character_marks(id, definition)?;
        let race = faction(&self.state, controller)?.race.clone();
        if location.is_some_and(|l| yes(l.multiple_homeworld)) {
            self.instance_mut(id)?.racial_homeworld_race = Some(race.clone());
        }
        if location.is_some_and(|l| yes(l.loyalty_to_controller_on_entry)) {
            self.instance_mut(id)?.loyalty_race = Some(race.clone());
        }
        let remove_named_on_entry = self
            .behavior(self.instance(id)?)?
            .and_then(|behavior| behavior.character.as_ref()?.remove_named_on_entry.clone());
        if sponsored
            && character.is_some_and(|c| yes(c.on_sponsored_loyalty_to_controller))
            && definition.printed_race.as_deref() != Some("Drakh")
        {
            self.instance_mut(id)?.loyalty_race = Some(race.clone());
        }
        if character.and_then(|c| js_name(&c.on_put_into_play)).as_deref()
            == Some("choose-keep-ability")
        {
            self.prompt_keep_ability(id, controller)?;
        }
        self.continuity_entry(id)?;
        if let Some(marks) = enhancement.and_then(|e| e.permanent_host_marks_on_entry.as_ref()) {
            self.grant_entry_host_marks(id, controller, marks)?;
        }
        if sponsored
            && b.and_then(|b| js_name(&b.final_event_copy_kind)).as_deref() == Some("premonition")
        {
            self.initialize_premonition(controller, id)?;
        }
        if sponsored
            && let Some(ops) = enhancement.and_then(|e| e.on_sponsored.as_ref())
            && !ops.is_empty()
        {
            self.apply_ops(controller, id, ops, &[])?;
        }
        if sponsored && enhancement.is_some_and(|effect| yes(effect.something_in_air))
        {
            let generation = self.instance(id)?.entry_generation;
            if let Some(partner) = self.instance_mut(id)?.designated_player.as_mut() {
                partner.generation = generation;
                self.reconcile_air_tensions()?;
            }
        }
        if sponsored && enhancement.is_some_and(|e| yes(e.presidential_coup)) {
            self.state.presidential_coup_played = Some(true);
            let mut luis = Vec::new();
            for card in self.state.instances.values() {
                if self.in_play(card) && self.def(card)?.name == "Luis Santiago" {
                    luis.push(card.id.clone());
                }
            }
            self.with_discard_batch(|engine| {
                for card in &luis {
                    engine.remove_instance(card, ZoneName::Discard)?;
                }
                Ok(())
            })?;
            let op = literal(json!({ "op": "adjustUnrest", "race": "Human", "amount": 1 }))?;
            self.apply_ops(controller, id, &[op], &[])?;
        }
        if sponsored
            && let Some(ops) = group.and_then(|g| g.on_sponsored.as_ref())
            && !ops.is_empty()
        {
            self.apply_ops(controller, id, ops, &[])?;
        }
        if character.is_some_and(|character| yes(character.ambassador_sponsor_promotion))
            && sponsor_id.is_some()
            && sponsor_id == faction(&self.state, controller)?.ambassador_instance_id.as_deref()
        {
            let card = self.instance(id)?;
            if !self.host_text_blanked(card)? && card.zone == ZoneName::Support
                && !self.host_has_aftermath_flag(card, super::sponsor_sources::AftermathFlag::HostCannotPromote)?
            {
                let op = literal(json!({"op":"promoteReversibly"}))?;
                self.apply_ops(controller, id, &[op], &[id.to_owned()])?;
            }
        }
        // A replacement completes its entry after its transfers.
        if !matches!(method, EntryMethod::Replace { .. }) {
            self.complete_character_entry(id, controller, b)?;
        }
        if sponsored && primary == CardType::Character {
            self.sponsored_race_losses(id)?;
        }
        if let Some(names) = character.and_then(|character| character.discard_named_and_ban_on_entry.as_ref()) {
            let names: Vec<_> = names.iter().map(|name| name.to_lowercase()).collect();
            for definition in self.content.definitions() {
                if names.contains(&definition.name.to_lowercase())
                    && !self.state.banned_identity_keys.contains(&definition.identity_key)
                {
                    self.state.banned_identity_keys.push(definition.identity_key.clone());
                }
            }
            for prior_id in self.instance_ids() {
                let prior = self.instance(&prior_id)?;
                if prior.id != id && self.in_play(prior)
                    && names.contains(&self.def(prior)?.name.to_lowercase())
                {
                    self.remove_instance(&prior_id, ZoneName::Discard)?;
                }
            }
        }
        if let Some(names) = remove_named_on_entry {
            let names: Vec<_> = names.iter().map(|name| name.to_lowercase()).collect();
            for definition in self.content.definitions() {
                if !names.contains(&definition.name.to_lowercase()) {
                    continue;
                }
                if !self.state.banned_identity_keys.contains(&definition.identity_key) {
                    self.state.banned_identity_keys.push(definition.identity_key.clone());
                }
                if let Some(personality) = definition.personality_key.as_ref()
                    && !personality.is_empty()
                    && !self.state.removed_personalities.contains(personality)
                {
                    self.state.removed_personalities.push(personality.clone());
                }
            }
            let prior_ids: Vec<_> = self.state.instances.keys().cloned().collect();
            for prior_id in prior_ids {
                let prior = self.instance(&prior_id)?;
                if prior.id != id
                    && self.in_play(prior)
                    && names.contains(&self.def(prior)?.name.to_lowercase())
                {
                    self.remove_instance(&prior_id, ZoneName::Removed)?;
                }
            }
        }
        if sponsored
            && let Some(filter) = character.and_then(|c| c.on_sponsor_drakh_search.as_ref())
            && !self.host_text_blanked(self.instance(id)?)?
        {
            let request = literal(json!({"actor": controller, "sourceId": id, "filter": filter}))?;
            self.state.character_searches.get_or_insert_default().push(request);
        }
        if sponsored
            && let Some(character) = character
            && let Some(ops) = character.on_sponsored.as_ref()
            && !ops.is_empty()
        {
            let needed = character
                .on_sponsored_require_controller_race
                .as_deref()
                .filter(|race| !race.is_empty());
            if needed.is_none_or(|needed| faction(&self.state, controller).is_ok_and(|seat| seat.race == needed)) {
                self.apply_ops(controller, id, ops, &[])?;
            }
        }
        if sponsored && character.and_then(|c| js_name(&c.leaders_world_character)).as_deref() == Some("kosh") {
            for prior in self.instance_ids() {
                let card = self.instance(&prior)?;
                if prior != id && self.in_play(card) && self.def(card)?.name == "Kosh Naranek" {
                    self.remove_instance(&prior, ZoneName::Discard)?;
                }
            }
            for definition in self.content.definitions() {
                if definition.name == "Kosh Naranek" && !self.state.banned_identity_keys.contains(&definition.identity_key) {
                    self.state.banned_identity_keys.push(definition.identity_key.clone());
                }
            }
        }
        if sponsored {
            self.sponsored_entry_reactions(id, sponsoring)?;
        }
        if group.is_some_and(|g| yes(g.choose_effect_race_on_entry)) {
            let options: Vec<Value> = self
                .effect_race_choices()
                .into_iter()
                .map(|race| json!({ "id": race, "label": race }))
                .collect();
            let partial = json!({
                "chooserSeat": controller,
                "kind": "list",
                "optional": false,
                "visibility": "public",
                "prompt": "Choose the race this group affects.",
                "publicPrompt": format!("{} is choosing a race.", self.name(controller)),
                "options": options,
                "min": 1,
                "max": 1,
            });
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), Value::from("group-effect-race"));
            resume.insert("sourceId".to_owned(), Value::from(id));
            resume.insert("generation".to_owned(), json!(self.instance(id)?.entry_generation));
            resume.insert("sponsored".to_owned(), Value::Bool(sponsored));
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
        }
        self.discard_overworked_on_assistant_entry(id)?;
        if enhancement.is_some_and(|e| e.direct_sponsor_rating_bonus.is_some()) {
            self.reconcile_direct_rating()?;
        }
        Ok(())
    }

    // ts: Engine.effectRaceChoices
    /// The printed races of the catalog except Neutral, deduplicated and sorted.
    pub(crate) fn effect_race_choices(&self) -> Vec<String> {
        let mut races: Vec<String> = Vec::new();
        for definition in self.content.definitions() {
            if let Some(race) = definition.printed_race.as_deref()
                && !race.is_empty()
                && race != "Neutral"
                && !races.iter().any(|known| known == race)
            {
                races.push(race.to_owned());
            }
        }
        races.sort_by(|a, b| js::compare_utf16(a, b));
        races
    }

    // ts: Engine.resolveOptionNative, flow group-effect-race
    pub(crate) fn finish_group_effect_race(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let valid = self.state.instances.get(&source_id).is_some_and(|source| {
            Some(source.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
                && source.controller_seat == actor
                && self.in_play(source)
        }) && self.effect_race_choices().iter().any(|race| race == option);
        if !valid {
            return rejected("That group entry changed.");
        }
        self.instance_mut(&source_id)?.chosen_effect_race = Some(option.to_owned());
        if super::zones::js_truthy(pending.resume.get("sponsored")) {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }

    /// The probe `agendaRoundEnter`: the agenda face up.
    pub(crate) fn probe_agenda_round_enter(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance_mut(id)?;
        card.face_down = false;
        card.agenda_round_data = None;
        self.agenda_round_enter(id)
    }

    // ts: Engine.agendaRoundEnter
    pub(crate) fn agenda_round_enter(&mut self, id: &str) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("enterPlay: the card"))?;
        let policy = self
            .behavior(card)?
            .and_then(|b| b.agenda.as_ref().and_then(|a| a.agenda_round_policy));
        let Some(policy) = policy.filter(|_| !card.face_down) else {
            return Ok(());
        };
        let generation = card.entry_generation;
        let controller = card.controller_seat.clone();
        if card.agenda_round_data.as_ref().is_none_or(|data| data.generation != generation) {
            self.instance_mut(id)?.agenda_round_data = Some(literal(json!({ "generation": generation }))?);
        }
        match policy {
            AgendaBehaviorAgendaRoundPolicy::Chosen => {
                let named = self.instance(id)?.agenda_round_data.as_ref()
                    .is_some_and(|data| js::truthy_str(data.species.as_deref()));
                if !named {
                    let options = self.non_aligned_species().into_iter()
                        .map(|name| json!({"id": name, "label": name})).collect();
                    let species = self.continuity_rule_decision(
                        &controller, id, "chosen-species", vec![json!(generation)], options, false,
                    )?;
                    if let Some(data) = self.instance_mut(id)?.agenda_round_data.as_mut() {
                        data.species = species;
                    }
                }
            }
            AgendaBehaviorAgendaRoundPolicy::Forging => self.agenda_round_forging_threshold(id)?,
            AgendaBehaviorAgendaRoundPolicy::Mobilization
            | AgendaBehaviorAgendaRoundPolicy::Seeds
            | AgendaBehaviorAgendaRoundPolicy::Seizing => {}
        }
        Ok(())
    }

    /// `aidMarkGained` for the printed marks of an entering card.
    fn entry_marks_gained(
        &mut self,
        controller: &str,
        definition: &CardDefinition,
        b: Option<&crate::model::Behavior>,
    ) -> EngineResult<()> {
        if matches!(
            definition.primary_type,
            CardType::Character | CardType::Fleet | CardType::Location
        ) && !b.is_some_and(|b| yes(b.symbolic_marks))
        {
            for mark in [MarkName::Doom, MarkName::Shadow, MarkName::Vorlon] {
                self.aid_mark_gained(controller, mark, definition.printed_marks.get(mark).unwrap_or(0))?;
            }
        }
        Ok(())
    }

    fn prompt_fleet_mode(&mut self, id: &str, controller: &str) -> EngineResult<()> {
        let generation = self.instance_mut(id)?.entry_generation;
        let partial = json!({
            "chooserSeat": controller,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the ability for this sponsored fleet.",
            "publicPrompt": format!("{} is choosing a fleet ability.", self.name(controller)),
            "options": [
                { "id": "pre-attack", "label": "Before attacks: 1 damage" },
                { "id": "leadership", "label": "Leaders: +2 Leadership" },
                { "id": "opposition", "label": "Opposing you: +4 at resolution" },
            ],
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("fleet-mode"));
        resume.insert("instanceId".to_owned(), Value::from(id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("openResponses".to_owned(), Value::Bool(false));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the fleet-mode flow
    pub(super) fn finish_fleet_mode(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let id = resume.get("instanceId").and_then(Value::as_str).unwrap_or_default();
        let mode = match option {
            "pre-attack" => Some(CardInstanceFleetMode::PreAttack),
            "leadership" => Some(CardInstanceFleetMode::Leadership),
            "opposition" => Some(CardInstanceFleetMode::Opposition),
            _ => None,
        };
        let mut name = None;
        if let Some(card) = self.state.instances.get(id)
            && self.in_play(card)
            && card.controller_seat == actor
            && resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
            && self.behavior(card)?.is_some_and(|b| b.fleet.as_ref().is_some_and(|fleet| yes(fleet.sponsor_mode_choice)))
        {
            name = Some(self.def(card)?.name.clone());
        }
        let (Some(name), Some(mode)) = (name, mode) else {
            return Err(EngineError::Rejected("That sponsored fleet entry changed.".to_owned()));
        };
        self.instance_mut(id)?.fleet_mode = Some(mode);
        self.log("public", &format!("{name} selects {option}."), None)?;
        if js::truthy_str(resume.get("armsRaceOrigin").and_then(Value::as_str)) {
            return self.resume_arms_race_response(resume);
        }
        if resume.get("openResponses").and_then(Value::as_bool) == Some(true) {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }

    fn prompt_keep_ability(&mut self, id: &str, controller: &str) -> EngineResult<()> {
        let partial = json!({
            "chooserSeat": controller,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Name one ability for Tualakh Vit'lokh. Others become zero.",
            "publicPrompt": format!("{} is naming an ability.", self.name(controller)),
            "options": [
                { "id": "diplomacy", "label": "Diplomacy" },
                { "id": "intrigue", "label": "Intrigue" },
                { "id": "leadership", "label": "Leadership" },
            ],
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("tualakh-ability"));
        resume.insert("instanceId".to_owned(), Value::from(id));
        resume.insert("openResponses".to_owned(), Value::Bool(false));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.issueEntryCharacterMarks
    /// A group that marks entering characters, and the conflicts' participation marks.
    pub(super) fn issue_entry_character_marks(&mut self, entered: &str, definition: &CardDefinition) -> EngineResult<()> {
        let ids = self.instance_ids();
        for source_id in &ids {
            let source = self.instance(source_id)?;
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            let Some(spec) = self.behavior(source)?.and_then(|behavior| {
                behavior.group.as_ref().and_then(|group| group.entry_character_marks.clone())
            }) else { continue; };
            let amount = safe_integer(spec.amount.0, "an entry mark amount")?;
            if amount <= 0 {
                return rejected("A mark grant requires a positive integer amount.");
            }
            let generation = source.entry_generation;
            let recipients: &[String] = if source_id == entered { &ids } else {
                // A new active source visits the board; an existing source visits the entrant.
                &[]
            };
            for recipient in recipients.iter().map(String::as_str)
                .chain((source_id != entered).then_some(entered))
            {
                let host = self.instance(recipient)?;
                if !self.in_play(host) || self.def(host)?.primary_type != CardType::Character
                    || !self.loyal_to(host, Some(&spec.race))? || !self.mark_gain_allowed(host, spec.mark)?
                {
                    continue;
                }
                let host_generation = host.entry_generation;
                let id = format!("entry-mark:{source_id}:{generation}:{recipient}:{host_generation}");
                let grants = self.instance_mut(recipient)?.contextual_mark_grants.get_or_insert_default();
                if grants.iter().any(|grant| grant.id == id && grant.recipient_generation == host_generation) {
                    continue;
                }
                let index = grants.len();
                grants.push(literal(json!({
                    "id":id, "mark":spec.mark, "amount":amount,
                    "source":{"id":source_id,"generation":generation},
                    "recipientGeneration":host_generation, "purged":0, "gainPending":true,
                }))?);
                self.observe_contextual_mark_gain(recipient, index)?;
            }
        }
        if definition.primary_type != CardType::Character {
            return Ok(());
        }
        let grants: Vec<_> = self.state.conflicts.iter()
            .flat_map(|conflict| conflict.participation_mark_grants.iter().flatten()
                .map(|grant| (conflict.id.clone(), grant.clone())))
            .collect();
        for (conflict, grant) in grants {
            if self.mark_gain_allowed(self.instance(entered)?, grant.mark)? {
                self.add_attack_mark(entered, json!({
                    "id": grant.id, "mark": grant.mark, "amount": grant.amount, "participatingIn": conflict,
                }))?;
            }
        }
        Ok(())
    }

    // ts: Engine.completeCharacterEntry
    pub(crate) fn complete_character_entry(
        &mut self,
        id: &str,
        actor: &str,
        b: Option<&crate::model::Behavior>,
    ) -> EngineResult<()> {
        let Some(character) = b.and_then(|b| b.character.as_ref()) else {
            return Ok(());
        };
        let card = self.instance_mut(id)?;
        let generation = card.entry_generation;
        if character.entry_purge_faction_mark.is_some() {
            card.effect_counters
                .get_or_insert_default()
                .insert("factionMarkTreatmentPending".to_owned(), generation)?;
        }
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("enterPlay: the card"))?;
        if self.host_text_blanked(card)? {
            return Ok(());
        }
        if yes(character.promote_on_entry)
            && card.zone == ZoneName::Support
            && !self.alien_promotion_blocked(card)?
            && character.cannot_promote != Some(true)
            && !self.host_has_aftermath_flag(card, super::sponsor_sources::AftermathFlag::HostCannotPromote)?
        {
            self.move_zone(id, ZoneName::InnerCircle)?;
        }
        if yes(character.entry_destiny_transfer) {
            let transfer = literal(json!({
                "actor": actor,
                "sourceId": id,
                "generation": generation,
            }))?;
            self.state
                .zathras_entry_transfers
                .get_or_insert_default()
                .push(transfer);
        }
        if let Some(mark) = character.purge_mark_on_entry {
            let purge = literal(json!({
                "actor": actor,
                "sourceId": id,
                "generation": generation,
                "mark": mark,
            }))?;
            self.state
                .entry_mark_purges
                .get_or_insert_default()
                .push(purge);
        }
        Ok(())
    }

    // ts: Engine.enterPlay, `permanentHostMarksOnEntry`
    fn grant_entry_host_marks(
        &mut self, id: &str, controller: &str, marks: &crate::model::PublicCardMarks,
    ) -> EngineResult<()> {
        let card = self.instance_mut(id)?;
        let generation = card.entry_generation;
        let Some(host) = card.attached_to.clone().filter(|host| !host.is_empty()) else {
            return Ok(());
        };
        let counters = card.effect_counters.get_or_insert_default();
        if counters.get("hostMarksEntry") == Some(&generation) {
            return Ok(());
        }
        counters.insert("hostMarksEntry".to_owned(), generation)?;
        for (mark, amount) in [
            ("conspiracy", marks.conspiracy), ("destiny", marks.destiny), ("doom", marks.doom),
            ("strife", marks.strife), ("shadow", marks.shadow), ("vorlon", marks.vorlon),
        ] {
            if let Some(amount) = amount.filter(|amount| *amount != 0) {
                let op = literal(json!({"op": "addMark", "mark": mark, "amount": amount}))?;
                self.apply_ops(controller, id, &[op], std::slice::from_ref(&host))?;
            }
        }
        Ok(())
    }

    // ts: Engine.enterPlay, `lossPerSponsoredRace`: a source that weakens itself when a race is sponsored
    fn sponsored_race_losses(&mut self, id: &str) -> EngineResult<()> {
        let recording = std::mem::replace(&mut self.context.recording_event_effects, false);
        let result = self.apply_sponsored_race_losses(id);
        self.context.recording_event_effects = recording;
        result
    }

    fn apply_sponsored_race_losses(&mut self, id: &str) -> EngineResult<()> {
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            let Some(loss) = self.behavior(source)?
                .and_then(|behavior| behavior.character.as_ref()?.loss_per_sponsored_race.clone())
            else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !self.loyal_to(self.instance(id)?, Some(&loss.race))?
            {
                continue;
            }
            let controller = source.controller_seat.clone();
            let op = literal(json!({
                "op": "continuousAbility", "ability": loss.ability, "amount": crate::model::JsNumber(-loss.amount.0), "until": "permanent",
            }))?;
            self.apply_ops(&controller, &source_id, &[op], std::slice::from_ref(&source_id))?;
        }
        Ok(())
    }

    // ts: Engine.applySponsoredAbilityRules, Engine.otherLoyalCardSponsored and the Psi Corps
    // income
    fn sponsored_entry_reactions(&mut self, id: &str, sponsoring: &str) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("enterPlay: the card"))?;
        let definition = self.def(card)?.into_owned();
        if matches!(definition.primary_type, CardType::Character | CardType::Fleet) {
            self.apply_sponsored_ability_rules(id, &definition)?;
        }
        self.other_loyal_card_sponsored(sponsoring, id)?;
        let card = self.instance(id)?;
        // ts: enterPlay queues each agenda that pays income when a Psi Corps card is sponsored.
        let mut income = Vec::new();
        if self.instance_psi_corps(card)? {
            let rating = self.reader().effective_influence_rating(faction(&self.state, sponsoring)?)?;
            for source in controlled(&self.state.instances, sponsoring) {
                if source.zone != ZoneName::Agenda
                    || source.id == id
                    || source.face_down
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                let limit = self
                    .behavior(source)?
                    .and_then(|b| b.agenda.as_ref().and_then(|a| a.sponsor_corps_income_below));
                if limit.is_some_and(|limit| rating < limit.0) {
                    income.push(crate::model::CorpsSponsorIncome {
                        source_id: source.id.clone(),
                        generation: source.entry_generation,
                        actor: sponsoring.to_owned(),
                        card_id: id.to_owned(),
                        card_generation: card.entry_generation,
                    });
                }
            }
        }
        if !income.is_empty() {
            self.state.corps_sponsor_income.get_or_insert_with(Vec::new).extend(income);
        }
        Ok(())
    }

    // ts: Engine.applySponsoredAbilityRules, for a character or fleet
    /// Each active halve-sponsored-abilities rule records the card's halved abilities once per
    /// entry; the card is then checked for neutralization.
    pub(super) fn apply_sponsored_ability_rules(&mut self, id: &str, definition: &CardDefinition) -> EngineResult<()> {
        let card = self.instance(id)?;
        let generation = card.entry_generation;
        let turn = self.state.turn;
        let rules: Vec<usize> = self.state.turn_rules.iter().flatten().enumerate()
            .filter(|(_, effect)| effect.kind == TurnRuleKind::HalveSponsoredAbilities
                && super::helpers::action_active(&self.state, effect.card_action_id.as_deref())
                && effect.start_turn <= turn
                && effect.end_turn >= turn)
            .map(|(index, _)| index)
            .collect();
        for index in rules {
            let recorded = self.state.turn_rules.iter().flatten().nth(index)
                .is_some_and(|rule| rule.sponsored_ability_reductions.iter().flatten()
                    .any(|receipt| receipt.id == id && receipt.generation == generation));
            if recorded {
                continue;
            }
            // Read again for each rule: the next rule halves what the previous one left.
            let mut amounts = crate::model::PublicCardAbilities {
                diplomacy: None, intrigue: None, military: None, psi: None, leadership: None,
            };
            let card = self.instance(id)?;
            for ability in super::participation::ABILITIES {
                let current = self.reader().current_ability(card, definition, ability)?;
                let halved = safe_integer(-js::floor(current / 2.0), "a halved sponsored ability")?;
                match ability {
                    crate::model::AbilityName::Diplomacy => amounts.diplomacy = Some(halved),
                    crate::model::AbilityName::Intrigue => amounts.intrigue = Some(halved),
                    crate::model::AbilityName::Military => amounts.military = Some(halved),
                    crate::model::AbilityName::Psi => amounts.psi = Some(halved),
                    crate::model::AbilityName::Leadership => amounts.leadership = Some(halved),
                }
            }
            let rule = self.state.turn_rules.iter_mut().flatten().nth(index)
                .ok_or(EngineError::Invariant("a halve-sponsored-abilities rule"))?;
            rule.sponsored_ability_reductions.get_or_insert_with(Vec::new).push(
                crate::model::TurnRuleEffectSponsoredAbilityReductions {
                    id: id.to_owned(),
                    generation,
                    amounts,
                },
            );
        }
        self.check_neutralization(id)
    }

    pub(crate) fn other_loyal_card_sponsored(&mut self, sponsoring: &str, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let primary = self.def(card)?.primary_type;
        let ranked = matches!(primary, CardType::Character | CardType::Fleet);
        let mut air = Vec::new();
        if ranked || primary == CardType::Location {
            for source in self.state.instances.values() {
                let Some(partner) = source.designated_player.as_ref().filter(|partner| {
                    partner.generation == source.entry_generation
                }) else { continue; };
                if !self.in_play(source) || self.host_text_blanked(source)?
                    || !self.behavior(source)?.is_some_and(|behavior| {
                        behavior.enhancement.as_ref().is_some_and(|effect| yes(effect.something_in_air))
                    })
                {
                    continue;
                }
                let recipient = if sponsoring == source.controller_seat { &partner.seat_id }
                    else if sponsoring == partner.seat_id { &source.controller_seat }
                    else { continue; };
                air.push(crate::model::AirRestorationOffers {
                    source_id: source.id.clone(),
                    generation: crate::model::JsNumber(source.entry_generation as f64),
                    recipient: recipient.clone(),
                    turn: crate::model::JsNumber(self.state.turn as f64),
                });
            }
        }
        let mut chaos: Vec<(String, i64)> = Vec::new();
        if ranked && self.loyal_to(card, Some(&faction(&self.state, sponsoring)?.race))? {
            for source in self.state.instances.values() {
                let Some(amount) = self
                    .behavior(source)?
                    .and_then(|b| {
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.chaos_on_other_loyal_sponsor)
                    })
                    .filter(|amount| js::truthy_number(amount.0))
                else {
                    continue;
                };
                if self.in_play(source)
                    && !source.face_down
                    && !self.host_text_blanked(source)?
                    && !self
                        .faction_enhancement_targets(source)?
                        .iter()
                        .any(|target| target == sponsoring)
                {
                    let amount = amount.to_safe_integer().ok_or_else(|| {
                        EngineError::Unrepresentable(format!("a Chaos amount {}", amount.0))
                    })?;
                    chaos.push((source.id.clone(), amount));
                }
            }
        }
        if !air.is_empty() {
            self.state.air_restoration_offers.get_or_insert_default().extend(air);
        }
        for (source, amount) in chaos {
            self.instance_mut(&source)?.chaos += amount;
        }
        Ok(())
    }

    // ts: Engine.discardOverworkedOnAssistantEntry
    fn discard_overworked_on_assistant_entry(&mut self, id: &str) -> EngineResult<()> {
        if self.def(self.instance(id)?)?.primary_type != CardType::Character {
            return Ok(());
        }
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            let Some(host) = source.attached_to.as_deref()
                .filter(|host| self.state.instances.contains_key(*host)) else { continue; };
            if !self.in_play(source) || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|effect| yes(effect.discard_on_assistant_entry))
                })
            {
                continue;
            }
            let mut discard = false;
            for seat in &self.state.factions {
                if seat.ambassador_instance_id.as_deref() == Some(host)
                    && self.assistant_for(seat, self.instance(id)?)?
                {
                    discard = true;
                    break;
                }
            }
            if discard {
                self.remove_instance(&source_id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }
}

impl Engine {
    // ts: Engine.searchReactionCardPlayed
    /// A face-down Signs and Portents may be revealed when a card picturing a Shadow mark is played
    /// or enters; its controller then searches for up to three Vorlon-mark cards of different types.
    pub(crate) fn search_reaction_card_played(
        &mut self,
        actor: &str,
        played_id: &str,
        public_play: bool,
    ) -> EngineResult<()> {
        let played = self.instance(played_id)?;
        if self.def(played)?.printed_marks.get(MarkName::Shadow).unwrap_or(0) <= 0 {
            return Ok(());
        }
        let (played_down, generation) = (played.face_down, played.entry_generation);
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.continuity_kind(card)? == Some(crate::model::ContinuityCardPolicy::Signs)
                && card.face_down
                && self.in_play(card)
                && !self.host_text_blanked(card)?
            {
                sources.push(card.id.clone());
            }
        }
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let seat = source.controller_seat.clone();
            let host = self.contingency_host_live(source).is_some();
            if !public_play && played_down && seat != actor {
                continue;
            }
            if !host || self.state.search_signs_uses.iter().flatten().any(|used| *used == seat) {
                continue;
            }
            let turn = self.state.turn;
            let answer = self.continuity_rule_decision(
                &seat,
                &source_id,
                "signs-reveal",
                vec![json!(played_id), json!(generation), json!(turn)],
                vec![
                    json!({"id": "decline", "label": "Do not reveal Signs and Portents"}),
                    json!({"id": "reveal", "label": "Reveal Signs and Portents"}),
                ],
                false,
            )?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            self.state.search_signs_uses.get_or_insert_default().push(seat.clone());
            self.agenda_round_reveal(&source_id, &seat)?;
            self.instance_mut(&source_id)?.face_down = false;
            self.remove_instance(&source_id, ZoneName::Discard)?;
            let mut chosen: Vec<String> = Vec::new();
            let mut types = Vec::new();
            for n in 0..3 {
                let mut cards = Vec::new();
                for id in self.deck(&seat) {
                    let card = self.instance(&id)?;
                    let definition = self.def(card)?;
                    let eligible = definition.printed_marks.get(MarkName::Vorlon).unwrap_or(0) > 0
                        || self.definition_played_mark(Some(&definition), MarkName::Vorlon)?;
                    if eligible && !types.contains(&definition.primary_type) {
                        cards.push((id.clone(), definition.name.clone(), definition.primary_type));
                    }
                }
                if cards.is_empty() {
                    break;
                }
                let mut options = vec![json!({"id": "done", "label": "Finish searching"})];
                options.extend(cards.iter().map(|(id, name, _)| json!({"id": id, "label": name})));
                let picked = self.continuity_rule_decision(
                    &seat,
                    &source_id,
                    "signs-search",
                    vec![json!(played_id), json!(generation), json!(n), json!(chosen)],
                    options,
                    true,
                )?;
                let Some(id) = picked.filter(|id| id != "done") else {
                    break;
                };
                let Some((_, _, primary)) = cards.iter().find(|(card, _, _)| *card == id) else {
                    return rejected(
                        "Choose a different primary card type picturing or requiring Vorlon Marks.",
                    );
                };
                types.push(*primary);
                chosen.push(id);
            }
            let ids: Vec<&str> = chosen.iter().map(String::as_str).collect();
            self.finish_search(&seat, &ids)?;
        }
        Ok(())
    }
}
