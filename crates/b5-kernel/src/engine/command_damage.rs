//! Damage outside an attack: the protections and contingencies a command's damage offers. The
//! first offer pauses the command; each answer replays it from its checkpoint.

use super::{
    Engine,
    attack_command::DamageContingencyOption,
    error::{EngineError, EngineResult},
    helpers::{literal, safe_integer},
};
use crate::model::{
    CommandDecisionFrameAnswers, DamageCommandContinuation, DamageProposal, DamageProtectionSpec,
    DiscardCommandContinuation, DiscardOrderBatch, IdGeneration, JsNumber, PendingChoice, SevereOrNormal,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.addNormalDamage outside an attack, from no damage source
    pub(super) fn add_direct_damage(&mut self, id: &str, amount: f64) -> EngineResult<()> {
        self.add_damage_from(None, id, amount)
    }

    // ts: Engine.addNormalDamage outside an attack, after the caller validates applicability
    pub(super) fn add_damage_from(&mut self, source: Option<&str>, id: &str, amount: f64) -> EngineResult<()> {
        let card = self.instance(id)?;
        if super::blanking::unstuck_placeholder(Some(card)) || amount <= 0.0 || card.neutralized {
            return Ok(());
        }
        let amount = self.protect_command_damage(source, id, amount, SevereOrNormal::Normal)?;
        self.add_attack_damage(id, amount)
    }

    // ts: Engine.protectCommandDamage
    /// The damage the card itself still takes.
    pub(super) fn protect_command_damage(
        &mut self, source: Option<&str>, id: &str, amount: f64, kind: SevereOrNormal,
    ) -> EngineResult<f64> {
        if self.context.bypass_damage_protection || amount <= 0.0 {
            return Ok(amount);
        }
        let serial = self.context.damage_packet_serial;
        self.context.damage_packet_serial += 1;
        let card = self.instance(id)?;
        let (target, generation) = (card.id.clone(), card.entry_generation);
        let name = self.def(card)?.name.clone();
        let source = source.and_then(|id| self.state.instances.get(id)).map(|source| IdGeneration {
            id: source.id.clone(), generation: source.entry_generation,
        });
        let refs = self.context.damage_source_refs.clone().unwrap_or_else(|| source.iter().cloned().collect());
        let kind_name = match kind {
            SevereOrNormal::Normal => "normal",
            SevereOrNormal::Severe => "severe",
        };
        let amount = safe_integer(amount, "a command damage packet")?;
        let mut packet: DamageProposal = literal(json!({
            "id": format!("command-damage-{serial}"),
            "sourceId": source.as_ref().map(|source| &source.id),
            "sourceGeneration": source.as_ref().map(|source| source.generation), "sourceRefs": refs,
            "originalTargetId": target, "originalTargetGeneration": generation,
            "recipientId": target, "recipientGeneration": generation,
            "kind": kind, "amount": amount,
            "attack": false, "wasAttacked": false, "forceHalf": false, "redirected": false, "reduction": 0,
            "declinedSeats": [], "usedProtections": [],
        }))?;
        let packet_key = format!(
            "{}:{target}:{generation}:{kind_name}:{amount}:{}",
            packet.id, packet.source_id.as_deref().unwrap_or("none"),
        );
        loop {
            let options = self.damage_protection_options(&packet)?;
            if options.is_empty() {
                return self.settle_redirected_command_damage(id, &mut packet);
            }
            let chooser = self.turn_order().into_iter()
                .find(|seat| options.iter().any(|option| self.controls(seat, &option.source_id)))
                .ok_or(EngineError::Invariant("A damage-protection chooser is missing."))?;
            let choices: Vec<DamageContingencyOption> =
                options.into_iter().filter(|option| self.controls(&chooser, &option.source_id)).collect();
            let answer = self.context.replaying_command.as_ref()
                .and_then(|frame| frame.answers.get(self.context.damage_answer_cursor))
                .cloned();
            let Some(answer) = answer else {
                self.prompt_command_protection(&chooser, &choices, kind_name, &name, packet, packet_key)?;
                return Err(EngineError::Paused);
            };
            if answer.packet_key != packet_key || answer.chooser != chooser {
                return rejected("The damage continuation diverged.");
            }
            self.context.damage_answer_cursor += 1;
            // Reconstruct the decision nonce and active chooser from the accepted prefix as well.
            self.state.next_serial += 1;
            self.state.active_seat = Some(chooser.clone());
            if answer.option_id == "decline" {
                packet.declined_seats.push(chooser);
                continue;
            }
            let selected = choices.iter().find(|option| {
                option.id == answer.option_id
                    && answer.source_generation == Some(JsNumber(option.source_generation as f64))
                    && answer.recipient_generation == Some(JsNumber(option.recipient_generation as f64))
            });
            let Some(selected) = selected else {
                return rejected("The selected protection changed.");
            };
            if selected.contingency {
                self.apply_damage_contingency(selected, &mut packet)?;
                continue;
            }
            let reduction = self.behavior(self.instance(&selected.source_id)?)?.and_then(|behavior| {
                match behavior.character.as_ref()?.damage_protection.as_ref()? {
                    DamageProtectionSpec::Reduce(spec) => Some(spec.amount.0),
                    DamageProtectionSpec::RedirectToSelf(_) | DamageProtectionSpec::RedirectToLedFleet(_) => None,
                }
            });
            let Some(reduction) = reduction else {
                return rejected("Non-attack damage requires a damage reduction.");
            };
            packet.used_protections.push(format!("{}:{}", selected.source_id, selected.source_generation));
            packet.reduction += safe_integer(reduction, "a damage reduction")?;
            self.rotate_for_cost(&selected.rotate_id, &chooser)?;
        }
    }

    fn controls(&self, seat: &str, id: &str) -> bool {
        self.state.instances.get(id).is_some_and(|card| card.controller_seat == seat)
    }

    /// Save the paused command (the replayed one with its answers, or the one being executed)
    /// and ask for the protection.
    fn prompt_command_protection(
        &mut self, chooser: &str, choices: &[DamageContingencyOption], kind: &str, name: &str,
        packet: DamageProposal, packet_key: String,
    ) -> EngineResult<()> {
        let (Some(checkpoint), Some(executing)) = (&self.context.command_checkpoint, &self.context.executing_command)
        else {
            return rejected("Damage protection needs an authoritative command.");
        };
        let mut options = vec![json!({ "id": "decline", "label": "Do not use protection" })];
        let mut guards = Vec::new();
        for option in choices {
            options.push(json!({ "id": option.id, "label": self.damage_protection_label(option)? }));
            guards.push(json!({
                "id": option.id, "sourceGeneration": option.source_generation,
                "recipientGeneration": option.recipient_generation,
            }));
        }
        let mut partial = json!({
            "chooserSeat": chooser, "kind": "list", "optional": true,
            "visibility": if choices.iter().any(|option| option.contingency) { "chooser" } else { "public" },
            "prompt": format!("Protect {kind} damage to {name}?"),
            "publicPrompt": format!("{} may reduce damage.", self.name(chooser)),
            "options": options, "min": 1, "max": 1,
        });
        // ts: Engine.singleQuestionSource
        if let Some((first, rest)) = choices.split_first()
            && rest.iter().all(|option| option.source_id == first.source_id)
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), json!(first.source_id));
        }
        let resume = literal(json!({
            "flow": "damage-command-protection", "packetKey": packet_key, "guards": guards,
        }))?;
        let unsettled_discard_ids = self.context.discard_batch.clone();
        let frame = match self.context.replaying_command.as_ref() {
            Some(root) => DamageCommandContinuation {
                packet, packet_key, unsettled_discard_ids,
                checkpoint: root.checkpoint.clone(), actor: root.actor.clone(), command: root.command.clone(),
                answers: root.answers.clone(), discard_answers: root.discard_answers.clone(),
                guard_answers: root.guard_answers.clone(),
            },
            None => DamageCommandContinuation {
                packet, packet_key, unsettled_discard_ids,
                checkpoint: Box::new((**checkpoint).clone()), actor: executing.actor.clone(), command: executing.command.clone(),
                answers: Vec::new(), discard_answers: None, guard_answers: None,
            },
        };
        self.state.damage_command_continuation = Some(Box::new(frame));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.settleRedirectedCommandDamage
    fn settle_redirected_command_damage(&mut self, original: &str, packet: &mut DamageProposal) -> EngineResult<f64> {
        let amount = (packet.amount - packet.reduction).max(0) as f64;
        if let Some(shares) = self.tactics_three_allocate(packet, amount)? {
            let mut retained = 0;
            for share in shares {
                if share.id == original {
                    retained += share.amount;
                    continue;
                }
                if self.state.instances.get(&share.id).is_none_or(|card| card.entry_generation != share.generation) {
                    return rejected("A damage recipient changed.");
                }
                self.settle_command_share(packet, &share.id, share.amount as f64)?;
            }
            return Ok(retained as f64);
        }
        if packet.recipient_id == original {
            return Ok(amount);
        }
        let reached = self.state.instances.get(&packet.recipient_id).is_some_and(|recipient| {
            self.in_play(recipient) && recipient.entry_generation == packet.recipient_generation
        });
        if !reached || amount <= 0.0 {
            return Ok(0.0);
        }
        let recipient = packet.recipient_id.clone();
        self.settle_command_share(packet, &recipient, amount)?;
        Ok(0.0)
    }

    /// Damage another recipient takes for the packet's, past any protection.
    fn settle_command_share(&mut self, packet: &DamageProposal, id: &str, amount: f64) -> EngineResult<()> {
        let previous = std::mem::replace(&mut self.context.bypass_damage_protection, true);
        let damaged = match packet.kind {
            SevereOrNormal::Normal => self.rule_damage(id, amount, packet.source_id.as_deref(), true),
            SevereOrNormal::Severe => self.redirected_severe_damage(packet, id, amount),
        };
        self.context.bypass_damage_protection = previous;
        damaged
    }

    fn redirected_severe_damage(&mut self, packet: &DamageProposal, id: &str, amount: f64) -> EngineResult<()> {
        let source = packet.source_id.as_deref();
        let before = self.instance(id)?.severe_damage;
        let applies = match source.and_then(|id| self.state.instances.get(id)) {
            Some(source) => self.effect_source_applies(source, self.instance(id)?, None, &[])?,
            None => true,
        };
        if applies && self.effect_application_allows(id)? {
            self.add_scoped_severe_damage(source, id, amount)?;
        }
        let card = self.instance(id)?;
        let mut receipt = json!({
            "kind": "damage", "severeDamage": true, "seatId": card.controller_seat,
            "amount": card.severe_damage - before,
        });
        if let Some(fields) = receipt.as_object_mut() {
            if let Some(source) = source {
                fields.insert("sourceInstanceId".to_owned(), json!(source));
            }
            fields.insert("targetInstanceId".to_owned(), json!(card.id));
            fields.insert("targetEntryGeneration".to_owned(), json!(card.entry_generation));
        }
        self.record_benefit(receipt)
    }

    // ts: Engine.finishDamageCommandProtection
    pub(super) fn finish_damage_command_protection(
        &mut self, actor: &str, pending: &PendingChoice, option_id: &str,
    ) -> EngineResult<()> {
        let Some(frame) = self.state.damage_command_continuation.clone().filter(|frame| {
            pending.resume.get("packetKey").and_then(Value::as_str) == Some(frame.packet_key.as_str())
        }) else {
            return rejected("That damage continuation is no longer current.");
        };
        let mut answer = CommandDecisionFrameAnswers {
            packet_key: frame.packet_key.clone(), chooser: actor.to_owned(), option_id: option_id.to_owned(),
            source_generation: None, recipient_generation: None,
        };
        if option_id != "decline" {
            let option = self.damage_protection_options(&frame.packet)?.into_iter().find(|option| {
                option.id == option_id && self.controls(actor, &option.source_id)
            });
            let offered = |option: &DamageContingencyOption| {
                pending.resume.get("guards").and_then(Value::as_array).into_iter().flatten().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(option_id)
                        && entry.get("sourceGeneration").and_then(Value::as_i64) == Some(option.source_generation)
                        && entry.get("recipientGeneration").and_then(Value::as_i64)
                            == Some(option.recipient_generation)
                })
            };
            let Some(option) = option.filter(offered) else {
                return rejected("That damage protection is no longer legal.");
            };
            answer.source_generation = Some(JsNumber(option.source_generation as f64));
            answer.recipient_generation = Some(JsNumber(option.recipient_generation as f64));
        }
        let mut answers = frame.answers;
        answers.push(answer);
        self.replay_rule_command(Box::new(DiscardCommandContinuation {
            batch: DiscardOrderBatch { owners: Vec::new() }, batch_key: String::new(), selected: Vec::new(),
            pending_ids: None, checkpoint: frame.checkpoint, actor: frame.actor, command: frame.command, answers,
            unsettled_discard_ids: frame.unsettled_discard_ids, discard_answers: frame.discard_answers,
            guard_answers: frame.guard_answers, key: None, chooser: None, target_id: None,
            target_generation: None, guards: None, source_id: None, generation: None, kind: None, options: None,
            packet: Some(frame.packet), packet_key: Some(frame.packet_key),
        }))
    }
}
