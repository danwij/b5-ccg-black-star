//! What answers a participation: Sneak Attack before a fleet supports, and Psychic Trauma after a
//! character opposes with Psi.

use super::{
    Engine,
    attack_choices::rejected,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal, safe_integer},
    participation::{Chosen, ability_text},
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CombatSearchPolicy, CommitmentRole, EventBehaviorRoundEvent,
    PhaseName, RoundSneak, RoundSneakArgs, SupportOrOppose, ZoneName,
};
use serde_json::{Map, Value, json};

/// The arguments a Sneak Attack keeps so its participation can go on.
pub(super) fn sneak_args(
    option: &str,
    selected_source: Option<AbilityName>,
    selected: Option<Chosen>,
    side: Option<&str>,
    silent: bool,
    holo_payments: &Map<String, Value>,
) -> EngineResult<RoundSneakArgs> {
    let mut args = json!({
        "option": option, "resolutionReaction": false, "silent": silent, "holoPayments": holo_payments,
    });
    if let Some(fields) = args.as_object_mut() {
        if let Some(source) = selected_source {
            fields.insert("selectedSource".to_owned(), json!(ability_text(source)));
        }
        if let Some(chosen) = selected {
            let mut permission = json!({"source": ability_text(chosen.source), "as": ability_text(chosen.counts_as)});
            for (key, value) in [("half", chosen.half), ("highest", chosen.highest)] {
                if value && let Some(fields) = permission.as_object_mut() {
                    fields.insert(key.to_owned(), json!(true));
                }
            }
            fields.insert("selectedPermission".to_owned(), permission);
        }
        if let Some(side) = side {
            fields.insert("selectedSide".to_owned(), json!(side));
        }
    }
    literal(args)
}

impl Engine {
    // ts: Engine.roundSneakTarget
    pub(super) fn round_sneak_target(&self, actor: &str, target: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(target)?;
        Ok(self.in_play(target)
            && target.controller_seat != actor
            && definition.primary_type == CardType::Fleet
            && !target.rotated
            && !target.neutralized
            && definition.printed_cost.is_some()
            && definition.undefined_influence_cost != Some(true)
            && !self.effect_untargetable(target)?
            && !self.crusade_protected(target)?
            && self.can_rotate_card(target, actor, RotationPurpose::Effect)?
            && !self.event_host_protected(actor, Some(&target.id), Some("fleet"), None)?)
    }

    // ts: Engine.roundSneakInterrupt
    /// Whether a Sneak Attack was played, which carries the support on itself.
    pub(super) fn round_sneak_interrupt(
        &mut self,
        actor: &str,
        card: &CardInstance,
        conflict_id: &str,
        args: RoundSneakArgs,
        support_cost: f64,
    ) -> EngineResult<bool> {
        if card.controller_seat != actor
            || self.def(card)?.primary_type != CardType::Fleet
            || !args.option.starts_with("support:")
            || args.resolution_reaction
            || self.state.phase != PhaseName::Action
            || self.state.round_sneak.as_ref().is_some_and(|old| old.event_id.is_some())
        {
            return Ok(false);
        }
        let mut seen = self
            .state
            .round_sneak
            .as_ref()
            .filter(|old| old.fleet_id == card.id)
            .map(|old| old.seen.clone())
            .unwrap_or_default();
        let mut events = Vec::new();
        for event in self.hand(actor)? {
            if !seen.contains(&event.id)
                && self.behavior(event)?.is_some_and(|b| {
                    b.event.as_ref().and_then(|e| e.round_event) == Some(EventBehaviorRoundEvent::Sneak)
                })
            {
                events.push(event.id.clone());
            }
        }
        for event_id in events {
            let event = self.instance(&event_id)?;
            let mut targets = Vec::new();
            let mut options = vec![json!({"id": "decline", "label": "Do not play Sneak Attack"})];
            for target in self.state.instances.values() {
                if !self.round_sneak_target(actor, target)? {
                    continue;
                }
                let cost = self.event_influence_cost(actor, event, Some(&target.id))?;
                if cost + support_cost <= self.payment_spendable(faction(&self.state, actor)?)? {
                    targets.push(target.id.clone());
                    options.push(json!({
                        "id": target.id,
                        "label": format!("{}: apply {cost} influence", self.def(target)?.name),
                    }));
                }
            }
            if targets.is_empty() {
                continue;
            }
            let answer = self.continuity_rule_decision(
                actor,
                &event_id,
                "round-sneak",
                vec![json!(card.id), json!(card.entry_generation), json!(conflict_id)],
                options,
                true,
            )?;
            let Some(target) = answer.filter(|answer| answer != "decline") else {
                seen.push(event_id);
                continue;
            };
            if !targets.contains(&target) {
                return rejected("That Sneak Attack target changed.");
            }
            seen.push(event_id.clone());
            self.state.round_sneak = Some(RoundSneak {
                actor: actor.to_owned(),
                turn: self.state.turn,
                fleet_id: card.id.clone(),
                fleet_generation: card.entry_generation,
                conflict_id: conflict_id.to_owned(),
                event_id: Some(event_id.clone()),
                support_cost: Some(safe_integer(support_cost, "roundSneakInterrupt")?),
                seen,
                args,
            });
            self.finish_play(actor, &event_id, Some(&target))?;
            return Ok(true);
        }
        self.state.round_sneak = None;
        Ok(false)
    }

