//! What answers an attack before and during its damage: an interrupting attack, the Techno-mage
//! reactions, and the division of a damage packet by Tactics of Three or a Gestalt.

use super::{
    Engine,
    attack_choices::{AttackChoice, rejected, resume_text, set},
    attack_damage::Packet,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
};
use crate::model::{
    AbilityName, AttackInterruptions, AttackInterruptionsContext, CardInstance, CardType,
    CommitmentRole, DamageProposal, EnhancementBehaviorMagePolicy, Gestalts, JsNumber, MarkName,
    PendingChoice, TacticsThree,
};
use serde_json::{Map, Value, json};

/// One share of a divided damage packet, in TypeScript's field order.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(super) struct DamageShare {
    pub(super) id: String,
    pub(super) generation: i64,
    pub(super) amount: i64,
}

/// The packets that replace a divided one.
pub(super) fn divided_packets(
    proposal: &DamageProposal,
    shares: Vec<DamageShare>,
    kind: &str,
) -> Vec<DamageProposal> {
    shares
        .into_iter()
        .enumerate()
        .map(|(index, share)| DamageProposal {
            id: format!("{}-{kind}-{index}", proposal.id),
            recipient_id: share.id,
            recipient_generation: share.generation,
            allocated_amount: Some(share.amount),
            ..proposal.clone()
        })
        .collect()
}

/// The generation a prompt recorded for the chosen card.
fn offered_generation(pending: &PendingChoice, option: &str) -> Option<i64> {
    pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
}

impl Engine {
    // ts: Engine.incomingAttackAbility
    fn incoming_attack_ability(&self, context: &AttackInterruptionsContext) -> Option<AbilityName> {
        context
            .attack_ability
            .or_else(|| {
                self.state
                    .attack_history
                    .iter()
                    .flatten()
                    .find(|history| Some(&history.id) == context.history_id.as_ref())
                    .and_then(|history| history.as_ability)
            })
            .or_else(|| {
                self.state
                    .conflicts
                    .iter()
                    .find(|conflict| conflict.id == context.conflict_id)?
                    .commitments
                    .iter()
                    .find(|entry| {
                        entry.instance_id == context.attacker_id && entry.role == CommitmentRole::Attack
                    })
                    .map(|entry| entry.as_ability)
            })
    }

