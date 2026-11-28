//! The `play:` answer of the Action round (gameplay spine, milestone 23): `beginPlay` with its
//! conflict, faction and card target prompts, and the part of `finishPlay` that a play without
//! further answers runs: the chosen-influence prompt, the payment, the effects, the event play
//! record and what follows. Event mechanisms that are not translated are refused by name; a guard
//! may refuse more than TypeScript would act on, never less.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    events::target_name,
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    AbilityName, ApplicationPaymentRefund, CardInstance, CardType, ConflictStateStatus,
    ContinuityCardPolicy, EffectOp, EventApplicationContext, EventBehavior,
    EventBehaviorChooseInfluence, EventBehaviorDamageEvent, EventBehaviorTarget, EventPlayRecord,
    IdentityClass, MarkName, OngoingCardPolicy, PremonitionReplaysResumeStackType,
    ResponseCardPolicy, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

/// What an event play records of its price.
struct PlayCost {
    influence: f64,
    marks_required: f64,
}

fn set(flag: Option<bool>) -> bool {
    flag == Some(true)
}

fn whole(value: f64, what: &'static str) -> EngineResult<i64> {
    crate::model::JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("{what}: {value}")))
}

/// The wire name of a model enum.
fn wire<T: serde::Serialize>(value: T) -> EngineResult<String> {
    match serde_json::to_value(value) {
        Ok(Value::String(text)) => Ok(text),
        _ => Err(EngineError::Unrepresentable(
            "play: a name did not serialize".to_owned(),
        )),
    }
}

// ts: refundablePaymentTail (final-payments.ts)
fn refundable_payment_tail(
    receipts: &[crate::model::PaymentReceipts],
    amount: f64,
) -> EngineResult<Vec<ApplicationPaymentRefund>> {
    let mut remaining = whole(amount, "refundablePaymentTail")?;
    let mut refunds = Vec::new();
    for payment in receipts.iter().rev() {
        if remaining <= 0 {
            break;
        }
        let mut due = remaining.min(payment.amount);
        let allocated = due;
        let temporary = due.min(payment.temporary);
        due -= temporary;
        let ordinary = due.min(payment.ordinary);
        due -= ordinary;
        let mut restricted = Vec::new();
        for grant in payment.restricted.iter().rev() {
            let amount = grant
                .amount
                .to_safe_integer()
                .ok_or(EngineError::Unsupported("a restricted payment amount"))?;
            let value = due.min(amount);
            due -= value;
            if value != 0 {
                restricted.push(json!({ "id": grant.id, "amount": value }));
            }
        }
        refunds.push(literal(json!({
            "paymentId": payment.id,
            "payer": payment.payer,
            "amount": allocated,
            "ordinary": ordinary,
            "temporary": temporary,
            "restricted": restricted,
        }))?);
        remaining -= allocated;
    }
    Ok(refunds)
}

impl Engine {
    // ts: Engine.withEventPaymentSource around Engine.withReactionBudget
    /// Payments made inside are the event's. A card with a shadow reaction budget is quoted with
    /// that budget active, which is not translated.
    pub(crate) fn with_event_payment_source<T>(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        run: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let previous = self.context.event_payment_source.clone();
        let character = self.context.character_payment_context.clone();
        if let Some(card) = self.state.instances.get(card_id) {
            let target_id = target_id.map(str::to_owned).or_else(|| {
                previous
                    .as_ref()
                    .filter(|source| source.id == card.id)
                    .and_then(|source| source.target_id.clone())
            });
            let quoted = faction(&self.state, actor)?
                .reaction_budget_quote
                .as_ref()
                .is_some_and(|quote| quote.card_id == card.id);
            guard(
                !quoted && !self.reaction_card_budget_is_zero(card)?,
                "withReactionBudget",
            )?;
            self.context.event_payment_source = Some(super::EventPaymentSource {
                id: card.id.clone(),
                generation: card.entry_generation,
                target_id,
            });
            self.context.character_payment_context = None;
        }
        let result = run(self);
        self.context.event_payment_source = previous;
        self.context.character_payment_context = character;
        result
    }

    /// The `beginPlay` and `finishPlay` probes: a play on a copy with no prompt, `finish` naming
    /// the target of `finishPlay`.
    pub(crate) fn probe_play(
        &mut self,
        actor: &str,
        instance_id: &str,
        finish: Option<Option<&str>>,
        readied: bool,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if readied {
            self.probe_ready_board();
        }
        match finish {
            Some(target) => self.finish_play(actor, instance_id, target),
            None => self.begin_play(actor, instance_id),
        }
    }

    // ts: Engine.beginPlay
    pub(crate) fn begin_play(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        self.with_event_payment_source(actor, instance_id, None, |engine| {
            engine.begin_play_with_budget_quote(actor, instance_id)
        })
    }

    // ts: Engine.beginPlayWithBudgetQuote
    fn begin_play_with_budget_quote(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        if let Some(entry) = self.state.instances.get(instance_id) {
            let definition = self.def(entry)?.into_owned();
            let index = self.state.payment_receipts.as_ref().map_or(0, Vec::len);
            let index = super::helpers::length_i64(index, "paymentReceipts")?;
            let sequence = self.state.sequence;
            let entry = self.instance_mut(instance_id)?;
            entry.event_definition_snapshot = Some(definition);
            entry.event_application_draft = None;
            let generation = entry.entry_generation;
            if entry
                .event_application_start
                .as_ref()
                .is_none_or(|start| start.generation != generation)
            {
                entry.event_application_start = Some(literal(json!({
                    "generation": generation,
                    "index": index,
                    "sequence": sequence,
                }))?);
                entry.event_application_actual = None;
            }
        }
        self.prepare_dark_legacy_guard(actor)?;
        let card = self.must_control_hand(actor, instance_id)?;
        let full = self.behavior(card)?;
        guard(
            full.as_ref().and_then(|b| b.final_event_copy_kind)
                == Some(crate::model::CoincidenceOrPremonition::Coincidence),
            "promptCoincidence",
        )?;
        let Some(event) = full.as_ref().and_then(|b| b.event.as_ref()) else {
            return rejected("That card is not an event.");
        };
        if !self.round_event_legal(actor, card)? {
            return rejected("That event has no current legal timing opportunity.");
        }
        guard(event.remaining_tactics.is_some(), "remainingTacticsEventAllowed")?;
        guard(event.entry_promotion_event.is_some(), "entryPromotionPrepareEvent")?;
        guard(event.condition_event.is_some(), "beginPlay: a condition event")?;
        guard(
            event.recovery_service.is_some() && card.event_mode.as_deref() == Some("damage"),
            "prepareRetributive",
        )?;
        guard(event.modes.is_some(), "eventModes")?;
        guard(set(event.find_focus), "findFocusLegal")?;
        guard(
            event
                .state_treatment
                .map(wire)
                .transpose()?
                .is_some_and(|treatment| treatment == "scapegoats"),
            "beginPlay: scapegoats",
        )?;
        if !self.event_play_legal(actor, card)? {
            return rejected("That event's requirements are not met.");
        }
        guard(set(event.fleet_sponsor_by_race), "beginArmsRace")?;
        guard(event.sponsor_action.is_some(), "beginSponsorActionEvent")?;
        guard(event.selection.is_some(), "promptEventSelection")?;
        guard(set(event.choose_species), "beginPlay: a species choice")?;
        let card_id = card.id.clone();
        match event.target {
            EventBehaviorTarget::ReversibleEvent => {
                if self.state.event_plays.is_empty() {
                    return rejected("There is no reversible event since your last act.");
                }
                unsupported("reversalChoices")
            }
            EventBehaviorTarget::Conflict => self.play_conflict_target(actor, &card_id, event),
            EventBehaviorTarget::Faction => self.play_faction_target(actor, &card_id, event),
            EventBehaviorTarget::Character
            | EventBehaviorTarget::Fleet
            | EventBehaviorTarget::Location
            | EventBehaviorTarget::Enhancement
            | EventBehaviorTarget::Outside
            | EventBehaviorTarget::NoneValue
            | EventBehaviorTarget::ControlledCharacter
            | EventBehaviorTarget::CharacterOrFleet
            | EventBehaviorTarget::AnyInPlay
            | EventBehaviorTarget::DiscardCharacter
            | EventBehaviorTarget::DiscardEvent
            | EventBehaviorTarget::SupportingCharacter => {
                self.play_card_target(actor, &card_id, event)
            }
        }
    }

