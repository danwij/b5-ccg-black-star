//! The effect ops of `applyApplicableOps` that conflict aftermaths and events reach (gameplay
//! spine, milestone 33): damage, severe damage, delayed payments, gain reversal and stealing,
//! and the combat consequence aftermaths.

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    monitored_contracts::wire,
};
use crate::model::{
    AbilityName, ActionGrant, ActionGrantKind, CardType, CharacterOrFleet, CommitmentRole, ConflictState,
    ConflictStateStatus, DrawRecordKind,
    EffectOp, EffectOpObject335, EffectOpObject335FleetDestination, MarkName,
    OperationKind, TurnRuleKind, ZoneName, js,
};
use serde_json::{Value, json};

// ts: ABILITIES (stats.ts); the order is the order of the printed ability records.
const ABILITIES: [AbilityName; 5] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Military,
    AbilityName::Leadership,
];

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn field<'v>(op: &'v Value, name: &str) -> EngineResult<&'v Value> {
    op.get(name)
        .ok_or(EngineError::Unsupported("applyOps: a missing op field"))
}

fn text<'v>(op: &'v Value, name: &str) -> EngineResult<&'v str> {
    field(op, name)?
        .as_str()
        .ok_or(EngineError::Unsupported("applyOps: an op field type"))
}

fn number(op: &Value, name: &str) -> EngineResult<f64> {
    field(op, name)?
        .as_f64()
        .ok_or(EngineError::Unsupported("applyOps: an op field type"))
}

impl Engine {
    // ts: Engine.applyApplicableOps grantTrait, for the Techno-mage grant.
    pub(super) fn quest_trait_benefit_guard(&self, target: &crate::model::CardInstance) -> EngineResult<()> {
        self.acquired_trait_benefit_guard(target, "Techno-mage")
    }

    fn acquired_trait_benefit_guard(
        &self, target: &crate::model::CardInstance, acquired: &str,
    ) -> EngineResult<()> {
        if self.def(target)?.bold_traits.iter().any(|text| text.to_lowercase().contains(&acquired.to_lowercase())) {
            return Ok(());
        }
        for group in controlled(&self.state.instances, &target.controller_seat) {
            if self.in_play(group) && !self.host_text_blanked(group)?
                && self.behavior(group)?.is_some_and(|behavior| {
                    behavior.group.as_ref().and_then(|group| group.acquired_trait_benefit.as_deref())
                        .is_some_and(|text| text.eq_ignore_ascii_case(acquired))
                })
            {
                return Err(EngineError::Unsupported("applyOps: an acquired trait benefit"));
            }
        }
        Ok(())
    }

