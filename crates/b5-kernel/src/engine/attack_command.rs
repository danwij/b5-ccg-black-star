//! The Action Round's `attack:` answer: `attack`, `beginAttackDamage`, `resolveAttackDamage` and
//! the damage batch, for an attack on a participant of an initiated conflict or an ordinary,
//! special or granted attack outside a conflict, alone or within a joint attack
//! (`coordinated_fire.rs`). Ability and conversion choices, damage
//! protections, interruptions and the card effects on this path are reported
//! as untranslated. The window before the damage opens in `response_window.rs`; other response
//! windows are untranslated.
//!
//! Each guard fails when a card or record that could make TypeScript act is present, which is
//! stricter than TypeScript's own condition.

use super::{
    Engine,
    attack_damage::Packet,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{at, at_mut, controlled, faction, safe_integer},
    response_window::AboutToAttack,
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    AbilityName, AttackDamageBatch, AttackDamageStage, CardInstance, CardType, CommitmentRole,
    ContingencyBehaviorDamageResponse, DamageProposal,
    EnhancementBehaviorFleetPolicy,
    ContinuityCardPolicy, ForeignCharacterActionKind, NativeCharacterActionKind, OngoingCardPolicy,
    SevereOrNormal,
    IdGeneration, SpecialAttackSpecRetaliation, TurnRuleKind, ZoneName, js::contains_word_ignore_ascii_case,
    MarkName, PendingChoice,
};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// A record of the typed state, built from the object TypeScript writes.
fn record<T: DeserializeOwned>(what: &str, value: Value) -> EngineResult<T> {
    serde_json::from_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("{what}: {error}")))
}

fn text<T: serde::Serialize>(value: T) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("an attack record: {error}")))
}

/// The marks an attacked character may purge from its attacker.
const PURGED_ATTACKER_MARKS: [MarkName; 5] = [
    MarkName::Destiny,
    MarkName::Conspiracy,
    MarkName::Strife,
    MarkName::Shadow,
    MarkName::Vorlon,
];

/// The attacker, the attacked card and the conflict (or `outside`) named by an `attack:` option.
#[derive(Debug, Clone)]
struct Attack {
    actor: String,
    option: String,
    attacker: String,
    target: String,
    conflict: String,
}

#[derive(Debug, Clone)]
pub(super) struct DamageContingencyOption {
    pub(super) id: String,
    pub(super) source_id: String,
    pub(super) recipient_id: String,
    pub(super) source_generation: i64,
    pub(super) recipient_generation: i64,
    /// The card rotated as the protection's cost (`rotate`).
    pub(super) rotate_id: String,
    mandatory: bool,
    no_rotation: bool,
    /// A damage-response contingency rather than a protector.
    pub(super) contingency: bool,
}

impl Attack {
    fn outside(&self) -> bool {
        self.conflict == "outside" || self.special().is_some()
    }

    /// `None` for an ordinary attack, else whether the special attack is a granted one.
    fn special(&self) -> Option<bool> {
        match self.conflict.as_str() {
            "special" => Some(false),
            "granted" => Some(true),
            _ => None,
        }
    }

    fn parse(actor: &str, option: &str) -> Self {
        let mut parts = option.split(':').skip(1);
        let mut next = || parts.next().unwrap_or("").to_owned();
        Self {
            actor: actor.to_owned(),
            option: option.to_owned(),
            attacker: next(),
            target: next(),
            conflict: next(),
        }
    }
}

impl Engine {
    fn attack_card(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or(EngineError::Rejected("That attack is not legal.".to_owned()))
    }

