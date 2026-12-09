//! What a seat can spend: `paymentSpendable` and the reads under it (`final-payments.ts`'s
//! `paymentCapacity`, `stats.ts`'s `spendable`, and the copied-event application capacity).
//!
//! `finalPaymentHooks` builds closures in TypeScript. Its data fields are [`PaymentHooks`]; its
//! `live` and `kind` closures are the methods [`Engine::payment_hook_live`] and
//! [`Engine::payment_hook_kind`]. The `applies`, `choose` and `discard` closures are read only by
//! the character chip discount and by `payWithPolicy`, which are not translated yet.

use super::{
    CharacterPaymentContext, Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
};
use crate::model::{
    BehaviorFinalPaymentKind, CardInstance, CardInstanceCopiedApplication, FactionState, JsNumber,
    PhaseName, js,
};

// ts: restrictedRestored (stats.ts)
/// Restored influence still reserved for promotion and repair, bounded by what is unapplied.
pub(crate) fn restricted_restored(entry: &FactionState) -> f64 {
    let unapplied = (entry.influence_rating - entry.applied_influence).max(0);
    let reserved: i64 = entry
        .restricted_restorations
        .iter()
        .flatten()
        .map(|grant| grant.remaining)
        .sum();
    // Safe integers convert to f64 exactly.
    unapplied.min(reserved) as f64
}

// ts: availableOrdinary (stats.ts)
pub(crate) fn available_ordinary(entry: &FactionState) -> f64 {
    js::max(
        0.0,
        (entry.influence_rating - entry.applied_influence) as f64 - restricted_restored(entry),
    )
}

// ts: spendable (stats.ts)
/// Ordinary and temporary influence plus an active reaction quote, capped by a Balance limit.
pub(crate) fn spendable(entry: &FactionState) -> f64 {
    let quote = entry
        .reaction_budget_quote
        .as_ref()
        .filter(|quote| quote.active)
        .map_or(0.0, |quote| quote.amount.0);
    let limit = entry
        .continuity_application
        .as_ref()
        .and_then(|application| {
            application
                .limit
                .map(|limit| (limit - application.applied).max(0) as f64)
        })
        .unwrap_or(f64::INFINITY);
    js::min(
        available_ordinary(entry) + entry.temporary_influence as f64 + quote,
        limit,
    )
}

// ts: applyInfluence (stats.ts)
/// Apply a cost from ordinary influence first, then temporary influence, which also spends the
/// active scheduled grants. Returns TypeScript's error message.
pub(crate) fn apply_influence(
    entry: &mut FactionState,
    amount: f64,
) -> EngineResult<Option<String>> {
    apply_influence_with_split(entry, amount, None)
}

pub(super) fn apply_influence_with_split(
    entry: &mut FactionState,
    amount: f64,
    split: Option<(f64, f64)>,
) -> EngineResult<Option<String>> {
    if amount < 0.0 {
        return Ok(Some("Influence costs cannot be negative.".to_owned()));
    }
    if amount == 0.0 {
        return Ok(None);
    }
    let limit = if entry
        .continuity_application
        .as_ref()
        .is_some_and(|application| application.limit.is_some())
    {
        spendable(entry)
    } else {
        f64::INFINITY
    };
    let planned = crate::influence_payment::plan_influence_payment(
        amount,
        available_ordinary(entry),
        entry.temporary_influence as f64,
        limit,
        split,
    );
    let (ordinary, temporary) = match planned {
        Ok(split) => split,
        Err(rejection) => {
            use crate::influence_payment::PaymentRejection;
            let message = match rejection {
                PaymentRejection::Balance => "Balance prevents this influence application.",
                PaymentRejection::IncorrectTotal => "Payment does not match the cost.",
                PaymentRejection::InsufficientInfluence => "Not enough influence.",
            };
            return Ok(Some(message.to_owned()));
        }
    };
    let whole = |value: f64| {
        JsNumber(value)
            .to_safe_integer()
            .ok_or_else(|| EngineError::Unrepresentable(format!("an influence payment {value}")))
    };
    let (ordinary, temporary, total) = (whole(ordinary)?, whole(temporary)?, whole(amount)?);
    if let Some(application) = entry.continuity_application.as_mut() {
        application.applied += total;
    }
    entry.applied_influence += ordinary;
    entry.temporary_influence -= temporary;
    let mut expiring = temporary;
    for grant in entry.scheduled_influence.iter_mut().flatten() {
        if grant.activated != Some(true)
            || grant.suspended == Some(true)
            || grant.purpose.is_some()
            || expiring <= 0
        {
            continue;
        }
        let remaining = grant.remaining.unwrap_or(grant.amount);
        let used = expiring.min(remaining);
        grant.remaining = Some(remaining - used);
        if let Some(spent) = grant.allowance_spent.as_mut() {
            *spent += used;
        }
        expiring -= used;
    }
    Ok(None)
}