    fn grant_acquired_trait(
        &mut self, source_id: &str, targets: &[String], acquired: &str, allow_fleet: bool,
    ) -> EngineResult<()> {
        let target_id = self.damage_target(targets, "Choose an in-play eligible card to acquire bold text.")?;
        let target = self.instance(&target_id)?;
        let kind = match target.converted_card_type {
            Some(converted) => wire(&converted)?,
            None => wire(&self.def(target)?.primary_type)?,
        };
        if !self.in_play(target) || !(kind == "character" || allow_fleet && kind == "fleet") {
            return rejected("Choose an in-play eligible card to acquire bold text.");
        }
        let acquired = acquired.trim();
        if acquired.is_empty() {
            return rejected("An acquired trait must be named.");
        }
        let wanted = acquired.to_lowercase();
        if self.effective_bold_traits(target)?.iter().any(|text| text.to_lowercase().contains(&wanted)) {
            return Ok(());
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let target = self.instance(&target_id)?;
        if wanted.contains("psi corps")
            && (!self.host_text_blanked(target)?
                && self.behavior(target)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|c| c.cannot_be_psi_corps == Some(true))
                })
                || self.active_host_enhancements(target)?.iter()
                    .any(|effect| effect.host_cannot_be_psi_corps == Some(true)))
        {
            return Ok(());
        }
        // Only a character without the printed trait earns a group's acquired-trait benefit.
        let benefit = kind == "character"
            && !self.def(target)?.bold_traits.iter().any(|text| text.to_lowercase().contains(&wanted));
        let generation = target.entry_generation;
        let seat = target.controller_seat.clone();
        let source_generation = self.instance(source_id)?.entry_generation;
        let id = format!("trait-{serial}");
        self.instance_mut(&target_id)?.acquired_traits.get_or_insert_default().push(
            crate::model::CardInstanceAcquiredTraits {
                id: id.clone(), r#trait: acquired.to_owned(), generation,
                source_id: source_id.to_owned(), source_generation,
            },
        );
        self.record_benefit(json!({
            "kind": "traitGrant", "seatId": seat, "amount": 1, "targetInstanceId": target_id,
            "targetEntryGeneration": generation, "sourceInstanceId": source_id, "ruleEffectId": id,
        }))?;
        if !benefit {
            return Ok(());
        }
        let mut groups = Vec::new();
        for group in controlled(&self.state.instances, &seat) {
            if self.in_play(group) && !self.host_text_blanked(group)?
                && self.behavior(group)?.is_some_and(|behavior| {
                    behavior.group.as_ref().and_then(|group| group.acquired_trait_benefit.as_deref())
                        .is_some_and(|text| text.to_lowercase() == wanted)
                })
            {
                groups.push((group.id.clone(), group.entry_generation));
            }
        }
        for (group_id, group_generation) in groups {
            let id = format!("trait-benefit-{}", self.state.next_serial);
            self.state.next_serial += 1;
            self.state.trait_benefits.get_or_insert_with(Vec::new).push(crate::model::TraitBenefits {
                id, source_id: group_id, source_generation: group_generation,
                target_id: target_id.clone(), generation, seat_id: seat.clone(),
            });
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps temporaryMark, one Strife mark.
    // ts: Engine.applyOps, the temporaryMark op
    fn grant_temporary_mark(&mut self, actor: &str, source_id: &str, op: &Value, targets: &[String]) -> EngineResult<()> {
        let mark: MarkName = literal(op.get("mark").cloned().unwrap_or(Value::Null))?;
        let amount = safe_integer(
            op.get("amount").and_then(Value::as_f64).ok_or(EngineError::Invariant("temporaryMark: an amount"))?,
            "temporaryMark",
        )?;
        let target_id = self.damage_target(targets, "Choose a mark recipient.")?;
        let target = self.instance(&target_id)?;
        if !self.mark_gain_allowed(target, mark)? {
            return Ok(());
        }
        if !self.mark_compatible(faction(&self.state, &target.controller_seat)?, mark)? {
            return Ok(());
        }
        let retained = self.unsung_route(actor, source_id, &target_id, mark, amount)?;
        let controller = self.instance(&target_id)?.controller_seat.clone();
        self.aid_mark_gained(&controller, mark, retained)?;
        let target = self.instance(&target_id)?;
        let generation = target.entry_generation;
        let seat = target.controller_seat.clone();
        let turn = self.state.turn;
        let id = format!("temporary-mark-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.instance_mut(&target_id)?.temporary_mark_grants.get_or_insert_default().push(
            crate::model::CardInstanceTemporaryMarkGrants { id: id.clone(), mark, amount: retained, turn },
        );
        self.record_benefit(json!({
            "kind":"temporaryMarkGrant","seatId":seat,"amount":retained,"mark":mark,
            "targetInstanceId":target_id,"targetEntryGeneration":generation,"combatRestrictionId":id,
        }))
    }

    // ts: Engine.applyOps, the blockTargetConflictParticipation, suppressOppositionAtResolution
    // and banParticipationAbilityNextAction branch
    fn push_participation_effect(
        &mut self, actor: &str, source_id: &str, op: &Value, kind: &str, targets: &[String],
    ) -> EngineResult<()> {
        let block = kind == "blockTargetConflictParticipation";
        let ban = kind == "banParticipationAbilityNextAction";
        let target = targets.first().filter(|_| !ban).and_then(|id| self.state.instances.get(id));
        let conflict = if ban { targets.first() } else if block { targets.get(1) } else { None };
        let source = self.instance(source_id)?;
        let id = format!("participation-effect-{}", self.state.next_serial);
        let mut effect = serde_json::Map::new();
        effect.insert("id".to_owned(), json!(id));
        effect.insert("sourceId".to_owned(), json!(source.id));
        effect.insert("sourceGeneration".to_owned(), json!(source.entry_generation));
        let name = if block { "block-entry" } else if ban { "ban-ability" } else { "suppress-opposition" };
        effect.insert("kind".to_owned(), json!(name));
        effect.insert("turn".to_owned(), json!(self.state.turn));
        effect.insert("sourceSeat".to_owned(), json!(actor));
        if let Some(target) = target {
            effect.insert("targetId".to_owned(), json!(target.id));
            effect.insert("generation".to_owned(), json!(target.entry_generation));
        }
        if let Some(conflict) = conflict {
            effect.insert("conflictId".to_owned(), json!(conflict));
        }
        if ban {
            effect.insert("ability".to_owned(), json!(text(op, "ability")?));
        }
        effect.insert("active".to_owned(), json!(!ban));
        if let Some(action) = self.ongoing_action_id(source_id)? {
            effect.insert("actionId".to_owned(), json!(action));
        }
        self.state.next_serial += 1;
        self.state.participation_effects.get_or_insert_default().push(literal(Value::Object(effect))?);
        self.record_benefit(json!({ "kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": id }))
    }

    /// The ops of this module. `false` means the op is not one of them.
    pub(crate) fn apply_combat_reward_op(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<bool> {
        match text(op, "op")? {
            "gainInfluenceIfRatingBelow" => {
                let rating = faction(&self.state, actor)?.influence_rating as f64;
                if rating < number(op, "below")? {
                    self.gain_from_source(source_id, actor, number(op, "amount")?)?;
                }
            }
            "grantCannotBeAttacked" => {
                let target = self.damage_target(targets, "Choose a target.")?;
                if text(op, "until")? == "endOfTurn" {
                    self.instance_mut(&target)?.cannot_be_attacked_until_eot = Some(true);
                }
            }
            "ignoreNormalDamageUntilEot" => {
                self.katz_ignore_normal_damage(source_id, targets)?;
            }
            "grantActionAttackResistance" => {
                self.grant_black_omega_resistance(source_id, op, targets)?;
            }
            "grantHalfDamageWhenAttacked" => {
                self.grant_half_damage_when_attacked(source_id, op, targets)?;
            }
            "reverseLastGain" => self.reverse_last_gain(actor)?,
            "tryReverseBuild" => self.try_reverse_build(actor)?,
            "scheduleReadyPayment" => {
                self.schedule_ready_payment(actor, source_id, op, targets)?;
            }
            "loseTurnGains" => {
                let recipient = self.first_target_seat(targets, actor);
                let amount = self.turn_influence_gains(&recipient);
                let loss: EffectOp = literal(json!({ "op": "loseInfluence", "amount": amount }))?;
                self.apply_ops(actor, source_id, &[loss], &[format!("seat:{recipient}")])?;
            }
            "drawPerOwnSupportingCharacters" => self.draw_per_supporters(actor, op)?,
            "grantAlternateParticipation" => self.grant_alternate_participation(op, targets)?,
            "addConflictSupport" => {
                // ts: applyOps addConflictSupport: support strength in the targeted (or first initiated) conflict
                let conflict = targets.first().and_then(|id| self.state.conflicts.iter().find(|c| c.id == *id))
                    .or_else(|| self.state.conflicts.iter().find(|c| c.status == ConflictStateStatus::Initiated))
                    .ok_or_else(|| EngineError::Rejected("Choose a conflict.".to_owned()))?;
                let id = conflict.id.clone();
                let mut strength = json!({"op": "conflictStrength", "role": "support", "amount": number(op, "amount")?});
                if conflict.multi_side
                    && let Some(fields) = strength.as_object_mut()
                {
                    fields.insert("sideSeat".to_owned(), json!(actor));
                }
                let strength: EffectOp = literal(strength)?;
                self.apply_ops(actor, source_id, &[strength], &[id])?;
            }
            kind @ ("blockTargetConflictParticipation" | "suppressOppositionAtResolution"
                | "banParticipationAbilityNextAction") => {
                self.push_participation_effect(actor, source_id, op, kind, targets)?;
            }
            "stealInitiatorConflictInfluenceGains" => {
                self.steal_conflict_gains(actor, source_id)?;
            }
            "takeOutsideIntoHand" => self.take_outside_into_hand(actor, targets)?,
            "dealSevereDamage" => {
                let target = self.damage_target(targets, "Severe damage needs a target.")?;
                self.severe_effect_damage(actor, source_id, targets, &target, number(op, "amount")?)?;
            }
            "neutralizeWithSevereFromMarks" => {
                let target = self.damage_target(targets, "Choose a character to neutralize.")?;
                let actor_mark = literal(op.get("actorMark").cloned().unwrap_or(Value::Null))?;
                let target_mark = literal(op.get("targetMark").cloned().unwrap_or(Value::Null))?;
                let amount = self.faction_mark_total(faction(&self.state, actor)?, actor_mark)?
                    + self.mark_total(self.instance(&target)?, target_mark)?;
                let ops = [
                    literal(json!({"op":"neutralizeTarget"}))?,
                    literal(json!({"op":"dealSevereDamage","amount":amount}))?,
                ];
                self.apply_ops(actor, source_id, &ops, &[target])?;
            }
            "dealSevereDamagePerTargetDoomMarks" => {
                let target = self.damage_target(targets, "Severe damage needs a target.")?;
                let amount = self.mark_total(self.instance(&target)?, MarkName::Doom)?;
                if amount > 0.0 {
                    self.severe_effect_damage(actor, source_id, targets, &target, amount)?;
                }
            }
            "dealDamagePerOwnNonNeutralizedInnerCircle" => {
                let target = self.damage_target(targets, "Choose a character.")?;
                let amount = controlled(&self.state.instances, actor)
                    .filter(|card| card.zone == ZoneName::InnerCircle && !card.neutralized)
                    .count();
                if amount > 0 {
                    let amount = amount as f64;
                    self.recorded_effect_damage(actor, source_id, targets, &target, amount)?;
                }
            }
            "dealDamagePerTargetFactionDoomMarks" => {
                let target = self.damage_target(targets, "Choose a character.")?;
                let seat = &self.instance(&target)?.controller_seat;
                let amount = self.faction_mark_total(faction(&self.state, seat)?, MarkName::Doom)?;
                if amount > 0.0 {
                    self.recorded_effect_damage(actor, source_id, targets, &target, amount)?;
                }
            }
            "dealDamageEqualToWinMargin" => {
                let target = self.damage_target(targets, "Damage needs a target.")?;
                let margin = self.effect_win_margin()?;
                if margin > 0.0 {
                    if op.get("attack").and_then(Value::as_bool) == Some(true) {
                        return Err(EngineError::Unsupported("dealDamageEqualToWinMargin: attack damage"));
                    }
                    self.recorded_effect_damage(actor, source_id, targets, &target, margin)?;
                }
            }
            "returnConflictTargetToOwnerDeck" => {
                let id = self.damage_target(targets, "That conflict has no target.")?;
                let owner = self.instance(&id)?.owner_seat.clone();
                self.move_zone(&id, ZoneName::Deck)?;
                let card = self.instance_mut(&id)?;
                card.face_down = true;
                card.attached_to = None;
                card.controller_seat.clone_from(&owner);
                let mut deck = self.state.deck_order.get(&owner).cloned().unwrap_or_default();
                deck.push(id.clone());
                let order = super::random::random_shuffle(
                    &mut self.state, deck, &format!("return-to-deck:{owner}:{id}"),
                )?;
                self.set_deck_order(&owner, order)?;
            }
            "blankConflictTargetExtendedByMargin" => {
                let id = self.damage_target(targets, "Blank needs a target.")?;
                let target = self.instance(&id)?;
                let name = self.def(target)?.name.clone();
                if self.behavior(target)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|rule| rule.cannot_be_blanked == Some(true))
                        || behavior.enhancement.as_ref().is_some_and(|rule| rule.cannot_be_blanked == Some(true))
                }) {
                    self.log("public", &format!("{name} cannot be blanked."), None)?;
                } else {
                    let divisor = number(op, "perMargin")?;
                    if divisor <= 0.0 || !divisor.is_finite() {
                        return Err(EngineError::Unsupported("blankConflictTargetExtendedByMargin: invalid divisor"));
                    }
                    let extra = safe_integer((self.effect_win_margin()? / divisor).floor(), "blanking duration")?;
                    let turn = self.state.turn + extra;
                    let card = self.instance_mut(&id)?;
                    card.suppressed = true;
                    card.suppressed_until_turn = Some(turn);
                    self.reconcile_attached_mark_purges()?;
                    self.log("public", &format!("{name} is blanked through the end of turn {turn}."), None)?;
                }
            }
            "damageParticipantFleets" => {
                self.damage_participant_fleets(actor, source_id, targets, number(op, "amount")?)?;
            }
            "damageInitiatorSupportingCharactersPerFailureMargin" => {
                self.damage_for_failure(actor, source_id, targets, number(op, "per")?)?;
            }
            "damageParticipantCharactersPerDoomMarks" => {
                self.damage_participants_by_doom(actor, source_id, targets)?;
            }
            "printedAllAbilitiesPerTargetMarks" => {
                self.abilities_per_marks(actor, source_id, op, targets)?;
            }
            "combatAftermath" => self.apply_combat_aftermath(actor, source_id, op, targets)?,
            "combatHistoryEvent" => {
                self.apply_combat_history_event(actor, source_id, op, targets)?;
            }
            "beginCivilWar" => {
                let race = faction(&self.state, actor)?.race.clone();
                self.begin_civil_war(&race, actor, source_id)?;
            }
            "declareWarState" => self.declare_war_state(actor, source_id, targets)?,
            "neutralizeTarget" => self.neutralize_target(targets)?,
            "grantTrait" => {
                let fleets = op.get("allowFleet").and_then(Value::as_bool) == Some(true);
                self.grant_acquired_trait(source_id, targets, text(op, "trait")?, fleets)?;
            }
            "temporaryMark" => self.grant_temporary_mark(actor, source_id, op, targets)?,
            "neutralizeReversibly" => {
                for id in targets {
                    if self.state.instances.get(id).is_some_and(|card| self.in_play(card)) {
                        self.set_direct_neutralization(actor, source_id, id, true)?;
                    }
                }
            }
            "damagePerActorTension" => self.damage_per_actor_tension(actor, source_id, targets)?,
            "boostNonzeroFromRotationPsi" => self.boost_nonzero_from_rotation_psi(actor, source_id, targets)?,
            "purgeAllMarksFromTarget" => self.purge_all_marks_from_target(actor, source_id, op, targets)?,
            "raiseIncomingTensions" => self.raise_incoming_tensions(actor, source_id, targets)?,
            "garrisonDuty" => self.garrison_duty(actor, source_id, targets)?,
            "lineOfDutyRemoval" => self.line_of_duty_removal(targets)?,
            "clearLeadership" => self.clear_leadership(actor, targets)?,
            "returnConflictFleet" => self.return_conflict_fleet(source_id, op)?,
            "takeControl" => {
                let target = self.damage_target(targets, "Choose a card to take control of.")?;
                let until = op.get("until").and_then(Value::as_str);
                let card = self.instance(&target)?;
                if until == Some("endOfTurn") && let Some(action_id) = self.ongoing_action_id(source_id)? {
                    let control = crate::model::ActionControls {
                        action_id, target_id: target.clone(), generation: card.entry_generation, turn: self.state.turn,
                        prior_seat: card.controller_seat.clone(), seat: actor.to_owned(), applied_seat: actor.to_owned(),
                    };
                    self.state.action_controls.get_or_insert_default().push(control);
                }
                let capture = op.get("asLocationCapture").is_some_and(|flag| flag.as_bool() == Some(true))
                    || self.def(self.instance(&target)?)?.primary_type == CardType::Location;
                let transfer = super::control_transfer::ControlTransfer {
                    until_end_of_turn: until == Some("endOfTurn"),
                    capture: capture.then_some(crate::model::WarOrEffect::Effect),
                    conflict: None,
                };
                self.transfer_control(&target, actor, &transfer)?;
            }
            "demoteReversibly" => {
                let target = self.damage_target(targets, "Choose a character to demote.")?;
                self.demote_reversibly(actor, source_id, &target)?;
            }
            "agendaRoundNeutralize" => {
                self.agenda_round_neutralize(actor, source_id, targets)?;
            }
            "rescueNeutralizedFleetLeader" => {
                self.rescue_fleet_leader(actor, source_id, targets)?;
            }
            "grantOtherConflictParticipantsCannotBeAttacked" => {
                let peer = if text(op, "peerType")? == "fleet" { CharacterOrFleet::Fleet } else { CharacterOrFleet::Character };
                self.protect_conflict_peers(actor, targets, peer)?;
            }
            "neutralizeAttackerIfReady" => self.neutralize_ready_attacker()?,
            "removeFromGame" => self.remove_from_game(targets)?,
            "discardTopOfDeck" => self.discard_top_of_deck(actor, source_id, op)?,
            "startShadowWar" => {
                if self.state.shadow_war_bans.as_ref().is_none_or(|bans| bans.iter().all(|turn| *turn != self.state.turn)) {
                    self.state.shadow_war = true;
                    self.state.shadow_war_has_begun = Some(true);
                    self.log("public", "The Shadow War begins.", None)?;
                }
            }
            "endShadowWar" => self.end_shadow_war(op)?,
            "conscriptFirstOwnRace" => self.begin_conscription(actor, source_id)?,
            _ => return Ok(false),
        }
        Ok(true)
    }

    // ts: the removeFromGame op of Engine.applyApplicableOps, with markConflictIrreversible
    fn remove_from_game(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(card) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return rejected("Choose a card to remove from the game.");
        };
        let id = card.id.clone();
        if self.context.aftermath_play_context_id.is_none()
            && let Some(context) = self.context.conflict_reward_context_id.as_deref()
            && let Some(conflict) = self
                .state
                .conflicts
                .iter_mut()
                .find(|conflict| conflict.id == context)
        {
            conflict.irreversible_effect_reason =
                Some("A printed conflict effect removed a card from the game.".to_owned());
        }
        self.remove_instance(&id, ZoneName::Removed)?;
        let name = self.def(self.instance(&id)?)?.name.clone();
        self.log("public", &format!("{name} is removed from the game."), None)
    }

    // ts: Engine.targetSeat
    fn first_target_seat(&self, targets: &[String], actor: &str) -> String {
        let targets: Vec<&str> = targets.iter().map(String::as_str).collect();
        self.target_seat(&targets, actor)
    }

    // ts: the conflict of an effect: the resolving one, else the first resolved one
    fn effect_conflict(&self, missing: &str) -> EngineResult<&ConflictState> {
        match self.current_resolving()? {
            Some(conflict) => Ok(conflict),
            None => self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.status == ConflictStateStatus::Resolved)
                .ok_or_else(|| EngineError::Rejected(missing.to_owned())),
        }
    }

    fn effect_win_margin(&self) -> EngineResult<f64> {
        let context = self.context.conflict_reward_context_id.as_deref()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        let conflict = if context.is_some() {
            context
        } else {
            self.current_resolving()?.or_else(|| {
                self.state.conflicts.iter().find(|conflict| conflict.status == ConflictStateStatus::Resolved)
            })
        };
        Ok(conflict.map_or(0.0, |conflict| (conflict.support - conflict.opposition).max(0) as f64))
    }

    fn damage_target(&self, targets: &[String], missing: &str) -> EngineResult<String> {
        targets
            .first()
            .filter(|id| self.state.instances.contains_key(id.as_str()))
            .cloned()
            .ok_or_else(|| EngineError::Rejected(missing.to_owned()))
    }

    // ts: Engine.applyApplicableOps ignoreNormalDamageUntilEot
    fn katz_ignore_normal_damage(&mut self, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.katz") {
            return Err(EngineError::Unsupported("ignoreNormalDamageUntilEot: another source"));
        }
        let target_id = self.damage_target(targets, "Choose a target.")?;
        let target = self.instance(&target_id)?;
        if !self.effect_source_applies(source, target, None, &[])? {
            return Ok(());
        }
        if let Some(action_id) = self.ongoing_action_id(source_id)? {
            let grant = ActionGrant {
                action_id,
                target_id,
                generation: target.entry_generation,
                turn: self.state.turn,
                kind: ActionGrantKind::IgnoreDamage,
                sustain_action_id: None,
                amount: None,
                ability: None,
                seat_id: None,
            };
            self.state.action_grants.get_or_insert_default().push(grant);
        } else {
            self.instance_mut(&target_id)?.ignore_normal_damage_until_eot = Some(true);
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps grantActionAttackResistance and Engine.grantActionEffect
    fn grant_black_omega_resistance(
        &mut self, source_id: &str, op: &Value, targets: &[String],
    ) -> EngineResult<()> {
        let target_id = self.damage_target(targets, "Resistance requires an eligible fleet.")?;
        let source = self.instance(source_id)?;
        let target = self.instance(&target_id)?;
        if number(op, "amount")? != 2.0
            || !self.behavior(source)?.is_some_and(|rule| rule.id == "enhancement.black-omega-squadron")
            || source.valarius_faction.as_ref().is_some_and(|shared| shared.generation == source.entry_generation)
            || source.attached_to.as_deref() != Some(target_id.as_str())
            || !self.in_play(target) || self.def(target)?.primary_type != CardType::Fleet
        {
            return Err(EngineError::Unsupported("grantActionAttackResistance: another effect"));
        }
        if !self.effect_source_applies(source, target, None, &[])? {
            return Ok(());
        }
        let action_id = self.ongoing_action_id(source_id)?.ok_or_else(|| {
            EngineError::Rejected("Resistance requires an accepted source action and target.".to_owned())
        })?;
        let grant = ActionGrant {
            action_id,
            target_id,
            generation: target.entry_generation,
            turn: self.state.turn,
            kind: ActionGrantKind::Resistance,
            sustain_action_id: None,
            amount: Some(2),
            ability: None,
            seat_id: None,
        };
        self.state.action_grants.get_or_insert_default().push(grant);
        Ok(())
    }

    // ts: Engine.applyApplicableOps grantHalfDamageWhenAttacked and Engine.grantActionEffect
    fn grant_half_damage_when_attacked(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let target_id = self.damage_target(targets, "Choose a target.")?;
        if text(op, "until")? != "endOfTurn" {
            return Ok(());
        }
        let target = self.instance(&target_id)?;
        if !self.effect_source_applies(self.instance(source_id)?, target, None, &[])? {
            return Ok(());
        }
        let ability = op.get("ability").cloned().map(literal).transpose()?;
        if let Some(action_id) = self.ongoing_action_id(source_id)? {
            let grant = ActionGrant {
                action_id,
                target_id,
                generation: target.entry_generation,
                turn: self.state.turn,
                kind: ActionGrantKind::HalfDamage,
                sustain_action_id: None,
                amount: Some(1),
                ability,
                seat_id: None,
            };
            self.state.action_grants.get_or_insert_default().push(grant);
        } else {
            let target = self.instance_mut(&target_id)?;
            target.half_damage_when_attacked_until_eot = Some(true);
            target.half_damage_ability_filter_until_eot = Some(ability);
        }
        Ok(())
    }

    /// TypeScript skips a recipient the source or its effect scope does not reach; a skip is not
    /// translated.
    fn damage_recipient_reached(
        &self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        id: &str,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let recipient = self.instance(id)?;
        let seats: Vec<&str> = targets
            .iter()
            .filter_map(|target| target.strip_prefix("seat:"))
            .collect();
        if !self.effect_source_applies(source, recipient, Some(actor), &seats)?
            || !self.effect_source_applies(source, recipient, None, &[])?
        {
            return Err(EngineError::Unsupported("applyOps: a protected target"));
        }
        Ok(())
    }

    // ts: Engine.damage, not of an attack, with its record
    pub(super) fn recorded_effect_damage(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        id: &str,
        amount: f64,
    ) -> EngineResult<()> {
        self.damage_recipient_reached(actor, source_id, targets, id)?;
        if super::blanking::unstuck_placeholder(Some(self.instance(id)?)) {
            return Ok(());
        }
        let before = self.instance(id)?.normal_damage;
        self.add_damage_from(Some(source_id), id, amount)?;
        let card = self.instance(id)?;
        let record = json!({
            "kind": "damage",
            "seatId": card.controller_seat,
            "amount": card.normal_damage - before,
            "sourceInstanceId": source_id,
            "targetInstanceId": card.id,
            "targetEntryGeneration": card.entry_generation,
        });
        self.record_benefit(record)?;
        self.check_neutralization_from(id, Some(source_id))
    }

    // ts: the damageParticipantFleets op, with Engine.participantFleets
    fn damage_participant_fleets(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        amount: f64,
    ) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return rejected("No resolving conflict.");
        };
        let mut fleets: Vec<String> = Vec::new();
        for commitment in &conflict.commitments {
            let id = &commitment.instance_id;
            if commitment.role == CommitmentRole::Leader || fleets.contains(id) {
                continue;
            }
            if let Some(card) = self.state.instances.get(id)
                && self.def(card)?.primary_type == CardType::Fleet
            {
                fleets.push(id.clone());
            }
        }
        for id in fleets {
            self.damage_recipient_reached(actor, source_id, targets, &id)?;
            self.add_damage_from(Some(source_id), &id, amount)?;
            self.check_neutralization(&id)?;
        }
        Ok(())
    }

    // ts: the damageInitiatorSupportingCharactersPerFailureMargin op
    fn damage_for_failure(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        per: f64,
    ) -> EngineResult<()> {
        let conflict = self.effect_conflict("That effect needs a resolving conflict.")?;
        let failure = (conflict.opposition - conflict.support).max(0) as f64;
        let amount = (failure / per).floor();
        if amount <= 0.0 {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        let mut seen: Vec<String> = Vec::new();
        for commitment in &conflict.commitments {
            if commitment.role != CommitmentRole::Support
                || (commitment.seat_id != initiator
                    && commitment.side_seat != initiator)
                || seen.contains(&commitment.instance_id)
            {
                continue;
            }
            seen.push(commitment.instance_id.clone());
        }
        for id in seen {
            if let Some(card) = self.state.instances.get(&id)
                && self.def(card)?.primary_type == CardType::Character
            {
                self.recorded_effect_damage(actor, source_id, targets, &id, amount)?;
            }
        }
        Ok(())
    }

    // ts: the damageParticipantCharactersPerDoomMarks op
    fn damage_participants_by_doom(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let conflict = self.effect_conflict("That effect needs a resolving conflict.")?;
        let mut seen: Vec<String> = Vec::new();
        for commitment in &conflict.commitments {
            if commitment.role != CommitmentRole::Leader && !seen.contains(&commitment.instance_id)
            {
                seen.push(commitment.instance_id.clone());
            }
        }
        for id in seen {
            let Some(card) = self.state.instances.get(&id) else {
                continue;
            };
            if self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            let amount = self.mark_total(card, MarkName::Doom)?;
            if amount > 0.0 {
                self.recorded_effect_damage(actor, source_id, targets, &id, amount)?;
            }
        }
        Ok(())
    }

    // ts: Engine.addSevereDamage and the record of the severe damage ops
    fn severe_effect_damage(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
        id: &str,
        amount: f64,
    ) -> EngineResult<()> {
        self.damage_recipient_reached(actor, source_id, targets, id)?;
        let before = self.instance(id)?.severe_damage;
        self.add_scoped_severe_damage(source_id, id, amount)?;
        let card = self.instance(id)?;
        let record = json!({
            "kind": "damage",
            "severeDamage": true,
            "seatId": card.controller_seat,
            "amount": card.severe_damage - before,
            "targetInstanceId": card.id,
            "targetEntryGeneration": card.entry_generation,
        });
        self.record_benefit(record)
    }

    // ts: Engine.addSevereDamage, after the caller validates effect applicability.
    pub(super) fn add_scoped_severe_damage<'s>(
        &mut self, source_id: impl Into<Option<&'s str>>, id: &str, amount: f64,
    ) -> EngineResult<()> {
        let source_id = source_id.into();
        if !super::blanking::unstuck_placeholder(Some(self.instance(id)?)) && amount > 0.0 {
            let amount = self.protect_command_damage(source_id, id, amount, crate::model::SevereOrNormal::Severe)?;
            if amount <= 0.0 {
                return Ok(());
            }
            let amount = self.absorb_sanctuary(id, amount)?;
            if amount <= 0.0 {
                return Ok(());
            }
            self.note_draw_damage(id)?;
            let amount = safe_integer(amount, "addSevereDamage")?;
            let turn = self.state.turn;
            let card = self.instance_mut(id)?;
            card.severe_damage += amount;
            if amount > 0 {
                card.last_damage_turn = Some(turn);
            }
            if let Some(source_id) = source_id {
                self.apply_fleet_severe_to_leaders(source_id, id, amount as f64)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyFleetSevereToLeaders
    pub(crate) fn apply_fleet_severe_to_leaders(
        &mut self,
        source_id: &str,
        id: &str,
        amount: f64,
    ) -> EngineResult<()> {
        // ts: damage without a source, or whose source is gone, never reaches the leaders.
        let Some(source) = self.state.instances.get(source_id) else {
            return Ok(());
        };
        let fleet = self.instance(id)?;
        if !fleet.neutralized
            || self.def(source)?.primary_type != CardType::Fleet
            || self.def(fleet)?.primary_type != CardType::Fleet
        {
            return Ok(());
        }
        let copies = self
            .active_turn_rules(TurnRuleKind::FleetSevereToLeader)
            .iter()
            .filter(|rule| rule.actor_seat.as_deref() == Some(source.controller_seat.as_str()))
            .count();
        if copies == 0 {
            return Ok(());
        }
        let leaders: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| {
                self.in_play(card)
                    && super::stat_reads::led_fleet_ids(&self.state, card).contains(&id)
            })
            .map(|card| card.id.clone())
            .collect();
        for leader in leaders {
            self.add_scoped_severe_damage(source_id, &leader, amount * copies as f64)?;
        }
        Ok(())
    }

    // ts: the printedAllAbilitiesPerTargetMarks op
    fn abilities_per_marks(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = self.damage_target(targets, "Choose a target card.")?;
        let mark: MarkName = literal(field(op, "mark")?.clone())?;
        let marks = self.mark_total(self.instance(&id)?, mark)?;
        if marks <= 0.0 {
            return Ok(());
        }
        let drop = marks * number(op, "amountPer")?;
        let floor = number(op, "floor")?;
        let printed = self.def(self.instance(&id)?)?.printed_abilities.clone();
        for ability in ABILITIES {
            let card = self.instance(&id)?;
            let before = (printed.get(ability).unwrap_or(0)
                + card.printed_delta.get(ability).unwrap_or(0)) as f64;
            if before <= 0.0 {
                continue;
            }
            let actual = safe_integer(js::max(floor, before - drop) - before, "printedDelta")?;
            if actual == 0 {
                continue;
            }
            let change = literal(json!({
                "op": "continuousAbility", "ability": ability, "amount": actual,
                "until": "whileSourceInPlay", "requiresExistingPsi": ability == AbilityName::Psi,
            }))?;
            self.apply_ops(actor, source_id, &[change], std::slice::from_ref(&id))?;
        }
        Ok(())
    }

    // ts: Engine.reverseGain
    pub(super) fn reverse_last_gain(&mut self, actor: &str) -> EngineResult<()> {
        let Some((index, amount, conflict_id)) = self
            .state
            .operations
            .iter()
            .enumerate()
            .rev()
            .find(|(_, op)| {
                op.kind == OperationKind::GainInfluence
                    && op.seat_id == actor
                    && op.reversible
                    && !op.reversed
            })
            .map(|(index, op)| (index, op.amount, op.conflict_id.clone()))
        else {
            return rejected("There is no reversible gain.");
        };
        self.lose_rating_from(actor, amount as f64, 3.0, Some(conflict_id))?;
        self.state
            .operations
            .get_mut(index)
            .ok_or(EngineError::Invariant("a reversed gain is missing"))?
            .reversed = true;
        let seat = self.name(actor);
        self.log("public", &format!("{seat} reverses an influence gain."), None)
    }

    // ts: Engine.reverseBuild
    fn try_reverse_build(&mut self, actor: &str) -> EngineResult<()> {
        if !self.state.operations.iter().any(|op| {
            op.kind == OperationKind::BuildInfluence && op.seat_id == actor && !op.reversed
        }) {
            return rejected("There is no build to examine.");
        }
        self.log("public", "Building influence is not reversed.", None)
    }

    // ts: the stealInitiatorConflictInfluenceGains op
    fn steal_conflict_gains(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let conflict = self.effect_conflict("There is no resolving conflict.")?;
        let (id, initiator) = (conflict.id.clone(), conflict.initiator_seat.clone());
        let mut stolen = 0;
        for index in 0..self.state.operations.len() {
            let Some(entry) = self.state.operations.get(index) else {
                break;
            };
            if entry.kind != OperationKind::GainInfluence
                || entry.reversed
                || !entry.reversible
                || entry.seat_id != initiator
                || entry.conflict_id.as_deref() != Some(id.as_str())
            {
                continue;
            }
            let amount = entry.amount;
            self.lose_rating(&initiator, amount as f64, 3.0)?;
            self.state
                .operations
                .get_mut(index)
                .ok_or(EngineError::Invariant("a stolen gain is missing"))?
                .reversed = true;
            stolen += amount;
        }
        if stolen > 0 {
            self.gain_from_source(source_id, actor, stolen as f64)?;
        }
        let seat = self.name(actor);
        self.log(
            "public",
            &format!("{seat} steals {stolen} influence from the conflict initiator."),
            None,
        )
    }

    // ts: the scheduleReadyPayment op
    fn schedule_ready_payment(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let per_free_trade = op.get("perFreeTrade");
        let recipients: Vec<String> = if per_free_trade.and_then(Value::as_bool) == Some(true) {
            active_factions(&self.state)
                .map(|seat| seat.seat_id.clone())
                .collect()
        } else {
            let seat = self.first_target_seat(targets, actor);
            vec![faction(&self.state, &seat)?.seat_id.clone()]
        };
        let amount = field(op, "amount")?;
        for seat in recipients {
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let id = format!("ready-payment-{serial}");
            self.record_benefit(json!({
                "kind": "readyPayment",
                "seatId": seat,
                "amount": amount,
                "ruleEffectId": id,
            }))?;
            let Some(operation) = self
                .state
                .operations
                .last()
                .filter(|op| op.rule_effect_id.as_deref() == Some(id.as_str()))
                .map(|op| op.id.clone())
            else {
                return rejected("Delayed payments require recorded event provenance.");
            };
            let mut payment = json!({
                "id": id,
                "turn": self.state.turn + 1,
                "timing": field(op, "timing")?,
                "amount": amount,
                "seatId": seat,
                "sourceId": source_id,
                "operationId": operation,
            });
            if let (Some(value), Some(payment)) = (per_free_trade, payment.as_object_mut()) {
                payment.insert("perFreeTrade".to_owned(), value.clone());
            }
            let payment = literal(payment)?;
            self.state
                .ready_payments
                .get_or_insert_default()
                .push(payment);
        }
        Ok(())
    }

    // ts: the drawPerOwnSupportingCharacters op
    /// A participation restriction skips the draw and the Shadow War check after it, which is not
    /// translated.
    fn draw_per_supporters(&mut self, actor: &str, op: &Value) -> EngineResult<()> {
        let conflict = self.effect_conflict("There is no resolving conflict.")?;
        if op
            .get("onlyIfNoParticipationRestrictions")
            .and_then(Value::as_bool)
            == Some(true)
            && let Some(card) = conflict
                .card_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
            && self.behavior(card)?.is_some_and(|b| {
                b.conflict
                    .as_ref()
                    .is_some_and(|c| c.participation_require_bold_trait.is_some())
            })
        {
            return Err(EngineError::Unsupported(
                "drawPerOwnSupportingCharacters: a participation restriction",
            ));
        }
        let mut supporters = 0.0;
        for commitment in &conflict.commitments {
            if commitment.seat_id == actor
                && commitment.role == CommitmentRole::Support
                && self.def(self.instance(&commitment.instance_id)?)?.primary_type
                    == CardType::Character
            {
                supporters += 1.0;
            }
        }
        let draws = (supporters / number(op, "divisor")?).floor();
        let mut drawn = 0.0;
        while drawn < draws {
            drawn += 1.0;
            let deck = self.deck(actor);
            if deck.is_empty() {
                break;
            }
            let context = DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            };
            self.draw_one(actor, &deck, context)?;
        }
        if draws > 0.0 {
            let seat = self.name(actor);
            let draws = js::number_to_string(draws);
            self.log("public", &format!("{seat} draws {draws} card(s)."), None)?;
        }
        Ok(())
    }

    // ts: the grantAlternateParticipation op
    fn grant_alternate_participation(
        &mut self,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let ability: AbilityName = literal(field(op, "ability")?.clone())?;
        let conflicts = &mut self.state.conflicts;
        let index = conflicts
            .iter()
            .position(|entry| targets.first() == Some(&entry.id))
            .or_else(|| {
                conflicts
                    .iter()
                    .position(|entry| entry.status == ConflictStateStatus::Initiated)
            });
        let Some(conflict) = index.and_then(|index| conflicts.get_mut(index)) else {
            return rejected("Choose a conflict.");
        };
        if !conflict.alternate_participation_abilities.contains(&ability) {
            conflict.alternate_participation_abilities.push(ability);
        }
        Ok(())
    }

    // ts: the takeOutsideIntoHand op
    fn take_outside_into_hand(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let outside = |card: &crate::model::CardInstance| {
            card.owner_seat == actor && card.zone == ZoneName::Outside
        };
        let first = self.state.instances.values().find(|card| {
            outside(card) && !js::truthy_str(card.stored_on_instance_id.as_deref())
        });
        let Some(first) = first else {
            return rejected("There is no outside-game card available.");
        };
        let picked = match targets.first().filter(|id| !id.is_empty()) {
            Some(id) => self.state.instances.get(id),
            None => Some(first),
        };
        let Some(id) = picked.filter(|card| outside(card)).map(|card| card.id.clone()) else {
            return rejected("Choose an outside-game card.");
        };
        self.move_zone(&id, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(&id)?;
        card.face_down = true;
        card.secret_key = format!("hand-{id}-{serial}");
        let seat = self.name(actor);
        self.log(
            "public",
            &format!("{seat} adds a card from outside the game to hand."),
            None,
        )
    }

    // ts: the discardTopOfDeck op
    fn discard_top_of_deck(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let amount = if op.get("amount").and_then(Value::as_str) == Some("shadowPlusVorlon") {
            let source = self.instance(source_id)?;
            self.play_shadow_influence(actor, source)? + self.play_vorlon_influence(actor, source)?
        } else {
            number(op, "amount")?
        };
        let order = self.state.deck_order.get(actor).cloned().unwrap_or_default();
        let take = usize::try_from(safe_integer(
            js::max(0.0, js::min(amount, order.len() as f64)),
            "discardTopOfDeck",
        )?)
        .map_err(|_| EngineError::Invariant("a negative discard count"))?;
        self.with_discard_batch(|engine| {
            for id in order.iter().take(take) {
                if engine.state.instances.contains_key(id) {
                    engine.move_zone(id, ZoneName::Discard)?;
                    engine.instance_mut(id)?.face_down = false;
                }
            }
            Ok(())
        })?;
        self.set_deck_order(actor, order.iter().skip(take).cloned().collect())?;
        let seat = self.name(actor);
        self.log(
            "public",
            &format!("{seat} discards {take} card(s) from the top of the deck."),
            None,
        )
    }

    // ts: Engine.resolveEndShadowWar
    fn end_shadow_war(&mut self, op: &Value) -> EngineResult<()> {
        let op: EffectOpObject335 = literal(op.clone())?;
        let lower = |names: Option<&Vec<String>>| -> Vec<String> {
            names
                .into_iter()
                .flatten()
                .map(|name| name.to_lowercase())
                .collect()
        };
        let named = match op.include_named.as_ref() {
            Some(names) => lower(Some(names)),
            None => vec!["kosh naranek".to_owned(), "ambassador kosh".to_owned()],
        };
        let excluded = lower(op.exclude_named.as_ref());
        let parts = lower(op.include_name_includes.as_ref());
        let characters = op.remove_shadow_vorlon_characters != Some(false);
        let locations = op.remove_shadow_vorlon_locations != Some(false);
        let fleets = match op.fleet_destination {
            Some(EffectOpObject335FleetDestination::Removed) => ZoneName::Removed,
            _ => ZoneName::Discard,
        };
        let ban = op.ban_removed_from_reentry == Some(true);

        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in &ids {
            let Some(card) = self.state.instances.get(id) else {
                continue;
            };
            if matches!(
                card.zone,
                ZoneName::Deck | ZoneName::Hand | ZoneName::Discard | ZoneName::Removed
            ) {
                continue;
            }
            let definition = self.def(card)?;
            let (primary, identity) = (definition.primary_type, definition.identity_key.clone());
            let name = definition.name.to_lowercase();
            if excluded.contains(&name) {
                continue;
            }
            let race = self.race(card)?;
            let zone = if named.contains(&name) || parts.iter().any(|part| name.contains(part)) {
                ZoneName::Removed
            } else if !matches!(race.as_deref(), Some("Shadow" | "Vorlon"))
                || primary == CardType::Character
                    && self
                        .state
                        .factions
                        .iter()
                        .any(|seat| seat.ambassador_instance_id.as_deref() == Some(id.as_str()))
            {
                continue;
            } else if primary == CardType::Character && characters
                || primary == CardType::Location && locations
            {
                ZoneName::Removed
            } else if primary == CardType::Fleet {
                fleets
            } else {
                continue;
            };
            self.remove_instance(id, zone)?;
            if ban && !self.state.banned_identity_keys.contains(&identity) {
                self.state.banned_identity_keys.push(identity);
            }
        }
        for id in &ids {
            let Some(card) = self.state.instances.get(id) else {
                continue;
            };
            if !matches!(
                card.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            ) {
                continue;
            }
            let drakh = self.loyal_to(card, Some("Drakh"))?;
            let kept = op.purge_marks_except_drakh == Some(true) && drakh;
            let shadow = !kept && !self.purge_mark_blocked(MarkName::Shadow)?;
            let vorlon = !kept && !self.purge_mark_blocked(MarkName::Vorlon)?;
            let card = self.instance_mut(id)?;
            if shadow && card.marks.shadow.is_some_and(|marks| marks > 0) {
                card.marks.shadow = Some(0);
            }
            if vorlon && card.marks.vorlon.is_some_and(|marks| marks > 0) {
                card.marks.vorlon = Some(0);
            }
            if drakh
                && let Some(chaos) = op.chaos_on_drakh
                && js::truthy_number(chaos.0)
            {
                card.chaos += safe_integer(chaos.0, "chaosOnDrakh")?;
            }
        }
        self.state.shadow_influence = 0;
        self.state.vorlon_influence = 0;
        self.state.shadow_war_has_begun =
            Some(self.state.shadow_war_has_begun == Some(true) || self.state.shadow_war);
        self.state.shadow_war = false;
        self.state.shadow_vorlon_influence_locked = true;
        self.log(
            "public",
            "The Shadow War is over. Shadow and Vorlon influence cannot increase.",
            None,
        )
    }

    // ts: the combatAftermath op
    fn apply_combat_aftermath(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = text(op, "kind")?;
        let conflict_id = text(op, "conflictId")?;
        let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id);
        let eligible = match conflict {
            Some(conflict) => {
                let seats = self.combat_aftermath_seats(actor, conflict, kind)?;
                targets.first().is_some_and(|target| seats.contains(target))
            }
            None => false,
        };
        let Some(conflict) = conflict.filter(|_| eligible) else {
            return rejected("That combat consequence target changed.");
        };
        let initiator = conflict.initiator_seat.clone();
        let seat = self.first_target_seat(targets, actor);
        match kind {
            "interference" => self.raise_tension_toward(actor, &seat, 2.0, source_id),
            "guilt" => {
                let mut neutralized: Vec<(&str, i64)> = Vec::new();
                for entry in conflict.recovery_neutralizations.iter().flatten() {
                    let key = (entry.id.as_str(), entry.generation);
                    if entry.seat_id == seat && !neutralized.contains(&key) {
                        neutralized.push(key);
                    }
                }
                let rating = self
                    .reader()
                    .effective_influence_rating(faction(&self.state, &seat)?)?;
                let amount = js::min(2.0 * neutralized.len() as f64, rating);
                let discard: EffectOp =
                    literal(json!({ "op": "discardTopOfDeck", "amount": amount }))?;
                self.apply_ops(&seat, source_id, &[discard], &[])
            }
            _ => {
                let ambassador = faction(&self.state, &initiator)?
                    .ambassador_instance_id
                    .clone()
                    .filter(|id| !id.is_empty());
                let loss: EffectOp = literal(json!({ "op": "loseInfluence", "amount": 1 }))?;
                let unrest: EffectOp = literal(json!({
                    "op": "adjustUnrest",
                    "amount": 1,
                    "who": "target",
                    "record": true,
                }))?;
                self.apply_ops(actor, source_id, &[loss, unrest], &[format!("seat:{initiator}")])?;
                if let Some(ambassador) = ambassador {
                    let weaken: EffectOp = literal(json!({
                        "op": "continuousAbility",
                        "ability": "diplomacy",
                        "amount": -2,
                        "until": "permanent",
                    }))?;
                    self.apply_ops(actor, source_id, &[weaken], &[ambassador])?;
                }
                let gain: EffectOp = literal(json!({ "op": "gainInfluence", "amount": 1 }))?;
                self.apply_ops(&seat, source_id, &[gain], &[])
            }
        }
    }
}