    /// The conflict targets of `beginPlayWithBudgetQuote`.
    fn play_conflict_target(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
    ) -> EngineResult<()> {
        let required = event.conflict_type.as_deref().filter(|kind| !kind.is_empty());
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            if !matches!(
                conflict.status,
                ConflictStateStatus::Initiated | ConflictStateStatus::Declared
            ) || required.is_some_and(|kind| conflict.r#type != kind)
                || self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
            {
                continue;
            }
            if set(event.require_conflict_card)
                && !conflict
                    .card_instance_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|card| self.in_play(card))
            {
                continue;
            }
            guard(event.conflict_modifier.is_some(), "modifierTargetLegal")?;
            guard(event.participation_event.is_some(), "vipConflictLegal")?;
            guard(set(event.require_war_or_shadow_military), "eyesConflictLegal")?;
            guard(
                event
                    .ops
                    .iter()
                    .any(|op| matches!(op, EffectOp::Object84(_))),
                "policyConflictLegal",
            )?;
            guard(event.conflict_control.is_some(), "conflictControlTargetLegal")?;
            let initiated = conflict.status == ConflictStateStatus::Initiated;
            if set(event.require_opposable_conflict) && !(initiated && !conflict.multi_side) {
                continue;
            }
            // ts: Engine.eventStrengthConflictLegal, which Anti-Psi Training asks as opposition
            let strength = match event.conflict_strength.as_ref() {
                Some(strength) => Some(wire(strength.mode)? == "oppose"),
                None => None,
            };
            let anti_psi = set(event.anti_psi_training).then_some(true);
            if [strength, anti_psi].into_iter().flatten().any(|oppose| {
                !(initiated && !(conflict.multi_side && oppose))
            }) {
                continue;
            }
            conflicts.push(conflict.id.clone());
        }
        let Some(first) = conflicts.first().cloned() else {
            return rejected("There is no legal target.");
        };
        if conflicts.len() == 1 {
            return self.finish_play(actor, card_id, Some(&first));
        }
        self.play_target_previews_guard(card_id)?;
        let mut options = Vec::with_capacity(conflicts.len());
        for id in &conflicts {
            let conflict = self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == *id)
                .ok_or(EngineError::Invariant("a conflict is missing"))?;
            options.push(json!({
                "id": id,
                "conflictId": id,
                "label": self.conflict_title(conflict, actor)?,
            }));
        }
        let name = self.name(actor);
        self.prompt_event_target(
            actor,
            card_id,
            "Choose a conflict.",
            &format!("{name} is choosing a conflict."),
            options,
            None,
        )
    }

    /// The faction targets of `beginPlayWithBudgetQuote`.
    fn play_faction_target(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
    ) -> EngineResult<()> {
        let allow_self = set(event.allow_self_faction_target)
            || event.ops.iter().any(|op| op.op() == "adjustUnrest");
        let other_race_only = set(event.pick_tension_destination_race);
        let race = faction(&self.state, actor)?.race.clone();
        let mut factions = Vec::new();
        for seat_id in self.turn_order() {
            // ts: Engine.eventTensionTargetLegal
            guard(
                event.require_tension_toward_target.is_some(),
                "eventTensionTargetLegal",
            )?;
            guard(event.entry_economy.is_some(), "liberatingAmount")?;
            guard(set(event.pushed_to_war), "pushedWarLegal")?;
            guard(set(event.require_faction_enhancement), "playerEnhancements")?;
            guard(event.target_turn_gain_cost.is_some(), "turnInfluenceGains")?;
            let seat = faction(&self.state, &seat_id)?;
            if event
                .min_target_unrest
                .is_some_and(|minimum| (seat.unrest as f64) < minimum.0)
            {
                continue;
            }
            if let Some(mark) = event.target_faction_mark
                && self.faction_mark_total(seat, mark)? < 1.0
            {
                continue;
            }
            guard(set(event.call_for_help), "uniqueFewestInnerCircleSeat")?;
            guard(event.condition_event.is_some(), "nightwatchMajority")?;
            if (!allow_self && seat_id == actor) || (other_race_only && seat.race == race) {
                continue;
            }
            let id = self
                .ambassador_card(seat)
                .map_or_else(|| format!("seat:{seat_id}"), |card| card.id.clone());
            factions.push((id, self.name(&seat_id)));
        }
        let Some((first, _)) = factions.first().cloned() else {
            return rejected("There is no legal target.");
        };
        if factions.len() == 1 {
            return self.finish_play(actor, card_id, Some(&first));
        }
        let options = factions
            .into_iter()
            .map(|(id, label)| json!({ "id": id, "label": label }))
            .collect();
        let name = self.name(actor);
        self.prompt_event_target(
            actor,
            card_id,
            "Choose a faction.",
            &format!("{name} is choosing a faction."),
            options,
            None,
        )
    }

    /// The card targets of `beginPlayWithBudgetQuote`, and a play without a target.
    fn play_card_target(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
    ) -> EngineResult<()> {
        let targets: Vec<String> = self
            .ordinary_event_targets(actor, self.instance(card_id)?, event)?
            .into_iter()
            .map(|target| target.id.clone())
            .collect();
        if event.target == EventBehaviorTarget::NoneValue {
            let first = targets.first().cloned();
            return self.finish_play(actor, card_id, first.as_deref());
        }
        let Some(first) = targets.first().cloned() else {
            return rejected("There is no legal target.");
        };
        if targets.len() == 1 && !self.ongoing_event_protected(actor, self.instance(&first)?)? {
            return self.finish_play(actor, card_id, Some(&first));
        }
        self.play_target_previews_guard(card_id)?;
        let card = self.instance(card_id)?;
        let mut options = Vec::with_capacity(targets.len());
        let mut generations = Map::new();
        for id in &targets {
            let target = self.instance(id)?;
            let cost = self.event_influence_cost(actor, card, Some(id))?;
            options.push(json!({
                "id": id,
                "label": format!(
                    "{}: {} influence",
                    self.def(target)?.name,
                    js::number_to_string(cost)
                ),
            }));
            generations.insert(id.clone(), Value::from(target.entry_generation));
        }
        let prompt = if self
            .behavior(card)?
            .is_some_and(|b| b.id.as_str() == "event.level-the-playing-field")
        {
            "Choose a character or fleet. Then choose the conflict where it may use its highest \
             ability."
        } else {
            "Choose a target."
        };
        let name = self.name(actor);
        self.prompt_event_target(
            actor,
            card_id,
            prompt,
            &format!("{name} is choosing a target."),
            options,
            Some(generations),
        )
    }

    /// The `target` choice of an event.
    fn prompt_event_target(
        &mut self,
        actor: &str,
        card_id: &str,
        prompt: &str,
        public_prompt: &str,
        options: Vec<Value>,
        generations: Option<Map<String, Value>>,
    ) -> EngineResult<()> {
        let generation = self.instance(card_id)?.entry_generation;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public_prompt,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("target"));
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert("mode".to_owned(), Value::from("event"));
        resume.insert("sourceGeneration".to_owned(), Value::from(generation));
        if let Some(generations) = generations {
            resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The previews a target prompt attaches to its options. Each is empty unless the event is
    /// one of those it describes, and none is translated.
    fn play_target_previews_guard(&self, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let Some(behavior) = self.behavior(card)? else {
            return Ok(());
        };
        guard(
            matches!(
                behavior.id.as_str(),
                "event.pain"
                    | "event.gestalt"
                    | "event.hour-of-the-wolf"
                    | "event.shadow-strike"
                    | "event.ability-as-int-on-dip"
                    | "event.obey"
                    | "event.level-the-playing-field"
                    | "group.drakh-entire"
                    | "character.shal-mayan"
            ),
            "event target previews",
        )?;
        let Some(event) = behavior.event.as_ref() else {
            return Ok(());
        };
        guard(event.ambassador_mark_offer.is_some(), "markDevelopmentPreviews")?;
        guard(
            event.target == EventBehaviorTarget::ControlledCharacter
                && event
                    .ops
                    .iter()
                    .any(|op| matches!(op.op(), "gainShadowInfluence" | "gainVorlonInfluence")),
            "markDevelopmentPreviews",
        )?;
        guard(event.variable_influence.is_some(), "eventRecoveryChoices")?;
        guard(
            matches!(
                wire(event.target)?.as_str(),
                "discard-character" | "discard-event"
            ),
            "discardRetrievalPreviews",
        )?;
        guard(
            matches!(
                event.target,
                EventBehaviorTarget::Character | EventBehaviorTarget::ControlledCharacter
            ) && !event.ops.is_empty()
                && event.ops.iter().all(|op| op.op() == "continuousAbility"),
            "eventDevelopmentPreviews",
        )
    }

    // ts: Engine.ongoingProtected, for an event
    fn ongoing_event_protected(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.controller_seat != actor
            && self.in_play(card)
            && !self.host_text_blanked(card)?
            && matches!(
                self.ongoing_kind(card)?,
                Some(OngoingCardPolicy::Exodus | OngoingCardPolicy::GalenShip)
            ))
    }

    /// The part of `finishPlay` before the payment, for a target and no other answer yet. Returns
    /// whether a choice was asked or the play must stop; `None` continues to the payment.
    fn finish_play_checks(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<Option<(f64, f64)>> {
        let card = self.must_control_hand(actor, card_id)?;
        let full = self.behavior(card)?;
        guard(
            full.as_ref().and_then(|b| b.final_event_copy_kind)
                == Some(crate::model::CoincidenceOrPremonition::Coincidence),
            "promptCoincidence",
        )?;
        let Some(event) = full.as_ref().and_then(|b| b.event.as_ref()) else {
            return rejected("That card is not an event.");
        };
        if !self.round_event_legal(actor, card)? {
            return rejected("That event has no current legal timing opportunity.");
        }
        guard(event.condition_event.is_some(), "finishPlay: a condition event")?;
        guard(
            matches!(
                self.response_kind(Some(card))?,
                Some(ResponseCardPolicy::Priorities | ResponseCardPolicy::RoundTable)
            ),
            "prepareResponseEvent",
        )?;
        guard(card.copied_application.is_some(), "finishPlay: a copied event")?;
        guard(
            event.choose_influence == Some(EventBehaviorChooseInfluence::Retributive),
            "retributionPrepared",
        )?;
        guard(event.recovery_event.is_some(), "prepareRecoveryEvent")?;
        guard(event.tactical_event.is_some(), "prepareTacticalEvent")?;
        guard(event.combat_search_policy.is_some(), "finishPlay: a combat search")?;
        guard(event.entry_policy_event.is_some(), "prepareEntryPolicyEvent")?;
        guard(event.faction_event.is_some(), "prepareFactionEvent")?;
        guard(event.participant_tactic.is_some(), "prepareParticipantTactic")?;
        guard(event.political_intervention.is_some(), "preparePoliticalEvent")?;
        guard(event.assembly.is_some(), "prepareAssembly")?;
        guard(event.entry_economy.is_some(), "prepareEntryEconomy")?;
        guard(set(event.chrysalis), "prepareChrysalis")?;
        guard(event.casualty_treatment.is_some(), "prepareCasualty")?;
        guard(set(event.reorder_conflicts), "promptConflictOrder")?;
        guard(
            event.rotation_inspection_trait.is_some(),
            "inspectionRotationCandidates",
        )?;
        guard(set(event.find_focus), "findFocusLegal")?;
        guard(event.selection.is_some(), "finishPlay: an event selection")?;
        // ts: Engine.damageEventTargetLegal
        if event.damage_event.is_some() && !self.damage_event_target_legal(actor, event, target_id)?
        {
            return rejected("Choose a legal damage-event target.");
        }
        let definition = self.def(card)?.into_owned();
        let target_kind = wire(event.target)?;
        if self.event_host_protected(actor, target_id, Some(&target_kind), Some(&definition.name))? {
            return rejected("That card is protected from your events.");
        }
        let target = target_id.and_then(|id| self.state.instances.get(id));
        if let Some(target) = target
            && event.ops.iter().any(|op| {
                matches!(
                    op.op(),
                    "discardEnhancementReversibly"
                        | "discardTarget"
                        | "suppressTextUntilEot"
                        | "returnTargetToHand"
                )
            })
            && self.reader().card_irrevocable(target)?
        {
            return rejected("Irrevocable protects that card.");
        }
        if let Some(id) = target_id {
            let seat = self.target_seat(&[id], actor);
            let faction_target = active_factions(&self.state).any(|entry| entry.seat_id == id);
            if !self.targeted_mark_requirement_met(
                actor,
                event.require_faction_marks.as_ref(),
                &seat,
                faction_target,
            )? {
                return rejected("Additional targeted mark requirements are not met.");
            }
        }
        guard(
            target.is_some()
                && event
                    .ops
                    .iter()
                    .any(|op| matches!(op.op(), "removeNormalDamage" | "removeDamage")),
            "fleetRepairBlocked",
        )?;
        if !self.identity_allows(&definition, None)? {
            return rejected("That event identity cannot be played again.");
        }
        guard(
            event.ops.iter().any(|op| op.op() == "reverseEventPlay"),
            "finishPlay: a reversal",
        )?;
        guard(event.conflict_modifier.is_some(), "modifierTargetLegal")?;
        guard(set(event.require_war_or_shadow_military), "eyesConflictLegal")?;
        guard(event.select_own_fleets_up_to.is_some(), "finishPlay: fleet selection")?;
        guard(set(event.after_attack_participation), "afterAttackChoices")?;
        if event.combat_history.is_some() {
            if !self.fleet_attack_recorded(actor) {
                return rejected("No matching fleet attack remains.");
            }
            return unsupported("combatEventAttacks");
        }
        guard(set(event.ambassador_attack_rebuke), "rebukeAttacks")?;
        let influence = self.event_influence_cost(actor, card, target_id)?;
        guard(
            set(event.pick_tension_destination_race) && target_id.is_some(),
            "finishPlay: a tension destination",
        )?;
        guard(set(event.signed_delta), "finishPlay: a signed amount")?;
        if !self.event_play_legal(actor, card)? {
            return rejected("That event's requirements are not met.");
        }
        guard(event.conflict_control.is_some(), "conflictControlTargetLegal")?;
        guard(set(event.choose_species), "finishPlay: a species choice")?;
        guard(set(event.pushed_to_war), "pushedWarLegal")?;
        let conflict = target_id.and_then(|id| self.state.conflicts.iter().find(|c| c.id == id));
        if set(event.require_opposable_conflict)
            && !conflict.is_some_and(|c| {
                c.status == ConflictStateStatus::Initiated && !c.multi_side
            })
        {
            return rejected("Choose an opposable conflict.");
        }
        if self.requires_additional_target(event)? {
            let character = event.target == EventBehaviorTarget::Character;
            let legal = match target {
                Some(target) => {
                    self.in_play(target)
                        && !(character && self.def(target)?.primary_type != CardType::Character)
                        && self.event_additional_target_legal(actor, event, target, None)?
                }
                None => false,
            };
            if !legal {
                return rejected("Choose a legal target.");
            }
        }
        guard(set(event.ambassador_destiny_conversion), "finishPlay: a conversion")?;
        guard(set(event.choose_doom_destiny_conversion), "finishPlay: a conversion")?;
        if set(event.require_conflict_card)
            && !conflict.is_some_and(|c| {
                matches!(
                    c.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Declared
                ) && c
                    .card_instance_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|card| self.in_play(card))
            })
        {
            return rejected("Choose a conflict card in play.");
        }
        guard(
            event
                .ops
                .iter()
                .any(|op| op.op() == "banParticipationAbilityNextAction"),
            "finishPlay: an ability ban",
        )?;
        guard(set(event.choose_participant_role), "finishPlay: a participant role")?;
        guard(event.participation_event.is_some(), "finishPlay: a participation event")?;
        guard(event.purge_mark_cost.is_some(), "eventMarkCostSources")?;
        let listed = |engine: &Self, kind: &str| -> EngineResult<bool> {
            Ok(engine
                .targets_for(actor, kind)?
                .iter()
                .any(|entry| Some(entry.id.as_str()) == target_id))
        };
        if matches!(target_kind.as_str(), "discard-event" | "discard-character")
            && !listed(self, &target_kind)?
        {
            return rejected("Choose a matching card in your discard pile.");
        }
        guard(
            set(event.require_faction_enhancement) || event.target_turn_gain_cost.is_some(),
            "finishPlay: a player's enhancement or gains",
        )?;
        if event.target == EventBehaviorTarget::Character && !listed(self, "character")? {
            return rejected("Choose an in-play character.");
        }
        guard(
            set(event.require_supporting_location_conflict),
            "supportsLocationConflict",
        )?;
        if matches!(
            target_kind.as_str(),
            "character" | "controlled-character" | "character-or-fleet" | "fleet" | "enhancement"
        ) && !listed(self, target_name(event.target))?
        {
            return rejected("Choose a matching in-play target.");
        }
        if let Some(maximum) = event.max_target_printed_military {
            let legal = match target {
                Some(target) => {
                    let definition = self.def(target)?;
                    definition.primary_type == CardType::Fleet
                        && definition
                            .printed_abilities
                            .military
                            .map_or(0.0, |value| value as f64)
                            <= maximum.0
                }
                None => false,
            };
            if !legal {
                return rejected("That fleet's printed Military is too high.");
            }
        }
        if set(event.allow_self_faction_target)
            && !active_factions(&self.state).any(|entry| {
                target_id.is_some_and(|id| {
                    entry.ambassador_instance_id.as_deref() == Some(id)
                        || format!("seat:{}", entry.seat_id) == id
                })
            })
        {
            return rejected("Choose an active player.");
        }
        if event.target == EventBehaviorTarget::Faction {
            guard(set(event.call_for_help), "uniqueFewestInnerCircleSeat")?;
            let named = target_id.ok_or(EngineError::Unsupported("finishPlay: no faction"))?;
            if let Some(minimum) = event.min_target_unrest {
                let seat = self.target_seat(&[named], actor);
                if (faction(&self.state, &seat)?.unrest as f64) < minimum.0 {
                    return rejected("That faction no longer has the required unrest.");
                }
            }
            if let Some(mark) = event.target_faction_mark {
                let seat = self.target_seat(&[named], actor);
                if self.faction_mark_total(faction(&self.state, &seat)?, mark)? < 1.0 {
                    return rejected("That faction lacks the required mark.");
                }
            }
            let allow_self = set(event.allow_self_faction_target)
                || event.ops.iter().any(|op| op.op() == "adjustUnrest");
            if !active_factions(&self.state).any(|entry| {
                (allow_self || entry.seat_id != actor)
                    && (entry.ambassador_instance_id.as_deref() == Some(named)
                        || format!("seat:{}", entry.seat_id) == named)
            }) {
                return rejected("Choose an active eligible player.");
            }
        }
        guard(
            set(event.rotate_controlled_location)
                || event.rotate_controlled_character.is_some()
                || event.rotate_ambassador_and_trait.is_some()
                || event.rotate_controlled_trait.is_some()
                || event.rotate_controlled_min_psi.is_some(),
            "eventRotationCandidates",
        )?;
        guard(event.racial_choice.is_some(), "finishPlay: a racial choice")?;
        guard(
            event
                .ops
                .iter()
                .any(|op| matches!(op, EffectOp::Object84(_))),
            "finishPlay: a participation policy",
        )?;
        guard(
            set(event.require_conflict_target_character),
            "targetConflicts",
        )?;
        guard(set(event.sortie), "sortieConflicts")?;
        if event.choose_influence.is_some() {
            self.prompt_event_chosen_influence(actor, card_id, event, target_id, influence)?;
            return Ok(None);
        }
        guard(set(event.solo_flight), "finishPlay: Solo Flight")?;
        guard(event.conflict_strength.is_some(), "finishPlay: a conflict strength")?;
        let card = self.instance(card_id)?;
        let effect_text = self.event_effect_text_cost(card, target_id, actor)?;
        Ok(Some((influence, effect_text)))
    }

    /// The events whose `finishPlay` asks `eventAdditionalTargetLegal` of the target once more.
    fn requires_additional_target(&self, event: &EventBehavior) -> EngineResult<bool> {
        Ok(set(event.sortie)
            || set(event.require_ready_own_fleet)
            || set(event.target_own_participant_fleet)
            || set(event.target_leaderless_opposing_fleet)
            || set(event.after_attack_participation)
            || event.target_neutral_teep_with_faction_trait.is_some()
            || event
                .state_treatment
                .map(wire)
                .transpose()?
                .is_some_and(|treatment| treatment != "scapegoats")
            || set(event.require_opposing_own_conflict)
            || set(event.target_own_loyal_character)
            || set(event.target_own_inner_circle)
            || set(event.require_mundane_target)
            || set(event.require_source_psi_participation)
            || event.rotation_target_comparison.is_some()
            || set(event.require_conflict_target_character)
            || set(event.require_target_positive_psi)
            || event.ready_action.is_some()
            || event.ready_target.is_some()
            || set(event.require_ready_positive_psi_target)
            || event.target_printed_cost_payment.is_some()
            || set(event.target_foreign_race)
            || event.variable_influence.is_some()
            || set(event.require_target_ambassador)
            || event.require_unmarked_target_in_marked_faction.is_some()
            || event.target_mark_required.is_some()
            || event.controlled_fleet_military_per_unrest.is_some()
            || event.require_target_marks_all.is_some()
            || js::truthy_str(event.target_printed_race.as_deref())
            || event.ops.iter().any(|op| op.op() == "raceDrink"))
    }

    // ts: Engine.damageEventTargetLegal
    /// The sources of Chosen Ones and Kill Them All, and a tactical nuke's led fleets, are not
    /// translated.
    pub(crate) fn damage_event_target_legal(
        &self,
        actor: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let Some(target) = target_id.and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        if !self.in_play(target) {
            return Ok(false);
        }
        let kind = self.def(target)?.primary_type;
        Ok(match event.damage_event {
            Some(EventBehaviorDamageEvent::JunkFood) => kind == CardType::Character,
            Some(EventBehaviorDamageEvent::Fireball) => {
                kind == CardType::Character && target.controller_seat != actor
            }
            Some(EventBehaviorDamageEvent::ChosenOnes) => {
                if kind != CardType::Character {
                    return Ok(false);
                }
                return unsupported("damageEventSources");
            }
            Some(EventBehaviorDamageEvent::KillThemAll) => {
                if kind != CardType::Fleet
                    || !self
                        .state
                        .conflicts
                        .iter()
                        .any(|c| c.status == ConflictStateStatus::Initiated)
                {
                    return Ok(false);
                }
                return unsupported("damageEventSources");
            }
            _ => {
                if kind != CardType::Fleet
                    || target.controller_seat == actor
                    || self.ambassador_card(faction(&self.state, actor)?).is_none()
                    || !self
                        .state
                        .conflicts
                        .iter()
                        .any(|c| c.status == ConflictStateStatus::Initiated)
                {
                    return Ok(false);
                }
                return unsupported("ledFleetIds");
            }
        })
    }

    // ts: Engine.eventAdditionalTargetLegal
    /// Clauses that need an untranslated helper are refused for any event that has them.
    pub(crate) fn event_additional_target_legal(
        &self,
        actor: &str,
        event: &EventBehavior,
        target: &CardInstance,
        event_name: Option<&str>,
    ) -> EngineResult<bool> {
        let definition = self.def(target)?;
        let own = target.controller_seat == actor;
        let kind = definition.primary_type;
        let character = kind == CardType::Character;
        let ambassador = self
            .state
            .factions
            .iter()
            .any(|seat| seat.ambassador_instance_id.as_deref() == Some(target.id.as_str()));
        guard(event.foreign_action.is_some(), "eventAdditionalTargetLegal: a puppeteer")?;
        guard(
            event.ops.iter().any(|op| {
                matches!(
                    op.op(),
                    "purgeFactionMark" | "purgeMark" | "purgeChosenMarkFromTarget"
                )
            }),
            "eventAdditionalTargetLegal: a mark purge",
        )?;
        guard(event.remaining_tactics.is_some(), "worldGoneMadRaces")?;
        if set(event.unexpected_activity) && own {
            return Ok(false);
        }
        guard(set(event.doomed_expedition), "doomedSearchTargets")?;
        guard(event.round_event.is_some(), "roundSneakTarget")?;
        guard(
            event.ongoing_policy == Some(OngoingCardPolicy::Taunts),
            "ongoingTauntsRecord",
        )?;
        guard(event.condition_event.is_some(), "eventAdditionalTargetLegal: a condition")?;
        guard(event.faction_event.is_some(), "eventAdditionalTargetLegal: a faction event")?;
        guard(event.entry_economy.is_some(), "liberatingAmount")?;
        if let Some(trait_) = event.require_target_trait.as_deref()
            && !self.has_character_trait(Some(target), &definition, trait_)?
        {
            return Ok(false);
        }
        guard(event.participation_event.is_some(), "eventAdditionalTargetLegal: participation")?;
        if event.damage_event.is_some()
            && !self.damage_event_target_legal(actor, event, Some(&target.id))?
        {
            return Ok(false);
        }
        guard(set(event.hidden_pressures), "hiddenPressureOptions")?;
        guard(
            event.require_tension_toward_target.is_some(),
            "eventTensionTargetLegal",
        )?;
        guard(set(event.target_foreign_enhancement), "foreignEnhancementTarget")?;
        guard(set(event.sortie), "sortieConflicts")?;
        if set(event.require_ready_own_fleet)
            && (!own || target.rotated || target.neutralized || kind != CardType::Fleet)
        {
            return Ok(false);
        }
        guard(
            self.behavior(target)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.healing_influence_per_damage.is_some())
            }),
            "healingPointBudget",
        )?;
        guard(set(event.medical_assistance), "eventAdditionalTargetLegal: medical aid")?;
        guard(event.effect_text_cost.is_some(), "eventAdditionalTargetLegal: an effect cost")?;
        guard(event.casualty_treatment.is_some(), "casualtyTargetLegal")?;
        guard(event.target_neutral_teep_with_faction_trait.is_some(), "isTeep")?;
        guard(event.target_turn_gain_cost.is_some(), "turnInfluenceGains")?;
        guard(set(event.require_faction_enhancement), "playerEnhancements")?;
        guard(
            event
                .ops
                .iter()
                .any(|op| matches!(op, EffectOp::Object84(_))),
            "eventAdditionalTargetLegal: a participation policy",
        )?;
        let seat = &target.controller_seat;
        if !self.targeted_mark_requirement_met(
            actor,
            event.require_faction_marks.as_ref(),
            seat,
            false,
        )? {
            return Ok(false);
        }
        guard(event.state_treatment.is_some(), "stateTreatmentTargetLegal")?;
        guard(
            set(event.require_opposing_own_conflict),
            "eventAdditionalTargetLegal: opposition",
        )?;
        if event
            .min_target_unrest
            .is_some_and(|minimum| {
                faction(&self.state, seat).is_ok_and(|f| (f.unrest as f64) < minimum.0)
            })
        {
            return Ok(false);
        }
        guard(set(event.after_attack_participation), "afterAttackChoices")?;
        guard(
            set(event.target_own_participant_fleet) || set(event.target_leaderless_opposing_fleet),
            "eventAdditionalTargetLegal: a participant fleet",
        )?;
        if event.combat_history.is_some() {
            if !self.fleet_attack_recorded(actor) {
                return Ok(false);
            }
            return unsupported("combatEventAttacks");
        }
        guard(set(event.ambassador_attack_rebuke), "rebukeAttacks")?;
        guard(set(event.move_attached_enhancement), "enhancementMoveHosts")?;
        if let Some(mark) = event.target_faction_mark
            && self.faction_mark_total(faction(&self.state, seat)?, mark)? < 1.0
        {
            return Ok(false);
        }
        if set(event.target_own_inner_circle)
            && (!own || target.zone != ZoneName::InnerCircle || !character)
        {
            return Ok(false);
        }
        guard(set(event.require_mundane_target), "isTeep")?;
        guard(set(event.require_source_psi_participation), "isTeep")?;
        guard(event.rotation_target_comparison.is_some(), "eventRotationCandidates")?;
        guard(set(event.require_conflict_target_character), "targetConflicts")?;
        if set(event.target_own_loyal_character)
            && (!own || !character || !self.loyal_to(target, Some(&faction(&self.state, actor)?.race))?)
        {
            return Ok(false);
        }
        guard(event.ready_action.is_some(), "readyTargetLegal")?;
        guard(
            set(event.rotation_source_different_from_target),
            "eventRotationCandidates",
        )?;
        if set(event.require_target_positive_psi)
            && (!character
                || self
                    .reader()
                    .current_ability(target, &definition, AbilityName::Psi)?
                    <= 0.0)
        {
            return Ok(false);
        }
        if event.target_printed_cost_payment.is_some()
            && (definition.printed_cost.is_none() || set(definition.undefined_influence_cost))
        {
            return Ok(false);
        }
        guard(event.ready_target.is_some(), "eventAdditionalTargetLegal: a ready target")?;
        guard(set(event.require_ready_positive_psi_target), "preDamageAbility")?;
        if set(event.promote_own_loyal_conspiracy)
            && (!own
                || target.zone != ZoneName::Support
                || !character
                || !self.loyal_to(target, Some(&faction(&self.state, actor)?.race))?
                || self.mark_total(target, MarkName::Conspiracy)? < 1.0
                || (self.promotion_restriction(target)? && !self.promotion_permission(target)?))
        {
            return Ok(false);
        }
        if self.event_host_protected(actor, Some(&target.id), Some(&wire(event.target)?), event_name)?
        {
            return Ok(false);
        }
        let discards = event.ops.iter().any(|op| {
            matches!(
                op.op(),
                "discardEnhancementReversibly" | "discardTarget" | "suppressTextUntilEot"
            )
        });
        if discards
            && self.behavior(target)?.is_some_and(|b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| e.presidential_coup == Some(true))
            })
        {
            return Ok(false);
        }
        if (discards || event.ops.iter().any(|op| op.op() == "returnTargetToHand"))
            && self.reader().card_irrevocable(target)?
        {
            return Ok(false);
        }
        guard(
            event
                .ops
                .iter()
                .any(|op| matches!(op.op(), "removeNormalDamage" | "removeDamage")),
            "fleetRepairBlocked",
        )?;
        guard(set(event.target_foreign_race), "effectiveLoyalties")?;
        if let Some(race) = event
            .target_printed_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && !self.loyal_to(target, Some(race))?
        {
            return Ok(false);
        }
        if let Some(marks) = event.require_target_marks_all.as_ref() {
            for mark in marks {
                if self.mark_total(target, *mark)? < 1.0 {
                    return Ok(false);
                }
            }
        }
        guard(event.ops.iter().any(|op| op.op() == "raceDrink"), "raceDrink")?;
        guard(event.variable_influence.is_some(), "variableTargetLegal")?;
        if set(event.require_target_ambassador) && !ambassador {
            return Ok(false);
        }
        if let Some(marks) = event.require_unmarked_target_in_marked_faction.as_ref() {
            if own {
                return Ok(false);
            }
            for mark in marks {
                if self.mark_total(target, *mark)? > 0.0 {
                    return Ok(false);
                }
            }
            let seat = faction(&self.state, seat)?;
            let mut marked = false;
            for mark in marks {
                marked = marked || self.faction_mark_total(seat, *mark)? > 0.0;
            }
            if !marked {
                return Ok(false);
            }
        }
        guard(
            event.target_mark_required.is_some()
                || event.controlled_fleet_military_per_unrest.is_some(),
            "eventAdditionalTargetLegal: a marked or unrest target",
        )?;
        Ok(true)
    }

    // ts: Engine.finishPlayWithBudgetQuote, its chosen-influence prompt
    fn prompt_event_chosen_influence(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
        influence_paid: f64,
    ) -> EngineResult<()> {
        let mode = event
            .choose_influence
            .ok_or(EngineError::Invariant("an event without a chosen influence"))?;
        let mode = wire(mode)?;
        guard(
            matches!(
                mode.as_str(),
                "per-player-inspection"
                    | "first-one"
                    | "restore-services"
                    | "hire-raiders"
                    | "over-brink"
                    | "draw-return"
                    | "reveal-agendas"
                    | "return-half"
                    | "retributive"
            ),
            "finishPlay: a chosen influence",
        )?;
        let seat = faction(&self.state, actor)?;
        let limit = if mode == "fireball" {
            self.techno_mage_count(actor)?
        } else {
            f64::INFINITY
        };
        let spendable = (self.payment_spendable(seat)? - influence_paid).floor();
        let maximum = js::max(0.0, js::min(spendable, limit));
        let maximum = whole(maximum, "an influence payment")?;
        let mut options = Vec::new();
        for amount in 0..=maximum {
            let label = match mode.as_str() {
                "fireball" => format!("Apply {amount} influence: {amount} damage"),
                "aid-shadow" | "aid-vorlon" => format!(
                    "Apply {amount} influence: {} elder influence",
                    amount.div_euclid(2)
                ),
                "military-strength" => format!(
                    "Apply {amount} influence: {} Military strength",
                    amount.div_euclid(2)
                ),
                _ => format!("Apply {amount} influence: {} influence next turn", amount.div_euclid(3)),
            };
            options.push(json!({ "id": amount.to_string(), "label": label }));
        }
        if options.is_empty() {
            return rejected("No affordable payment can begin the Shadow War.");
        }
        let generation = self.instance(card_id)?.entry_generation;
        let name = self.name(actor);
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose influence to apply.",
            "publicPrompt": format!("{name} is choosing an influence payment."),
            "options": options,
            "min": 1,
            "max": 1,
        });
        // An undefined rotation cost leaves no `rotationCostId` or `rotationGeneration`.
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("event-chosen-influence"));
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert("sourceGeneration".to_owned(), Value::from(generation));
        resume.insert(
            "targetId".to_owned(),
            Value::from(target_id.unwrap_or_default()),
        );
        if let Some(target) = target_id.filter(|id| !id.is_empty())
            && let Some(card) = self.state.instances.get(target)
        {
            resume.insert(
                "targetGeneration".to_owned(),
                Value::from(card.entry_generation),
            );
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishPlay
    pub(crate) fn finish_play(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<()> {
        self.with_event_payment_source(actor, instance_id, target_id, |engine| {
            engine.participation_bans_guard(actor)?;
            match engine.finish_play_checks(actor, instance_id, target_id)? {
                Some((influence, effect_text)) => {
                    engine.resolve_play(actor, instance_id, target_id, influence, effect_text)
                }
                None => Ok(()),
            }
        })
    }

    /// `finishPlayWithBudgetQuote` from the application draft on.
    fn resolve_play(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        influence: f64,
        effect_text: f64,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let definition = self.def(card)?.into_owned();
        let full = self.behavior(card)?;
        let event = full
            .as_ref()
            .and_then(|b| b.event.as_ref())
            .ok_or(EngineError::Invariant("a played event without a behavior"))?;
        let marks_required = self.play_marks_required(card, event)?;
        guard(event.ability_trade.is_some(), "abilityTradeCharacters")?;
        guard(event.variable_influence.is_some(), "promptVariableInfluence")?;
        let printed_paid = influence - effect_text;
        let draft = EventApplicationContext {
            amount: whole(influence, "an event cost")?,
            effect_text_paid: Some(whole(effect_text, "an effect cost")?),
            printed_paid: Some(whole(printed_paid, "a printed cost")?),
            variable_amount: None,
            mode: card.event_mode.clone(),
            copied_from: None,
        };
        let card = self.instance_mut(card_id)?;
        card.event_definition_snapshot = Some(definition.clone());
        card.event_application_draft = Some(draft);
        // Declared rotations are only an ambassador's, whose cost the guards above refuse.
        guard(set(event.rotate_ambassador_cost), "rotateAmbassadorCost")?;
        guard(
            set(event.call_for_help) || set(event.hidden_pressures),
            "finishPlay: a directed participation",
        )?;
        // ts: Engine.monitoredPreflightEvent
        guard(
            self.state.conflicts.iter().any(|c| Some(c.id.as_str()) == target_id)
                && event.ops.iter().any(|op| op.op() == "conflictStrength"),
            "monitoredOpposition",
        )?;
        self.card_play_negation_guard(card_id, event)?;
        let seat = faction(&self.state, actor)?;
        let spendable = self.payment_spendable(seat)?;
        let quoted = seat
            .reaction_budget_quote
            .as_ref()
            .filter(|quote| quote.active)
            .map_or(0.0, |quote| quote.amount.0);
        let ordinary_for_effect = js::min(
            effect_text,
            js::max(
                0.0,
                spendable
                    - quoted
                    - seat.temporary_influence as f64
                    - js::max(0.0, printed_paid),
            ),
        );
        let receipts_before = self.state.payment_receipts.as_ref().map_or(0, Vec::len);
        if let Some(error) = self.reaction_card_payment(actor, card_id, influence)? {
            return rejected(error);
        }
        guard(set(event.require_free_trade), "activeFreeTrade")?;
        guard(
            event.require_tension_toward_target.is_some() && target_id.is_some(),
            "eventTensionTargetLegal",
        )?;
        guard(
            set(event.require_influence_above_shadow_vorlon),
            "playShadowInfluence",
        )?;
        if let Some(need) = event.require_faction_marks.as_ref()
            && !self.entry_mark_requirement_met(actor, need, None)?
        {
            let mark = wire(need.mark)?;
            return rejected(format!(
                "Requires {} {mark} marks.",
                js::number_to_string(need.amount as f64)
            ));
        }
        if set(event.forbid_psi_corps_faction)
            && self
                .state
                .factions
                .iter()
                .any(|entry| !entry.eliminated && entry.psi_corps)
        {
            return rejected("Cannot play while a Psi Corps faction is in the game.");
        }
        if definition.identity_class == IdentityClass::Unique {
            self.consume_unique(card_id)?;
        }
        guard(set(event.stays_until_end_of_turn), "finishPlay: a lasting event")?;
        let card = self.instance_mut(card_id)?;
        let targets: Vec<String> = match card.event_treatment_targets.take() {
            Some(entries) => entries.into_iter().map(|entry| entry.id).collect(),
            None => target_id
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .into_iter()
                .collect(),
        };
        guard(
            event.ongoing_policy.is_some() && event.rotate_controlled_character.is_some(),
            "finishPlay: a rotation target",
        )?;
        // ts: Engine.searchReactionCardPlayed
        if definition
            .printed_marks
            .shadow
            .map_or(0, |value| value)
            > 0
        {
            for source in self.state.instances.values() {
                guard(
                    self.continuity_kind(source)? == Some(ContinuityCardPolicy::Signs)
                        && source.face_down
                        && self.in_play(source),
                    "searchReactionCardPlayed",
                )?;
            }
        }
        let op_start = self.state.operations.len();
        self.context.recording_event_effects =
            event.purge_mark_cost.is_some() || set(event.record_effects);
        let effects = self.play_effects(
            actor,
            card_id,
            event,
            &targets,
            effect_text,
            ordinary_for_effect,
            receipts_before,
        );
        self.context.recording_event_effects = false;
        effects?;
        self.move_zone(card_id, ZoneName::Discard)?;
        let card = self.instance_mut(card_id)?;
        card.face_down = false;
        guard(
            card.entry_promotion_applications.is_some(),
            "finishPlay: promotion applications",
        )?;
        guard(
            event
                .ops
                .iter()
                .any(|op| matches!(op.op(), "blindDiscardToDeck" | "refreshShadowHands")),
            "finishPlay: a reordered instance",
        )?;
        let summary = format!("{} plays {}.", self.name(actor), definition.name);
        self.log("public", &summary, None)?;
        let paid = PlayCost {
            influence,
            marks_required,
        };
        self.record_event_play(actor, card_id, event, &targets, paid, op_start)?;
        self.finish_play_cleanup(card_id)?;
        guard(self.state.round_sneak.is_some(), "continueRoundSneak")?;
        guard(event.foreign_action.is_some(), "promptForeignCharacterAction")?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        guard(set(event.monitored_deal), "promptMonitoredOpening")?;
        guard(event.required_draw_cards.is_some(), "continueDrawAwards")?;
        guard(
            self.state.pending_discard_retrieval.is_some(),
            "openResponses: discardRetrieve",
        )
    }

    // ts: Engine.offerCardPlayNegation
    /// Nobody can answer unless a card with a negation of events, or a face-down contingency, is
    /// in play. With one, the negation window is not translated.
    fn card_play_negation_guard(&self, card_id: &str, event: &EventBehavior) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if set(self.def(card)?.irrevocable)
            || set(event.irrevocable)
            || self.reader().card_irrevocable(card)?
        {
            return Ok(());
        }
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let negates = behavior.as_ref().is_some_and(|b| {
                b.final_event_copy_kind.is_some()
                    || b.character
                        .as_ref()
                        .is_some_and(|c| c.event_negation.is_some())
            });
            let contingency = source.face_down
                && (self.def(source)?.primary_type == CardType::Contingency
                    || behavior.as_ref().is_some_and(|b| b.contingency.is_some()));
            guard(negates || contingency, "offerCardPlayNegation")?;
        }
        Ok(())
    }

    /// The effects of `finishPlay`, between its recording flags.
    #[expect(clippy::too_many_arguments, reason = "the amounts the effects record")]
    fn play_effects(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        targets: &[String],
        effect_text: f64,
        ordinary_for_effect: f64,
        receipts_before: usize,
    ) -> EngineResult<()> {
        let control = event.conflict_control.map(wire).transpose()?;
        let records_application = event.ongoing_policy == Some(OngoingCardPolicy::Taunts)
            || event.participant_tactic.is_some()
            || event.entry_economy.is_some()
            || set(event.target_printed_military_payment)
            || event.political_intervention.is_some()
            || event.selection.is_some()
            || event.choose_influence.is_some()
            || event.target_printed_cost_payment.is_some()
            || event.target_current_ability_payment.is_some()
            || event.variable_influence.is_some()
            || event.recovery_event.is_some()
            || event.effect_text_cost.is_some()
            || event.target_turn_gain_cost.is_some()
            || matches!(
                control.as_deref(),
                Some("agenda-no-gain" | "generated-cancel")
            )
            || event.ability_trade.is_some()
            || event.ready_action.as_ref().is_some_and(|spec| spec.cost.is_some());
        if records_application {
            let tail: Vec<crate::model::PaymentReceipts> = self
                .state
                .payment_receipts
                .iter()
                .flatten()
                .skip(receipts_before)
                .filter(|payment| payment.actor == actor)
                .cloned()
                .collect();
            let refunds = refundable_payment_tail(&tail, effect_text)?;
            self.record_benefit(json!({
                "kind": "effectTextApplication",
                "seatId": actor,
                "amount": whole(effect_text, "an effect cost")?,
                "ordinaryApplied": whole(ordinary_for_effect, "an ordinary payment")?,
                "temporaryApplied": whole(effect_text - ordinary_for_effect, "a temporary payment")?,
                "restrictedApplied": [],
                "applicationPayments": refunds,
                "effectTurn": self.state.turn,
            }))?;
        }
        if set(event.target_printed_military_payment) {
            let target = targets
                .first()
                .ok_or(EngineError::Unsupported("printedMilitaryPayment: no target"))?;
            let target = self.instance(target)?;
            let printed = self.def(target)?.printed_abilities.military.unwrap_or(0)
                + target.printed_delta.military.unwrap_or(0);
            let gain: EffectOp = literal(json!({
                "op": "gainInfluence",
                "amount": printed.max(0).div_euclid(5),
            }))?;
            self.apply_ops(actor, card_id, &[gain], &[])?;
        }
        guard(event.damage_event.is_some(), "applyDamageEvent")?;
        guard(event.choose_influence.is_some(), "finishPlay: a chosen influence")?;
        self.apply_ops(actor, card_id, &event.ops, targets)
    }

    /// `effectiveRequiredMarks` of `finishPlayWithBudgetQuote`.
    fn play_marks_required(
        &self,
        card: &CardInstance,
        event: &EventBehavior,
    ) -> EngineResult<f64> {
        if let Some(need) = event.require_faction_marks.as_ref() {
            return self.required_play_marks(need, 0.0);
        }
        let purged = if event.purge_mark_cost.is_some() {
            1.0
        } else {
            0.0
        };
        let printed = js::max(event.marks_required.map_or(0.0, |value| value.0), purged);
        let increase = if self.definition_id_played_mark(&card.definition_id, MarkName::Vorlon)? {
            self.ready_vorlon_requirement_increase()?
        } else {
            0.0
        };
        Ok(printed + increase)
    }

    /// The event play record `finishPlay` appends.
    fn record_event_play(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        targets: &[String],
        paid: PlayCost,
        op_start: usize,
    ) -> EngineResult<()> {
        let operation_ids: Vec<String> = self
            .state
            .operations
            .iter()
            .skip(op_start)
            .filter(|op| !js::truthy_str(op.causal_rule_id.as_deref()))
            .map(|op| op.id.clone())
            .collect();
        let has_search = event.ops.iter().any(|op| {
            matches!(
                op.op(),
                "searchDeck" | "filteredDeckSearch" | "conscriptFirstOwnRace"
            )
        });
        guard(
            set(event.irrevocable_if_initiator_marked),
            "finishPlay: an initiator's marks",
        )?;
        let card = self.instance(card_id)?;
        let hand_inspection = self.state.pending.as_ref().is_some_and(|pending| {
            pending.resume.get("flow").and_then(Value::as_str) == Some("hand-inspection")
                && pending.resume.get("sourceId").and_then(Value::as_str) == Some(card_id)
        });
        let reveals = event.ops.iter().any(|op| op.op() == "revealCardType");
        let reduces = event.ops.iter().any(|op| op.op() == "reduceDuplicateEvents");
        let reason = card
            .event_irreversible_reason
            .clone()
            .or_else(|| {
                (!reduces && hand_inspection).then(|| {
                    "Private hand information cannot be unrevealed (REV03).".to_owned()
                })
            })
            .or_else(|| event.irreversible_effect_reason.clone())
            .or_else(|| {
                reveals.then(|| "Public revelation cannot be unrevealed (REV03).".to_owned())
            })
            .or_else(|| {
                if set(event.irrevocable) {
                    Some("Irrevocable.".to_owned())
                } else {
                    has_search.then(|| "Search and shuffle are irreversible (REV01).".to_owned())
                }
            });
        let definition_id = card.definition_id.clone();
        let conflict_ids: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    || (Some(c.id.as_str()) == self.state.resolving_conflict_id.as_deref()
                        && c.status == ConflictStateStatus::Resolved)
            })
            .map(|c| c.id.clone())
            .collect();
        let drakh_seat = set(event.irrevocable_while_target_drakh).then(|| {
            let named: Vec<&str> = targets.iter().map(String::as_str).collect();
            self.target_seat(&named, actor)
        });
        let hand_reduction_seat = reduces.then(|| {
            let named: Vec<&str> = targets.iter().map(String::as_str).collect();
            self.target_seat(&named, actor)
        });
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let target_conflict_id = (set(event.anti_psi_training))
            .then(|| targets.first().cloned())
            .flatten();
        let play = EventPlayRecord {
            effective_definition: None,
            application_context: None,
            prevented: None,
            conflict_ids: Some(conflict_ids),
            hand_reduction_seat,
            irrevocable_while_target_drakh_seat: drakh_seat,
            origin: None,
            source_entry_generation: None,
            source_instance_id: Some(card_id.to_owned()),
            id: format!("event-play-{serial}"),
            definition_id,
            player_seat: actor.to_owned(),
            sequence: self.state.sequence,
            turn: Some(self.state.turn),
            influence_paid: whole(paid.influence, "an event cost")?,
            marks_required: whole(paid.marks_required, "an event's marks")?,
            operation_ids,
            irreversible_reason: reason,
            reversed: false,
            target_conflict_id,
            recycled_to_hand: None,
            recycled_hand_key: None,
        };
        self.state.event_plays.push(play);
        Ok(())
    }

    /// The links and card fields `finishPlay` settles after the event play record.
    fn finish_play_cleanup(&mut self, card_id: &str) -> EngineResult<()> {
        let state = &self.state;
        guard(
            state
                .world_gone_mad
                .iter()
                .flatten()
                .any(|rule| rule.source_id == card_id)
                || state
                    .ongoing_duties
                    .iter()
                    .flatten()
                    .any(|rule| rule.source_id == card_id)
                || state
                    .condition_rules
                    .iter()
                    .flatten()
                    .any(|rule| rule.source_id == card_id)
                || state
                    .deferred_political_rules
                    .iter()
                    .flatten()
                    .any(|rule| rule.source_id == card_id)
                || state
                    .recovery_recycle
                    .as_ref()
                    .is_some_and(|recycle| recycle.source_id == card_id)
                || state.tactical_attack.is_some()
                || state
                    .council_vote_effect
                    .as_ref()
                    .is_some_and(|effect| effect.source_id == card_id)
                || state.pending.as_ref().is_some_and(|pending| {
                    matches!(
                        pending.resume.get("flow").and_then(Value::as_str),
                        Some("assembly-choice" | "neutralization-restore")
                    )
                }),
            "finishPlay: a rule the event left",
        )?;
        let card = self.instance_mut(card_id)?;
        card.political_event_choice = None;
        card.directed_event_plan = None;
        card.assembly_choice = None;
        card.chrysalis_choice = None;
        card.entry_event_choice = None;
        card.recovery_event_choice = None;
        card.tactical_event_choice = None;
        card.combat_search_plan = None;
        card.faction_event_choice = None;
        card.resigned_turns = None;
        card.event_irreversible_reason = None;
        card.entry_policy_choice = None;
        Ok(())
    }
}