// ts: applyDevelopmentInfluence (stats.ts)
pub(super) fn apply_development_influence(
    entry: &mut FactionState,
    amount: f64,
) -> EngineResult<Option<String>> {
    if amount < 0.0 || !amount.is_finite() {
        return Ok(Some("Influence costs cannot be negative.".to_owned()));
    }
    let mut next = entry.clone();
    super::post_dispatch::reconcile_restricted_influence(&mut next);
    let restored = restricted_restored(&next);
    if spendable(&next) + restored < amount {
        return Ok(Some("Not enough influence.".to_owned()));
    }
    if next
        .continuity_application
        .as_ref()
        .and_then(|application| application.limit.map(|limit| limit - application.applied))
        .is_some_and(|capacity| amount > capacity as f64)
    {
        return Ok(Some("Balance prevents this influence application.".to_owned()));
    }
    JsNumber(amount)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a payment {amount}")))?;
    let restricted = amount.min(restored);
    let used = JsNumber(restricted)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a restricted payment {restricted}")))?;
    if let Some(error) = apply_influence(&mut next, amount - restricted)? {
        return Ok(Some(error));
    }
    let mut remaining = used;
    for grant in next.restricted_restorations.iter_mut().flatten() {
        let spent = grant.remaining.min(remaining);
        grant.remaining -= spent;
        remaining -= spent;
    }
    if let Some(application) = next.continuity_application.as_mut() {
        application.applied += used;
    }
    next.applied_influence += used;
    *entry = next;
    Ok(None)
}

/// ts: the data fields of `PaymentHooks` (final-payments.ts) that `finalPaymentHooks` fills.
#[derive(Debug, Clone)]
pub(crate) struct PaymentHooks {
    pub(crate) current_actor: Option<String>,
}

/// ts: the `{ source, copy }` that `Engine.copiedEventPayment` answers.
pub(crate) struct CopiedEventPayment<'a> {
    pub(crate) source: &'a CardInstance,
    pub(crate) copy: &'a CardInstanceCopiedApplication,
}

impl Engine {
    /// `state.factions.includes(seat)`: the seat is one of this state's objects, not a copy.
    fn holds_seat(&self, seat: &FactionState) -> bool {
        self.state
            .factions
            .iter()
            .any(|entry| std::ptr::eq(entry, seat))
    }

    // ts: Engine.finalPaymentHooks
    /// The acting seat is the action opportunity's, else the paying event's controller, else the
    /// native character action's actor, else the command's.
    pub(crate) fn final_payment_hooks(&self) -> PaymentHooks {
        self.payment_hooks_with(
            self.context
                .native_character_actor
                .as_ref()
                .map(|native| native.actor.clone()),
        )
    }

    /// The hooks while `withCharacterActionQuote` makes `actor` the native character actor.
    pub(crate) fn final_payment_hooks_quoting(&self, actor: &str) -> PaymentHooks {
        self.payment_hooks_with(Some(actor.to_owned()))
    }