impl Engine {
    // ts: Engine.loyaltyCandidates
    /// Each pair as the copy's and the target's ID and generation, in TypeScript's order.
    pub(super) fn loyalty_candidates(&self, actor: &str) -> EngineResult<Vec<[(String, i64); 2]>> {
        let seat = faction(&self.state, actor)?;
        let mut pairs = Vec::new();
        for copy in self.hand(actor)? {
            let copy_definition = self.def(copy)?;
            if copy_definition.primary_type != CardType::Character
                || copy_definition.identity_class != crate::model::IdentityClass::Limited
            {
                continue;
            }
            for target in self.state.instances.values() {
                if !self.in_play(target)
                    || target.controller_seat == actor
                    || self.def(target)?.primary_type != CardType::Character
                    || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref()
                        == Some(target.id.as_str())
                    || self.def(target)?.identity_key != copy_definition.identity_key
                {
                    continue;
                }
                let prior = self.context.loyalty_sponsor_target.replace(Some(super::IdGeneration {
                    id: target.id.clone(),
                    generation: target.entry_generation,
                }));
                let sponsor = self.can_sponsor(seat, copy, false, true);
                self.context.loyalty_sponsor_target.replace(prior);
                if sponsor? {
                    pairs.push([
                        (copy.id.clone(), copy.entry_generation),
                        (target.id.clone(), target.entry_generation),
                    ]);
                }
            }
        }
        Ok(pairs)
    }