    // ts: Engine.continueRoundSneak
    pub(super) fn continue_round_sneak(&mut self) -> EngineResult<()> {
        let Some(sneak) = self.state.round_sneak.as_mut() else {
            return Ok(());
        };
        sneak.event_id = None;
        let sneak = sneak.clone();
        let card = self.state.instances.get(&sneak.fleet_id).filter(|card| {
            sneak.turn == self.state.turn
                && card.entry_generation == sneak.fleet_generation
                && card.controller_seat == sneak.actor
        });
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == sneak.conflict_id);
        let legal = match (card, conflict) {
            (Some(card), Some(conflict)) => {
                self.can_participate(card, conflict, SupportOrOppose::Support, &card.controller_seat)?
            }
            _ => false,
        };
        if !legal {
            self.state.round_sneak = None;
            return rejected("The supporting fleet action changed.");
        }
        let args = &sneak.args;
        let selected = args.selected_permission.as_ref().map(|permission| Chosen {
            source: permission.source,
            counts_as: permission.r#as,
            half: permission.half == Some(true),
            highest: permission.highest == Some(true),
        });
        let payments = args.holo_payments.iter().map(|(key, paid)| (key.to_owned(), json!(paid))).collect();
        self.participate_with(
            &sneak.actor,
            &args.option,
            args.selected_source,
            selected,
            &payments,
            args.selected_side.as_deref(),
            args.resolution_reaction,
            args.silent,
        )
    }

    // ts: Engine.combatSearchTrauma
    pub(super) fn combat_search_trauma(
        &mut self,
        host_id: &str,
        conflict_id: &str,
        ability: AbilityName,
    ) -> EngineResult<()> {
        if ability != AbilityName::Psi {
            return Ok(());
        }
        let mut sources = Vec::new();
        for source in self.reader().attached_cards(host_id) {
            if source.face_down
                && self.in_play(source)
                && self.combat_search_kind(&source.id)? == Some(CombatSearchPolicy::Trauma)
                && self.contingency_host_live(source).is_some_and(|host| host.id == host_id)
                && !self.host_text_blanked(source)?
                && self.reveal_affordable(source)?
            {
                sources.push(source.id.clone());
            }
        }
        let host = self.instance(host_id)?;
        let key = vec![json!(conflict_id), json!(host_id), json!(host.entry_generation), json!(host.rotation_sequence)];
        let mut used: Vec<String> = Vec::new();
        for source_id in sources {
            let owner = self.instance(&source_id)?.controller_seat.clone();
            if used.contains(&owner) {
                continue;
            }
            let answer = self.continuity_rule_decision(
                &owner,
                &source_id,
                "combat-trauma",
                key.clone(),
                vec![
                    json!({"id": "decline", "label": "Do not reveal Psychic Trauma"}),
                    json!({"id": "reveal", "label": "Reveal Psychic Trauma and allocate damage"}),
                ],
                false,
            )?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            // ts: Engine.agendaRoundSecondary
            let start = self.state.operations.len();
            self.reveal_trauma(&owner, &source_id, conflict_id, &key)?;
            for operation in self.state.operations.iter_mut().skip(start) {
                operation.source_instance_id.get_or_insert_with(|| source_id.clone());
                operation.reversible = false;
                operation.conflict_id = None;
                operation.aftermath_play_id = None;
            }
            used.push(owner);
        }
        Ok(())
    }

    /// Reveal Psychic Trauma, then allocate two damage for each of its owner's teeps.
    fn reveal_trauma(
        &mut self,
        owner: &str,
        source_id: &str,
        conflict_id: &str,
        key: &[Value],
    ) -> EngineResult<()> {
        self.agenda_round_reveal(source_id, owner)?;
        self.instance_mut(source_id)?.face_down = false;
        self.remove_instance(source_id, ZoneName::Discard)?;
        self.log("public", &format!("{} reveals Psychic Trauma.", self.name(owner)), None)?;
        let mut teeps = 0;
        for card in controlled(&self.state.instances, owner) {
            if self.in_play(card) && self.is_teep(card)? {
                teeps += 1;
            }
        }
        let mut rows: Vec<(String, i64, i64)> = Vec::new();
        for step in 0..2 * teeps {
            let targets = self.trauma_targets(conflict_id)?;
            if targets.is_empty() {
                break;
            }
            let listed: Vec<Value> = rows
                .iter()
                .map(|(id, generation, amount)| json!({"id": id, "generation": generation, "amount": amount}))
                .collect();
            let mut parts = key.to_vec();
            parts.extend([json!(step), json!(listed)]);
            let options = targets
                .iter()
                .map(|(id, _, name)| json!({"id": id, "label": format!("1 damage to {name}")}))
                .collect();
            let answer =
                self.continuity_rule_decision(owner, source_id, "combat-trauma-damage", parts, options, false)?;
            let Some((id, generation, _)) = targets.into_iter().find(|(id, _, _)| Some(id) == answer.as_ref())
            else {
                return rejected("Choose a supporter or an attacker of an opposing character.");
            };
            match rows.iter_mut().find(|(row, _, _)| *row == id) {
                Some((_, _, amount)) => *amount += 1,
                None => rows.push((id, generation, 1)),
            }
        }
        for (id, generation, amount) in rows {
            if !self
                .state
                .instances
                .get(&id)
                .is_some_and(|card| card.entry_generation == generation && self.in_play(card))
            {
                return rejected("The allocated recipient changed.");
            }
            let op = literal(json!({"op": "dealDamage", "amount": amount, "attack": false}))?;
            self.apply_ops(owner, source_id, &[op], &[id])?;
        }
        Ok(())
    }

    /// The conflict's supporting characters and the attackers of its opposing ones.
    fn trauma_targets(&self, conflict_id: &str) -> EngineResult<Vec<(String, i64, String)>> {
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("combatSearchTrauma: the conflict"))?;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            let supports = conflict.commitments.iter().any(|entry| {
                entry.instance_id == card.id
                    && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    && entry.role == CommitmentRole::Support
                    && action_active(&self.state, entry.card_action_id.as_deref())
            });
            let attacked = || {
                self.state.attack_history.iter().flatten().any(|attack| {
                    attack.conflict_id.as_deref() == Some(conflict_id)
                        && attack.attacker_id == card.id
                        && attack.attacker_generation == card.entry_generation
                        && attack.target_was_opposing == Some(true)
                })
            };
            if definition.primary_type == CardType::Character && (supports || attacked()) {
                targets.push((card.id.clone(), card.entry_generation, definition.name.clone()));
            }
        }
        Ok(targets)
    }
}
