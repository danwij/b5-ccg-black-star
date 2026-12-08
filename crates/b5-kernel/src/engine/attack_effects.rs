//! The card rules an attack or a participation sets off, and the permissions other seats hold
//! over one: Collar Gun, mutual defense and the bonuses in the attack's strength.

use super::{
    Engine,
    attack_choices::{rejected, resume_text},
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    AbilityName, AftermathBehaviorRecoveryService, CardInstance, CardType, ConflictState,
    EnhancementBehaviorFleetPolicy, EnhancementOrContingencyOrAftermath, PendingChoice, ZoneName,
};
use serde_json::json;

impl Engine {
    /// The answers to the prompts of an attack; `None` for any other prompt.
    pub(super) fn answer_attack_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> Option<EngineResult<()>> {
        let option = option_ids.first().map_or("", String::as_str);
        Some(match pending.flow()? {
            "attack-ability" => self.finish_attack_ability(actor, option, pending),
            "character-ability-use" if resume_text(pending, "mode") == "attack" => {
                self.finish_attack_source(actor, option, pending)
            }
            "character-ability-use" => Err(EngineError::Unsupported("character-ability-use: a participation")),
            "combat-return-ability" => self.finish_return_ability(actor, option, pending),
            "optional-half-fleet" => self.finish_optional_half(actor, option, pending),
            "special-attack-discard" => self.finish_attack_hand_cost(actor, option_ids, pending),
            "attack-interruption" => self.finish_attack_interruption(actor, option, pending),
            "mage-attack-reaction" => self.finish_mage_attack_reaction(actor, option, pending),
            "gestalt-allocation" => self.finish_gestalt_allocation(actor, option, pending),
            _ => return None,
        })
    }