    // ts: Engine.playLoyaltyContest
    pub(super) fn play_loyalty_contest(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let pairs = self.loyalty_candidates(actor)?;
        let key = |[(copy, copy_generation), (target, target_generation)]: &[(String, i64); 2]| {
            format!("{copy}|{copy_generation}|{target}|{target_generation}")
        };
        let mut options = Vec::new();
        for pair in &pairs {
            let [(copy, _), (target, _)] = pair;
            let label = format!(
                "Sponsor {}; contest {}'s copy",
                self.def(self.instance(copy)?)?.name,
                self.name(&self.instance(target)?.controller_seat)
            );
            options.push(json!({"id": key(pair), "label": label}));
        }
        let parts = vec![json!(self.state.turn)];
        let selected = self.continuity_rule_decision(actor, source_id, "loyalty-copies", parts, options, true)?;
        let Some([(copy, _), (target, target_generation)]) =
            pairs.into_iter().find(|pair| selected.as_deref() == Some(key(pair).as_str()))
        else {
            return rejected("Choose a sponsor-eligible Limited character and the opponent's copy.");
        };
        let prior = self.context.loyalty_sponsor_target.replace(Some(super::IdGeneration {
            id: target.clone(),
            generation: target_generation,
        }));
        let entered = self.enter_play_sponsored(&copy, ZoneName::Support, actor, actor, None);
        self.context.loyalty_sponsor_target.replace(prior);
        entered?;
        self.record_benefit(json!({
            "kind": "eventEntry", "entryOrigin": "hand", "seatId": actor, "amount": 1,
            "targetInstanceId": copy, "targetEntryGeneration": self.instance(&copy)?.entry_generation,
            "sourceInstanceId": source_id,
        }))?;
        let demote: EffectOp = literal(json!({"op": "demoteReversibly"}))?;
        let rotate: EffectOp = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
        self.apply_ops(actor, source_id, &[demote.clone(), rotate.clone()], std::slice::from_ref(&target))?;
        if self.instance(&copy)?.zone == ZoneName::InnerCircle {
            self.apply_ops(actor, source_id, &[demote], std::slice::from_ref(&copy))?;
        }
        self.apply_ops(actor, source_id, &[rotate], std::slice::from_ref(&copy))?;
        let id = format!("loyalty-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let source = self.instance(source_id)?;
        let source_generation = source.entry_generation;
        let mut entries = Vec::new();
        for card_id in [&copy, &target] {
            let card = self.instance(card_id)?;
            entries.push(crate::model::LoyaltyContestsEntries {
                id: card.id.clone(),
                generation: card.entry_generation,
                seat: card.controller_seat.clone(),
            });
        }
        self.state.loyalty_contests.get_or_insert_with(Vec::new).push(crate::model::LoyaltyContests {
            id: id.clone(),
            source_id: source_id.to_owned(),
            source_generation,
            due_turn: self.state.turn + 1,
            entries,
            bids: js::JsRecord::new(),
            settled: None,
        });
        self.record_benefit(json!({"kind": "loyaltyContest", "seatId": actor, "amount": 1, "ruleEffectId": id}))
    }
}

impl Engine {
    // ts: Engine.applyOps, the foreignCharacterAction op (Puppeteer)
    pub(super) fn begin_puppeteer_action(
        &mut self,
        actor: &str,
        source_id: &str,
        target_id: Option<&String>,
    ) -> EngineResult<()> {
        const ILLEGAL: &str = "That Puppeteer target is no longer legal.";
        let target = match target_id.map(|id| self.state.instances.get(id)) {
            Some(Some(target)) => target,
            _ => return rejected(ILLEGAL),
        };
        let source = self.instance(source_id)?;
        let behavior = self.behavior(source)?;
        let Some(event) = behavior.as_ref().and_then(|behavior| behavior.event.as_ref()) else {
            return rejected(ILLEGAL);
        };
        if !self.event_additional_target_legal(actor, event, target, None)? {
            return rejected(ILLEGAL);
        }
        let mut frame = self.foreign_action_frame(actor, source, target, crate::model::ForeignCharacterActionKind::Puppeteer);
        let target_id = target.id.clone();
        frame.event_sequence = Some(self.state.sequence);
        self.state.foreign_character_action = Some(frame.clone());
        if self.foreign_native_options(&frame, true)?.is_empty() {
            return rejected("That character has no legal action for Puppeteer.");
        }
        self.rotate_by_controller(&target_id, actor, super::sponsor_sources::RotationPurpose::Effect)?;
        let target = self.instance(&target_id)?;
        let (sequence, generation) = (target.rotation_sequence, target.entry_generation);
        if let Some(held) = self.state.foreign_character_action.as_mut() {
            held.rotation_prepaid = true;
            held.rotation_sequence = sequence;
        }
        self.record_benefit(json!({
            "kind": "forcedRotation", "seatId": actor, "amount": 1, "targetInstanceId": target_id,
            "targetEntryGeneration": generation, "effectSequence": sequence, "effectTurn": self.state.turn,
        }))
    }
}

impl Engine {
    // ts: Engine.combatSearchFirstOneOptions
    /// Each option as its ID, generation, kind and label.
    pub(crate) fn combat_search_first_one_options(
        &self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<Vec<(String, i64, crate::model::CardInstanceCombatSearchPlanAllocationsKind, String)>> {
        use crate::model::CardInstanceCombatSearchPlanAllocationsKind as Kind;
        let mut out = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            let Some(card) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            let printed = self.content.definition(&card.definition_id);
            let required = self.definition_played_mark(printed, MarkName::Shadow)?
                || self.definition_played_mark(printed, MarkName::Vorlon)?;
            let name = self.def(card)?.name.clone();
            if matches!(name.as_str(), "Shadow Cloud" | "Vorlon Planet Killer") {
                out.push((conflict.id.clone(), card.entry_generation, Kind::Conflict7, format!("7 opposition to {name}")));
            }
            if required {
                out.push((conflict.id.clone(), card.entry_generation, Kind::Conflict3, format!("3 opposition to {name}")));
            }
        }
        let source_name = self.def(self.instance(source_id)?)?.name.clone();
        for fleet in self.state.instances.values() {
            if !self.in_play(fleet) {
                continue;
            }
            let definition = self.def(fleet)?;
            if definition.primary_type != CardType::Fleet
                || !self.reader().effective_loyalties(fleet, &definition)?.iter()
                    .any(|race| matches!(race.as_deref(), Some("Shadow" | "Vorlon")))
                || self.event_host_protected(actor, Some(&fleet.id), Some("fleet"), Some(&source_name))?
            {
                continue;
            }
            out.push((fleet.id.clone(), fleet.entry_generation, Kind::Fleet, format!("1 damage to {}", definition.name)));
        }
        Ok(out)
    }

