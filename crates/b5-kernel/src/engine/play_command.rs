//! The `play:` answer of the Action round (gameplay spine, milestone 23): `beginPlay` with its
//! conflict, faction and card target prompts, and the part of `finishPlay` that a play without
//! further answers runs: the chosen-influence prompt, the payment, the effects, the event play
//! record and what follows. Event mechanisms that are not translated are refused by name; a guard
//! may refuse more than TypeScript would act on, never less.

use crate::model::EntryPolicyEventKind;
use super::helpers::action_active;
use super::{
    payments::restricted_restored,
    recovery_quotes::variable_step,
    play_negation::Declaration,
    Engine,
    error::{EngineError, EngineResult},
    events::target_name,
    helpers::{active_factions, controlled, faction, literal},
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    EventBehaviorParticipationEvent,
    IdGeneration,
    ActWarOrRamming, OperationKind, ShadowOrVorlon,
    AbilityName, ApplicationPaymentRefund, CardInstance, CardType, CommitmentRole, ConflictStateStatus,
    EffectOp, EventApplicationContext, EventBehavior, EventBehaviorStateTreatment,
    EventBehaviorChooseInfluence, EventBehaviorDamageEvent, EventBehaviorTarget, EventPlayRecord,
    FactionStateRestrictedRestorations, IdAmount, IdentityClass, MarkName, OngoingCardPolicy, SupportOrOppose,
    PremonitionReplaysResumeStackType,
    VariableInfluenceSpec, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn political_rule_event(kind: crate::model::DeferredPoliticalRulesKind) -> &'static str {
    match kind {
        crate::model::DeferredPoliticalRulesKind::SkipReady => "owner:548",
        crate::model::DeferredPoliticalRulesKind::Armistice => "owner:87",
    }
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn event_removes_repair_damage(ops: &[EffectOp]) -> bool {
    ops.iter().any(|op| {
        op.op() == "removeNormalDamage"
            || matches!(op, EffectOp::Object36(remove_damage) if remove_damage.repair == Some(true))
    })
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

/// The side of an applied strength a play chose.
#[derive(Clone)]
pub(crate) struct StrengthChoice {
    pub(crate) role: SupportOrOppose,
    pub(crate) side_seat: Option<String>,
    /// Solo Flight: the rotated character's ability applied as opposition.
    pub(crate) ability: Option<String>,
    /// Solo Flight: the hand card discarded to return it to hand, `""` for none.
    pub(crate) recycle_id: Option<String>,
}

/// The arguments of `finishPlay` after its target that answers fill in.
#[derive(Default, Clone)]
pub(crate) struct PlayChoices {
    pub(crate) rotation_cost_id: Option<String>,
    pub(crate) variable_amount: Option<f64>,
    pub(crate) strength: Option<StrengthChoice>,
    pub(crate) mark_source_id: Option<String>,
    pub(crate) selected_conflict_id: Option<String>,
    /// ts: `selection`, the `EventSelectionPlan` a selection event collected.
    pub(crate) selection: Option<Value>,
    /// ts: `signedAmount`, the chosen sign of a `signedDelta` event's amount.
    pub(crate) signed_amount: Option<i64>,
    /// ts: `destinationRace`, the race a `pickTensionDestinationRace` event directs tension toward.
    pub(crate) destination_race: Option<String>,
    /// ts: `participantRole`, the side a `chooseParticipantRole` event boosts.
    pub(crate) participant_role: Option<SupportOrOppose>,
    /// ts: `conversionTo`, the mark a conversion event converts to.
    pub(crate) conversion_to: Option<MarkName>,
    /// ts: `conversionAmount`, how many Destiny an ambassador conversion converts.
    pub(crate) conversion_amount: Option<f64>,
}

/// What `finishPlay` settled before the payment.
struct PlayPrice {
    influence: f64,
    effect_text: f64,
    printed: f64,
    strength: Option<StrengthChoice>,
}

/// What an event play records of its price.
struct PlayCost {
    influence: f64,
    marks_required: f64,
}

/// An event with a card to rotate, or to name, as a cost.
fn event_rotates(event: &EventBehavior) -> bool {
    set(event.rotate_controlled_location)
        || event.rotate_controlled_character.is_some()
        || js::truthy_str(event.rotate_ambassador_and_trait.as_deref())
        || js::truthy_str(event.rotate_controlled_trait.as_deref())
        || event.rotate_controlled_min_psi.is_some()
}

fn is_reversal(event: &EventBehavior) -> bool {
    event.ops.iter().any(|op| op.op() == "reverseEventPlay")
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

struct EffectPayment {
    amount: f64,
    ordinary: f64,
    restricted: f64,
    shadow: f64,
    restricted_applied: Vec<IdAmount>,
    receipts_before: usize,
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
    // ts: Engine.withEventPaymentSource
    /// Payments made inside are the event's.
    pub(crate) fn with_event_payment_source<T>(
        &mut self,
        _actor: &str,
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

    fn schism_limit(&self, actor: &str) -> EngineResult<i64> {
        let seat = faction(&self.state, actor)?;
        Ok((seat.unrest - if seat.race == "Non-Aligned" { 2 } else { 1 }).max(0))
    }

    fn schism_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat != actor
                && card.zone == ZoneName::Support
                && self.def(card)?.primary_type == CardType::Character
                && self.schism_limit(&card.controller_seat)? > 0
                && !card.acquired_traits.iter().flatten().any(|grant| grant.generation == card.entry_generation)
                && !self.state.instances.values().any(|attachment| {
                    attachment.attached_to.as_deref() == Some(card.id.as_str()) && self.in_play(attachment)
                })
                && !self.event_host_protected(actor, Some(&card.id), Some("character"), None)?
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    fn schism_selection_legal(&self, actor: &str, entries: &[IdGeneration]) -> EngineResult<bool> {
        let targets = self.schism_targets(actor)?;
        let mut ids = std::collections::BTreeSet::new();
        let mut seat = None;
        for entry in entries {
            if !ids.insert(&entry.id) {
                return Ok(false);
            }
            let Some(card) = targets.iter().find(|card| {
                card.id == entry.id && card.entry_generation == entry.generation
            }) else {
                return Ok(false);
            };
            if seat.is_some_and(|previous| previous != card.controller_seat.as_str()) {
                return Ok(false);
            }
            seat = Some(card.controller_seat.as_str());
            guard(!self.attached_descendants(&entry.id)?.is_empty(),
                "returnRankedCharacter: dormant attachments")?;
            guard(self.state.grant_links.iter().any(|link| link.source_instance_id == entry.id),
                "returnRankedCharacter: a linked grant")?;
        }
        Ok(match seat {
            Some(seat) => super::helpers::length_i64(entries.len(), "Schism targets")? <= self.schism_limit(seat)?,
            None => true,
        })
    }

    fn prompt_schism(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in self.schism_targets(actor)? {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let max = options.len();
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": "list",
            "optional": true, "visibility": "public",
            "prompt": "Choose supporting characters from one other faction (or none).",
            "publicPrompt": format!("{} is choosing Schism targets.", self.name(actor)),
            "options": options, "min": 0, "max": max,
        }), literal(json!({
            "flow": "condition-choice", "kind": "schism", "sourceId": source,
            "generation": generation, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    /// The fleets an event's `selectOwnFleetsUpTo` may choose.
    fn null_field_fleet_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && self.def(card)?.primary_type == CardType::Fleet
            && !self.event_host_protected(actor, Some(&card.id), Some("fleet"), None)?)
    }

    // ts: Engine.finishPlay, the selectOwnFleetsUpTo prompt
    fn prompt_null_field_fleets(&mut self, actor: &str, card_id: &str, up_to: i64) -> EngineResult<()> {
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in controlled(&self.state.instances, actor) {
            if self.null_field_fleet_legal(actor, card)? {
                options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        let generation = self.instance(card_id)?.entry_generation;
        let max = up_to.min(i64::try_from(options.len()).map_err(|_| EngineError::Invariant("a fleet count"))?);
        let choice = self.choice(literal(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose up to four fleets to protect.",
            "publicPrompt": format!("{} is choosing protected fleets.", self.name(actor)),
            "options": options, "min": 0, "max": max,
        }))?, literal(json!({
            "flow": "null-field-fleets", "sourceId": card_id, "generation": generation, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the null-field-fleets flow
    pub(super) fn answer_null_field_fleets(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, choices: &[String],
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let entries = pending.resume.get("entries");
        let current = self.state.instances.get(&source)
            .is_some_and(|card| pending.resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation));
        let mut selected = Vec::new();
        let mut legal = current && choices.len() <= 4;
        for id in choices {
            let quoted = entries.and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let fits = match (self.state.instances.get(id), quoted) {
                (Some(card), Some(generation)) => card.entry_generation == generation
                    && card.controller_seat == actor
                    && self.null_field_fleet_legal(actor, card)?,
                _ => false,
            };
            legal = legal && fits;
            if let Some(generation) = quoted {
                selected.push(IdGeneration { id: id.clone(), generation });
            }
        }
        if !legal {
            return rejected("Choose current controlled fleets.");
        }
        self.instance_mut(&source)?.event_treatment_targets = Some(selected);
        self.finish_play(actor, &source, None)
    }

    pub(super) fn answer_schism(&mut self, actor: &str, pending: &crate::model::PendingChoice, choices: &[String]) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Schism choice: source"))?;
        let card = self.must_control_hand(actor, source)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || !self.behavior(card)?.is_some_and(|behavior| behavior.id == "event.schism")
        {
            return rejected("Schism left your hand.");
        }
        let entries = choices.iter().map(|id| {
            let generation = pending.resume.get("entries").and_then(|entries| entries.get(id))
                .and_then(Value::as_i64)
                .ok_or_else(|| EngineError::Rejected("Choose an offered Schism target.".to_owned()))?;
            Ok(IdGeneration { id: id.clone(), generation })
        }).collect::<EngineResult<Vec<_>>>()?;
        if !self.schism_selection_legal(actor, &entries)? {
            return rejected("Choose unattached supporting characters from one faction within its unrest allowance.");
        }
        self.instance_mut(source)?.event_treatment_targets = Some(entries);
        self.begin_play(actor, source)
    }

    pub(super) fn apply_schism(&mut self, targets: &[String]) -> EngineResult<()> {
        let mut owners = Vec::new();
        for id in targets {
            let card = self.instance(id)?;
            let owner = card.owner_seat.clone();
            let definition = card.definition_id.clone();
            let generation = card.entry_generation + 1;
            let fresh = self.make_instance(&owner, &definition, ZoneName::Hand)?;
            let fresh = self.state.instances.remove(&fresh)
                .ok_or(EngineError::Invariant("Schism: a fresh hand entry"))?;
            self.move_zone(id, ZoneName::Hand)?;
            let entry = self.instance_mut(id)?;
            *entry = CardInstance { id: id.clone(), entry_generation: generation, ..fresh };
            let mut deck = self.deck(&owner);
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            self.instance_mut(id)?.secret_key = format!("deck-{owner}-{serial}");
            deck.retain(|entry| entry != id);
            deck.push(id.clone());
            self.set_deck_order(&owner, deck)?;
            if !owners.contains(&owner) {
                owners.push(owner);
            }
        }
        for owner in owners {
            self.shuffle_owned_deck(&owner, "schism")?;
        }
        Ok(())
    }

    // ts: Engine.beginPlay
    pub(crate) fn begin_play(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        self.with_event_payment_source(actor, instance_id, None, |engine| {
            engine.with_reaction_budget(actor, Some(instance_id), |engine| {
                engine.begin_play_with_budget_quote(actor, instance_id)
            })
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
            entry.event_definition_snapshot = Some(Box::new(definition));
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
        if self.prepare_dark_legacy(actor, instance_id, "play", instance_id)? {
            return Ok(());
        }
        let card = self.must_control_hand(actor, instance_id)?;
        let full = self.behavior(card)?;
        if full.as_ref().and_then(|b| b.final_event_copy_kind)
            == Some(crate::model::CoincidenceOrPremonition::Coincidence)
        {
            return self.prompt_coincidence(actor, instance_id);
        }
        let Some(event) = full.as_ref().and_then(|b| b.event.as_ref()) else {
            return rejected("That card is not an event.");
        };
        if !self.round_event_legal(actor, card)? {
            return rejected("That event has no current legal timing opportunity.");
        }
        if event.remaining_tactics.is_some() && !self.remaining_tactics_event_allowed(actor, card)? {
            return rejected("This event has no legal current use.");
        }
        if event.entry_promotion_event.is_some() {
            self.entry_promotion_prepare_event(actor, instance_id)?;
        }
        // The prepared choice is stored on the card: read it again.
        let card = self.must_control_hand(actor, instance_id)?;
        let full = self.behavior(card)?;
        let Some(event) = full.as_ref().and_then(|b| b.event.as_ref()) else {
            return rejected("That card is not an event.");
        };
        if event.condition_event == Some(crate::model::EventBehaviorConditionEvent::Schism)
            && card.event_treatment_targets.is_none()
        {
            return self.prompt_schism(actor, instance_id);
        }
        if event.recovery_service == Some(crate::model::EventBehaviorRecoveryService::Retribution)
            && card.event_mode.as_deref() == Some("damage")
            && !self.retribution_prepared(actor, card)?
        {
            return self.prepare_retributive(actor, instance_id, 0);
        }
        if event.modes.is_some() {
            let card_id = card.id.clone();
            return self.prompt_event_mode(actor, &card_id);
        }
        if set(event.find_focus) && !self.find_focus_legal(actor)? {
            return rejected("Find Focus requires no agenda and a ready ambassador.");
        }
        if event.state_treatment == Some(EventBehaviorStateTreatment::Scapegoats)
            && self.prepare_scapegoats(actor, instance_id)?
        {
            return Ok(());
        }
        let card = self.must_control_hand(actor, instance_id)?;
        if !self.event_play_legal(actor, card)? {
            return rejected("That event's requirements are not met.");
        }
        if set(event.fleet_sponsor_by_race) {
            let card_id = card.id.clone();
            return self.begin_arms_race(actor, &card_id);
        }
        if let Some(action) = event.sponsor_action {
            let card_id = card.id.clone();
            return self.begin_sponsor_action_event(actor, &card_id, action);
        }
        if event.selection.is_some() {
            let card_id = card.id.clone();
            return self.prompt_event_selection(actor, &card_id, None);
        }
        if set(event.choose_species) {
            let card_id = card.id.clone();
            return self.prompt_species(actor, &card_id);
        }
        let card_id = card.id.clone();
        match event.target {
            EventBehaviorTarget::ReversibleEvent => self.play_reversal_target(actor, &card_id),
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

    /// The event plays `beginPlayWithBudgetQuote` offers to reverse.
    fn play_reversal_target(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let eligible: Vec<(String, String)> = self
            .reversal_choices(actor, card)?
            .into_iter()
            .map(|play| (play.id.clone(), play.definition_id.clone()))
            .collect();
        let Some((first, _)) = eligible.first() else {
            return rejected("There is no reversible event since your last act.");
        };
        if eligible.len() == 1 {
            let first = first.clone();
            return self.finish_play(actor, card_id, Some(&first));
        }
        let quotes = self.reversal_previews(actor, card)?;
        let options = eligible
            .iter()
            .map(|(id, definition)| {
                let name = self
                    .content
                    .definition(definition)
                    .map_or(definition.as_str(), |found| found.name.as_str());
                let mut option = Map::new();
                option.insert("id".to_owned(), Value::from(id.as_str()));
                if let Some(quotes) = quotes.as_ref() {
                    let own: Vec<Value> = quotes
                        .iter()
                        .filter(|quote| quote.get("playId").and_then(Value::as_str) == Some(id))
                        .cloned()
                        .collect();
                    option.insert("reversalChoices".to_owned(), Value::Array(own));
                }
                option.insert("label".to_owned(), Value::from(format!("{name} ({id})")));
                Value::Object(option)
            })
            .collect();
        let name = self.name(actor);
        self.prompt_event_target(
            actor,
            card_id,
            "Choose an event play to reverse.",
            &format!("{name} is choosing an event to reverse."),
            options,
            None,
        )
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
            if let Some(kind) = event.conflict_modifier
                && !self.modifier_target_legal(actor, kind, conflict)?
            {
                continue;
            }
            if event.participation_event == Some(EventBehaviorParticipationEvent::Vip)
                && !self.vip_conflict_legal(conflict)?
            {
                continue;
            }
            if set(event.require_war_or_shadow_military) && !super::events::eyes_conflict_legal(conflict)? {
                continue;
            }
            if event.ops.iter().any(|op| {
                matches!(op, EffectOp::Object84(policy)
                    if !super::events::policy_conflict_legal(actor, policy.kind, conflict))
            }) {
                continue;
            }
            if let Some(control) = event.conflict_control
                && (!self.ordinary_conflict_control_target_legal(actor, control, conflict)?
                    || self.actor_spendable(actor)?
                        < self.event_influence_cost(actor, self.instance(card_id)?, Some(&conflict.id))?)
            {
                continue;
            }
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
                !super::events::event_strength_conflict_legal(
                    conflict, event.conflict_type.as_deref(), oppose,
                )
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
        let mut options = Vec::with_capacity(conflicts.len());
        for id in &conflicts {
            let conflict = self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == *id)
                .ok_or(EngineError::Invariant("a conflict is missing"))?;
            let mut option = json!({
                "id": id,
                "conflictId": id,
                "label": self.conflict_title(conflict, actor)?,
            });
            let source = self.instance(card_id)?;
            let quotes = match self.ready_action_control_previews(actor, source, Some(id))? {
                Some(quotes) => Some(quotes),
                None => self.event_control_previews(actor, source, Some(id))?,
            };
            if let Some(quotes) = quotes
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("contextualControl".to_owned(), json!(quotes));
            }
            options.push(option);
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
            if !self.event_tension_target_legal(actor, event, &seat_id)? {
                continue;
            }
            if event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Liberating)
                && (self.liberating_amount(&seat_id)? <= 0
                    || self.event_influence_cost(actor, self.instance(card_id)?, Some(&format!("seat:{seat_id}")))?
                        > self.payment_spendable(faction(&self.state, actor)?)?)
            {
                continue;
            }
            if set(event.pushed_to_war) && !self.pushed_war_legal(actor, &seat_id)? {
                continue;
            }
            if set(event.require_faction_enhancement)
                && self.player_enhancements(&seat_id)?.is_empty()
            {
                continue;
            }
            let gains = event
                .target_turn_gain_cost
                .is_some_and(|m| js::truthy_number(m.0));
            if gains
                && (self.turn_influence_gains(&seat_id) <= 0.0
                    || self.actor_spendable(actor)?
                        < self.event_influence_cost(
                            actor,
                            self.instance(card_id)?,
                            Some(&format!("seat:{seat_id}")),
                        )?)
            {
                continue;
            }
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
            if set(event.call_for_help)
                && self.unique_fewest_inner_circle_seat()? != Some(seat_id.as_str())
            {
                continue;
            }
            if event.condition_event == Some(crate::model::EventBehaviorConditionEvent::NightwatchPurge)
                && !self.nightwatch_majority(&seat_id)?
            {
                continue;
            }
            if (!allow_self && seat_id == actor) || (other_race_only && seat.race == race) {
                continue;
            }
            let id = self
                .ambassador_card(seat)
                .map_or_else(|| format!("seat:{seat_id}"), |card| card.id.clone());
            let label = if gains {
                let cost =
                    self.event_influence_cost(actor, self.instance(card_id)?, Some(&id))?;
                format!(
                    "{}: apply {} influence",
                    self.name(&seat_id),
                    js::number_to_string(cost)
                )
            } else {
                self.name(&seat_id)
            };
            factions.push((id, label));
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
        let card = self.instance(card_id)?;
        let mut options = Vec::with_capacity(targets.len());
        let mut generations = Map::new();
        // Each target needs its own quote, not a fresh scan of every target.
        let mark_quotes = self.mark_development_previews(actor, card)?;
        let tactics = self.participation_tactic_previews(actor, card, None, None, None)?;
        let retrievals = self.discard_retrieval_previews(actor, card)?;
        for id in &targets {
            let target = self.instance(id)?;
            let cost = self.event_influence_cost(actor, card, Some(id))?;
            let mut option = json!({
                "id": id,
                "label": format!(
                    "{}: {} influence",
                    self.def(target)?.name,
                    js::number_to_string(cost)
                ),
            });
            if let Some(quotes) = self.ready_action_control_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("contextualControl".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.event_recovery_choices(actor, card, event, Some(id))?
                && let Some(fields) = option.as_object_mut() {
                    fields.insert("recoveryChoices".to_owned(), Value::Array(quotes));
                }
            if let Some(quotes) = &mark_quotes
                && let Some(fields) = option.as_object_mut()
            {
                let mine = quotes
                    .iter()
                    .filter(|quote| quote.get("targetRef").and_then(Value::as_str) == Some(id))
                    .cloned()
                    .collect();
                fields.insert("markDevelopmentChoices".to_owned(), Value::Array(mine));
            }
            if let Some(quotes) = &retrievals
                && let Some(fields) = option.as_object_mut()
            {
                let mine: Vec<&Value> = quotes
                    .iter()
                    .filter(|quote| quote.get("targetRef").and_then(Value::as_str) == Some(id))
                    .collect();
                fields.insert("retrievalChoices".to_owned(), json!(mine));
            }
            if let Some(quotes) = self.event_retrieval_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("eventRetrieval".to_owned(), Value::Array(quotes));
            }
            if !self.context.offers_only
                && let Some(quotes) = self.shadow_strike_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("shadowStrike".to_owned(), Value::Array(quotes));
            }
            if let Some(quotes) = &tactics
                && let Some(fields) = option.as_object_mut()
            {
                let mine: Vec<&Value> = quotes
                    .iter()
                    .filter(|quote| quote.get("targetRef").and_then(Value::as_str) == Some(id))
                    .collect();
                fields.insert("participationTactics".to_owned(), json!(mine));
            }
            if !self.context.offers_only
                && let Some(quotes) = self.event_development_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("developmentChoices".to_owned(), Value::Array(quotes));
            }
            options.push(option);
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

    // ts: Engine.healingPointBudget
    /// How many points the card's controller can pay to heal; infinite when healing is free.
    pub(crate) fn healing_point_budget(&self, card: &CardInstance, actor: &str, reserve: f64) -> EngineResult<f64> {
        let per = self.healing_influence_cost(card, 1.0)?;
        if per == 0.0 {
            return Ok(f64::INFINITY);
        }
        let spendable = self.payment_spendable(faction(&self.state, &card.controller_seat)?)?;
        let held = if actor == card.controller_seat { reserve } else { 0.0 };
        Ok(((spendable - held) / per).floor().max(0.0))
    }

    // ts: Engine.healingPointsInOps
    pub(crate) fn healing_points_in_ops(&self, card: &CardInstance, ops: &[EffectOp]) -> EngineResult<f64> {
        let mut normal = (card.normal_damage as f64 - self.normal_damage_floor(card)?).max(0.0);
        let mut severe = card.severe_damage as f64;
        let mut total = 0.0;
        for op in ops {
            let value = serde_json::to_value(op)
                .map_err(|error| EngineError::Unrepresentable(format!("an effect op: {error}")))?;
            let set = |key: &str| value.get(key).is_some_and(|v| !v.is_null() && v != &Value::Bool(false));
            match op.op() {
                "removeDamage" if !set("repair") && !set("withoutHealing") => {
                    let amount = value.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
                    let is_normal = value.get("kind").and_then(Value::as_str) == Some("normal");
                    let n = amount.min(if is_normal { normal } else { severe });
                    total += n;
                    if is_normal { normal -= n } else { severe -= n }
                }
                "fullyHealCharacter" => {
                    total += normal + severe;
                    normal = 0.0;
                    severe = 0.0;
                }
                "clearSevereDamage" => {
                    total += severe;
                    severe = 0.0;
                }
                _ => {}
            }
        }
        Ok(total)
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
        choices: &PlayChoices,
    ) -> EngineResult<Option<PlayPrice>> {
        let card = self.must_control_hand(actor, card_id)?;
        let full = self.behavior(card)?;
        if full.as_ref().and_then(|b| b.final_event_copy_kind)
            == Some(crate::model::CoincidenceOrPremonition::Coincidence)
        {
            self.prompt_coincidence(actor, card_id)?;
            return Ok(None);
        }
        let Some(event) = full.as_ref().and_then(|b| b.event.as_ref()) else {
            return rejected("That card is not an event.");
        };
        if !self.round_event_legal(actor, card)? {
            return rejected("That event has no current legal timing opportunity.");
        }
        if self.prepare_response_event(actor, card_id)? {
            return Ok(None);
        }
        let card = self.instance(card_id)?;
        if event.condition_event == Some(crate::model::EventBehaviorConditionEvent::Schism)
            && !self.schism_selection_legal(actor, card.event_treatment_targets.as_deref().unwrap_or(&[]))?
        {
            return rejected("The Schism selection changed.");
        }
        if event.choose_influence == Some(EventBehaviorChooseInfluence::Retributive)
            && !self.retribution_prepared(actor, self.instance(card_id)?)?
        {
            return rejected("The damage targets or selected payment changed.");
        }
        match event.recovery_event {
            Some(crate::model::RecoveryEventKind::Heroic) => {
                if self.prepare_heroic_aid(actor, card_id)? {
                    return Ok(None);
                }
            }
            Some(crate::model::RecoveryEventKind::NotDead) => {
                if self.prepare_not_dead_yet(actor, card_id)? {
                    return Ok(None);
                }
            }
            Some(crate::model::RecoveryEventKind::Triple) => {
                if self.prepare_paid_recovery_event(actor, card_id, crate::model::RecoveryEventKind::Triple)? {
                    return Ok(None);
                }
            }
            Some(crate::model::RecoveryEventKind::Position) => {
                if self.prepare_paid_recovery_event(actor, card_id, crate::model::RecoveryEventKind::Position)? {
                    return Ok(None);
                }
            }
            Some(crate::model::RecoveryEventKind::Ideals)
                if self.prepare_return_to_ideals(actor, card_id)? => {
                    return Ok(None);
                }
            Some(crate::model::RecoveryEventKind::Ideals) | None => {}
        }
        if let Some(kind) = event.tactical_event
            && self.prepare_tactical_event(actor, card_id, kind)?
        {
            return Ok(None);
        }
        if event.combat_search_policy == Some(crate::model::CombatSearchPolicy::ShotDark)
            && !self.instance(card_id)?.combat_search_plan.as_ref().and_then(|plan| plan.shot.as_ref()).is_some_and(|shot| set(shot.paid))
        {
            self.combat_search_shot_costs(actor, card_id)?;
        }
        if let Some(kind) = event.entry_policy_event
            && self.prepare_entry_policy_event(actor, card_id, kind)?
        {
            return Ok(None);
        }
        if let Some(kind) = event.faction_event
            && self.prepare_faction_event(actor, card_id, kind, target_id)?
        {
            return Ok(None);
        }
        if let Some(tactic) = event.participant_tactic
            && self.prepare_participant_tactic(actor, card_id, tactic)?
        {
            return Ok(None);
        }
        let popular_war = full.as_ref().is_some_and(|behavior| behavior.id == "event.war-by-popular-decree")
            && event.political_intervention == Some(crate::model::EventBehaviorPoliticalIntervention::PopularWar);
        if popular_war || (event.political_intervention == Some(crate::model::EventBehaviorPoliticalIntervention::Truce)
            && full.as_ref().is_some_and(|behavior| behavior.id == "event.truce"))
        {
            if self.prepare_political_pair(actor, card_id, popular_war)? {
                return Ok(None);
            }
        } else {
            guard(
                event.political_intervention.is_some()
                    && !full.as_ref().is_some_and(|behavior| {
                        matches!(behavior.id.as_str(), "event.fray-at-the-edges" | "event.armistice")
                    }),
                "preparePoliticalEvent",
            )?;
        }
        if let Some(kind) = event.assembly {
            let kind = serde_json::to_value(kind).map_err(|_| EngineError::Invariant("an assembly kind"))?;
            if self.prepare_assembly(actor, card_id, kind.as_str().unwrap_or_default())? {
                return Ok(None);
            }
        }
        match event.entry_economy {
            Some(kind @ (crate::model::EventBehaviorEntryEconomy::Business | crate::model::EventBehaviorEntryEconomy::Visitor | crate::model::EventBehaviorEntryEconomy::Soul)) => {
                if self.prepare_business_entry(actor, card_id, kind == crate::model::EventBehaviorEntryEconomy::Visitor)? {
                    return Ok(None);
                }
            }
            Some(crate::model::EventBehaviorEntryEconomy::Good | crate::model::EventBehaviorEntryEconomy::Liberating) => {}
            None => {}
        }
        if set(event.chrysalis) && self.prepare_chrysalis(actor, card_id)? {
            return Ok(None);
        }
        if event.casualty_treatment.is_some() && self.prepare_casualty(actor, card_id, target_id)? {
            return Ok(None);
        }
        if set(event.reorder_conflicts) {
            match self.instance(card_id)?.event_conflict_order.clone() {
                None => {
                    let original = self.reorderable_conflicts();
                    self.prompt_conflict_order(actor, card_id, Vec::new(), original)?;
                    return Ok(None);
                }
                Some(order) => self.validate_conflict_order(&order)?,
            }
        }
        let card = self.instance(card_id)?;
        if let Some(trait_name) = event.rotation_inspection_trait.as_deref().filter(|name| !name.is_empty()) {
            let candidates = self.inspection_rotation_candidates(actor, trait_name)?;
            let Some(costs) = card.inspection_rotation_costs.as_ref() else {
                let mut entries = Map::new();
                let mut options = Vec::new();
                for candidate in candidates {
                    entries.insert(candidate.id.clone(), json!(candidate.entry_generation));
                    options.push(json!({"id":candidate.id,"label":self.def(candidate)?.name}));
                }
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("inspection-rotation-costs"));
                resume.insert("sourceId".to_owned(), json!(card_id));
                resume.insert("generation".to_owned(), json!(card.entry_generation));
                resume.insert("entries".to_owned(), Value::Object(entries));
                let prompt = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose any number of Seeresses to rotate, or submit no selections.",
                    "publicPrompt":format!("{} is choosing rotation costs.",self.name(actor)),
                    "options":options,"min":0,"max":options.len()
                }),resume)?;
                self.prompt(prompt);
                return Ok(None);
            };
            let mut cost = self.event_influence_cost(actor, card, None)?;
            for selection in costs {
                let candidate = candidates.iter().find(|candidate|
                    candidate.id == selection.id && candidate.entry_generation == selection.generation
                ).ok_or_else(|| EngineError::Rejected("A selected rotation cost changed.".to_owned()))?;
                cost += self.host_rotate_influence_cost(candidate)?;
            }
            if self.payment_spendable(faction(&self.state, actor)?)? < cost {
                return rejected("The event and rotation costs are unaffordable.");
            }
        }
        if event.selection.is_some() && choices.selection.is_none() {
            return rejected("Complete the event's selections first.");
        }
        let selection_cost = match &choices.selection {
            Some(plan) => self.validate_event_selection(actor, self.must_control_hand(actor, card_id)?, plan)?,
            None => 0.0,
        };
        if event.selection == Some(crate::model::EventBehaviorSelection::CoordinatedFire)
            && let Some(plan) = choices.selection.as_ref().filter(|plan| plan.get("coordinatedTarget").is_none())
        {
            self.prompt_coordinated_target(actor, card_id, plan)?;
            return Ok(None);
        }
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
        if let Some(target) = target
            && event_removes_repair_damage(&event.ops)
            && self.fleet_repair_blocked(target)?
        {
            return rejected("That fleet cannot be repaired.");
        }
        if !self.identity_allows(&definition, None)? {
            return rejected("That event identity cannot be played again.");
        }
        if let Some(kind) = event.conflict_modifier {
            let Some(conflict) = target_id
                .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
            else {
                return rejected("Choose a legal conflict for this event.");
            };
            if !self.modifier_target_legal(actor, kind, conflict)? {
                return rejected("Choose a legal conflict for this event.");
            }
        }
        if set(event.require_war_or_shadow_military) {
            let mut legal = false;
            for conflict in &self.state.conflicts {
                if Some(conflict.id.as_str()) == target_id && super::events::eyes_conflict_legal(conflict)? {
                    legal = true;
                }
            }
            if !legal {
                return rejected("Choose a war or Shadow-required Military conflict.");
            }
        }
        if let Some(up_to) = event.select_own_fleets_up_to
            && self.instance(card_id)?.event_treatment_targets.is_none()
        {
            self.prompt_null_field_fleets(actor, card_id, whole(up_to.0, "selectOwnFleetsUpTo")?)?;
            return Ok(None);
        }
        if set(event.after_attack_participation) {
            let choices = self.after_attack_choices(actor, target_id)?;
            let source = self.instance(card_id)?;
            let Some(selected) = source.selected_participation.clone() else {
                if choices.is_empty() {
                    return rejected("No eligible attack remains.");
                }
                let mut options = Vec::new();
                for (id, choice) in &choices {
                    let history = self
                        .state
                        .attack_history
                        .iter()
                        .flatten()
                        .find(|h| h.id == choice.history_id)
                        .ok_or_else(|| EngineError::Invariant("after-attack choice without its attack"))?;
                    let conflict_id = history.conflict_id.clone().unwrap_or_default();
                    let initiator = self
                        .state
                        .conflicts
                        .iter()
                        .find(|c| c.id == conflict_id)
                        .map(|c| c.initiator_seat.clone())
                        .ok_or_else(|| EngineError::Invariant("after-attack choice without its conflict"))?;
                    let role = if choice.role == SupportOrOppose::Support { "support" } else { "oppose" };
                    let ability = history.source_ability.map_or("", super::participation::ability_text);
                    options.push(json!({
                        "id": id,
                        "label": format!("{role} {conflict_id} of {} using {ability}", self.name(&initiator)),
                    }));
                }
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("after-attack-role"));
                resume.insert("sourceId".to_owned(), json!(card_id));
                resume.insert("generation".to_owned(), json!(source.entry_generation));
                if let Some(target_id) = target_id {
                    resume.insert("targetId".to_owned(), json!(target_id));
                    if let Some(target) = self.state.instances.get(target_id) {
                        resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
                    }
                }
                let resume = Value::Object(resume);
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                        "prompt": "Choose the attacked conflict and whether to support or oppose it.",
                        "publicPrompt": format!("{} is choosing a new participation role.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(resume)?,
                )?;
                self.prompt(choice);
                return Ok(None);
            };
            if !choices.iter().any(|(_, c)| {
                c.history_id == selected.history_id && c.role == selected.role && c.side_seat == selected.side_seat
            }) {
                return rejected("That new participation is no longer legal.");
            }
        }
        if let Some(kind) = event.combat_history
            && self.prompt_combat_history(actor, card_id, kind, target_id)?
        {
            return Ok(None);
        }
        if set(event.ambassador_attack_rebuke) && self.prompt_rebuke_attack(actor, card_id, target_id)? {
            return Ok(None);
        }
        let card = self.instance(card_id)?;
        let influence = self.event_influence_cost(actor, card, target_id)?;
        let reversal = is_reversal(event);
        if reversal
            && !self
                .eligible_reversible_plays(actor)?
                .iter()
                .any(|play| Some(play.id.as_str()) == target_id)
        {
            return rejected("That event play cannot be reversed.");
        }
        if set(event.pick_tension_destination_race)
            && !js::truthy_str(choices.destination_race.as_deref())
            && let Some(target) = target_id
        {
            let from_race = faction(&self.state, &self.target_seat(&[target], actor))?.race.clone();
            let mut races: Vec<String> = Vec::new();
            for seat in &self.state.factions {
                if seat.race != from_race && !races.contains(&seat.race) {
                    races.push(seat.race.clone());
                }
            }
            match races.as_slice() {
                [] => return rejected("There is no legal destination race."),
                [race] => {
                    let again = PlayChoices {
                        signed_amount: choices.signed_amount,
                        destination_race: Some(race.clone()),
                        ..PlayChoices::default()
                    };
                    self.finish_play_with(actor, card_id, target_id, &again)?;
                    return Ok(None);
                }
                _ => {}
            }
            let options: Vec<Value> = races.iter().map(|race| json!({"id": format!("race:{race}"), "label": race})).collect();
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "tension-destination", "optional": false, "visibility": "public",
                    "prompt": "Choose the race that tension is directed toward.",
                    "publicPrompt": format!("{} is choosing a tension destination.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({"flow": "tension-destination", "instanceId": card_id, "targetId": target}))?,
            )?;
            self.prompt(choice);
            return Ok(None);
        }
        if set(event.signed_delta) && choices.signed_amount.is_none() {
            self.prompt_event_signed_amount(actor, card_id, event, target_id, choices.destination_race.as_deref())?;
            return Ok(None);
        }
        if !self.event_play_legal(actor, card)? {
            return rejected("That event's requirements are not met.");
        }
        if let Some(control) = event.conflict_control {
            let Some(conflict) = target_id.and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
            else { return rejected("That conflict changed."); };
            if !self.ordinary_conflict_control_target_legal(actor, control, conflict)? {
                return rejected("That conflict changed.");
            }
            if control == crate::model::EventBehaviorConflictControl::RetargetFaction {
                let conflict_id = conflict.id.clone();
                if self.prepare_event_conflict_retarget(actor, card_id, &conflict_id)? {
                    return Ok(None);
                }
            }
        }
        if set(event.choose_species)
            && !self
                .non_aligned_species()
                .iter()
                .any(|name| target_id == Some(format!("species:{name}").as_str()))
        {
            return rejected("Choose a Non-Aligned species.");
        }
        if set(event.pushed_to_war) {
            let legal = match target_id {
                Some(id) => self.pushed_war_legal(actor, &self.target_seat(&[id], actor))?,
                None => false,
            };
            if !legal {
                return rejected("Choose a faction meeting the directed tension requirement.");
            }
        }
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
            let legal = match target_id.and_then(|id| self.state.instances.get(id)) {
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
        if set(event.ambassador_destiny_conversion) {
            let seat = faction(&self.state, actor)?;
            let Some(target) = self.ambassador_card(seat).filter(|target| self.in_play(target)) else {
                return rejected("There is no ambassador.");
            };
            // ts: `targetId = target.id`; every caller with an amount already names the ambassador.
            if choices.conversion_amount.is_some() && target_id != Some(target.id.as_str()) {
                return Err(EngineError::Invariant("an ambassador conversion for another target"));
            }
            let cap = self.mark_total(target, MarkName::Destiny)?.min(2.0);
            match (choices.conversion_amount, choices.conversion_to) {
                (None, _) => {
                    let mut options = vec![json!({"id": "0:shadow", "label": "Convert no marks"})];
                    for to in [MarkName::Shadow, MarkName::Vorlon] {
                        if self.mark_compatible(seat, to)? && self.mark_gain_allowed(target, to)? {
                            let name = wire(to)?;
                            let mut amount = 1.0;
                            while amount <= cap {
                                options.push(json!({
                                    "id": format!("{amount}:{name}"),
                                    "label": format!("Convert {amount} Destiny to {name}"),
                                }));
                                amount += 1.0;
                            }
                        }
                    }
                    let resume = json!({
                        "flow": "event-ambassador-conversion", "instanceId": card_id, "targetId": target.id,
                        "sourceGeneration": self.instance(card_id)?.entry_generation, "targetGeneration": target.entry_generation,
                    });
                    let choice = self.choice(
                        json!({
                            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                            "prompt": "Choose how many marks to convert and their type.",
                            "publicPrompt": format!("{} is choosing an ambassador conversion.", self.name(actor)),
                            "options": options, "min": 1, "max": 1,
                        }),
                        literal(resume)?,
                    )?;
                    self.prompt(choice);
                    return Ok(None);
                }
                (Some(amount), to) => {
                    let legal = match to {
                        Some(to @ (MarkName::Shadow | MarkName::Vorlon)) => {
                            amount.fract() == 0.0
                                && (0.0..=cap).contains(&amount)
                                && (amount <= 0.0
                                    || self.mark_compatible(seat, to)? && self.mark_gain_allowed(target, to)?)
                        }
                        _ => false,
                    };
                    if !legal {
                        return rejected("That conversion is not legal.");
                    }
                }
            }
        }
        if set(event.choose_doom_destiny_conversion) {
            match choices.conversion_to {
                None => {
                    let target = target_id
                        .and_then(|id| self.state.instances.get(id))
                        .ok_or(EngineError::Invariant("a mark conversion without its target"))?;
                    let resume = json!({
                        "flow": "event-mark-conversion", "instanceId": card_id, "targetId": target.id,
                        "sourceGeneration": self.instance(card_id)?.entry_generation, "targetGeneration": target.entry_generation,
                    });
                    let choice = self.choice(
                        json!({
                            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                            "prompt": "Choose one mark to convert.",
                            "publicPrompt": format!("{} is choosing a mark conversion.", self.name(actor)),
                            "options": [
                                {"id": "destiny", "label": "Convert one Doom to Destiny"},
                                {"id": "doom", "label": "Convert one Destiny to Doom"},
                            ],
                            "min": 1, "max": 1,
                        }),
                        literal(resume)?,
                    )?;
                    self.prompt(choice);
                    return Ok(None);
                }
                Some(MarkName::Doom | MarkName::Destiny) => {}
                Some(_) => return rejected("Choose Doom or Destiny."),
            }
        }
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
        if event.ops.iter().any(|op| op.op() == "banParticipationAbilityNextAction")
            && !self.state.conflicts.iter().any(|c| {
                Some(c.id.as_str()) == target_id
                    && c.status == ConflictStateStatus::Initiated
                    && event.conflict_type.as_deref() == Some(c.r#type.as_str())
            })
        {
            return rejected("That ability-ban conflict is no longer legal.");
        }
        if set(event.choose_participant_role) {
            let legal = self.state.conflicts.iter().any(|conflict| {
                Some(conflict.id.as_str()) == target_id
                    && conflict.status == ConflictStateStatus::Initiated
                    && event.conflict_type.as_deref() == Some(conflict.r#type.as_str())
            });
            if choices.participant_role.is_none() {
                if !legal {
                    return rejected("Choose an active conflict of the required type.");
                }
                self.prompt_event_participant_role(actor, card_id, target_id.unwrap_or_default())?;
                return Ok(None);
            }
            if !legal {
                return rejected("That conflict is no longer a legal target.");
            }
        }
        match event.participation_event {
            Some(EventBehaviorParticipationEvent::Vip) => {
                let mut legal = false;
                for conflict in &self.state.conflicts {
                    legal = legal || Some(conflict.id.as_str()) == target_id && self.vip_conflict_legal(conflict)?;
                }
                if !legal {
                    return rejected("Choose an unrestricted opposable conflict with at least three VIP supporters.");
                }
            }
            Some(EventBehaviorParticipationEvent::SacrificePlay) => {
                let target = target_id
                    .and_then(|id| self.state.instances.get(id))
                    .ok_or(EngineError::Invariant("a sacrifice play without its target"))?;
                let conflicts = self.sacrifice_conflicts(target);
                let Some(selected) = choices.selected_conflict_id.as_deref() else {
                    let mut options = Vec::with_capacity(conflicts.len());
                    for id in &conflicts {
                        let label = self.conflict_title(self.conflict(id)?, actor)?;
                        options.push(json!({"id": id, "label": label}));
                    }
                    let resume = json!({
                        "flow": "event-target-conflict", "instanceId": card_id,
                        "sourceGeneration": self.instance(card_id)?.entry_generation,
                        "targetId": target.id, "targetGeneration": target.entry_generation,
                    });
                    let choice = self.choice(
                        json!({
                            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                            "prompt": "Choose the fleet's conflict.",
                            "publicPrompt": format!("{} is choosing a conflict.", self.name(actor)),
                            "options": options, "min": 1, "max": 1,
                        }),
                        literal(resume)?,
                    )?;
                    self.prompt(choice);
                    return Ok(None);
                };
                if !conflicts.iter().any(|id| id == selected) {
                    return rejected("That leader no longer participates in the selected conflict.");
                }
            }
            _ => {}
        }
        if let Some(mark) = event.purge_mark_cost {
            // The answer to another cost prompt does not carry the mark source.
            guard(
                event.conflict_strength.is_some() || event_rotates(event),
                "finishPlay: a mark cost beside another choice",
            )?;
            if self.prompt_event_mark_cost(actor, card_id, event, mark, target_id, choices)? {
                return Ok(None);
            }
        }
        let target = target_id.and_then(|id| self.state.instances.get(id));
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
        if set(event.require_faction_enhancement)
            || event
                .target_turn_gain_cost
                .is_some_and(|m| js::truthy_number(m.0))
        {
            let named = match target {
                Some(card) => Some(card),
                None => {
                    let seat = target_id
                        .map(|id| self.target_seat(&[id], actor))
                        .unwrap_or_else(|| self.target_seat(&[], actor));
                    self.ambassador_card(faction(&self.state, &seat)?)
                }
            };
            let legal = match named {
                Some(card) if target_id.is_some() => {
                    self.event_additional_target_legal(actor, event, card, None)?
                }
                _ => false,
            };
            if !legal {
                return rejected("Choose a legal player for this event.");
            }
        }
        if event.target == EventBehaviorTarget::Character && !listed(self, "character")? {
            return rejected("Choose an in-play character.");
        }
        if set(event.require_supporting_location_conflict) {
            let chosen = target_id.and_then(|id| self.state.instances.get(id));
            if !match chosen {
                Some(target) => self.supports_location_conflict(target)?,
                None => false,
            } {
                return rejected("Choose a legal target.");
            }
        }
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
            let named = target_id.ok_or(EngineError::Unsupported("finishPlay: no faction"))?;
            if set(event.call_for_help)
                && self.unique_fewest_inner_circle_seat()? != Some(self.target_seat(&[named], actor).as_str())
            {
                return rejected("That player does not have the single fewest Inner Circle characters.");
            }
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
        if event_rotates(event)
            && !self.play_rotation_cost(actor, card_id, event, target_id, choices)?
        {
            return Ok(None);
        }
        if let Some(kind) = event.racial_choice
            && !self.racial_choice_stage(actor, card_id, kind, target_id)?
        {
            return Ok(None);
        }
        let policy = event.ops.iter().find_map(|op| {
            if let EffectOp::Object84(policy) = op { Some(policy.kind) } else { None }
        });
        if let Some(kind) = policy
            && !self.participation_policy_stage(actor, card_id, target_id, choices, kind)?
        {
            return Ok(None);
        }
        if set(event.require_conflict_target_character)
            && !self.conflict_target_character_stage(actor, card_id, target_id, choices)?
        {
            return Ok(None);
        }
        if set(event.sortie) && self.prompt_sortie_conflict(actor, card_id, target_id)? {
            return Ok(None);
        }
        let variable = choices.variable_amount;
        if event.choose_influence.is_some_and(|mode| wire(mode).is_ok_and(|mode| mode == "per-player-inspection"))
            && variable.is_none()
        {
            self.prompt_inspection_payment(actor, card_id, Vec::new())?;
            return Ok(None);
        }
        if event.choose_influence.is_some() && variable.is_none() {
            let rotation = choices.rotation_cost_id.as_deref();
            self.prompt_event_chosen_influence(
                actor, card_id, event, target_id, influence, rotation,
            )?;
            return Ok(None);
        }
        if event.choose_influence == Some(EventBehaviorChooseInfluence::FirstOne) {
            self.combat_search_prepare_first_one(actor, card_id, variable.unwrap_or_default())?;
        }
        if let Some(mode) = event.choose_influence {
            self.chosen_influence_checks(
                actor,
                card_id,
                mode,
                variable.unwrap_or_default(),
                influence,
                choices.rotation_cost_id.as_deref(),
            )?;
        }
        let solo;
        let choices = if set(event.solo_flight) {
            let Some(strength) = self.solo_flight_choice(actor, card_id, target_id, choices)? else {
                return Ok(None);
            };
            solo = PlayChoices { strength: Some(strength), ..choices.clone() };
            &solo
        } else {
            choices
        };
        let strength = match event.conflict_strength.as_ref() {
            Some(spec) => {
                let Some(strength) =
                    self.play_strength_side(actor, card_id, event, spec, target_id, choices)?
                else {
                    return Ok(None);
                };
                Some(strength)
            }
            None => None,
        };
        if event.variable_influence.is_some() {
            let definition = self.def(self.instance(card_id)?)?.into_owned();
            self.instance_mut(card_id)?.event_definition_snapshot = Some(Box::new(definition));
        }
        let card = self.instance(card_id)?;
        // Not Meant to Be keeps only its orange-bubble payment.
        let mut effect_text = if reversal {
            influence
        } else {
            self.event_effect_text_cost(card, target_id, actor)?
        };
        let printed = influence - effect_text;
        let mut influence = influence;
        effect_text += selection_cost;
        influence += selection_cost;
        if event.choose_influence.is_some()
            && event.choose_influence != Some(EventBehaviorChooseInfluence::RestoreServices)
        {
            let paid = variable.unwrap_or_default();
            effect_text += paid;
            influence += paid;
        }
        if let Some(spec) = event.variable_influence.as_ref() {
            let target = target_id.and_then(|id| self.state.instances.get(id));
            let legal = match target {
                Some(target) => self.variable_target_legal(actor, spec, target)?,
                None => false,
            };
            let Some(target) = target.filter(|_| legal) else {
                return rejected("Choose a legal target.");
            };
            let discount = self.variable_event_discount(actor, target)?;
            let (maximum, step) = (self.variable_max(actor, spec, target, discount)?, variable_step(spec));
            let Some(amount) = variable else {
                let (source, target) = (card.clone(), target.clone());
                self.prompt_variable_influence(actor, &source, &target, event, (step, maximum, discount))?;
                return Ok(None);
            };
            if amount.fract() != 0.0 || amount < 0.0 || amount % step != 0.0 || amount > maximum {
                return rejected("That influence amount cannot be applied.");
            }
            effect_text = js::max(0.0, amount - discount);
            influence += effect_text;
        }
        Ok(Some(PlayPrice {
            influence,
            effect_text,
            printed,
            strength,
        }))
    }

    // ts: Engine.promptVariableInfluence, for an event
    fn prompt_variable_influence(
        &mut self,
        actor: &str,
        source: &CardInstance,
        target: &CardInstance,
        event: &EventBehavior,
        (step, maximum, discount): (f64, f64, f64),
    ) -> EngineResult<()> {
        let resume = json!({
            "flow": "variable-influence", "mode": "event",
            "instanceId": source.id, "sourceGeneration": source.entry_generation,
            "targetId": target.id, "targetGeneration": target.entry_generation,
        });
        let quotes = self.event_recovery_choices(actor, source, event, Some(&target.id))?;
        let count = whole((maximum / step).floor(), "a variable payment count")?;
        let mut options = Vec::new();
        for index in 0..=count {
            let paid = index as f64 * step;
            let amount = js::number_to_string(paid);
            let price = js::number_to_string(js::max(0.0, paid - discount));
            let label = if discount != 0.0 {
                format!("Apply {price} influence (effect cost {amount})")
            } else {
                format!("Apply {price} influence")
            };
            let mut option = json!({"id": amount, "label": label});
            if let Some(quotes) = quotes.as_ref()
                && let Some(fields) = option.as_object_mut() {
                    fields.insert("recoveryChoices".to_owned(), Value::Array(quotes.iter()
                    .filter(|quote| quote.get("paymentAmount").and_then(Value::as_f64) == Some(paid))
                    .cloned()
                    .collect()));
                }
            options.push(option);
        }
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose influence to apply.",
            "publicPrompt": format!("{} is choosing an influence payment.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let pending = self.choice(partial, literal(resume)?)?;
        self.prompt(pending);
        Ok(())
    }

    pub(super) fn finish_variable_influence(
        &mut self,
        actor: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        if pending.resume.get("mode").and_then(Value::as_str) != Some("event") {
            return Err(EngineError::Unsupported("variable-influence mode"));
        }
        let entry = |id_field: &str, generation_field: &str| {
            let id = pending.resume.get(id_field).and_then(Value::as_str)?;
            let generation = pending.resume.get(generation_field).and_then(Value::as_i64)?;
            self.state.instances.get(id).filter(|card| card.entry_generation == generation)
        };
        let (Some(source), Some(target)) = (
            entry("instanceId", "sourceGeneration"), entry("targetId", "targetGeneration"),
        ) else {
            return rejected("That payment's source or target has left play.");
        };
        let Ok(amount) = option.parse::<f64>() else {
            return rejected("Choose an influence amount.");
        };
        if !amount.is_finite() || amount.fract() != 0.0 || amount < 0.0 {
            return rejected("Choose an influence amount.");
        }
        let source_id = source.id.clone();
        let target_id = target.id.clone();
        self.finish_play_with(actor, &source_id, Some(&target_id), &PlayChoices {
            variable_amount: Some(amount), ..PlayChoices::default()
        })
    }

    /// The rotation cost of `finishPlay`: `false` after asking for it.
    fn play_rotation_cost(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<bool> {
        if js::truthy_str(event.rotate_ambassador_and_trait.as_deref()) {
            let ambassador = faction(&self.state, actor)?
                .ambassador_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            let ready = match ambassador {
                Some(ambassador) => self.search_cost_character_ready(actor, ambassador)?,
                None => false,
            };
            if !ready {
                return rejected("Your ambassador must be ready to rotate.");
            }
        }
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let mut candidates = Vec::new();
        for entry in self.event_rotation_candidates(actor, event)? {
            if event.damage_event.is_some()
                && !self.damage_event_pair_legal(event, target, entry)?
            {
                continue;
            }
            if set(event.rotation_source_different_from_target)
                && Some(entry.id.as_str()) == target_id
            {
                continue;
            }
            if event.rotation_target_comparison.is_some() && !match target {
                Some(target) => self.rotation_comparison_legal(event, entry, target)?,
                None => false,
            } {
                continue;
            }
            candidates.push(entry);
        }
        if let Some(chosen) = choices
            .rotation_cost_id
            .as_deref()
            .filter(|id| !id.is_empty())
        {
            if !candidates.iter().any(|entry| entry.id == chosen) {
                return rejected("That character cannot pay the rotation cost.");
            }
            return Ok(true);
        }
        if candidates.is_empty() {
            return rejected("A separate ready character with the required trait must rotate.");
        }
        let tactics = self.participation_tactic_previews(
            actor,
            self.instance(card_id)?,
            target_id.filter(|id| !id.is_empty()),
            None,
            None,
        )?;
        let mut options = Vec::with_capacity(candidates.len());
        let mut generations = Map::new();
        for entry in &candidates {
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(entry.id));
            if let Some(quotes) = &tactics {
                let mine: Vec<&Value> = quotes
                    .iter()
                    .filter(|quote| quote.get("rotationRef").and_then(Value::as_str) == Some(entry.id.as_str()))
                    .collect();
                option.insert("participationTactics".to_owned(), json!(mine));
            }
            option.insert("label".to_owned(), json!(self.def(entry)?.name));
            options.push(Value::Object(option));
            generations.insert(entry.id.clone(), Value::from(entry.entry_generation));
        }
        let sacrifice = event.damage_event;
        let selection_only = set(event.rotation_selection_only);
        let prompt = match sacrifice {
            Some(EventBehaviorDamageEvent::KillThemAll) => {
                "Choose a fleet to discard with all of its leaders."
            }
            Some(EventBehaviorDamageEvent::ChosenOnes) => "Choose a loyal teep to neutralize.",
            _ if selection_only => "Choose a teep whose current Psi determines the effect.",
            _ => "Choose a card to rotate for this event.",
        };
        let choosing = if sacrifice.is_some() {
            "a sacrifice."
        } else if selection_only {
            "a source teep."
        } else {
            "a card to rotate."
        };
        let public = format!("{} is choosing {choosing}", self.name(actor));
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("event-rotation-cost"));
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert(
            "sourceGeneration".to_owned(),
            Value::from(self.instance(card_id)?.entry_generation),
        );
        resume.insert(
            "targetId".to_owned(),
            Value::from(target_id.unwrap_or_default()),
        );
        if let Some(target) = target_id
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id))
        {
            resume.insert(
                "targetGeneration".to_owned(),
                Value::from(target.entry_generation),
            );
        }
        resume.insert("rotationGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(false)
    }

    /// The Intrigue of the character Hire Raiders rotates.
    fn rotation_intrigue(&self, rotation_cost_id: Option<&str>) -> EngineResult<f64> {
        let card = self.instance(
            rotation_cost_id.ok_or(EngineError::Invariant("Hire Raiders without a character"))?,
        )?;
        let definition = self.def(card)?;
        self.reader()
            .current_ability(card, &definition, AbilityName::Intrigue)
    }

    // ts: Engine.combatSearchPrepareFirstOne
    fn combat_search_prepare_first_one(&mut self, actor: &str, card_id: &str, amount: f64) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        // ts: Engine.combatSearchFirstOneReady
        if !(self.state.shadow_war
            && self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0)
        {
            return rejected("First One Involvement requires the Shadow War and no elder marks.");
        }
        let generation = self.instance(card_id)?.entry_generation;
        let count = whole(amount, "First One Involvement allocations")?;
        let mut rows: Vec<Value> = Vec::new();
        for n in 0..count {
            let options = self.combat_search_first_one_options(actor, card_id)?;
            if options.is_empty() {
                return rejected("No legal allocation remains.");
            }
            let keys: Vec<Value> = options.iter().map(|(id, generation, kind, _)| json!([id, generation, kind])).collect();
            let labels = options.iter().enumerate().map(|(index, (.., label))| json!({"id": index.to_string(), "label": label})).collect();
            let parts = vec![json!(generation), json!(count), json!(n), Value::Array(rows.clone()), Value::Array(keys)];
            let key = self.continuity_rule_decision(actor, card_id, "combat-first-one", parts, labels, false)?;
            // ts: `options[Number(key)]`
            let Some((id, row_generation, kind, _)) = key.as_deref().and_then(|key| key.parse::<usize>().ok()).and_then(|index| options.get(index)) else {
                return rejected("Choose a legal allocation.");
            };
            let kind = json!(kind);
            match rows.iter_mut().find(|row| row["id"] == json!(id) && row["kind"] == kind && row["generation"] == json!(row_generation)) {
                Some(row) => row["amount"] = json!(row["amount"].as_i64().unwrap_or_default() + 1),
                None => rows.push(json!({"id": id, "generation": row_generation, "kind": kind, "amount": 1})),
            }
        }
        let mut targets = Vec::new();
        for row in &rows {
            let id = if row["kind"] == "fleet" {
                row["id"].as_str().map(str::to_owned)
            } else {
                self.state.conflicts.iter().find(|conflict| row["id"] == json!(conflict.id)).and_then(|conflict| conflict.card_instance_id.clone())
            };
            if let Some(id) = id {
                targets.push(json!({"id": id, "generation": self.instance(&id)?.entry_generation}));
            }
        }
        let plan = literal(json!({"generation": generation, "amount": count, "allocations": rows}))?;
        let targets = literal(Value::Array(targets))?;
        let source = self.instance_mut(card_id)?;
        source.combat_search_plan = Some(plan);
        source.event_treatment_targets = Some(targets);
        Ok(())
    }

    // ts: Engine.combatSearchShotCosts
    fn combat_search_shot_costs(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let source = self.instance(card_id)?;
        let plan = source.tactical_event_choice.as_ref().map(|choice| choice.plan.clone());
        let attacker = plan.as_ref().and_then(|plan| self.state.instances.get(&plan.attacker_id));
        let unit = self.required_purge(actor, 1.0)?;
        let (Some(plan), Some(attacker)) = (plan, attacker) else {
            return rejected("The attacker must be ready and possess a purgeable Conspiracy Mark.");
        };
        if plan.attacker_generation != attacker.entry_generation
            || attacker.rotated
            || self.purge_mark_blocked(MarkName::Conspiracy)?
            || self.simple_purgeable_total(attacker, MarkName::Conspiracy)? < unit
        {
            return rejected("The attacker must be ready and possess a purgeable Conspiracy Mark.");
        }
        let mut costs = vec![crate::model::IdGenerationAmount {
            id: attacker.id.clone(),
            generation: attacker.entry_generation,
            amount: whole(unit, "a Conspiracy purge")?,
        }];
        let mut held = 0.0;
        for holder in self.purge_payment_holders(actor, MarkName::Conspiracy)? {
            held += self.simple_purgeable_total(holder, MarkName::Conspiracy)?;
        }
        let maximum = ((held - unit) / unit).floor();
        let plan_value = serde_json::to_value(&plan)
            .map_err(|error| EngineError::Unrepresentable(format!("a Shot in the Dark plan: {error}")))?;
        let mut options = vec![json!({"id": "0", "label": "Purge one mark; triple damage"})];
        let mut index = 0.0;
        while index < maximum - 1.0 {
            options.push(json!({
                "id": js::number_to_string(index + 2.0),
                "label": format!("Purge {} marks total; fivefold damage", js::number_to_string(index + 3.0)),
            }));
            index += 1.0;
        }
        let parts = vec![plan_value.clone(), json!(self.state.turn)];
        let count = self.continuity_rule_decision(actor, card_id, "combat-shot-extra", parts, options, false)?;
        // ts: `Number(count)`; undefined is NaN
        let extra = count.as_deref().and_then(|count| count.parse::<f64>().ok()).unwrap_or(f64::NAN);
        if extra.fract() != 0.0 || !extra.is_finite() || extra < 0.0 || extra == 1.0 || extra > maximum {
            return rejected("Choose zero or at least two additional Conspiracy Marks.");
        }
        let extra_count = whole(extra * unit, "extra Conspiracy purges")?;
        for n in 0..extra_count {
            let mut holders = Vec::new();
            for card in self.purge_payment_holders(actor, MarkName::Conspiracy)? {
                let claimed: i64 = costs
                    .iter()
                    .filter(|row| row.id == card.id && row.generation == card.entry_generation)
                    .map(|row| row.amount)
                    .sum();
                if self.simple_purgeable_total(card, MarkName::Conspiracy)? > claimed as f64 {
                    holders.push((card.id.clone(), card.entry_generation, self.def(card)?.name.clone()));
                }
            }
            let options = holders
                .iter()
                .map(|(id, _, name)| json!({"id": id, "label": format!("Purge from {name}")}))
                .collect();
            let costs_value = serde_json::to_value(&costs)
                .map_err(|error| EngineError::Unrepresentable(format!("Shot in the Dark costs: {error}")))?;
            let parts = vec![plan_value.clone(), json!(js::JsNumber(extra)), json!(n), costs_value];
            let id = self.continuity_rule_decision(actor, card_id, "combat-shot-mark", parts, options, false)?;
            let Some((holder, generation, _)) = holders.iter().find(|(holder, ..)| Some(holder) == id.as_ref()) else {
                return rejected("Choose a current purgeable mark.");
            };
            match costs.iter_mut().find(|row| &row.id == holder) {
                Some(row) => row.amount += 1,
                None => costs.push(crate::model::IdGenerationAmount { id: holder.clone(), generation: *generation, amount: 1 }),
            }
        }
        let attacker_target = literal(json!([{"id": plan.attacker_id, "generation": plan.attacker_generation}]))?;
        let source = self.instance_mut(card_id)?;
        source.combat_search_plan = Some(Box::new(crate::model::CardInstanceCombatSearchPlan {
            generation: source.entry_generation,
            amount: None,
            allocations: None,
            shot: Some(crate::model::CardInstanceCombatSearchPlanShot {
                costs,
                purged: whole(unit * (1.0 + extra), "Conspiracy purged")?,
                extra_paid: Some(extra > 0.0),
                paid: None,
            }),
        }));
        source.event_treatment_targets = Some(attacker_target);
        let mut copy = self.clone();
        copy.combat_search_commit_costs(card_id)?;
        let candidate = copy.instance(card_id)?;
        let plans = copy.tactical_event_plans(actor, candidate, crate::model::TacticalEventKind::ShotDark, true)?;
        let mut legal = false;
        for candidate in plans {
            if serde_json::to_string(&candidate).ok() == serde_json::to_string(&plan).ok() {
                legal = true;
                break;
            }
        }
        if !legal {
            return rejected("Purging those marks would make the normal attack illegal.");
        }
        Ok(())
    }

    // ts: Engine.combatSearchCommitCosts
    pub(crate) fn combat_search_commit_costs(&mut self, card_id: &str) -> EngineResult<()> {
        let source = self.instance(card_id)?;
        let Some(plan) = source.combat_search_plan.as_ref() else {
            return Ok(());
        };
        let Some(shot) = plan.shot.as_ref().filter(|shot| !set(shot.paid)) else {
            return Ok(());
        };
        let controller = source.controller_seat.clone();
        let mut changed = plan.generation != source.entry_generation || self.purge_mark_blocked(MarkName::Conspiracy)?;
        for row in &shot.costs {
            changed = changed
                || match self.state.instances.get(&row.id) {
                    Some(card) => {
                        card.entry_generation != row.generation
                            || card.controller_seat != controller
                            || !self.in_play(card)
                            || self.mark_total(card, MarkName::Conspiracy)? < row.amount as f64
                    }
                    None => true,
                };
        }
        if changed {
            return rejected("A declared Conspiracy payment changed.");
        }
        let costs = shot.costs.clone();
        let old = std::mem::replace(&mut self.context.recording_event_effects, false);
        let mut result = Ok(());
        for row in &costs {
            let purge = literal(json!({"op": "purgeMark", "mark": "conspiracy", "amount": row.amount, "exactQuantity": true}));
            result = purge.and_then(|op| self.apply_ops(&controller, card_id, &[op], std::slice::from_ref(&row.id)));
            if result.is_err() {
                break;
            }
        }
        if result.is_ok()
            && let Some(shot) = self.instance_mut(card_id)?.combat_search_plan.as_mut().and_then(|plan| plan.shot.as_mut())
        {
            shot.paid = Some(true);
        }
        self.context.recording_event_effects = old;
        result
    }

    /// The checks of `finishPlay` on a chosen influence amount.
    fn chosen_influence_checks(
        &self,
        actor: &str,
        card_id: &str,
        mode: EventBehaviorChooseInfluence,
        amount: f64,
        influence: f64,
        rotation_cost_id: Option<&str>,
    ) -> EngineResult<()> {
        let mode = wire(mode)?;
        if mode == "fireball" && amount > self.techno_mage_count(actor)? {
            return rejected("The payment exceeds your Techno-mage count.");
        }
        if mode == "over-brink" && !self.brink_payment_legal(amount)? {
            return rejected("That payment cannot start the Shadow War.");
        }
        if mode == "hire-raiders" && amount > self.rotation_intrigue(rotation_cost_id)? {
            return rejected("The payment exceeds the character's Intrigue.");
        }
        if mode == "per-player-inspection" {
            let allocations = self.instance(card_id)?.inspection_allocations.as_ref();
            if allocations.is_none_or(|entries| {
                entries.iter().map(|entry| entry.amount).sum::<i64>() as f64 != amount
                    || entries.iter().any(|entry| entry.amount < 0 || entry.amount > 5)
            }) {
                return rejected("That inspection allocation changed.");
            }
        }
        if mode == "return-half" {
            let hand = self.hand(actor)?.iter().filter(|card| card.id != card_id).count() as f64;
            if amount % 2.0 != 0.0 || amount > 2.0 * hand {
                return rejected("Choose an even payment with enough hand cards.");
            }
        }
        if (mode == "draw-return" || mode == "reveal-agendas") && amount > self.deck(actor).len() as f64 {
            return rejected("Choose no more cards than the current deck contains.");
        }
        let seat = faction(&self.state, actor)?;
        if amount.fract() != 0.0
            || amount < 0.0
            || amount > if mode == "restore-services" {
                js::min(seat.applied_influence as f64, self.effective_babylon_influence()?.0)
            } else {
                self.payment_spendable(seat)? - influence
            }
        {
            return rejected("Choose an affordable whole influence payment.");
        }
        Ok(())
    }

    // ts: Engine.finishPlay, Solo Flight's ability and recycle choices
    /// The opposition Solo Flight applies, or `None` after asking for its ability or recycled card.
    fn solo_flight_choice(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<Option<StrengthChoice>> {
        use crate::model::js::number_to_string;
        let rotation = choices.rotation_cost_id.as_deref().unwrap_or_default();
        let mut generations = Map::new();
        if let Some(id) = choices.rotation_cost_id.as_deref() {
            generations.insert(id.to_owned(), Value::from(self.instance(id)?.entry_generation));
        }
        let mut resume = Map::new();
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert("sourceGeneration".to_owned(), Value::from(self.instance(card_id)?.entry_generation));
        resume.insert("targetId".to_owned(), json!(target_id));
        let strength = choices.strength.clone();
        let Some(ability) = strength.as_ref().and_then(|s| s.ability.clone()).filter(|a| !a.is_empty()) else {
            let Some(payer) = self.state.instances.get(rotation) else {
                return rejected("Choose a character to rotate.");
            };
            let definition = self.def(payer)?;
            let reader = self.reader();
            let mut options = Vec::new();
            for (ability, name, label) in [
                (AbilityName::Diplomacy, "diplomacy", "Diplomacy"),
                (AbilityName::Intrigue, "intrigue", "Intrigue"),
                (AbilityName::Leadership, "leadership", "Leadership"),
            ] {
                let value = reader.current_ability(payer, &definition, ability)?;
                options.push(json!({"id": name, "label": format!("{label} ({})", number_to_string(value))}));
            }
            let psi = reader.current_ability(payer, &definition, AbilityName::Psi)?;
            options.push(json!({"id": "half-psi", "label": format!("Half Psi ({})", number_to_string((psi / 2.0).ceil()))}));
            resume.insert("flow".to_owned(), Value::from("solo-flight-ability"));
            resume.insert("rotationCostId".to_owned(), Value::from(rotation));
            resume.insert("rotationGenerations".to_owned(), Value::Object(generations));
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose the ability applied as opposition.",
                    "publicPrompt": format!("{} is choosing Solo Flight's ability.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(None);
        };
        let base = strength.unwrap_or(StrengthChoice {
            role: SupportOrOppose::Oppose,
            side_seat: None,
            ability: None,
            recycle_id: None,
        });
        if base.recycle_id.is_some() {
            return Ok(Some(base));
        }
        let extras: Vec<Value> = self
            .hand(actor)?
            .into_iter()
            .filter(|entry| entry.id != card_id)
            .map(|entry| Ok(json!({"id": entry.id, "label": self.def(entry)?.name})))
            .collect::<EngineResult<_>>()?;
        if extras.is_empty() {
            return Ok(Some(StrengthChoice { recycle_id: Some(String::new()), ..base }));
        }
        let mut options = vec![json!({"id": "decline", "label": "Do not return Solo Flight"})];
        options.extend(extras);
        resume.insert("flow".to_owned(), Value::from("solo-flight-recycle"));
        resume.insert("ability".to_owned(), Value::from(ability));
        resume.insert("rotationCostId".to_owned(), Value::from(rotation));
        resume.insert("rotationGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": "You may discard a card to return Solo Flight to your hand.",
                "publicPrompt": format!("{} may return Solo Flight to hand.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(None)
    }

    // ts: Engine.resolveOptionNative, solo-flight-ability and solo-flight-recycle
    pub(crate) fn finish_solo_flight_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| super::zones::js_string(resume.get(key));
        let source = text("instanceId")?;
        let rotation = match resume.get("rotationCostId") {
            None | Some(Value::Null) => String::new(),
            value => super::zones::js_string(value)?,
        };
        let ability_flow = pending.flow() == Some("solo-flight-ability");
        let ability = if ability_flow {
            option.to_owned()
        } else {
            match resume.get("ability") {
                None | Some(Value::Null) => String::new(),
                value => super::zones::js_string(value)?,
            }
        };
        let recorded = resume.get("rotationGenerations").and_then(|generations| generations.get(&rotation));
        let live = self.state.instances.get(&source).filter(|card| {
            Some(card.entry_generation) == resume.get("sourceGeneration").and_then(Value::as_i64)
                && card.zone == ZoneName::Hand
        });
        let rotation_changed = recorded.is_some_and(|generation| {
            self.state.instances.get(&rotation).map(|card| card.entry_generation) != generation.as_i64()
        });
        if live.is_none()
            || rotation_changed
            || !matches!(ability.as_str(), "diplomacy" | "intrigue" | "leadership" | "half-psi")
        {
            return rejected("That Solo Flight choice changed.");
        }
        let recycle_id = (!ability_flow).then(|| if option == "decline" { String::new() } else { option.to_owned() });
        let target = text("targetId")?;
        let choices = PlayChoices {
            rotation_cost_id: Some(rotation),
            strength: Some(StrengthChoice {
                role: SupportOrOppose::Oppose,
                side_seat: None,
                ability: Some(ability),
                recycle_id,
            }),
            ..PlayChoices::default()
        };
        self.finish_play_with(actor, &source, Some(&target), &choices)
    }

    /// The side of an applied strength: the one chosen, the only one, or `None` after asking.
    fn play_strength_side(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        spec: &crate::model::EventBehaviorConflictStrength,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<Option<StrengthChoice>> {
        let oppose_only = wire(spec.mode)? == "oppose";
        // ts: Engine.eventStrengthConflictLegal
        let kind = event.conflict_type.as_deref().filter(|kind| !kind.is_empty());
        let conflict = target_id
            .and_then(|id| self.state.conflicts.iter().find(|c| c.id == id))
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && kind.is_none_or(|kind| c.r#type == kind)
                    && !(c.multi_side && oppose_only)
            });
        let Some(conflict) = conflict else {
            return rejected("Choose a legal conflict for the applied strength.");
        };
        let options = if event.conflict_control == Some(crate::model::EventBehaviorConflictControl::TargetedWarning) {
            let roles = self.warning_roles(actor, conflict)?;
            let side_ids = roles.iter().map(|role| match role {
                SupportOrOppose::Oppose => "oppose".to_owned(),
                SupportOrOppose::Support => format!("support:{}", conflict.initiator_seat),
            });
            if conflict.multi_side {
                // A Warning can only support one side here, so no side-choice label is shown.
                side_ids.map(|id| (id, String::new())).collect()
            } else {
                let mut all = self.event_strength_options(actor, conflict, false)?;
                let choices: Vec<_> = side_ids.filter_map(|id| {
                    let index = all.iter().position(|(option, _)| option == &id)?;
                    Some(all.remove(index))
                }).collect();
                choices
            }
        } else {
            self.event_strength_options(actor, conflict, oppose_only)?
        };
        let side = |id: &str| match id.strip_prefix("support:") {
            Some(seat) => StrengthChoice {
                role: SupportOrOppose::Support,
                side_seat: Some(seat.to_owned()),
                ability: None,
                recycle_id: None,
            },
            None => StrengthChoice {
                role: SupportOrOppose::Oppose,
                side_seat: None,
                ability: None,
                recycle_id: None,
            },
        };
        let chosen = match (choices.strength.as_ref(), options.as_slice()) {
            (Some(strength), _) => strength.clone(),
            (None, [(only, _)]) => side(only),
            (None, _) => {
                let conflict_id = conflict.id.clone();
                let prompt = format!(
                    "Choose how {} applies strength in {}.",
                    self.def(self.instance(card_id)?)?.name,
                    self.conflict_title(conflict, actor)?
                );
                let public = format!(
                    "{} is choosing a side of {}.",
                    self.name(actor),
                    self.conflict_short_name(conflict, actor)?
                );
                self.prompt_event_strength(
                    actor,
                    card_id,
                    (prompt, public),
                    (conflict_id, options),
                    choices,
                )?;
                return Ok(None);
            }
        };
        let id = match (&chosen.role, chosen.side_seat.as_deref()) {
            (SupportOrOppose::Oppose, _) => "oppose".to_owned(),
            (_, seat) => format!("support:{}", seat.unwrap_or("undefined")),
        };
        if !options.iter().any(|(option, _)| *option == id) {
            return rejected("That conflict side is not legal.");
        }
        Ok(Some(chosen))
    }

    /// The side choice of an applied strength.
    fn prompt_event_strength(
        &mut self,
        actor: &str,
        card_id: &str,
        (prompt, public): (String, String),
        (conflict_id, options): (String, Vec<(String, String)>),
        choices: &PlayChoices,
    ) -> EngineResult<()> {
        let options: Vec<Value> = options
            .into_iter()
            .map(|(id, label)| json!({ "id": id, "conflictId": conflict_id, "label": label }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let rotation = choices.rotation_cost_id.as_deref().unwrap_or_default();
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("event-strength-choice"));
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert(
            "sourceGeneration".to_owned(),
            Value::from(self.instance(card_id)?.entry_generation),
        );
        resume.insert("targetId".to_owned(), Value::from(conflict_id));
        resume.insert("rotationCostId".to_owned(), Value::from(rotation));
        if let Some(amount) = choices.variable_amount {
            resume.insert(
                "variableAmount".to_owned(),
                Value::from(whole(amount, "a variable amount")?),
            );
        }
        let mut generations = Map::new();
        if !rotation.is_empty() {
            generations.insert(
                rotation.to_owned(),
                Value::from(self.instance(rotation)?.entry_generation),
            );
        }
        resume.insert("rotationGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// Whether the reversed play recorded an entry or a hand reduction.
    fn reduction_reversal(&self, play_id: Option<&str>) -> bool {
        self.state
            .event_plays
            .iter()
            .find(|play| Some(play.id.as_str()) == play_id)
            .is_some_and(|play| {
                play.hand_reduction_seat.is_some()
                    || play.operation_ids.iter().any(|id| {
                        self.state
                            .operations
                            .iter()
                            .any(|op| op.id == *id && super::reversal::entry_reversal_operation(op))
                    })
            })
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

    // ts: Engine.stateTreatmentTargetLegal
    pub(crate) fn state_treatment_target_legal(
        &self,
        actor: &str,
        kind: EventBehaviorStateTreatment,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(target) {
            return Ok(false);
        }
        let card_type = self.def(target)?.primary_type;
        if kind == EventBehaviorStateTreatment::ShadowStrike {
            return Ok(card_type == CardType::Fleet);
        }
        if card_type != CardType::Character {
            return Ok(false);
        }
        let own = target.controller_seat == actor;
        Ok(match kind {
            EventBehaviorStateTreatment::Burnt => own,
            _ if !target.neutralized => false,
            EventBehaviorStateTreatment::Scapegoats => own && target.zone == ZoneName::InnerCircle,
            EventBehaviorStateTreatment::VorlonRescue => self.vorlon_rescue_target(&target.id)?,
            EventBehaviorStateTreatment::Regroup => true,
            EventBehaviorStateTreatment::ShadowStrike => false,
        })
    }

    // ts: Engine.variableTargetLegal
    pub(super) fn variable_target_legal(
        &self,
        actor: &str,
        spec: &VariableInfluenceSpec,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(target) {
            return Ok(false);
        }
        let character = || -> EngineResult<bool> {
            Ok(self.def(target)?.primary_type == CardType::Character)
        };
        Ok(match spec {
            VariableInfluenceSpec::DiscardHand(_) => active_factions(&self.state)
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())),
            VariableInfluenceSpec::Repair(_) => {
                self.def(target)?.primary_type == CardType::Fleet
                    && target.controller_seat == actor
                    && !target.neutralized
                    && !self.fleet_repair_blocked(target)?
            }
            VariableInfluenceSpec::HealNormal(_) => {
                character()?
                    && !target.neutralized
                    && target.cannot_heal_until_turn != Some(Some(self.state.turn))
            }
            VariableInfluenceSpec::RemoveSevere(_) | VariableInfluenceSpec::Ability(_) => {
                character()?
            }
        })
    }

    // ts: Engine.foreignEnhancementTarget
    pub(crate) fn foreign_enhancement_target(
        &self,
        actor: &str,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(target)
            || !self.is_effective_enhancement(target)?
            || self.reader().card_irrevocable(target)?
        {
            return Ok(false);
        }
        if let Some(host) = target.attached_to.as_deref().filter(|id| !id.is_empty()) {
            return Ok(self
                .state
                .instances
                .get(host)
                .is_some_and(|host| self.in_play(host) && host.controller_seat != actor));
        }
        Ok(self.faction_enhancement_targets(target)?.iter().any(|seat| seat != actor))
    }

    // ts: Engine.sortieConflicts, as ids
    pub(crate) fn sortie_conflicts(&self, target: &CardInstance) -> EngineResult<Vec<String>> {
        let kind = match target.converted_card_type {
            Some(kind) => wire(kind)?,
            None => wire(self.def(target)?.primary_type)?,
        };
        let mut ids = Vec::new();
        if !self.in_play(target) || kind != "location" {
            return Ok(ids);
        }
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Initiated
                && conflict.r#type == "military"
                && !conflict.multi_side
                && self.conflict_targets_controller(conflict, &target.controller_seat)?
            {
                ids.push(conflict.id.clone());
            }
        }
        Ok(ids)
    }

    // ts: Engine.finishPlayWithBudgetQuote, its sortie-conflict choice
    /// True once it has prompted for the conflict.
    fn prompt_sortie_conflict(&mut self, actor: &str, card_id: &str, target_id: Option<&str>) -> EngineResult<bool> {
        let target = self.instance(target_id.ok_or(EngineError::Invariant("Sortie: no target"))?)?;
        let conflicts = self.sortie_conflicts(target)?;
        let card = self.instance(card_id)?;
        if let Some(selected) = card.sortie_conflict_id.as_deref().filter(|id| !id.is_empty()) {
            if !conflicts.iter().any(|id| id == selected) {
                return rejected("That conflict is no longer eligible for Sortie.");
            }
            return Ok(false);
        }
        let mut options = Vec::new();
        for id in &conflicts {
            let conflict = self
                .state
                .conflicts
                .iter()
                .find(|conflict| conflict.id == *id)
                .ok_or(EngineError::Invariant("Sortie: a conflict"))?;
            options.push(json!({"id": id, "conflictId": id, "label": self.conflict_title(conflict, actor)?}));
        }
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the Military conflict this location may oppose.",
                "publicPrompt": format!("{} is choosing a conflict for Sortie.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            literal(json!({
                "flow": "sortie-conflict", "sourceId": card_id, "sourceGeneration": card.entry_generation,
                "targetId": target.id, "targetGeneration": target.entry_generation,
            }))?,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the sortie-conflict answer
    pub(crate) fn answer_sortie_conflict(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let current = |id: &str, key: &str| {
            self.state.instances.get(id).filter(|card| {
                Some(card.entry_generation) == pending.resume.get(key).and_then(Value::as_i64)
            })
        };
        let legal = match (current(&source_id, "sourceGeneration"), current(&target_id, "targetGeneration")) {
            (Some(_), Some(target)) => self.sortie_conflicts(target)?.iter().any(|id| id == option),
            _ => false,
        };
        if !legal {
            return rejected("That Sortie target changed.");
        }
        self.instance_mut(&source_id)?.sortie_conflict_id = Some(option.to_owned());
        self.finish_play(actor, &source_id, Some(&target_id))
    }

    // ts: Engine.applyOps, the sortieGrant op
    pub(crate) fn sortie_grant(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let (target_id, target_generation) = (target.map(|t| t.id.clone()), target.map(|t| t.entry_generation));
        let source = self.instance(source_id)?.clone();
        let id = format!("entry-policy-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.conflict_entry_policies.get_or_insert_default().push(crate::model::ConflictEntryPolicies {
            id: id.clone(),
            kind: crate::model::ConflictEntryPoliciesKind::Sortie,
            actor: actor.to_owned(),
            turn: self.state.turn,
            start_sequence: self.state.sequence,
            conflict_id: source.sortie_conflict_id.clone(),
            source,
            target_id,
            target_generation,
            seen: Vec::new(),
            done: None,
            canceled: None,
        });
        self.record_benefit(json!({"kind": "entryPolicy", "seatId": actor, "amount": 1, "entryPolicyId": id}))?;
        self.instance_mut(source_id)?.sortie_conflict_id = None;
        Ok(())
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
        let uncosted = definition.printed_cost.is_none() || set(definition.undefined_influence_cost);
        if event.foreign_action.is_some() {
            if own
                || target.rotated
                || target.neutralized
                || ambassador
                || uncosted
                || super::blanking::unstuck_placeholder(Some(target))
            {
                return Ok(false);
            }
            // canRotateCard(target, actor, "effect"): another seat's effect rotation of a
            // character takes its controller's cost checks; only fleets and locations differ.
            if !character {
                return Err(EngineError::Unsupported("canRotateCard: a foreign rotation"));
            }
            if !self.can_rotate_card_for_cost(target)? {
                return Ok(false);
            }
        }
        if !self.faction_purge_effects_legal(&target.controller_seat, crate::model::ActorOrTarget::Target, &event.ops)?
            || !self.purge_target_effects_legal(target, &event.ops)?
        {
            return Ok(false);
        }
        if event.ops.iter().any(|op| op.op() == "purgeChosenMarkFromTarget")
            && self.removable_marks(target)?.is_empty()
        {
            return Ok(false);
        }
        // ts: Engine.worldGoneMadRaces, as "is there one"
        if event.remaining_tactics == Some(crate::model::IsaOrWorldOrExpendable::World) {
            if !self.in_play(target)
                || self.def(target)?.primary_type != CardType::Character
                || faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref()
                    == Some(target.id.as_str())
            {
                return Ok(false);
            }
            let mut mad = false;
            for other in active_factions(&self.state) {
                mad = mad
                    || (other.seat_id != target.controller_seat
                        && self.tension_toward_seat(&target.controller_seat, &other.seat_id)? == 5.0);
            }
            if !mad {
                return Ok(false);
            }
        }
        if set(event.unexpected_activity) && own {
            return Ok(false);
        }
        if set(event.doomed_expedition)
            && !self.doomed_search_targets_any(actor, &target.controller_seat)?
        {
            return Ok(false);
        }
        if event.round_event == Some(crate::model::EventBehaviorRoundEvent::Sneak)
            && !self.round_sneak_target(actor, target)?
        {
            return Ok(false);
        }
        if event.ongoing_policy == Some(OngoingCardPolicy::Taunts)
            && self.ongoing_taunts_record(actor, Some(target)).is_none()
        {
            return Ok(false);
        }
        {
            use crate::model::EventBehaviorConditionEvent as Condition;
            match event.condition_event {
                Some(Condition::Allegiance) => {
                    if own || !character {
                        return Ok(false);
                    }
                    let race = faction(&self.state, actor)?.race.clone();
                    let loyal = self
                        .reader()
                        .effective_loyalties(target, &definition)?
                        .iter()
                        .any(|loyalty| {
                            let loyalty = loyalty.as_deref().unwrap_or("");
                            loyalty == race || loyalty == "Neutral"
                        });
                    if !loyal || uncosted {
                        return Ok(false);
                    }
                }
                Some(Condition::Price) if !self.price_target(target)? => return Ok(false),
                Some(Condition::NightwatchPurge)
                    if !self.nightwatch_majority(&target.controller_seat)? =>
                {
                    return Ok(false);
                }
                _ => {}
            }
        }
        if event.faction_event == Some(crate::model::FactionEventKind::Resigned)
            && (own
                || !self.state.factions.iter().any(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())
                }))
        {
            return Ok(false);
        }
        if event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Liberating)
            && self.liberating_amount(&target.controller_seat)? <= 0
        {
            return Ok(false);
        }
        if let Some(trait_) = event.require_target_trait.as_deref()
            && !self.has_character_trait(Some(target), &definition, trait_)?
        {
            return Ok(false);
        }
        match event.participation_event {
            Some(EventBehaviorParticipationEvent::SacrificePlay)
                if definition.identity_class != IdentityClass::Limited
                    || ambassador
                    || !self.has_sacrifice_conflict(target) =>
            {
                return Ok(false);
            }
            Some(EventBehaviorParticipationEvent::FightLegends)
                if !own
                    || self.mark_total(target, MarkName::Destiny)? < 1.0
                    || self.purge_mark_blocked(MarkName::Destiny)? =>
            {
                return Ok(false);
            }
            _ => {}
        }
        if event.damage_event.is_some()
            && !self.damage_event_target_legal(actor, event, Some(&target.id))?
        {
            return Ok(false);
        }
        if set(event.hidden_pressures) && self.hidden_pressure_options(actor, target)?.is_empty() {
            return Ok(false);
        }
        if !self.event_tension_target_legal(actor, event, &target.controller_seat)? {
            return Ok(false);
        }
        if set(event.target_foreign_enhancement) && !self.foreign_enhancement_target(actor, target)? {
            return Ok(false);
        }
        if set(event.sortie) && self.sortie_conflicts(target)?.is_empty() {
            return Ok(false);
        }
        if set(event.require_ready_own_fleet)
            && (!own || target.rotated || target.neutralized || kind != CardType::Fleet)
        {
            return Ok(false);
        }
        if self.healing_influence_cost(target, 1.0)? != 0.0
            && self.healing_points_in_ops(target, &event.ops)?
                > self.healing_point_budget(target, actor, event.influence_cost.0)?
        {
            return Ok(false);
        }
        if set(event.medical_assistance)
            && (!character || target.zone != ZoneName::Support || !target.neutralized)
        {
            return Ok(false);
        }
        if event.effect_text_cost == Some(crate::model::EventBehaviorEffectTextCost::FleetRecovery)
            && (kind != CardType::Fleet
                || !target.neutralized
                || self.payment_spendable(faction(&self.state, actor)?)?
                    < self.repair_base_military(&target.id)? + target.severe_damage as f64)
        {
            return Ok(false);
        }
        if let Some(treatment) = event.casualty_treatment
            && !self.casualty_target_legal(actor, treatment, target)?
        {
            return Ok(false);
        }
        if let Some(wanted) = event
            .target_neutral_teep_with_faction_trait
            .as_deref()
            .filter(|wanted| !wanted.is_empty())
        {
            let mut legal = false;
            if !self
                .state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(target.id.as_str()))
                && self.loyal_to(target, Some("Neutral"))?
                && self.is_teep(target)?
            {
                for card in controlled(&self.state.instances, &target.controller_seat) {
                    legal |= self.in_play(card)
                        && self.has_character_trait(Some(card), &*self.def(card)?, wanted)?;
                }
            }
            if !legal {
                return Ok(false);
            }
        }
        if event
            .target_turn_gain_cost
            .is_some_and(|m| js::truthy_number(m.0))
            && self.turn_influence_gains(&target.controller_seat) <= 0.0
        {
            return Ok(false);
        }
        if set(event.require_faction_enhancement)
            && self.player_enhancements(&target.controller_seat)?.is_empty()
        {
            return Ok(false);
        }
        let policy = event.ops.iter().find_map(|op| {
            if let EffectOp::Object84(policy) = op { Some(policy.kind) } else { None }
        });
        if policy == Some(crate::model::ParticipationPolicyKind::Highest)
            && !self
                .state
                .conflicts
                .iter()
                .any(|c| c.status == ConflictStateStatus::Initiated)
        {
            return Ok(false);
        }
        if policy == Some(crate::model::ParticipationPolicyKind::FullAbility)
            && !self.not_in_vain_target(target)?
        {
            return Ok(false);
        }
        let seat = &target.controller_seat;
        if !self.targeted_mark_requirement_met(
            actor,
            event.require_faction_marks.as_ref(),
            seat,
            false,
        )? {
            return Ok(false);
        }
        if let Some(treatment) = event.state_treatment
            && !self.state_treatment_target_legal(actor, treatment, target)?
        {
            return Ok(false);
        }
        let entry_current = |generation: Option<i64>| generation.is_none_or(|g| g == target.entry_generation);
        if set(event.require_opposing_own_conflict)
            && !self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.initiator_seat == actor
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && entry.role == CommitmentRole::Oppose
                            && action_active(&self.state, entry.card_action_id.as_deref())
                            && entry_current(entry.entry_generation)
                    })
            })
        {
            return Ok(false);
        }
        if event
            .min_target_unrest
            .is_some_and(|minimum| {
                faction(&self.state, seat).is_ok_and(|f| (f.unrest as f64) < minimum.0)
            })
        {
            return Ok(false);
        }
        if set(event.after_attack_participation) && self.after_attack_choices(actor, Some(&target.id))?.is_empty() {
            return Ok(false);
        }
        if set(event.target_own_participant_fleet)
            && (!own
                || kind != CardType::Fleet
                || !self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == target.id && entry_current(entry.entry_generation)
                        })
                }))
        {
            return Ok(false);
        }
        if set(event.target_leaderless_opposing_fleet)
            && (kind != CardType::Fleet
                || self
                    .state
                    .instances
                    .values()
                    .any(|card| led_fleet_ids(&self.state, card).contains(&target.id.as_str()))
                || !self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated
                        && conflict.initiator_seat == actor
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == target.id
                                && entry.role == CommitmentRole::Oppose
                                && entry_current(entry.entry_generation)
                        })
                }))
        {
            return Ok(false);
        }
        if let Some(kind) = event.combat_history
            && self
                .combat_event_attacks(actor, kind, Some(&target.id))?
                .is_empty()
        {
            return Ok(false);
        }
        if set(event.ambassador_attack_rebuke) && self.rebuke_attacks(actor, Some(&target.id))?.is_empty() {
            return Ok(false);
        }
        if set(event.move_attached_enhancement) && self.enhancement_move_hosts(actor, target)?.is_empty() {
            return Ok(false);
        }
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
        if set(event.require_mundane_target) && (!character || self.is_teep(target)?) {
            return Ok(false);
        }
        if set(event.require_source_psi_participation)
            && (!self.is_teep(target)?
                || !self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated
                        && conflict.commitments.iter().any(|commitment| {
                            commitment.instance_id == target.id
                                && commitment.source_ability == AbilityName::Psi
                                && commitment
                                    .entry_generation
                                    .is_none_or(|generation| generation == target.entry_generation)
                                && action_active(&self.state, commitment.card_action_id.as_deref())
                        })
                }))
        {
            return Ok(false);
        }
        if event.rotation_target_comparison.is_some() {
            let mut legal = false;
            for payer in self.event_rotation_candidates(actor, event)? {
                if self.rotation_comparison_legal(event, payer, target)? {
                    legal = true;
                    break;
                }
            }
            if !legal {
                return Ok(false);
            }
        }
        // ts: Engine.targetConflicts
        if set(event.require_conflict_target_character)
            && !self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.target_card_id.as_deref() == Some(target.id.as_str())
                    && conflict
                        .target_card_generation
                        .is_none_or(|generation| generation == target.entry_generation)
            })
        {
            return Ok(false);
        }
        if set(event.target_own_loyal_character)
            && (!own || !character || !self.loyal_to(target, Some(&faction(&self.state, actor)?.race))?)
        {
            return Ok(false);
        }
        if let Some(spec) = event.ready_action.as_ref()
            && !self.ready_target_legal(actor, spec, target)?
        {
            return Ok(false);
        }
        if set(event.rotation_source_different_from_target)
            && !self
                .event_rotation_candidates(actor, event)?
                .iter()
                .any(|card| card.id != target.id)
        {
            return Ok(false);
        }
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
        if let Some(spec) = event.ready_target.as_ref() {
            if target.rotated || target.neutralized {
                return Ok(false);
            }
            if let Some(ability) = spec.ability
                && self.reader().current_ability(target, &definition, ability)?
                    <= spec.above.map_or(0.0, |minimum| minimum.0)
            {
                return Ok(false);
            }
        }
        if set(event.require_ready_positive_psi_target)
            && (self.def(target)?.primary_type != CardType::Character
                || target.rotated
                || target.neutralized
                || self.reader().pre_damage_ability(target, &*self.def(target)?, AbilityName::Psi, &[])? <= 0.0)
        {
            return Ok(false);
        }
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
        if event_removes_repair_damage(&event.ops) && self.fleet_repair_blocked(target)? {
            return Ok(false);
        }
        if set(event.target_foreign_race) {
            let race = faction(&self.state, actor)?.race.clone();
            let foreign = self
                .reader()
                .effective_loyalties(target, &definition)?
                .iter()
                .any(|loyalty| {
                    loyalty
                        .as_deref()
                        .is_some_and(|loyalty| !loyalty.is_empty() && loyalty != "Neutral" && loyalty != race)
                });
            if !foreign {
                return Ok(false);
            }
        }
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
        // A drink that would damage your own character cannot target it.
        for op in event.ops.iter().filter(|op| op.op() == "raceDrink") {
            let op = serde_json::to_value(op)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            for key in ["damageRace", "additionalDamageRace"] {
                if let Some(race) = op.get(key).and_then(Value::as_str)
                    && own
                    && self.loyal_to(target, Some(race))?
                {
                    return Ok(false);
                }
            }
        }
        if let Some(spec) = event.variable_influence.as_ref()
            && !self.variable_target_legal(actor, spec, target)?
        {
            return Ok(false);
        }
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
        if let Some(mark) = event.target_mark_required
            && self.mark_total(target, mark)? < 1.0
        {
            return Ok(false);
        }
        if let Some(per_unrest) = event.controlled_fleet_military_per_unrest
            && (kind != CardType::Fleet
                || !own
                || target.neutralized
                || self.reader().current_ability(target, &definition, AbilityName::Military)?
                    < per_unrest.0 * faction(&self.state, actor)?.unrest as f64)
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.priceTarget
    fn price_target(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        if !self.in_play(card)
            || card.zone != ZoneName::Support
            || !matches!(definition.primary_type, CardType::Character | CardType::Fleet)
            || !self.loyal_to(card, Some("Neutral"))?
            || definition.name == "Lorien"
            || self.effective_bold_traits(card)?.iter().any(|t| {
                ["Legacy", "Techno-mage", "Ranger"]
                    .iter()
                    .any(|word| super::sponsor_legality::contains_word_ci(t, word))
            })
        {
            return Ok(false);
        }
        Ok(definition.primary_type != CardType::Character
            || (self.mark_total(card, MarkName::Shadow)? < 2.0
                && self.mark_total(card, MarkName::Vorlon)? < 2.0))
    }

    // ts: Engine.sacrificeConflicts
    fn sacrifice_conflicts(&self, card: &CardInstance) -> Vec<String> {
        if led_fleet_ids(&self.state, card).is_empty() {
            return Vec::new();
        }
        self.state
            .conflicts
            .iter()
            .filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && self.resolution_participant_entries(conflict).iter().any(|entry| entry.instance_id == card.id)
            })
            .map(|conflict| conflict.id.clone())
            .collect()
    }

    // ts: Engine.sacrificeConflicts, as "is there one"
    fn has_sacrifice_conflict(&self, card: &CardInstance) -> bool {
        !led_fleet_ids(&self.state, card).is_empty()
            && self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && self
                        .resolution_participant_entries(conflict)
                        .iter()
                        .any(|entry| entry.instance_id == card.id)
            })
    }

    // ts: Engine.finishPlayWithBudgetQuote, its chosen-influence prompt
    fn prompt_event_chosen_influence(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
        influence_paid: f64,
        rotation_cost_id: Option<&str>,
    ) -> EngineResult<()> {
        let mode = event
            .choose_influence
            .ok_or(EngineError::Invariant("an event without a chosen influence"))?;
        let mode = wire(mode)?;
        let seat = faction(&self.state, actor)?;
        let limit = match mode.as_str() {
            "fireball" => self.techno_mage_count(actor)?,
            "hire-raiders" => self.rotation_intrigue(rotation_cost_id)?,
            "return-half" => 2.0 * self.hand(actor)?.iter().filter(|card| card.id != card_id).count() as f64,
            "draw-return" | "reveal-agendas" => self.deck(actor).len() as f64,
            _ => f64::INFINITY,
        };
        let maximum = if mode == "first-one" && self.combat_search_first_one_options(actor, card_id)?.is_empty() {
            0.0
        } else if mode == "restore-services" {
            js::min(seat.applied_influence as f64, self.effective_babylon_influence()?.0).floor()
        } else {
            let spendable = (self.payment_spendable(seat)? - influence_paid).floor();
            js::max(0.0, js::min(spendable, limit))
        };
        let maximum = whole(maximum, "an influence payment")?;
        let mut options = Vec::new();
        for amount in 0..=maximum {
            let label = match mode.as_str() {
                "first-one" => format!("Apply {amount} influence and allocate {amount} effects"),
                "restore-services" => {
                    format!("Restore {amount} influence for promotion or fleet repair")
                }
                "fireball" => format!("Apply {amount} influence: {amount} damage"),
                "aid-shadow" | "aid-vorlon" => format!(
                    "Apply {amount} influence: {} elder influence",
                    amount.div_euclid(2)
                ),
                "hire-raiders" => format!("Apply {amount} influence: {amount} fleet damage"),
                "over-brink" => format!(
                    "Apply {amount} influence: {} elder influence",
                    amount.div_euclid(4)
                ),
                "military-strength" => format!(
                    "Apply {amount} influence: {} Military strength",
                    amount.div_euclid(2)
                ),
                _ => format!("Apply {amount} influence: {} influence next turn", amount.div_euclid(3)),
            };
            if mode == "over-brink" && !self.brink_payment_legal(amount as f64)? {
                continue;
            }
            options.push(json!({ "id": amount.to_string(), "label": label }));
        }
        if options.is_empty() {
            return rejected("No affordable payment can begin the Shadow War.");
        }
        if mode == "return-half" || mode == "draw-return" || mode == "reveal-agendas" {
            let half = mode == "return-half";
            options.retain(|option| !half || option["id"].as_str().and_then(|id| id.parse::<i64>().ok()).is_some_and(|n| n % 2 == 0));
            for option in &mut options {
                let amount = option["id"].as_str().and_then(|id| id.parse::<i64>().ok()).unwrap_or(0);
                let cards = if half { amount.div_euclid(2) } else { amount };
                option["label"] = json!(format!("Apply {amount} influence: {cards} card(s)"));
            }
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
        if let Some(rotation) = rotation_cost_id {
            resume.insert("rotationCostId".to_owned(), Value::from(rotation));
            if !rotation.is_empty() {
                resume.insert(
                    "rotationGeneration".to_owned(),
                    Value::from(self.instance(rotation)?.entry_generation),
                );
            }
        }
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

    /// The combat history clause of `finishPlay`: a ramming with several attacks to answer asks
    /// which, and returns true.
    fn prompt_combat_history(
        &mut self,
        actor: &str,
        card_id: &str,
        kind: ActWarOrRamming,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let records = self.combat_event_attacks(actor, kind, target_id)?;
        if records.is_empty() {
            return rejected("No matching fleet attack remains.");
        }
        if kind != ActWarOrRamming::Ramming {
            return Ok(false);
        }
        let card = self.instance(card_id)?;
        let selected = card.selected_attack_id.as_deref().filter(|id| !id.is_empty());
        if let Some(selected) = selected {
            if !records.iter().any(|attack| attack.id == selected) {
                return rejected("That fleet attack is no longer eligible.");
            }
            return Ok(false);
        }
        if let [only] = records.as_slice() {
            let only = only.id.clone();
            self.instance_mut(card_id)?.selected_attack_id = Some(only);
            return Ok(false);
        }
        let mut options = Vec::new();
        for attack in &records {
            let name = &self.def(self.instance(&attack.attacker_id)?)?.name;
            let damage = js::number_to_string(self.repair_base_military(&attack.target_id)?);
            options.push(json!({ "id": attack.id, "label": format!("{name}: {damage} damage") }));
        }
        let public = format!("{} is choosing an attacker to ram.", self.name(actor));
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the fleet attack to ram in response to.",
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("combat-history-choice"));
        resume.insert("sourceId".to_owned(), Value::from(card_id));
        resume.insert(
            "generation".to_owned(),
            Value::from(self.instance(card_id)?.entry_generation),
        );
        resume.insert(
            "targetId".to_owned(),
            target_id.map_or(Value::Null, Value::from),
        );
        if let Some(target) = target_id.and_then(|id| self.state.instances.get(id)) {
            resume.insert(
                "targetGeneration".to_owned(),
                Value::from(target.entry_generation),
            );
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    /// The mark cost of `finishPlay`: without a source it asks for one and returns true.
    fn prompt_event_mark_cost(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        mark: MarkName,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<bool> {
        let sources = self.event_mark_cost_sources(actor, event)?;
        if let Some(chosen) = choices.mark_source_id.as_deref().filter(|id| !id.is_empty()) {
            if !sources.iter().any(|card| card.id == chosen) {
                return rejected("Choose a legal mark source.");
            }
            return Ok(false);
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in &sources {
            options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
            entries.insert(card.id.clone(), Value::from(card.entry_generation));
        }
        let mark = wire(mark)?;
        let public = format!("{} is choosing a mark to purge.", self.name(actor));
        let partial = json!({
            "chooserSeat": actor,
            "kind": "event-mark-cost",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose a card to purge a {mark} mark from."),
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("event-mark-cost"));
        resume.insert("instanceId".to_owned(), Value::from(card_id));
        resume.insert(
            "targetId".to_owned(),
            Value::from(target_id.unwrap_or_default()),
        );
        resume.insert(
            "sourceGeneration".to_owned(),
            Value::from(self.instance(card_id)?.entry_generation),
        );
        if let Some(target) = target_id.and_then(|id| self.state.instances.get(id)) {
            resume.insert(
                "targetGeneration".to_owned(),
                Value::from(target.entry_generation),
            );
        }
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.inspectionRotationCandidates
    fn inspection_rotation_candidates(&self, actor: &str, trait_name: &str) -> EngineResult<Vec<&CardInstance>> {
        let wanted = trait_name.to_lowercase();
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.def(card)?.primary_type == CardType::Character
                && self.search_cost_character_ready(actor, card)?
                && self.effective_bold_traits(card)?.iter()
                    .any(|value| value.to_lowercase().contains(&wanted))
            {
                candidates.push(card);
            }
        }
        Ok(candidates)
    }

    pub(super) fn answer_portents_costs(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, selected: &[String],
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or_else(|| EngineError::Rejected("That event source changed.".to_owned()))?;
        let card = self.must_control_hand(actor, source)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || !self.behavior(card)?.is_some_and(|behavior| {
                behavior.event.as_ref().is_some_and(|event| js::truthy_str(event.rotation_inspection_trait.as_deref()))
            })
        {
            return rejected("That event source changed.");
        }
        let entries = pending.resume.get("entries").and_then(Value::as_object)
            .ok_or(EngineError::Invariant("Portents choices are missing"))?;
        let mut costs = Vec::new();
        for id in selected {
            let generation = entries.get(id).and_then(Value::as_i64)
                .ok_or_else(|| EngineError::Rejected("A selected rotation cost changed.".to_owned()))?;
            costs.push(IdGeneration { id: id.clone(), generation });
        }
        self.instance_mut(source)?.inspection_rotation_costs = Some(costs);
        self.finish_play(actor, source, None)
    }

    fn prepare_political_pair(&mut self, actor: &str, id: &str, popular_war: bool) -> EngineResult<bool> {
        let source = self.instance(id)?;
        let generation = source.entry_generation;
        let pairs = if popular_war { self.popular_war_pairs()? } else { self.truce_pairs()? };
        let (prompt, public, options, resume) = if let Some(choice) = source.political_event_choice.as_ref() {
            if !pairs.contains(&choice.pair) {
                return rejected("That political pair is no longer legal.");
            }
            if popular_war {
                return Ok(false);
            }
            if let Some(amount) = choice.amount {
                if amount.0 < 0.0 || amount.0.fract() != 0.0 || !amount.0.is_finite() {
                    return rejected("Choose a nonnegative whole influence amount.");
                }
                return Ok(false);
            }
            let maximum = (self.actor_spendable(actor)? - self.event_influence_cost(actor, source, None)?).floor();
            if maximum < 0.0 {
                return rejected("The event is unaffordable.");
            }
            let maximum = super::helpers::safe_integer(maximum, "Truce payment maximum")?;
            let options: Vec<_> = (0..=maximum).map(|amount| json!({
                "id":format!("apply:{amount}"),
                "label":format!("Apply {amount} influence ({} turns)", amount.div_euclid(5)),
            })).collect();
            ("Choose influence to apply: one turn per complete five influence.",
             format!("{} is choosing a Truce payment.",self.name(actor)),
             options,
             json!({"flow":"political-event-amount","sourceId":id,"generation":generation,"maximum":maximum}))
        } else {
            if pairs.is_empty() {
                return rejected("No legal political pair.");
            }
            let mut entries = Map::new();
            let mut options = Vec::new();
            for pair in pairs {
                let key = format!("pair:{}|{}", pair.0, pair.1);
                let join = if popular_war { " declares war on " } else { " and " };
                options.push(json!({"id":key,"label":format!("{}{join}{}",self.name(&pair.0),self.name(&pair.1))}));
                entries.insert(key,json!(pair));
            }
            (if popular_war { "Choose the declaring player and the race to declare war against." }
               else { "Choose the two factions at war." }, format!("{} is choosing war parties.",self.name(actor)),
             options, json!({"flow":"political-event-pair","sourceId":id,"generation":generation,"pairs":entries}))
        };
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"public","prompt":prompt,"publicPrompt":public,"options":options,"min":1,"max":1,
        }),literal(resume)?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_political_pair(&mut self, actor: &str, pending: &crate::model::PendingChoice, options: &[String]) -> EngineResult<()> {
        let [answer] = options else { return rejected("Choose one political reply.") };
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Truce: missing source"))?;
        let source = self.must_control_hand(actor, source_id)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation) {
            return rejected("That political event entry changed.");
        }
        if !self.behavior(source)?.is_some_and(|behavior| {
            behavior.id == "event.truce" || (behavior.id == "event.war-by-popular-decree"
                && pending.flow() == Some("political-event-pair"))
        }) {
            return Err(EngineError::Unsupported("political reply: another event"));
        }
        if pending.flow() == Some("political-event-pair") {
            let pair = pending.resume.get("pairs").and_then(|pairs| pairs.get(answer))
                .cloned().ok_or_else(|| EngineError::Rejected("Choose an offered pair.".to_owned()))?;
            self.instance_mut(source_id)?.political_event_choice = Some(Box::new(crate::model::CardInstancePoliticalEventChoice {
                pair: literal(pair)?, amount: None,
            }));
        } else {
            let maximum = pending.resume.get("maximum").and_then(Value::as_i64)
                .ok_or(EngineError::Invariant("Truce: missing offered maximum"))?;
            let amount = answer.strip_prefix("apply:").and_then(|amount| amount.parse::<i64>().ok())
                .filter(|amount| (0..=maximum).contains(amount))
                .ok_or_else(|| EngineError::Rejected("Choose an offered influence amount.".to_owned()))?;
            let current = self.instance_mut(source_id)?.political_event_choice.as_mut()
                .ok_or_else(|| EngineError::Rejected("Choose an offered influence amount.".to_owned()))?;
            current.amount = Some(crate::model::JsNumber(amount as f64));
        }
        self.finish_play(actor, source_id, None)
    }

    fn prepare_event_conflict_retarget(&mut self, actor: &str, id: &str, conflict_id: &str) -> EngineResult<bool> {
        let card = self.instance(id)?;
        let conflict = self.conflict(conflict_id)?;
        let candidates = self.conflict_retarget_candidates(conflict)?;
        if let Some(destination) = card.event_conflict_destination.as_ref() {
            if !candidates.contains(destination) {
                return rejected("That replacement faction is no longer legal.");
            }
            return Ok(false);
        }
        let options: Vec<_> = candidates.iter().map(|seat| json!({"id": seat, "label": self.name(seat)})).collect();
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose a legal faction of the original target's race.",
            "publicPrompt": format!("{} is choosing a new conflict target.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "event-conflict-retarget", "sourceId": id, "generation": card.entry_generation,
            "conflictId": conflict_id, "originalTarget": conflict.target_faction_seat,
            "revision": conflict.control_revision.unwrap_or(0),
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_event_conflict_retarget(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, destination: &str,
    ) -> EngineResult<()> {
        let string = |field| pending.resume.get(field).and_then(Value::as_str);
        let invalid = || EngineError::Rejected("That retargeting choice changed.".to_owned());
        let id = string("sourceId").ok_or_else(invalid)?;
        let source = self.must_control_hand(actor, id)?;
        let conflict_id = string("conflictId").ok_or_else(invalid)?;
        let conflict = self.conflict(conflict_id)?;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || !self.behavior(source)?.is_some_and(|behavior| behavior.id == "event.pointing-fingers")
            || conflict.target_faction_seat.as_deref() != string("originalTarget")
            || Some(conflict.control_revision.unwrap_or(0)) != pending.resume.get("revision").and_then(Value::as_i64)
            || !self.conflict_retarget_candidates(conflict)?.iter().any(|id| id == destination)
        {
            return Err(invalid());
        }
        self.instance_mut(id)?.event_conflict_destination = Some(destination.to_owned());
        self.finish_play(actor, id, Some(conflict_id))
    }

    // ts: reorderableConflicts (conflict-order.ts)
    pub(crate) fn reorderable_conflicts(&self) -> Vec<String> {
        self.state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && !c.resolve_first
                    && c.resolve_last != Some(true)
            })
            .map(|c| c.id.clone())
            .collect()
    }

    // ts: validateConflictOrder (conflict-order.ts)
    pub(crate) fn validate_conflict_order(&self, ids: &[String]) -> EngineResult<()> {
        let expected = self.reorderable_conflicts();
        let mut seen: Vec<&String> = Vec::new();
        for id in ids {
            if seen.contains(&id) || !expected.contains(id) {
                return Err(EngineError::Rejected("Choose every movable conflict exactly once.".to_owned()));
            }
            seen.push(id);
        }
        if ids.len() != expected.len() {
            return Err(EngineError::Rejected("Choose every movable conflict exactly once.".to_owned()));
        }
        Ok(())
    }

    // ts: Engine.promptConflictOrder
    fn prompt_conflict_order(
        &mut self,
        actor: &str,
        source_id: &str,
        chosen: Vec<String>,
        original: Vec<String>,
    ) -> EngineResult<()> {
        let remaining: Vec<&String> = original.iter().filter(|id| !chosen.contains(id)).collect();
        if remaining.is_empty() {
            self.instance_mut(source_id)?.event_conflict_order = Some(chosen);
            return self.finish_play(actor, source_id, None);
        }
        let mut options = Vec::new();
        for id in remaining {
            let conflict = self.conflict(id)?;
            options.push(json!({"id": id, "label": format!("{} ({id})", conflict.r#type)}));
        }
        let generation = self.instance(source_id)?.entry_generation;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": format!("Choose conflict {} in the resolution sequence.", chosen.len() + 1),
            "publicPrompt": format!("{} is ordering conflicts.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "event-conflict-order", "sourceId": source_id, "generation": generation,
            "originalIds": original, "chosenIds": chosen,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, flow "event-conflict-order"
    pub(crate) fn finish_event_conflict_order(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = self.must_control_hand(actor, &source_id)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || !self
                .behavior(source)?
                .is_some_and(|b| b.event.as_ref().is_some_and(|e| e.reorder_conflicts == Some(true)))
        {
            return Err(EngineError::Rejected("That ordering event changed.".to_owned()));
        }
        let read = |key: &str| -> Vec<String> {
            pending
                .resume
                .get(key)
                .and_then(Value::as_array)
                .map(|ids| ids.iter().filter_map(|id| id.as_str().map(str::to_owned)).collect())
                .unwrap_or_default()
        };
        let (original, mut chosen) = (read("originalIds"), read("chosenIds"));
        self.validate_conflict_order(&original)?;
        if !original.iter().any(|id| id == option) || chosen.iter().any(|id| id == option) {
            return Err(EngineError::Rejected("Choose an unassigned conflict.".to_owned()));
        }
        chosen.push(option.to_owned());
        self.prompt_conflict_order(actor, &source_id, chosen, original)
    }

    // ts: Engine.finishPlay
    pub(crate) fn finish_play(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<()> {
        self.finish_play_with(actor, instance_id, target_id, &PlayChoices::default())
    }

    // ts: Engine.finishPlay, with the answers it was given
    pub(crate) fn finish_play_with(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<()> {
        // A chosen Chrysalis pair pays by rotating its old character.
        let transforming = self
            .state
            .instances
            .get(instance_id)
            .and_then(|card| card.chrysalis_choice.as_ref())
            .map(|chosen| PlayChoices {
                rotation_cost_id: Some(chosen.old_id.clone()),
                ..PlayChoices::default()
            });
        let choices = transforming.as_ref().unwrap_or(choices);
        // ts: Fight the Legends purges its cost from its own target.
        let legends = match self.state.instances.get(instance_id) {
            Some(card) => self.behavior(card)?.and_then(|behavior| behavior.event.as_ref()?.participation_event)
                == Some(EventBehaviorParticipationEvent::FightLegends),
            None => false,
        };
        let legends = legends.then(|| PlayChoices { mark_source_id: target_id.map(str::to_owned), ..choices.clone() });
        let choices = legends.as_ref().unwrap_or(choices);
        // A copied application replays the original's chosen amount.
        let copied = self
            .state
            .instances
            .get(instance_id)
            .and_then(|card| card.copied_application.as_ref().filter(|copy| copy.generation == card.entry_generation))
            .and_then(|copy| copy.context.variable_amount)
            .map(|amount| PlayChoices { variable_amount: Some(amount as f64), ..choices.clone() });
        let choices = copied.as_ref().unwrap_or(choices);
        // ts: Retributive Strike's `variableAmount ??= card.recoveryData.amount`
        let retributive = match self.state.instances.get(instance_id) {
            Some(card) if choices.variable_amount.is_none()
                && self.behavior(card)?.and_then(|b| b.event.as_ref()?.choose_influence)
                    == Some(EventBehaviorChooseInfluence::Retributive) =>
            {
                card.recovery_data.as_ref().and_then(|data| data.amount)
                    .map(|amount| PlayChoices { variable_amount: Some(amount.0), ..choices.clone() })
            }
            _ => None,
        };
        let choices = retributive.as_ref().unwrap_or(choices);
        self.with_event_payment_source(actor, instance_id, target_id, |engine| {
            engine.with_reaction_budget(actor, Some(instance_id), |engine| {
                if let Some(reached) = engine.context.spatial_preview.as_mut() {
                    *reached = Some(target_id.map(str::to_owned));
                    return Err(EngineError::Settled);
                }
                engine.activate_participation_bans(actor)?;
                match engine.finish_play_checks(actor, instance_id, target_id, choices)? {
                    Some(price) => engine.resolve_play(actor, instance_id, target_id, choices, price),
                    None => Ok(()),
                }
            })
        })
    }

    /// `finishPlayWithBudgetQuote` from the application draft on.
    fn resolve_play(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        choices: &PlayChoices,
        price: PlayPrice,
    ) -> EngineResult<()> {
        let PlayPrice {
            influence,
            effect_text,
            printed: printed_paid,
            strength,
        } = price;
        let card = self.instance(card_id)?;
        let definition = self.def(card)?.into_owned();
        let full = self.behavior(card)?;
        let event = full
            .as_ref()
            .and_then(|b| b.event.as_ref())
            .ok_or(EngineError::Invariant("a played event without a behavior"))?;
        let marks_required = self.play_marks_required(card, event)?;
        // Qualification is fixed before any cost is paid.
        let trade = self.ability_trade_characters(actor, event)?;
        let repair = matches!(event.variable_influence, Some(VariableInfluenceSpec::Repair(_)));
        let draft = EventApplicationContext {
            amount: whole(influence, "an event cost")?,
            effect_text_paid: Some(whole(effect_text, "an effect cost")?),
            printed_paid: Some(whole(printed_paid, "a printed cost")?),
            variable_amount: choices
                .variable_amount
                .map(|amount| whole(amount, "a variable amount"))
                .transpose()?,
            mode: card.event_mode.clone(),
            copied_from: card
                .copied_application
                .as_ref()
                .and_then(|copy| copy.original_play_id.clone())
                .filter(|id| !id.is_empty()),
        };
        let card = self.instance_mut(card_id)?;
        card.event_definition_snapshot = Some(Box::new(definition.clone()));
        card.event_application_draft = Some(Box::new(draft));
        let ambassador_rotation = if set(event.rotate_ambassador_cost) {
            let seat = faction(&self.state, actor)?;
            let ambassador = self.ambassador_card(seat)
                .ok_or_else(|| EngineError::Rejected("A ready ambassador is required.".to_owned()))?;
            if !self.search_cost_character_ready(actor, ambassador)?
                || !self.can_rotate_card_for_cost(ambassador)?
            {
                return rejected("A ready ambassador is required.");
            }
            if self.payment_spendable(seat)? < influence + self.host_rotate_influence_cost(ambassador)? {
                return rejected("The event is unaffordable.");
            }
            Some(ambassador.id.clone())
        } else {
            None
        };
        if set(event.hidden_pressures) && self.prepare_hidden_pressures(actor, card_id, target_id)? {
            return Ok(());
        }
        if set(event.call_for_help) && self.prepare_call_for_help(actor, card_id, target_id)? {
            return Ok(());
        }
        // ts: Engine.monitoredPreflightEvent
        if event.political_intervention == Some(crate::model::EventBehaviorPoliticalIntervention::PopularWar)
            && let Some(choice) = &self.instance(card_id)?.political_event_choice
        {
            let (from, to) = &choice.pair;
            let races = [
                self.political_race(faction(&self.state, from)?),
                self.political_race(faction(&self.state, to)?),
            ];
            let affected: Vec<&str> = active_factions(&self.state)
                .filter(|seat| races.contains(&self.political_race(seat)))
                .map(|seat| seat.seat_id.as_str())
                .collect();
            self.monitored_assert(json!({
                "kind": "war", "actor": self.monitored_responsible_actor(actor, None), "actionFaction": from,
                "origin": "voluntary", "affectedSeats": affected,
            }))?;
        }
        if self.state.monitored_deals.is_some()
            && let Some(target) = target_id
        {
            let mut opposes = choices.participant_role == Some(SupportOrOppose::Oppose)
                && event.conflict_strength.is_some();
            for op in event.ops.iter().filter(|op| op.op() == "conflictStrength") {
                let op = json!(op);
                opposes |= op.get("role").and_then(Value::as_str) == Some("oppose")
                    && op.get("amount").and_then(Value::as_f64).is_some_and(|amount| amount > 0.0);
            }
            if opposes {
                self.monitored_opposition(actor, target, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
            }
        }
        if set(event.after_attack_participation)
            && let Some(selected) = self.instance(card_id)?.selected_participation.as_deref()
            && selected.role == SupportOrOppose::Oppose
            && let Some(attacked) = self
                .state
                .attack_history
                .iter()
                .flatten()
                .find(|h| h.id == selected.history_id)
                .and_then(|h| h.conflict_id.clone())
        {
            self.monitored_opposition(actor, &attacked, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        let mut rotations = Vec::new();
        if event.selection == Some(crate::model::EventBehaviorSelection::CoordinatedFire) {
            let ids = choices.selection.as_ref().and_then(|plan| plan.get("ids")).and_then(Value::as_array);
            rotations.extend(ids.into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
        }
        if let Some(rotation) = choices.rotation_cost_id.as_deref().filter(|id| !id.is_empty())
            && !set(event.rotation_selection_only)
        {
            rotations.push(rotation.to_owned());
        }
        if event
            .rotate_ambassador_and_trait
            .as_deref()
            .is_some_and(|trait_name| !trait_name.is_empty())
            && let Some(ambassador) = faction(&self.state, actor)?.ambassador_instance_id.clone()
        {
            rotations.push(ambassador);
        } else {
            rotations.extend(ambassador_rotation.iter().cloned());
        }
        if event
            .rotation_inspection_trait
            .as_deref()
            .is_some_and(|trait_name| !trait_name.is_empty())
        {
            let costs = self.instance(card_id)?.inspection_rotation_costs.iter();
            rotations.extend(costs.flatten().map(|cost| cost.id.clone()));
        }
        let declared = Declaration {
            actor,
            card_id,
            target_id,
            choices,
            influence,
            rotations,
            marks: marks_required,
        };
        if self.offer_card_play_negation(declared, event)? {
            return Ok(());
        }
        let seat = faction(&self.state, actor)?;
        let spendable = self.payment_spendable(seat)?;
        let quoted = seat
            .reaction_budget_quote
            .as_ref()
            .filter(|quote| quote.active)
            .map_or(0.0, |quote| quote.amount.0);
        let restricted_before = if repair {
            seat.restricted_restorations.clone()
        } else {
            None
        };
        let restricted_for_effect = if repair {
            js::min(effect_text, restricted_restored(seat))
        } else {
            0.0
        };
        let shadow_restricted = if repair {
            0.0
        } else {
            js::min(influence, self.reaction_card_budget(actor, Some(self.instance(card_id)?))?)
        };
        let shadow_for_effect = js::min(effect_text, js::max(0.0, shadow_restricted - js::max(0.0, printed_paid)));
        let seat = faction(&self.state, actor)?;
        let ordinary_for_effect = js::min(
            effect_text - restricted_for_effect - shadow_for_effect,
            js::max(
                0.0,
                spendable
                    - quoted
                    - seat.temporary_influence as f64
                    - js::max(0.0, printed_paid - shadow_restricted),
            ),
        );
        if event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Business) {
            self.pay_business_discards(actor, card_id)?;
        }
        let receipts_before = self.state.payment_receipts.as_ref().map_or(0, Vec::len);
        let payment_error = if repair {
            match self.pay_activation_influence(actor, influence - effect_text)? {
                Some(error) => Some(error),
                None => self.pay_development_influence(actor, effect_text)?,
            }
        } else {
            self.reaction_card_payment_reversible(actor, card_id, influence, shadow_for_effect)?
        };
        if let Some(error) = payment_error {
            return rejected(error);
        }
        // A copied application records what was actually applied.
        let card = self.instance(card_id)?;
        let (influence, effect_text) = if card.copied_application.as_ref().is_some_and(|copy| copy.generation == card.entry_generation) {
            let actual = card.event_application_actual.as_ref();
            let paid = actual.map_or(0, |actual| actual.amount) as f64;
            (paid, js::max(0.0, paid - actual.map_or(0, |actual| actual.entry_amount) as f64))
        } else {
            (influence, effect_text)
        };
        let restricted_after = faction(&self.state, actor)?.restricted_restorations.as_deref()
            .unwrap_or_default();
        let restricted_applied = restricted_before.into_iter().flatten().filter_map(|grant| {
            let remaining = restricted_after.iter().find(|row| row.id == grant.id)
                .map_or(0, |row| row.remaining);
            let amount = grant.remaining - remaining;
            (amount > 0).then_some(IdAmount {id: grant.id, amount: crate::model::JsNumber(amount as f64)})
        }).collect();
        self.combat_search_commit_costs(card_id)?;
        let fleets: Vec<String> = self.instance(card_id)?.racial_event_choice.as_ref()
            .and_then(|choice| choice.fleets.as_ref()).into_iter().flatten().map(|fleet| fleet.id.clone()).collect();
        for id in fleets {
            self.rotate_by_controller(&id, actor, super::sponsor_sources::RotationPurpose::Effect)?;
        }
        if set(event.require_free_trade) && !self.has_free_trade(actor)? {
            return rejected("Requires a state of Free Trade.");
        }
        if let (Some(required), Some(id)) = (event.require_tension_toward_target, target_id) {
            let seat = self.target_seat(&[id], actor);
            if !self.event_tension_target_legal(actor, event, &seat)? {
                return rejected(format!(
                    "Requires tension of {} toward the target race.",
                    js::number_to_string(required.0)
                ));
            }
        }
        if set(event.require_influence_above_shadow_vorlon) {
            let card = self.instance(card_id)?;
            let floor = self.play_shadow_influence(actor, card)? + self.play_vorlon_influence(actor, card)?;
            if faction(&self.state, actor)?.influence_rating as f64 <= floor {
                return rejected("Your influence must exceed combined Shadow and Vorlon influence.");
            }
        }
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
        if js::truthy_str(event.rotation_inspection_trait.as_deref()) {
            for cost in self.instance(card_id)?.inspection_rotation_costs.clone().unwrap_or_default() {
                self.rotate_for_cost(&cost.id, actor)?;
            }
        }
        if let Some(ambassador) = ambassador_rotation {
            self.rotate_for_cost(&ambassador, actor)?;
        }
        let rotation = choices
            .rotation_cost_id
            .as_deref()
            .filter(|id| !id.is_empty());
        if !set(event.rotation_selection_only)
            && event_rotates(event)
            && let Some(cost) = rotation
        {
            if js::truthy_str(event.rotate_ambassador_and_trait.as_deref()) {
                let ambassador = faction(&self.state, actor)?
                    .ambassador_instance_id
                    .clone()
                    .ok_or(EngineError::Invariant("a rotated ambassador is missing"))?;
                self.rotate_for_cost(&ambassador, actor)?;
            }
            if set(event.monitored_deal) {
                self.rotate_monitored_cost(actor, card_id, cost)?;
            } else {
                let controller = self.instance(cost)?.controller_seat.clone();
                self.rotate_for_cost(cost, &controller)?;
            }
        }
        let reversal = is_reversal(event);
        if reversal {
            let play = literal(json!({
                "definitionId": definition.id,
                "instanceId": card_id,
                "generation": self.instance(card_id)?.entry_generation,
                "playerSeat": actor,
                "turn": self.state.turn,
            }))?;
            self.state
                .special_card_play_history
                .get_or_insert_default()
                .push(play);
        }
        // A reversal of an entry or a hand reduction records a play of its own.
        let reduction_reversal = reversal && self.reduction_reversal(target_id);
        if definition.identity_class == IdentityClass::Unique {
            self.consume_unique(card_id)?;
        }
        // Junk Food stays only for a Human.
        let stays = set(event.stays_until_end_of_turn)
            && (event.damage_event != Some(EventBehaviorDamageEvent::JunkFood)
                || match target_id.and_then(|id| self.state.instances.get(id)) {
                    Some(target) => self.loyal_to(target, Some("Human"))?,
                    None => false,
                });
        let card = self.instance_mut(card_id)?;
        let mut targets: Vec<String> = match card.event_treatment_targets.take() {
            Some(entries) => entries.into_iter().map(|entry| entry.id).collect(),
            None => target_id
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .into_iter()
                .collect(),
        };
        if let Some(conflict_id) = choices.selected_conflict_id.as_deref().filter(|id| !id.is_empty()) {
            targets.push(conflict_id.to_owned());
        }
        if let Some(cost) = rotation
            && event.ongoing_policy == Some(OngoingCardPolicy::Bureaucratic)
        {
            targets.push(cost.to_owned());
        }
        if let Some(race) = choices.destination_race.as_deref().filter(|race| !race.is_empty()) {
            targets.push(format!("race:{race}"));
        }
        if let Some(cost) = rotation {
            if set(event.monitored_deal)
                || event.ops.iter().any(|op| {
                    matches!(
                        op.op(),
                        "boostNonzeroFromRotationPsi" | "reduceAllFromSelectedPsi"
                    )
                })
            {
                targets.push(cost.to_owned());
            }
        }
        self.search_reaction_card_played(actor, card_id, true)?;
        let op_start = self.state.operations.len();
        self.context.recording_event_effects =
            event.purge_mark_cost.is_some() || set(event.record_effects) || reduction_reversal;
        let committed = (self.state.phase == crate::model::PhaseName::Action
            && self.state.attack_context.is_none())
        .then(|| {
            let generation = self.instance(card_id)?.entry_generation;
            Ok::<_, EngineError>((actor.to_owned(), card_id.to_owned(), generation))
        })
        .transpose()?;
        let prior_search_event =
            std::mem::replace(&mut self.context.committed_search_event, committed);
        let effects = self.play_effects(
            actor,
            card_id,
            event,
            &targets,
            EffectPayment {
                amount: effect_text,
                ordinary: ordinary_for_effect,
                restricted: restricted_for_effect,
                shadow: shadow_for_effect,
                restricted_applied,
                receipts_before,
            },
            (strength.as_ref(), choices),
            &trade,
        )
        .and_then(|()| {
            let joins = set(event.call_for_help)
                && self.context.directed_completion.as_ref().is_some_and(|choice| choice.decline != Some(true));
            if joins { self.apply_directed_join(actor, card_id) } else { Ok(()) }
        })
        .and_then(|()| {
            if set(event.hidden_pressures) && self.context.directed_completion.is_some() {
                let target = target_id.ok_or(EngineError::Invariant("Hidden Pressures: the target"))?;
                self.apply_hidden_pressure(actor, target)
            } else {
                Ok(())
            }
        });
        self.context.recording_event_effects = false;
        self.context.committed_search_event = prior_search_event;
        effects?;
        let mut influence = influence
            + self
                .instance(card_id)?
                .entry_event_choice
                .as_ref()
                .and_then(|choice| choice.additional_influence_paid)
                .map_or(0.0, |paid| paid.0);
        let destiny_enhancement = event.faction_event == Some(crate::model::FactionEventKind::Destiny)
            && event.destiny_mode.is_some_and(|mode| mode.0 == 10.0);
        let founded_isa = event.remaining_tactics == Some(crate::model::IsaOrWorldOrExpendable::Isa)
            && self.instance(card_id)?.converted_card_type.is_some();
        self.move_zone(
            card_id,
            if stays || destiny_enhancement || founded_isa {
                ZoneName::Support
            } else {
                ZoneName::Discard
            },
        )?;
        let card = self.instance_mut(card_id)?;
        if stays {
            card.temporary_until_end_of_turn = true;
        }
        card.face_down = false;
        // These replays read the discard pile, so TypeScript moves the played card to the end.
        let cycled = event.choose_influence.map(wire).transpose()?.is_some_and(|mode| {
            matches!(mode.as_str(), "draw-return" | "return-half" | "reveal-agendas")
        });
        if (cycled
            || event
                .ops
                .iter()
                .any(|op| matches!(op.op(), "blindDiscardToDeck" | "refreshShadowHands")))
            && let Some(card) = self.state.instances.remove(card_id)
        {
            self.state.instances.insert(card_id.to_owned(), card)?;
        }
        let card = self.instance_mut(card_id)?;
        if let Some(applications) = card.entry_promotion_applications.as_ref()
            && applications.generation.0 == card.entry_generation as f64
        {
            influence += applications.amount.0;
            card.entry_promotion_applications = None;
        }
        let summary = format!("{} plays {}.", self.name(actor), definition.name);
        self.log("public", &summary, None)?;
        let paid = PlayCost {
            influence,
            marks_required,
        };
        if !reversal || reduction_reversal {
            let entry = (stays || destiny_enhancement)
                .then(|| self.instance(card_id).map(|card| card.entry_generation))
                .transpose()?;
            let recycled = set(event.solo_flight)
                && strength.as_ref().and_then(|s| s.recycle_id.as_deref()).is_some_and(|id| !id.is_empty());
            let entry = match entry {
                None if recycled => Some(self.instance(card_id)?.entry_generation),
                entry => entry,
            };
            self.record_event_play(actor, card_id, event, &targets, paid, op_start)?;
            if let Some(play) = self.state.event_plays.last_mut() {
                play.source_entry_generation = entry;
                if recycled {
                    play.recycled_to_hand = Some(true);
                }
            }
            if recycled {
                self.move_zone(card_id, ZoneName::Hand)?;
                let key = format!("hand-{card_id}-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let card = self.instance_mut(card_id)?;
                card.face_down = true;
                card.controller_seat = card.owner_seat.clone();
                card.secret_key = key.clone();
                if let Some(play) = self.state.event_plays.last_mut() {
                    play.recycled_hand_key = Some(key);
                }
            }
        }
        if event.recovery_event == Some(crate::model::RecoveryEventKind::NotDead) {
            let generation = self.instance(card_id)?.entry_generation;
            let play = self.state.event_plays.last().map(|play| play.id.clone());
            if let Some(recycle) = self.state.recovery_recycle.as_mut().filter(|r| r.source_id == card_id) {
                recycle.generation = generation;
                recycle.play_id = play;
            }
        }
        self.finish_play_cleanup(card_id)?;
        if set(event.call_for_help)
            && super::participation_grant::participation_choice_flow(self.state.pending.as_ref().and_then(|pending| pending.flow()))
        {
            return Ok(());
        }
        if self.state.round_sneak.as_ref().is_some_and(|sneak| sneak.event_id.as_deref() == Some(card_id)) {
            return self.continue_round_sneak();
        }
        if event.foreign_action.is_some() {
            let last = self.state.event_plays.last().map(|play| play.id.clone());
            let Some(frame) = self.state.foreign_character_action.as_mut().filter(|frame| frame.source_id == card_id) else {
                return rejected("The Puppeteer action grant is missing.");
            };
            frame.event_play_id = last;
            let frame = frame.clone();
            return self.prompt_foreign_character_action(&frame);
        }
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        if set(event.monitored_deal) {
            return self.prompt_monitored_opening();
        }
        if let Some(count) = event.required_draw_cards {
            let generation = self.instance(card_id)?.entry_generation;
            self.state.draw_awards = Some(literal(json!({
                "queue": [{"seatId": actor, "count": count, "sourceId": card_id, "generation": generation}],
                "returnSeat": actor, "after": "event",
            }))?);
            return self.continue_draw_awards();
        }
        if self.state.pending_discard_retrieval.is_some() {
            return self.open_discard_retrieve_responses();
        }
        Ok(())
    }

    // ts: Engine.entryEconomyTargets, the soul kind
    pub(super) fn soul_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut candidates = Vec::new();
        for card in self.state.instances.values() {
            if self.borrow_soul_legal(actor, card)? {
                candidates.push(card);
            }
        }
        Ok(candidates)
    }

    // ts: Engine.entryEconomyTargets, the business and visitor kinds
    pub(crate) fn business_targets(
        &self, actor: &str, source: &CardInstance, visitor: bool,
    ) -> EngineResult<Vec<&CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let event_cost = self.event_influence_cost(actor, source, None)?;
        let hand = self.hand(actor)?;
        let spendable = self.payment_spendable(seat)?;
        let mut candidates = Vec::new();
        for card in &hand {
            let definition = self.def(card)?;
            if card.id == source.id || definition.primary_type != CardType::Character
                || !self.can_sponsor(seat, card, false, true)?
            {
                continue;
            }
            let additional = self.unrest_play_surcharge(actor)?
                + self.shadow_card_surcharge(seat, &definition)? + self.sponsor_text_application(&definition)?;
            if visitor {
                if spendable >= event_cost + additional
                    && definition.identity_class == IdentityClass::Limited
                    && self.loyal_to(card, Some(&seat.race))?
                {
                    candidates.push(*card);
                }
                continue;
            }
            if spendable < event_cost + additional
                || !self.effective_bold_traits(card)?.iter().any(|name| js::contains_word_ignore_ascii_case(name, "corporate"))
                || definition.undefined_influence_cost == Some(true)
                || !definition.printed_cost.is_some_and(|cost| usize::try_from(cost).is_ok_and(|cost| cost <= hand.len().saturating_sub(2)))
                || self.promotion_restriction_allow_starting(card, true)?
            {
                continue;
            }
            candidates.push(*card);
        }
        Ok(candidates)
    }

    fn prepare_business_entry(&mut self, actor: &str, id: &str, visitor: bool) -> EngineResult<bool> {
        let source = self.instance(id)?;
        let soul = self.behavior(source)?.is_some_and(|rule| {
            rule.event.as_ref().and_then(|event| event.entry_economy) == Some(crate::model::EventBehaviorEntryEconomy::Soul)
        });
        let candidates = if soul { self.soul_targets(actor)? } else { self.business_targets(actor, source, visitor)? };
        let (cards, count, flow, prompt, public_prompt) = if let Some(choice) = &source.entry_event_choice {
            if choice.source_generation != source.entry_generation {
                return rejected("That entry target changed.");
            }
            let Some(target) = candidates.into_iter().find(|card| {
                card.id == choice.target_id && card.entry_generation == choice.target_generation
            }) else { return rejected("That entry target changed."); };
            if visitor || soul || choice.costs.is_some() {
                if !visitor && !soul {
                    self.business_discard_ids(actor, id)?;
                }
                return Ok(false);
            }
            let count = self.def(target)?.printed_cost.ok_or(EngineError::Invariant("Business: printed cost"))?;
            if count == 0 {
                let choice = self.instance_mut(id)?.entry_event_choice.as_mut()
                    .ok_or(EngineError::Invariant("Business: selected target"))?;
                choice.costs = Some(Vec::new());
                return Ok(false);
            }
            (self.hand(actor)?.into_iter().filter(|card| card.id != id && card.id != target.id).collect(), count,
                "entry-economy-cost", format!("Choose {count} cards to discard as the sponsorship cost."),
                format!("{} is paying a hand discard cost.", self.name(actor)))
        } else {
            if candidates.is_empty() {
                return rejected("No eligible character can enter from that source.");
            }
            (candidates, 1, "entry-economy-choice", "Choose the character to enter play.".to_owned(),
                format!("{} is choosing a character.", self.name(actor)))
        };
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in cards {
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let partial = json!({
            "questionSourceId":id,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":if soul { "public" } else { "chooser" },"prompt":prompt,"publicPrompt":public_prompt,
            "options":options,"min":count,"max":count,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(),json!(flow)),("sourceId".to_owned(),json!(id)),
            ("generation".to_owned(),json!(source.entry_generation)),
            ("turn".to_owned(),json!(self.state.turn)),("entries".to_owned(),Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(crate) fn finish_business_entry_choice(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, options: &[String],
    ) -> EngineResult<()> {
        let id = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Business: choice source"))?;
        let source = self.must_control_hand(actor, id)?;
        let entry_kind = self.behavior(source)?.and_then(|rule| rule.event.as_ref().and_then(|event| event.entry_economy));
        if !matches!(entry_kind, Some(crate::model::EventBehaviorEntryEconomy::Business | crate::model::EventBehaviorEntryEconomy::Visitor | crate::model::EventBehaviorEntryEconomy::Soul))
            || Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || Some(self.state.turn) != pending.resume.get("turn").and_then(Value::as_i64)
        {
            return rejected("That entry selection changed.");
        }
        let generation = source.entry_generation;
        let entries = pending.resume.get("entries");
        let mut selected = Vec::new();
        for option in options {
            let card = if entry_kind == Some(crate::model::EventBehaviorEntryEconomy::Soul) {
                self.instance(option)?
            } else {
                self.must_control_hand(actor, option)?
            };
            if Some(card.entry_generation) != entries.and_then(|entries| entries.get(option)).and_then(Value::as_i64) {
                return rejected("That entry selection changed.");
            }
            selected.push(IdGeneration { id: option.clone(), generation: card.entry_generation });
        }
        let source = self.instance_mut(id)?;
        if pending.flow() == Some("entry-economy-choice") {
            let [target] = selected.as_slice() else { return rejected("That entry selection changed."); };
            source.entry_event_choice = Some(Box::new(crate::model::CardInstanceEntryEventChoice {
                target_id: target.id.clone(), target_generation: target.generation,
                source_generation: generation, costs: None, additional_influence_paid: None,
            }));
        } else {
            let choice = source.entry_event_choice.as_mut()
                .ok_or_else(|| EngineError::Rejected("Missing entry target.".to_owned()))?;
            choice.costs = Some(selected);
        }
        self.finish_play(actor, id, None)
    }

    fn business_discard_ids(&self, actor: &str, id: &str) -> EngineResult<Vec<String>> {
        let source = self.instance(id)?;
        let Some(choice) = &source.entry_event_choice else { return rejected("Those hand discard costs changed."); };
        let target = self.must_control_hand(actor, &choice.target_id)?;
        let Some(costs) = &choice.costs else { return rejected("Those hand discard costs changed."); };
        if target.entry_generation != choice.target_generation || source.entry_generation != choice.source_generation
            || self.def(target)?.printed_cost.and_then(|cost| usize::try_from(cost).ok()) != Some(costs.len())
        {
            return rejected("Those hand discard costs changed.");
        }
        let mut seen = std::collections::HashSet::new();
        for cost in costs {
            if !seen.insert(cost.id.as_str()) || cost.id == id || cost.id == choice.target_id
                || self.must_control_hand(actor, &cost.id)?.entry_generation != cost.generation
            {
                return rejected("Those hand discard costs changed.");
            }
        }
        Ok(costs.iter().map(|cost| cost.id.clone()).collect())
    }

    pub(crate) fn pay_business_discards(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let costs = self.business_discard_ids(actor, id)?;
        self.with_discard_batch(|engine| {
            for cost in &costs {
                engine.remove_instance(cost, ZoneName::Discard)?;
            }
            Ok(())
        })
    }

    pub(super) fn apply_for_the_good(&mut self, actor: &str) -> EngineResult<()> {
        let amount = whole(2.0 * self.faction_mark_total(faction(&self.state, actor)?, MarkName::Destiny)?,
            "For the Good allowance")?;
        let turn = self.state.turn;
        let id = format!("for-good-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id":id,"turn":turn+1,"amount":amount,"neutralizationsAtEndTurn":turn,
            "countsForInitiative":false,
        }))?;
        self.faction_mut(actor)?.scheduled_influence.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind":"scheduledInfluence","seatId":actor,"amount":amount,"ruleEffectId":id,
        }))
    }

    // ts: Engine.applyEntryEconomy, the business and visitor entries
    pub(super) fn apply_business_entry(&mut self, actor: &str, id: &str, visitor: bool) -> EngineResult<()> {
        let target = self.instance(id)?.entry_event_choice.as_ref()
            .ok_or(EngineError::Invariant("Business: selected target"))?.target_id.clone();
        let seat = faction(&self.state, actor)?;
        let applied = seat.applied_influence;
        let temporary = seat.temporary_influence;
        let zone = if visitor { ZoneName::Support } else { ZoneName::InnerCircle };
        self.sponsor_business_character(actor, &target, zone)?;
        let seat = faction(&self.state, actor)?;
        let additional = seat.applied_influence - applied + temporary - seat.temporary_influence;
        let generation = self.instance(&target)?.entry_generation;
        let choice = self.instance_mut(id)?.entry_event_choice.as_mut()
            .ok_or(EngineError::Invariant("Business: selected target"))?;
        choice.additional_influence_paid = Some(crate::model::JsNumber(additional as f64));
        self.record_benefit(json!({
            "kind":"eventEntry","entryOrigin":"hand","seatId":actor,"amount":1,
            "targetInstanceId":target,"targetEntryGeneration":generation,"sourceInstanceId":id,
        }))?;
        if visitor {
            self.instance_mut(&target)?.temporary_until_end_of_turn = true;
            let restriction = literal(json!({"op": "grantCombatRestriction", "restriction": "no-attack"}))?;
            self.apply_ops(actor, id, &[restriction], std::slice::from_ref(&target))?;
            let identity_key = self.def(self.instance(&target)?)?.identity_key.clone();
            self.state.visitor_discounts.get_or_insert_default().push(crate::model::VisitorDiscounts {
                identity_key,
                turn: self.state.turn + 1,
                amount: 3,
            });
        }
        Ok(())
    }

    // ts: Engine.entryPolicyCandidates
    pub(crate) fn entry_policy_candidates(
        &self,
        actor: &str,
        kind: EntryPolicyEventKind,
    ) -> EngineResult<Vec<crate::model::IdGenerationKey>> {
        let seat = faction(&self.state, actor)?;
        let chart = kind == EntryPolicyEventKind::Chart;
        let (zone, card_type) = if chart { (ZoneName::Deck, CardType::Agenda) } else { (ZoneName::Discard, CardType::Fleet) };
        let mut candidates = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat != actor || card.zone != zone || self.def(card)?.primary_type != card_type {
                continue;
            }
            let mut in_hand = card.clone();
            in_hand.zone = ZoneName::Hand;
            if self.can_sponsor(seat, &in_hand, true, true)? {
                candidates.push(crate::model::IdGenerationKey {
                    id: card.id.clone(),
                    generation: card.entry_generation,
                    key: card.secret_key.clone(),
                });
            }
        }
        Ok(candidates)
    }

    // ts: Engine.entryPolicyEventLegal
    pub(crate) fn entry_policy_event_legal(&self, actor: &str, kind: EntryPolicyEventKind) -> EngineResult<bool> {
        Ok(match kind {
            EntryPolicyEventKind::Circle => true,
            EntryPolicyEventKind::Working => self.working_race_count(actor)? >= 0,
            EntryPolicyEventKind::Chart => {
                !controlled(&self.state.instances, actor).any(|card| card.zone == ZoneName::Agenda)
                    && !self.entry_policy_candidates(actor, kind)?.is_empty()
            }
        })
    }

    // ts: Engine.prepareEntryPolicyEvent
    /// True once it has asked for the cards to enter play.
    fn prepare_entry_policy_event(&mut self, actor: &str, id: &str, kind: EntryPolicyEventKind) -> EngineResult<bool> {
        if !self.entry_policy_event_legal(actor, kind)? {
            return rejected("That entry policy's requirements are not met.");
        }
        if kind == EntryPolicyEventKind::Circle {
            return Ok(false);
        }
        let chart = kind == EntryPolicyEventKind::Chart;
        let candidates = self.entry_policy_candidates(actor, kind)?;
        let max = if chart {
            1
        } else {
            usize::try_from(self.working_race_count(actor)?).unwrap_or(0).min(candidates.len())
        };
        let source = self.instance(id)?;
        if let Some(choice) = &source.entry_policy_choice {
            if choice.generation.0 != source.entry_generation as f64
                || choice.entries.len() > max
                || chart && choice.entries.len() != 1
                || choice.entries.iter().any(|entry| !candidates.contains(entry))
            {
                return rejected("That entry selection changed.");
            }
            return Ok(false);
        }
        let generation = source.entry_generation;
        if max == 0 {
            self.instance_mut(id)?.entry_policy_choice = Some(Box::new(crate::model::CardInstanceEntryPolicyChoice {
                generation: crate::model::JsNumber(generation as f64),
                entries: Vec::new(),
            }));
            return Ok(false);
        }
        let mut options = Vec::new();
        for entry in &candidates {
            options.push(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}));
        }
        let prompt = if chart {
            "Choose an eligible agenda from your deck to put into play as a Major Agenda.".to_owned()
        } else {
            format!("Choose up to {max} eligible discard fleets to return to play.")
        };
        let partial = json!({
            "questionSourceId":id,"chooserSeat":actor,"kind":"target","optional":kind == EntryPolicyEventKind::Working,
            "visibility":if chart { "chooser" } else { "public" },"prompt":prompt,
            "publicPrompt":format!("{} is choosing cards to enter play.",self.name(actor)),
            "options":options,"min":if chart { 1 } else { 0 },"max":max,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(),json!("entry-policy-selection")),
            ("sourceId".to_owned(),json!(id)),
            ("generation".to_owned(),json!(generation)),
            ("entries".to_owned(),json!(candidates)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the entry-policy-selection answer
    pub(crate) fn finish_entry_policy_selection(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, option_ids: &[String],
    ) -> EngineResult<()> {
        let id = match pending.resume.get("sourceId") {
            Some(Value::String(id)) => id.clone(),
            _ => String::new(),
        };
        let Some(source) = self.state.instances.get(&id).filter(|source| {
            source.controller_seat == actor && source.zone == ZoneName::Hand
                && Some(source.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
        }) else {
            return rejected("That event changed.");
        };
        let generation = crate::model::JsNumber(source.entry_generation as f64);
        let offered = pending.resume.get("entries").and_then(Value::as_array);
        let mut entries = Vec::new();
        for option in option_ids {
            let Some(value) = offered.into_iter().flatten()
                .find(|value| value.get("id").and_then(Value::as_str) == Some(option.as_str()))
            else {
                return rejected("Choose an offered card.");
            };
            entries.push(literal::<crate::model::IdGenerationKey>(value.clone())?);
        }
        self.instance_mut(&id)?.entry_policy_choice =
            Some(Box::new(crate::model::CardInstanceEntryPolicyChoice { generation, entries }));
        self.finish_play(actor, &id, None)
    }

    // ts: Engine.applyEntryPolicyEvent
    pub(super) fn apply_entry_policy_event(&mut self, actor: &str, id: &str, kind: EntryPolicyEventKind) -> EngineResult<()> {
        if !self.entry_policy_event_legal(actor, kind)? {
            return rejected("That entry policy changed.");
        }
        if kind == EntryPolicyEventKind::Circle {
            let agendas: Vec<String> = self.state.instances.values()
                .filter(|card| card.zone == ZoneName::Agenda)
                .map(|card| card.id.clone())
                .collect();
            for agenda in agendas {
                let key = self.def(self.instance(&agenda)?)?.identity_key.clone();
                let effect = format!("unique-agenda-{}", self.state.next_serial);
                self.state.next_serial += 1;
                self.state.unique_agenda_effects.get_or_insert_default()
                    .push(literal(json!({"id": effect, "key": key}))?);
                let keys = self.state.unique_agenda_keys.get_or_insert_default();
                if !keys.contains(&key) {
                    keys.push(key);
                }
                self.consume_unique(&agenda)?;
                self.record_benefit(json!({"kind": "uniqueAgenda", "seatId": actor, "amount": 1, "ruleEffectId": effect}))?;
            }
            return Ok(());
        }
        let chart = kind == EntryPolicyEventKind::Chart;
        let entries = self.instance(id)?.entry_policy_choice.as_ref()
            .ok_or(EngineError::Invariant("applyEntryPolicyEvent: the selection"))?
            .entries.clone();
        for entry in entries {
            if chart {
                self.enter_play_by(&entry.id, ZoneName::Agenda, actor, actor, super::entry::EntryMethod::PutIntoPlay)?;
                let card = self.instance_mut(&entry.id)?;
                card.major_agenda_generation = Some(crate::model::JsNumber(card.entry_generation as f64));
            } else {
                self.enter_play_by(&entry.id, ZoneName::Support, actor, actor, super::entry::EntryMethod::ReturnToPlay)?;
                let generation = self.instance(&entry.id)?.entry_generation;
                self.record_benefit(json!({
                    "kind": "eventEntry", "entryOrigin": "discard", "seatId": actor, "amount": 1,
                    "targetInstanceId": entry.id, "targetEntryGeneration": generation, "sourceInstanceId": id,
                }))?;
            }
        }
        if chart {
            self.shuffle_owned_deck(actor, "charting-course")?;
        }
        Ok(())
    }

    /// The effects of `finishPlay`, between its recording flags.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn play_effects(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        targets: &[String],
        payment: EffectPayment,
        (strength, choices): (Option<&StrengthChoice>, &PlayChoices),
        trade: &[(String, bool)],
    ) -> EngineResult<()> {
        if (event.conflict_modifier == Some(crate::model::ConflictModifierKind::Demons)
            || event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Soul)
            || matches!(
                event.faction_event,
                Some(crate::model::FactionEventKind::Delegate | crate::model::FactionEventKind::Resigned)
            ))
            && let Some(id) = choices.rotation_cost_id.as_deref().filter(|id| !id.is_empty())
        {
            let payer = self.instance(id)?;
            let mut receipt = Map::from_iter([
                ("kind".into(), json!("eventRotation")),
                ("rotationBefore".into(), json!(false)),
                ("seatId".into(), json!(actor)),
                ("amount".into(), json!(1)),
                ("targetInstanceId".into(), json!(id)),
                ("targetEntryGeneration".into(), json!(payer.entry_generation)),
                ("effectTurn".into(), json!(self.state.turn)),
                ("sourceInstanceId".into(), json!(card_id)),
            ]);
            if let Some(sequence) = payer.rotation_sequence {
                receipt.insert("effectSequence".into(), json!(sequence));
            }
            self.record_benefit(Value::Object(receipt))?;
        }
        // ts: Engine.finishPlay, a business entry's hand discards
        if event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Business) {
            let costs = self.instance(card_id)?.entry_event_choice.as_ref()
                .and_then(|choice| choice.costs.clone())
                .ok_or(EngineError::Invariant("Business: selected discards"))?;
            for cost in costs {
                let generation = self.instance(&cost.id)?.entry_generation;
                self.record_benefit(json!({
                    "kind": "handDiscard", "entryOrigin": "hand", "seatId": actor, "amount": 1,
                    "targetInstanceId": cost.id, "targetEntryGeneration": generation, "sourceInstanceId": card_id,
                }))?;
            }
        }
        let control = event.conflict_control.map(wire).transpose()?;
        let records_application = is_reversal(event)
            || event.ongoing_policy == Some(OngoingCardPolicy::Taunts)
            || event.participant_tactic.is_some()
            || event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Liberating)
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
                .skip(payment.receipts_before)
                .filter(|receipt| receipt.actor == actor)
                .cloned()
                .collect();
            let refunds = refundable_payment_tail(&tail, payment.amount - payment.shadow)?;
            self.record_benefit(json!({
                "kind": "effectTextApplication",
                "seatId": actor,
                "amount": whole(payment.amount, "an effect cost")?,
                "ordinaryApplied": whole(payment.ordinary, "an ordinary payment")?,
                "temporaryApplied": whole(payment.amount - payment.ordinary - payment.restricted - payment.shadow, "a temporary payment")?,
                "restrictedApplied": payment.restricted_applied,
                "applicationPayments": refunds,
                "effectTurn": self.state.turn,
            }))?;
        }
        if let Some(plan) = &choices.selection {
            self.apply_event_selection(actor, card_id, plan)?;
        }
        if let Some(spec) = &event.ability_trade {
            let ability = wire(spec.ability)?;
            for (recipient, qualifies) in trade {
                if *qualifies {
                    let boost = json!({"op":"continuousAbility","ability":ability,"amount":1,
                        "until":"endOfTurn","requiresExistingPsi":ability == "psi"});
                    self.apply_ops(actor, card_id, &[literal(boost)?], std::slice::from_ref(recipient))?;
                }
                for penalty in &spec.penalties {
                    let op = json!({"op":"continuousAbility","ability":penalty,"amount":-1,"until":"endOfTurn"});
                    self.apply_ops(actor, card_id, &[literal(op)?], std::slice::from_ref(recipient))?;
                }
            }
            for (recipient, _) in trade {
                self.check_neutralization(recipient)?;
            }
        }
        if let (Some(mark), Some(source)) = (event.purge_mark_cost, choices.mark_source_id.as_ref())
        {
            let holders: Vec<String> =
                self.event_mark_cost_sources(actor, event)?.iter().map(|card| card.id.clone()).collect();
            self.pay_purge_cost(actor, card_id, mark, &holders, Some(source))?;
        }
        if set(event.solo_flight)
            && let Some(recycle) = strength.and_then(|s| s.recycle_id.as_deref()).filter(|id| !id.is_empty())
        {
            let discarded = self.state.instances.get(recycle).filter(|entry| {
                entry.zone == ZoneName::Hand && self.zone_seat(entry) == actor && entry.id != card_id
            });
            let Some(discarded) = discarded else {
                return rejected("That card cannot return Solo Flight to hand.");
            };
            let id = discarded.id.clone();
            self.move_zone(&id, ZoneName::Discard)?;
            let discarded = self.instance_mut(&id)?;
            discarded.face_down = false;
            discarded.controller_seat = discarded.owner_seat.clone();
            let generation = discarded.entry_generation;
            self.record_benefit(json!({
                "kind": "handDiscard", "seatId": actor, "amount": 1, "targetInstanceId": id,
                "targetEntryGeneration": generation,
            }))?;
        }
        let variable = choices.variable_amount;
        if let (Some(spec), Some(strength)) = (event.conflict_strength.as_ref(), strength) {
            let card = self.instance(card_id)?;
            let rotation = choices.rotation_cost_id.as_deref();
            let amount = self.event_strength_amount(actor, card, &spec.amount, variable, rotation, strength.ability.as_deref())?;
            let mut op = Map::new();
            op.insert("op".to_owned(), Value::from("conflictStrength"));
            op.insert("role".to_owned(), Value::from(wire(strength.role)?));
            if let Some(side) = strength.side_seat.as_deref() {
                op.insert("sideSeat".to_owned(), Value::from(side));
            }
            op.insert(
                "amount".to_owned(),
                Value::from(whole(amount, "an applied strength")?),
            );
            self.apply_ops(actor, card_id, &[literal(Value::Object(op))?], targets)?;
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
        if let Some(kind) = event.participation_event.filter(|kind| *kind != EventBehaviorParticipationEvent::AboveItAll) {
            let (target, conflict) = match kind {
                EventBehaviorParticipationEvent::Abyss => (None, None),
                EventBehaviorParticipationEvent::Vip => (None, targets.first().map(String::as_str)),
                EventBehaviorParticipationEvent::AboveItAll
                | EventBehaviorParticipationEvent::SacrificePlay
                | EventBehaviorParticipationEvent::FightLegends => {
                    (targets.first().map(String::as_str), choices.selected_conflict_id.as_deref())
                }
            };
            self.add_participation_event_policy(actor, card_id, wire(kind)?.as_str(), target, conflict)?;
            if kind == EventBehaviorParticipationEvent::SacrificePlay {
                let target = target.ok_or(EngineError::Invariant("a sacrifice play without its target"))?.to_owned();
                let card = self.instance(&target)?;
                let definition = self.def(card)?;
                let amount = self.reader().current_ability(card, &definition, AbilityName::Leadership)?;
                let grant = literal(json!({
                    "op": "continuousAbility", "ability": "leadership", "amount": crate::model::JsNumber(amount), "until": "endOfTurn",
                }))?;
                self.apply_ops(actor, card_id, &[grant], &[target])?;
            }
        }
        if let Some(kind) = event.damage_event {
            self.apply_damage_event(actor, card_id, kind, targets, choices)?;
        }
        if let Some(mode) = event.choose_influence {
            let paid = variable.unwrap_or_default();
            let rotation = choices.rotation_cost_id.as_deref();
            self.apply_chosen_influence(actor, card_id, mode, paid, targets, rotation)?;
        }
        // ts: the chosen conversion follows the printed ops as one convertMark.
        let conversion = match choices.conversion_to {
            Some(to) => {
                let from = if set(event.ambassador_destiny_conversion) || to == MarkName::Doom {
                    MarkName::Destiny
                } else {
                    MarkName::Doom
                };
                let amount = choices.conversion_amount.unwrap_or(1.0);
                Some(literal::<EffectOp>(json!({"op": "convertMark", "from": from, "to": to, "amount": crate::model::JsNumber(amount)}))?)
            }
            None => None,
        };
        if let Some(spec) = event.variable_influence.as_ref() {
            let paid = variable.ok_or(EngineError::Invariant("a variable event without its amount"))?;
            // A faction target is a seat, and only a character's ability is read.
            let target = match targets.first().and_then(|id| self.state.instances.get(id)) {
                Some(target) => target,
                None => self.instance(card_id)?,
            };
            let mut ops = event.ops.clone();
            ops.extend(conversion);
            ops.push(self.variable_influence_op(spec, target, paid)?);
            return self.apply_ops(actor, card_id, &ops, targets);
        }
        let round_event = event.ops.iter().any(|op| op.op() == "roundEvent");
        if choices.signed_amount.is_none() && choices.participant_role.is_none() && conversion.is_none() && !round_event {
            return self.apply_ops(actor, card_id, &event.ops, targets);
        }
        // ts: the signed amount and the participant role replace their ops' printed fields.
        let mut ops = Vec::with_capacity(event.ops.len());
        for op in &event.ops {
            let (key, value) = match (op.op(), choices.signed_amount, choices.participant_role) {
                ("adjustUnrest" | "adjustTension" | "adjustTensionFromTargetRace", Some(amount), _) => {
                    ("amount", json!(amount))
                }
                ("boostConflictParticipantCharacters", _, Some(role)) => ("role", json!(wire(role)?)),
                // ts: `{...op, amount: variableAmount}`
                ("roundEvent", ..) if variable.is_some() => ("amount", json!(variable.map(crate::model::JsNumber))),
                _ => {
                    ops.push(op.clone());
                    continue;
                }
            };
            let mut value_op = serde_json::to_value(op)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            if let Some(fields) = value_op.as_object_mut() {
                fields.insert(key.to_owned(), value);
            }
            ops.push(literal(value_op)?);
        }
        ops.extend(conversion);
        self.apply_ops(actor, card_id, &ops, targets)
    }

    // ts: Engine.finishPlayWithBudgetQuote, its signedDelta prompt
    fn prompt_event_signed_amount(
        &mut self,
        actor: &str,
        card_id: &str,
        event: &EventBehavior,
        target_id: Option<&str>,
        destination_race: Option<&str>,
    ) -> EngineResult<()> {
        let mut magnitude = 1.0;
        for op in &event.ops {
            if matches!(op.op(), "adjustUnrest" | "adjustTension" | "adjustTensionFromTargetRace") {
                let value = serde_json::to_value(op)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                if let Some(amount) = value.get("amount").and_then(Value::as_f64) {
                    magnitude = amount.abs();
                }
                break;
            }
        }
        let magnitude = whole(magnitude, "a signed amount")?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "signed-delta", "optional": false, "visibility": "public",
                "prompt": format!("Choose +{magnitude} or −{magnitude}."),
                "publicPrompt": format!("{} is choosing a signed amount.", self.name(actor)),
                "options": [
                    {"id": format!("delta:+{magnitude}"), "label": format!("+{magnitude}")},
                    {"id": format!("delta:-{magnitude}"), "label": format!("−{magnitude}")},
                ],
                "min": 1, "max": 1,
            }),
            literal(json!({
                "flow": "signed-delta", "instanceId": card_id, "targetId": target_id.unwrap_or(""),
                "mode": "event", "destinationRace": destination_race.unwrap_or(""),
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the signed-delta answer of an event
    // ts: Engine.resolveOptionNative, the event-ambassador-conversion and event-mark-conversion answers
    pub(crate) fn answer_event_conversion(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source, target) = (text("instanceId"), text("targetId"));
        let same = |id: &str, key: &str| {
            self.state.instances.get(id).is_some_and(|card| pending.resume.get(key).and_then(Value::as_i64) == Some(card.entry_generation))
        };
        let current = same(&source, "sourceGeneration") && same(&target, "targetGeneration");
        let ambassador = pending.resume.get("flow").and_then(Value::as_str) == Some("event-ambassador-conversion");
        let choices = if ambassador {
            if !current || faction(&self.state, actor)?.ambassador_instance_id.as_deref() != Some(target.as_str()) {
                return rejected("That ambassador conversion refers to an earlier entry.");
            }
            let mut parts = option.split(':');
            // ts: `Number(amount)`; an amount that is not a number fails the conversion check.
            let amount = parts.next().and_then(|amount| amount.parse::<f64>().ok()).unwrap_or(f64::NAN);
            let to = parts.next().and_then(|to| literal::<MarkName>(json!(to)).ok());
            PlayChoices { conversion_to: to, conversion_amount: Some(amount), ..PlayChoices::default() }
        } else {
            if !current {
                return rejected("That conversion refers to an earlier entry.");
            }
            let to = match option {
                "doom" => MarkName::Doom,
                "destiny" => MarkName::Destiny,
                _ => return rejected("Choose Doom or Destiny."),
            };
            PlayChoices { conversion_to: Some(to), ..PlayChoices::default() }
        };
        self.finish_play_with(actor, &source, Some(target.as_str()), &choices)
    }

    pub(crate) fn answer_event_signed_amount(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        // ts: `/^delta:([+-]?\d+)$/`, else 0.
        let amount = option
            .strip_prefix("delta:")
            .filter(|digits| {
                let digits = digits.strip_prefix(['+', '-']).unwrap_or(digits);
                !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
            })
            .and_then(|digits| digits.parse::<i64>().ok())
            .unwrap_or(0);
        let (instance, target) = (text("instanceId"), text("targetId"));
        let race = text("destinationRace");
        let choices = PlayChoices {
            signed_amount: Some(amount),
            destination_race: (!race.is_empty()).then_some(race),
            ..PlayChoices::default()
        };
        self.finish_play_with(actor, &instance, (!target.is_empty()).then_some(target.as_str()), &choices)
    }

    // ts: Engine.resolveOptionNative, the tension-destination answer of an event
    pub(crate) fn answer_event_tension_destination(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let race = option.strip_prefix("race:").unwrap_or(option).to_owned();
        let (instance, target) = (text("instanceId"), text("targetId"));
        let choices = PlayChoices { destination_race: Some(race), ..PlayChoices::default() };
        self.finish_play_with(actor, &instance, (!target.is_empty()).then_some(target.as_str()), &choices)
    }

    // ts: Engine.finishPlayWithBudgetQuote, its ambassadorAttackRebuke choice
    /// True once it has prompted for the attack.
    fn prompt_rebuke_attack(&mut self, actor: &str, card_id: &str, target_id: Option<&str>) -> EngineResult<bool> {
        let attacks: Vec<(String, String, i64)> = self
            .rebuke_attacks(actor, target_id)?
            .into_iter()
            .map(|attack| (attack.id.clone(), attack.attacker_id.clone(), attack.damage))
            .collect();
        if attacks.is_empty() {
            return rejected("No eligible attack on your ambassador remains.");
        }
        let card = self.instance(card_id)?;
        let Some(selected) = card.selected_attack_id.as_deref().filter(|id| !id.is_empty()) else {
            if let [(only, _, _)] = attacks.as_slice() {
                let only = only.clone();
                self.instance_mut(card_id)?.selected_attack_id = Some(only);
                return Ok(false);
            }
            let mut options = Vec::new();
            for (id, attacker, damage) in &attacks {
                let name = &self.def(self.instance(attacker)?)?.name;
                let inflict = damage.saturating_add(1).div_euclid(2);
                options.push(json!({
                    "id": id,
                    "label": format!("{name}: {damage} damage to your ambassador; inflict {inflict}"),
                }));
            }
            let generation = card.entry_generation;
            let target_generation = target_id
                .and_then(|id| self.state.instances.get(id))
                .map(|target| target.entry_generation);
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("rebuke-attack"));
            resume.insert("sourceId".to_owned(), json!(card_id));
            resume.insert("generation".to_owned(), json!(generation));
            if let Some(target_id) = target_id {
                resume.insert("targetId".to_owned(), json!(target_id));
            }
            if let Some(target_generation) = target_generation {
                resume.insert("targetGeneration".to_owned(), json!(target_generation));
            }
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose the attack to rebuke.",
                    "publicPrompt": format!("{} is choosing an attack to rebuke.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(true);
        };
        if !attacks.iter().any(|(id, _, _)| id == selected) {
            return rejected("That attack occurrence is no longer eligible.");
        }
        Ok(false)
    }

    // ts: Engine.resolveOptionNative, the rebuke-attack answer
    pub(crate) fn answer_rebuke_attack(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let current = |id: &str, key: &str| {
            self.state.instances.get(id).is_some_and(|card| {
                Some(card.entry_generation) == pending.resume.get(key).and_then(Value::as_i64)
            })
        };
        if !current(&source_id, "generation")
            || !current(&target_id, "targetGeneration")
            || !self.rebuke_attacks(actor, Some(&target_id))?.iter().any(|attack| attack.id == option)
        {
            return rejected("That attack choice changed.");
        }
        self.instance_mut(&source_id)?.selected_attack_id = Some(option.to_owned());
        self.finish_play(actor, &source_id, Some(&target_id))
    }

    // ts: Engine.applyOps, the ambassadorAttackDamage op
    pub(crate) fn ambassador_attack_damage(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let selected = self.instance(source_id)?.selected_attack_id.clone();
        let Some((attacker, damage)) = self
            .rebuke_attacks(actor, targets.first().map(String::as_str))?
            .into_iter()
            .find(|attack| Some(&attack.id) == selected.as_ref())
            .map(|attack| (attack.attacker_id.clone(), attack.damage))
        else {
            return rejected("That ambassador attack is no longer eligible.");
        };
        let op: EffectOp = literal(json!({
            "op": "dealDamage", "amount": damage.saturating_add(1).div_euclid(2), "attack": false,
        }))?;
        self.apply_ops(actor, source_id, &[op], &[attacker])
    }

    // ts: Engine.beginPlayWithBudgetQuote, its chooseSpecies prompt
    fn prompt_species(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let options: Vec<Value> = self
            .non_aligned_species()
            .into_iter()
            .map(|name| json!({"id": format!("species:{name}"), "label": name}))
            .collect();
        let generation = self.instance(card_id)?.entry_generation;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": "Choose a Non-Aligned species.",
                "publicPrompt": format!("{} is choosing a Non-Aligned species.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            literal(json!({"flow": "target", "instanceId": card_id, "mode": "event", "sourceGeneration": generation}))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.canRotateCard(card, actor, "effect")
    /// A foreign character takes its controller's cost checks; a foreign fleet or location the
    /// shared forced-rotation checks.
    fn can_rotate_for_effect_by(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if card.controller_seat == actor {
            return self.can_rotate_card_for_effect(card);
        }
        if self.def(card)?.primary_type == CardType::Character {
            return self.can_rotate_card_for_cost(card);
        }
        self.can_effect_rotate_fleet(actor, card)
    }

    // ts: Engine.applyOps, the rotateSpecies op
    pub(crate) fn rotate_species(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let species = targets
            .first()
            .map(|target| target.strip_prefix("species:").unwrap_or(target))
            .unwrap_or_default()
            .to_owned();
        if !self.non_aligned_species().contains(&species.as_str()) {
            return rejected("Choose a Non-Aligned species.");
        }
        let mut recipients = Vec::new();
        for target in self.state.instances.values() {
            if self.in_play(target) && self.is_species_member(target, &species)? {
                recipients.push(target.id.clone());
            }
        }
        for id in recipients {
            let target = self.instance(&id)?;
            if target.rotated || target.neutralized || !self.can_rotate_for_effect_by(actor, target)? {
                continue;
            }
            if self.effect_application_allows(&id)? {
                self.rotate_location_for_effect(&id, actor)?;
            }
            let target = self.instance(&id)?;
            self.record_benefit(json!({
                "kind": "forcedRotation", "seatId": target.controller_seat, "amount": 1,
                "targetInstanceId": id, "targetEntryGeneration": target.entry_generation,
                "effectSequence": target.rotation_sequence, "effectTurn": self.state.turn,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.finishPlayWithBudgetQuote, its chooseParticipantRole prompt
    fn prompt_event_participant_role(&mut self, actor: &str, card_id: &str, target_id: &str) -> EngineResult<()> {
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Which characters gain +1 Intrigue?",
                "publicPrompt": format!("{} is choosing which participants to boost.", self.name(actor)),
                "options": [
                    {"id": "support", "label": "All supporting characters"},
                    {"id": "oppose", "label": "All opposing characters"},
                ],
                "min": 1, "max": 1,
            }),
            literal(json!({"flow": "event-participant-role", "instanceId": card_id, "targetId": target_id}))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the event-participant-role answer
    // ts: Engine.resolveOptionNative, the after-attack-role answer
    pub(crate) fn answer_after_attack_role(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let generation = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let source_current = self
            .state
            .instances
            .get(&source_id)
            .is_some_and(|card| generation("generation") == Some(card.entry_generation));
        let target_current = self
            .state
            .instances
            .get(&target_id)
            .is_some_and(|card| generation("targetGeneration") == Some(card.entry_generation));
        let choice = if target_current {
            self.after_attack_choices(actor, Some(&target_id))?
                .into_iter()
                .find(|(id, _)| id == option)
        } else {
            None
        };
        let (true, Some((_, choice))) = (source_current, choice) else {
            return rejected("That role choice changed.");
        };
        self.instance_mut(&source_id)?.selected_participation = Some(Box::new(choice));
        self.finish_play_with(actor, &source_id, Some(target_id.as_str()), &PlayChoices::default())
    }

    pub(crate) fn answer_event_participant_role(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        // ts: `optionIds[0] as "support" | "oppose"`; any other answer reaches the effect unchecked.
        let role = match option {
            "support" => SupportOrOppose::Support,
            "oppose" => SupportOrOppose::Oppose,
            _ => return Err(EngineError::Unsupported("event-participant-role: another role")),
        };
        let (instance, target) = (text("instanceId"), text("targetId"));
        let choices = PlayChoices { participant_role: Some(role), ..PlayChoices::default() };
        self.finish_play_with(actor, &instance, Some(target.as_str()), &choices)
    }

    // ts: Engine.applyOps, the boostConflictParticipantCharacters op
    pub(crate) fn boost_conflict_participants(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(conflict) = targets
            .first()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == *id))
        else {
            return rejected("Choose a conflict.");
        };
        let role = op.get("role").and_then(Value::as_str);
        let mut ids: Vec<String> = Vec::new();
        for entry in &conflict.commitments {
            if role == wire(entry.role).ok().as_deref() && !ids.contains(&entry.instance_id) {
                ids.push(entry.instance_id.clone());
            }
        }
        let boost: EffectOp = literal(json!({
            "op": "continuousAbility", "ability": op.get("ability"), "amount": op.get("amount"),
            "until": "endOfTurn",
        }))?;
        for id in ids {
            let Some(target) = self.state.instances.get(&id) else { continue };
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
                continue;
            }
            self.apply_ops(actor, source_id, std::slice::from_ref(&boost), std::slice::from_ref(&id))?;
        }
        Ok(())
    }

    // ts: Engine.applyDamageEvent
    /// Junk Food on a Pak'ma'ra is not translated.
    fn apply_damage_event(
        &mut self,
        actor: &str,
        card_id: &str,
        kind: EventBehaviorDamageEvent,
        targets: &[String],
        choices: &PlayChoices,
    ) -> EngineResult<()> {
        let payer = choices
            .rotation_cost_id
            .as_deref()
            .filter(|id| !id.is_empty());
        let target = targets
            .first()
            .ok_or(EngineError::Unsupported("applyDamageEvent: no target"))?;
        let damage = match kind {
            EventBehaviorDamageEvent::Fireball => choices
                .variable_amount
                .ok_or(EngineError::Unsupported("applyDamageEvent: no payment"))?,
            EventBehaviorDamageEvent::KillThemAll => {
                let payer = self.instance(
                    payer.ok_or(EngineError::Unsupported("applyDamageEvent: no payer"))?,
                )?;
                2.0 * self.reader().current_ability(
                    payer,
                    &*self.def(payer)?,
                    AbilityName::Military,
                )?
            }
            EventBehaviorDamageEvent::JunkFood
                if self.loyal_to(self.instance(target)?, Some("Human"))? =>
            {
                return self.boost_highest_abilities(actor, card_id, target);
            }
            EventBehaviorDamageEvent::JunkFood => {
                if self.is_species_member(self.instance(target)?, "Pak'ma'ra")? { 2.0 } else { 1.0 }
            }
            EventBehaviorDamageEvent::ChosenOnes => {
                let payer = payer.ok_or(EngineError::Unsupported("applyDamageEvent: no payer"))?;
                self.set_direct_neutralization(actor, card_id, payer, true)?;
                let removal = if self.loyal_to(self.instance(target)?, Some("Neutral"))? {
                    "removeFromGame"
                } else {
                    "discardEnhancementReversibly"
                };
                let op = literal(json!({ "op": removal }))?;
                return self.apply_ops(actor, card_id, &[op], std::slice::from_ref(target));
            }
            EventBehaviorDamageEvent::TacticalNuke => {
                let seat = faction(&self.state, actor)?;
                let ambassador = self
                    .ambassador_card(seat)
                    .ok_or(EngineError::Unsupported("applyDamageEvent: no ambassador"))?;
                self.reader().current_ability(
                    ambassador,
                    &*self.def(ambassador)?,
                    AbilityName::Leadership,
                )? + 3.0
            }
        };
        let op = literal(json!({
            "op": "dealDamage",
            "amount": whole(damage, "an event's damage")?,
            "attack": false,
        }))?;
        self.apply_ops(actor, card_id, &[op], std::slice::from_ref(target))?;
        if kind != EventBehaviorDamageEvent::KillThemAll {
            return Ok(());
        }
        // The sacrificed fleet goes with every leader it had.
        let fleet = payer
            .ok_or(EngineError::Unsupported("applyDamageEvent: no payer"))?
            .to_owned();
        let leaders: Vec<String> = leaders_for_fleet(&self.state, &fleet)
            .iter()
            .map(|leader| leader.id.clone())
            .collect();
        self.with_discard_batch(|engine| {
            for id in leaders.iter().chain(std::iter::once(&fleet)) {
                if engine.in_play(engine.instance(id)?) {
                    let op = literal(json!({ "op": "discardEnhancementReversibly" }))?;
                    engine.apply_ops(actor, card_id, &[op], std::slice::from_ref(id))?;
                }
            }
            Ok(())
        })
    }

    /// Junk Food on a Human: +3 to each of the highest abilities.
    fn boost_highest_abilities(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: &str,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let definition = self.def(target)?;
        let mut values = Vec::new();
        for ability in crate::model::ABILITIES {
            values.push((
                ability,
                self.reader()
                    .current_ability(target, &definition, ability)?,
            ));
        }
        let highest = values
            .iter()
            .fold(f64::NEG_INFINITY, |best, (_, value)| js::max(best, *value));
        for (ability, value) in values {
            if value == highest {
                let op = literal(json!({
                    "op": "continuousAbility",
                    "ability": ability,
                    "amount": 3,
                    "until": "endOfTurn",
                    "requiresExistingPsi": ability == AbilityName::Psi,
                }))?;
                self.apply_ops(actor, card_id, &[op], &[target_id.to_owned()])?;
            }
        }
        Ok(())
    }

    /// The effects `finishPlay` takes from a chosen influence amount.
    fn apply_chosen_influence(
        &mut self,
        actor: &str,
        card_id: &str,
        mode: EventBehaviorChooseInfluence,
        paid: f64,
        targets: &[String],
        rotation_cost_id: Option<&str>,
    ) -> EngineResult<()> {
        match wire(mode)?.as_str() {
            "hire-raiders" => {
                let damage = literal(json!({
                    "op": "dealDamage",
                    "amount": whole(paid, "a hired raid")?,
                    "attack": false,
                }))?;
                self.apply_ops(actor, card_id, &[damage], targets)?;
                let doom = literal(json!({ "op": "addMark", "mark": "doom", "amount": 1 }))?;
                let payer = rotation_cost_id
                    .ok_or(EngineError::Invariant("Hire Raiders without a character"))?;
                self.apply_ops(actor, card_id, &[doom], &[payer.to_owned()])
            }
            "over-brink" => {
                let amount = whole((paid / 4.0).floor(), "elder influence")?;
                let ops = [
                    literal(json!({ "op": "gainShadowInfluence", "amount": amount }))?,
                    literal(json!({ "op": "gainVorlonInfluence", "amount": amount }))?,
                ];
                self.apply_ops(actor, card_id, &ops, &[])
            }
            "next-turn-investment" => {
                let op = literal(json!({
                    "op": "scheduleTemporaryInfluence",
                    "amount": whole((paid / 3.0).floor(), "a next-turn gain")?,
                }))?;
                self.apply_ops(actor, card_id, &[op], &[])
            }
            "restore-services" => {
                let amount = whole(paid, "restricted restoration")?;
                let generation = self.instance(card_id)?.entry_generation;
                let turn = self.state.turn;
                let id = format!("restricted-restoration-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let seat = self.faction_mut(actor)?;
                seat.applied_influence -= amount;
                seat.restricted_restorations
                    .get_or_insert_default()
                    .push(FactionStateRestrictedRestorations {
                        id: id.clone(),
                        source_id: card_id.to_owned(),
                        source_generation: generation,
                        remaining: amount,
                        turn,
                    });
                self.record_benefit(json!({
                    "kind": "restrictedRestoration",
                    "seatId": actor,
                    "amount": amount,
                    "ruleEffectId": id,
                }))
            }
            "aid-shadow" => self.apply_elder_aid(actor, card_id, ShadowOrVorlon::Shadow, paid),
            "aid-vorlon" => self.apply_elder_aid(actor, card_id, ShadowOrVorlon::Vorlon, paid),
            kind @ ("draw-return" | "return-half" | "reveal-agendas") => {
                let op = literal(json!({ "op": "paidDeckCycle", "kind": kind, "amount": paid }))?;
                self.apply_ops(actor, card_id, &[op], &[])
            }
            // Fireball's damage and Military Strength's side are applied elsewhere.
            _ => Ok(()),
        }
    }

    /// Aid to an elder race: influence that lasts only for the turn, unless it is locked.
    fn apply_elder_aid(
        &mut self,
        actor: &str,
        card_id: &str,
        elder: ShadowOrVorlon,
        paid: f64,
    ) -> EngineResult<()> {
        if self.state.shadow_vorlon_influence_locked {
            return Ok(());
        }
        let amount = whole((paid / 2.0).floor(), "elder aid")?;
        let shadow = elder == ShadowOrVorlon::Shadow;
        let before = self.state.operations.len();
        let mut entry = literal::<crate::model::TemporaryElderInfluence>(json!({
            "elder": elder,
            "amount": amount,
            "turn": self.state.turn,
        }))?;
        let op = literal(json!({
            "op": if shadow { "gainShadowInfluence" } else { "gainVorlonInfluence" },
            "amount": amount,
        }))?;
        let index = self.state.temporary_elder_influence.get_or_insert_default().len();
        self.state
            .temporary_elder_influence
            .get_or_insert_default()
            .push(entry.clone());
        self.apply_ops(actor, card_id, &[op], &[])?;
        let wanted = if shadow {
            OperationKind::ShadowInfluence
        } else {
            OperationKind::VorlonInfluence
        };
        if let Some(operation) = self
            .state
            .operations
            .iter_mut()
            .skip(before)
            .find(|operation| operation.kind == wanted)
        {
            operation.temporary_elder = Some(true);
            entry.amount = operation.amount;
            entry.operation_id = Some(operation.id.clone());
            if let Some(slot) = self
                .state
                .temporary_elder_influence
                .get_or_insert_default()
                .get_mut(index)
            {
                *slot = entry;
            }
        }
        Ok(())
    }

    // ts: the event mode prompt of Engine.beginPlayWithBudgetQuote
    fn prompt_event_mode(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let modes = self.event_modes(actor, card)?;
        if modes.is_empty() {
            return rejected("No legal mode is available.");
        }
        let generation = card.entry_generation;
        let options: Vec<Value> = modes
            .iter()
            .map(|mode| json!({ "id": mode.id, "label": mode.label }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose how to play this event.",
            "publicPrompt": format!("{} is choosing an event mode.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("event-mode")),
            ("instanceId".to_owned(), json!(card_id)),
            ("generation".to_owned(), json!(generation)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the "event-mode" flow of Engine.resolveOptionNative
    pub(crate) fn finish_event_mode(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let id = pending
            .resume
            .get("instanceId")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("an event mode without its card"))?;
        let card = self.must_control_hand(actor, id)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || !self
                .event_modes(actor, card)?
                .iter()
                .any(|mode| mode.id == option)
        {
            return rejected("That event mode changed.");
        }
        self.instance_mut(id)?.event_mode = Some(option.to_owned());
        let card = self.instance(id)?;
        let draw = self
            .behavior(card)?
            .and_then(|b| b.event.as_ref().and_then(|e| e.rotate_ambassador_cost))
            == Some(true);
        let chosen = if draw { "the ambassador draw" } else { option };
        let line = format!(
            "{} chooses {chosen} for {}.",
            self.name(actor),
            self.def(card)?.name
        );
        self.log("public", &line, None)?;
        self.begin_play(actor, id)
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
        let initiator_marked = set(event.irrevocable_if_initiator_marked)
            && self.initiator_marked(&targets.iter().take(1).map(String::as_str).collect::<Vec<_>>())?;
        let card = self.instance(card_id)?;
        let hand_inspection = self.state.pending.as_ref().is_some_and(|pending| {
            pending.resume.get("flow").and_then(Value::as_str) == Some("hand-inspection")
                && pending.resume.get("sourceId").and_then(Value::as_str) == Some(card_id)
        });
        let reveals = event.ops.iter().any(|op| op.op() == "revealCardType");
        let reduces = event.ops.iter().any(|op| op.op() == "reduceDuplicateEvents");
        // A damage event that removed a card cannot be reversed.
        let removed = |id: &str| {
            self.state
                .instances
                .get(id)
                .is_some_and(|card| card.zone == ZoneName::Removed)
        };
        let removal = event.damage_event.is_some_and(|kind| {
            kind == EventBehaviorDamageEvent::ChosenOnes
                && targets.first().is_some_and(|id| removed(id))
                || self.state.operations.iter().skip(op_start).any(|op| {
                    op.kind == OperationKind::EventZoneChange
                        && op.target_instance_id.as_deref().is_some_and(removed)
                })
        });
        let reason = card
            .event_irreversible_reason
            .clone()
            .or_else(|| {
                removal.then(|| {
                    "Removing a card from the game cannot be reversed (R2:p2:e2).".to_owned()
                })
            })
            .or_else(|| {
                initiator_marked.then(|| {
                    "Irrevocable: the conflict initiator has Doom or Shadow Marks.".to_owned()
                })
            })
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
            origin: self.discard_event_origin(card_id)?,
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
        if let Some(effect) = self.state.council_vote_effect.as_mut()
            && effect.source_id == card_id && effect.aftermath_play_id.is_none()
        {
            effect.event_play_id = Some(play.id.clone());
        }
        if matches!(play.definition_id.as_str(), "owner:548" | "owner:87") {
            for rule in self.state.deferred_political_rules.iter_mut().flatten() {
                if rule.source_id == card_id && rule.event_play_id.is_none()
                    && political_rule_event(rule.kind) == play.definition_id
                {
                    rule.event_play_id = Some(play.id.clone());
                }
            }
        }
        self.state.event_plays.push(play);
        if self.state.discard_event_play.as_ref().is_some_and(|play| play.event_id == card_id) {
            self.state.discard_event_play = None;
        }
        Ok(())
    }

    /// Where an event played from a discard pile came from.
    fn discard_event_origin(
        &self,
        card_id: &str,
    ) -> EngineResult<Option<crate::model::EventPlayRecordOrigin>> {
        let Some(play) = self
            .state
            .discard_event_play
            .as_ref()
            .filter(|play| play.event_id == card_id)
        else {
            return Ok(None);
        };
        Ok(Some(literal(serde_json::json!({
            "zone": "discard", "ownerSeat": self.instance(card_id)?.owner_seat,
            "permissionSourceId": play.source_id,
        }))?))
    }

    /// The links and card fields `finishPlay` settles after the event play record.
    fn finish_play_cleanup(&mut self, card_id: &str) -> EngineResult<()> {
        // ts: Engine.finishPlay, a Worlds Gone Mad duty names the play that made it
        let last_play = self.state.event_plays.last().map(|play| play.id.clone());
        for rule in self.state.world_gone_mad.iter_mut().flatten() {
            if rule.source_id == card_id && rule.play_id.is_none() {
                rule.play_id.clone_from(&last_play);
            }
        }
        for rule in self.state.condition_rules.iter_mut().flatten() {
            if rule.source_id == card_id && rule.play_id.as_deref().is_none_or(str::is_empty) {
                rule.play_id.clone_from(&last_play);
            }
        }
        for effect in self.state.deferred_political_rules.iter_mut().flatten() {
            if effect.source_id == card_id && effect.event_play_id.as_deref().is_none_or(str::is_empty) {
                effect.event_play_id.clone_from(&last_play);
            }
        }
        let generation = self.instance(card_id)?.entry_generation;
        if let Some(recycle) = self.state.recovery_recycle.as_mut().filter(|recycle| recycle.source_id == card_id) {
            recycle.generation = generation;
            recycle.play_id.clone_from(&last_play);
        }
        if let Some(effect) = self.state.council_vote_effect.as_mut()
            .filter(|effect| effect.source_id == card_id && effect.aftermath_play_id.as_deref().is_none_or(str::is_empty))
        {
            effect.event_play_id.clone_from(&last_play);
        }
        // ts: the restoration choice of Engine.finishPlay
        let record = self.state.event_plays.last().map(|play| play.id.clone());
        if let (Some(pending), Some(record)) = (self.state.pending.as_mut(), record)
            && pending.resume.get("flow").and_then(Value::as_str) == Some("neutralization-restore")
            && pending.resume.get("sourceId").and_then(Value::as_str) == Some(card_id)
        {
            pending.resume.insert("eventPlayId".to_owned(), Value::String(record))?;
        }
        // ts: the ongoing duties of Engine.finishPlay
        let play = self.state.event_plays.last().map(|play| play.id.clone());
        if let Some(retrieval) = self.state.pending_discard_retrieval.as_mut()
            && let Some(soul) = retrieval.soul_return.as_mut()
        {
            soul.play_id.clone_from(&play);
        }
        // ts: Engine.finishPlay, binding an open assembly choice to its play
        let generation = self.instance(card_id)?.entry_generation;
        if let Some(pending) = self.state.pending.as_mut()
            && pending.resume.get("flow").and_then(Value::as_str) == Some("assembly-choice")
            && pending.resume.get("sourceId").and_then(Value::as_str) == Some(card_id)
        {
            pending.resume.insert("eventPlayId".to_owned(), json!(play))?;
            pending.resume.insert("generation".to_owned(), json!(generation))?;
        }
        for rule in self.state.ongoing_duties.iter_mut().flatten() {
            if rule.source_id == card_id && rule.play_id.is_none() {
                rule.play_id.clone_from(&play);
            }
        }
        if let Some(tactical) = self.state.tactical_attack.as_mut().filter(|attack| attack.source_id == card_id) {
            tactical.play_id = play.clone();
        }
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

impl Engine {
    // ts: Engine.rotationComparisonLegal
    /// Whether `target` is a legal rotation target of the event for the rotating `payer`: ready, in
    /// play and weaker in the compared ability than the payer.
    pub(crate) fn rotation_comparison_legal(
        &self,
        event: &EventBehavior,
        payer: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(spec) = event.rotation_target_comparison.as_ref() else {
            return Ok(true);
        };
        if !self.in_play(target) || target.rotated || target.neutralized {
            return Ok(false);
        }
        // `canRotateCard(target, controller, "effect")` skips the restricted-fleet clause that the
        // cost purpose applies.
        let restricted_fleet = self.behavior(target)?.is_some_and(|b| {
            b.fleet.as_ref().is_some_and(|fleet| {
                fleet.rotation_only_attack_repair_or_marked_support == Some(true)
                    || fleet.marked_support_priority == Some(true)
            })
        });
        if restricted_fleet && !self.host_text_blanked(target)? {
            return Err(EngineError::Unsupported("canRotateCard: an effect rotation of a restricted fleet"));
        }
        if !self.can_rotate_card_for_cost(target)? {
            return Ok(false);
        }
        let reader = self.reader();
        Ok(reader.current_ability(target, &*self.def(target)?, spec.target)?
            < reader.current_ability(payer, &*self.def(payer)?, spec.source)?)
    }
}

impl Engine {
    // ts: Engine.notInVainTarget
    /// A character neutralized this turn that was supporting or opposing in an initiated conflict.
    pub(super) fn not_in_vain_target(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(card)
            || self.def(card)?.primary_type != CardType::Character
            || card.neutralized_at_turn != Some(self.state.turn)
        {
            return Ok(false);
        }
        Ok(self.state.conflicts.iter().any(|c| {
            c.status == ConflictStateStatus::Initiated
                && c.commitments.iter().any(|e| {
                    e.instance_id == card.id
                        && matches!(e.role, CommitmentRole::Support | CommitmentRole::Oppose)
                        && e.entry_generation.is_none_or(|g| g == card.entry_generation)
                        && action_active(&self.state, e.card_action_id.as_deref())
                })
        }))
    }
}

impl Engine {
    // ts: the participationPolicy part of Engine.finishPlay
    /// Checks the target and conflict a participation policy event needs; asks for the conflict of
    /// a "highest" policy. Returns whether the play goes on.
    fn participation_policy_stage(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        choices: &PlayChoices,
        kind: crate::model::ParticipationPolicyKind,
    ) -> EngineResult<bool> {
        use crate::model::ParticipationPolicyKind as Kind;
        if matches!(kind, Kind::LeadershipRisk | Kind::RacialFleetBonus) {
            let legal = self.state.conflicts.iter().any(|c| {
                Some(c.id.as_str()) == target_id && super::events::policy_conflict_legal(actor, kind, c)
            });
            if !legal {
                return rejected("Choose a legal Military conflict.");
            }
            return Ok(true);
        }
        if kind != Kind::Highest {
            return Ok(true);
        }
        let initiated: Vec<(String, String)> = {
            let mut found = Vec::new();
            for conflict in &self.state.conflicts {
                if conflict.status == ConflictStateStatus::Initiated {
                    found.push((conflict.id.clone(), self.conflict_title(conflict, actor)?));
                }
            }
            found
        };
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let Some(target) = target.filter(|t| {
            self.in_play(t)
                && self.def(t).is_ok_and(|d| matches!(d.primary_type, CardType::Character | CardType::Fleet))
        }) else {
            return rejected("Choose a character or fleet and a current conflict.");
        };
        if initiated.is_empty() {
            return rejected("Choose a character or fleet and a current conflict.");
        }
        match choices.selected_conflict_id.as_deref().filter(|id| !id.is_empty()) {
            Some(id) => {
                if !initiated.iter().any(|(conflict, _)| conflict == id) {
                    return rejected("That conflict is no longer in play.");
                }
                Ok(true)
            }
            None => {
                let card = self.instance(card_id)?;
                let previews = self.highest_participation_previews(actor, card, Some(target.id.as_str()))?;
                let generation = card.entry_generation;
                let target_name = self.def(target)?.name.clone();
                let (target_id, target_generation) = (target.id.clone(), target.entry_generation);
                let options: Vec<Value> = initiated
                    .iter()
                    .map(|(id, label)| {
                        let mut option = json!({ "id": id, "conflictId": id, "label": label });
                        if let Some(quotes) = &previews {
                            let mine: Vec<Value> = quotes
                                .iter()
                                .filter(|quote| {
                                    quote["targets"].as_array().is_some_and(|targets| {
                                        targets.iter().any(|recipient| {
                                            recipient["conflicts"].as_array().is_some_and(|conflicts| {
                                                conflicts.iter().any(|c| c["conflictId"] == json!(id))
                                            })
                                        })
                                    })
                                })
                                .cloned()
                                .collect();
                            if let Some(fields) = option.as_object_mut() {
                                fields.insert("developmentChoices".to_owned(), Value::Array(mine));
                            }
                        }
                        option
                    })
                    .collect();
                let partial = json!({
                    "chooserSeat": actor,
                    "kind": "list",
                    "optional": false,
                    "visibility": "public",
                    "prompt": format!("Choose the conflict where {target_name} may use its highest ability."),
                    "publicPrompt": format!("{} is choosing a conflict.", self.name(actor)),
                    "options": options,
                    "min": 1,
                    "max": 1,
                });
                let resume = Map::from_iter([
                    ("flow".to_owned(), json!("event-target-conflict")),
                    ("instanceId".to_owned(), json!(card_id)),
                    ("sourceGeneration".to_owned(), json!(generation)),
                    ("targetId".to_owned(), json!(target_id)),
                    ("targetGeneration".to_owned(), json!(target_generation)),
                ]);
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                Ok(false)
            }
        }
    }

    // ts: Engine.finishPlay, the requireConflictTargetCharacter conflict prompt
    /// False after prompting for the conflict.
    fn conflict_target_character_stage(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
        choices: &PlayChoices,
    ) -> EngineResult<bool> {
        // ts: Engine.targetConflicts
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let conflicts: Vec<&crate::model::ConflictState> = match target {
            Some(target) => self.state.conflicts.iter().filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.target_card_id.as_deref() == Some(target.id.as_str())
                    && conflict.target_card_generation.is_none_or(|generation| generation == target.entry_generation)
            }).collect(),
            None => Vec::new(),
        };
        let Some(target) = target.filter(|_| !conflicts.is_empty()) else {
            return rejected("Choose a current conflict target character.");
        };
        if let Some(selected) = choices.selected_conflict_id.as_deref().filter(|id| !id.is_empty()) {
            if !conflicts.iter().any(|conflict| conflict.id == selected) {
                return rejected("That conflict no longer targets the character.");
            }
            return Ok(true);
        }
        let card = self.instance(card_id)?;
        let rotation = choices.rotation_cost_id.as_deref().filter(|id| !id.is_empty());
        let tactics = self.participation_tactic_previews(actor, card, target_id, rotation, None)?;
        let mut options = Vec::with_capacity(conflicts.len());
        for conflict in &conflicts {
            let named = conflict.card_instance_id.as_deref().filter(|id| !id.is_empty() && !conflict.face_down);
            let title = match named {
                Some(id) => self.def(self.instance(id)?)?.name.clone(),
                None => conflict.r#type.clone(),
            };
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(conflict.id));
            if let Some(quotes) = &tactics {
                let mine: Vec<Value> = quotes.iter()
                    .filter(|quote| quote.get("conflictId").and_then(Value::as_str) == Some(conflict.id.as_str()))
                    .cloned().collect();
                option.insert("participationTactics".to_owned(), Value::Array(mine));
            }
            option.insert("label".to_owned(), json!(format!("{title} ({})", self.name(&conflict.initiator_seat))));
            options.push(Value::Object(option));
        }
        let mut resume = Map::from_iter([
            ("flow".to_owned(), json!("event-target-conflict")),
            ("instanceId".to_owned(), json!(card_id)),
            ("sourceGeneration".to_owned(), json!(card.entry_generation)),
            ("targetId".to_owned(), json!(target.id)),
            ("targetGeneration".to_owned(), json!(target.entry_generation)),
        ]);
        if let Some(rotation) = choices.rotation_cost_id.as_deref() {
            resume.insert("rotationCostId".to_owned(), json!(rotation));
            if let Some(payer) = self.state.instances.get(rotation).filter(|_| !rotation.is_empty()) {
                resume.insert("rotationGeneration".to_owned(), json!(payer.entry_generation));
            }
        }
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose which conflict prevents further participation.",
            "publicPrompt": format!("{} is choosing a conflict.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(false)
    }

    // ts: the "event-target-conflict" flow of Engine.resolveOptionNative
    pub(crate) fn finish_event_target_conflict(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That event entry changed.".to_owned());
        let string = |field| pending.resume.get(field).and_then(Value::as_str);
        let source = self.instance(string("instanceId").ok_or_else(changed)?)?;
        let target = self.instance(string("targetId").ok_or_else(changed)?)?;
        let rotation = string("rotationCostId").filter(|id| !id.is_empty());
        let payer = rotation.and_then(|id| self.state.instances.get(id));
        if Some(source.entry_generation) != pending.resume.get("sourceGeneration").and_then(Value::as_i64)
            || Some(target.entry_generation) != pending.resume.get("targetGeneration").and_then(Value::as_i64)
            || rotation.is_some() && payer.is_none_or(|payer| {
                Some(payer.entry_generation) != pending.resume.get("rotationGeneration").and_then(Value::as_i64)
            })
        {
            return Err(changed());
        }
        let (source_id, target_id) = (source.id.clone(), target.id.clone());
        let rotation_cost_id = payer.map(|payer| payer.id.clone());
        self.finish_play_with(
            actor,
            &source_id,
            Some(&target_id),
            &PlayChoices { selected_conflict_id: Some(option.to_owned()), rotation_cost_id, ..PlayChoices::default() },
        )
    }
}

impl Engine {
    // ts: Engine.eventTensionTargetLegal
    /// The actor's tension toward the seat reaches what the event asks, one less for a declared
    /// war while the actor holds a Manifest source.
    pub(crate) fn event_tension_target_legal(
        &self,
        actor: &str,
        event: &EventBehavior,
        target_seat: &str,
    ) -> EngineResult<bool> {
        let Some(required) = event.require_tension_toward_target else {
            return Ok(true);
        };
        let mut needed = required.0;
        if needed == 5.0 && event.ops.iter().any(|op| op.op() == "declareWarState") {
            let mut manifest = false;
            for source in self.ongoing_sources(OngoingCardPolicy::Manifest)? {
                manifest = manifest || source.controller_seat == actor;
            }
            if manifest {
                needed = 4.0;
            }
        }
        Ok(self.reader().faction_tension(
            faction(&self.state, actor)?,
            faction(&self.state, target_seat)?,
        ) >= needed)
    }
}