    // ts: Engine.collarGunPermission
    pub(super) fn collar_gun_permission(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let parts: Vec<&str> = option.split(':').collect();
        let part = |index: usize| parts.get(index).copied().unwrap_or("");
        let attack = part(0) == "attack";
        let Some(target) = self.state.instances.get(part(1)) else {
            return Ok(());
        };
        let (target_id, target_generation) = (target.id.clone(), target.entry_generation);
        let conflict_id = if attack { part(3) } else { part(2) };
        let affected = if attack {
            self.state.instances.get(part(2)).map(|victim| victim.controller_seat.clone())
        } else {
            self.state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == conflict_id)
                .map(|conflict| conflict.initiator_seat.clone())
        };
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            let protected = source
                .aftermath_origin
                .as_ref()
                .map_or_else(|| source.owner_seat.clone(), |origin| origin.actor.clone());
            if source.attached_to.as_deref() != Some(target_id.as_str())
                || protected == actor
                || affected.as_deref() != Some(protected.as_str())
                || !self.in_play(source)
                || !self
                    .behavior(source)?
                    .is_some_and(|b| b.aftermath.as_ref().is_some_and(|a| a.collar_gun == Some(true)))
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let key = format!(
                "collar:{source_id}:{}:{target_id}:{target_generation}:{option}",
                source.entry_generation
            );
            if self.state.ongoing_consents.iter().flatten().any(|consent| *consent == key) {
                continue;
            }
            let answer = self.continuity_rule_decision(
                &protected,
                &source_id,
                "collar-gun-permission",
                vec![json!(option), json!(target_generation)],
                vec![
                    json!({"id": "deny", "label": "Deny permission"}),
                    json!({"id": "allow", "label": "Allow this action"}),
                ],
                false,
            )?;
            if answer.as_deref() == Some("deny")
                && let Some(replay) = self.context.replaying_command.as_ref()
            {
                self.state.pending = replay.checkpoint.pending.clone();
                return Err(EngineError::Settled);
            }
            if answer.as_deref() != Some("allow") {
                return rejected("Collar Gun's player has not permitted this action.");
            }
            self.state.ongoing_consents.get_or_insert_default().push(key);
        }
        Ok(())
    }

    // ts: Engine.checkRelationship
    pub(super) fn check_relationship(&mut self, host: &str, opponent: &str) -> EngineResult<()> {
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host)
                && source.controller_seat == opponent
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().and_then(|a| a.recovery_service)
                        == Some(AftermathBehaviorRecoveryService::Relationship)
                })
            {
                return self.remove_instance(host, ZoneName::Discard);
            }
        }
        Ok(())
    }

    // ts: Engine.applyMassDriversUse
    pub(super) fn apply_mass_drivers(&mut self, fleet_id: &str) -> EngineResult<()> {
        let fleet = self.instance(fleet_id)?;
        let seat = fleet.controller_seat.clone();
        let mut sources = Vec::new();
        for source in self.reader().host_effect_sources(fleet)? {
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.effect_source_applies(source, fleet, None, &[])?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().and_then(|e| e.fleet_policy)
                        == Some(EnhancementBehaviorFleetPolicy::MassDrivers)
                })
            {
                sources.push(source.id.clone());
            }
        }
        for source in sources {
            let op = literal(json!({"op": "loseBabylonInfluence", "amount": 1}))?;
            self.apply_ops(&seat, &source, &[op], &[])?;
            self.multilateral_incoming_tension(&seat, &source)?;
        }
        Ok(())
    }

    // ts: Engine.applyParticipateDamageAuras
    pub(super) fn apply_participate_damage_auras(&mut self, conflict_id: &str, id: &str) -> EngineResult<()> {
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else {
            return Ok(());
        };
        let peers: Vec<String> = conflict
            .commitments
            .iter()
            .filter(|commitment| commitment.instance_id != id)
            .map(|commitment| commitment.instance_id.clone())
            .collect();
        for peer in peers {
            let Some(source) = self.state.instances.get(&peer) else {
                continue;
            };
            if source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let amount = self
                .behavior(source)?
                .and_then(|b| b.character.as_ref()?.damage_peers_on_participate)
                .map_or(0.0, |amount| amount.0);
            if amount == 0.0
                || !matches!(
                    self.def(self.instance(id)?)?.primary_type,
                    CardType::Character | CardType::Fleet
                )
            {
                continue;
            }
            self.add_damage_from(Some(&peer), id, amount)?;
            self.check_neutralization(id)?;
        }
        Ok(())
    }

    // ts: Engine.applyBruderRemoval
    pub(super) fn apply_bruder_removal(&mut self, attacker: &str, target: &str) -> EngineResult<()> {
        let card = self.instance(target)?;
        let definition = self.def(card)?;
        if !card.neutralized
            || !self.behavior(self.instance(attacker)?)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.remove_neutralized_neutral_teep_from_game == Some(true))
            })
            || definition.primary_type != CardType::Character
            || !self.loyal_to(card, Some("Neutral"))?
            || definition.printed_abilities.psi.unwrap_or(0) <= 0
        {
            return Ok(());
        }
        self.remove_instance(target, ZoneName::Removed)?;
        let name = self.def(self.instance(target)?)?.name.clone();
        self.log("public", &format!("{name} is removed from the game."), None)
    }

    // ts: Engine.fleetAttackRetaliationSources
    /// The target seat's ready fleets that answer an attack between fleets, with their damage.
    pub(super) fn fleet_attack_retaliation(&self, seat: &str) -> EngineResult<Vec<(String, f64)>> {
        let mut sources = Vec::new();
        for source in controlled(&self.state.instances, seat) {
            if !self.in_play(source)
                || source.rotated
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let amount = self
                .behavior(source)?
                .and_then(|b| b.fleet.as_ref()?.ready_fleet_attack_retaliation)
                .map_or(0.0, |amount| amount.0);
            if amount != 0.0 {
                sources.push((source.id.clone(), amount));
            }
        }
        Ok(sources)
    }

    /// `agendaFleetAttackBonus` and `rabbleAttackBonus`.
    // ts: Engine.rabbleAttackBonus
    pub(super) fn table_attack_bonus(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        let mut total = self.agenda_fleet_attack_bonus(attacker, target)?;
        for grant in self.state.rabble_bonuses.iter().flatten() {
            if grant.consumed != Some(true)
                && grant.host_id == attacker.id
                && grant.generation == attacker.entry_generation
                && grant.turn == self.state.turn
                && self.loyal_to(target, Some(&grant.target_race))?
                && action_active(&self.state, Some(&grant.action_id))
            {
                let key = tension_key(&faction(&self.state, &grant.actor)?.race, &grant.target_race);
                total += self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
            }
        }
        Ok(total)
    }

    // ts: Engine.raceFleetDamageBonus
    pub(super) fn race_fleet_damage_bonus(
        &self,
        dealer: &CardInstance,
        other: &CardInstance,
    ) -> EngineResult<f64> {
        if dealer.uncontrolled_global == Some(true) || self.def(other)?.primary_type != CardType::Fleet {
            return Ok(0.0);
        }
        let Some(race) = self.race(other)?.filter(|race| !race.is_empty()) else {
            return Ok(0.0);
        };
        let mut total = 0.0;
        for source in self.state.instances.values() {
            if source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Enhancement)
                || source.designated_race.as_ref() != Some(&race)
            {
                continue;
            }
            let amount = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref()?.race_fleet_damage)
                .map_or(0.0, |amount| amount.0);
            if amount != 0.0
                && self.in_play(source)
                && !source.neutralized
                && !source.face_down
                && !self.host_text_blanked(source)?
                && self.faction_enhancement_targets(source)?.contains(&dealer.controller_seat)
            {
                total += amount;
            }
        }
        Ok(total)
    }

    /// `attackBonusPerTeepNeutralizedThisTurn` in `currentAttackStrengths`.
    pub(super) fn neutralized_teep_bonus(&self, attacker: &CardInstance) -> EngineResult<f64> {
        if self.host_text_blanked(attacker)? {
            return Ok(0.0);
        }
        let per_teep = self
            .behavior(attacker)?
            .and_then(|b| b.character.as_ref()?.attack_bonus_per_teep_neutralized_this_turn)
            .map_or(0.0, |amount| amount.0);
        if per_teep == 0.0 {
            return Ok(0.0);
        }
        let mut teeps = 0.0;
        for other in controlled(&self.state.instances, &attacker.controller_seat) {
            let definition = self.def(other)?;
            if self.in_play(other)
                && definition.primary_type == CardType::Character
                && other.neutralized_at_turn == Some(self.state.turn)
                && other
                    .neutralized_at_generation
                    .is_none_or(|generation| generation == Some(other.entry_generation))
                && self.reader().pre_damage_ability(other, &definition, AbilityName::Psi, &[])? > 0.0
            {
                teeps += 1.0;
            }
        }
        Ok(per_teep * teeps)
    }

    // ts: Engine.foreignFleetAuthority
    pub(super) fn foreign_fleet_authority(
        &self,
        actor: &str,
        fleet: &CardInstance,
        kind: &str,
        conflict: Option<&ConflictState>,
        target: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        if !self.in_play(fleet)
            || fleet.controller_seat == actor
            || self.def(fleet)?.primary_type != CardType::Fleet
        {
            return Ok(false);
        }
        Ok(self.defense_treaty_authority(actor, fleet)?
            || self.mutual_defense_authority(actor, fleet, kind, conflict, target)?)
    }
}