    // ts: Engine.combatSearchApply
    pub(super) fn combat_search_apply(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: crate::model::CombatSearchPolicy,
    ) -> EngineResult<()> {
        use crate::model::CardInstanceCombatSearchPlanAllocationsKind as Kind;
        if kind == crate::model::CombatSearchPolicy::FirstOne {
            let source = self.instance(source_id)?;
            let seat = faction(&self.state, actor)?;
            // ts: Engine.combatSearchFirstOneReady
            let ready = self.state.shadow_war
                && self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
                && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0;
            let plan = match source.combat_search_plan.as_deref() {
                Some(plan) if plan.generation == source.entry_generation && ready => plan.clone(),
                _ => return rejected("The allocation changed."),
            };
            let options = self.combat_search_first_one_options(actor, source_id)?;
            for row in plan.allocations.unwrap_or_default() {
                if !options.iter().any(|(id, generation, kind, _)| {
                    *id == row.id && *kind == row.kind && *generation as f64 == row.generation.0
                }) {
                    return rejected("An allocation target changed.");
                }
                let op: EffectOp = if row.kind == Kind::Fleet {
                    literal(json!({"op": "dealDamage", "amount": row.amount, "attack": false}))?
                } else {
                    let per = if row.kind == Kind::Conflict7 { 7.0 } else { 3.0 };
                    literal(json!({"op": "conflictStrength", "role": "oppose", "amount": row.amount.0 * per}))?
                };
                self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&row.id))?;
            }
            return Ok(());
        }
        if kind != crate::model::CombatSearchPolicy::Valen {
            return rejected("That combat/search operation requires its native trigger.");
        }
        const NO_RANGER: &str = "Valen requires your non-ambassador Ranger One to have supported Babylon 4.";
        let Some(conflict) = self.current_resolving()? else {
            return rejected(NO_RANGER);
        };
        let ranger = self.combat_search_ranger(actor, conflict)?.map(|card| card.id.clone());
        let (Some(ranger), true) = (ranger, self.conflict_is_babylon4(conflict)?) else {
            return rejected(NO_RANGER);
        };
        let conflict_id = conflict.id.clone();
        // ts: Engine.markConflictIrreversible
        if self.context.aftermath_play_context_id.is_none()
            && let Some(context) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(&context, "Valen removes Ranger One and searches a private deck.");
        }
        let loss = (self.state.shadow_influence as f64 / 3.0).ceil();
        let ops: [EffectOp; 2] = [
            literal(json!({"op": "loseShadowInfluence", "amount": loss}))?,
            literal(json!({"op": "removeFromGame"}))?,
        ];
        self.apply_ops(actor, source_id, &ops, std::slice::from_ref(&ranger))?;
        self.with_discard_batch(|engine| {
            let ids: Vec<String> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let Some(fleet) = engine.state.instances.get(&id) else { continue };
                if engine.in_play(fleet)
                    && engine.def(fleet)?.primary_type == CardType::Fleet
                    && engine.loyal_to(fleet, Some("Shadow"))?
                {
                    engine.remove_instance(&id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })?;
        for (from, to) in [("Human", "Minbari"), ("Minbari", "Human")] {
            let key = super::sponsor_costs::tension_key(from, to);
            let before = self.state.tensions.get(&key).copied()
                .unwrap_or_else(|| super::fresh_state::initial_tension(from, to));
            self.set_tension(&key, (before - 1) as f64, Some(actor))?;
            let after = self.state.tensions.get(&key).copied().unwrap_or(before);
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        let seat = faction(&self.state, actor)?;
        let fee = self.agenda_round_fee(actor)? + self.unrest_play_surcharge(actor)?;
        let mut eligible = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character || !self.loyal_to(card, Some("Vorlon"))? {
                continue;
            }
            let mut in_hand = card.clone();
            in_hand.zone = ZoneName::Hand;
            if !self.can_sponsor(seat, &in_hand, false, true)? {
                continue;
            }
            let amount = fee + self.shadow_card_surcharge(seat, &definition)? + self.sponsor_text_application(&definition)?;
            if self.incoming_entry_affordable(actor, card, amount)? {
                eligible.push((id.clone(), definition.name.clone()));
            }
        }
        if eligible.is_empty() {
            return self.finish_search(actor, &[]);
        }
        let options = eligible.iter().map(|(id, name)| json!({"id": id, "label": name})).collect();
        let parts = vec![json!(conflict_id), json!(self.state.turn)];
        let selected = self.continuity_rule_decision(actor, source_id, "combat-valen-search", parts, options, true)?;
        let Some((card_id, _)) = eligible.into_iter().find(|(id, _)| selected.as_deref() == Some(id.as_str())) else {
            return rejected("Choose a Vorlon character meeting all free-entry requirements.");
        };
        self.finish_search(actor, &[card_id.as_str()])?;
        let generation = self.instance(&card_id)?.entry_generation;
        self.state.combat_search_valen = Some(crate::model::CombatSearchValen {
            actor: actor.to_owned(),
            source_id: source_id.to_owned(),
            conflict_id,
            card_id,
            generation,
            stage: crate::model::WaitingOrPlaying::Waiting,
        });
        Ok(())
    }
}