    /// What both interruption rules ask of the interrupter: ready, in play and able to pay.
    fn can_interrupt(&self, source: &CardInstance, conflict: Option<&str>) -> EngineResult<bool> {
        let seat = source.controller_seat.as_str();
        Ok(self.in_play(source)
            && !source.rotated
            && !source.neutralized
            && source.neutralized_at_turn != Some(self.state.turn)
            && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| c.interrupt_owned_character_attack == Some(true))
            })
            && self.can_rotate_to_attack(source, conflict, seat)?
            && self.payment_spendable(faction(&self.state, seat)?)?
                >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.interruptionAttackAllowed
    /// The ability of the attack `source` may interrupt by attacking `target` outside a conflict.
    pub(super) fn interruption_ability(
        &self,
        source: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<Option<AbilityName>> {
        let Some(parent) =
            self.state.attack_interruptions.iter().flatten().last().map(|frame| &frame.context)
        else {
            return Ok(None);
        };
        let (Some(victim), Some(ability)) =
            (self.state.instances.get(&parent.target_id), self.incoming_attack_ability(parent))
        else {
            return Ok(None);
        };
        let allowed = parent.attacker_id == target.id
            && parent.attacker_generation == Some(target.entry_generation)
            && victim.controller_seat == source.controller_seat
            && self.def(victim)?.primary_type == CardType::Character
            && self.can_interrupt(source, None)?
            && self.in_play(target)
            && !target.neutralized
            && target.controller_seat != source.controller_seat
            && !self.cannot_be_attacked(target, Some(source), None)?
            && !self.cannot_declare_attack(source, None)?
            && !self.attack_use_sources(source, ability, target)?.is_empty();
        Ok(allowed.then_some(ability))
    }

    // ts: Engine.attackInterruptionSources
    fn attack_interruption_sources(&self) -> EngineResult<Vec<&CardInstance>> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(Vec::new());
        };
        let (Some(attacker), Some(victim), Some(ability)) = (
            self.state.instances.get(&context.attacker_id),
            self.state.instances.get(&context.target_id),
            self.incoming_attack_ability(context),
        ) else {
            return Ok(Vec::new());
        };
        if !self.in_play(attacker)
            || attacker.neutralized
            || !self.in_play(victim)
            || victim.neutralized
            || self.def(victim)?.primary_type != CardType::Character
        {
            return Ok(Vec::new());
        }
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == context.conflict_id);
        let mut sources = Vec::new();
        for source in controlled(&self.state.instances, &victim.controller_seat) {
            let key = format!("{}:{}", source.id, source.entry_generation);
            if context.interrupt_declined.iter().flatten().any(|declined| *declined == key)
                || !self.can_interrupt(source, conflict.map(|conflict| conflict.id.as_str()))?
                || self.attack_use_sources(source, ability, attacker)?.is_empty()
            {
                continue;
            }
            let legal = match conflict {
                Some(conflict) => self
                    .calculate_attack_targets(source, conflict, &source.controller_seat, false, None)?
                    .iter()
                    .any(|target| target.id == attacker.id),
                None => {
                    !self.cannot_declare_attack(source, None)?
                        && !self.cannot_be_attacked(attacker, Some(source), None)?
                        && attacker.controller_seat != source.controller_seat
                }
            };
            if legal {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.promptAttackInterruption
    pub(super) fn prompt_attack_interruption(&mut self) -> EngineResult<bool> {
        let sources = self.attack_interruption_sources()?;
        let (Some(first), Some(context)) = (sources.first(), self.state.attack_context.as_ref()) else {
            return Ok(false);
        };
        let actor = first.controller_seat.clone();
        let mut options = vec![json!({ "id": "decline", "label": "Continue the original attack" })];
        let mut entries = Map::new();
        for source in &sources {
            options.push(json!({
                "id": source.id,
                "label": format!("Rotate {} to attack the attacker", self.def(source)?.name),
            }));
            entries.insert(source.id.clone(), json!(source.entry_generation));
        }
        let mut partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Interrupt the attack with Manish'tushu?",
            "publicPrompt": format!("{} may interrupt the attack.", self.name(&actor)),
            "options": options, "min": 1, "max": 1,
        });
        if let [source] = sources.as_slice() {
            set(&mut partial, "questionSourceId", json!(source.id));
        }
        let mut resume = json!({ "flow": "attack-interruption" });
        if let Some(history) = &context.history_id {
            set(&mut resume, "historyId", json!(history));
        }
        if let Some(generation) = context.attacker_generation {
            set(&mut resume, "attackerGeneration", json!(generation));
        }
        set(&mut resume, "entries", Value::Object(entries));
        self.ask(partial, resume)?;
        Ok(true)
    }

    // ts: Engine.finishAttackInterruption
    pub(super) fn finish_attack_interruption(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let current = self.state.attack_context.as_ref().is_some_and(|context| {
            context.history_id.as_deref() == pending.resume.get("historyId").and_then(Value::as_str)
                && context.attacker_generation
                    == pending.resume.get("attackerGeneration").and_then(Value::as_i64)
        });
        if !current {
            return rejected("That incoming attack changed.");
        }
        let decline = option == "decline";
        let offered = offered_generation(pending, option);
        let declined: Vec<String> = self
            .attack_interruption_sources()?
            .into_iter()
            .filter(|source| {
                source.controller_seat == actor
                    && (decline || source.id == option && Some(source.entry_generation) == offered)
            })
            .map(|source| format!("{}:{}", source.id, source.entry_generation))
            .collect();
        if !decline && declined.is_empty() {
            return rejected("That interrupting character changed.");
        }
        let context =
            self.state.attack_context.as_mut().ok_or(EngineError::Invariant("No current attack."))?;
        context.interrupt_declined.get_or_insert_default().extend(declined);
        if decline {
            return self.continue_pre_attack();
        }
        let context = context.clone();
        let effective = self.incoming_attack_ability(&context);
        let (Some(attacking), Some(interrupted)) = (context.actor.clone(), context.attack_option.clone())
        else {
            return Err(EngineError::Invariant("an attack without its option"));
        };
        let conflict =
            if context.outside_conflict == Some(true) { "outside" } else { context.conflict_id.as_str() };
        let attack = format!("attack:{option}:{}:{conflict}", context.attacker_id);
        self.state.attack_interruptions.get_or_insert_default().push(AttackInterruptions {
            actor: attacking,
            option: interrupted,
            force_half: context.force_half_on_target.unwrap_or(false),
            context,
        });
        self.attack_with(actor, &attack, AttackChoice { effective, ..AttackChoice::default() })
    }

    // ts: Engine.resumeInterruptedAttack
    pub(super) fn resume_interrupted_attack(&mut self) -> EngineResult<()> {
        let Some(frame) = self.state.attack_interruptions.as_mut().and_then(Vec::pop) else {
            return Ok(());
        };
        let live = |id: &str, generation: Option<i64>| {
            self.state.instances.get(id).is_some_and(|card| {
                self.in_play(card) && !card.neutralized && Some(card.entry_generation) == generation
            })
        };
        let context = &frame.context;
        let target_generation = context.target_generation.or_else(|| {
            self.state.instances.get(&context.target_id).map(|target| target.entry_generation)
        });
        if !live(&context.attacker_id, context.attacker_generation)
            || !live(&context.target_id, target_generation)
        {
            self.state.attack_context = None;
            self.note_chance(&frame.actor, true)?;
            return self.after_action(&frame.actor, true);
        }
        self.state.attack_context = Some(frame.context);
        if self.prompt_attack_interruption()? {
            return Ok(());
        }
        self.continue_pre_attack()
    }

    // ts: Engine.continuePreAttack
    fn continue_pre_attack(&mut self) -> EngineResult<()> {
        let context =
            self.state.attack_context.as_ref().ok_or(EngineError::Invariant("No current attack."))?;
        let (Some(actor), Some(option)) = (context.actor.clone(), context.attack_option.clone()) else {
            return Err(EngineError::Invariant("an attack without its option"));
        };
        self.resume_attack_damage(&actor, &option)
    }

    // ts: Engine.mageAttackSources, each with its policy
    fn mage_reaction_sources(
        &self,
        victim: &CardInstance,
    ) -> EngineResult<Vec<(&CardInstance, EnhancementBehaviorMagePolicy)>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && let Some(policy) =
                    self.behavior(source)?.and_then(|b| b.enhancement.as_ref()?.mage_policy)
                && self.faction_enhancement_targets(source)?.contains(&victim.controller_seat)
            {
                sources.push((source, policy));
            }
        }
        Ok(sources)
    }

    // ts: Engine.mageDefenders
    fn mage_defenders(
        &self,
        victim: &CardInstance,
        source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut defenders = Vec::new();
        for card in controlled(&self.state.instances, &victim.controller_seat) {
            let definition = self.def(card)?;
            if card.id != victim.id
                && definition.primary_type == CardType::Character
                && self.has_character_trait(Some(card), &definition, "Techno-mage")?
                && self.in_play(card)
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.can_rotate_card_for_cost(card)?
                && !self.action_banned(card, "activate-cost")?
                && self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                    >= self.host_rotate_influence_cost(card)? + self.host_rotate_influence_cost(source)?
            {
                defenders.push(card);
            }
        }
        Ok(defenders)
    }

    // ts: Engine.promptMageAttackReaction
    pub(super) fn prompt_mage_attack_reaction(&mut self) -> EngineResult<bool> {
        use EnhancementBehaviorMagePolicy::{QuickAnger, TakeOver};
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(false);
        };
        let (Some(victim), Some(attacker)) = (
            self.state.instances.get(&context.target_id),
            self.state.instances.get(&context.attacker_id),
        ) else {
            return Ok(false);
        };
        if !self.in_play(victim) || !self.in_play(attacker) || !self.is_techno_mage(victim)? {
            return Ok(false);
        }
        let seat = &victim.controller_seat;
        for (source, policy) in self.mage_reaction_sources(victim)? {
            let key = format!("{}@{}", source.id, source.entry_generation);
            if !matches!(policy, QuickAnger | TakeOver)
                || context.mage_reaction_offers.iter().flatten().any(|offer| *offer == key)
                || source.rotated
                || source.neutralized
                || source.neutralized_at_turn == Some(self.state.turn)
                || !self.can_rotate_card_for_cost(source)?
                || self.action_banned(source, "activate:mage-reaction")?
            {
                continue;
            }
            let quick = policy == QuickAnger;
            let defenders = if quick { Vec::new() } else { self.mage_defenders(victim, source)? };
            let available = if quick {
                self.payment_spendable(faction(&self.state, seat)?)?
                    >= 5.0 + self.host_rotate_influence_cost(source)?
                    && self.mark_gain_allowed(attacker, MarkName::Doom)?
            } else {
                !defenders.is_empty() && self.def(victim)?.primary_type == CardType::Character
            };
            if !available {
                continue;
            }
            let mut options = vec![json!({ "id": "decline", "label": "Decline" })];
            let mut entries = Map::new();
            if quick {
                options.push(json!({ "id": "doom", "label": "Apply 5 influence and give Doom" }));
            }
            for card in defenders {
                options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let partial = json!({
                "questionSourceId": source.id, "chooserSeat": seat, "kind": "list", "optional": true,
                "visibility": "public",
                "prompt": if quick {
                    "Rotate Quick to Anger and apply 5 influence to give the attacker Doom?"
                } else {
                    "Rotate We'll Take Over and another Techno-mage to reduce incoming damage by 5?"
                },
                "publicPrompt": format!("{} may use a Techno-mage reaction.", self.name(seat)),
                "options": options, "min": 1, "max": 1,
            });
            let mut resume = json!({
                "flow": "mage-attack-reaction", "sourceId": source.id, "generation": source.entry_generation,
            });
            if let Some(history) = &context.history_id {
                set(&mut resume, "historyId", json!(history));
            }
            for (field, value) in [
                ("targetId", json!(victim.id)),
                ("targetGeneration", json!(victim.entry_generation)),
                ("attackerId", json!(attacker.id)),
                ("attackerGeneration", json!(attacker.entry_generation)),
                ("entries", Value::Object(entries)),
            ] {
                set(&mut resume, field, value);
            }
            if let Some(context) = self.state.attack_context.as_mut() {
                context.mage_reaction_offers.get_or_insert_default().push(key);
            }
            self.ask(partial, resume)?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishMageAttackReaction
    pub(super) fn finish_mage_attack_reaction(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let current = self.state.attack_context.as_ref().is_some_and(|context| {
            context.history_id.as_deref() == pending.resume.get("historyId").and_then(Value::as_str)
        });
        let (Some(source), Some(victim), Some(attacker), true) = (
            self.recorded(pending, "sourceId", "generation"),
            self.recorded(pending, "targetId", "targetGeneration")
                .filter(|card| card.controller_seat == actor),
            self.recorded(pending, "attackerId", "attackerGeneration"),
            current,
        ) else {
            return rejected("That attack reaction changed.");
        };
        if option == "decline" {
            return self.continue_pre_attack();
        }
        let policy = self
            .mage_reaction_sources(victim)?
            .into_iter()
            .find(|(entry, _)| entry.id == source.id)
            .map(|(_, policy)| policy);
        let (Some(policy), false, false, true) =
            (policy, source.rotated, source.neutralized, self.can_rotate_card_for_cost(source)?)
        else {
            return rejected("That enhancement cannot react.");
        };
        let (source_id, attacker_id) = (source.id.clone(), attacker.id.clone());
        if policy == EnhancementBehaviorMagePolicy::QuickAnger {
            if option != "doom" || !self.mark_gain_allowed(attacker, MarkName::Doom)? {
                return rejected("That attacker cannot receive Doom.");
            }
            if let Some(error) = self.pay_influence(actor, 5.0)? {
                return rejected(&error);
            }
            self.rotate_for_cost(&source_id, actor)?;
            self.begin_card_action(&source_id, "activate:mage-reaction")?;
            let op = literal(json!({ "op": "addMark", "mark": "doom", "amount": 1 }))?;
            self.apply_ops(actor, &source_id, &[op], &[attacker_id])?;
        } else if policy == EnhancementBehaviorMagePolicy::TakeOver {
            let offered = offered_generation(pending, option);
            if !self
                .mage_defenders(victim, source)?
                .iter()
                .any(|card| card.id == option && Some(card.entry_generation) == offered)
            {
                return rejected("Choose another ready Techno-mage.");
            }
            self.rotate_for_cost(&source_id, actor)?;
            self.rotate_for_cost(option, actor)?;
            self.begin_card_action(&source_id, "activate:mage-reaction")?;
            if let Some(context) = self.state.attack_context.as_mut() {
                let held = context.take_over_resistance.map_or(0.0, |n| n.0);
                context.take_over_resistance = Some(JsNumber(held + 5.0));
            }
        } else {
            return rejected("That reaction is unavailable.");
        }
        self.continue_pre_attack()
    }

    // ts: Engine.tacticsThreeMembers
    pub(super) fn tactics_three_members(&self, grant: &TacticsThree) -> Vec<&CardInstance> {
        if grant.canceled == Some(true) || grant.turn != self.state.turn {
            return Vec::new();
        }
        grant
            .members
            .iter()
            .filter_map(|member| {
                self.state.instances.get(&member.id).filter(|card| {
                    self.in_play(card)
                        && !card.neutralized
                        && card.entry_generation == member.generation
                        && card.neutralized_at_sequence.unwrap_or(0) == member.neutralization_sequence
                })
            })
            .collect()
    }

    // ts: Engine.tacticsThreeAllocate
    /// How a Tactics of Three divides the packet among its members; none when none covers it.
    pub(super) fn tactics_three_allocate(
        &mut self,
        packet: &mut DamageProposal,
        amount: f64,
    ) -> EngineResult<Option<Vec<DamageShare>>> {
        if amount <= 0.0 {
            return Ok(None);
        }
        let grant = self.state.tactics_three.iter().flatten().find(|grant| {
            !packet.tactics_three_handled.iter().flatten().any(|id| *id == grant.id)
                && self.tactics_three_members(grant).iter().any(|card| {
                    card.id == packet.recipient_id && card.entry_generation == packet.recipient_generation
                })
        });
        let Some(grant) =
            grant.filter(|grant| self.state.instances.contains_key(&grant.source_id)).cloned()
        else {
            return Ok(None);
        };
        packet.tactics_three_handled.get_or_insert_default().push(grant.id.clone());
        let amount = safe_integer(amount, "tacticsThreeAllocate")?;
        let mut shares: Vec<DamageShare> = Vec::new();
        let mut remaining = amount;
        while remaining > 0 {
            let mut options =
                vec![json!({ "id": "keep", "label": "Leave remaining damage on its current recipient" })];
            let mut members = Vec::new();
            for card in self.tactics_three_members(&grant) {
                members.push((card.id.clone(), card.entry_generation));
                if card.id != packet.recipient_id {
                    options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
                }
            }
            let mut key = vec![
                json!(packet.id),
                json!(packet.recipient_id),
                json!(packet.recipient_generation),
                json!(amount),
                json!(shares),
                json!(members),
            ];
            let chosen = self.continuity_rule_decision(
                &grant.actor,
                &grant.source_id,
                "three-damage-recipient",
                key.clone(),
                options,
                false,
            )?;
            let Some(chosen) = chosen.filter(|chosen| chosen != "keep") else {
                shares.push(DamageShare {
                    id: packet.recipient_id.clone(),
                    generation: packet.recipient_generation,
                    amount: remaining,
                });
                break;
            };
            let Some((id, generation)) = members.into_iter().find(|(id, _)| *id == chosen) else {
                return rejected("That damage recipient changed.");
            };
            key.push(json!(id));
            let options = (1..=remaining)
                .map(|count| json!({ "id": count.to_string(), "label": format!("Transfer {count} damage") }))
                .collect();
            let count = self
                .continuity_rule_decision(
                    &grant.actor,
                    &grant.source_id,
                    "three-damage-amount",
                    key,
                    options,
                    false,
                )?
                .and_then(|count| count.parse::<i64>().ok())
                .filter(|count| (1..=remaining).contains(count));
            let Some(count) = count else {
                return rejected("Choose a legal amount of damage.");
            };
            shares.push(DamageShare { id, generation, amount: count });
            remaining -= count;
        }
        Ok(Some(shares))
    }

    // ts: Engine.gestaltGrants
    fn gestalt_grants(&self, proposal: &DamageProposal) -> EngineResult<Vec<&Gestalts>> {
        let mut grants = Vec::new();
        if proposal.attack != Some(true) || !proposal.was_attacked {
            return Ok(grants);
        }
        for grant in self.state.gestalts.iter().flatten() {
            if self.gestalt_members(grant)?.iter().any(|card| {
                card.id == proposal.original_target_id
                    && card.entry_generation == proposal.original_target_generation
            }) {
                grants.push(grant);
            }
        }
        Ok(grants)
    }

    // ts: Engine.promptGestalt
    /// Whether a Gestalt's player was asked to divide the packet, which keeps its settled amount.
    pub(super) fn prompt_gestalt(&mut self, proposal: &mut DamageProposal) -> EngineResult<bool> {
        loop {
            let order = self.turn_order();
            let grant = self
                .gestalt_grants(proposal)?
                .into_iter()
                .filter(|grant| !proposal.gestalt_handled.iter().flatten().any(|id| *id == grant.id))
                .min_by_key(|grant| order.iter().position(|seat| *seat == grant.actor))
                .cloned();
            let Some(grant) = grant else {
                return Ok(false);
            };
            let source = proposal.source_id.as_deref().and_then(|id| self.state.instances.get(id));
            let recipient = self.instance(&proposal.recipient_id)?;
            let amount = safe_integer(
                self.attack_packet_amount(Packet::of(proposal), recipient, source)?,
                "promptGestalt",
            )?;
            proposal.gestalt_handled.get_or_insert_default().push(grant.id.clone());
            proposal.allocated_amount = Some(amount);
            if amount > 0 {
                self.prompt_gestalt_recipient(&grant, &proposal.id, amount, &[])?;
                return Ok(true);
            }
        }
    }

    // ts: Engine.promptGestaltRecipient
    fn prompt_gestalt_recipient(
        &mut self,
        grant: &Gestalts,
        proposal_id: &str,
        remaining: i64,
        shares: &[DamageShare],
    ) -> EngineResult<()> {
        let mut options =
            vec![json!({ "id": "keep", "label": "Leave remaining damage on its current recipient" })];
        let mut entries = Map::new();
        for card in self.gestalt_members(grant)? {
            options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let mut partial = json!({
            "chooserSeat": grant.actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": format!("Allocate {remaining} remaining Gestalt damage."),
            "publicPrompt": format!("{} may distribute Gestalt damage.", self.name(&grant.actor)),
            "options": options, "min": 1, "max": 1,
        });
        if let Some(source) = &grant.source_id {
            set(&mut partial, "questionSourceId", json!(source));
        }
        let resume = json!({
            "flow": "gestalt-allocation", "stage": "recipient", "proposalId": proposal_id,
            "grantId": grant.id, "remaining": remaining, "allocations": shares, "entries": entries,
        });
        self.ask(partial, resume)
    }

    // ts: Engine.finishGestaltAllocation
    /// The packet's shares once all its damage is placed; none while another prompt is open.
    pub(super) fn gestalt_shares(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
        proposal: &DamageProposal,
    ) -> EngineResult<Option<Vec<DamageShare>>> {
        let grant = self
            .gestalt_grants(proposal)?
            .into_iter()
            .find(|grant| grant.id == resume_text(pending, "grantId") && grant.actor == actor)
            .cloned();
        let Some(grant) = grant.filter(|_| proposal.id == resume_text(pending, "proposalId")) else {
            return rejected("That Gestalt allocation changed.");
        };
        let remaining = pending.resume.get("remaining").and_then(Value::as_i64).unwrap_or(0);
        let mut shares: Vec<DamageShare> =
            literal(pending.resume.get("allocations").cloned().unwrap_or_else(|| json!([])))?;
        let member = |id: &str, generation: Option<i64>| -> EngineResult<Option<&CardInstance>> {
            Ok(self
                .gestalt_members(&grant)?
                .into_iter()
                .find(|card| card.id == id && Some(card.entry_generation) == generation))
        };
        let stage = resume_text(pending, "stage");
        if stage == "recipient" && option != "keep" {
            let Some(target) = member(option, offered_generation(pending, option))? else {
                return rejected("Choose a current Gestalt member.");
            };
            let mut resume = json!(pending.resume);
            set(&mut resume, "stage", json!("amount"));
            set(&mut resume, "targetId", json!(option));
            set(&mut resume, "targetGeneration", json!(target.entry_generation));
            let options: Vec<Value> = (1..=remaining)
                .map(|count| json!({ "id": count.to_string(), "label": format!("{count} damage") }))
                .collect();
            let partial = json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("How much damage to {}?", self.def(target)?.name),
                "publicPrompt": format!("{} is assigning damage.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            });
            self.ask(partial, resume)?;
            return Ok(None);
        }
        if stage == "amount" {
            let generation = pending.resume.get("targetGeneration").and_then(Value::as_i64);
            let target = member(resume_text(pending, "targetId"), generation)?;
            let count = option.parse::<i64>().ok().filter(|count| (1..=remaining).contains(count));
            let (Some(target), Some(count)) = (target, count) else {
                return rejected("Choose a legal damage allocation.");
            };
            shares.push(DamageShare {
                id: target.id.clone(),
                generation: target.entry_generation,
                amount: count,
            });
            if count < remaining {
                self.prompt_gestalt_recipient(&grant, &proposal.id, remaining - count, &shares)?;
                return Ok(None);
            }
        } else {
            shares.push(DamageShare {
                id: proposal.recipient_id.clone(),
                generation: proposal.recipient_generation,
                amount: remaining,
            });
        }
        let current = shares.iter().all(|share| {
            self.state
                .instances
                .get(&share.id)
                .is_some_and(|card| self.in_play(card) && card.entry_generation == share.generation)
        });
        if current { Ok(Some(shares)) } else { rejected("An allocated recipient changed.") }
    }
}
