//! Whether an enhancement may attach to a card (`Engine.enhancementAttachmentLegal` and
//! `Engine.enhancementHostLegal`, gameplay spine milestone 24).

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    participation::ABILITIES,
    sponsor_costs::js_name,
};
use crate::model::{
    CardInstance, CardType, ContinuityCardPolicy, EffectOp, EnhancementBehavior, FactionState, MarkName, PublicCardMarks,
    ZoneName, js,
};

const MARKS: [MarkName; 6] = [
    MarkName::Destiny,
    MarkName::Conspiracy,
    MarkName::Strife,
    MarkName::Shadow,
    MarkName::Vorlon,
    MarkName::Doom,
];

fn flag(value: Option<bool>) -> bool {
    value == Some(true)
}

fn word(text: &str, word: &str) -> bool {
    js::contains_word_ignore_ascii_case(text, word)
}

impl Engine {
    // ts: Engine.enhancementAttachmentLegal
    pub(crate) fn enhancement_attachment_legal(
        &self,
        source: &CardInstance,
        host: &CardInstance,
    ) -> EngineResult<bool> {
        let continuity = self.continuity_kind(source)?;
        if continuity == Some(ContinuityCardPolicy::IsaPresident)
            && !self.active_isa_members().contains(&host.controller_seat)
        {
            return Ok(false);
        }
        if continuity == Some(ContinuityCardPolicy::Cyborg)
            && (js_name(&self.def(host)?.identity_class).as_deref() == Some("unique")
                || host.zone != ZoneName::Support
                || host.controller_seat != source.controller_seat)
        {
            return Ok(false);
        }
        if continuity == Some(ContinuityCardPolicy::Incarnate) {
            let name = self.def(host)?.name.to_lowercase();
            if !["ivanova", "vir", "lennier"]
                .iter()
                .any(|wanted| word(&name, wanted))
                && !name.contains("na'toth")
            {
                return Ok(false);
            }
        }
        let behavior = self.behavior(source)?;
        let Some(effect) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) else {
            return Ok(false);
        };
        if js_name(&effect.combat_search_policy).as_deref() == Some("main-gun") {
            let definition = self.def(host)?;
            if definition.primary_type != CardType::Fleet
                || definition.name != "Excalibur"
                    && !self.effective_bold_traits(host)?.iter().any(|name| {
                        name.eq_ignore_ascii_case("ISA") || name.eq_ignore_ascii_case("ISA.")
                    })
            {
                return Ok(false);
            }
        }
        if js_name(&effect.continuity_policy).as_deref() == Some("surprising")
            && (host.zone != ZoneName::Support || host.controller_seat == source.controller_seat)
        {
            return Ok(false);
        }
        if js_name(&effect.fleet_policy).as_deref() == Some("shadow-tech")
            && source.zone == ZoneName::Hand
        {
            let definition = self.def(host)?;
            if host.controller_seat != source.controller_seat
                || definition.printed_cost.is_none()
                || definition.undefined_influence_cost == Some(true)
                || self.play_shadow_influence(&source.controller_seat, source)?
                    <= self.reader().current_ability(host, &definition, crate::model::AbilityName::Military)?
                // ts: Engine.upgradeMarkHolders
                || self.mark_cost_sources(&source.controller_seat, MarkName::Shadow)?.is_empty()
            {
                return Ok(false);
            }
        }
        if flag(effect.personal_crusade)
            && (host.rotated
                || host.neutralized
                || host.zone != ZoneName::InnerCircle
                || faction(&self.state, &host.controller_seat)?
                    .ambassador_instance_id
                    .as_deref()
                    == Some(host.id.as_str())
                || js_name(&host.last_entry_method).as_deref() != Some("sponsor"))
        {
            return Ok(false);
        }
        if flag(effect.team_player)
            && !self.behavior(host)?.is_some_and(|b| {
                b.agenda
                    .as_ref()
                    .and_then(|a| a.declaration_conflict.as_ref())
                    .is_some_and(|c| js::truthy_number(c.cost.0))
            })
        {
            return Ok(false);
        }
        if flag(effect.league_spokesbeing) {
            let seat = faction(&self.state, &source.controller_seat)?;
            if seat.race != "Non-Aligned"
                || seat.drakh
                || host.controller_seat != source.controller_seat
                || host.zone != ZoneName::InnerCircle
                || seat.ambassador_instance_id.as_deref() == Some(host.id.as_str())
                || !self.loyal_to(host, Some("Non-Aligned"))?
                || !self.species_ambassador(host)?
                || !self.can_become_ambassador(&source.controller_seat, host)?
            {
                return Ok(false);
            }
        }
        // Structurally impossible hosts are refused before the derived text and mark checks.
        if host.id == source.id
            || !matches!(host.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !(js_name(&effect.attach_to).as_deref() == Some("any-in-play")
                    && host.zone == ZoneName::Agenda)
        {
            return Ok(false);
        }
        if self.crusade_protected(host)? || self.effect_untargetable(host)? {
            return Ok(false);
        }
        if js_name(&effect.recovery_service).as_deref() == Some("luxuries")
            && host.zone != ZoneName::Support
        {
            return Ok(false);
        }
        let attach = js_name(&effect.attach_to);
        if let Some(attach) = attach.as_deref().filter(|attach| *attach != "any-in-play")
            && js_name(&Some(self.def(host)?.primary_type)).as_deref() != Some(attach)
            && !(flag(effect.squadron) && attach == "fleet" && self.fighter_base_host(host)?)
        {
            return Ok(false);
        }
        if !self.targeted_mark_requirement_met(
            &source.controller_seat,
            effect.sponsor_marks_required.as_ref(),
            &host.controller_seat,
            false,
        )? {
            return Ok(false);
        }
        let host_behavior = self.behavior(host)?;
        let fleet = host_behavior.as_ref().and_then(|b| b.fleet.as_ref());
        let character = host_behavior.as_ref().and_then(|b| b.character.as_ref());
        if (fleet.is_some_and(|f| flag(f.cannot_be_enhanced))
            || character.is_some_and(|c| flag(c.cannot_be_enhanced)))
            && !self.host_text_blanked(host)?
        {
            return Ok(false);
        }
        if let Some(race) = fleet
            .and_then(|f| f.enhancement_race.as_deref())
            .filter(|race| !race.is_empty())
            && !self.host_text_blanked(host)?
            && !self.loyal_to(source, Some(race))?
        {
            return Ok(false);
        }
        let host_definition = self.def(host)?;
        if let Some(minimum) = effect.host_printed_psi_minimum
            && (host_definition.printed_abilities.psi.unwrap_or(0) as f64) < minimum.0
        {
            return Ok(false);
        }
        if let Some(races) = effect.host_races.as_ref() {
            let race = host_definition.printed_race.as_deref().unwrap_or("");
            if !races.iter().any(|wanted| wanted == race) {
                return Ok(false);
            }
        }
        if let Some(entry) = effect.entry_host_any_of.as_ref() {
            let reader = self.reader();
            let loyalties = reader.effective_loyalties(host, host_definition.as_ref())?;
            let loyal = loyalties.iter().any(|race| {
                let race = race.as_deref().unwrap_or("Neutral");
                entry.races.iter().any(|wanted| wanted == race)
            });
            if !loyal && !entry.names.contains(&host_definition.name) {
                let mut any = false;
                for wanted in &entry.traits {
                    if self.has_character_trait(Some(host), host_definition.as_ref(), wanted)? {
                        any = true;
                        break;
                    }
                }
                if !any {
                    return Ok(false);
                }
            }
        }
        if flag(effect.entry_host_loyal_to_controller)
            && !self.loyal_to(
                host,
                Some(&faction(&self.state, &host.controller_seat)?.race),
            )?
        {
            return Ok(false);
        }
        if effect.ambassador_race_sponsorship.is_some()
            && (faction(&self.state, &source.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                != Some(host.id.as_str())
                || !self.has_working_race_choice(source, host)?)
        {
            return Ok(false);
        }
        if let Some(name) = effect.required_host_name.as_deref().filter(|n| !n.is_empty())
            && (host_definition.name.to_lowercase() != name.to_lowercase()
                || host.face_down && host.controller_seat != source.controller_seat)
        {
            return Ok(false);
        }
        if let Some(required) = js_name(&effect.require_host_type)
            && js_name(&Some(host_definition.primary_type)).as_deref() != Some(required.as_str())
        {
            return Ok(false);
        }
        if js_name(&effect.host_control).as_deref() != Some("any")
            && host.controller_seat != source.controller_seat
        {
            return Ok(false);
        }
        if effect
            .host_bold_traits
            .as_ref()
            .is_some_and(|traits| traits.iter().any(|t| t.to_lowercase().contains("psi corps")))
        {
            if !self.host_text_blanked(host)?
                && character.is_some_and(|c| flag(c.cannot_be_psi_corps))
            {
                return Ok(false);
            }
            if self
                .active_host_enhancements(host)?
                .iter()
                .any(|e| flag(e.host_cannot_be_psi_corps))
            {
                return Ok(false);
            }
        }
        let source_definition = self.def(source)?;
        for mark in MARKS {
            if source_definition
                .printed_marks
                .get(mark)
                .is_some_and(|amount| amount != 0)
                && !self.mark_gain_allowed(host, mark)?
            {
                return Ok(false);
            }
        }
        if flag(effect.host_grants_printed_marks) {
            let recipient = faction(&self.state, &host.controller_seat)?;
            let marks = &source_definition.printed_marks;
            let has = |mark| marks.get(mark).is_some_and(|amount| amount != 0);
            if has(MarkName::Vorlon) && self.faction_has_mark(recipient, MarkName::Shadow)?
                || has(MarkName::Shadow) && self.faction_has_mark(recipient, MarkName::Vorlon)?
            {
                return Ok(false);
            }
        }
        if host.neutralized && !flag(effect.allow_neutralized_host) {
            return Ok(false);
        }
        if !self.enhancement_host_legal(effect, host, Some(&source.controller_seat))? {
            return Ok(false);
        }
        let race = if source_definition.race_restricted {
            self.race(source)?
        } else {
            None
        };
        if let Some(race) = race.filter(|race| !race.is_empty() && race != "Neutral")
            && !self.loyal_to(host, Some(&race))?
            && !self.enhancement_universal_race(host)?
        {
            return Ok(false);
        }
        if flag(effect.exclusive_weapon) {
            for other in self.state.instances.values() {
                if other.id != source.id
                    && other.attached_to.as_deref() == Some(host.id.as_str())
                    && self.in_play(other)
                    && self
                        .def(other)?
                        .bold_traits
                        .iter()
                        .any(|t| t.to_lowercase().contains("weapon"))
                {
                    return Ok(false);
                }
            }
        }
        if flag(effect.unique_per_host)
            && !(flag(effect.squadron)
                && !self.host_text_blanked(host)?
                && fleet.is_some_and(|f| flag(f.carrier_group)))
        {
            for other in self.state.instances.values() {
                if other.id != source.id
                    && other.attached_to.as_deref() == Some(host.id.as_str())
                    && matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && self.def(other)?.identity_key == source_definition.identity_key
                {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    // ts: Engine.enhancementHostLegal, past its absent-enhancement case
    pub(crate) fn enhancement_host_legal(
        &self,
        effect: &EnhancementBehavior,
        host: &CardInstance,
        actor: Option<&str>,
    ) -> EngineResult<bool> {
        let foreign = js_name(&effect.foreign_action);
        if foreign.as_deref() == Some("racial")
            && (host.zone != ZoneName::Support
                || !self.loyal_to(
                    host,
                    Some(&faction(&self.state, &host.controller_seat)?.race),
                )?)
        {
            return Ok(false);
        }
        if foreign.as_deref() == Some("messiah") {
            let mut any = false;
            for mark in MARKS {
                if self.mark_total(host, mark)? >= 5.0 {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        let attachment = js_name(&effect.attachment_policy);
        if attachment.as_deref() == Some("independence")
            && (self.race(host)?.is_none_or(|race| race.is_empty())
                || self.loyal_to(host, Some("Neutral"))?)
        {
            return Ok(false);
        }
        let definition = self.def(host)?;
        if attachment.as_deref() == Some("quarantine")
            && (host.zone != ZoneName::Support
                || definition.printed_cost.is_none()
                || definition.undefined_influence_cost == Some(true))
        {
            return Ok(false);
        }
        if flag(effect.non_homeworld_host) && self.is_homeworld(host)? {
            return Ok(false);
        }
        let own_race = || -> EngineResult<&str> {
            Ok(&faction(&self.state, &host.controller_seat)?.race)
        };
        if flag(effect.underground_resistance) && self.loyal_to(host, Some(own_race()?))? {
            return Ok(false);
        }
        if effect
            .host_chosen_nonzero_ability_bonus
            .is_some_and(|n| js::truthy_number(n.0))
        {
            let reader = self.reader();
            let mut any = false;
            for ability in ABILITIES {
                if reader.current_ability(host, definition.as_ref(), ability)? > 0.0 {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if let Some(mark) = effect.forbid_host_mark
            && self.mark_total(host, mark)? > 0.0
        {
            return Ok(false);
        }
        if flag(effect.require_host_rotated) && !host.rotated {
            return Ok(false);
        }
        if flag(effect.require_host_assistant_absent) && self.ambassador_assistant_present(host)? {
            return Ok(false);
        }
        if flag(effect.require_host_promotion_restriction)
            && (!self.promotion_restriction(host)?
                || definition.printed_cost.is_none()
                || definition.undefined_influence_cost == Some(true))
        {
            return Ok(false);
        }
        let ambassador_seat = self
            .state
            .factions
            .iter()
            .find(|seat| seat.ambassador_instance_id.as_deref() == Some(host.id.as_str()));
        if flag(effect.require_host_ambassador) && ambassador_seat.is_none() {
            return Ok(false);
        }
        if flag(effect.require_host_teep) && !self.is_teep(host)? {
            return Ok(false);
        }
        if flag(effect.require_host_psi_corps) && !self.instance_psi_corps(host)? {
            return Ok(false);
        }
        if let Some(races) = effect.require_host_races.as_ref() {
            let reader = self.reader();
            if !reader
                .effective_loyalties(host, definition.as_ref())?
                .iter()
                .any(|race| {
                    let race = race.as_deref().unwrap_or("Neutral");
                    races.iter().any(|wanted| wanted == race)
                })
            {
                return Ok(false);
            }
        }
        if let Some(types) = effect.require_host_types.as_ref()
            && !types.contains(&definition.primary_type)
        {
            return Ok(false);
        }
        if flag(effect.lift_home_defense_restriction) {
            let behavior = self.behavior(host)?;
            let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
            if definition.primary_type != CardType::Fleet
                || word(&definition.name, "homeworld")
                || self
                    .effective_bold_traits(host)?
                    .iter()
                    .any(|t| t.to_lowercase().contains("homeworld"))
                || !fleet.is_some_and(|f| flag(f.home_defense_only))
                || self.host_text_blanked(host)?
                || fleet.is_some_and(|f| flag(f.home_defense_unless_at_war))
                    && self.at_war(&host.controller_seat)
            {
                return Ok(false);
            }
        }
        if flag(effect.require_foreign_race_location)
            && (self.race(host)?.is_none_or(|race| race.is_empty())
                || self.loyal_to(host, Some("Neutral"))?
                || self.loyal_to(host, Some(own_race()?))?)
        {
            return Ok(false);
        }
        if let Some(race) = effect
            .require_host_ambassador_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && !self.state.factions.iter().any(|seat| {
                seat.ambassador_instance_id.as_deref() == Some(host.id.as_str())
                    && seat.race == race
            })
        {
            return Ok(false);
        }
        if let Some(race) = effect
            .require_host_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && !self.loyal_to(host, Some(race))?
            && !self.enhancement_universal_race(host)?
        {
            return Ok(false);
        }
        if flag(effect.require_host_sponsored_and_captured)
            && (host.sponsored_by_seat.as_deref() != actor
                || host
                    .captured_from_seat
                    .as_deref()
                    .is_none_or(str::is_empty)
                || actor.is_some_and(|actor| host.controller_seat == actor))
        {
            return Ok(false);
        }
        if let Some(limit) = effect.require_host_psi_greater_than {
            let psi = self.reader().current_ability(
                host,
                definition.as_ref(),
                crate::model::AbilityName::Psi,
            )?;
            if psi <= limit.0 {
                return Ok(false);
            }
        }
        if let Some(traits) = effect.require_host_any_traits.as_ref() {
            let mut any = false;
            for wanted in traits {
                if self.has_character_trait(Some(host), definition.as_ref(), wanted)? {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if flag(effect.require_own_assistant)
            && match actor {
                Some(actor) => !self.assistant_for(faction(&self.state, actor)?, host)?,
                None => true,
            }
        {
            return Ok(false);
        }
        if let Some(mark) = effect.require_host_mark
            && self.mark_total(host, mark)? < 1.0
        {
            return Ok(false);
        }
        if let Some(species) = effect
            .host_entry_species
            .as_deref()
            .filter(|species| !species.is_empty())
            && !self.is_species_member(host, species)?
        {
            return Ok(false);
        }
        if let Some(maximum) = effect.host_entry_max_printed {
            for ability in ABILITIES {
                let printed = definition.printed_abilities.get(ability).unwrap_or(0) as f64;
                let delta = host.printed_delta.get(ability).unwrap_or(0) as f64;
                if printed + delta > maximum.0 {
                    return Ok(false);
                }
            }
        }
        if let Some(wanted) = effect
            .require_host_trait
            .as_deref()
            .filter(|wanted| !wanted.is_empty())
        {
            let needle = wanted.to_lowercase();
            if !self
                .effective_bold_traits(host)?
                .iter()
                .any(|t| t.to_lowercase().contains(&needle))
            {
                return Ok(false);
            }
        }
        if let Some(psi) = effect.require_host_printed_psi
            && (definition.printed_abilities.psi.unwrap_or(0) as f64) != psi.0
        {
            return Ok(false);
        }
        if flag(effect.forbid_ambassador) && ambassador_seat.is_some() {
            return Ok(false);
        }
        if let Some(race) = effect
            .forbid_host_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && self.loyal_to(host, Some(race))?
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.markCompatible
    pub(crate) fn mark_compatible(&self, seat: &FactionState, mark: MarkName) -> EngineResult<bool> {
        Ok(!self.faction_mark_gain_blocked(&seat.seat_id, mark)?
            && !(mark == MarkName::Shadow && self.faction_has_mark(seat, MarkName::Vorlon)?)
            && !(mark == MarkName::Vorlon && self.faction_has_mark(seat, MarkName::Shadow)?))
    }

    // ts: Engine.giveMarks
    /// The marks a source gives its faction, on the ambassador.
    pub(crate) fn give_marks(&mut self, seat_id: &str, marks: &PublicCardMarks, source_id: &str, ongoing: bool) -> EngineResult<()> {
        let Some(host) = self.ambassador_card(faction(&self.state, seat_id)?).map(|host| host.id.clone()) else {
            return Ok(());
        };
        for mark in [MarkName::Shadow, MarkName::Vorlon, MarkName::Destiny, MarkName::Doom, MarkName::Strife, MarkName::Conspiracy] {
            let amount = marks.get(mark).unwrap_or(0);
            if amount == 0 || !self.mark_gain_allowed(self.instance(&host)?, mark)? {
                continue;
            }
            if !self.mark_compatible(faction(&self.state, seat_id)?, mark)? {
                return Err(EngineError::Rejected("That mark source is incompatible with the faction.".to_owned()));
            }
            if self.state.instances.contains_key(source_id) {
                let op: EffectOp = serde_json::from_value(serde_json::json!({"op": "addMark", "mark": mark, "amount": amount, "ongoing": ongoing}))
                    .map_err(|_| EngineError::Invariant("giveMarks: the operation"))?;
                self.apply_ops(seat_id, source_id, &[op], std::slice::from_ref(&host))?;
            }
        }
        Ok(())
    }

    /// `giveMarks` of a card that just entered play, when its printing grants Shadow or Vorlon marks.
    pub(crate) fn give_granted_marks(&mut self, seat_id: &str, id: &str) -> EngineResult<()> {
        let marks = self.def(self.instance(id)?)?.marks_granted.clone();
        if marks.shadow.unwrap_or(0) == 0 && marks.vorlon.unwrap_or(0) == 0 {
            return Ok(());
        }
        self.give_marks(seat_id, &marks, id, true)
    }

    // ts: Engine.markGainAmount
    pub(crate) fn mark_gain_amount(
        &self,
        host: &CardInstance,
        mark: MarkName,
        amount: f64,
    ) -> EngineResult<f64> {
        let first = amount > 0.0
            && self.in_play(host)
            && self.mark_total(host, mark)? == 0.0
            && !self.host_text_blanked(host)?;
        let extra = if first {
            self.behavior(host)?
                .and_then(|b| b.character.as_ref().and_then(|c| c.first_new_mark_extra))
                .map_or(0.0, |extra| extra.0)
        } else {
            0.0
        };
        Ok(amount + extra)
    }

    pub(crate) fn mark_gain_allowed(&self, host: &CardInstance, mark: MarkName) -> EngineResult<bool> {
        self.mark_gain_allowed_except(host, mark, None)
    }

    // ts: Engine.markGainAllowed
    pub(crate) fn mark_gain_allowed_except(
        &self,
        host: &CardInstance,
        mark: MarkName,
        except: Option<&str>,
    ) -> EngineResult<bool> {
        if unstuck_placeholder(Some(host))
            || !self.effect_application_allows(&host.id)?
            || self.faction_mark_gain_blocked_except(&host.controller_seat, mark, except)?
        {
            return Ok(false);
        }
        if mark == MarkName::Shadow {
            for card in controlled(&self.state.instances, &host.controller_seat) {
                if self.in_play(card)
                    && self
                        .effective_bold_traits(card)?
                        .iter()
                        .any(|name| word(name, "Ranger"))
                {
                    return Ok(false);
                }
            }
        }
        Ok(self.host_text_blanked(host)?
            || !self.behavior(host)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.cannot_gain_marks.as_ref())
                    .is_some_and(|marks| marks.contains(&mark))
            }))
    }

    // ts: Engine.fighterBaseHost
    pub(crate) fn fighter_base_host(&self, host: &CardInstance) -> EngineResult<bool> {
        if self.def(host)?.primary_type != CardType::Location || !self.in_play(host) {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| js_name(&e.recovery_service))
                        .as_deref()
                        == Some("fighter-base")
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.speciesAmbassador, without a named species
    pub(crate) fn species_ambassador(&self, card: &CardInstance) -> EngineResult<bool> {
        let species = self.non_aligned_species();
        Ok(self.effective_bold_traits(card)?.iter().any(|name| {
            name.to_lowercase().split('.').any(|part| {
                let part = part.trim();
                part == "species ambassador"
                    || species
                        .iter()
                        .any(|name| part == format!("{name} ambassador").to_lowercase())
            })
        }))
    }

    // ts: Engine.nonAlignedSpecies, unsorted
    // ts: Engine.speciesAllowance
    pub(crate) fn species_allowance(&self, source: &CardInstance) -> EngineResult<usize> {
        let mut members = Vec::new();
        for card in controlled(&self.state.instances, &source.controller_seat) {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, Some("Non-Aligned"))?
            {
                members.push(card);
            }
        }
        let mut species = self.non_aligned_species();
        species.sort_unstable();
        species.dedup();
        let mut count = 0;
        for species in species {
            for card in &members {
                if self.is_species_member(card, species)? {
                    count += 1;
                    break;
                }
            }
        }
        Ok(count)
    }

    // ts: Engine.plagueSpecies
    pub(crate) fn plague_species(&self) -> EngineResult<Vec<&str>> {
        let mut species = self.non_aligned_species();
        species.sort_unstable();
        species.dedup();
        let ambassadors: Vec<_> = super::helpers::active_factions(&self.state)
            .filter_map(|seat| self.ambassador_card(seat))
            .collect();
        let mut choices = Vec::new();
        'species: for name in species {
            for card in self.state.instances.values() {
                if self.in_play(card)
                    && (!card.face_down || card.neutralized)
                    && self.is_species_member(card, name)?
                {
                    for ambassador in &ambassadors {
                        if self.is_species_member(ambassador, name)? {
                            continue 'species;
                        }
                    }
                    choices.push(name);
                    break;
                }
            }
        }
        Ok(choices)
    }

    pub(super) fn non_aligned_species(&self) -> Vec<&str> {
        let mut names = vec![
            "Abbai",
            "Brakiri",
            "Drazi",
            "Gaim",
            "Golian",
            "Hyach",
            "Ipsha",
            "Llort",
            "Markab",
            "Pak'ma'ra",
            "Sh'lassan",
            "Vree",
        ];
        for definition in self.content.definitions() {
            if definition.printed_race.as_deref() == Some("Non-Aligned") {
                names.extend(definition.species.iter().map(String::as_str));
            }
        }
        // A sorted set, as TypeScript's `[...new Set(names)].sort()`.
        names.sort_unstable();
        names.dedup();
        names
    }

    // ts: Engine.canBecomeAmbassador
    pub(crate) fn can_become_ambassador(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && source.controller_seat == actor
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| flag(e.host_cannot_become_ambassador))
                })
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// The races offered by `Engine.workingRaceChoices`, in printed menu order.
    pub(crate) fn working_race_choices(
        &self,
        source: &CardInstance,
        host: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        let own = &faction(&self.state, &host.controller_seat)?.race;
        let identity = self.def(source)?.identity_key.clone();
        let mut choices = Vec::new();
        for race in [
            "Human",
            "Narn",
            "Minbari",
            "Centauri",
            "Non-Aligned",
            "Vorlon",
            "Drakh",
        ] {
            if race == own {
                continue;
            }
            let mut taken = false;
            for other in self.state.instances.values() {
                if other.id != source.id
                    && self.in_play(other)
                    && other.attached_to.as_deref() == Some(host.id.as_str())
                    && self.def(other)?.identity_key == identity
                    && other.chosen_sponsorship_race.as_deref() == Some(race)
                {
                    taken = true;
                    break;
                }
            }
            if !taken {
                choices.push(race.to_owned());
            }
        }
        Ok(choices)
    }

    fn has_working_race_choice(
        &self,
        source: &CardInstance,
        host: &CardInstance,
    ) -> EngineResult<bool> {
        Ok(!self.working_race_choices(source, host)?.is_empty())
    }

    // ts: Engine.ambassadorAssistantPresent
    fn ambassador_assistant_present(&self, host: &CardInstance) -> EngineResult<bool> {
        for seat in &self.state.factions {
            if seat.ambassador_instance_id.as_deref() != Some(host.id.as_str()) {
                continue;
            }
            for source in self.state.instances.values() {
                if source.id != host.id && self.assistant_for(seat, source)? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.isTeep
    pub(crate) fn is_teep(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if definition.primary_type != CardType::Character {
            return Ok(false);
        }
        let mut able = card.clone();
        able.neutralized = false;
        Ok(self.reader().pre_damage_ability(
            &able,
            definition.as_ref(),
            crate::model::AbilityName::Psi,
            &[],
        )? > 0.0)
    }

    // ts: Engine.enhancementHostDiscount
    pub(crate) fn enhancement_host_discount(
        &self,
        actor: &str,
        host: &CardInstance,
    ) -> EngineResult<f64> {
        if host.controller_seat != actor || !self.in_play(host) {
            return Ok(0.0);
        }
        let own = self
            .behavior(host)?
            .and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.enhancement_on_self_discount)
            })
            .map_or(0.0, |n| n.0);
        let mut amount = if js::truthy_number(own) && !self.host_text_blanked(host)? {
            own
        } else {
            0.0
        };
        let definition = self.def(host)?;
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) {
                continue;
            }
            let spec = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.own_character_enhancement_discount.clone())
            });
            let Some(spec) = spec else {
                continue;
            };
            if self.host_text_blanked(source)? {
                continue;
            }
            let mut special = false;
            for wanted in &spec.traits {
                if self.has_character_trait(Some(host), definition.as_ref(), wanted)? {
                    special = true;
                    break;
                }
            }
            amount += if special {
                spec.special.0
            } else {
                spec.normal.0
            };
        }
        Ok(amount)
    }
}