impl Engine {
    // ts: Engine.applyOps, the dustBoost op
    pub(super) fn dust_boost(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target_id = targets.first().map_or("", String::as_str);
        let Some(target) = self.state.instances.get(target_id).filter(|target| target.controller_seat == actor) else {
            return rejected("Dust must target a character you control.");
        };
        let printed_psi = self.def(target)?.printed_abilities.psi.unwrap_or(0);
        let target_id = target.id.clone();
        let mut modifier = serde_json::Map::new();
        if let Some(action) = self.ongoing_action_id(source_id)? {
            modifier.insert("cardActionId".to_owned(), json!(action));
        }
        modifier.insert("ability".to_owned(), json!("psi"));
        modifier.insert("amount".to_owned(), json!(6));
        modifier.insert("until".to_owned(), json!("endOfTurn"));
        modifier.insert("sourceId".to_owned(), json!(source_id));
        modifier.insert("createsPsi".to_owned(), json!(true));
        let modifier = literal(Value::Object(modifier))?;
        let target = self.instance_mut(&target_id)?;
        target.dust_started_zero_psi = printed_psi <= 0;
        target.dust_neutralize_at_eot = true;
        target.continuous.push(modifier);
        Ok(())
    }
}

impl Engine {
    // ts: Engine.applyOps, the clearSevereDamage op, with Engine.payHealingInfluence
    pub(super) fn clear_severe_damage(&mut self, targets: &[String]) -> EngineResult<()> {
        let target_id = targets.first().map_or("", String::as_str);
        let Some(target) = self.state.instances.get(target_id) else {
            return rejected("Choose a character.");
        };
        let cost = self.healing_influence_cost(target, target.severe_damage as f64)?;
        if cost != 0.0 {
            let payer = self.character_action_seat(target)?.to_owned();
            if let Some(error) = self.pay_influence(&payer, cost)? {
                return Err(EngineError::Rejected(error));
            }
        }
        self.instance_mut(target_id)?.severe_damage = 0;
        Ok(())
    }
}

