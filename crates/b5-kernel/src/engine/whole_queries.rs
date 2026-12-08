//! TypeScript queries whose rules the port applies inside larger methods. The case harness asks them
//! whole, through `probe.rs`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    ActionGrantKind, ActivatedBehavior, CardInstance, CardType, ConflictState, ConflictStateStatus, MarkName, ZoneName,
};
use serde_json::Value;

impl Engine {
    // ts: Engine.justinBlocksAftermath
    pub(super) fn justin_blocks_aftermath(&self, card: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let subtypes = card.converted_subtypes.as_deref().unwrap_or(&definition.subtypes);
        if !subtypes.iter().any(|subtype| subtype.to_lowercase().contains("lost")) {
            return Ok(false);
        }
        for source in controlled(&self.state.instances, &conflict.initiator_seat) {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| c.forbid_lost_aftermaths_on_own_conflicts == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.specialistTargetLegal
    pub(super) fn specialist_target_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: &str,
        target: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let Some(target) = target.filter(|target| self.in_play(target)) else { return Ok(false) };
        let definition = self.def(target)?;
        let character = definition.primary_type == CardType::Character;
        match kind {
            "mage-promotion" => Ok(target.controller_seat == actor
                && target.zone == ZoneName::Support
                && character
                && self.has_character_trait(Some(target), &definition, "Techno-mage")?
                && !self.promotion_restriction(target)?),
            "staff" => {
                let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
                if !host.is_some_and(|host| self.in_play(host) && !host.neutralized && host.controller_seat == actor)
                    || self.reader().card_irrevocable(target)?
                {
                    return Ok(false);
                }
                let mut listed = false;
                for stage in ["aftermath", "enhancement"] {
                    listed = listed || self.conference_cards(actor, stage)?.iter().any(|(id, _, _)| *id == target.id);
                }
                if !listed {
                    return Ok(false);
                }
                for mark in [
                    MarkName::Shadow, MarkName::Vorlon, MarkName::Conspiracy,
                    MarkName::Destiny, MarkName::Strife, MarkName::Doom,
                ] {
                    if self.definition_played_mark(self.content.definition(&target.definition_id), mark)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            "jacob" => Ok(target.controller_seat == actor && character && self.loyal_to(target, Some("Human"))?),
            "dagool" => Ok(target.controller_seat == actor && character && !self.dagool_origins(actor, target).is_empty()),
            "alwyn" => Ok(definition.primary_type == CardType::Fleet),
            "suarez" => Ok(source.zone == ZoneName::InnerCircle && definition.primary_type == CardType::Group),
            _ if !character => Ok(false),
            "justin" => {
                let seat = faction(&self.state, actor)?;
                Ok(source.sponsored_by_seat.as_deref() == Some(actor)
                    && source.last_entry_method == Some(crate::model::CardInstanceLastEntryMethod::Sponsor)
                    && target.controller_seat == actor
                    && self.mark_gain_allowed(target, MarkName::Shadow)?
                    && self.mark_compatible(seat, MarkName::Shadow)?
                    && self.payment_spendable(seat)?
                        >= 5.0 * self.mark_total(target, MarkName::Shadow)? + self.host_rotate_influence_cost(source)?)
            }
            _ => {
                let required = self.required_purge(&target.controller_seat, 1.0)?;
                Ok(definition.printed_race.as_deref() != Some("Drakh")
                    && !definition.subtypes.iter().any(|subtype| subtype == "Drakh")
                    && self.simple_purgeable_total(target, MarkName::Shadow)? >= required
                    && !self.purge_mark_blocked(MarkName::Shadow)?
                    && self.mark_gain_allowed(source, MarkName::Shadow)?
                    && self.mark_compatible(faction(&self.state, actor)?, MarkName::Shadow)?
                    && (target.controller_seat == source.controller_seat
                        || self.faction_mark_total(faction(&self.state, &target.controller_seat)?, MarkName::Shadow)?
                            > required))
            }
        }
    }

    // ts: Engine.enhancementMoveHosts
    pub(super) fn enhancement_move_hosts(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<String>> {
        if self.late_conflict_locked_president(source)? {
            return Ok(Vec::new());
        }
        let Some(old) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(Vec::new());
        };
        if !self.in_play(source)
            || !self.in_play(old)
            || old.controller_seat != actor
            || !self.is_effective_enhancement(source)?
        {
            return Ok(Vec::new());
        }
        let mut moved = source.clone();
        actor.clone_into(&mut moved.controller_seat);
        let mut hosts = Vec::new();
        for host in controlled(&self.state.instances, actor) {
            if host.id != old.id
                && !(host.zone == ZoneName::Agenda && host.face_down)
                && host.uncontrolled_global != Some(true)
                && !self.behavior(host)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.global == Some(true)))
                && self.enhancement_attachment_legal(&moved, host)?
            {
                hosts.push(host.id.clone());
            }
        }
        Ok(hosts)
    }

    // ts: Engine.namedRotationCandidates
    pub(super) fn named_rotation_candidates(
        &self,
        actor: &str,
        source: &CardInstance,
        activated: &ActivatedBehavior,
    ) -> EngineResult<Vec<String>> {
        let Some(cost) = &activated.rotate_named_cost else { return Ok(Vec::new()) };
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let printed = activated.influence_cost.map_or(0.0, |cost| cost.0);
        let mut out = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.id == source.id
                || !self.in_play(card)
                || card.rotated
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != cost.r#type
                || cost.name.as_deref().is_some_and(|name| !name.is_empty() && definition.name != name)
            {
                continue;
            }
            if let Some(wanted) = cost.r#trait.as_deref().filter(|wanted| !wanted.is_empty()) {
                let wanted = wanted.to_lowercase();
                if !self.effective_bold_traits(card)?.iter().any(|held| held.to_lowercase().contains(&wanted)) {
                    continue;
                }
            }
            if self.action_banned(card, "activate-cost")? || !self.can_rotate_card_for_cost(card)? {
                continue;
            }
            let own = if activated.rotate { self.host_rotate_influence_cost(source)? } else { 0.0 };
            if spendable >= self.host_rotate_influence_cost(card)? + own + printed {
                out.push(card.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.participantHalfDamageSeats
    pub(super) fn participant_half_damage_seats(&self, conflict: &ConflictState) -> Vec<String> {
        let granted = self.state.action_grants.iter().flatten().filter(|grant| {
            grant.kind == ActionGrantKind::ParticipantHalfDamage
                && grant.target_id == conflict.id
                && grant.turn == self.state.turn
                && super::helpers::action_active(&self.state, Some(&grant.action_id))
        }).filter_map(|grant| grant.seat_id.as_ref());
        let mut seats: Vec<String> = Vec::new();
        for seat in conflict.participant_half_damage_seats.iter().chain(granted) {
            if !seats.contains(seat) {
                seats.push(seat.clone());
            }
        }
        seats
    }

    // ts: Engine.eyesConflictLegal
    pub(super) fn eyes_conflict_legal(&self, conflict: &ConflictState) -> EngineResult<bool> {
        if conflict.status != ConflictStateStatus::Initiated {
            return Ok(false);
        }
        if conflict.war {
            return Ok(true);
        }
        Ok(conflict.r#type == "military"
            && super::content::get_behavior(Some(&conflict.behavior_id))?.is_some_and(|b| {
                b.conflict.as_ref().and_then(|c| c.require_faction_marks.as_ref())
                    .is_some_and(|need| need.mark == MarkName::Shadow && need.amount > 0)
            }))
    }

    // ts: Engine.ledFleetAttackPermissions
    pub(super) fn led_fleet_attack_permissions(&self, fleet: &CardInstance) -> EngineResult<Vec<Value>> {
        let mut permissions = Vec::new();
        for leader in leaders_for_fleet(&self.state, &fleet.id) {
            if !self.in_play(leader)
                || !led_fleet_ids(&self.state, leader).contains(&fleet.id.as_str())
                || self.host_text_blanked(leader)?
            {
                continue;
            }
            if let Some(rule) = self.behavior(leader)?
                .and_then(|b| b.character.as_ref()?.led_fleet_reciprocal_attack.clone())
            {
                permissions.push(serde_json::to_value(rule)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?);
            }
        }
        Ok(permissions)
    }

    /// `homeworldBonusLegal`, whose rules `homeworld_bonus_amount` holds.
    pub(super) fn homeworld_bonus_legal(&self, card: &CardInstance, actor: &str) -> EngineResult<bool> {
        let conflict = self.current_resolving()?.map_or("", |conflict| conflict.id.as_str());
        Ok(self.homeworld_bonus_amount(card, actor, conflict)? > 0.0)
    }

    /// `actionOptionsUncached(seat, mercenary)`: the collected options without the opportunity options.
    pub(super) fn probe_action_options_uncached(&mut self, actor: &str, mercenary: bool) -> EngineResult<Vec<Value>> {
        let before = std::mem::replace(&mut self.context.mercenary_options, mercenary);
        let foreign = if mercenary || self.war_crimes_conflict(actor).is_some() {
            Ok(Vec::new())
        } else {
            self.foreign_character_actions(actor)
        };
        let options = foreign.and_then(|foreign| self.action_options_without_opportunities(actor, foreign));
        self.context.mercenary_options = before;
        options
    }
}