    fn payment_hooks_with(&self, native_actor: Option<String>) -> PaymentHooks {
        let event_controller = self
            .context
            .event_payment_source
            .as_ref()
            .and_then(|source| {
                self.state
                    .instances
                    .get(&source.id)
                    .map(|card| card.controller_seat.clone())
            });
        let current_actor = self
            .state
            .action_opportunity_seat
            .clone()
            .or(event_controller)
            .or(native_actor)
            .or_else(|| {
                self.context
                    .executing_command
                    .as_ref()
                    .map(|command| command.actor.clone())
            });
        PaymentHooks { current_actor }
    }

    // ts: Engine.finalPaymentHooks, its `live` closure
    pub(crate) fn payment_hook_live(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card) && !card.face_down && !self.host_text_blanked(card)?)
    }

    // ts: Engine.finalPaymentHooks, its `kind` closure
    /// Kept for the open read scope: hook scans ask it of every card, many times per read.
    pub(crate) fn payment_hook_kind(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<BehaviorFinalPaymentKind>> {
        // An effect recipient changes the reader `def` uses; such reads are not kept.
        if self.context.effect_recipient.borrow().is_some() {
            return self.uncached_payment_hook_kind(card);
        }
        self.read_cache.payment_kind(&self.state, card, || self.uncached_payment_hook_kind(card))
    }

    fn uncached_payment_hook_kind(
        &self,
        card: &CardInstance,
    ) -> EngineResult<Option<BehaviorFinalPaymentKind>> {
        let definition = self.def(card)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(get_behavior(reference)?.and_then(|behavior| behavior.final_payment_kind))
    }

    // ts: character (final-payments.ts)
    /// The paying character of the context while it keeps its entry generation.
    pub(super) fn payment_character(
        &self,
        context: Option<&CharacterPaymentContext>,
    ) -> Option<&CardInstance> {
        let context = context?;
        self.state
            .instances
            .get(&context.card_id)
            .filter(|card| card.entry_generation == context.generation)
    }

    // ts: chips (final-payments.ts)
    pub(super) fn payment_chips(&self, context: Option<&CharacterPaymentContext>) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        let Some(host) = self.payment_character(context) else {
            return Ok(found);
        };
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(host.id.as_str())
                && self.payment_hook_kind(card)? == Some(BehaviorFinalPaymentKind::Chip)
                && self.payment_hook_live(card)?
                && self.effect_source_applies(card, host, None, &[])?
            {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    // ts: corporation (final-payments.ts)
    /// During actions, the actor's first live corporation payment source, in instance order.
    pub(super) fn payment_corporation(
        &self,
        actor: &str,
        context: Option<&CharacterPaymentContext>,
    ) -> EngineResult<Option<&CardInstance>> {
        let host = self.payment_character(context);
        if self.state.phase != PhaseName::Action {
            return Ok(None);
        }
        for card in self.state.instances.values() {
            if card.controller_seat != actor
                || self.payment_hook_kind(card)? != Some(BehaviorFinalPaymentKind::Corporation)
                || !self.payment_hook_live(card)?
            {
                continue;
            }
            if let Some(host) = host
                && !self.effect_source_applies(card, host, None, &[])?
            {
                continue;
            }
            return Ok(Some(card));
        }
        Ok(None)
    }

    // ts: paymentCapacity (final-payments.ts)
    /// A seat's spendable influence, plus its character chips and, with an active corporation
    /// during its own action, every other active seat's spendable influence. `development` also
    /// counts each of those seats' restored influence.
    pub(crate) fn payment_capacity(
        &self,
        seat: &FactionState,
        hooks: &PaymentHooks,
        context: Option<&CharacterPaymentContext>,
        development: bool,
    ) -> EngineResult<f64> {
        let raw = |entry: &FactionState| {
            if development {
                spendable(entry) + restricted_restored(entry)
            } else {
                spendable(entry)
            }
        };
        if !self.holds_seat(seat) {
            return Ok(raw(seat));
        }
        let mut total = raw(seat);
        if let Some(context) = context.filter(|context| context.actor == seat.seat_id) {
            let row = self
                .state
                .character_payments
                .iter()
                .flatten()
                .find(|row| row.key == context.key);
            match row {
                Some(row) => total += row.remaining as f64,
                None => total += 2.0 * self.payment_chips(Some(context))?.len() as f64,
            }
        }
        let acting = hooks
            .current_actor
            .as_deref()
            .is_none_or(|actor| !js::truthy_str(Some(actor)) || actor == seat.seat_id);
        if acting && self.payment_corporation(&seat.seat_id, context)?.is_some() {
            for other in &self.state.factions {
                if other.seat_id != seat.seat_id && !other.eliminated {
                    total += raw(other);
                }
            }
        }
        Ok(total)
    }

    // ts: Engine.copiedEventPayment
    /// The paying event's copied application, while both keep the generation of the payment.
    pub(crate) fn copied_event_payment(&self) -> Option<CopiedEventPayment<'_>> {
        let context = self.context.event_payment_source.as_ref()?;
        let source = self.state.instances.get(&context.id)?;
        let copy = source.copied_application.as_ref()?;
        if source.entry_generation != context.generation
            || copy.generation != source.entry_generation
        {
            return None;
        }
        Some(CopiedEventPayment { source, copy })
    }

    // ts: Engine.copiedApplicationCapacity
    /// While a copied event pays, its actor spends the copy's remaining amount plus the entry
    /// costs, once the ordinary capacity covers the unpaid premium and those costs.
    pub(crate) fn copied_application_capacity(
        &self,
        seat: &FactionState,
        ordinary: f64,
    ) -> EngineResult<f64> {
        let Some(active) = self.copied_event_payment() else {
            return Ok(ordinary);
        };
        if active.copy.actor != seat.seat_id || !self.holds_seat(seat) {
            return Ok(ordinary);
        }
        let target = self
            .context
            .event_payment_source
            .as_ref()
            .and_then(|source| source.target_id.as_deref());
        let entry = self.card_entry_application(&seat.seat_id, active.source, target)?;
        let copy = active.copy;
        let premium = if copy.premium_paid.unwrap_or(false) {
            0
        } else if copy.kind == crate::model::CoincidenceOrPremonition::Coincidence {
            copy.amount + 3
        } else {
            0
        };
        let premium = premium as f64;
        let actual_required = match copy.funding.as_ref() {
            Some(funding) => js::max(0.0, premium - funding.remaining.0),
            None => premium,
        };
        if ordinary < actual_required + entry {
            return Ok(0.0);
        }
        Ok(copy.remaining.unwrap_or(copy.amount) as f64 + entry)
    }

    // ts: Engine.paymentSpendable
    /// The seat's payment capacity less the influence reserved for it in this command.
    pub(crate) fn payment_spendable(&self, seat: &FactionState) -> EngineResult<f64> {
        let hooks = self.final_payment_hooks();
        let capacity = self.payment_capacity(
            seat,
            &hooks,
            self.context.character_payment_context.as_ref(),
            false,
        )?;
        let capacity = self.copied_application_capacity(seat, capacity)?;
        Ok(js::max(0.0, capacity - self.payment_reserved(seat)))
    }

    /// `this.state.factions.includes(seat) ? this.paymentReservations?.[seat.seatId] ?? 0 : 0`
    pub(crate) fn payment_reserved(&self, seat: &FactionState) -> f64 {
        if !self.holds_seat(seat) {
            return 0.0;
        }
        self.context
            .payment_reservations
            .as_ref()
            .and_then(|reservations| reservations.get(&seat.seat_id))
            .copied()
            .unwrap_or(0.0)
    }
}