impl Engine {
    // ts: Engine.promptTraitBenefit
    pub(crate) fn prompt_trait_benefit(&mut self) -> EngineResult<()> {
        while let Some(item) = self.state.trait_benefits.as_ref().and_then(|queue| queue.first()).cloned() {
            let live = match self.state.instances.get(&item.target_id) {
                Some(target) => self.in_play(target) && target.entry_generation == item.generation
                    && !faction(&self.state, &item.seat_id)?.eliminated,
                None => false,
            };
            if !live {
                if let Some(queue) = self.state.trait_benefits.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            if self.state.trait_benefit_resume.is_none() {
                self.state.trait_benefit_resume = Some(crate::model::Pending { pending: self.state.pending.clone() });
            }
            let name = self.def(self.instance(&item.target_id)?)?.name.clone();
            let choice = self.choice(
                json!({
                    "questionSourceId": item.source_id, "chooserSeat": item.seat_id, "kind": "list",
                    "optional": false, "visibility": "public",
                    "prompt": format!("Choose a Nightwatch Collaborators benefit for {name}."),
                    "publicPrompt": format!("{} is choosing a Nightwatch benefit.", self.name(&item.seat_id)),
                    "options": [
                        {"id": "diplomacy", "label": "Gain +2 Diplomacy"},
                        {"id": "intrigue", "label": "Gain +1 Intrigue"},
                        {"id": "conspiracy", "label": "Gain one Conspiracy mark"},
                    ],
                    "min": 1, "max": 1,
                }),
                literal(json!({"flow": "trait-benefit", "benefitId": item.id}))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        if let Some(resume) = self.state.trait_benefit_resume.take() {
            self.state.pending = resume.pending;
        }
        Ok(())
    }

    // ts: the trait-benefit flow of Engine.resolveOptionNative
    pub(crate) fn finish_trait_benefit(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let item = self.state.trait_benefits.as_ref().and_then(|queue| queue.first()).cloned();
        let Some(item) = item.filter(|item| {
            pending.resume.get("benefitId").and_then(Value::as_str) == Some(item.id.as_str()) && actor == item.seat_id
        }) else {
            return rejected("That trait benefit changed.");
        };
        let live = self.state.instances.contains_key(&item.source_id)
            && self.state.instances.get(&item.target_id)
                .is_some_and(|target| self.in_play(target) && target.entry_generation == item.generation);
        if live {
            let op: EffectOp = if option == "conspiracy" {
                literal(json!({"op": "addMark", "mark": "conspiracy", "amount": 1}))?
            } else {
                let amount = if option == "diplomacy" { 2 } else { 1 };
                literal(json!({"op": "continuousAbility", "ability": option, "amount": amount, "until": "permanent"}))?
            };
            self.apply_ops(actor, &item.source_id, &[op], std::slice::from_ref(&item.target_id))?;
        }
        if let Some(queue) = self.state.trait_benefits.as_mut() {
            queue.remove(0);
        }
        self.prompt_trait_benefit()
    }
}

impl Engine {
    // ts: Engine.retaliationTargets
    pub(super) fn retaliation_targets(&self, entry: &crate::model::EntryRetaliations) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut out = Vec::new();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, entry.race.as_deref())?
                && !self.event_host_protected(&entry.actor, Some(&card.id), Some("character"), None)?
            {
                out.push(card);
            }
        }
        Ok(out)
    }