    fn attack_card_mut(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("attack: a card"))
    }

    fn conflict_index(&self, id: &str) -> EngineResult<usize> {
        self.state
            .conflicts
            .iter()
            .position(|conflict| conflict.id == id)
            .ok_or(EngineError::Rejected("That attack is not legal.".to_owned()))
    }

    /// The index of the attacked conflict; none outside a conflict.
    fn attacked_conflict(&self, attack: &Attack) -> EngineResult<Option<usize>> {
        if attack.outside() {
            return Ok(None);
        }
        self.conflict_index(&attack.conflict).map(Some)
    }

    fn conflict_at(&self, index: usize) -> EngineResult<&crate::model::ConflictState> {
        at(&self.state.conflicts, index, "attack: the conflict")
    }

    fn conflict_at_mut(&mut self, index: usize) -> EngineResult<&mut crate::model::ConflictState> {
        at_mut(&mut self.state.conflicts, index, "attack: the conflict")
    }

    /// Whether some card in play, with live text, satisfies the behavior test.
    fn any_live(
        &self,
        test: impl Fn(&crate::model::Behavior) -> bool,
    ) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| test(&b))
                && !self.host_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// A face-down attached card, which a contingency trigger might reveal.
    fn face_down_contingency(&self) -> bool {
        self.state.instances.values().any(|card| {
            card.face_down
                && card
                    .attached_to
                    .as_deref()
                    .is_some_and(|host| !host.is_empty())
        })
    }

    // ts: Engine.ongoingConsent, for an attack
    /// Only a protected Exodus fleet or Galen's ship of another seat asks for consent, which is
    /// not translated.
    pub(crate) fn attack_consent_guard(&self, actor: &str, option: &str) -> EngineResult<()> {
        let target = option.split(':').nth(2).unwrap_or("");
        let Some(card) = self.state.instances.get(target) else {
            return Ok(());
        };
        guard(
            card.controller_seat != actor
                && self.in_play(card)
                && !self.host_text_blanked(card)?
                && matches!(
                    self.ongoing_kind(card)?,
                    Some(OngoingCardPolicy::Exodus | OngoingCardPolicy::GalenShip)
                ),
            "ongoingConsent",
        )
    }

    // ts: Engine.activateParticipationBans and Engine.actionOptionBanned, then Engine.attack
    pub(crate) fn attack_option(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        guard(
            self.state
                .participation_effects
                .iter()
                .flatten()
                .any(|effect| effect.source_seat == actor && !self.milashi_participation_effect(effect)),
            "activateParticipationBans",
        )?;
        if self.action_option_banned(option)? {
            return rejected("That canceled action cannot be repeated this turn.");
        }
        if self.bogged_down(actor) {
            return rejected("You can only pass for the rest of this turn (Bogged Down).");
        }
        self.attack(actor, option)
    }

    /// An attack on a copy, from any state: the probe's whole attack command.
    pub(crate) fn probe_attack(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.state.pending = None;
        self.attack(actor, option)
    }

    /// `collarGunPermission` for an attack.
    fn collar_gun_guard(&self, attack: &Attack) -> EngineResult<()> {
        for source in self.state.instances.values() {
            guard(
                self.in_play(source)
                    && source.attached_to.as_deref() == Some(attack.attacker.as_str())
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.collar_gun == Some(true))
                    }),
                "collarGunPermission",
            )?;
        }
        Ok(())
    }

    // ts: Engine.attack
    fn attack(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.attack_with(actor, option, None)
    }

    /// `attack` with the effective ability a tied special attack's target already chose.
    pub(crate) fn attack_with(
        &mut self,
        actor: &str,
        option: &str,
        selected: Option<AbilityName>,
    ) -> EngineResult<()> {
        let attack = Attack::parse(actor, option);
        self.collar_gun_guard(&attack)?;
        let attacker = self.attack_card(&attack.attacker)?;
        let character = self.def(attacker)?.primary_type == CardType::Character;
        let generation = attacker.entry_generation;
        let current = self
            .context
            .native_character_actor
            .as_ref()
            .is_some_and(|native| {
                native.id == attack.attacker
                    && native.generation == generation
                    && native.kind == NativeCharacterActionKind::Attack
            });
        if character && !current {
            let performer = super::NativeOffer {
                actor: actor.to_owned(),
                id: attack.attacker.clone(),
                generation,
                kind: NativeCharacterActionKind::Attack,
                conflict_id: None,
                payment_key: None,
            };
            self.with_native_character_actor(performer, None, |engine| {
                engine.attack_with(actor, option, selected)
            })?;
            return Ok(());
        }
        let attacker = self.attack_card(&attack.attacker)?;
        if self.action_banned(attacker, "attack")? {
            return rejected("That canceled attack cannot repeat.");
        }
        guard(self.state.tactical_attack.is_some(), "tacticalAttackPermission")?;
        // `interruptionAttackAllowed`
        guard(
            self.state
                .attack_interruptions
                .as_ref()
                .is_some_and(|frames| !frames.is_empty()),
            "attack: an interrupting attack",
        )?;
        guard(
            (attacker.controller_seat != actor && !self.pawn_attack_authority(actor, attacker))
                || !self.foreign_character_frames().is_empty()
                || super::blanking::unstuck_placeholder(Some(attacker)),
            "attack: another controller",
        )?;
        let conflict = self
            .attacked_conflict(&attack)?
            .map(|index| self.conflict_at(index))
            .transpose()?;
        let target = self.attack_card(&attack.target)?;
        let targets = match conflict {
            Some(conflict) => self.calculate_attack_targets(
                attacker,
                conflict,
                actor,
                self.coordinated_registration(attacker, target),
                None,
            )?,
            None => self.outside_targets_of(attacker, actor, attack.special())?,
        };
        if !targets.iter().any(|entry| entry.id == target.id) {
            return rejected("That attack is not legal.");
        }
        let responsible = self.monitored_responsible_actor(actor, Some(attacker));
        self.monitored_assert(
            &responsible,
            &super::monitored_contracts::Action::Attack {
                fleet_target: self.def(target)?.primary_type == CardType::Fleet,
                target_controller: target.controller_seat.clone(),
            },
        )?;
        // `ensureMasterPermission`
        if let Some(conflict) = conflict
            && !self.citizen_permission(attacker)?
        {
            guard(
                !self
                    .continuity_sources(ContinuityCardPolicy::MasterManipulation, true)?
                    .is_empty()
                    || !self.participation_text_allows(attacker, conflict, false)?,
                "ensureMasterPermission",
            )?;
        }
        // `requestMediaPermission`
        if let Some(conflict) = conflict
            && actor != conflict.initiator_seat
        {
            for source in self.sponsorship_discount_sources(&conflict.initiator_seat)? {
                guard(
                    self.behavior(source)?.is_some_and(|b| {
                        b.enhancement.as_ref().is_some_and(|e| {
                            e.sponsorship_discount.as_ref().is_some_and(|d| {
                                d.media_participation_permission == Some(true)
                            })
                        })
                    }),
                    "requestMediaPermission",
                )?;
            }
        }
        let special_abilities = match attack.special() {
            Some(granted) => self.special_attack_abilities(attacker, target, granted)?,
            None => Vec::new(),
        };
        if special_abilities.len() > 1 && selected.is_none() {
            let (attacker, target) = (attacker.id.clone(), target.id.clone());
            return self.prompt_special_attack_ability(
                actor,
                option,
                &attacker,
                &target,
                &special_abilities,
            );
        }
        let effective = match conflict {
            Some(conflict) => self.attack_effective_abilities(target, conflict, attacker)?,
            None if !special_abilities.is_empty() => special_abilities,
            None => self.retaliation_attack_abilities(attacker, target, actor)?,
        };
        if selected.is_some_and(|ability| !effective.contains(&ability)) {
            return rejected("That attack ability is no longer legal.");
        }
        guard(selected.is_none() && effective.len() > 1, "attack: an ability choice")?;
        let Some(effective) = selected.or_else(|| effective.first().copied()) else {
            return unsupported("attack: no ability");
        };
        let sources = self.attack_use_sources(attacker, effective, target)?;
        guard(sources.len() > 1, "attack: an ability source choice")?;
        let Some(source) = sources.first().copied() else {
            return unsupported("attack: no ability source");
        };
        // `combatConversion(target, attacker)` offers the return ability.
        guard(
            self.combat_conversion(target, attacker)?
                .is_some_and(|(_, counts_as)| counts_as == effective),
            "attack: a return ability choice",
        )?;
        // `optionalHalfFleetSource`
        if self.def(target)?.primary_type == CardType::Fleet
            && let Some(race) = self.race(target)?
        {
            guard(
                self.any_live(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.optional_half_damage_attacked_fleet_race.as_deref() == Some(race.as_str())
                    })
                })?,
                "optionalHalfFleetSource",
            )?;
        }
        self.begin_attack_damage(&attack, source, effective)
    }

    // ts: Engine.combatConversion
    pub(super) fn combat_conversion(
        &self,
        card: &CardInstance,
        opponent: &CardInstance,
    ) -> EngineResult<Option<(AbilityName, AbilityName)>> {
        if self.host_text_blanked(card)? {
            return Ok(None);
        }
        let Some(spec) = self.behavior(card)?.and_then(|b| {
            b.character
                .as_ref()?
                .combat_conversion_against_teep
                .clone()
        }) else {
            return Ok(None);
        };
        let definition = self.def(opponent)?;
        Ok((definition.primary_type == CardType::Character
            && self.reader().pre_damage_ability(
                opponent,
                &definition,
                AbilityName::Psi,
                &[],
            )? > 0.0)
            .then_some((spec.source, spec.r#as)))
    }

    // ts: Engine.beginAttackDamage, without a special attack
    fn begin_attack_damage(
        &mut self,
        attack: &Attack,
        source: AbilityName,
        ability: AbilityName,
    ) -> EngineResult<()> {
        let actor = attack.actor.as_str();
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let index = self.attacked_conflict(attack)?;
        let attacker_type = self.def(attacker)?.primary_type;
        let target_type = self.def(target)?.primary_type;
        if attack.outside()
            && !self
                .outside_targets_of(attacker, actor, attack.special())?
                .iter()
                .any(|entry| entry.id == target.id)
        {
            return rejected("That outside attack is no longer legal.");
        }
        let source = if source == AbilityName::Psi
            && ability != AbilityName::Psi
            && self.snapshot_half_psi(&attack.attacker, ability)?
        {
            ability
        } else {
            source
        };
        let target = self.attack_card(&attack.target)?;
        // `ongoingParticipationFee`
        if index.is_some() {
            for card in self.state.instances.values() {
                guard(
                    self.in_play(card)
                        && self.ongoing_kind(card)? == Some(OngoingCardPolicy::Irrelevant),
                    "ongoingIrrelevantFee",
                )?;
            }
        }
        let target_controller = target.controller_seat.clone();
        // ts: Engine.noteTrapAttack, before rotation or damage
        if attacker_type == CardType::Fleet && target_type == CardType::Fleet {
            let attacker = self.attack_card(&attack.attacker)?;
            let attacker_entry = IdGeneration {
                id: attacker.id.clone(),
                generation: attacker.entry_generation,
            };
            let target_entry = IdGeneration {
                id: target.id.clone(),
                generation: target.entry_generation,
            };
            let attacker_controller = attacker.controller_seat.clone();
            for trap in self.state.trap_attacks.iter_mut().flatten() {
                if trap.turn == self.state.turn
                    && trap.actor == attacker_controller
                    && trap.initiator == target_controller
                    && trap.targets.contains(&target_entry)
                    && !trap.attackers.contains(&attacker_entry)
                {
                    trap.attackers.push(attacker_entry.clone());
                }
            }
        }
        self.raise_attacker_unrest(attack)?;
        if let Some(granted) = attack.special() {
            self.pay_special_attack(attack, granted, ability)?;
        }
        if attack.outside() && attacker_type == CardType::Fleet && target_type == CardType::Fleet {
            self.raise_led_fleet_tension(attack)?;
        }
        // The event that starts a joint attack has already rotated both fleets.
        if !self.coordinated_registration(
            self.attack_card(&attack.attacker)?,
            self.attack_card(&attack.target)?,
        ) {
            self.rotate_attacker(&attack.attacker)?;
            if attacker_type == CardType::Fleet && let Some(index) = index {
                let conflict = self.conflict_at(index)?.clone();
                self.apply_fleet_entry_hazards(&conflict, &attack.attacker)?;
            }
        }
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        if attacker_type == CardType::Fleet
            && (attacker.neutralized
                || !self.in_play(attacker)
                || target.neutralized
                || !self.in_play(target))
        {
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let controller = attacker.controller_seat.clone();
        if let Some(index) = index {
            let entry = record(
                "a conflict attack",
                json!({
                    "attackerSeat": controller,
                    "targetSeat": target_controller,
                    "targetType": text(target_type)?,
                }),
            )?;
            self.conflict_at_mut(index)?
                .attacks
                .get_or_insert_default()
                .push(entry);
        }
        // `checkRelationship`
        for card in self.state.instances.values() {
            guard(
                self.in_play(card)
                    && card.attached_to.as_deref() == Some(attack.attacker.as_str())
                    && card.controller_seat == target_controller
                    && self.behavior(card)?.is_some_and(|b| {
                        b.aftermath.as_ref().is_some_and(|a| {
                            a.recovery_service
                                .as_ref()
                                .and_then(super::sponsor_costs::js_name)
                                .as_deref()
                                == Some("relationship")
                        })
                    }),
                "checkRelationship",
            )?;
        }
        let mut discarded = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(attack.attacker.as_str())
                && self.in_play(card)
                && !card.neutralized
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.aftermath
                        .as_ref()
                        .is_some_and(|a| a.discard_on_host_attack == Some(true))
                })
            {
                discarded.push(card.id.clone());
            }
        }
        for id in discarded {
            self.remove_instance(&id, ZoneName::Discard)?;
            self.attack_card_mut(&id)?.face_down = false;
        }
        self.reconcile_fleet_attack_marks()?;
        let action = self.begin_card_action(&attack.attacker, "attack")?;
        // The combat conversions this attack uses last for the turn.
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let turn = self.state.turn;
        let conversion = self
            .combat_conversion(attacker, target)?
            .filter(|(from, counts_as)| {
                *counts_as == ability
                    && source == *from
                    && !attacker.ability_conversions.iter().flatten().any(|grant| {
                        grant.source == *from
                            && grant.r#as == ability
                            && grant.until_turn == turn
                    })
            });
        if let Some((from, _)) = conversion {
            let grant = record(
                "an ability conversion",
                json!({
                    "source": text(from)?,
                    "as": text(ability)?,
                    "untilTurn": turn,
                    "cardActionId": action,
                }),
            )?;
            self.attack_card_mut(&attack.attacker)?
                .ability_conversions
                .get_or_insert_default()
                .push(grant);
        }
        let mut prior = Vec::new();
        if let Some(index) = index {
            let conflict = self.conflict_at(index)?;
            prior = conflict.commitments.clone();
            let skirmish = conflict.declaration_blanked_at_reveal != Some(true)
                && get_behavior(Some(&conflict.behavior_id))?
                    .and_then(|b| b.conflict.as_ref().and_then(|c| c.racial_fleet_skirmish))
                    == Some(true)
                && self.skirmish_role_allowed(
                    self.attack_card(&attack.attacker)?,
                    conflict,
                    crate::model::SupportOrOppose::Support,
                )?;
            let side = if skirmish { conflict.initiator_seat.clone() } else { controller.clone() };
            let commitment = record(
                "an attack commitment",
                json!({
                    "instanceId": attack.attacker,
                    "seatId": controller,
                    "sideSeat": side,
                    "role": "attack",
                    "sourceAbility": text(source)?,
                    "asAbility": text(ability)?,
                }),
            )?;
            self.conflict_at_mut(index)?.commitments.push(commitment);
            self.apply_participation_entry(index, &attack.attacker, true, Some(CommitmentRole::Attack))?;
            self.join_fleet_leaders(index, &attack.attacker)?;
        }
        let attacker = self.attack_card(&attack.attacker)?;
        if attacker.neutralized {
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        self.record_attack(attack, source, ability, prior)?;
        // `combatSearchMainGun`
        let attacker = self.attack_card(&attack.attacker)?;
        if attacker_type == CardType::Fleet && target_type == CardType::Fleet {
            for card in self.reader().host_effect_sources(attacker)? {
                guard(
                    self.behavior(card)?.is_some_and(|b| {
                        b.enhancement
                            .as_ref()
                            .is_some_and(|e| e.combat_search_policy.is_some())
                            || b.aftermath
                                .as_ref()
                                .is_some_and(|a| a.combat_search_policy.is_some())
                    }),
                    "combatSearchMainGun",
                )?;
            }
        }
        guard(
            target_type == CardType::Location && attacker_type == CardType::Fleet,
            "applyMassDriversUse",
        )?;
        if self.register_joint_attack()? || self.prompt_fleet_withdrawal()? {
            return Ok(());
        }
        let about = AboutToAttack {
            attacker: &attack.attacker,
            target: &attack.target,
            conflict: &attack.conflict,
        };
        if self.any_pre_attack_response(&about)? {
            return self.open_pre_attack_responses();
        }
        self.resolve_attack_damage(attack, AttackStage::Initial)
    }

    /// ts: `beginAttackDamage`, `attackerUnrestOnAttacked`
    fn raise_attacker_unrest(&mut self, attack: &Attack) -> EngineResult<()> {
        let target = self.attack_card(&attack.target)?;
        if self.host_text_blanked(target)? {
            return Ok(());
        }
        let Some(unrest) = self
            .behavior(target)?
            .and_then(|b| b.character.as_ref().and_then(|c| c.attacker_unrest_on_attacked))
            .filter(|unrest| unrest.0 != 0.0)
        else {
            return Ok(());
        };
        let seat = self.attack_card(&attack.attacker)?.controller_seat.clone();
        let before = faction(&self.state, &seat)?.unrest;
        self.set_unrest(&seat, before as f64 + unrest.0, "", &attack.actor)?;
        let after = faction(&self.state, &seat)?.unrest;
        self.record_unrest_change(&seat, after - before)
    }

    /// ts: `beginAttackDamage`, the tensions a led fleet's permission raises outside a conflict
    fn raise_led_fleet_tension(&mut self, attack: &Attack) -> EngineResult<()> {
        let mut pairs: Vec<(String, String)> = Vec::new();
        for (led, other) in [(&attack.attacker, &attack.target), (&attack.target, &attack.attacker)] {
            for leader in leaders_for_fleet(&self.state, led) {
                if !self.in_play(leader) || self.host_text_blanked(leader)? {
                    continue;
                }
                if let Some(permission) = self
                    .behavior(leader)?
                    .and_then(|b| b.character.as_ref()?.led_fleet_reciprocal_attack.clone())
                    && self.loyal_to(self.attack_card(other)?, Some(&permission.race))?
                    && !pairs.contains(&permission.tension_races)
                {
                    pairs.push(permission.tension_races);
                }
            }
        }
        let causer = self.attack_card(&attack.attacker)?.controller_seat.clone();
        for (first, second) in pairs {
            for (from, to) in [(&first, &second), (&second, &first)] {
                let key = super::sponsor_costs::tension_key(from, to);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                let after = self.set_tension(&key, before + 1.0, Some(&causer))?;
                self.record_tension_change(&key, after as f64 - before)?;
            }
        }
        Ok(())
    }

    // ts: Engine.resolveAttackDamage, `afterAttackedPurgeMark`
    /// Whether the attacked character's controller was asked to purge a mark of the attacker.
    fn prompt_attacked_purge(&mut self, attack: &Attack) -> EngineResult<bool> {
        let (attacker, target) = (self.attack_card(&attack.attacker)?, self.attack_card(&attack.target)?);
        if self.state.attack_context.as_ref().is_some_and(|context| context.wush_purge_done == Some(true))
            || !self.purges_attacker(target)?
            || self.def(attacker)?.primary_type != CardType::Character
            || !self.in_play(attacker)
        {
            return Ok(false);
        }
        let mut options = vec![json!({"id": "decline", "label": "Purge no mark"})];
        for mark in PURGED_ATTACKER_MARKS {
            if !self.purge_mark_blocked(mark)?
                && self.simple_purgeable_total(attacker, mark)? >= self.required_purge(1.0)?
            {
                let id = text(mark)?;
                let label = format!("Purge one {} Mark", id.as_str().unwrap_or_default());
                options.push(json!({"id": id, "label": label}));
            }
        }
        let resume = super::helpers::literal(json!({
            "flow": "wush-purge", "actor": attack.actor, "option": attack.option,
            "forceHalfOnTarget": self.state.attack_context.as_ref().and_then(|c| c.force_half_on_target).unwrap_or(false),
            "attackerId": attacker.id, "attackerGeneration": attacker.entry_generation,
            "targetId": target.id, "targetGeneration": target.entry_generation,
        }))?;
        let partial = json!({
            "questionSourceId": target.id, "chooserSeat": target.controller_seat, "kind": "list",
            "optional": true, "visibility": "public",
            "prompt": "Purge a non-Doom mark from the attacker?",
            "publicPrompt": format!("{} may purge an attacker's mark.", self.def(target)?.name),
            "options": options, "min": 1, "max": 1,
        });
        if let Some(context) = self.state.attack_context.as_mut() {
            context.wush_purge_done = Some(true);
        }
        if options.len() == 1 {
            return Ok(false);
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    fn purges_attacker(&self, target: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(target)
            && !self.host_text_blanked(target)?
            && self.behavior(target)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| c.after_attacked_purge_mark == Some(true))
            }))
    }

    // ts: Engine.resolveOption, the wush-purge flow
    pub(super) fn finish_attacked_purge(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let field = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let generation = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let (attacker_id, target_id) = (field("attackerId"), field("targetId"));
        let current = match (self.state.instances.get(&attacker_id), self.state.instances.get(&target_id)) {
            (Some(attacker), Some(target)) => {
                Some(attacker.entry_generation) == generation("attackerGeneration")
                    && Some(target.entry_generation) == generation("targetGeneration")
                    && self.in_play(attacker)
                    && self.purges_attacker(target)?
                    && target.controller_seat == actor
                    && self.state.attack_context.as_ref().is_some_and(|c| c.attacker_id == attacker_id)
            }
            _ => false,
        };
        if !current {
            return rejected("The attacked character or attacker changed.");
        }
        if option != "decline" {
            let mut legal = false;
            for mark in PURGED_ATTACKER_MARKS {
                legal |= text(mark)?.as_str() == Some(option)
                    && !self.purge_mark_blocked(mark)?
                    && self.simple_purgeable_total(self.attack_card(&attacker_id)?, mark)? > 0.0;
            }
            if !legal {
                return rejected("That mark cannot be purged.");
            }
            let op = json!({"op": "removeMark", "mark": option, "amount": 1});
            self.purge_mark(&target_id, &op, &[attacker_id])?;
        }
        self.finish_attack_damage(&field("actor"), &field("option"))
    }

    /// ts: `resolveAttackDamage`, `afterSurvivingAttackAbility`
    fn gain_survivor_ability(&mut self, id: &str) -> EngineResult<()> {
        let card = self.attack_card(id)?;
        if self.host_text_blanked(card)? {
            return Ok(());
        }
        let Some(gain) = self
            .behavior(card)?
            .and_then(|b| b.character.as_ref()?.after_surviving_attack_ability.clone())
        else {
            return Ok(());
        };
        if card.neutralized
            || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            || self.host_blocks_ability_increases(card)?
        {
            return Ok(());
        }
        let effect = record(
            "a survivor's ability",
            json!({
                "sourceId": id, "ability": gain.ability, "amount": gain.amount,
                "until": "permanent", "createsPsi": false,
            }),
        )?;
        self.attack_card_mut(id)?.continuous.push(effect);
        Ok(())
    }

    // ts: the special attack costs of Engine.beginAttackDamage
    fn pay_special_attack(
        &mut self,
        attack: &Attack,
        granted: bool,
        ability: AbilityName,
    ) -> EngineResult<()> {
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let Some(spec) = self.special_attack_spec(attacker, granted)? else {
            return Ok(());
        };
        // The hand cards are chosen at a `special-attack-discard` prompt.
        guard(
            spec.discard_hand.is_some_and(|cards| cards.0 != 0.0),
            "special attack: discard hand",
        )?;
        if !self
            .special_attack_abilities(attacker, target, granted)?
            .contains(&ability)
        {
            return Ok(());
        }
        let seat = target.controller_seat.clone();
        if let Some(error) = self.pay_influence(&attack.actor, spec.cost.map_or(0.0, |n| n.0))? {
            return rejected(&error);
        }
        let Some(retaliation) = spec.retaliation else {
            return Ok(());
        };
        let attacker = self.attack_card_mut(&attack.attacker)?;
        let mut grant = json!({
            "generation": attacker.entry_generation,
            "ability": text(ability)?,
        });
        let seat = (retaliation == SpecialAttackSpecRetaliation::TargetFaction).then_some(seat);
        if let Some(seat) = &seat
            && let Some(fields) = grant.as_object_mut()
        {
            fields.insert("seat".to_owned(), json!(seat));
        }
        let generation = attacker.entry_generation;
        let grants = attacker.special_retaliations.get_or_insert_default();
        if !grants
            .iter()
            .any(|g| g.generation == generation && g.ability == ability && g.seat == seat)
        {
            grants.push(record("a special retaliation", grant)?);
        }
        Ok(())
    }

    // ts: Engine.rotateCard and Engine.markRotated, for an attacker
    fn rotate_attacker(&mut self, id: &str) -> EngineResult<()> {
        let card = self.attack_card(id)?;
        guard(
            self.context.effect_application.is_some(),
            "rotateCard: during an effect",
        )?;
        guard(card.rotated, "rotateCard: a rotated attacker")?;
        guard(
            self.host_rotate_influence_cost(card)? > 0.0,
            "rotateCard: a rotation cost",
        )?;
        guard(
            self.state.monitored_fulfillment.is_some(),
            "markRotated: a monitored fulfillment",
        )?;
        guard(
            self.state.phase == crate::model::PhaseName::Draw,
            "markRotated: the Draw round",
        )?;
        let definition = self.def(card)?;
        let character = card.converted_card_type.map_or(
            definition.primary_type == CardType::Character,
            |converted| serde_json::to_value(converted).is_ok_and(|value| value == "character"),
        );
        if self.is_techno_mage(card)? {
            for source in controlled(&self.state.instances, &card.controller_seat) {
                guard(
                    self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.ready_mage_after_action == Some(true))
                        }),
                    "markRotated: a Techno-mage ready offer",
                )?;
            }
        }
        for attached in self.state.instances.values() {
            guard(
                attached.attached_to.as_deref() == Some(id)
                    && !attached.neutralized
                    && self.in_play(attached)
                    && self.behavior(attached)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .and_then(|a| a.host_damage_when_rotated)
                            .is_some()
                    }),
                "applyHostDamageWhenRotated",
            )?;
        }
        guard(
            self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.gain_influence_when_rotated.is_some())
            }),
            "rotateCard: influence for a rotation",
        )?;
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let card = self.attack_card_mut(id)?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        let generation = card.entry_generation;
        if character {
            let rotation = record(
                "a character rotation",
                json!({
                    "id": id,
                    "generation": generation,
                    "turn": turn,
                    "sequence": sequence,
                }),
            )?;
            let rotations = self.state.native_character_rotations.get_or_insert_default();
            rotations.retain(|rotation| rotation.turn >= turn - 1);
            rotations.push(rotation);
        }
        self.apply_doom_rotation_damage(id)?;
        Ok(())
    }

    // ts: beginCardAction (action-lifetime.ts)
    pub(crate) fn begin_card_action(&mut self, id: &str, key: &str) -> EngineResult<String> {
        let card = self.attack_card(id)?;
        guard(card.leaders_world_theo.is_some(), "beginCardAction: Theo")?;
        let action_id = format!("card-action-{}", self.state.next_serial);
        let mut value = json!({
            "id": action_id,
            "sourceId": card.id,
            "generation": card.entry_generation,
            "turn": self.state.turn,
            "key": key,
            "canceled": false,
            "preserved": false,
        });
        if card.rotated
            && let Some(sequence) = card.rotation_sequence
            && let Some(fields) = value.as_object_mut()
        {
            fields.insert("rotationSequence".to_owned(), json!(sequence));
        }
        self.state.next_serial += 1;
        let action = record("a card action", value)?;
        self.state
            .source_actions
            .get_or_insert_default()
            .push(action);
        Ok(action_id)
    }

    // ts: latestCardAction (action-lifetime.ts)
    pub(crate) fn latest_card_action(&self, id: &str, generation: i64) -> Option<&crate::model::CardActionRecord> {
        self.state
            .source_actions
            .iter()
            .flatten()
            .rev()
            .find(|action| action.source_id == id && action.generation == generation)
    }

    // ts: Engine.unitedFleetAttackBonus
    pub(super) fn united_fleet_attack_bonus(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        if self.def(attacker)?.primary_type != CardType::Fleet
            || self.def(target)?.primary_type != CardType::Fleet
            || attacker.neutralized
            || self.host_text_blanked(attacker)?
            || self.united_fleet(attacker)?
                != Some(crate::model::FleetBehaviorUnitedFleet::ElderMarkAttackDamage)
        {
            return Ok(0.0);
        }
        let seat = faction(&self.state, &target.controller_seat)?;
        Ok(self.faction_mark_total(seat, MarkName::Shadow)?
            + self.faction_mark_total(seat, MarkName::Vorlon)?)
    }

    // ts: Engine.applyParticipationEntry, its feint duty
    /// The first of the initiator's cards to join a reinitiated conflict is remembered.
    fn note_feint_first(&mut self, index: usize, id: &str) -> EngineResult<()> {
        let card = self.attack_card(id)?;
        let generation = card.entry_generation;
        let controller = &card.controller_seat;
        let conflict = self.conflict_at(index)?;
        let first = conflict.feint_duty_id.is_some()
            && conflict.feint_first.is_none()
            && *controller == conflict.initiator_seat
            && conflict.commitments.iter().any(|entry| {
                entry.instance_id == id
                    && entry.entry_generation.is_none_or(|g| g == generation)
                    && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
            });
        if first {
            let first = super::helpers::literal(serde_json::json!({ "id": id, "generation": generation }))?;
            self.conflict_at_mut(index)?.feint_first = Some(first);
        }
        Ok(())
    }

    // ts: Engine.applyParticipationEntry, for a card that just rotated to attack, support or
    // oppose, and for a leader joining a fleet (`role` none)
    pub(crate) fn apply_participation_entry(
        &mut self,
        index: usize,
        id: &str,
        rotated: bool,
        role: Option<CommitmentRole>,
    ) -> EngineResult<()> {
        self.note_feint_first(index, id)?;
        let card = self.attack_card(id)?;
        let generation = card.entry_generation;
        let controller = card.controller_seat.clone();
        let definition = self.def(card)?;
        let fleet = definition.primary_type == CardType::Fleet;
        let conflict = self.conflict_at(index)?;
        let rule = get_behavior(Some(&conflict.behavior_id))?.and_then(|b| b.conflict.clone());
        let declared = conflict.declaration_blanked_at_reveal != Some(true);
        let open_aggression = declared
            && fleet
            && rule.as_ref().is_some_and(|rule| {
                rule.conflict_policy.as_ref().and_then(super::sponsor_costs::js_name).as_deref()
                    == Some("open-aggression")
            });
        let serum = rotated
            && role == Some(CommitmentRole::Support)
            && rule.as_ref().is_some_and(|rule| {
                rule.multilateral_outcome == Some(crate::model::ConflictBehaviorMultilateralOutcome::Serum)
            })
            && conflict.first_military_support_seat.is_none()
            && conflict.commitments.iter().any(|entry| {
                entry.instance_id == id && entry.role == CommitmentRole::Support
                    && entry.as_ability == AbilityName::Military
            });
        let chaos = rotated
            && self.state.phase == crate::model::PhaseName::Action
            && declared
            && rule.as_ref().is_some_and(|rule| rule.participation_chaos == Some(true))
            && controller == conflict.initiator_seat
            && self.loyal_to(card, Some("Drakh"))?
            && matches!(definition.primary_type, CardType::Character | CardType::Fleet)
            && conflict.participation_chaos_rotations.as_ref().and_then(|r| r.get(id).copied())
                != card.rotation_sequence;
        let dogfight = fleet
            && conflict.declaration_blanked_at_reveal != Some(true)
            && rule.as_ref().is_some_and(|rule| {
                rule.targeted_resolution == Some(crate::model::ConflictBehaviorTargetedResolution::Dogfight)
            });
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let mut participation_damage = None;
        let mut harris = false;
        let mut ambassador_doom = false;
        if !self.host_text_blanked(card)? {
            harris = rotated
                && character.is_some_and(|c| {
                    c.character_policy.as_ref().and_then(super::sponsor_costs::js_name).as_deref() == Some("harris")
                })
                && card.effect_counters.as_ref().and_then(|c| c.get("harrisRotation").copied()) != card.rotation_sequence;
            ambassador_doom = character.is_some_and(|c| c.on_participate_ambassador_damage_per_doom == Some(true));
            // ts: Engine.applyParticipationEntry, `participationDamage`
            if rotated
                && let Some(amount) = character.and_then(|c| c.participation_damage).filter(|n| crate::model::js::truthy_number(n.0))
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == id
                        && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                })
            {
                let counter = card.effect_counters.as_ref().and_then(|c| c.get("participationDamageRotation")).copied();
                if card.rotation_sequence != counter {
                    participation_damage = Some(safe_integer(amount.0, "participation damage")?);
                }
            }
        }
        // `applyParticipateDamageAuras` and `applyConflictTraitParticipateDamage`
        for entry in &conflict.commitments {
            if entry.instance_id == id {
                continue;
            }
            let Some(source) = self.state.instances.get(&entry.instance_id) else {
                continue;
            };
            guard(
                !source.neutralized
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.damage_peers_on_participate.is_some())
                    }),
                "applyParticipateDamageAuras",
            )?;
        }
        if let Some(source) = conflict
            .card_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        {
            guard(
                self.behavior(source)?.is_some_and(|b| {
                    b.conflict
                        .as_ref()
                        .is_some_and(|c| c.damage_participants_without_trait.is_some())
                }),
                "applyConflictTraitParticipateDamage",
            )?;
        }
        // `applyMassDriversUse`: a supporting fleet against a location.
        guard(
            role == Some(CommitmentRole::Support)
                && fleet
                && conflict.target_location_id.is_some()
                && self
                    .active_host_enhancements(card)?
                    .iter()
                    .any(|e| e.fleet_policy == Some(EnhancementBehaviorFleetPolicy::MassDrivers)),
            "applyMassDriversUse: a supporting fleet",
        )?;
        let round_support = (self.state.phase == crate::model::PhaseName::Action
            && role == Some(CommitmentRole::Support))
        .then(|| self.latest_card_action(id, generation).map(|action| action.id.clone()))
        .flatten();
        // `noteRecoveryParticipant`
        let recovers = definition.primary_type == CardType::Character
            && self.effective_bold_traits(card)?.iter().any(|name| {
                ["corporate", "crusade", "explorer", "legacy"]
                    .iter()
                    .any(|word| contains_word_ignore_ascii_case(name, word))
            })
            && !conflict
                .recovery_participants
                .iter()
                .flatten()
                .any(|entry| entry.id == id && entry.generation == generation);
        let action = self
            .latest_card_action(id, generation)
            .map(|action| action.id.clone());
        let conflict_id = conflict.id.clone();
        let turn = self.state.turn;
        if role == Some(CommitmentRole::Oppose) && (fleet || definition.primary_type == CardType::Character) {
            self.queue_holo_payments(index, id)?;
        }
        let conflict = self.conflict_at_mut(index)?;
        if role == Some(CommitmentRole::Oppose) && fleet {
            for modifier in conflict.modifiers.iter_mut().flatten().filter(|modifier| {
                modifier.kind == crate::model::ConflictModifierKind::Momentum
                    && modifier.canceled != Some(true) && modifier.turn == turn
                    && modifier.used != Some(true)
            }) {
                modifier.used = Some(true);
                modifier.recipient = Some(crate::model::ConflictStateModifiersRecipient {
                    id: id.to_owned(), generation, action_id: action.clone(),
                });
            }
        }
        if let Some(action) = round_support {
            conflict
                .action_round_support_actions
                .get_or_insert_default()
                .push(action);
        }
        if harris {
            // ts: Engine.applyParticipationEntry, Harris's coin
            let card = self.instance_mut(id)?;
            let sequence = card.rotation_sequence;
            card.effect_counters.get_or_insert_default().insert("harrisRotation".to_owned(), sequence.unwrap_or(0))?;
            let label = format!("harris:{id}:{generation}:{}", sequence.map_or("undefined".to_owned(), |n| n.to_string()));
            let heads = super::random::random_float(&mut self.state, &label)? < 0.5;
            let name = self.def(self.instance(id)?)?.name.clone();
            self.log("public", &format!("{name} flips {}.", if heads { "heads" } else { "tails" }), None)?;
            if heads {
                let ops = [
                    record("a Harris op", json!({"op": "continuousAbility", "ability": "psi", "amount": 3, "until": "endOfTurn"}))?,
                    record("a Harris op", json!({"op": "temporaryMark", "mark": "strife", "amount": 1}))?,
                ];
                self.apply_ops(&controller, id, &ops, &[id.to_owned()])?;
            }
        }
        if serum {
            // ts: Engine.applyParticipationEntry, the Immortality Serum's first military supporter
            let conflict = self.conflict_at_mut(index)?;
            conflict.first_military_support_seat = Some(controller.clone());
            let source = conflict.card_instance_id.clone()
                .ok_or(EngineError::Invariant("applyParticipationEntry: the serum source"))?;
            self.with_conflict_benefit(&conflict_id, |engine| {
                let op = record("a serum op", json!({"op": "loseBabylonInfluence", "amount": 2}))?;
                engine.apply_ops(&controller, &source, &[op], &[])?;
                engine.multilateral_incoming_tension(&controller, &source)
            })?;
        }
        if chaos {
            let sequence = self.instance(id)?.rotation_sequence.unwrap_or(0);
            self.conflict_at_mut(index)?
                .participation_chaos_rotations
                .get_or_insert_default()
                .insert(id.to_owned(), sequence)?;
            self.instance_mut(id)?.chaos += 1;
        }
        if open_aggression {
            self.add_attack_mark(id, json!({
                "id": format!("open-aggression:{conflict_id}:{generation}"),
                "mark": "strife", "amount": 1, "participatingIn": conflict_id,
            }))?;
        }
        if dogfight {
            self.add_attack_mark(id, json!({
                "id": format!("dogfight:{conflict_id}:{generation}"),
                "mark": "strife", "amount": 1, "participatingIn": conflict_id, "maxPrintedMilitary": 4,
            }))?;
        }
        let conflict = self.conflict_at_mut(index)?;
        let seats = conflict
            .historical_participant_seats
            .get_or_insert_default();
        if !seats.contains(&controller) {
            seats.push(controller.clone());
        }
        if recovers {
            let mut entry = json!({ "id": id, "generation": generation, "seatId": controller });
            if let Some(action) = &action
                && let Some(fields) = entry.as_object_mut()
            {
                fields.insert("actionId".to_owned(), json!(action));
            }
            conflict
                .recovery_participants
                .get_or_insert_default()
                .push(record("a recovery participant", entry)?);
        }
        let mut supported = false;
        for entry in &mut conflict.commitments {
            if entry.instance_id != id {
                continue;
            }
            if let Some(action) = &action
                && entry.card_action_id.as_deref().is_none_or(str::is_empty)
            {
                entry.card_action_id = Some(action.clone());
            }
            supported |= entry.role == CommitmentRole::Support
                && entry.entry_generation.is_none_or(|at| at == generation);
        }
        for entry in &mut conflict.commitments {
            if entry.instance_id == id && entry.entry_generation.is_none() {
                entry.entry_generation = Some(generation);
            }
        }
        if fleet {
            let roles: Vec<(CommitmentRole, Option<String>)> = conflict
                .commitments
                .iter()
                .filter(|entry| {
                    entry.instance_id == id
                        && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                })
                .map(|entry| (entry.role, entry.card_action_id.clone()))
                .collect();
            for (role, action) in roles {
                let role = text(role)?;
                let entries = conflict.fleet_role_entries.get_or_insert_default();
                let mut found = false;
                for entry in entries.iter() {
                    found |= entry.id == id
                        && entry.generation == generation
                        && text(entry.role)? == role
                        && entry.card_action_id == action;
                }
                if !found {
                    let mut value = json!({ "id": id, "generation": generation, "role": role });
                    if let Some(action) = action
                        && let Some(fields) = value.as_object_mut()
                    {
                        fields.insert("cardActionId".to_owned(), json!(action));
                    }
                    entries.push(record("a fleet role", value)?);
                }
            }
            if conflict
                .commitments
                .iter()
                .any(|entry| entry.instance_id == id && entry.role == CommitmentRole::Support)
            {
                conflict
                    .fleet_support_entries
                    .get_or_insert_default()
                    .push(record(
                        "a fleet support",
                        json!({ "id": id, "generation": generation }),
                    )?);
            }
        }
        if let Some(amount) = participation_damage {
            let card = self.instance_mut(id)?;
            let sequence = card.rotation_sequence.unwrap_or(0);
            card.effect_counters.get_or_insert_default().insert("participationDamageRotation".to_owned(), sequence)?;
            self.state.character_reactions.get_or_insert_default().push(crate::model::CharacterReactions {
                source_id: id.to_owned(),
                generation,
                actor: controller.clone(),
                amount,
                race: None,
                own: true,
                optional: false,
            });
        }
        self.note_participation_history(id, generation, &conflict_id, supported)?;
        if ambassador_doom
            && let Some(ambassador) = self.ambassador_card(faction(&self.state, &controller)?).map(|card| card.id.clone())
        {
            let amount = self.mark_total(self.instance(id)?, MarkName::Doom)?;
            if self.effect_source_applies(self.instance(id)?, self.instance(&ambassador)?, None, &[])? {
                self.add_damage_from(Some(id), &ambassador, amount)?;
            }
            self.check_neutralization(&ambassador)?;
        }
        Ok(())
    }

    // ts: Engine.multilateralIncomingTension
    pub(super) fn multilateral_incoming_tension(&mut self, target: &str, source_id: &str) -> EngineResult<()> {
        let endpoint = self.political_race(faction(&self.state, target)?);
        let mut seen: Vec<String> = Vec::new();
        let seats: Vec<String> = super::helpers::active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        for seat in seats {
            let from = self.political_race(faction(&self.state, &seat)?);
            if from == endpoint || seen.contains(&from) {
                continue;
            }
            seen.push(from);
            let op = record("a tension op", json!({"op": "adjustTension", "amount": 1}))?;
            self.apply_ops(&seat, source_id, &[op], &[format!("seat:{target}")])?;
        }
        Ok(())
    }

    // ts: Engine.noteParticipationHistory
    pub(crate) fn note_participation_history(
        &mut self,
        id: &str,
        generation: i64,
        conflict_id: &str,
        supported: bool,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let ledger = self.state.participation_history.get_or_insert_default();
        let found = ledger.iter().position(|entry| {
            entry.source_id == id
                && entry.generation == generation
                && entry.turn == turn
                && entry.conflict_id == conflict_id
        });
        let position = match found {
            Some(position) => position,
            None => {
                ledger.push(record(
                    "a participation",
                    json!({
                        "sourceId": id,
                        "generation": generation,
                        "turn": turn,
                        "conflictId": conflict_id,
                    }),
                )?);
                ledger.len().saturating_sub(1)
            }
        };
        if supported && let Some(entry) = ledger.get_mut(position) {
            entry.supported = Some(true);
        }
        Ok(())
    }

    /// The attack history record and the attack context `beginAttackDamage` writes.
    fn record_attack(
        &mut self,
        attack: &Attack,
        source: AbilityName,
        ability: AbilityName,
        prior: Vec<crate::model::Commitment>,
    ) -> EngineResult<()> {
        let actor = attack.actor.as_str();
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let reader = self.reader();
        let attacker_definition = self.def(attacker)?;
        let target_definition = self.def(target)?;
        guard(
            self.state.attack_context.is_some(),
            "beginAttackDamage: an attack within an attack",
        )?;
        let mut collar_qualifier = false;
        if attacker_definition.primary_type == CardType::Character {
            for name in ["Corporate", "Crusade", "Explorer"] {
                collar_qualifier |=
                    reader.has_character_trait(Some(attacker), &attacker_definition, name)?;
            }
        }
        let was_opposing = prior.iter().any(|entry| {
            entry.instance_id == target.id
                && entry.role == CommitmentRole::Oppose
                && entry
                    .entry_generation
                    .is_none_or(|generation| generation == target.entry_generation)
        });
        let attacker_race = self.race(attacker)?;
        let history_id = format!("attack-history-{}", self.state.next_serial);
        let history = json!({
            "collarGunQualifier": collar_qualifier,
            "targetWasOpposing": was_opposing,
            "sourceAbility": text(source)?,
            "asAbility": text(ability)?,
            "conflictId": attack.conflict,
            "attackerSeat": attacker.controller_seat,
            "attackerRace": attacker_race,
            "targetType": text(target_definition.primary_type)?,
            "targetBaseMilitary": safe_integer(
                reader.base_ability(target, &target_definition, AbilityName::Military)?,
                "targetBaseMilitary",
            )?,
            "targetMilitary": safe_integer(
                reader.current_ability(target, &target_definition, AbilityName::Military)?,
                "targetMilitary",
            )?,
            "neutralized": false,
            "id": history_id,
            "turn": self.state.turn,
            "sequence": self.state.sequence,
            "attackerId": attacker.id,
            "attackerGeneration": attacker.entry_generation,
            "targetId": target.id,
            "targetGeneration": target.entry_generation,
            "targetSeat": target.controller_seat,
            "targetAmbassador": faction(&self.state, &target.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(target.id.as_str()),
            "damage": 0,
            "completed": false,
        });
        // The edgars consequence.
        guard(
            !attack.outside()
                && !self.host_text_blanked(attacker)?
                && ability == AbilityName::Intrigue
                && self.behavior(attacker)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.character_policy
                            .as_ref()
                            .and_then(super::sponsor_costs::js_name)
                            .as_deref()
                            == Some("edgars")
                    })
                }),
            "beginAttackDamage: Edgars",
        )?;
        let mut context = json!({
            "priorCommitments": text(&prior)?,
            "historyId": history_id,
            "attackerRace": attacker_race,
            "attackerLoyalties": reader.effective_loyalties(attacker, &attacker_definition)?,
            "targetRace": self.race(target)?,
            "targetLoyalties": reader.effective_loyalties(target, &target_definition)?,
            "targetType": text(target_definition.primary_type)?,
            "attackerGeneration": attacker.entry_generation,
            "targetGeneration": target.entry_generation,
            "attackerId": attacker.id,
            "targetId": target.id,
            "conflictId": attack.conflict,
            "actor": actor,
            "attackOption": attack.option,
            "forceHalfOnTarget": false,
        });
        // `special && spec?.discardAfterAttack`: absent when the special attack says nothing.
        let discard = match attack.special() {
            None => Some(false),
            Some(granted) => self
                .special_attack_spec(attacker, granted)?
                .and_then(|spec| spec.discard_after_attack),
        };
        if attack.outside()
            && let Some(fields) = context.as_object_mut()
        {
            fields.insert("outsideConflict".to_owned(), json!(true));
            fields.insert("attackAbility".to_owned(), text(ability)?);
            fields.insert("sourceAbility".to_owned(), text(source)?);
            if let Some(discard) = discard {
                fields.insert("discardSpecialAttacker".to_owned(), json!(discard));
            }
        }
        let history = record("an attack history", history)?;
        let context = record("an attack context", context)?;
        self.state.next_serial += 1;
        self.state
            .attack_history
            .get_or_insert_default()
            .push(history);
        self.state.attack_context = Some(context);
        Ok(())
    }

    /// `resolveAttackDamage` from its last stage, for one attack of a joint attack.
    pub(super) fn finish_attack_damage(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.resolve_attack_damage(&Attack::parse(actor, option), AttackStage::Finish)
    }

    /// The shared damage batch of a joint attack.
    pub(super) fn start_joint_damage_batch(&mut self, batch: AttackDamageBatch) -> EngineResult<()> {
        let attack = Attack::parse(&batch.actor, &batch.option);
        self.state.attack_damage_batch = Some(batch);
        self.continue_attack_damage_batch(&attack, AttackStage::Coordinated)
    }

    /// `resolveAttackDamage` from the start, for an attack a prompt interrupted.
    pub(crate) fn resume_attack_damage(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.resolve_attack_damage(&Attack::parse(actor, option), AttackStage::Initial)
    }

    // ts: Engine.resolveAttackDamage
    fn resolve_attack_damage(&mut self, attack: &Attack, stage: AttackStage) -> EngineResult<()> {
        self.observe_contextual_mark_gains()?;
        let actor = attack.actor.as_str();
        let canceled = self
            .state
            .attack_context
            .as_ref()
            .ok_or(EngineError::Unsupported("resolveAttackDamage: no attack context"))?
            .response_canceled;
        if canceled == Some(true) {
            self.state.attack_context = None;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let attacker = self.attack_card(&attack.attacker)?;
        if self.action_banned(attacker, "attack")? {
            return rejected("That canceled attack cannot repeat.");
        }
        let index = self.attacked_conflict(attack)?;
        let target = self.attack_card(&attack.target)?;
        if attack.outside() {
            let attacker = self.attack_card(&attack.attacker)?;
            let current = self.state.attack_context.as_ref().is_some_and(|c| {
                c.outside_conflict == Some(true)
                    && c.attacker_generation == Some(attacker.entry_generation)
                    && c.target_generation == Some(target.entry_generation)
            });
            if !current || !self.in_play(attacker) || !self.in_play(target) {
                self.state.attack_context = None;
                self.note_chance(actor, true)?;
                return self.after_action(actor, true);
            }
        }
        if let Some(index) = index {
            self.conflict_at_mut(index)?.attack_occurred = Some(true);
        }
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let attack_ability = match index {
            None => self
                .state
                .attack_context
                .as_ref()
                .and_then(|context| context.attack_ability),
            Some(index) => {
                let conflict = self.conflict_at(index)?;
                conflict
                    .commitments
                    .iter()
                    .rev()
                    .find(|entry| {
                        entry.instance_id == attacker.id && entry.role == CommitmentRole::Attack
                    })
                    .map(|entry| entry.as_ability)
                    .or_else(|| {
                        conflict
                            .commitments
                            .iter()
                            .find(|entry| {
                                entry.instance_id == target.id
                                    && entry.role != CommitmentRole::Leader
                            })
                            .map(|entry| entry.as_ability)
                    })
            }
        }
        .ok_or(EngineError::Unsupported("participationAbility: an attack"))?;
        if self.store_joint_context()? {
            return Ok(());
        }
        if stage == AttackStage::Initial {
            return self.attack_prelude(attack, attack_ability);
        }
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let both_ready = !attacker.neutralized
            && !target.neutralized
            && self.in_play(attacker)
            && self.in_play(target);
        if stage != AttackStage::Finish && both_ready {
            return self.attack_exchange(attack, stage, attack_ability);
        }
        let fleets = self.def(attacker)?.primary_type == CardType::Fleet
            && self.def(target)?.primary_type == CardType::Fleet;
        // `context` is the record at entry; the retaliation flag is set on a copy of it.
        let context = self.state.attack_context.clone();
        if fleets
            && !context
                .as_ref()
                .is_some_and(|c| c.fleet_retaliation_done == Some(true))
        {
            for source in controlled(&self.state.instances, &target.controller_seat) {
                guard(
                    self.in_play(source)
                        && !source.rotated
                        && !source.neutralized
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.fleet
                                .as_ref()
                                .is_some_and(|f| f.ready_fleet_attack_retaliation.is_some())
                        }),
                    "fleetAttackRetaliationSources",
                )?;
            }
            if let Some(current) = self.state.attack_context.as_mut() {
                current.fleet_retaliation_done = Some(true);
            }
        }
        self.check_neutralization(&attack.target)?;
        self.check_neutralization(&attack.attacker)?;
        if self.prompt_attacked_purge(attack)? {
            return Ok(());
        }
        self.gain_survivor_ability(&attack.attacker)?;
        self.gain_survivor_ability(&attack.target)?;
        let history_id = context.as_ref().and_then(|c| c.history_id.clone());
        let finished = self
            .state
            .attack_history
            .iter()
            .flatten()
            .position(|history| Some(&history.id) == history_id.as_ref());
        let mut neutralized = false;
        if let Some(position) = finished {
            let history = self
                .state
                .attack_history
                .as_ref()
                .and_then(|all| all.get(position))
                .ok_or(EngineError::Invariant("resolveAttackDamage: the history"))?;
            neutralized = history.neutralized == Some(true);
            if !history.completed {
                guard(
                    self.state
                        .rabble_bonuses
                        .as_ref()
                        .is_some_and(|b| !b.is_empty()),
                    "resolveAttackDamage: rabble bonuses",
                )?;
                // `queuePropagandaDraws`
                if fleets {
                    for source in self.state.instances.values() {
                        guard(
                            self.in_play(source)
                                && self.behavior(source)?.is_some_and(|b| {
                                    b.enhancement
                                        .as_ref()
                                        .is_some_and(|e| e.propaganda == Some(true))
                                }),
                            "queuePropagandaDraws",
                        )?;
                    }
                }
                if let Some(history) = self
                    .state
                    .attack_history
                    .as_mut()
                    .and_then(|all| all.get_mut(position))
                {
                    history.completed = true;
                }
            }
        }
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        // Harris and Bruder.
        guard(
            neutralized
                && !self.host_text_blanked(attacker)?
                && self.behavior(attacker)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.character_policy
                            .as_ref()
                            .and_then(super::sponsor_costs::js_name)
                            .as_deref()
                            == Some("harris")
                    })
                }),
            "resolveAttackDamage: Harris",
        )?;
        guard(
            target.neutralized
                && self.behavior(attacker)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.remove_neutralized_neutral_teep_from_game == Some(true))
                }),
            "applyBruderRemoval",
        )?;
        let (attacker_id, target_id) = (attacker.id.clone(), target.id.clone());
        if attack.outside()
            && context
                .as_ref()
                .is_some_and(|c| c.discard_special_attacker == Some(true))
        {
            self.remove_instance(&attacker_id, ZoneName::Discard)?;
        }
        self.note_chance(actor, true)?;
        let mut context = context.ok_or(EngineError::Invariant("resolveAttackDamage: context"))?;
        context.attacker_id = attacker_id;
        context.target_id = target_id;
        // TypeScript writes the conflict's id, or `outside` without one.
        context.conflict_id = if attack.outside() {
            "outside".to_owned()
        } else {
            attack.conflict.clone()
        };
        self.state.attack_context = Some(context);
        self.apply_deferred_attacker_mark()?;
        self.apply_deferred_attacker_discard()?;
        // `anyContingencyMatches` for `postAttack`
        guard(
            self.face_down_contingency(),
            "anyContingencyMatches: postAttack",
        )?;
        self.state.attack_context = None;
        self.check_neutralization(&attack.attacker)?;
        // `promptSquadronTransferIfNeeded`
        if self.state.pending.is_none() {
            for id in [&attack.target, &attack.attacker] {
                let fleet = self.attack_card(id)?;
                if !fleet.neutralized || self.def(fleet)?.primary_type != CardType::Fleet {
                    continue;
                }
                for card in self.state.instances.values() {
                    guard(
                        card.attached_to.as_deref() == Some(id.as_str())
                            && self.behavior(card)?.is_some_and(|b| {
                                b.enhancement
                                    .as_ref()
                                    .is_some_and(|e| e.squadron == Some(true))
                            }),
                        "promptSquadronTransferIfNeeded",
                    )?;
                }
            }
        }
        self.after_action(actor, true)
    }

    /// The initial stage: interruptions, then the damage dealt before the exchange.
    fn attack_prelude(&mut self, attack: &Attack, ability: AbilityName) -> EngineResult<()> {
        if self.prompt_galen_boost(None)? {
            return Ok(());
        }
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        // `promptMageAttackReaction` and `promptAttackInterruption`
        guard(
            self.is_techno_mage(target)?
                && self.any_live(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.mage_policy.is_some())
                })?,
            "promptMageAttackReaction",
        )?;
        guard(
            self.def(target)?.primary_type == CardType::Character
                && self.any_live(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.interrupt_owned_character_attack == Some(true))
                })?,
            "promptAttackInterruption",
        )?;
        let from_target = self.fleet_prelude_damage(target, attacker)?;
        let from_attacker = self.fleet_prelude_damage(attacker, target)?;
        let characters = self.def(attacker)?.primary_type == CardType::Character
            && self.def(target)?.primary_type == CardType::Character;
        let mut prelude = Vec::new();
        if characters {
            for conflict in &self.state.conflicts {
                if !matches!(conflict.status, crate::model::ConflictStateStatus::Initiated | crate::model::ConflictStateStatus::Resolved)
                    || !conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                            && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                    })
                {
                    continue;
                }
                for grant in conflict.attack_prelude_grants.iter().flatten() {
                    if grant.turn == self.state.turn && grant.seat_id == target.controller_seat
                        && super::helpers::action_active(&self.state, grant.card_action_id.as_deref())
                    {
                        prelude.push(grant.amount);
                    }
                }
            }
        }
        let mut first = self.attack_damage_proposal(
            &attack.target,
            &attack.attacker,
            from_target,
            ability,
            false,
            false,
        )?;
        let mut second = self.attack_damage_proposal(
            &attack.attacker,
            &attack.target,
            from_attacker,
            ability,
            true,
            false,
        )?;
        first.ignore_resistance = Some(true);
        second.ignore_resistance = Some(true);
        let mut proposals = vec![first, second];
        for amount in prelude {
            let mut proposal = self.attack_damage_proposal(
                &attack.target, &attack.attacker, amount as f64, ability, false, false,
            )?;
            proposal.attack = Some(false);
            proposals.push(proposal);
        }
        self.start_damage_batch(attack, AttackStage::Exchange, proposals)
    }

    // ts: Engine.fleetPreludeDamage
    pub(crate) fn fleet_prelude_damage(
        &self,
        host: &CardInstance,
        opponent: &CardInstance,
    ) -> EngineResult<f64> {
        let opponent_type = self.def(opponent)?.primary_type;
        if self.def(host)?.primary_type == CardType::Character
            && opponent_type == CardType::Character
        {
            return Ok(self
                .active_host_enhancements(host)?
                .iter()
                .map(|e| e.opponent_character_damage_before_attack.map_or(0.0, |n| n.0))
                .sum());
        }
        if opponent_type != CardType::Fleet {
            return Ok(0.0);
        }
        let enhancements: f64 = self
            .active_host_enhancements(host)?
            .iter()
            .map(|e| e.opponent_fleet_damage_before_attack.map_or(0.0, |n| n.0))
            .sum();
        let mode = !self.host_text_blanked(host)?
            && self.behavior(host)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.sponsor_mode_choice == Some(true))
            })
            && host
                .fleet_mode
                .as_ref()
                .and_then(super::sponsor_costs::js_name)
                .as_deref()
                == Some("pre-attack");
        Ok(enhancements + if mode { 1.0 } else { 0.0 })
    }

    /// The exchange, or the return of a first strike.
    fn attack_exchange(
        &mut self,
        attack: &Attack,
        stage: AttackStage,
        ability: AbilityName,
    ) -> EngineResult<()> {
        let (strength, returned) = self.current_attack_strengths()?;
        let attacker = self.attack_card(&attack.attacker)?;
        let target = self.attack_card(&attack.target)?;
        let context = self
            .state
            .attack_context
            .as_ref()
            .ok_or(EngineError::Invariant("No current attack."))?;
        let prevented =
            context.prevent_damage == Some(true) || context.reaction_location_ward == Some(true);
        let halve = context.halve_attacker_damage == Some(true);
        let attacker_first = self.applies_first_strike(attacker, target, false)?;
        let target_first = self.applies_first_strike(target, attacker, true)?;
        // `true` is the hit on the target, `false` the return on the attacker.
        let (packets, next) = if stage == AttackStage::ReturnFromTarget {
            (vec![false], AttackStage::Finish)
        } else if stage == AttackStage::ReturnFromAttacker {
            (vec![true], AttackStage::Finish)
        } else if attacker_first && !target_first {
            (vec![true], AttackStage::ReturnFromTarget)
        } else if target_first && !attacker_first {
            (vec![false], AttackStage::ReturnFromAttacker)
        } else {
            (vec![true, false], AttackStage::Finish)
        };
        let mut proposals = Vec::new();
        for on_target in packets {
            proposals.push(if on_target {
                self.attack_damage_proposal(
                    &attack.attacker,
                    &attack.target,
                    if prevented { 0.0 } else { strength },
                    ability,
                    true,
                    false,
                )?
            } else {
                self.attack_damage_proposal(
                    &attack.target,
                    &attack.attacker,
                    returned,
                    ability,
                    false,
                    halve,
                )?
            });
        }
        self.start_damage_batch(attack, next, proposals)
    }

    // ts: Engine.applyDeferredAttackerMark
    fn apply_deferred_attacker_mark(&mut self) -> EngineResult<()> {
        let Some(context) = self.state.attack_context.as_mut() else {
            return Ok(());
        };
        let Some(mark) = context.deferred_attacker_mark.take() else {
            return Ok(());
        };
        let source = context
            .deferred_attacker_mark_source
            .take()
            .unwrap_or_else(|| context.attacker_id.clone());
        let actor = context.deferred_attacker_mark_actor.take();
        let (attacker, generation) = (context.attacker_id.clone(), context.attacker_generation);
        let (Some(card), true) = (
            self.state.instances.get(&attacker),
            self.state.instances.contains_key(&source),
        ) else {
            return Ok(());
        };
        if Some(card.entry_generation) != generation || !self.in_play(card) {
            return Ok(());
        }
        let actor = actor.unwrap_or_else(|| card.controller_seat.clone());
        let op = super::helpers::literal(json!({ "op": "addMark", "mark": text(mark)?, "amount": 1 }))?;
        self.apply_ops(&actor, &source, &[op], &[attacker])
    }

    // ts: Engine.applyDeferredAttackerDiscard
    fn apply_deferred_attacker_discard(&mut self) -> EngineResult<()> {
        let Some(context) = self.state.attack_context.as_mut() else {
            return Ok(());
        };
        if context.discard_attacker_after_attack.take() != Some(true) {
            return Ok(());
        }
        let (id, generation) = (context.attacker_id.clone(), context.attacker_generation);
        let Some(attacker) = self.state.instances.get(&id) else {
            return Ok(());
        };
        if Some(attacker.entry_generation) != generation || !self.in_play(attacker) {
            return Ok(());
        }
        self.remove_instance(&id, ZoneName::Discard)?;
        let summary = format!("{} is discarded.", self.def(self.attack_card(&id)?)?.name);
        self.log("public", &summary, None)
    }

    // ts: Engine.appliesFirstStrike
    pub(super) fn applies_first_strike(
        &self,
        card: &CardInstance,
        opponent: &CardInstance,
        was_attacked: bool,
    ) -> EngineResult<bool> {
        if !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.first_strike == Some(true))
                    || b.fleet
                        .as_ref()
                        .is_some_and(|f| f.first_strike == Some(true))
            })
        {
            return Ok(true);
        }
        if !was_attacked
            || !self
                .active_host_enhancements(card)?
                .iter()
                .any(|e| e.host_first_strike_when_led_by_higher_leadership == Some(true))
        {
            return Ok(false);
        }
        let leadership = |fleet: &CardInstance| -> EngineResult<Option<f64>> {
            let mut highest = None;
            let mut led = false;
            for leader in self.state.instances.values() {
                if !self.in_play(leader)
                    || !led_fleet_ids(&self.state, leader).contains(&fleet.id.as_str())
                {
                    continue;
                }
                led |= !leader.neutralized;
                let value = self.reader().current_ability(
                    leader,
                    self.def(leader)?.as_ref(),
                    AbilityName::Leadership,
                )?;
                highest = Some(f64::max(highest.unwrap_or(0.0), value));
            }
            Ok(highest.filter(|_| led))
        };
        Ok(match (leadership(card)?, leadership(opponent)?) {
            (Some(own), Some(theirs)) => own > theirs,
            _ => false,
        })
    }

    // ts: Engine.sameRaceAttackBonus
    pub(crate) fn same_race_attack_bonus(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        let rules = self.active_turn_rules(TurnRuleKind::SameRaceAttackDamage);
        if rules.is_empty() {
            return Ok(0.0);
        }
        let race = self.race(attacker)?;
        if self.def(attacker)?.primary_type == CardType::Character
            && self.def(target)?.primary_type == CardType::Character
            && crate::model::js::truthy_str(race.as_deref())
            && !self.loyal_to(attacker, Some("Neutral"))?
            && self.share_loyalty(attacker, target)?
        {
            let unrest = faction(&self.state, &target.controller_seat)?.unrest;
            Ok(rules.len() as f64 * unrest as f64)
        } else {
            Ok(0.0)
        }
    }

    /// `agendaFleetAttackBonus`, `rabbleAttackBonus` and `raceFleetDamageBonus`.
    pub(super) fn untranslated_attack_bonuses(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<()> {
        if self.def(attacker)?.primary_type == CardType::Fleet
            && self.def(target)?.primary_type == CardType::Fleet
        {
            for source in controlled(&self.state.instances, &attacker.controller_seat) {
                guard(
                    source.zone == ZoneName::Agenda
                        && !source.face_down
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.agenda
                                .as_ref()
                                .is_some_and(|a| a.fleet_outgoing_against_races.is_some())
                        }),
                    "agendaFleetAttackBonus",
                )?;
            }
        }
        guard(
            self.state
                .rabble_bonuses
                .as_ref()
                .is_some_and(|b| !b.is_empty()),
            "rabbleAttackBonus",
        )?;
        self.race_fleet_damage_guard()
    }

    /// `raceFleetDamageBonus`: only a converted enhancement grants it.
    pub(super) fn race_fleet_damage_guard(&self) -> EngineResult<()> {
        guard(
            self.state.instances.values().any(|source| {
                source.converted_card_type.is_some() && source.designated_race.is_some()
            }),
            "raceFleetDamageBonus",
        )
    }

    // ts: Engine.currentAttackStrengths
    fn current_attack_strengths(&self) -> EngineResult<(f64, f64)> {
        let context = self
            .state
            .attack_context
            .as_ref()
            .ok_or(EngineError::Invariant("No current attack."))?;
        let attacker = self.attack_card(&context.attacker_id)?;
        let target = self.attack_card(&context.target_id)?;
        // The attacker's ability as used and as its source, and the target's return commitment
        // as its source ability and whether it contributes half.
        let (attack_ability, attack_source, commitment) = if context.outside_conflict == Some(true)
        {
            let (Some(ability), Some(source)) = (context.attack_ability, context.source_ability)
            else {
                return Err(EngineError::Invariant("currentAttackStrengths: an outside ability"));
            };
            (ability, source, Some((ability, false)))
        } else {
            let conflict = self.conflict_at(self.conflict_index(&context.conflict_id)?)?;
            let commitment = conflict
                .commitments
                .iter()
                .find(|entry| {
                    entry.instance_id == target.id && entry.role != CommitmentRole::Leader
                })
                .map(|entry| (entry.source_ability, entry.half_contribution == Some(true)));
            let own = conflict
                .commitments
                .iter()
                .rev()
                .find(|entry| {
                    entry.instance_id == attacker.id && entry.role == CommitmentRole::Attack
                })
                .ok_or(EngineError::Unsupported("participationAbility: an attack"))?;
            (own.as_ability, own.source_ability, commitment)
        };
        let mut outgoing = self.outgoing_damage(attacker, attack_source)?
            + self.strife_attack_damage(attacker, Some(target))?
            + self.attack_outgoing_bonus(attacker)?
            + self.united_fleet_attack_bonus(attacker, target)?;
        let attacker_definition = self.def(attacker)?;
        let target_definition = self.def(target)?;
        self.untranslated_attack_bonuses(attacker, target)?;
        outgoing += self.same_race_attack_bonus(attacker, target)?;
        for effect in self.active_host_enhancements(attacker)? {
            outgoing += effect.host_attack_outgoing_bonus.map_or(0.0, |n| n.0);
        }
        guard(
            !self.host_text_blanked(attacker)?
                && self.behavior(attacker)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.attack_bonus_per_teep_neutralized_this_turn.is_some())
                }),
            "currentAttackStrengths: neutralized teeps",
        )?;
        if attacker_definition.primary_type == CardType::Character
            && self.controller_has_wastelands(&attacker.controller_seat)?
        {
            outgoing += self.mark_total(attacker, MarkName::Conspiracy)?;
        }
        guard(
            context.combat_search_shot.is_some(),
            "currentAttackStrengths: a combat search shot",
        )?;
        let mut returned = 0.0;
        if let Some((source_ability, half)) = commitment {
            let ability = context.return_source.unwrap_or(source_ability);
            let value = self.outgoing_damage(target, ability)?;
            returned = if half {
                (value / 2.0).ceil()
            } else {
                value
            };
            returned += self.strife_attack_damage(target, Some(attacker))?
                + self.attack_outgoing_bonus(target)?;
            if target_definition.primary_type == CardType::Character
                && self.controller_has_wastelands(&target.controller_seat)?
            {
                returned += target
                    .marks
                    .get(MarkName::Conspiracy)
                    .unwrap_or(0) as f64;
            }
        }
        if context.entrap == Some(true) {
            let printed = attacker_definition.printed_abilities.military.unwrap_or(0);
            outgoing = 0f64.max((printed - attacker.normal_damage) as f64);
        }
        outgoing += context.attack_bonus.map_or(0.0, |n| n.0)
            + self.character_attack_modifier(
                attacker,
                Some(target),
                Some(attack_ability.into()),
                true,
                true,
            )?;
        if commitment.is_some() {
            returned += self.character_attack_modifier(
                target,
                Some(attacker),
                Some(attack_ability.into()),
                false,
                true,
            )?;
        }
        if context.revenge == Some(true) {
            returned += (self.outgoing_damage(target, AbilityName::Psi)? / 2.0).ceil();
        }
        self.race_fleet_damage_guard()?;
        let protection = context.reaction_protection.unwrap_or(0) as f64;
        outgoing = 0f64.max(outgoing - protection);
        returned = 0f64.max(returned - protection);
        if context.prevent_damage == Some(true) {
            outgoing = 0.0;
            returned = 0.0;
        }
        Ok((outgoing, returned))
    }

    // ts: Engine.controllerHasWastelands
    fn controller_has_wastelands(&self, seat_id: &str) -> EngineResult<bool> {
        for card in controlled(&self.state.instances, seat_id) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.behavior(card)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.wastelands == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn start_damage_batch(
        &mut self,
        attack: &Attack,
        next: AttackStage,
        proposals: Vec<DamageProposal>,
    ) -> EngineResult<()> {
        let batch = AttackDamageBatch {
            actor: attack.actor.clone(),
            option: attack.option.clone(),
            force_half_on_target: false,
            next_stage: next.record()?,
            attacker_generation: self.attack_card(&attack.attacker)?.entry_generation,
            target_generation: self.attack_card(&attack.target)?.entry_generation,
            proposals,
            index: 0,
            rotations: Vec::new(),
        };
        self.state.attack_damage_batch = Some(batch);
        self.continue_attack_damage_batch(attack, next)
    }

    /// Dividing damage between several recipients is not translated: a grant that could divide
    /// this packet stops it.
    pub(super) fn damage_allocation_guard(&self, proposal: &DamageProposal) -> EngineResult<()> {
        let Some(recipient) = self.state.instances.get(&proposal.recipient_id) else {
            return Ok(());
        };
        let source = proposal.source_id.as_deref().and_then(|id| self.state.instances.get(id));
        if recipient.entry_generation != proposal.recipient_generation
            || !self.in_play(recipient)
            || (recipient.neutralized && proposal.kind == SevereOrNormal::Normal)
            || proposal.amount <= 0
            || self.attack_packet_amount(Packet::of(proposal), recipient, source)? <= 0.0
        {
            return Ok(());
        }
        guard(
            self.state.tactics_three.as_ref().is_some_and(|t| !t.is_empty()),
            "tacticsThreeAllocate",
        )?;
        guard(self.state.gestalts.as_ref().is_some_and(|g| !g.is_empty()), "promptGestalt")
    }

    // ts: Engine.damageProtectionOptions
    pub(super) fn damage_protection_options(&self, proposal: &DamageProposal) -> EngineResult<Vec<DamageContingencyOption>> {
        use crate::model::DamageProtectionSpec;
        let Some(recipient) = self.state.instances.get(&proposal.recipient_id) else { return Ok(Vec::new()) };
        let opponent = proposal.source_id.as_deref().and_then(|id| self.state.instances.get(id));
        if recipient.entry_generation != proposal.recipient_generation
            || !self.in_play(recipient)
            || (recipient.neutralized && proposal.kind == SevereOrNormal::Normal)
            || (proposal.source_id.is_some() && opponent.is_none_or(|o| Some(o.entry_generation) != proposal.source_generation))
            || proposal.amount <= 0
        {
            return Ok(Vec::new());
        }
        let attack = proposal.attack == Some(true);
        if attack && self.ignores_attack_damage_reductions(recipient)? {
            return Ok(Vec::new());
        }
        let pending = self.attack_packet_amount(Packet::of(proposal), recipient, opponent)?;
        if pending <= 0.0 {
            return Ok(Vec::new());
        }
        let rotations: Vec<crate::model::AttackDamageBatchRotations> = self.state.attack_damage_batch.as_ref()
            .map(|batch| batch.rotations.clone()).unwrap_or_default();
        let ready = |card: &CardInstance| -> EngineResult<bool> {
            if !self.in_play(card) || card.rotated || card.neutralized || !self.can_rotate_card_for_cost(card)?
                || rotations.iter().any(|r| r.id == card.id && r.generation.0 == card.entry_generation as f64)
            {
                return Ok(false);
            }
            let committed: f64 = rotations.iter().filter(|r| r.seat_id == card.controller_seat).map(|r| r.cost.0).sum();
            Ok(self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                >= self.host_rotate_influence_cost(card)? + committed)
        };
        let mut result = Vec::new();
        let used = |source: &CardInstance| proposal.used_protections.contains(&format!("{}:{}", source.id, source.entry_generation));
        if attack && proposal.was_attacked && !proposal.redirected {
            let conflict_type = self.state.attack_context.as_ref()
                .and_then(|context| self.state.conflicts.iter().find(|c| c.id == context.conflict_id))
                .map(|c| c.r#type.clone());
            for source in self.state.instances.values() {
                let Some(reference) = source.protected_character.as_ref() else { continue };
                let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else { continue };
                let behavior = self.behavior(source)?;
                let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
                let wanted = enhancement.and_then(|e| e.personal_protection_conflict_type.clone()).unwrap_or_else(|| "diplomacy".to_owned());
                if reference.id != recipient.id || reference.generation != recipient.entry_generation
                    || host.id == recipient.id || host.entry_generation != reference.host_generation
                    || !self.in_play(source) || !self.in_play(host) || host.rotated || host.neutralized
                    || self.host_text_blanked(source)?
                    || enhancement.and_then(|e| e.personal_protection) != Some(true)
                    || conflict_type.as_deref() != Some(wanted.as_str())
                    || used(source)
                {
                    continue;
                }
                result.push(DamageContingencyOption {
                    id: format!("{}|{}", source.id, host.id), source_id: source.id.clone(), recipient_id: host.id.clone(),
                    source_generation: source.entry_generation, recipient_generation: host.entry_generation,
                    rotate_id: host.id.clone(), mandatory: true, no_rotation: true, contingency: false,
                });
            }
            if !result.is_empty() {
                return Ok(result);
            }
        }
        for source in self.state.instances.values() {
            let spec = if self.host_text_blanked(source)? {
                None
            } else {
                self.behavior(source)?.and_then(|b| b.character.as_ref().and_then(|c| c.damage_protection.clone()))
            };
            let Some(spec) = spec else { continue };
            if !self.in_play(source) || source.neutralized || proposal.declined_seats.contains(&source.controller_seat) || used(source) {
                continue;
            }
            let push = |result: &mut Vec<DamageContingencyOption>, recipient: &CardInstance, rotate: &CardInstance| {
                result.push(DamageContingencyOption {
                    id: format!("{}|{}", source.id, recipient.id), source_id: source.id.clone(), recipient_id: recipient.id.clone(),
                    source_generation: source.entry_generation, recipient_generation: recipient.entry_generation,
                    rotate_id: rotate.id.clone(), mandatory: false, no_rotation: false, contingency: false,
                });
            };
            let character = self.def(recipient)?.primary_type == CardType::Character;
            match &spec {
                DamageProtectionSpec::Reduce(reduce) => {
                    if !character || !self.loyal_to(recipient, Some(&reduce.target_race))?
                        || (reduce.scope == crate::model::DamageProtectionSpecReduceScope::Attacked
                            && (!attack || !proposal.was_attacked || proposal.redirected))
                        || !ready(source)?
                    {
                        continue;
                    }
                    push(&mut result, recipient, source);
                }
                DamageProtectionSpec::RedirectToSelf(spec) if attack && proposal.was_attacked && !proposal.redirected => {
                    if !character || !spec.target_names.contains(&self.def(recipient)?.name) || source.id == recipient.id || !ready(source)? {
                        continue;
                    }
                    push(&mut result, source, source);
                }
                DamageProtectionSpec::RedirectToLedFleet(spec) if attack && proposal.was_attacked && !proposal.redirected => {
                    if self.def(recipient)?.primary_type != CardType::Fleet || !self.loyal_to(recipient, Some(&spec.target_race))? {
                        continue;
                    }
                    for id in led_fleet_ids(&self.state, source) {
                        let Some(fleet) = self.state.instances.get(id) else { continue };
                        if fleet.id == recipient.id || fleet.controller_seat != source.controller_seat
                            || self.def(fleet)?.primary_type != CardType::Fleet || !ready(fleet)?
                        {
                            continue;
                        }
                        push(&mut result, fleet, fleet);
                    }
                }
                DamageProtectionSpec::RedirectToSelf(_) | DamageProtectionSpec::RedirectToLedFleet(_) => {}
            }
        }
        result.extend(self.damage_contingency_options(proposal, recipient, opponent, pending)?);
        Ok(result)
    }

    // ts: Engine.damageProtectionLabel
    pub(super) fn damage_protection_label(&self, option: &DamageContingencyOption) -> EngineResult<String> {
        let source = self.def(self.instance(&option.source_id)?)?.name.clone();
        let recipient = self.def(self.instance(&option.recipient_id)?)?.name.clone();
        Ok(if option.contingency && self.contingency_prevents_damage(&option.source_id)? {
            format!("Reveal {source}: prevent the damage")
        } else if option.contingency {
            format!("Reveal {source}: {recipient} takes the damage")
        } else if option.mandatory {
            format!("{recipient} takes the damage")
        } else if self.behavior(self.instance(&option.source_id)?)?.is_some_and(|b| {
            b.character.as_ref().is_some_and(|c| matches!(c.damage_protection, Some(crate::model::DamageProtectionSpec::Reduce(_))))
        }) {
            format!("Rotate {source} to reduce damage")
        } else {
            format!("Take damage with {recipient}")
        })
    }

    // ts: Engine.damageContingencyOptions
    fn damage_contingency_options(
        &self, proposal: &DamageProposal, victim: &CardInstance, attacker: Option<&CardInstance>, pending: f64,
    ) -> EngineResult<Vec<DamageContingencyOption>> {
        use ContingencyBehaviorDamageResponse as Response;
        use crate::model::{ActionGrantKind, MarkName};
        let mut options = Vec::new();
        let attacked = proposal.attack == Some(true) && proposal.was_attacked && !proposal.redirected;
        for source in self.state.instances.values() {
            let response = self.behavior(source)?
                .and_then(|behavior| behavior.contingency.as_ref().and_then(|spec| spec.damage_response));
            let (Some(response), Some(host)) = (response, self.contingency_host_live(source)) else {
                continue;
            };
            let seat = source.controller_seat.as_str();
            if !source.face_down
                || proposal.declined_seats.iter().any(|declined| declined == seat)
                || proposal.revealed_contingencies.as_ref()
                    .is_some_and(|revealed| revealed.contains(&source.definition_id))
                || self.host_text_blanked(source)?
                || !self.reveal_affordable(source)?
            {
                continue;
            }
            let mut recipients = Vec::new();
            match response {
                Response::DirectLink if host.id == victim.id => {
                    for recipient in controlled(&self.state.instances, seat) {
                        if recipient.id != victim.id && self.in_play(recipient) && !recipient.neutralized
                            && self.is_teep(recipient)?
                        {
                            recipients.push(recipient);
                        }
                    }
                }
                Response::PurpleFiles if host.id == victim.id => {
                    if proposal.kind == SevereOrNormal::Normal
                        && !victim.neutralized
                        && victim.ignore_normal_damage_until_eot != Some(true)
                        && self.reader().action_grant_amount(victim, ActionGrantKind::IgnoreDamage, None)? <= 0
                        && victim.normal_damage as f64 + pending
                            >= crate::model::js::max(1.0, self.neutralization_threshold(victim)?)
                    {
                        recipients.push(victim);
                    }
                }
                Response::Screened if host.id == victim.id && attacked => {
                    for recipient in controlled(&self.state.instances, seat) {
                        if recipient.id != victim.id && self.in_play(recipient) && !recipient.rotated
                            && !recipient.neutralized && self.def(recipient)?.primary_type == CardType::Fleet
                        {
                            recipients.push(recipient);
                        }
                    }
                }
                Response::RangerOne => {
                    if host.id != victim.id && !host.rotated && !host.neutralized
                        && self.effective_bold_traits(victim)?.iter()
                            .any(|text| contains_word_ignore_ascii_case(text, "Ranger One"))
                    {
                        recipients.push(host);
                    }
                }
                Response::FirstOne if attacked && victim.controller_seat == seat => {
                    let owner = faction(&self.state, seat)?;
                    if let Some(attacker) = attacker
                        && self.faction_mark_total(owner, MarkName::Shadow)? == 0.0
                        && self.faction_mark_total(owner, MarkName::Vorlon)? == 0.0
                    {
                        let definition = self.def(attacker)?;
                        let elder_fleet = definition.primary_type == CardType::Fleet
                            && self.reader().effective_loyalties(attacker, &definition)?.iter().flatten()
                                .any(|race| race == "Shadow" || race == "Vorlon");
                        if elder_fleet
                            || self.mark_total(attacker, MarkName::Shadow)? > 0.0
                            || self.mark_total(attacker, MarkName::Vorlon)? > 0.0
                        {
                            recipients.push(victim);
                        }
                    }
                }
                Response::DirectLink | Response::PurpleFiles | Response::Screened | Response::FirstOne => {}
            }
            for recipient in recipients {
                options.push(DamageContingencyOption {
                    id: format!("reveal:{}|{}", source.id, recipient.id),
                    source_id: source.id.clone(),
                    recipient_id: recipient.id.clone(),
                    source_generation: source.entry_generation,
                    recipient_generation: recipient.entry_generation,
                    rotate_id: source.id.clone(),
                    mandatory: false,
                    no_rotation: true,
                    contingency: true,
                });
            }
        }
        Ok(options)
    }

    /// Whether the contingency prevents the damage instead of moving it.
    fn contingency_prevents_damage(&self, source_id: &str) -> EngineResult<bool> {
        Ok(self.behavior(self.instance(source_id)?)?.is_some_and(|behavior| {
            matches!(
                behavior.contingency.as_ref().and_then(|spec| spec.damage_response),
                Some(ContingencyBehaviorDamageResponse::PurpleFiles | ContingencyBehaviorDamageResponse::FirstOne)
            )
        }))
    }

    // ts: Engine.applyDamageContingency
    pub(super) fn apply_damage_contingency(
        &mut self, option: &DamageContingencyOption, proposal: &mut DamageProposal,
    ) -> EngineResult<()> {
        let source = self.instance(&option.source_id)?;
        let (definition_id, seat) = (source.definition_id.clone(), source.controller_seat.clone());
        let name = self.def(source)?.name.clone();
        let prevents = self.contingency_prevents_damage(&option.source_id)?;
        proposal.revealed_contingencies.get_or_insert_with(Vec::new).push(definition_id);
        proposal.used_protections.push(format!("{}:{}", option.source_id, option.source_generation));
        self.agenda_round_reveal(&option.source_id, &seat)?;
        self.instance_mut(&option.source_id)?.face_down = false;
        self.remove_instance(&option.source_id, ZoneName::Discard)?;
        self.instance_mut(&option.source_id)?.attached_to = None;
        self.log("public", &format!("{} reveals {name}.", self.name(&seat)), None)?;
        if prevents {
            proposal.amount = 0;
        } else {
            proposal.recipient_id = option.recipient_id.clone();
            proposal.recipient_generation = option.recipient_generation;
            proposal.redirected = true;
        }
        Ok(())
    }

    fn prompt_damage_contingency(
        &mut self,
        proposal: &DamageProposal,
        options: &[DamageContingencyOption],
        chooser: &str,
    ) -> EngineResult<()> {
        let choices: Vec<_> = options
            .iter()
            .filter(|option| {
                self.state.instances.get(&option.source_id)
                    .is_some_and(|source| source.controller_seat == chooser)
            })
            .collect();
        let mandatory = choices.iter().any(|option| option.mandatory);
        let mut prompt_options = if mandatory {
            Vec::new()
        } else {
            vec![json!({"id":"decline","label":"Do not use protection"})]
        };
        for option in &choices {
            prompt_options.push(json!({"id": option.id, "label": self.damage_protection_label(option)?}));
        }
        let source_ids: Vec<_> = choices.iter().map(|option| option.source_id.as_str()).collect();
        let question_source = source_ids.first().copied()
            .filter(|first| source_ids.iter().all(|id| id == first));
        let mut partial = json!({
            "chooserSeat": chooser,
            "kind": "list",
            "optional": !mandatory,
            "visibility": if choices.iter().any(|option| option.contingency) { "chooser" } else { "public" },
            "prompt": format!("Protect {} from damage?", self.def(self.instance(&proposal.recipient_id)?)?.name),
            "publicPrompt": format!("{} may protect a damage recipient.", self.name(chooser)),
            "options": prompt_options,
            "min": 1,
            "max": 1
        });
        if let Some(source_id) = question_source
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), Value::from(source_id));
        }
        let mut guards = Vec::new();
        for option in choices {
            guards.push(json!({
                "id": option.id,
                "sourceGeneration": option.source_generation,
                "recipientGeneration": option.recipient_generation
            }));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("damage-protection"));
        resume.insert("proposalId".to_owned(), Value::from(proposal.id.as_str()));
        resume.insert("guards".to_owned(), Value::Array(guards));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.continueAttackDamageBatch
    fn continue_attack_damage_batch(
        &mut self,
        attack: &Attack,
        next: AttackStage,
    ) -> EngineResult<()> {
        let batch = self
            .state
            .attack_damage_batch
            .clone()
            .ok_or(EngineError::Invariant("No attack damage is waiting."))?;
        let mut index = usize::try_from(batch.index)
            .map_err(|_| EngineError::Invariant("The attack damage index is negative."))?;
        while index < batch.proposals.len() {
            let proposal = batch.proposals.get(index)
                .ok_or(EngineError::Invariant("The current attack damage proposal is missing."))?;
            self.damage_allocation_guard(proposal)?;
            let options = if proposal.allocated_amount.is_some() { Vec::new() } else { self.damage_protection_options(proposal)? };
            if !options.is_empty() {
                let chooser = self.turn_order().into_iter().find(|seat| {
                    options.iter().any(|option| {
                        self.state.instances.get(&option.source_id)
                            .is_some_and(|source| source.controller_seat == *seat)
                    })
                }).ok_or(EngineError::Invariant("A damage-contingency chooser is missing."))?;
                self.prompt_damage_contingency(proposal, &options, &chooser)?;
                return Ok(());
            }
            index += 1;
            if let Some(waiting) = self.state.attack_damage_batch.as_mut() {
                waiting.index = super::helpers::length_i64(index, "damage batch")?;
            }
        }
        // Every packet is computed before any is applied.
        let mut amounts = Vec::new();
        for proposal in &batch.proposals {
            let recipient = self.state.instances.get(&proposal.recipient_id);
            let source = proposal
                .source_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            let amount = match (recipient, source) {
                (Some(recipient), Some(source))
                    if recipient.entry_generation == proposal.recipient_generation
                        && self.in_play(recipient)
                        && Some(source.entry_generation) == proposal.source_generation =>
                {
                    self.attack_packet_amount(Packet::of(proposal), recipient, Some(source))?
                }
                _ => 0.0,
            };
            amounts.push(amount);
        }
        for (proposal, amount) in batch.proposals.iter().zip(&amounts) {
            if *amount <= 0.0 {
                continue;
            }
            let history_id =
                self.packet_history_id(proposal.source_id.as_deref(), &proposal.original_target_id);
            let before = self.attack_card(&proposal.recipient_id)?.normal_damage;
            self.add_attack_damage(&proposal.recipient_id, *amount)?;
            let recipient = self.attack_card(&proposal.recipient_id)?;
            let (id, generation, after) = (
                recipient.id.clone(),
                recipient.entry_generation,
                recipient.normal_damage,
            );
            if proposal.attack == Some(true)
                && proposal.was_attacked
                && let Some(history) = self
                    .state
                    .attack_history
                    .iter_mut()
                    .flatten()
                    .find(|history| Some(&history.id) == history_id.as_ref())
                && id == history.target_id
                && generation == history.target_generation
            {
                history.damage += 0.max(after - before);
            }
        }
        for rotation in &batch.rotations {
            if self.state.instances.get(&rotation.id).is_some_and(|card| {
                card.entry_generation as f64 == rotation.generation.0 && self.in_play(card)
            }) {
                self.rotate_for_cost(&rotation.id, &rotation.seat_id)?;
            }
        }
        let joint = self.joint_damage();
        for (proposal, amount) in batch.proposals.iter().zip(&amounts) {
            let id = proposal.recipient_id.as_str();
            let ready = joint
                && self.state.instances.get(id).is_some_and(|card| {
                    card.entry_generation == proposal.recipient_generation
                        && self.in_play(card)
                        && !card.neutralized
                });
            let history_id =
                self.packet_history_id(proposal.source_id.as_deref(), &proposal.original_target_id);
            self.apply_neutralization(proposal, *amount, history_id.as_deref())?;
            if ready && self.attack_card(id)?.neutralized {
                let hits: Vec<String> = batch
                    .proposals
                    .iter()
                    .zip(&amounts)
                    .filter(|(packet, dealt)| {
                        packet.recipient_id == id
                            && packet.attack == Some(true)
                            && packet.was_attacked
                            && **dealt > 0.0
                    })
                    .filter_map(|(packet, _)| packet.source_id.clone())
                    .collect();
                self.credit_joint_neutralization(id, &hits)?;
            }
        }
        self.state.attack_damage_batch = None;
        let attacker = self.state.instances.get(&attack.attacker);
        let target = self.state.instances.get(&attack.target);
        if attacker.is_none_or(|c| c.entry_generation != batch.attacker_generation)
            || target.is_none_or(|c| c.entry_generation != batch.target_generation)
        {
            self.state.attack_context = None;
            self.note_chance(&batch.actor, true)?;
            return self.after_action(&batch.actor, true);
        }
        if next == AttackStage::Coordinated {
            return self.continue_coordinated_attack();
        }
        self.resolve_attack_damage(attack, next)
    }

    pub(super) fn finish_damage_contingency(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let [option_id] = option_ids else {
            return unsupported("damage-protection: answer shape");
        };
        let batch = self.state.attack_damage_batch.clone()
            .ok_or(EngineError::Rejected("That damage proposal is no longer current.".to_owned()))?;
        let index = usize::try_from(batch.index)
            .map_err(|_| EngineError::Invariant("The attack damage index is negative."))?;
        let proposal = batch.proposals.get(index)
            .filter(|proposal| pending.resume.get("proposalId").and_then(Value::as_str) == Some(proposal.id.as_str()))
            .cloned()
            .ok_or(EngineError::Rejected("That damage proposal is no longer current.".to_owned()))?;
        self.damage_allocation_guard(&proposal)?;
        if option_id == "decline" {
            if self.damage_protection_options(&proposal)?.iter().any(|option| option.mandatory) {
                return rejected("This damage replacement is mandatory.");
            }
            self.state.attack_damage_batch.as_mut()
                .and_then(|batch| batch.proposals.get_mut(index))
                .ok_or(EngineError::Invariant("The current damage proposal is missing."))?
                .declined_seats.push(actor.to_owned());
            return self.continue_attack_damage_batch(
                &Attack::parse(&batch.actor, &batch.option),
                AttackStage::from_record(batch.next_stage)?,
            );
        }
        let guards = pending.resume.get("guards").and_then(Value::as_array)
            .ok_or_else(|| EngineError::Unrepresentable("damage-protection guards are missing".to_owned()))?;
        let guard = guards.iter().find(|entry| entry.get("id").and_then(Value::as_str) == Some(option_id.as_str()))
            .ok_or_else(|| EngineError::Rejected("That protection is no longer legal.".to_owned()))?;
        let source_generation = guard.get("sourceGeneration").and_then(Value::as_i64)
            .ok_or_else(|| EngineError::Unrepresentable("damage source generation is missing".to_owned()))?;
        let recipient_generation = guard.get("recipientGeneration").and_then(Value::as_i64)
            .ok_or_else(|| EngineError::Unrepresentable("damage recipient generation is missing".to_owned()))?;
        let current = self.damage_protection_options(&proposal)?.into_iter().find(|entry| {
            entry.id == *option_id
                && entry.source_generation == source_generation
                && entry.recipient_generation == recipient_generation
                && self.state.instances.get(&entry.source_id)
                    .is_some_and(|source| source.controller_seat == actor)
        }).ok_or_else(|| EngineError::Rejected("That protection is no longer legal.".to_owned()))?;
        if !current.contingency {
            let reduce = self.behavior(self.instance(&current.source_id)?)?.and_then(|b| b.character.as_ref()
                .and_then(|c| match &c.damage_protection {
                    Some(crate::model::DamageProtectionSpec::Reduce(spec)) => Some(spec.amount.0),
                    _ => None,
                }));
            let rotate = self.instance(&current.rotate_id)?;
            let rotation = crate::model::AttackDamageBatchRotations {
                id: rotate.id.clone(), generation: crate::model::JsNumber(rotate.entry_generation as f64),
                seat_id: rotate.controller_seat.clone(), cost: crate::model::JsNumber(self.host_rotate_influence_cost(rotate)?),
            };
            let waiting = self.state.attack_damage_batch.as_mut()
                .ok_or(EngineError::Invariant("The current damage proposal is missing."))?;
            let entry = waiting.proposals.get_mut(index)
                .ok_or(EngineError::Invariant("The current damage proposal is missing."))?;
            match reduce {
                Some(amount) => entry.reduction += safe_integer(amount, "a damage reduction")?,
                None => {
                    entry.recipient_id = current.recipient_id.clone();
                    entry.recipient_generation = recipient_generation;
                    entry.redirected = true;
                }
            }
            entry.used_protections.push(format!("{}:{}", current.source_id, source_generation));
            if !current.no_rotation {
                waiting.rotations.push(rotation);
            }
            return self.continue_attack_damage_batch(
                &Attack::parse(&batch.actor, &batch.option),
                AttackStage::from_record(batch.next_stage)?,
            );
        }
        let mut proposal = proposal;
        self.apply_damage_contingency(&current, &mut proposal)?;
        *self.state.attack_damage_batch.as_mut()
            .and_then(|batch| batch.proposals.get_mut(index))
            .ok_or(EngineError::Invariant("The current damage proposal is missing."))? = proposal;
        self.continue_attack_damage_batch(
            &Attack::parse(&batch.actor, &batch.option),
            AttackStage::from_record(batch.next_stage)?,
        )
    }

    // ts: Engine.applyConflictTraitParticipateDamage
    pub(crate) fn apply_conflict_trait_participate_damage(
        &mut self,
        conflict: &str,
        joining: &str,
    ) -> EngineResult<()> {
        let Some(source) = self.conflict(conflict)?.card_instance_id.as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(());
        };
        let behavior = self.behavior(source)?;
        let Some(gate) = behavior.as_ref()
            .and_then(|behavior| behavior.conflict.as_ref()?.damage_participants_without_trait.as_ref())
        else {
            return Ok(());
        };
        let card = self.instance(joining)?;
        if !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet) {
            return Ok(());
        }
        let required = gate.r#trait.to_lowercase();
        if self.effective_bold_traits(card)?.iter().any(|text| text.to_lowercase().contains(&required)) {
            return Ok(());
        }
        if self.effect_application_allows(joining)?
            && self.effect_source_applies(source, card, None, &[])?
        {
            let source = source.id.clone();
            self.add_damage_from(Some(&source), joining, gate.amount.0)?;
        }
        self.check_neutralization(joining)
    }

    // ts: Engine.addNormalDamage, with the batch's protection bypass
    pub(super) fn add_attack_damage(&mut self, id: &str, amount: f64) -> EngineResult<()> {
        guard(
            self.context.effect_application.is_some(),
            "addNormalDamage: during an effect",
        )?;
        let card = self.attack_card(id)?;
        if super::blanking::unstuck_placeholder(Some(card)) || amount <= 0.0 || card.neutralized {
            return Ok(());
        }
        self.sanctuary_guard(id)?;
        self.note_draw_damage(id)?;
        let turn = self.state.turn;
        let amount = safe_integer(amount, "addNormalDamage")?;
        let card = self.attack_card_mut(id)?;
        let taken = card
            .normal_damage_taken
            .as_ref()
            .filter(|taken| taken.turn == turn)
            .map_or(0, |taken| taken.amount);
        card.normal_damage_taken = Some(record(
            "damage taken",
            json!({ "turn": turn, "amount": taken + amount }),
        )?);
        card.normal_damage += amount;
        card.last_normal_damage_turn = Some(turn);
        card.last_damage_turn = Some(turn);
        Ok(())
    }

    // ts: Engine.absorbSanctuary
    /// Absorbing damage is not translated.
    pub(super) fn sanctuary_guard(&self, id: &str) -> EngineResult<()> {
        for source in self.reader().attached_cards(id) {
            guard(
                self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.sanctuary.is_some())
                    }),
                "absorbSanctuary",
            )?;
        }
        Ok(())
    }

    // ts: Engine.noteDrawDamage, for positive damage
    pub(super) fn note_draw_damage(&mut self, id: &str) -> EngineResult<()> {
        let card = self.attack_card(id)?;
        let discard_at_draw = card.normal_damage + card.severe_damage == 0
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.discard_at_draw_when_damaged == Some(true))
            })
            && card.discard_on_draw_turn.is_none();
        if discard_at_draw {
            let turn = self.state.turn
                + i64::from(self.state.phase == crate::model::PhaseName::Draw);
            self.attack_card_mut(id)?.discard_on_draw_turn = Some(turn);
        }
        Ok(())
    }

    /// The neutralization pass of the batch for one packet.
    fn apply_neutralization(
        &mut self,
        proposal: &DamageProposal,
        amount: f64,
        history_id: Option<&str>,
    ) -> EngineResult<()> {
        let Some(card) = self.state.instances.get(&proposal.recipient_id) else {
            return Ok(());
        };
        if card.entry_generation != proposal.recipient_generation || !self.in_play(card) {
            return Ok(());
        }
        let was_neutralized = card.neutralized;
        self.check_neutralization_from(
            &proposal.recipient_id,
            proposal.source_id.as_deref().filter(|_| amount > 0.0),
        )?;
        let card = self.attack_card(&proposal.recipient_id)?;
        if was_neutralized || !card.neutralized || proposal.attack != Some(true) {
            return Ok(());
        }
        let source = proposal
            .source_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id));
        let history = self
            .state
            .attack_history
            .iter()
            .flatten()
            .find(|history| Some(history.id.as_str()) == history_id);
        let (Some(source), Some(history)) = (source, history) else {
            // The shared target's return damage belongs to no attack of its own.
            let returned = self.joint_damage() && self.def(card)?.primary_type != CardType::Character;
            guard(source.is_some() && amount > 0.0 && !returned, "agendaRoundNeutralization")?;
            return Ok(());
        };
        let attacking = source.id == history.attacker_id
            && source.entry_generation == history.attacker_generation;
        let definition = self.def(card)?;
        let card_type = definition.primary_type;
        guard(
            self.behavior(source)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.chaos_per_neutralized_printed_military.is_some())
            }) && !self.host_text_blanked(source)?,
            "chaosPerNeutralizedPrintedMilitary",
        )?;
        let (card_id, generation, controller, zone) = (
            card.id.clone(),
            card.entry_generation,
            card.controller_seat.clone(),
            card.zone,
        );
        let mut loss = None;
        let mut seizing = None;
        if attacking && amount > 0.0 {
            let actor = history.attacker_seat.as_deref()
                .or_else(|| self.state.attack_context.as_ref().and_then(|context| context.actor.as_deref()))
                .unwrap_or(&source.controller_seat);
            if source.controller_seat == actor && source.controller_seat != controller
                && card_type == CardType::Character && self.def(source)?.primary_type == CardType::Character
                && self.in_play(source)
            {
                seizing = Some((source.id.clone(), source.entry_generation, actor.to_owned()));
            }
            // `agendaVictoryNeutralized`
            if card.uncontrolled_global != Some(true) {
                loss = Some(safe_integer(
                    self.reader().effective_printed_ability(
                        card,
                        &definition,
                        AbilityName::Military,
                    )?,
                    "agendaVictoryNeutralized",
                )?);
            }
            // `roundForsakenCapture`
            guard(
                proposal.was_attacked
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character.as_ref().is_some_and(|c| {
                            c.round_character
                                .as_ref()
                                .and_then(super::sponsor_costs::js_name)
                                .as_deref()
                                == Some("forsaken")
                        })
                    }),
                "roundForsakenCapture",
            )?;
        }
        let neutralization = (amount > 0.0
            && zone == ZoneName::Support
            && card_type == CardType::Character
            && source.controller_seat != controller)
            .then(|| {
                json!({
                    "victimId": card_id,
                    "victimGeneration": generation,
                    "seatId": controller,
                    "attackerId": source.id,
                    "attackerGeneration": source.entry_generation,
                    "attackerSeat": source.controller_seat,
                })
            });
        let note_history = proposal.was_attacked && attacking && !self.joint_damage();
        let history_id = history.id.clone();
        let was_target = card_id == history.target_id && generation == history.target_generation;
        let conflict_id = self
            .state
            .attack_context
            .as_ref()
            .map(|context| context.conflict_id.clone());
        let turn = self.state.turn;
        if let Some((source, source_generation, actor)) = seizing {
            self.record_seizing_neutralization(&card_id, generation, &source, source_generation, &actor)?;
        }
        if note_history
            && let Some(history) = self
                .state
                .attack_history
                .iter_mut()
                .flatten()
                .find(|history| history.id == history_id)
        {
            history.neutralized_targets.get_or_insert_default().push(record(
                "a neutralized target",
                json!({
                    "id": card_id,
                    "generation": generation,
                    "seatId": controller,
                    "type": text(card_type)?,
                }),
            )?);
            if was_target {
                history.neutralized = Some(true);
            }
        }
        if let Some(military) = loss {
            let loss = record(
                "an agenda loss",
                json!({
                    "id": card_id,
                    "generation": generation,
                    "seat": controller,
                    "turn": turn,
                    "military": military,
                }),
            )?;
            self.state
                .agenda_victory_losses
                .get_or_insert_default()
                .push(loss);
            let lost: i64 = self
                .state
                .agenda_victory_losses
                .iter()
                .flatten()
                .filter(|loss| loss.turn == turn && loss.seat == controller)
                .map(|loss| loss.military)
                .sum();
            if lost >= 10 {
                for source in self.state.instances.values() {
                    guard(
                        source.zone == ZoneName::Agenda
                            && !source.face_down
                            && self.continuity_kind(source)?
                                == Some(ContinuityCardPolicy::Feast),
                        "agendaVictoryNeutralized: a feast",
                    )?;
                }
            }
        }
        if let Some(entry) = neutralization
            && let Some(conflict) = self
                .state
                .conflicts
                .iter_mut()
                .find(|conflict| Some(&conflict.id) == conflict_id.as_ref())
        {
            conflict
                .attack_neutralizations
                .get_or_insert_default()
                .push(record("an attack neutralization", entry)?);
        }
        Ok(())
    }

    // ts: Engine.markRotated's doom-rotation-damage rules, with Engine.applyRotationRuleDamage
    pub(crate) fn apply_doom_rotation_damage(&mut self, id: &str) -> EngineResult<()> {
        if self.def(self.instance(id)?)?.primary_type != CardType::Character {
            return Ok(());
        }
        let rules: Vec<(String, String)> = self
            .active_turn_rules(TurnRuleKind::DoomRotationDamage)
            .into_iter()
            .map(|rule| (rule.id.clone(), rule.source_id.clone()))
            .collect();
        for (rule_id, source_id) in rules {
            let amount = self.mark_total(self.instance(id)?, MarkName::Doom)?;
            if amount > 0.0 {
                self.apply_rotation_rule_damage(id, amount, &rule_id, &source_id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyRotationRuleDamage
    fn apply_rotation_rule_damage(
        &mut self,
        id: &str,
        amount: f64,
        rule_id: &str,
        source_id: &str,
    ) -> EngineResult<()> {
        let start = self.state.operations.len();
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let damaged = self.rotation_rule_damage(id, amount, source_id, true);
        self.context.recording_event_effects = recording;
        damaged?;
        let mut receipts = Vec::new();
        for entry in self.state.operations.iter_mut().skip(start) {
            if entry.kind == crate::model::OperationKind::Damage
                && entry.target_instance_id.as_deref() == Some(id)
                && entry.source_instance_id.as_deref() == Some(source_id)
                && entry.causal_rule_id.is_none()
            {
                entry.causal_rule_id = Some(rule_id.to_owned());
                entry.conflict_id = None;
                entry.aftermath_play_id = None;
                receipts.push(entry.id.clone());
            }
        }
        let grant = self
            .state
            .operations
            .iter()
            .find(|entry| {
                entry.kind == crate::model::OperationKind::TurnRule
                    && entry.rule_effect_id.as_deref() == Some(rule_id)
            })
            .map(|entry| entry.id.clone());
        if let Some(grant) = grant
            && let Some(play) = self
                .state
                .event_plays
                .iter_mut()
                .find(|event| event.operation_ids.contains(&grant))
        {
            play.operation_ids.extend(receipts);
        }
        Ok(())
    }

    // ts: Engine.damage(card, amount, false, sourceId, record)
    pub(crate) fn rotation_rule_damage(&mut self, id: &str, amount: f64, source_id: &str, record: bool) -> EngineResult<()> {
        self.rule_damage(id, amount, Some(source_id), record)
    }

    pub(super) fn rule_damage(
        &mut self, id: &str, amount: f64, source_id: Option<&str>, record: bool,
    ) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance(id)?;
        if let Some(source) = source_id.and_then(|id| self.state.instances.get(id))
            && !self.effect_source_applies(source, card, None, &[])?
        {
            return Ok(());
        }
        if super::blanking::unstuck_placeholder(Some(card)) {
            return Ok(());
        }
        let before = card.normal_damage;
        self.add_damage_from(source_id, id, amount)?;
        if !record {
            return self.check_neutralization_from(id, source_id);
        }
        let card = self.instance(id)?;
        let mut record = json!({
            "kind": "damage",
            "seatId": card.controller_seat,
            "amount": card.normal_damage - before,
            "targetInstanceId": card.id,
            "targetEntryGeneration": card.entry_generation,
        });
        if let (Some(source), Some(fields)) = (source_id, record.as_object_mut()) {
            fields.insert("sourceInstanceId".to_owned(), json!(source));
        }
        self.record_benefit(record)?;
        self.check_neutralization_from(id, source_id)
    }

    // ts: Engine.checkNeutralization
    /// Only positive normal damage can neutralize; a card without it is left alone.
    pub(crate) fn check_neutralization(&mut self, id: &str) -> EngineResult<()> {
        self.check_neutralization_from(id, None)
    }

    /// `checkNeutralization(card, sourceId)`: a named damage source passes a fleet's excess to
    /// its leaders. Without one, a board where that rule could apply is still refused.
    pub(crate) fn check_neutralization_from(
        &mut self,
        id: &str,
        damage_source: Option<&str>,
    ) -> EngineResult<()> {
        self.check_neutralization_with(id, damage_source, false)
    }

    /// `checkNeutralization(card, damageSourceId, fromAftermath)`.
    pub(crate) fn check_neutralization_with(
        &mut self,
        id: &str,
        damage_source: Option<&str>,
        from_aftermath: bool,
    ) -> EngineResult<()> {
        let card = self.instance(id)?;
        guard(card.medical_treatment.is_some(), "settleMedicalTreatment")?;
        if card.normal_damage < 1
            || card.ignore_normal_damage_until_eot == Some(true)
            || self.reader().action_grant_amount(
                card,
                crate::model::ActionGrantKind::IgnoreDamage,
                None,
            )? > 0
            || card.neutralized
            || matches!(
                card.zone,
                ZoneName::Deck | ZoneName::Hand | ZoneName::Discard
            )
        {
            return Ok(());
        }
        let definition = self.def(card)?;
        let threshold = self.neutralization_threshold(card)?;
        if (card.normal_damage as f64) < threshold {
            return Ok(());
        }
        let excess = safe_integer(
            0f64.max(card.normal_damage as f64 - threshold),
            "checkNeutralization",
        )?;
        let card_type = definition.primary_type;
        let card = self.attack_card_mut(id)?;
        card.normal_damage = 0;
        card.severe_damage += excess;
        self.mark_neutralized_with(id, from_aftermath)?;
        if self.attack_card(id)?.zone == ZoneName::Hand {
            return Ok(());
        }
        let turn = self.state.turn;
        self.attack_card_mut(id)?.neutralized_at_turn = Some(turn);
        if card_type == CardType::Fleet {
            self.neutralize_fleet_leaders(id)?;
            if let Some(source) = damage_source {
                if excess > 0 {
                    self.apply_fleet_severe_to_leaders(source, id, f64::from(i32::try_from(excess).unwrap_or(i32::MAX)))?;
                }
            } else {
                guard(
                    excess > 0
                        && !leaders_for_fleet(&self.state, id).is_empty()
                        && !self
                            .active_turn_rules(TurnRuleKind::FleetSevereToLeader)
                            .is_empty(),
                    "applyFleetSevereToLeaders",
                )?;
            }
        }
        if card_type == CardType::Location {
            for conflict in &mut self.state.conflicts {
                if matches!(
                    conflict.status,
                    crate::model::ConflictStateStatus::Initiated
                        | crate::model::ConflictStateStatus::Resolved
                ) && !conflict.locations_neutralized_ids.iter().any(|seen| seen == id)
                {
                    conflict.locations_neutralized_ids.push(id.to_owned());
                }
            }
        }
        Ok(())
    }

    // ts: Engine.markNeutralized
    pub(crate) fn mark_neutralized(&mut self, id: &str) -> EngineResult<()> {
        self.mark_neutralized_with(id, false)
    }

    /// `markNeutralized(card, fromAftermath)`.
    pub(crate) fn mark_neutralized_with(&mut self, id: &str, explicit_from_aftermath: bool) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance(id)?;
        if super::blanking::unstuck_placeholder(Some(card)) || card.neutralized {
            return Ok(());
        }
        let definition = self.def(card)?;
        let card_type = definition.primary_type;
        let generation = card.entry_generation;
        let controller = card.controller_seat.clone();
        let zone = card.zone;
        let blanked = self.host_text_blanked(card)?;
        let behavior = self.behavior(card)?;
        // `noteMultilateralNeutralization` and the Babylon attack outcome.
        for conflict in &self.state.conflicts {
            let rule = get_behavior(Some(&conflict.behavior_id))?.and_then(|b| b.conflict.clone());
            guard(
                rule.as_ref().is_some_and(|rule| {
                    rule.multilateral_outcome
                        .as_ref()
                        .and_then(super::sponsor_costs::js_name)
                        .as_deref()
                        == Some("fight")
                        || (card_type == CardType::Fleet
                            && rule
                                .cosmic_outcome
                                .as_ref()
                                .and_then(super::sponsor_costs::js_name)
                                .as_deref()
                                == Some("attack-babylon"))
                }),
                "markNeutralized: a conflict neutralization outcome",
            )?;
        }
        guard(
            !blanked
                && behavior.as_ref().is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.extra_severe_on_neutralization.is_some())
                }),
            "markNeutralized: extra severe damage",
        )?;
        guard(card.retained_deck_entry.is_some() && card.definition_id != "owner:796", "releaseRetainedDeckEntry")?;
        guard(
            self.state
                .source_actions
                .iter()
                .flatten()
                .any(|action| action.weakness_aid.is_some()),
            "markNeutralized: a weakness action",
        )?;
        guard(
            self.state.source_actions.iter().flatten().any(|action| {
                action.source_id == id
                    && action.generation == card.entry_generation
                    && action.boost.as_ref().is_some_and(|boost| {
                        boost.spec.ready_lock == Some(true) || boost.spec.pacification.is_some()
                    })
            }),
            "markNeutralized: a ready lock or pacification",
        )?;
        guard(
            card_type == CardType::Fleet
                && self.any_live(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.discard_when_led_fleet_neutralized == Some(true))
                })?,
            "markNeutralized: a leader discarded with its fleet",
        )?;
        let reactions = if card_type == CardType::Character
            && self.effective_bold_traits(card)?.iter()
                .any(|name| contains_word_ignore_ascii_case(name, "corporate"))
        {
            self.corporate_promotion_reactions(card)?
        } else {
            Vec::new()
        };
        if card_type == CardType::Character {
            for source in self.state.instances.values() {
                guard(
                    source.attached_to.as_deref() == Some(id)
                        && self.in_play(source)
                        && source.converted_card_type.is_some()
                        && self.behavior(source)?.is_some_and(|b| {
                            b.aftermath
                                .as_ref()
                                .is_some_and(|a| a.remove_host_when_neutralized == Some(true))
                        }),
                    "markNeutralized: a host removed with its neutralization",
                )?;
            }
        }
        guard(
            self.in_play(card)
                && !blanked
                && behavior.as_ref().is_some_and(|b| {
                    b.location
                        .as_ref()
                        .is_some_and(|l| l.remove_when_neutralized == Some(true))
                }),
            "markNeutralized: a removed location",
        )?;
        let multiple = super::sponsor_costs::js_name(&definition.identity_class).as_deref()
            == Some("multiple");
        let printed = {
            let reader = self.reader();
            let mut printed = Map::new();
            for (name, ability) in [
                ("diplomacy", AbilityName::Diplomacy),
                ("intrigue", AbilityName::Intrigue),
                ("psi", AbilityName::Psi),
                ("military", AbilityName::Military),
                ("leadership", AbilityName::Leadership),
            ] {
                let value = reader.effective_printed_ability(card, &definition, ability)?;
                printed.insert(name.to_owned(), super::participation::number(value)?);
            }
            printed
        };
        let in_play = self.in_play(card);
        let turn = self.state.turn;
        let sequence = self.state.sequence;
        let attack_conflict = self
            .state
            .attack_context
            .as_ref()
            .map(|context| context.conflict_id.clone());
        let resolving = self.state.resolving_conflict_id.clone();
        let current = self.current_resolving()?.map(|c| c.id.clone());
        let rewarding = self.context.conflict_reward_context_id.clone();
        // A neutralization inside an aftermath play is not recorded for recovery.
        let from_aftermath = explicit_from_aftermath || self.context.aftermath_play_context_id.is_some();
        let combatant = matches!(card_type, CardType::Character | CardType::Fleet);
        let recovery_type = !from_aftermath && combatant;
        let type_value = text(card_type)?;
        for conflict in &mut self.state.conflicts {
            let live = conflict.status == crate::model::ConflictStateStatus::Initiated
                || (conflict.status == crate::model::ConflictStateStatus::Resolved
                    && resolving.as_deref() == Some(conflict.id.as_str()));
            let entry = conflict
                .commitments
                .iter()
                .find(|entry| {
                    entry.instance_id == id
                        && entry.entry_generation.is_none_or(|at| at == generation)
                })
                .map(|entry| (entry.role, entry.source_ability));
            let current_live = conflict.status == crate::model::ConflictStateStatus::Initiated
                || (conflict.status == crate::model::ConflictStateStatus::Resolved
                    && current.as_deref() == Some(conflict.id.as_str()));
            if recovery_type
                && (entry.is_some()
                    || rewarding.as_deref() == Some(conflict.id.as_str())
                    || attack_conflict.as_deref() == Some(conflict.id.as_str()))
                && live
                && !conflict
                    .recovery_neutralizations
                    .iter()
                    .flatten()
                    .any(|e| e.id == id && e.generation == generation)
            {
                conflict
                    .recovery_neutralizations
                    .get_or_insert_default()
                    .push(record(
                        "a recovery neutralization",
                        json!({
                            "id": id,
                            "generation": generation,
                            "seatId": controller,
                            "type": type_value,
                        }),
                    )?);
            }
            if !from_aftermath
                && card_type == CardType::Character
                && let Some((role, source_ability)) = entry
                && current_live
                && !conflict
                    .casualty_neutralizations
                    .iter()
                    .flatten()
                    .any(|e| e.id == id && e.generation == generation)
            {
                let ability = if role == CommitmentRole::Leader {
                    json!("leadership")
                } else {
                    text(source_ability)?
                };
                conflict
                    .casualty_neutralizations
                    .get_or_insert_default()
                    .push(record(
                        "a casualty neutralization",
                        json!({
                            "id": id,
                            "generation": generation,
                            "zone": text(zone)?,
                            "printed": printed,
                            "ability": ability,
                        }),
                    )?);
            }
        }
        if combatant && in_play {
            let entry = record(
                "a neutralization",
                json!({ "id": id, "generation": generation, "seatId": controller, "turn": turn }),
            )?;
            self.state
                .neutralization_history
                .get_or_insert_default()
                .push(entry);
        }
        self.release_lethke_top(id, true)?;
        if !reactions.is_empty() {
            self.state.promotion_reactions.get_or_insert_default().extend(reactions);
        }
        let card = self.attack_card_mut(id)?;
        card.neutralized = true;
        card.neutralized_at_turn = Some(turn);
        card.neutralized_at_generation = Some(Some(generation));
        card.neutralized_at_sequence = Some(sequence);
        if card_type == CardType::Character {
            for conflict in &mut self.state.conflicts {
                let live = conflict.status == crate::model::ConflictStateStatus::Initiated
                    || (conflict.status == crate::model::ConflictStateStatus::Resolved
                        && current.as_deref() == Some(conflict.id.as_str()));
                if live
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == id
                            && entry.entry_generation.is_none_or(|at| at == generation)
                    })
                {
                    conflict
                        .neutralized_character_entries
                        .get_or_insert_default()
                        .push(record(
                            "a neutralized character",
                            json!({
                                "id": id,
                                "generation": generation,
                                "seatId": controller,
                                "multiple": multiple,
                            }),
                        )?);
                }
            }
        }
        if self.return_personal_crusade(id)? {
            return Ok(());
        }
        // A source whose sustained boost holds this card is neutralized with it.
        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self
                .state
                .instances
                .get(&source_id)
                .ok_or(EngineError::Invariant("a boost source"))?;
            let held = self
                .sustained_actions(source)
                .into_iter()
                .find(|boost| {
                    boost.spec.neutralize_source_with_target == Some(true)
                        && boost
                            .targets
                            .iter()
                            .any(|target| target.id == id && target.generation == generation)
                })
                .is_some_and(|boost| boost.generation == source.entry_generation);
            if held && !source.neutralized && self.in_play(source) {
                self.mark_neutralized(&source_id)?;
                self.neutralize_fleet_leaders(&source_id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.withNativeCharacterActor, with Engine.withCharacterPaymentActor
    /// Runs `action` as a character's own action, recording the occurrence it performs.
    /// `registered` is the offer's registry key when the performer is that record.
    pub(crate) fn with_native_character_actor(
        &mut self,
        mut performer: super::NativeOffer,
        registered: Option<&str>,
        action: impl FnOnce(&mut Engine) -> EngineResult<()>,
    ) -> EngineResult<()> {
        let Some(character) = self.state.instances.get(&performer.id) else {
            return action(self);
        };
        if character.entry_generation != performer.generation {
            return action(self);
        }
        if !self.messiah_action_allowed(
            character,
            performer.kind,
            performer.conflict_id.as_deref(),
        )? {
            return rejected(
                "The Messiah Effect requires the target character's action type and conflict.",
            );
        }
        let foreign = self
            .foreign_character_frames()
            .iter()
            .find(|frame| {
                frame.target_id == performer.id
                    && frame.target_generation == performer.generation
                    && frame.action_faction == performer.actor
            })
            .map(|frame| (frame.id.clone(), frame.kind));
        let key = match &performer.payment_key {
            Some(key) => key.clone(),
            None => {
                let latest = self
                    .latest_card_action(&character.id, character.entry_generation)
                    .map(|action| action.id.clone());
                serde_json::to_string(&(
                    self.state.turn,
                    &performer.actor,
                    self.action_chance_ordinal(&performer.actor),
                    &character.id,
                    character.entry_generation,
                    character.rotation_sequence.unwrap_or(0),
                    latest,
                    performer.kind,
                ))
                .map_err(|error| EngineError::Unrepresentable(format!("a payment key: {error}")))?
            }
        };
        performer.payment_key = Some(key);
        let before: std::collections::BTreeSet<String> = self
            .state
            .source_actions
            .iter()
            .flatten()
            .map(|action| action.id.clone())
            .collect();
        let pending = self.state.pending.clone();
        // The registry's record keeps the key, as TypeScript mutates the same object. Another
        // offer with equal fields (the same character's support and opposition) is not it.
        if let Some(offer) = registered.and_then(|key| self.offers.offers.get_mut(key)) {
            offer.payment_key.clone_from(&performer.payment_key);
        }
        let previous = self.context.native_character_actor.take();
        self.context.native_character_actor = Some(super::NativeCharacterActor {
            actor: performer.actor.clone(),
            id: performer.id.clone(),
            generation: performer.generation,
            kind: performer.kind,
        });
        let payment = self.context.character_payment_context.replace(super::CharacterPaymentContext {
            actor: performer.actor.clone(),
            card_id: performer.id.clone(),
            generation: performer.generation,
            key: performer.payment_key.clone().unwrap_or_default(),
        });
        let result = action(self);
        self.context.character_payment_context = payment;
        self.context.native_character_actor = previous;
        // TypeScript records in a `finally`: a command paused for a decision keeps the record. Any
        // other error rejects the command, which restores the state.
        let paused = match result {
            Err(EngineError::Paused) => true,
            other => {
                other?;
                false
            }
        };
        let performed = self
            .state
            .source_actions
            .iter()
            .flatten()
            .rev()
            .find(|action| {
                action.source_id == performer.id
                    && action.generation == performer.generation
                    && !before.contains(&action.id)
                    && !matches!(action.key.as_str(), "rotation" | "activate-cost")
            })
            .map(|action| {
                (
                    action.id.clone(),
                    action.key.clone(),
                    action.rotation_sequence,
                )
            });
        if let Some((action_id, key, rotation)) = performed {
            if let Some((frame_id, kind)) = foreign {
                // A frame the action already ended is gone, so its record no longer matters.
                let mut frame = self.state.foreign_character_action.as_mut();
                while let Some(held) = frame {
                    if held.id == frame_id {
                        guard(
                            kind == ForeignCharacterActionKind::Puppeteer
                                && held.committed_action_id.as_deref() != Some(action_id.as_str()),
                            "withNativeCharacterActor: a Puppeteer receipt",
                        )?;
                        held.committed_action_id = Some(action_id.clone());
                        break;
                    }
                    frame = held.parent.as_deref_mut();
                }
            }
            let turn = self.state.turn;
            let existing = self
                .state
                .native_character_actions
                .iter()
                .flatten()
                .find(|entry| entry.action_id.as_deref() == Some(action_id.as_str()))
                .cloned();
            let entry = match existing {
                Some(entry) => entry,
                None => {
                    // ts: Engine.nativeActionKind
                    let kind = match key.as_str() {
                        "support" | "oppose" => NativeCharacterActionKind::Participate,
                        "attack" => NativeCharacterActionKind::Attack,
                        "sponsor" => NativeCharacterActionKind::Sponsor,
                        "promote" => NativeCharacterActionKind::Promote,
                        "build" => NativeCharacterActionKind::Build,
                        "lead" => NativeCharacterActionKind::Lead,
                        "heal" => NativeCharacterActionKind::Heal,
                        _ => performer.kind,
                    };
                    let mut value = text(&performer)?;
                    if let Some(fields) = value.as_object_mut() {
                        fields.insert("kind".to_owned(), text(kind)?);
                        fields.insert("turn".to_owned(), json!(turn));
                        fields.insert("actionId".to_owned(), json!(action_id));
                        if let Some(rotation) = rotation {
                            fields.insert("rotationSequence".to_owned(), json!(rotation));
                        }
                    }
                    record("a native action", value)?
                }
            };
            let actions = self.state.native_character_actions.get_or_insert_default();
            actions.retain(|entry| {
                entry.turn >= turn - 1 && entry.action_id.as_deref() != Some(action_id.as_str())
            });
            actions.push(entry);
        }
        // A follow-up choice of this seat remembers the performer for its answer.
        if self.state.pending != pending
            && let Some(choice) = self.state.pending.as_mut()
            && choice.chooser_seat == performer.actor
            && !matches!(
                super::sponsor_costs::js_name(&choice.kind).as_deref(),
                Some(
                    "action"
                        | "mercenary-action"
                        | "aftermath"
                        | "conflict"
                        | "declare"
                        | "draw"
                        | "discard"
                )
            )
        {
            choice
                .resume
                .insert("characterActionActor".to_owned(), text(&performer)?)?;
        }
        if paused {
            return Err(EngineError::Paused);
        }
        Ok(())
    }
}

/// `AttackDamageStage`, and the stages the batch runs through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AttackStage {
    Initial,
    Exchange,
    ReturnFromTarget,
    ReturnFromAttacker,
    Finish,
    /// The next stage of a joint attack.
    Coordinated,
}

impl AttackStage {
    fn from_record(stage: AttackDamageStage) -> EngineResult<Self> {
        match stage {
            AttackDamageStage::Initial => Ok(Self::Initial),
            AttackDamageStage::Exchange => Ok(Self::Exchange),
            AttackDamageStage::ReturnFromTarget => Ok(Self::ReturnFromTarget),
            AttackDamageStage::ReturnFromAttacker => Ok(Self::ReturnFromAttacker),
            AttackDamageStage::Finish => Ok(Self::Finish),
            AttackDamageStage::Coordinated => Ok(Self::Coordinated),
        }
    }

    fn record(self) -> EngineResult<AttackDamageStage> {
        record(
            "an attack stage",
            json!(match self {
                Self::Initial => "initial",
                Self::Exchange => "exchange",
                Self::ReturnFromTarget => "return-from-target",
                Self::ReturnFromAttacker => "return-from-attacker",
                Self::Finish => "finish",
                Self::Coordinated => "coordinated",
            }),
        )
    }
}
