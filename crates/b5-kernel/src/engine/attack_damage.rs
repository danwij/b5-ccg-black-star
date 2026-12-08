//! How much an attack deals: the damage proposal, resistance and the attacker's modifiers. A lead
//! preview's threats and the attack command's damage batch read them. Reads that
//! depend on an abandoned source are reported as untranslated.

use std::collections::HashSet;

use super::{
    abilities::StatAbility,
    Engine,
    blanking::{hive_dormant_attachment, inactive_character_body, unstuck_placeholder},
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction, safe_integer},
    sponsor_costs::{js_name, tension_key},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, ActionGrantKind, CardInstance, CardInstanceChangelingNetMode, CardType, CombatRestriction, CommitmentRole,
    ConflictModifierKind, ConflictState, ConflictStateStatus, ContinuousModUntil, DamageProposal,
    EnhancementBehaviorFleetPolicy, EnhancementBehaviorMagePolicy, JsNumber, MarkName,
    PublicCardMarks, ResponseCardPolicy, SevereOrNormal, TurnRuleKind, ZoneName,
};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn on_table(card: &CardInstance) -> bool {
    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
}

/// `ResistanceTrace`: one protection contribution as (source, amount, condition, kind).
pub(crate) type ResistanceTrace<'t> =
    dyn FnMut(Option<&CardInstance>, f64, Option<&str>, &str) -> EngineResult<()> + 't;

/// Reports a contribution to the trace callback; without one nothing happens.
fn emit(
    trace: Option<&mut ResistanceTrace<'_>>,
    source: Option<&CardInstance>,
    amount: f64,
    condition: Option<&str>,
    kind: &str,
) -> EngineResult<()> {
    match trace {
        Some(trace) => trace(source, amount, condition, kind),
        None => Ok(()),
    }
}

fn number(value: Option<JsNumber>) -> f64 {
    value.map_or(0.0, |value| value.0)
}

fn mark_in(marks: &PublicCardMarks, mark: MarkName) -> f64 {
    // Mark counts are safe integers.
    marks.get(mark).unwrap_or(0) as f64
}

/// The fields of a `DamageProposal` that its packet amount reads.
#[derive(Debug, Clone)]
pub(crate) struct Packet {
    pub attack: bool,
    pub amount: f64,
    pub ability: Option<StatAbility>,
    pub force_half: bool,
    pub was_attacked: bool,
    pub redirected: bool,
    pub ignore_resistance: bool,
    pub reduction: f64,
    pub allocated_amount: Option<i64>,
    pub original_target_id: String,
    pub original_target_generation: i64,
}

impl Packet {
    pub(crate) fn of(proposal: &DamageProposal) -> Self {
        Self {
            attack: proposal.attack.unwrap_or(false),
            amount: proposal.amount as f64,
            ability: proposal.attack_ability.map(StatAbility::from),
            force_half: proposal.force_half,
            was_attacked: proposal.was_attacked,
            redirected: proposal.redirected,
            ignore_resistance: proposal.ignore_resistance.unwrap_or(false),
            reduction: proposal.reduction as f64,
            allocated_amount: proposal.allocated_amount,
            original_target_id: proposal.original_target_id.clone(),
            original_target_generation: proposal.original_target_generation,
        }
    }
}