    // ts: Engine.promptEntryRetaliation
    pub(crate) fn prompt_entry_retaliation(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("entry-retaliation") {
            return Ok(false);
        }
        let turn = self.state.turn;
        let mut queued = Vec::new();
        for policy in self.state.conflict_entry_policies.iter_mut().flatten() {
            if policy.kind != crate::model::ConflictEntryPoliciesKind::Retaliation
                || policy.turn != turn
                || policy.canceled.unwrap_or(false)
            {
                continue;
            }
            for attack in self.state.attack_history.iter().flatten() {
                if !attack.completed || attack.turn != policy.turn || attack.sequence <= policy.start_sequence {
                    continue;
                }
                let victims = match &attack.neutralized_targets {
                    Some(victims) => victims.iter()
                        .map(|victim| (victim.id.clone(), victim.generation, victim.seat_id.clone(), victim.r#type.clone()))
                        .collect(),
                    None if attack.neutralized == Some(true) => vec![(
                        attack.target_id.clone(), attack.target_generation, attack.target_seat.clone(),
                        attack.target_type.clone().unwrap_or_default(),
                    )],
                    None => Vec::new(),
                };
                for (id, generation, seat, kind) in victims {
                    if seat != policy.actor || !matches!(kind.as_str(), "character" | "fleet") {
                        continue;
                    }
                    let key = format!("{}:{id}:{generation}", attack.id);
                    if policy.seen.contains(&key) {
                        continue;
                    }
                    policy.seen.push(key.clone());
                    queued.push(crate::model::EntryRetaliations {
                        policy_id: policy.id.clone(),
                        key,
                        race: attack.attacker_race.clone().flatten(),
                        actor: policy.actor.clone(),
                    });
                }
            }
        }
        if !queued.is_empty() {
            self.state.entry_retaliations.get_or_insert_with(Vec::new).extend(queued);
        }
        while let Some(entry) = self.state.entry_retaliations.as_ref().and_then(|queue| queue.first()).cloned() {
            let source = self.entry_policies(crate::model::ConflictEntryPoliciesKind::Retaliation)
                .into_iter().find(|policy| policy.id == entry.policy_id).map(|policy| policy.source.id.clone());
            let mut options = Vec::new();
            let mut generations = serde_json::Map::new();
            if source.is_some() {
                for card in self.retaliation_targets(&entry)? {
                    options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                    generations.insert(card.id.clone(), json!(card.entry_generation));
                }
            }
            if options.is_empty() {
                if let Some(queue) = self.state.entry_retaliations.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            let prior = serde_json::to_value(&self.state.pending).map_err(|error| {
                EngineError::Unrepresentable(format!("a pending choice did not serialize: {error}"))
            })?;
            let choice = self.choice(
                json!({
                    "questionSourceId": source, "chooserSeat": entry.actor, "kind": "target", "optional": false,
                    "visibility": "public",
                    "prompt": "Choose an Inner Circle character loyal to the attacker's race to suffer 2 damage.",
                    "publicPrompt": format!("{} chooses a retaliation target.", self.name(&entry.actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({
                    "flow": "entry-retaliation", "policyId": entry.policy_id, "key": entry.key,
                    "priorPending": prior, "generations": generations,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: the entry-retaliation flow of Engine.resolveOptionNative
    pub(crate) fn finish_entry_retaliation(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let entry = self.state.entry_retaliations.as_ref().and_then(|queue| queue.first()).cloned();
        let policy = self.state.conflict_entry_policies.iter().flatten()
            .find(|policy| resume.get("policyId").and_then(Value::as_str) == Some(policy.id.as_str()))
            .cloned();
        let legal = match (&entry, &policy, self.state.instances.get(option)) {
            (Some(entry), Some(policy), Some(target)) => {
                resume.get("key").and_then(Value::as_str) == Some(entry.key.as_str())
                    && !policy.canceled.unwrap_or(false)
                    && policy.turn == self.state.turn
                    && resume.get("generations").and_then(|entries| entries.get(&target.id))
                        .and_then(Value::as_i64) == Some(target.entry_generation)
                    && self.retaliation_targets(entry)?.iter().any(|card| card.id == target.id)
            }
            _ => false,
        };
        let (true, Some(policy)) = (legal, policy) else {
            return rejected("That retaliation choice changed.");
        };
        if let Some(queue) = self.state.entry_retaliations.as_mut() {
            queue.remove(0);
        }
        self.state.pending = match resume.get("priorPending") {
            Some(Value::Null) | None => None,
            Some(prior) => Some(literal(prior.clone())?),
        };
        // shortcut: TypeScript falls back to the stored source copy once the source left the
        // instances; that case stays guarded until a test reaches it.
        if !self.state.instances.contains_key(&policy.source.id) {
            return Err(EngineError::Unsupported("entry-retaliation: a removed policy source"));
        }
        let target = option.to_owned();
        let op: EffectOp = literal(json!({"op": "dealDamage", "amount": 2, "attack": false}))?;
        self.record_conflict_entry_policy_effects(&policy.id, |engine| {
            engine.apply_ops(actor, &policy.source.id, &[op], std::slice::from_ref(&target))
        })?;
        self.pump()
    }
}
