//! The character mechanisms and participant policies participation reads (gameplay spine,
//! milestone 40): a citizen leader's permission, Narn fleet leaders, Psi Corps avoidance, the
//! snapshot half Psi, and the "own conflicts", "mage military", "media diplomacy" and "highest
//! ability" policies.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, faction, literal},
    participation::{ABILITIES, Chosen},
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, ActionGrantKind, CardInstance, CardType, CharacterBehaviorLeadersWorldCharacter,
    CommitmentRole, ConflictState, ParticipationPolicyKind, SupportOrOppose,
};
use serde_json::json;

impl Engine {
    // ts: Engine.leadersWorldCitizenPermission
    pub(crate) fn citizen_permission(&self, card: &CardInstance) -> EngineResult<bool> {
        let citizen = |leader: &CardInstance| -> EngineResult<bool> {
            Ok(self.behavior(leader)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.leaders_world_character
                        == Some(CharacterBehaviorLeadersWorldCharacter::Citizen)
                })
            }) && !self.host_text_blanked(leader)?)
        };
        let kind = self.def(card)?.primary_type;
        if kind == CardType::Character {
            return citizen(card);
        }
        if kind != CardType::Fleet {
            return Ok(false);
        }
        for leader in self.state.instances.values() {
            if self.in_play(leader)
                && !leader.neutralized
                && led_fleet_ids(&self.state, leader).contains(&card.id.as_str())
                && citizen(leader)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The participant caps of `participationTextAllows` (Internal Disruptions): `participants`
    /// are the card and its fleet leaders.
    pub(crate) fn participant_caps_allow(
        &self,
        card: &CardInstance,
        participants: &[&CardInstance],
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let reader = self.reader();
        let mut caps = Vec::new();
        for source in reader.active_stat_sources() {
            if let Some(cap) = self.behavior(source)?.and_then(|b| b.enhancement.as_ref()?.participant_cap_at_unrest.clone())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
            {
                caps.push(cap);
            }
        }
        if caps.is_empty() {
            return Ok(true);
        }
        let mut existing: Vec<&str> = Vec::new();
        for entry in &conflict.commitments {
            let Some(member) = self.state.instances.get(&entry.instance_id) else {
                continue;
            };
            if !self.in_play(member)
                || entry.entry_generation.is_some_and(|generation| generation != member.entry_generation)
                || !action_active(&self.state, entry.card_action_id.as_deref())
            {
                continue;
            }
            if entry.role == CommitmentRole::Leader {
                let led = led_fleet_ids(&self.state, member);
                let leads = match entry.leading_fleet_id.as_deref().filter(|id| !id.is_empty()) {
                    Some(fleet) => led.contains(&fleet),
                    None => led.iter().any(|id| {
                        conflict.commitments.iter().any(|other| other.instance_id == *id && other.role != CommitmentRole::Leader)
                    }),
                };
                if !leads {
                    continue;
                }
            }
            if !existing.contains(&entry.instance_id.as_str()) {
                existing.push(entry.instance_id.as_str());
            }
        }
        let coordinated = self.state.coordinated_attack.as_ref();
        for cap in caps {
            let mut seats: Vec<&str> = Vec::new();
            for participant in participants {
                if !seats.contains(&participant.controller_seat.as_str()) {
                    seats.push(participant.controller_seat.as_str());
                }
            }
            for seat in seats {
                if cap.unrest > faction(&self.state, seat)?.unrest {
                    continue;
                }
                let mut current = 0_usize;
                for id in &existing {
                    if self.state.instances.get(*id).is_some_and(|member| member.controller_seat == seat) {
                        current += 1;
                    }
                }
                let extra = participants
                    .iter()
                    .filter(|p| p.controller_seat == seat && !existing.contains(&p.id.as_str()))
                    .count();
                let same_not_alone = coordinated.is_some_and(|attack| {
                    attack.not_alone.is_some()
                        && attack.phase == crate::model::CoordinatedAttackPhase::Register
                        && extra == 0
                        && existing.contains(&card.id.as_str())
                        && usize::try_from(attack.index - 1)
                            .ok()
                            .and_then(|index| attack.attackers.get(index))
                            .is_some_and(|attacker| attacker.id == card.id)
                });
                let limit = cap.cap.0;
                if !same_not_alone && (current as f64 >= limit || (current + extra) as f64 > limit) {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    /// The `blockNarnFleetLeaders` part of `participationTextAllows`: `participants` are the card
    /// and its fleet leaders.
    pub(crate) fn narn_fleet_leaders_allow(
        &self,
        card_id: &str,
        participants: &[&CardInstance],
        conflict: &ConflictState,
        joining_as_leader: bool,
    ) -> EngineResult<bool> {
        let blocks = |member: &CardInstance| -> EngineResult<bool> {
            Ok(self.behavior(member)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.block_narn_fleet_leaders == Some(true))
            }) && !self.host_text_blanked(member)?)
        };
        let mut active = Vec::new();
        for entry in &conflict.commitments {
            let Some(member) = self.state.instances.get(&entry.instance_id) else {
                continue;
            };
            if !self.in_play(member)
                || entry
                    .entry_generation
                    .is_some_and(|generation| generation != member.entry_generation)
            {
                continue;
            }
            if entry.role == CommitmentRole::Leader {
                let led = led_fleet_ids(&self.state, member);
                let leads = match entry.leading_fleet_id.as_deref().filter(|id| !id.is_empty()) {
                    Some(fleet) => led.contains(&fleet),
                    None => led.iter().any(|id| {
                        conflict.commitments.iter().any(|other| {
                            other.instance_id == *id && other.role != CommitmentRole::Leader
                        })
                    }),
                };
                if !leads || !action_active(&self.state, entry.card_action_id.as_deref()) {
                    continue;
                }
            }
            active.push((entry, member));
        }
        let mut present = false;
        for (_, member) in &active {
            present |= blocks(member)?;
        }
        for participant in participants {
            if blocks(participant)? {
                for (entry, fleet) in &active {
                    if self.def(fleet)?.primary_type != CardType::Fleet
                        || entry.role == CommitmentRole::Leader
                    {
                        continue;
                    }
                    for leader in self.state.instances.values() {
                        if self.loyal_to(leader, Some("Narn"))?
                            && led_fleet_ids(&self.state, leader).contains(&fleet.id.as_str())
                        {
                            return Ok(false);
                        }
                    }
                }
            }
            if present
                && (joining_as_leader || participant.id != card_id)
                && self.loyal_to(participant, Some("Narn"))?
                && !active.iter().any(|(entry, _)| {
                    entry.instance_id == participant.id && entry.role == CommitmentRole::Leader
                })
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// The `participationAvoidPsiCorps` part of `calculateParticipation`, for a card whose text
    /// is live.
    pub(crate) fn psi_corps_avoided(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<bool> {
        if !self.behavior(card)?.is_some_and(|b| {
            b.character
                .as_ref()
                .is_some_and(|c| c.participation_avoid_psi_corps == Some(true))
        }) {
            return Ok(false);
        }
        if role == SupportOrOppose::Oppose {
            return Ok(faction(&self.state, &conflict.initiator_seat)?.psi_corps);
        }
        if let Some(seat) = conflict
            .target_faction_seat
            .as_deref()
            .filter(|seat| !seat.is_empty())
            && faction(&self.state, seat)?.psi_corps
        {
            return Ok(true);
        }
        match conflict
            .target_card_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        {
            Some(target) => Ok(conflict
                .target_card_generation
                .is_none_or(|generation| generation == target.entry_generation)
                && self.instance_psi_corps(target)?),
            None => Ok(false),
        }
    }

    /// An "own conflicts" policy keeps its seat's characters and fleets out of other conflicts.
    pub(crate) fn own_conflicts_blocks(
        &self,
        participants: &[&CardInstance],
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let policies = self.active_participant_policies();
        for member in participants {
            let seat = member.controller_seat.as_str();
            if matches!(
                self.def(member)?.primary_type,
                CardType::Character | CardType::Fleet
            ) && policies.iter().any(|policy| {
                policy.kind == ParticipationPolicyKind::OwnConflicts
                    && policy.actor_seat == seat
                    && !policy.allowed_initiated_conflict_ids.as_ref().map_or_else(
                        || conflict.initiator_seat == seat,
                        |allowed| allowed.contains(&conflict.id),
                    )
            }) && !self.conflict_targets_controller(conflict, seat)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn has_value_and_use(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        ability: AbilityName,
    ) -> EngineResult<bool> {
        Ok(
            self.participation_ability_value(card, conflict, role, ability)? > 0.0
                && self.ability_use_allowed(card, ability, role, conflict, ability)?,
        )
    }

    /// Whether the policy is held for this card's current entry.
    fn policy_on(
        policy: &crate::model::ParticipationPolicies,
        kind: ParticipationPolicyKind,
        card: &CardInstance,
    ) -> bool {
        policy.kind == kind
            && policy.target_id.as_deref() == Some(card.id.as_str())
            && policy.generation == Some(card.entry_generation)
    }

    /// The mage military choices of `contextualParticipationOptions`.
    pub(crate) fn add_mage_military_options(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        options: &mut Vec<Chosen>,
    ) -> EngineResult<()> {
        if conflict.r#type != "military"
            || self.def(card)?.primary_type != CardType::Character
            || !self
                .effective_bold_traits(card)?
                .iter()
                .any(|name| name.to_lowercase().contains("techno-mage"))
            || !self.active_participant_policies().iter().any(|policy| {
                policy.kind == ParticipationPolicyKind::MageMilitary
                    && policy.actor_seat == card.controller_seat
            })
        {
            return Ok(());
        }
        for source in ABILITIES {
            if self.has_value_and_use(card, conflict, role, source)?
                && !options
                    .iter()
                    .any(|o| o.source == source && o.counts_as == source)
            {
                options.push(Chosen { highest: false,
                    source,
                    counts_as: source,
                    half: false,
                });
            }
        }
        Ok(())
    }

    /// The media diplomacy and highest ability choices of `contextualParticipationOptions`.
    pub(crate) fn add_policy_options(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        options: &mut Vec<Chosen>,
    ) -> EngineResult<()> {
        let policies = self.active_participant_policies();
        let here = |policy: &crate::model::ParticipationPolicies| {
            policy.conflict_id.as_deref() == Some(conflict.id.as_str())
        };
        let unbound = |policy: &crate::model::ParticipationPolicies| {
            policy.conflict_id.as_deref().is_none_or(str::is_empty)
        };
        let plain = |source| Chosen { highest: false,
            source,
            counts_as: source,
            half: false,
        };
        let diplomacy = AbilityName::Diplomacy;
        if policies.iter().any(|p| {
            Self::policy_on(p, ParticipationPolicyKind::MediaDiplomacy, card)
                && (unbound(p) || here(p))
        }) && self.has_value_and_use(card, conflict, role, diplomacy)?
            && !options
                .iter()
                .any(|o| o.source == diplomacy && o.counts_as == diplomacy)
        {
            options.push(plain(diplomacy));
        }
        if !policies.iter().any(|p| {
            Self::policy_on(p, ParticipationPolicyKind::Highest, card)
                && (here(p) || p.one_conflict == Some(true) && unbound(p))
        }) {
            return Ok(());
        }
        let mut values = Vec::new();
        for ability in ABILITIES {
            values.push((
                ability,
                self.participation_ability_value(card, conflict, role, ability)?,
            ));
        }
        let highest = values.iter().fold(0.0_f64, |best, (_, v)| best.max(*v));
        let mut leaders = values.iter().filter(|(_, v)| *v == highest);
        let (Some(&(source, _)), None) = (leaders.next(), leaders.next()) else {
            return Ok(());
        };
        if highest > 0.0
            && self.ability_use_allowed(card, source, role, conflict, source)?
            && !options
                .iter()
                .any(|o| o.source == source && o.counts_as == source && !o.half)
        {
            options.push(plain(source));
        }
        Ok(())
    }

    /// `participate` binds a one-conflict permission to the conflict where its ability is used.
    pub(crate) fn bind_participant_policies(
        &mut self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        ability: Chosen,
    ) -> EngineResult<()> {
        let ordinary = self.ordinary_participation_options(card, conflict, role)?;
        let effective = super::participation::ability_named(&conflict.r#type);
        let native = ordinary.is_empty()
            && !ability.half
            && Some(ability.counts_as) == effective
            && (ability.source == ability.counts_as
                || self
                    .conversion_sources(card, ability.counts_as)?
                    .contains(&ability.source));
        if native || ordinary.contains(&ability) {
            return Ok(());
        }
        let turn = self.state.turn;
        let trace = self.state.ability_admissions.iter().flatten().position(|entry| {
            entry.kind == crate::model::AbilityAdmissionsKind::Trace && entry.turn == turn
                && entry.target_id == card.id && entry.generation == card.entry_generation
                && entry.conflict_id.is_none() && action_active(&self.state, Some(entry.action_id.as_str()))
        });
        if let Some(entry) = trace.and_then(|at| self.state.ability_admissions.as_mut()?.get_mut(at)) {
            entry.conflict_id = Some(conflict.id.clone());
        }
        let media = ability.source == AbilityName::Diplomacy
            && !ordinary.iter().any(|o| {
                o.source == AbilityName::Diplomacy && o.counts_as == AbilityName::Diplomacy
            });
        // The first live permission of each kind still waiting for its conflict.
        let waiting: Vec<(ParticipationPolicyKind, usize)> = [
            Some(ParticipationPolicyKind::Highest),
            media.then_some(ParticipationPolicyKind::MediaDiplomacy),
        ]
        .into_iter()
        .flatten()
        .filter_map(|kind| {
            self.state
                .participation_policies
                .iter()
                .flatten()
                .position(|p| {
                    p.turn == turn
                        && action_active(&self.state, p.card_action_id.as_deref())
                        && Self::policy_on(p, kind, card)
                        && (kind != ParticipationPolicyKind::Highest
                            || p.one_conflict == Some(true))
                        && p.conflict_id.as_deref().is_none_or(str::is_empty)
                })
                .map(|index| (kind, index))
        })
        .collect();
        for (_, index) in waiting {
            self.state
                .participation_policies
                .as_mut()
                .and_then(|all| all.get_mut(index))
                .ok_or(EngineError::Invariant("a participant policy"))?
                .conflict_id = Some(conflict.id.clone());
        }
        Ok(())
    }

    // ts: Engine.snapshotHalfPsi
    /// Fixes `counts_as` at half the card's Psi for the turn; whether the card may do that.
    pub(crate) fn snapshot_half_psi(
        &mut self,
        id: &str,
        counts_as: AbilityName,
    ) -> EngineResult<bool> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("a snapshot half Psi"))?;
        if self.host_text_blanked(card)?
            || !self.behavior(card)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.snapshot_half_psi == Some(true)
                        && c.use_half_ability_as
                            .as_ref()
                            .is_some_and(|half| half.r#as.contains(&counts_as))
                })
            })
        {
            return Ok(false);
        }
        let reader = self.reader();
        let definition = self.def(card)?;
        let value = (reader.current_ability(card, &definition, AbilityName::Psi)? / 2.0).ceil();
        let ignores = card.ignore_normal_damage_until_eot == Some(true)
            || reader.action_grant_amount(card, ActionGrantKind::IgnoreDamage, None)? > 0
            || self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.ignores_damage_ability_reduction == Some(true))
            });
        let damage = if ignores { 0 } else { card.normal_damage };
        let before =
            reader.pre_damage_ability(card, &definition, counts_as, &[])? - damage as f64;
        let modifier = literal(json!({
            "ability": super::participation::ability_text(counts_as),
            "amount": super::participation::number(value - before)?,
            "until": "endOfTurn",
            "sourceId": id,
            "createsPsi": false,
            "family": "elder-half-psi",
        }))?;
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("a snapshot half Psi"))?
            .continuous
            .push(modifier);
        Ok(true)
    }
}