impl Engine {
    /// `entry.instanceId === card.id && (entry.entryGeneration === undefined || ...) &&
    /// actionActive(state, entry.cardActionId)` for some commitment of the conflict.
    pub(crate) fn commits(&self, conflict: &ConflictState, card: &CardInstance) -> bool {
        conflict.commitments.iter().any(|entry| {
            entry.instance_id == card.id
                && entry
                    .entry_generation
                    .is_none_or(|generation| generation == card.entry_generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
        })
    }

    // ts: Engine.conflictAttackEventBonus
    pub(crate) fn conflict_attack_event_bonus(
        &self,
        card: &CardInstance,
        opponent: &CardInstance,
    ) -> EngineResult<f64> {
        if self.def(card)?.primary_type != CardType::Character
            || self.def(opponent)?.primary_type != CardType::Character
        {
            return Ok(0.0);
        }
        let turn = self.state.turn;
        let right = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                conflict.status != ConflictStateStatus::Canceled
                    && conflict.initiator_seat == opponent.controller_seat
                    && self.commits(conflict, opponent)
            })
            .flat_map(|conflict| conflict.modifiers.iter().flatten())
            .filter(|modifier| {
                modifier.kind == ConflictModifierKind::Right
                    && modifier.actor == card.controller_seat
                    && modifier.turn == turn
                    && modifier.canceled != Some(true)
            })
            .count();
        if right == 0 {
            return Ok(0.0);
        }
        guard(
            self.state.abandoned_sources.as_ref().is_some_and(|sources| !sources.is_empty()),
            "conflictAttackEventBonus: recipient-scoped source",
        )?;
        let seat = faction(&self.state, &card.controller_seat)?;
        let marks = self.faction_mark_total(seat, MarkName::Destiny)?
            + self.faction_mark_total(seat, MarkName::Vorlon)?;
        Ok(right as f64 * marks)
    }

    /// The revealed protection of this very entry in the current attack.
    pub(super) fn captain_protection(
        &self,
        target: &CardInstance,
    ) -> Option<&crate::model::AttackInterruptionsContextCaptainProtection> {
        self.state.attack_context.as_ref()?.captain_protection.as_ref().filter(|protection| {
            protection.target_id == target.id && protection.generation.0 == target.entry_generation as f64
        })
    }

    // ts: Engine.attackDamageProposal
    /// A proposal with the next serial number as its id.
    pub(crate) fn attack_damage_proposal(
        &mut self,
        source: &str,
        target: &str,
        amount: f64,
        ability: AbilityName,
        was_attacked: bool,
        force_half: bool,
    ) -> EngineResult<DamageProposal> {
        let missing = || EngineError::Invariant("attackDamageProposal: a card");
        let source = self.state.instances.get(source).ok_or_else(missing)?;
        let target = self.state.instances.get(target).ok_or_else(missing)?;
        let protection = if was_attacked { self.captain_protection(target) } else { None };
        let (recipient_id, recipient_generation) = match protection {
            Some(protection) => (
                protection.recipient_id.clone(),
                safe_integer(protection.recipient_generation.0, "attackDamageProposal.recipientGeneration")?,
            ),
            None => (target.id.clone(), target.entry_generation),
        };
        let amount = if protection.is_some_and(|protection| protection.prevent) { 0.0 } else { amount };
        let redirected = protection.is_some_and(|protection| protection.redirected);
        let proposal = DamageProposal {
            id: format!("damage-{}", self.state.next_serial),
            source_id: Some(source.id.clone()),
            source_generation: Some(source.entry_generation),
            original_target_id: target.id.clone(),
            original_target_generation: target.entry_generation,
            recipient_id,
            recipient_generation,
            kind: SevereOrNormal::Normal,
            amount: safe_integer(amount, "attackDamageProposal.amount")?,
            attack: Some(true),
            attack_ability: Some(ability),
            was_attacked,
            force_half,
            redirected,
            reduction: 0,
            declined_seats: Vec::new(),
            used_protections: Vec::new(),
            ignore_resistance: None,
            allocated_amount: None,
            tactics_three_handled: None,
            gestalt_handled: None,
            source_refs: None,
            revealed_contingencies: None,
        };
        self.state.next_serial += 1;
        Ok(proposal)
    }

    // ts: Engine.attackPacketAmount, for an unallocated proposal
    /// `gestalt` says whether a gestalt could share the packet, which is not translated.
    pub(crate) fn attack_packet_amount(
        &self,
        packet: Packet,
        recipient: &CardInstance,
        source: Option<&CardInstance>,
    ) -> EngineResult<f64> {
        if packet.attack {
            // ts: Engine.copyEntryNetPreventsAttack
            for source in self.state.instances.values() {
                if source.changeling_net.as_ref().is_some_and(|net| {
                    net.mode == CardInstanceChangelingNetMode::Shield
                        && net.host_id == recipient.id
                        && net.host_generation == recipient.entry_generation
                }) && self.copy_entry_net_can_sustain(source)?
                {
                    return Ok(0.0);
                }
            }
        }
        if let Some(amount) = packet.allocated_amount {
            return Ok(amount as f64);
        }
        let amount = if packet.attack && !packet.ignore_resistance {
            self.resist(
                recipient,
                packet.amount,
                packet.ability,
                packet.force_half && !packet.redirected,
                source,
                packet.was_attacked && !packet.redirected,
            )?
        } else {
            packet.amount
        };
        if packet.attack && self.ignores_attack_damage_reductions(recipient)? {
            return Ok(amount);
        }
        let after_ignore = if packet.attack {
            // ts: Engine.ignoreFirstAttackPoints
            let ignored = if self.host_text_blanked(recipient)? {
                0.0
            } else {
                number(
                    self.behavior(recipient)?
                        .and_then(|b| b.fleet.as_ref()?.ignore_attack_damage_points),
                )
            };
            0f64.max(amount - ignored)
        } else {
            amount
        };
        // ts: Engine.gestaltGrants, summed over each grant's member count
        let mut gestalt = 0.0;
        if packet.attack && packet.was_attacked {
            for grant in self.state.gestalts.iter().flatten() {
                let members = self.gestalt_members(grant)?;
                if members.iter().any(|card| {
                    card.id == packet.original_target_id
                        && card.entry_generation == packet.original_target_generation
                }) {
                    gestalt += members.len() as f64;
                }
            }
        }
        Ok(0f64.max(after_ignore - packet.reduction - gestalt))
    }

    // ts: Engine.ignoresAttackDamageReductions
    pub(crate) fn ignores_attack_damage_reductions(
        &self,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(false);
        };
        if context.outside_conflict.unwrap_or(false) {
            return Ok(false);
        }
        let Some(conflict) = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == context.conflict_id)
        else {
            return Ok(false);
        };
        if self.response_tactical_target(card, conflict)? {
            return Ok(true);
        }
        let ignores = get_behavior(Some(&conflict.behavior_id))?.is_some_and(|b| {
            b.conflict
                .as_ref()
                .is_some_and(|c| c.ignore_participant_attack_damage_reductions == Some(true))
        });
        Ok(conflict.status == ConflictStateStatus::Initiated
            && conflict.declaration_blanked_at_reveal != Some(true)
            && ignores
            && card.controller_seat == conflict.initiator_seat
            && matches!(
                self.def(card)?.primary_type,
                CardType::Character | CardType::Fleet
            )
            && self.commits(conflict, card))
    }

    // ts: Engine.markTotal
    /// `rawMarkTotal` with Sheridan's reinterpretation and Higher Calling.
    pub(crate) fn mark_total(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        guard(
            self.state
                .abandoned_sources
                .as_ref()
                .is_some_and(|sources| !sources.is_empty()),
            "markTotal: abandoned sources",
        )?;
        let raw = self.raw_mark_total(card, mark)?;
        let reader = self.reader();
        let reinterpreted =
            reader.sheridan_mark_count(card, mark, raw, || self.raw_mark_total(card, MarkName::Destiny))?;
        Ok(reinterpreted * reader.higher_calling_multiplier(card, mark)?)
    }

    // ts: Engine.rawMarkTotal, without `unsuppressed`
    pub(super) fn raw_mark_total(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        let definition = self.def(card)?;
        if unstuck_placeholder(Some(card)) {
            return Ok(if definition.pictured_marks_only {
                0.0
            } else {
                mark_in(&definition.printed_marks, mark)
            });
        }
        let reader = self.reader();
        if reader.continuity_marks_suppressed(card)? {
            return Ok(0.0);
        }
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        if !blanked
            && behavior.as_ref().is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.ignored_marks
                        .as_ref()
                        .is_some_and(|marks| marks.contains(&mark))
                })
            })
        {
            return Ok(0.0);
        }
        let bestowed = behavior.as_ref().is_some_and(|b| {
            b.symbolic_marks == Some(true)
                || b.group.as_ref().is_some_and(|g| {
                    g.entry_character_marks.is_some()
                        || g.ambassador_grants_printed_marks == Some(true)
                })
                || b.enhancement.as_ref().is_some_and(|e| {
                    e.host_mark_while_participating_using
                        .as_ref()
                        .is_some_and(|rule| rule.mark == mark)
                })
        });
        let printed = if bestowed {
            0.0
        } else {
            let purged = card
                .purged_printed_marks
                .as_ref()
                .map_or(0.0, |marks| mark_in(marks, mark));
            0f64.max(mark_in(&definition.printed_marks, mark) - purged)
        };
        Ok(reader.contextual_mark_total(card, mark)?
            + mark_in(&card.marks, mark)
            + printed
            + self.attached_mark_total(card, mark)?)
    }

    // ts: Engine.sustainedPsiModifier
    /// `contribution` reads psiContribution, otherwise psiAttackedPenalty.
    pub(crate) fn sustained_psi_modifier(&self, target: &CardInstance, contribution: bool) -> f64 {
        let mut sum = 0.0;
        for action in self.state.source_actions.iter().flatten() {
            let Some(boost) = action.boost.as_ref() else { continue };
            if action.stopped == Some(true)
                || !self.in_play(target)
                || !action_active(&self.state, Some(&action.id))
                || !boost.targets.iter().any(|entry| entry.id == target.id && entry.generation == target.entry_generation)
            {
                continue;
            }
            let source = self.state.instances.get(&action.source_id);
            let sustained = source.is_some_and(|source| {
                source.entry_generation == action.generation
                    && source.sustained_ability.as_ref().is_some_and(|ability| ability.id == boost.id)
                    && source.rotated
                    && self.in_play(source)
            });
            if action.boost_until_turn.unwrap_or(action.turn) != self.state.turn && !sustained {
                continue;
            }
            let value = if contribution { boost.spec.psi_contribution } else { boost.spec.psi_attacked_penalty };
            sum += value.unwrap_or(0) as f64;
        }
        sum
    }

    // ts: Engine.attachedMarkTotal, without `raw`
    pub(crate) fn attached_mark_total(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        let total = self.attached_mark_total_raw(card, mark)?;
        // ts: Engine.unpurgeableAgendaMarks
        let mut protected = 0.0;
        if let Some(seat) = self
            .state
            .factions
            .iter()
            .find(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
        {
            for source in controlled(&self.state.instances, &seat.seat_id) {
                if source.zone != ZoneName::Agenda
                    || source.face_down
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                if let Some(agenda) = self.behavior(source)?.and_then(|b| b.agenda.clone())
                    && agenda.unpurgeable_ambassador_marks == Some(true)
                {
                    protected += agenda
                        .ambassador_marks
                        .as_ref()
                        .map_or(0.0, |marks| mark_in(marks, mark));
                }
            }
        }
        let purged = card
            .purged_attached_marks
            .as_ref()
            .map_or(0.0, |marks| mark_in(marks, mark));
        Ok(0f64.max(total - protected - purged) + protected)
    }

    // ts: Engine.attachedMarkTotal with `raw`
    pub(crate) fn attached_mark_total_raw(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        let turn = self.state.turn;
        let temporary = |card: &CardInstance| -> f64 {
            card.temporary_mark_grants
                .iter()
                .flatten()
                .filter(|grant| grant.mark == mark && grant.turn >= turn)
                .map(|grant| grant.amount as f64)
                .sum()
        };
        let mut total = self.reader().conditional_attached_mark_total(card, mark)?;
        // ts: Engine.groupAmbassadorMarks
        if faction(&self.state, &card.controller_seat)?
            .ambassador_instance_id
            .as_deref()
            == Some(card.id.as_str())
        {
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && source.controller_seat == card.controller_seat
                    && self.behavior(source)?.is_some_and(|b| {
                        b.group
                            .as_ref()
                            .is_some_and(|g| g.ambassador_grants_printed_marks == Some(true))
                    })
                    && !self.host_text_blanked(source)?
                {
                    total += mark_in(&self.def(source)?.printed_marks, mark);
                }
            }
        }
        total += temporary(card);
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || !self.in_play(attached)
                || attached.neutralized
            {
                continue;
            }
            let behavior = self.behavior(attached)?;
            if behavior
                .as_ref()
                .is_some_and(|b| b.symbolic_marks == Some(true))
            {
                continue;
            }
            let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
            if enhancement.is_some_and(|e| {
                e.host_grants_printed_marks == Some(true) || e.host_marks.is_some()
            }) && self.host_text_blanked(attached)?
            {
                continue;
            }
            total += enhancement
                .and_then(|e| e.host_marks.as_ref())
                .map_or(0.0, |marks| mark_in(marks, mark))
                + mark_in(&attached.marks, mark);
            if !enhancement.is_some_and(|e| {
                e.host_mark_while_participating_using
                    .as_ref()
                    .is_some_and(|rule| rule.mark == mark)
            }) {
                total += mark_in(&self.def(attached)?.printed_marks, mark);
            }
            if let Some(diverted) = attached.unsung_host_diversions.as_ref()
                && diverted.generation == attached.entry_generation
                && diverted.host_id == card.id
                && diverted.host_generation == card.entry_generation
            {
                total -= mark_in(&diverted.marks, mark);
            }
            total += temporary(attached);
        }
        Ok(total)
    }

    // ts: Engine.factionHasDoomMark
    fn faction_has_doom_mark(&self, seat_id: &str) -> bool {
        self.state.instances.values().any(|card| {
            card.controller_seat == seat_id
                && matches!(
                    card.zone,
                    ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
                )
                && mark_in(&card.marks, MarkName::Doom) > 0.0
        })
    }

    // ts: Engine.participantHalfDamageApplies and Engine.participantHalfDamageSeats
    fn participant_half_damage_applies(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Character || !self.in_play(card) {
            return Ok(false);
        }
        Ok(self.state.conflicts.iter().any(|conflict| {
            conflict.status == ConflictStateStatus::Initiated
                && (conflict
                    .participant_half_damage_seats
                    .contains(&card.controller_seat)
                    || self.state.action_grants.iter().flatten().any(|grant| {
                        grant.kind == ActionGrantKind::ParticipantHalfDamage
                            && grant.target_id == conflict.id
                            && grant.turn == self.state.turn
                            && grant.seat_id.as_deref() == Some(card.controller_seat.as_str())
                            && action_active(&self.state, Some(&grant.action_id))
                    }))
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && entry.role != CommitmentRole::Leader
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == card.entry_generation)
                        && action_active(&self.state, entry.card_action_id.as_deref())
                })
        }))
    }

    // ts: Engine.sameRoleProtection
    pub(crate) fn same_role_protection(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Character {
            return Ok(false);
        }
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            for entry in &conflict.commitments {
                if entry.instance_id != card.id
                    || !matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                    || entry
                        .entry_generation
                        .is_some_and(|generation| generation != card.entry_generation)
                    || !action_active(&self.state, entry.card_action_id.as_deref())
                {
                    continue;
                }
                for peer in &conflict.commitments {
                    let Some(source) = self.state.instances.get(&peer.instance_id) else {
                        continue;
                    };
                    if source.id != card.id
                        && peer.role == entry.role
                        && peer
                            .entry_generation
                            .is_none_or(|generation| generation == source.entry_generation)
                        && action_active(&self.state, peer.card_action_id.as_deref())
                        && self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.protect_same_role_characters == Some(true))
                        })
                    {
                        return Ok(true);
                    }
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.resist
    pub(crate) fn resist(
        &self,
        card: &CardInstance,
        amount: f64,
        attack_ability: Option<StatAbility>,
        force_half: bool,
        opponent: Option<&CardInstance>,
        was_attacked: bool,
    ) -> EngineResult<f64> {
        self.resist_traced(
            card,
            amount,
            attack_ability,
            force_half,
            opponent,
            was_attacked,
            None,
            None,
        )
    }

    // ts: Engine.cosmicDatabaseResistance
    pub(crate) fn cosmic_database_resistance(&self) -> EngineResult<f64> {
        let mut databases = 0_usize;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().and_then(|e| e.cosmic_policy.as_ref())
                        .and_then(|policy| serde_json::to_value(policy).ok())
                        .is_some_and(|policy| policy == "database")
                })
            {
                databases += 1;
            }
        }
        // `floor(members / 2)`
        Ok((databases * (self.active_isa_members().len() >> 1)) as f64)
    }

    // ts: Engine.resist, with its trace. `conflict_id` is an explicit conflictId; `None` takes
    // the attack context's conflict as TypeScript's default does.
    #[expect(clippy::too_many_arguments, reason = "TypeScript resist's parameters plus its trace")]
    pub(crate) fn resist_traced(
        &self,
        card: &CardInstance,
        amount: f64,
        attack_ability: Option<StatAbility>,
        force_half: bool,
        opponent: Option<&CardInstance>,
        was_attacked: bool,
        conflict_id: Option<&str>,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        let conflict_id = conflict_id.or_else(|| {
            self.state
                .attack_context
                .as_ref()
                .filter(|context| !context.outside_conflict.unwrap_or(false))
                .map(|context| context.conflict_id.as_str())
        });
        let amount = if was_attacked && attack_ability.is_some_and(|ability| ability == AbilityName::Psi) {
            amount + self.sustained_psi_modifier(card, false)
        } else {
            amount
        };
        let ignore_reductions = self.ignores_attack_damage_reductions(card)?;
        let definition = self.def(card)?;
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
        if !ignore_reductions
            && !was_attacked
            && !blanked
            && character
                .is_some_and(|c| c.no_return_damage_when_attacking_doom_character == Some(true))
            && let Some(opponent) = opponent
            && self.def(opponent)?.primary_type == CardType::Character
            && self.mark_total(opponent, MarkName::Doom)? > 0.0
        {
            return Ok(0.0);
        }
        if !ignore_reductions
            && (self.has_combat_restriction(card, CombatRestriction::NoAttackDamage)
                || opponent.is_some_and(|opponent| {
                    self.has_combat_restriction(opponent, CombatRestriction::NoAttackDamage)
                })
                || (was_attacked
                    && self.has_combat_restriction(card, CombatRestriction::NoDamageWhenAttacked)))
        {
            for effect in card.combat_restrictions.iter().flatten() {
                if (effect.kind == CombatRestriction::NoAttackDamage
                    || was_attacked && effect.kind == CombatRestriction::NoDamageWhenAttacked)
                    && effect.generation == card.entry_generation
                    && effect.until_turn >= self.state.turn
                    && action_active(&self.state, effect.card_action_id.as_deref())
                {
                    let action = self
                        .state
                        .source_actions
                        .iter()
                        .flatten()
                        .find(|action| Some(action.id.as_str()) == effect.card_action_id.as_deref());
                    let source = action.and_then(|action| self.state.instances.get(action.source_id.as_str()));
                    emit(
                        trace.as_deref_mut(),
                        source,
                        0.0,
                        Some("While the attack-damage prevention effect remains active"),
                        "immunity",
                    )?;
                }
            }
            return Ok(0.0);
        }
        if !ignore_reductions && definition.damage_resistance {
            emit(trace.as_deref_mut(), Some(card), 0.0, None, "immunity")?;
            return Ok(0.0);
        }
        let mut remaining = amount;
        if was_attacked
            && !blanked
            && let Some(opponent) = opponent
            && let Some(marks) =
                fleet.and_then(|f| f.extra_damage_when_attacked_per_leader_marks.as_ref())
            && self.def(opponent)?.primary_type == CardType::Fleet
        {
            for leader in self.state.instances.values() {
                if on_table(leader)
                    && led_fleet_ids(&self.state, leader).contains(&opponent.id.as_str())
                {
                    for mark in marks {
                        remaining += self.mark_total(leader, *mark)?;
                    }
                }
            }
        }
        if ignore_reductions {
            return Ok(remaining);
        }
        let reader = self.reader();
        let permanent_half =
            !blanked && fleet.is_some_and(|f| f.half_damage_when_attacked == Some(true));
        let mut enhancement_half = false;
        for attached in reader.host_effect_sources(card)? {
            if attached.neutralized || !on_table(attached) {
                continue;
            }
            let Some(enhancement) = self.behavior(attached)?.and_then(|b| b.enhancement.clone())
            else {
                continue;
            };
            if self.host_text_blanked(attached)?
                || enhancement.host_half_damage_when_attacked != Some(true)
                || (enhancement.host_half_damage_requires_no_faction_doom == Some(true)
                    && self.faction_has_doom_mark(&card.controller_seat))
            {
                continue;
            }
            enhancement_half = true;
        }
        let until_eot = card.half_damage_when_attacked_until_eot == Some(true)
            && match (
                card.half_damage_ability_filter_until_eot.flatten(),
                attack_ability,
            ) {
                (Some(filter), Some(ability)) => filter == ability,
                _ => true,
            };
        let half = force_half
            || permanent_half
            || enhancement_half
            || (was_attacked
                && (self.participant_half_damage_applies(card)?
                    || self.same_role_protection(card)?))
            || reader.action_grant_amount(card, ActionGrantKind::HalfDamage, attack_ability)? > 0
            || until_eot;
        if half {
            remaining = (remaining / 2.0).ceil();
            if permanent_half {
                emit(
                    trace.as_deref_mut(),
                    Some(card),
                    0.0,
                    Some("Attack damage is halved, rounded up"),
                    "half",
                )?;
            }
            for source in reader.host_effect_sources(card)? {
                if !self.in_play(source)
                    || source.neutralized
                    || self.host_text_blanked(source)?
                    || !self.effect_source_applies(source, card, None, &[])?
                {
                    continue;
                }
                let Some(enhancement) =
                    self.behavior(source)?.and_then(|b| b.enhancement.clone())
                else {
                    continue;
                };
                if enhancement.host_half_damage_when_attacked != Some(true)
                    || (enhancement.host_half_damage_requires_no_faction_doom == Some(true)
                        && self.faction_has_doom_mark(&card.controller_seat))
                {
                    continue;
                }
                emit(
                    trace.as_deref_mut(),
                    Some(source),
                    0.0,
                    Some("Attack damage is halved, rounded up"),
                    "half",
                )?;
            }
            if !permanent_half && !enhancement_half {
                emit(
                    trace.as_deref_mut(),
                    None,
                    0.0,
                    Some("Temporary or participant protection; attack damage is halved, rounded up"),
                    "half",
                )?;
            }
        }
        if let Some(opponent) = opponent
            && self
                .state
                .attack_context
                .as_ref()
                .is_some_and(|context| context.target_id == card.id)
            && reader.elder_fleet_assault_active(opponent)?
        {
            return Ok(remaining);
        }
        let until_eot_resist = card.attack_damage_resist_until_eot.unwrap_or(0) as f64;
        emit(
            trace.as_deref_mut(),
            None,
            until_eot_resist,
            Some("Temporary resistance until end of turn"),
            "resistance",
        )?;
        let grant_resist = reader.action_grant_amount(card, ActionGrantKind::Resistance, None)? as f64;
        remaining = 0f64.max(remaining - until_eot_resist - grant_resist);
        for grant in self.state.action_grants.iter().flatten() {
            if grant.kind == ActionGrantKind::Resistance
                && grant.target_id == card.id
                && grant.generation == card.entry_generation
                && grant.turn == self.state.turn
                && action_active(&self.state, Some(grant.action_id.as_str()))
            {
                let action = self
                    .state
                    .source_actions
                    .iter()
                    .flatten()
                    .find(|action| action.id == grant.action_id);
                let source = action.and_then(|action| self.state.instances.get(action.source_id.as_str()));
                emit(
                    trace.as_deref_mut(),
                    source,
                    grant.amount.unwrap_or(1) as f64,
                    Some("While the source action remains active"),
                    "resistance",
                )?;
            }
        }
        // ts: Engine.agendaTeepResistance
        let mut teeps = 0;
        if let Some(opponent) = opponent
            && self.is_teep(card)?
            && self.is_teep(opponent)?
            && self
                .active_agenda(faction(&self.state, &card.controller_seat)?)?
                .is_some_and(|agenda| agenda.teep_resistance_per_inner_circle_teep == Some(true))
        {
            for held in controlled(&self.state.instances, &card.controller_seat) {
                if held.zone == ZoneName::InnerCircle && self.is_teep(held)? {
                    teeps += 1;
                }
            }
        }
        emit(
            trace.as_deref_mut(),
            None,
            f64::from(teeps),
            Some("Agenda resistance against another teep"),
            "resistance",
        )?;
        remaining = 0f64.max(remaining - f64::from(teeps));
        let mut permanent = 0.0;
        for source in reader.attached_cards(&card.id) {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.response_kind(Some(source))? == Some(ResponseCardPolicy::WhyHere)
            {
                permanent += 5.0;
            }
        }
        let own_resist = if blanked {
            0.0
        } else {
            number(character.and_then(|c| c.attack_damage_resist))
                + number(fleet.and_then(|f| f.attack_damage_resist))
        };
        emit(trace.as_deref_mut(), Some(card), own_resist, None, "resistance")?;
        permanent += own_resist;
        permanent += self.led_fleet_attack_damage_resist(card, trace.as_deref_mut())?;
        permanent += self.support_affinity_resistance(card, trace.as_deref_mut())?;
        let monk = self.monk_attack_damage_resist(card, conflict_id, was_attacked, trace.as_deref_mut())?;
        let copart = self.co_participant_fleet_resistance(card, trace.as_deref_mut())?;
        let dynamic = self.dynamic_attack_resistance(
            card,
            was_attacked,
            opponent,
            attack_ability,
            trace.as_deref_mut(),
        )?;
        permanent += monk + copart + dynamic;
        let mut participant = 0.0;
        if was_attacked
            && let Some(context) = self.state.attack_context.as_ref()
            && let Some(conflict) = self.state.conflicts.iter().find(|conflict| {
                conflict.id == context.conflict_id
                    && conflict.status == ConflictStateStatus::Initiated
            })
            && self.commits(conflict, card)
        {
            // ts: Engine.participantAttackedReduction
            for effect in conflict.attacked_reductions.iter().flatten() {
                if effect.seat_id == card.controller_seat
                    && effect.turn == self.state.turn
                    && action_active(&self.state, effect.card_action_id.as_deref())
                {
                    participant += effect.amount as f64;
                }
            }
        }
        emit(
            trace.as_deref_mut(),
            None,
            participant,
            Some("Participant attack protection"),
            "resistance",
        )?;
        permanent += participant;
        let host_enhancements = self.active_host_enhancements(card)?;
        let mut badge = 0.0;
        for effect in &host_enhancements {
            if let Some(name) = effect.host_attack_resist_per_inner_circle_trait.as_deref() {
                badge += self.inner_circle_trait_count(&card.controller_seat, name, true)?;
            }
        }
        for source in reader.attached_cards(&card.id) {
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let Some(name) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref()?.host_attack_resist_per_inner_circle_trait.clone())
                .filter(|name| !name.is_empty())
            else {
                continue;
            };
            let count = self.inner_circle_trait_count(&card.controller_seat, &name, true)?;
            emit(
                trace.as_deref_mut(),
                Some(source),
                count,
                None,
                "resistance",
            )?;
        }
        let table = self.table_character_resistance(card, trace.as_deref_mut())?;
        remaining = 0f64.max(remaining - badge - table);
        if definition.primary_type == CardType::Fleet {
            let tech = host_enhancements
                .iter()
                .filter(|e| e.fleet_policy == Some(EnhancementBehaviorFleetPolicy::ShadowTech))
                .count();
            remaining = 0f64.max(remaining - tech as f64);
        }
        if definition.primary_type == CardType::Character
            && self.active_isa_members().contains(&card.controller_seat)
        {
            remaining = 0f64.max(remaining - self.cosmic_database_resistance()?);
        }
        // `weaknessResistance`
        if definition.primary_type == CardType::Fleet
            && let Some(opponent) = opponent
            && self.def(opponent)?.primary_type == CardType::Fleet
            && self.loyal_to(opponent, Some("Shadow"))?
        {
            let mut aid = 0.0;
            for action in self.active_weakness_aids(card)? {
                let character = self.instance(&action.source_id)?;
                let psi = reader.current_ability(character, self.def(character)?.as_ref(), AbilityName::Psi)?;
                aid += (psi / 2.0).ceil();
            }
            remaining = 0f64.max(remaining - aid);
        }
        let modifier = self.character_attack_modifier(
            card,
            opponent,
            attack_ability,
            !was_attacked,
            false,
        )?;
        emit(
            trace.as_deref_mut(),
            Some(card),
            modifier,
            Some("Against the specified attacker or ability"),
            "resistance",
        )?;
        remaining = 0f64.max(remaining - permanent - modifier);
        for attached in reader.attached_cards(&card.id) {
            if attached.neutralized || !on_table(attached) {
                continue;
            }
            let resist = number(
                self.behavior(attached)?
                    .and_then(|b| b.aftermath.as_ref()?.host_attack_damage_resist),
            );
            if self.host_text_blanked(attached)? {
                continue;
            }
            emit(trace.as_deref_mut(), Some(attached), resist, None, "resistance")?;
            remaining = 0f64.max(remaining - resist);
        }
        let per_enhancement = if blanked {
            0.0
        } else {
            number(fleet.and_then(|f| f.attack_damage_resist_per_enhancement))
        };
        if per_enhancement > 0.0 {
            let mut count = 0.0;
            for attached in reader.attached_cards(&card.id) {
                if !attached.neutralized
                    && on_table(attached)
                    && self.def(attached)?.primary_type == CardType::Enhancement
                {
                    count += 1.0;
                }
            }
            emit(
                trace.as_deref_mut(),
                Some(card),
                per_enhancement * count,
                Some("From attached enhancements"),
                "resistance",
            )?;
            remaining = 0f64.max(remaining - per_enhancement * count);
        }
        for attached in reader.host_effect_sources(card)? {
            if attached.neutralized || !on_table(attached) {
                continue;
            }
            let reduction = if self.effect_source_applies(attached, card, None, &[])? {
                number(
                    self.behavior(attached)?
                        .and_then(|b| b.enhancement.as_ref()?.host_attack_damage_reduction),
                )
            } else {
                0.0
            };
            if self.host_text_blanked(attached)? {
                continue;
            }
            emit(trace.as_deref_mut(), Some(attached), reduction, None, "resistance")?;
            remaining = 0f64.max(remaining - reduction);
        }
        let cap = character
            .filter(|_| was_attacked && attack_ability.is_none_or(|ability| ability != AbilityName::Psi) && !blanked)
            .and_then(|c| c.max_damage_when_attacked_except_psi);
        if let Some(cap) = cap {
            emit(
                trace,
                Some(card),
                cap.0,
                Some("Except Psi attacks"),
                "cap",
            )?;
        }
        Ok(cap.map_or(remaining, |cap| remaining.min(cap.0)))
    }

    /// The seat's Inner Circle characters with a bold trait; blanked ones are left out when
    /// `unblanked` is asked for.
    fn inner_circle_trait_count(
        &self,
        seat_id: &str,
        name: &str,
        unblanked: bool,
    ) -> EngineResult<f64> {
        let mut count = 0.0;
        for member in controlled(&self.state.instances, seat_id) {
            if member.zone != ZoneName::InnerCircle {
                continue;
            }
            let definition = self.def(member)?;
            if definition.primary_type == CardType::Character
                && !(unblanked && self.host_text_blanked(member)?)
                && self
                    .reader()
                    .has_character_trait(Some(member), &definition, name)?
            {
                count += 1.0;
            }
        }
        Ok(count)
    }

    // ts: Engine.ledFleetAttackDamageResist
    fn led_fleet_attack_damage_resist(
        &self,
        fleet: &CardInstance,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        if self.def(fleet)?.primary_type != CardType::Fleet {
            return Ok(0.0);
        }
        let mut total = 0.0;
        for leader in self.state.instances.values() {
            if !led_fleet_ids(&self.state, leader).contains(&fleet.id.as_str())
                || leader.neutralized
                || !on_table(leader)
                || self.host_text_blanked(leader)?
            {
                continue;
            }
            let behavior = self.behavior(leader)?;
            let character = behavior.as_ref().and_then(|b| b.character.as_ref());
            let amount = number(character.and_then(|c| c.led_fleet_attack_damage_resist));
            total += amount;
            emit(
                trace.as_deref_mut(),
                Some(leader),
                amount,
                Some("While leading this fleet"),
                "resistance",
            )?;
            if let Some(mark) = character.and_then(|c| c.led_fleet_resist_per_mark) {
                let amount = self.mark_total(leader, mark)?;
                total += amount;
                emit(
                    trace.as_deref_mut(),
                    Some(leader),
                    amount,
                    Some("From its leader's marks"),
                    "resistance",
                )?;
            }
        }
        Ok(total)
    }

    // ts: Engine.supportAffinityResistance, with Engine.supportAffinitySources
    fn support_affinity_resistance(
        &self,
        card: &CardInstance,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        let mut sources = vec![card];
        if self.def(card)?.primary_type == CardType::Fleet {
            sources.extend(
                self.state.instances.values().filter(|leader| {
                    led_fleet_ids(&self.state, leader).contains(&card.id.as_str())
                }),
            );
        }
        let mut total = 0.0;
        for source in sources {
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(affinity) = behavior
                .as_ref()
                .and_then(|b| b.character.as_ref())
                .and_then(|c| c.support_affinity.as_ref())
            else {
                continue;
            };
            for conflict in &self.state.conflicts {
                if self.support_affinity_applies(card, affinity, conflict)? {
                    emit(
                        trace.as_deref_mut(),
                        Some(source),
                        affinity.resistance.0,
                        Some("While supporting the specified conflict"),
                        "resistance",
                    )?;
                    total += affinity.resistance.0;
                    break;
                }
            }
        }
        Ok(total)
    }

    // ts: Engine.supportAffinityApplies, with Engine.conflictTraits
    fn support_affinity_applies(
        &self,
        card: &CardInstance,
        affinity: &crate::model::CharacterBehaviorSupportAffinity,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if !matches!(conflict.status, ConflictStateStatus::Initiated | ConflictStateStatus::Resolved)
            || !conflict.commitments.iter().any(|entry| {
                entry.instance_id == card.id
                    && entry.role == CommitmentRole::Support
                    && entry.entry_generation.is_none_or(|at| at == card.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            })
        {
            return Ok(false);
        }
        if affinity.isa_initiator
            && self.state.isa.exists
            && self.state.isa.members.contains(&conflict.initiator_seat)
        {
            return Ok(true);
        }
        let wanted = affinity.r#trait.to_lowercase();
        let matches = |traits: &[String]| traits.iter().any(|name| name.to_lowercase().contains(&wanted));
        if let Some(traits) = &conflict.initiating_card_traits {
            return Ok(matches(traits));
        }
        Ok(match conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
            Some(source) => matches(&self.def(source)?.bold_traits),
            None => false,
        })
    }

    // ts: Engine.monkAttackDamageResist
    pub(crate) fn monk_attack_damage_resist(
        &self,
        card: &CardInstance,
        conflict_id: Option<&str>,
        was_attacked: bool,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        let definition = self.def(card)?;
        if definition.primary_type != CardType::Character {
            return Ok(0.0);
        }
        let conflict_type = self
            .state
            .conflicts
            .iter()
            .find(|conflict| {
                Some(conflict.id.as_str()) == conflict_id
                    && matches!(
                        conflict.status,
                        ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                    )
            })
            .map(|conflict| conflict.r#type.as_str());
        let mut total = 0.0;
        for source in self.state.instances.values() {
            if source.neutralized || !on_table(source) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let group = behavior.as_ref().and_then(|b| b.group.as_ref());
            if !self.host_text_blanked(source)?
                && self
                    .reader()
                    .has_character_trait(Some(card), &definition, "Senator")?
            {
                let amount = number(group.and_then(|g| g.senator_attack_damage_resist));
                total += amount;
                emit(
                    trace.as_deref_mut(),
                    Some(source),
                    amount,
                    Some("Protects Senators"),
                    "resistance",
                )?;
            }
            if source.controller_seat != card.controller_seat
                || !was_attacked
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let aura = match group
                .and_then(|g| g.controlled_characters_attack_damage_resist.as_ref())
            {
                Some(aura) => Some((
                    aura.amount.0,
                    Some(aura.require_no_mark),
                    aura.during_conflict_type.as_ref().and_then(js_name),
                )),
                None => behavior
                    .as_ref()
                    .and_then(|b| b.enhancement.as_ref())
                    .and_then(|e| e.controlled_characters_attack_damage_resist.as_ref())
                    .map(|aura| {
                        (
                            aura.amount.0,
                            aura.require_no_mark,
                            aura.during_conflict_type.as_ref().and_then(js_name),
                        )
                    }),
            };
            let Some((amount, no_mark, during)) = aura else {
                continue;
            };
            if let Some(mark) = no_mark
                && self.mark_total(card, mark)? > 0.0
            {
                continue;
            }
            if during.as_deref().is_some_and(|during| Some(during) != conflict_type) {
                continue;
            }
            total += amount;
            let condition = match during.as_deref() {
                Some(during) => format!("When attacked in {during} conflicts"),
                None => "When attacked".to_owned(),
            };
            emit(
                trace.as_deref_mut(),
                Some(source),
                amount,
                Some(condition.as_str()),
                "resistance",
            )?;
        }
        Ok(total)
    }

    // ts: Engine.coParticipantFleetResistance
    pub(crate) fn co_participant_fleet_resistance(
        &self,
        fleet: &CardInstance,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        if self.def(fleet)?.primary_type != CardType::Fleet {
            return Ok(0.0);
        }
        let mut amount = 0.0;
        for source in self.state.instances.values() {
            let Some(spec) = self
                .behavior(source)?
                .and_then(|b| b.fleet.as_ref()?.co_participant_fleet_resistance.clone())
            else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || source.controller_seat != fleet.controller_seat
                || !self.loyal_to(fleet, Some(&spec.race))?
            {
                continue;
            }
            let together = self.state.conflicts.iter().any(|conflict| {
                matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                ) && conflict.r#type == spec.conflict_type
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == source.id
                            && matches!(
                                entry.role,
                                CommitmentRole::Support | CommitmentRole::Oppose
                            )
                            && action_active(&self.state, entry.card_action_id.as_deref())
                            && entry
                                .entry_generation
                                .is_none_or(|generation| generation == source.entry_generation)
                    })
                    && self.commits(conflict, fleet)
            });
            if together {
                amount += spec.amount.0;
                emit(
                    trace.as_deref_mut(),
                    Some(source),
                    spec.amount.0,
                    Some("While participating together in the specified conflict"),
                    "resistance",
                )?;
            }
        }
        Ok(amount)
    }

    // ts: Engine.dynamicAttackResistance
    pub(crate) fn dynamic_attack_resistance(
        &self,
        card: &CardInstance,
        was_attacked: bool,
        opponent: Option<&CardInstance>,
        attack_ability: Option<StatAbility>,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        let definition = self.def(card)?;
        let reader = self.reader();
        let mut result = 0.0;
        if self.is_techno_mage(card)? {
            result += self.mage_attack_sources(card, EnhancementBehaviorMagePolicy::Tech)?;
        }
        if definition.primary_type == CardType::Fleet {
            for leader in leaders_for_fleet(&self.state, &card.id) {
                if !leader.neutralized
                    && self
                        .active_host_enhancements(leader)?
                        .iter()
                        .any(|e| e.defensive_leadership == Some(true))
                    && self.state.source_actions.iter().flatten().any(|action| {
                        action.source_id == leader.id
                            && action.generation == leader.entry_generation
                            && action.leading_fleet_id.as_deref() == Some(card.id.as_str())
                            && action.leading_fleet_generation == Some(card.entry_generation)
                            && action.lead_for_resistance == Some(true)
                            && !action.stopped.unwrap_or(false)
                            && action_active(&self.state, Some(&action.id))
                    })
                {
                    result += reader.current_ability(
                        leader,
                        self.def(leader)?.as_ref(),
                        AbilityName::Leadership,
                    )?;
                }
            }
        }
        if was_attacked
            && let Some(context) = self.state.attack_context.as_ref()
            && context.target_id == card.id
        {
            result += number(context.take_over_resistance);
        }
        if was_attacked
            && definition.primary_type == CardType::Character
            && self.state.conflicts.iter().any(|conflict| {
                matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                ) && self.commits(conflict, card)
            })
        {
            let mut count = 0.0_f64;
            for member in controlled(&self.state.instances, &card.controller_seat) {
                if member.zone == ZoneName::InnerCircle
                    && self.def(member)?.primary_type == CardType::Character
                    && self.loyal_to(member, Some("Non-Aligned"))?
                {
                    count += 1.0;
                }
            }
            for source in controlled(&self.state.instances, &card.controller_seat) {
                if source.zone == ZoneName::Agenda
                    && !source.face_down
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.agenda
                            .as_ref()
                            .is_some_and(|a| a.safety_in_numbers.is_some())
                    })
                {
                    let amount = (count / 2.0).ceil();
                result += amount;
                emit(
                    trace.as_deref_mut(),
                    Some(source),
                    amount,
                    Some("When attacked while participating in a conflict"),
                    "resistance",
                )?;
                }
            }
        }
        for source in reader.host_effect_sources(card)? {
            if !on_table(source)
                || source.neutralized
                || self.host_text_blanked(source)?
                || !self.effect_source_applies(source, card, None, &[])?
            {
                continue;
            }
            if let Some(spec) = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()?
                    .host_resistance_per_printed_military
                    .clone()
            }) {
                let military = definition.printed_abilities.military.unwrap_or(0)
                    + card.printed_delta.military.unwrap_or(0);
                let amount = spec.amount.0 * (0f64.max(military as f64) / spec.per.0).floor();
                result += amount;
                emit(trace.as_deref_mut(), Some(source), amount, None, "resistance")?;
            }
        }
        // ts: sustainedResistanceSources includes legacy and departed sources.
        let actions = || self.state.source_actions.iter().flatten();
        let resistance_sources: HashSet<&str> = actions()
            .filter(|action| {
                action
                    .boost
                    .as_ref()
                    .and_then(|boost| boost.spec.damage_resist)
                    .is_some_and(|amount| amount != 0)
            })
            .map(|action| action.source_id.as_str())
            .collect();
        for source in self.state.instances.values() {
            if !resistance_sources.contains(source.id.as_str())
                && source
                    .sustained_ability
                    .as_ref()
                    .and_then(|boost| boost.spec.damage_resist)
                    .is_none_or(|amount| amount == 0)
            {
                continue;
            }
            for boost in self.sustained_actions(source) {
                let Some(amount) = boost.spec.damage_resist.filter(|amount| *amount != 0) else {
                    continue;
                };
                if !boost.targets.iter().any(|target| {
                    target.id == card.id && target.generation == card.entry_generation
                }) {
                    continue;
                }
                let Some(record) = actions().find(|action| {
                    action.boost.as_ref().is_some_and(|entry| entry.id == boost.id)
                }) else {
                    continue;
                };
                let until = if boost.spec.while_rotated == Some(true) {
                    ContinuousModUntil::WhileSourceRotated
                } else {
                    ContinuousModUntil::EndOfTurn
                };
                if reader.ongoing_action_active(&source.id, Some(&record.id), until) {
                    let amount = amount as f64;
                    result += amount;
                    emit(
                        trace.as_deref_mut(),
                        Some(source),
                        amount,
                        Some("While the sustained action remains active"),
                        "resistance",
                    )?;
                }
            }
        }
        if !self.host_text_blanked(card)? {
            let behavior = self.behavior(card)?;
            let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
            let character = behavior.as_ref().and_then(|b| b.character.as_ref());
            if let Some(spec) = fleet.and_then(|f| f.attack_resistance_against_fleet_races.as_ref())
                && let Some(opponent) = opponent
            {
                let theirs = self.def(opponent)?;
                if theirs.primary_type == CardType::Fleet
                    && reader
                        .effective_loyalties(opponent, theirs.as_ref())?
                        .iter()
                        .any(|race| {
                            let race = race.as_deref().unwrap_or("");
                            spec.races.iter().any(|wanted| wanted == race)
                        })
                {
                    result += spec.amount.0;
                    emit(
                        trace.as_deref_mut(),
                        Some(card),
                        spec.amount.0,
                        Some("Against the specified fleet races"),
                        "resistance",
                    )?;
                }
            }
            if let Some(name) = character
                .and_then(|c| c.resistance_per_controlled_fleet_name.as_deref())
                .filter(|name| !name.is_empty())
            {
                let mut count = 0.0;
                for other in controlled(&self.state.instances, &card.controller_seat) {
                    if !self.in_play(other) {
                        continue;
                    }
                    let theirs = self.def(other)?;
                    // A converted card is never a fleet.
                    if other.converted_card_type.is_none()
                        && theirs.primary_type == CardType::Fleet
                        && theirs.name == name
                    {
                        count += 1.0;
                    }
                }
                result += count;
                emit(
                    trace.as_deref_mut(),
                    Some(card),
                    count,
                    Some("For controlled Marata Fleets"),
                    "resistance",
                )?;
            }
            if let Some(limit) = character.and_then(|c| c.resistance_per_friendly_player) {
                let own = faction(&self.state, &card.controller_seat)?;
                let count = active_factions(&self.state)
                    .filter(|other| {
                        other.seat_id != card.controller_seat
                            && reader.faction_tension(other, own) <= limit.0
                    })
                    .count() as f64;
                result += count;
                emit(trace.as_deref_mut(), Some(card), count, None, "resistance")?;
            }
            if let Some(per) = character.and_then(|c| c.attack_resistance_per_babylon_influence)
                && per.0 != 0.0
            {
                let amount = (self.effective_babylon_influence()?.0 / per.0).floor();
                result += amount;
                emit(trace.as_deref_mut(), Some(card), amount, None, "resistance")?;
            }
            if was_attacked
                && let Some(name) = character
                    .and_then(|c| c.attacked_resistance_per_inner_circle_trait.as_deref())
            {
                let count = self.inner_circle_trait_count(&card.controller_seat, name, false)?;
                result += count;
                emit(trace.as_deref_mut(), Some(card), count, None, "resistance")?;
            }
            if let Some(marks) = character.and_then(|c| c.attack_resistance_per_marks.as_ref()) {
                let mut sum = 0.0;
                for mark in marks {
                    sum += self.mark_total(card, *mark)?;
                }
                result += sum;
                emit(trace.as_deref_mut(), Some(card), sum, None, "resistance")?;
            }
            if was_attacked
                && let Some(spec) =
                    character.and_then(|c| c.attacked_resistance_per_ability.as_ref())
                && spec
                    .attack_ability
                    .is_none_or(|wanted| attack_ability.is_some_and(|ability| ability == wanted))
            {
                let value =
                    reader.current_ability(card, definition.as_ref(), spec.ability)? / spec.per.0;
                let amount = if spec.round_up == Some(true) {
                    value.ceil()
                } else {
                    value.floor()
                };
                result += amount;
                emit(
                    trace.as_deref_mut(),
                    Some(card),
                    amount,
                    Some("When attacked using the specified ability"),
                    "resistance",
                )?;
            }
            if let Some(per) = character.and_then(|c| c.attack_resist_per_opponent_mark.as_ref())
                && let Some(opponent) = opponent
            {
                let amount = per.amount as f64 * self.mark_total(opponent, per.mark)?;
                result += amount;
                emit(
                    trace.as_deref_mut(),
                    Some(card),
                    amount,
                    Some("Depends on the attacker's marks"),
                    "resistance",
                )?;
            }
            if let Some(toward) =
                character.and_then(|c| c.attack_resist_max_tension_toward_race.as_deref())
            {
                let amount = active_factions(&self.state)
                    .filter(|seat| seat.race != toward)
                    .map(|seat| {
                        self.state
                            .tensions
                            .get(&tension_key(&seat.race, toward))
                            .map_or(2.0, |value| *value as f64)
                    })
                    .fold(0.0, f64::max);
                result += amount;
                emit(trace.as_deref_mut(), Some(card), amount, None, "resistance")?;
            }
            if let Some(mark) = fleet.and_then(|f| f.attack_resist_per_leader_mark) {
                let mut sum = 0.0;
                for leader in self.state.instances.values() {
                    if self.in_play(leader)
                        && !leader.neutralized
                        && led_fleet_ids(&self.state, leader).contains(&card.id.as_str())
                    {
                        sum += self.mark_total(leader, mark)?;
                    }
                }
                result += sum;
                emit(trace.as_deref_mut(), Some(card), sum, None, "resistance")?;
            }
        }
        // `dangerousGameBonus` for each conflict, traced even when it is zero.
        if was_attacked {
            for conflict in &self.state.conflicts {
                let amount = self.dangerous_game_bonus(card, conflict)?;
                result += amount;
                let source = conflict
                    .card_instance_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id));
                emit(
                    trace.as_deref_mut(),
                    source,
                    amount,
                    Some("While opposing Dangerous Game"),
                    "resistance",
                )?;
            }
        }
        let mut participating = false;
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Canceled
                && self.commits(conflict, card)
                && self.conflict_is_babylon4(conflict)?
            {
                participating = true;
                break;
            }
        }
        if participating {
            for source in self.state.instances.values() {
                if source.attached_to.as_deref() != Some(card.id.as_str())
                    || !self.in_play(source)
                    || self.host_text_blanked(source)?
                    || !self.behavior(source)?.is_some_and(|b| {
                        b.enhancement.as_ref().is_some_and(|e| {
                            e.host_resist_per_faction_copy_in_babylon4 == Some(true)
                        })
                    })
                {
                    continue;
                }
                let identity = &self.def(source)?.identity_key.clone();
                let mut copies = 0.0;
                for copy in self.state.instances.values() {
                    if self.in_play(copy)
                        && &self.def(copy)?.identity_key == identity
                        && copy
                            .attached_to
                            .as_deref()
                            .and_then(|id| self.state.instances.get(id))
                            .is_some_and(|host| {
                                self.in_play(host) && host.controller_seat == card.controller_seat
                            })
                    {
                        copies += 1.0;
                    }
                }
                result += copies;
                emit(trace.as_deref_mut(), Some(source), copies, None, "resistance")?;
            }
        }
        Ok(result)
    }

    /// `mageAttackSources(card)` of one Techno-mage policy, counted.
    fn mage_attack_sources(
        &self,
        victim: &CardInstance,
        policy: EnhancementBehaviorMagePolicy,
    ) -> EngineResult<f64> {
        let mut count = 0.0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.mage_policy == Some(policy))
                })
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&victim.controller_seat)
            {
                count += 1.0;
            }
        }
        Ok(count)
    }

    // ts: tableCharacterResistance (stats.ts)
    fn table_character_resistance(
        &self,
        card: &CardInstance,
        mut trace: Option<&mut ResistanceTrace<'_>>,
    ) -> EngineResult<f64> {
        let definition = self.def(card)?;
        if !on_table(card) || definition.primary_type != CardType::Character {
            return Ok(0.0);
        }
        let reader = self.reader();
        let mut council = 0.0;
        for rule in reader.council_ambassador_policies(card)? {
            council += number(rule.resistance);
        }
        if council != 0.0 && !council.is_nan() {
            // The first in-play agenda of the seat that is a home council, as TypeScript finds it.
            let mut council_source = None;
            for source in self.state.instances.values() {
                if source.zone != ZoneName::Agenda
                    || inactive_character_body(source)
                    || hive_dormant_attachment(&self.state, source)
                    || source.controller_seat != card.controller_seat
                    || source.face_down
                    || reader.card_text_blanked(source)?
                {
                    continue;
                }
                let Some(definition) = reader.effective_catalog_definition(source)? else {
                    continue;
                };
                let behavior = get_behavior(
                    definition
                        .behavior_refs_by_ruleset
                        .get(&self.state.manifest.ruleset_id)
                        .map(String::as_str),
                )?;
                if behavior
                    .as_ref()
                    .and_then(|b| b.agenda.as_ref())
                    .is_some_and(|agenda| agenda.home_council.is_some())
                {
                    council_source = Some(source);
                    break;
                }
            }
            emit(
                trace.as_deref_mut(),
                council_source,
                council,
                Some("Council ambassador protection"),
                "resistance",
            )?;
        }
        let mut total = council;
        for (source, effect) in reader.table_enhancements()? {
            let Some(members) = effect
                .character_trait_aura
                .as_ref()
                .and_then(|aura| aura.resist_members.as_ref())
            else {
                continue;
            };
            if !reader.has_character_trait(Some(card), &definition, &members.r#trait)? {
                continue;
            }
            let mut count = 0.0_f64;
            for member in self.state.instances.values() {
                if on_table(member)
                    && reader.has_character_trait(
                        Some(member),
                        self.def(member)?.as_ref(),
                        &members.r#trait,
                    )?
                {
                    count += 1.0;
                }
            }
            let amount = (count / members.per.0).floor();
            total += amount;
            emit(
                trace.as_deref_mut(),
                Some(source),
                amount,
                Some(&format!("From {} characters in play", members.r#trait)),
                "resistance",
            )?;
        }
        Ok(total)
    }

    pub(crate) fn table_character_resistance_value(
        &self,
        card: &CardInstance,
    ) -> EngineResult<f64> {
        self.table_character_resistance(card, None)
    }

    // ts: Engine.outgoingDamage
    pub(crate) fn outgoing_damage(
        &self,
        card: &CardInstance,
        ability: impl Into<StatAbility>,
    ) -> EngineResult<f64> {
        if card.neutralized {
            return Ok(0.0);
        }
        let mut total =
            self.reader()
                .current_ability(card, self.def(card)?.as_ref(), ability)?;
        let per_fleet = if self.host_text_blanked(card)? {
            0.0
        } else {
            number(self.behavior(card)?.and_then(|b| {
                b.fleet
                    .as_ref()?
                    .attack_bonus_per_other_fleet_neutralized_this_turn
            }))
        };
        if per_fleet != 0.0 {
            let mut count = 0.0;
            for other in self.state.instances.values() {
                if other.id != card.id
                    && other.controller_seat == card.controller_seat
                    && self.in_play(other)
                    && self.def(other)?.primary_type == CardType::Fleet
                    && other.neutralized_at_turn == Some(self.state.turn)
                    && other
                        .neutralized_at_generation
                        .is_none_or(|generation| generation == Some(other.entry_generation))
                {
                    count += 1.0;
                }
            }
            total += per_fleet * count;
        }
        for enhancement in self.active_host_enhancements(card)? {
            if let Some(bonus) = enhancement.host_attack_outgoing_per_mark.as_ref() {
                total += mark_in(&card.marks, bonus.mark) * bonus.amount as f64;
            }
        }
        Ok(total)
    }

    // ts: Engine.agendaFleetAttackBonus
    pub(crate) fn agenda_fleet_attack_bonus(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        if self.def(attacker)?.primary_type != CardType::Fleet
            || self.def(target)?.primary_type != CardType::Fleet
        {
            return Ok(0.0);
        }
        let target_definition = self.def(target)?;
        let loyalties = self
            .reader()
            .effective_loyalties(target, target_definition.as_ref())?;
        let mut total = 0.0;
        for source in controlled(&self.state.instances, &attacker.controller_seat) {
            if source.zone != ZoneName::Agenda
                || source.face_down
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(bonus) = behavior
                .as_ref()
                .and_then(|behavior| behavior.agenda.as_ref())
                .and_then(|agenda| agenda.fleet_outgoing_against_races.as_ref())
            else {
                continue;
            };
            if loyalties
                .iter()
                .flatten()
                .any(|race| bonus.races.iter().any(|allowed| allowed == race))
            {
                total += bonus.amount.0;
            }
        }
        Ok(total)
    }

    // ts: Engine.attackOutgoingBonus
    pub(crate) fn attack_outgoing_bonus(&self, card: &CardInstance) -> EngineResult<f64> {
        Ok(card.attack_outgoing_bonus_until_eot.unwrap_or(0) as f64
            + self
                .reader()
                .action_grant_amount(card, ActionGrantKind::Outgoing, None)? as f64)
    }

    // ts: Engine.strifeAttackDamage
    pub(crate) fn strife_attack_damage(
        &self,
        card: &CardInstance,
        recipient: Option<&CardInstance>,
    ) -> EngineResult<f64> {
        let ignored = self.active_turn_rules(TurnRuleKind::IgnoreCharacterStrife);
        let policy = |card: &CardInstance| {
            ignored
                .iter()
                .any(|rule| rule.target_seat.as_deref() == Some(card.controller_seat.as_str()))
        };
        if policy(card) {
            return Ok(0.0);
        }
        if let Some(recipient) = recipient
            && self.def(recipient)?.primary_type == CardType::Character
            && policy(recipient)
        {
            return Ok(0.0);
        }
        let reader = self.reader();
        let context = self.state.attack_context.as_ref();
        if let Some(context) = context
            && context.target_id == card.id
            && let Some(attacker) = self.state.instances.get(&context.attacker_id)
            && reader.elder_fleet_assault_active(attacker)?
        {
            return Ok(0.0);
        }
        let former = if self.host_text_blanked(card)? {
            None
        } else {
            self.behavior(card)?.and_then(|b| {
                b.character
                    .as_ref()?
                    .double_strife_against_former_controller_of
                    .clone()
            })
        };
        let mut doubled = false;
        if let Some(former) = former
            && let Some(recipient) = recipient
            && context.is_some_and(|context| context.attacker_id == card.id)
            && self.def(recipient)?.primary_type == CardType::Character
        {
            doubled = self
                .state
                .named_character_controllers
                .as_ref()
                .and_then(|controllers| controllers.get(&former))
                .is_some_and(|seats| seats.contains(&recipient.controller_seat));
        }
        if reader.action_grant_amount(card, ActionGrantKind::SuppressStrife, None)? > 0 {
            return Ok(0.0);
        }
        Ok(2.0 * self.mark_total(card, MarkName::Strife)? * if doubled { 2.0 } else { 1.0 })
    }

    // ts: Engine.characterAttackModifier; `outgoing` picks the field
    // ts: Engine.gestaltMembers
    pub(crate) fn gestalt_members(
        &self,
        grant: &crate::model::Gestalts,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut members = Vec::new();
        if grant.canceled == Some(true) || grant.turn != self.state.turn {
            return Ok(members);
        }
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == grant.conflict_id) else {
            return Ok(members);
        };
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role == CommitmentRole::Oppose
                && let Some(card) = self.state.instances.get(&entry.instance_id)
                && self.in_play(card)
                && !card.neutralized
                && self.is_teep(card)?
                && !self.instance_psi_corps(card)?
                && !members.iter().any(|member: &&CardInstance| member.id == card.id)
            {
                members.push(card);
            }
        }
        Ok(members)
    }

    pub(crate) fn character_attack_modifier(
        &self,
        card: &CardInstance,
        opponent: Option<&CardInstance>,
        ability: Option<StatAbility>,
        attacking: bool,
        outgoing: bool,
    ) -> EngineResult<f64> {
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let mut conspiracy = 0.0;
        if attacking
            && !blanked
            && character.is_some_and(|c| c.attacking_conspiracy == Some(true))
            && let Some(opponent) = opponent
            && self.def(opponent)?.primary_type == CardType::Character
        {
            conspiracy = self.mark_total(opponent, MarkName::Conspiracy)?;
        }
        let mage_return = if outgoing && !attacking && self.is_techno_mage(card)? {
            2.0 * self.mage_attack_sources(card, EnhancementBehaviorMagePolicy::QuickAnger)?
        } else {
            0.0
        };
        let mut granted = mage_return
            + if outgoing {
                conspiracy
            } else if conspiracy > 0.0 {
                1.0
            } else {
                0.0
            };
        if outgoing && attacking && let Some(opponent) = opponent {
            granted += self.conflict_attack_event_bonus(card, opponent)?;
        }
        let Some(effect) = character
            .filter(|_| !blanked)
            .and_then(|c| c.attack_modifiers.as_ref())
        else {
            return Ok(granted);
        };
        if let Some(name) = effect.require_trait.as_deref()
            && !self
                .reader()
                .has_character_trait(Some(card), self.def(card)?.as_ref(), name)?
        {
            return Ok(granted);
        }
        if effect.opponent_not_controller_race == Some(true) {
            let Some(opponent) = opponent else {
                return Ok(granted);
            };
            let race = &faction(&self.state, &card.controller_seat)?.race;
            if self.loyal_to(opponent, Some(race))? {
                return Ok(granted);
            }
        }
        if effect.ability.is_some_and(|wanted| ability.is_none_or(|ability| ability != wanted))
            || (effect.attacker_only == Some(true) && !attacking)
        {
            return Ok(granted);
        }
        if let Some(race) = effect.opponent_race.as_deref() {
            match opponent {
                Some(opponent) if self.loyal_to(opponent, Some(race))? => {}
                _ => return Ok(granted),
            }
        }
        if let Some(wanted) = effect.opponent_type.as_ref() {
            match opponent {
                Some(opponent) if js_name(&self.def(opponent)?.primary_type) == js_name(wanted) => {}
                _ => return Ok(granted),
            }
        }
        granted += number(if outgoing {
            effect.outgoing
        } else {
            effect.resist
        });
        Ok(granted)
    }
}
