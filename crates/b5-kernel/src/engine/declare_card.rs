//! The declarations a seat makes: `resolveDeclareWithBudgetQuote` beyond the decline, the target
//! prompts and their answers (gameplay spine, milestone 10).
//!
//! Card conflicts and war conflicts are translated; the other declaration sources (table agendas,
//! recapture, printed, inspection, deck, discard, first-one, agenda victory, alien, plague repeat,
//! Magic Rock, perpetual war and team players) and special initiation steps return
//! `Unsupported`.

use super::{
    Engine,
    declare_admission::DeclaredKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
};
use crate::model::{
    CardInstanceHostAbilitySelection,
    BehaviorCopyEntryKind, ConflictBehaviorTargetAgenda,
    ConflictStateContinuityCompensationTarget,
    CardInstanceShadowPlay, MarkName,
    CardType, ConflictBehavior, ConflictBehaviorAutomaticOppositionFrom,
    ConflictBehaviorConditionConflict, ConflictBehaviorConference, ConflictBehaviorConflictControl,
    ConflictBehaviorMultilateralOutcome, ConflictBehaviorTargetFaction, IdentityClass, JsNumber,
    PendingChoice, PhaseName, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn number(value: f64) -> Value {
    json!(JsNumber(value))
}

/// A target question's choice fields: its kind, prompts and the card asking it.
#[derive(Clone, Copy)]
struct TargetQuestion<'a> {
    kind: &'a str,
    prompt: &'a str,
    public_noun: &'a str,
    source: Option<&'a str>,
}

fn target_conversion_hole(behavior_id: &str) -> EngineResult<bool> {
    Ok(crate::engine::content::get_behavior(Some(behavior_id))?
        .and_then(|b| b.conflict.as_deref().and_then(|c| c.target_conversion))
        == Some(crate::model::ConflictBehaviorTargetConversion::Hole))
}

fn conversion_choices(hole: bool) -> &'static [&'static str] {
    if hole {
        &["diplomacy", "intrigue", "leadership"]
    } else {
        &["diplomacy", "intrigue", "psi", "military", "leadership"]
    }
}

/// `pending.resume.partial`, the conflict being declared.
fn resume_partial(pending: &PendingChoice) -> EngineResult<Map<String, Value>> {
    pending
        .resume
        .get("partial")
        .and_then(Value::as_object)
        .cloned()
        .ok_or(EngineError::Invariant("a target choice without a partial"))
}

fn partial_text<'v>(partial: &'v Map<String, Value>, key: &str) -> &'v str {
    partial.get(key).and_then(Value::as_str).unwrap_or("")
}

impl Engine {
    /// ts: resolveDeclare's initiation-rotation cost; true when it prompted.
    fn prompt_initiation_rotation(&mut self, actor: &str, id: &str, option: &str) -> EngineResult<bool> {
        let Some(source) = self.state.instances.get(id) else {
            return Ok(false);
        };
        let Some(name) = self
            .behavior(source)?
            .and_then(|b| b.conflict.as_deref()?.rotate_character_to_initiate.clone())
            .filter(|name| !name.is_empty())
        else {
            return Ok(false);
        };
        if source.effect_counters.as_ref().and_then(|c| c.get("initiation-rotation-paid"))
            == Some(&self.state.turn)
        {
            return Ok(false);
        }
        if source.zone != ZoneName::Hand
            || (self.zone_seat(source) != actor && !self.unexpected_hand_permission(actor, source)?)
            || !self.conversion_declaration_allowed(actor, source)?
        {
            return Err(EngineError::Rejected("That conflict cannot be initiated.".to_owned()));
        }
        let generation = source.entry_generation;
        let key = source.secret_key.clone();
        let mut options = Vec::new();
        let mut entries = Map::new();
        for choice in self.conversion_initiators(actor, &name)? {
            let card = self.instance(&choice)?;
            entries.insert(choice.clone(), serde_json::json!(card.entry_generation));
            options.push(serde_json::json!({"id":choice,"label":self.def(card)?.name}));
        }
        let pending = self.choice(serde_json::json!({
            "chooserSeat":actor,"kind":"target","optional":false,"visibility":"chooser",
            "prompt":"Rotate a Corporate character to initiate Record Returns.",
            "publicPrompt":format!("{} is selecting an initiation cost.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }), literal(serde_json::json!({
            "flow":"conversion-initiation-rotation","sourceId":id,"generation":generation,
            "sourceKey":key,"entries":entries,"option":option,
        }))?)?;
        self.prompt(pending);
        Ok(true)
    }

    // ts: the conversion-initiation-rotation answer
    pub(crate) fn finish_initiation_rotation(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That initiation payment changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let id = resume("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let target = self.state.instances.get(option).ok_or_else(changed)?;
        let name = self
            .behavior(source)?
            .and_then(|b| b.conflict.as_deref()?.rotate_character_to_initiate.clone())
            .ok_or_else(changed)?;
        if source.zone != ZoneName::Hand
            || Some(source.entry_generation) != resume("generation").and_then(Value::as_i64)
            || Some(source.secret_key.as_str()) != resume("sourceKey").and_then(Value::as_str)
            || !self.conversion_declaration_allowed(actor, source)?
            || Some(target.entry_generation)
                != resume("entries").and_then(|e| e.get(option)).and_then(Value::as_i64)
            || !self.conversion_initiators(actor, &name)?.iter().any(|c| c == option)
        {
            return Err(changed());
        }
        let declared = resume("option").and_then(Value::as_str).ok_or_else(changed)?;
        self.rotate_for_cost(option, actor)?;
        let turn = self.state.turn;
        self.instance_mut(id)?
            .effect_counters
            .get_or_insert_default()
            .insert("initiation-rotation-paid".to_owned(), turn)?;
        self.resolve_declare(actor, declared)
    }

    // ts: verdictAbilities
    pub(super) fn verdict_abilities(
        &self, card: &crate::model::CardInstance,
    ) -> EngineResult<Vec<crate::model::AbilityName>> {
        let definition = self.def(card)?;
        let reader = self.reader();
        let mut highest = f64::NEG_INFINITY;
        let mut choices = Vec::new();
        for ability in super::participation::ABILITIES {
            let value = reader.base_ability(card, &definition, ability)?;
            if value > highest {
                highest = value;
                choices.clear();
            }
            if value == highest {
                choices.push(ability);
            }
        }
        Ok(choices)
    }

    // ts: Engine.resolveDeclare
    /// `withReactionBudget` around the body: a declared card with a reaction budget is refused.
    pub(crate) fn resolve_declare(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.resolve_declare_naming(actor, option, None)
    }

    /// `species` is the Plague council's, once chosen.
    pub(super) fn resolve_declare_naming(
        &mut self,
        actor: &str,
        option: &str,
        species: Option<&str>,
    ) -> EngineResult<()> {
        let card = option.strip_prefix("declare:").map(str::to_owned);
        let species = species.filter(|species| !species.is_empty());
        self.with_reaction_budget(actor, card.as_deref(), |engine| {
            engine.resolve_declare_with_budget_quote(actor, option, species)
        })
    }

    // ts: Engine.declarationOptionSource
    fn declaration_option_source(option: &str) -> Option<String> {
        if option == "declare-war" {
            return Some("war".to_owned());
        }
        let prefixed = [
            "declare-people-first:",
            "declare-feast-war:",
            "declare-onslaught:",
            "declare-table-agenda:",
            "declare-first-one:",
            "declare-discard:",
            "declare-inspection:",
            "declare-printed:",
        ]
        .iter()
        .any(|prefix| option.starts_with(prefix));
        prefixed.then(|| format!("source:{}", option.split(':').nth(1).unwrap_or("undefined")))
    }

    // ts: Engine.declarationSourceAvailable
    pub(crate) fn declaration_source_available(
        &self,
        actor: &str,
        option: &str,
    ) -> EngineResult<bool> {
        let key = Self::declaration_option_source(option);
        let source_id = key
            .as_deref()
            .map(|key| key.strip_prefix("source:").unwrap_or(key));
        if let Some(source) = source_id.and_then(|id| self.state.instances.get(id))
            && self.def(source)?.primary_type == CardType::Agenda
        {
            for aftermath in self.state.instances.values() {
                if aftermath.attached_to.as_deref() != Some(source.id.as_str())
                    || !self.in_play(aftermath)
                    || self.host_text_blanked(aftermath)?
                    || !self.behavior(aftermath)?.is_some_and(|behavior| {
                        behavior
                            .aftermath
                            .as_ref()
                            .is_some_and(|effect| effect.led_astray == Some(true))
                    })
                {
                    continue;
                }
                let Some(start) = aftermath
                    .effect_counters
                    .as_ref()
                    .and_then(|counters| counters.get("ledAstrayStart"))
                    .copied()
                else {
                    continue;
                };
                if self.state.turn >= start
                    && self.state.turn <= aftermath.discard_at_end_of_turn_number.flatten().unwrap_or(-1)
                {
                    return Ok(false);
                }
            }
        }
        let turn = self.state.turn;
        if option != "decline"
            && self
                .state
                .deck_declaration_uses
                .iter()
                .flatten()
                .any(|use_| {
                    use_.actor == actor
                        && use_.turn == turn
                        && (use_.failed == Some(true) || self.state.phase == PhaseName::Conflict)
                })
        {
            return Ok(false);
        }
        Ok(!self.open_conflict_declarations()
            || key.is_none_or(|key| {
                !self
                    .state
                    .declaration_source_uses
                    .iter()
                    .flatten()
                    .any(|use_| use_.actor == actor && use_.turn == turn && use_.key == key)
            }))
    }

    // ts: Engine.extraCardConflictAvailable
    pub(crate) fn extra_card_conflict_available(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let used = seat
            .extra_card_conflicts_used
            .unwrap_or_else(|| i64::from(seat.extra_card_conflict_used == Some(true)));
        let scheduled = i64::from(
            self.active_turn_rules(TurnRuleKind::ExtraCardConflict)
                .iter()
                .any(|rule| rule.actor_seat.as_deref() == Some(actor)),
        );
        let mut ongoing = 0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.extra_card_conflict == Some(true))
                })
                && self
                    .faction_enhancement_targets(source)?
                    .iter()
                    .any(|target| target == actor)
            {
                ongoing += 1;
            }
        }
        let prolonged = self
            .state
            .prolonged_talks
            .iter()
            .flatten()
            .filter(|record| {
                record.revoked != Some(true)
                    && record.grant_turn == self.state.turn
                    && record.beneficiary.as_deref().or_else(|| {
                        self.state
                            .conflicts
                            .iter()
                            .find(|c| c.id == record.conflict_id)
                            .map(|c| c.initiator_seat.as_str())
                    }) == Some(actor)
            })
            .count();
        let prolonged = super::helpers::length_i64(prolonged, "prolonged talks")?;
        Ok(used < scheduled + ongoing + prolonged)
    }

    // ts: Engine.prepareDarkLegacy
    /// True when it asked which influence value this play uses.
    pub(crate) fn prepare_dark_legacy(
        &mut self,
        actor: &str,
        card_id: &str,
        kind: &str,
        option: &str,
    ) -> EngineResult<bool> {
        let Some(card) = self.state.instances.get(card_id) else {
            return Ok(false);
        };
        if self.zone_seat(card) != actor || card.zone != ZoneName::Hand {
            return Ok(false);
        }
        let generation = card.entry_generation;
        let mut ask = None;
        for side in [MarkName::Shadow, MarkName::Vorlon] {
            if self.selected_legacy_influence(actor, card, side)?.is_none()
                && self.legacy_side_available(actor, card, side)?
            {
                ask = Some(side);
                break;
            }
        }
        let Some(side) = ask else {
            return Ok(false);
        };
        let (side_id, label, title, global) = if side == MarkName::Shadow {
            ("shadow", "Shadow", "Dark Legacy", self.state.shadow_influence)
        } else {
            ("vorlon", "Vorlon", "We Have Always Been Here", self.state.vorlon_influence)
        };
        let marks = self.faction_mark_total(faction(&self.state, actor)?, side)?;
        let source = self
            .legacy_sources(actor, side)?
            .first()
            .map(|source| (source.id.clone(), source.entry_generation))
            .ok_or(EngineError::Invariant("a legacy side without a source"))?;
        let partial = json!({
            "questionSourceId": source.0,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose {label} influence for this non-agenda play."),
            "publicPrompt": format!("{} may use {title}.", self.name(actor)),
            "options": [
                { "id": "global", "label": format!("Use global {label} influence ({global})") },
                { "id": "marks", "label": format!("Use your faction's {label} Marks ({marks})") },
            ],
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        for (key, value) in [
            ("flow", json!("dark-legacy")),
            ("side", json!(side_id)),
            ("grantId", json!(source.0)),
            ("grantGeneration", json!(source.1)),
            ("sourceId", json!(card_id)),
            ("generation", json!(generation)),
            ("turn", json!(self.state.turn)),
            ("kind", json!(kind)),
            ("option", json!(option)),
            ("mercenary", json!(kind == "action" && self.context.mercenary_answer)),
        ] {
            resume.insert(key.to_owned(), value);
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    /// ts: resolveChoice's `dark-legacy` flow.
    pub(crate) fn finish_dark_legacy(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or("");
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let (id, kind, resumed) = (text("sourceId"), text("kind"), text("option"));
        let side = if text("side") == "vorlon" { MarkName::Vorlon } else { MarkName::Shadow };
        let changed = || EngineError::Rejected("That Dark Legacy play changed.".to_owned());
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if Some(source.entry_generation) != number("generation")
            || Some(self.state.turn) != number("turn")
            || !self.legacy_side_available(actor, source, side)?
        {
            return Err(changed());
        }
        let generation = source.entry_generation;
        let grant = Some(text("grantId")).filter(|grant| !grant.is_empty());
        if let Some(grant) = grant
            && !self.legacy_sources(actor, side)?.iter().any(|held| {
                held.id == grant && Some(held.entry_generation) == number("grantGeneration")
            })
        {
            return rejected("That influence substitution grant changed.");
        }
        if !["global", "marks"].contains(&option) {
            return rejected(if side == MarkName::Shadow {
                "Choose a Shadow influence value."
            } else {
                "Choose a Vorlon influence value."
            });
        }
        let marks = option == "marks";
        let value = if marks {
            super::helpers::safe_integer(self.faction_mark_total(faction(&self.state, actor)?, side)?, "legacy marks")?
        } else if side == MarkName::Shadow {
            self.state.shadow_influence
        } else {
            self.state.vorlon_influence
        };
        let chosen = Box::new(CardInstanceShadowPlay {
            generation,
            turn: self.state.turn,
            value,
            grant_id: grant.filter(|_| marks).map(str::to_owned),
            grant_generation: number("grantGeneration").filter(|_| marks && grant.is_some()),
        });
        let source = self.instance_mut(id)?;
        if side == MarkName::Shadow {
            source.shadow_play = Some(chosen);
        } else {
            source.vorlon_play = Some(chosen);
        }
        if self.prepare_dark_legacy(actor, id, kind, resumed)? {
            return Ok(());
        }
        match kind {
            "conflict" => self.resolve_declare(actor, resumed),
            "aftermath" => self.resolve_aftermath(actor, resumed),
            "play" => self.begin_play(actor, id),
            "sponsor" => {
                let args: (String, Option<String>, Option<String>) = serde_json::from_str(resumed)
                    .map_err(|_| EngineError::Invariant("unreadable sponsor arguments"))?;
                self.begin_sponsor_hosted(actor, &args.0, args.1.as_deref(), args.2.as_deref())
            }
            _ => self.resolve_action_as(actor, resumed, pending.resume.get("mercenary").and_then(Value::as_bool).unwrap_or(false)),
        }
    }

    // ts: Engine.consumeUnique
    pub(crate) fn consume_unique(&mut self, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let identity = self.def(card)?.identity_key.clone();
        let owner = card.owner_seat.clone();
        if !self.state.used_unique.contains(&identity) {
            self.state.used_unique.push(identity);
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let operation = literal(json!({
                "id": format!("op-{serial}"),
                "kind": "uniqueUse",
                "seatId": owner,
                "amount": 1,
                "reversible": false,
                "reversed": false,
                "irreversibility": "Unique use remains after reversal.",
            }))?;
            self.state.operations.push(operation);
        }
        Ok(())
    }

    // ts: Engine.reactionCardPayment
    /// An event, or a character an event sponsors, pays under that event, which records what was
    /// applied with its entry costs.
    pub(crate) fn reaction_card_payment(
        &mut self,
        actor: &str,
        card_id: &str,
        amount: f64,
    ) -> EngineResult<Option<String>> {
        self.reaction_card_payment_reversible(actor, card_id, amount, 0.0)
    }

    /// `reactionCardPayment` with its `reversibleRestricted`: that much of the Shadow purse use
    /// is refundable with the event's effects.
    pub(crate) fn reaction_card_payment_reversible(
        &mut self,
        actor: &str,
        card_id: &str,
        amount: f64,
        reversible: f64,
    ) -> EngineResult<Option<String>> {
        let card = self.instance(card_id)?;
        let is_event = self.def(card)?.primary_type == CardType::Event;
        let source = if is_event {
            Some(card_id.to_owned())
        } else {
            card.sponsor_action_event_id
                .clone()
                .filter(|id| self.state.instances.get(id).is_some())
        };
        let Some(source) = source else {
            return self.reaction_card_payment_native(actor, card_id, amount, reversible);
        };
        let character = self.context.character_payment_context.clone();
        self.with_event_payment_source(actor, &source, None, |engine| {
            if !is_event {
                engine.context.character_payment_context = character;
            }
            if !engine.context.copied_payment_bypass
                && engine.copied_event_payment().is_some_and(|active| active.copy.actor == actor)
            {
                return engine.apply_copied_application(actor, amount, Some(card_id));
            }
            let before = engine.state.payment_receipts.as_ref().map_or(0, Vec::len);
            let entry = engine.card_entry_application(actor, engine.instance(card_id)?, None)?;
            let bypass = std::mem::replace(&mut engine.context.copied_payment_bypass, true);
            let paid = engine.reaction_card_budget(actor, Some(engine.instance(card_id)?)).and_then(|budget| {
                let restricted = crate::model::js::min(amount, budget);
                Ok((restricted, engine.reaction_card_payment_native(actor, card_id, amount, reversible)?))
            });
            engine.context.copied_payment_bypass = bypass;
            let (restricted, error) = paid?;
            if error.is_none() {
                let entry = JsNumber(crate::model::js::min(amount, entry))
                    .to_safe_integer()
                    .ok_or_else(|| {
                        EngineError::Unrepresentable(format!("an entry cost {entry}"))
                    })?;
                let restricted = JsNumber(restricted).to_safe_integer().ok_or_else(|| {
                    EngineError::Unrepresentable(format!("a restricted reaction payment {restricted}"))
                })?;
                engine.note_event_application(actor, engine.paid_since(actor, before) + restricted, entry);
            }
            Ok(error)
        })
    }

    // ts: Engine.recordAidEntryPayment
    fn record_aid_entry_payment(
        &mut self,
        actor: &str,
        card_id: &str,
        amount: f64,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let key = format!("{actor}:{}", card.definition_id);
        let fee = self.context.aid_quoted_fees.borrow().get(&key).copied().unwrap_or(0.0);
        if fee > 0.0 && fee <= amount {
            let paid = literal(serde_json::json!({
                "turn": self.state.turn,
                "generation": card.entry_generation,
                "amount": super::helpers::safe_integer(fee, "an aid entry fee")?,
            }))?;
            self.instance_mut(card_id)?.aid_entry_paid = Some(Box::new(paid));
        }
        Ok(())
    }

    // ts: Engine.reactionCardPaymentNative
    /// The part covered by the card's Shadow reaction budget is drawn from the Morden purses
    /// instead of influence; the reversible part is recorded as a refundable reactionPurse.
    pub(super) fn reaction_card_payment_native(
        &mut self,
        actor: &str,
        card_id: &str,
        amount: f64,
        reversible: f64,
    ) -> EngineResult<Option<String>> {
        let budget = self.reaction_card_budget(actor, Some(self.instance(card_id)?))?;
        if !amount.is_finite() || amount < 0.0 {
            return Ok(Some(
                "Influence costs must be finite and nonnegative.".to_owned(),
            ));
        }
        let index = self.seat_index(actor)?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        if let Some(quote) = seat.reaction_budget_quote.as_mut() {
            quote.active = false;
        }
        let restricted = crate::model::js::min(amount, budget);
        if let Some(application) = seat.continuity_application.as_ref()
            && let Some(limit) = application.limit
            && amount > crate::model::js::max(0.0, (limit - application.applied) as f64)
        {
            return Ok(Some("Balance prevents this influence application.".to_owned()));
        }
        if let Some(error) = self.pay_influence(actor, amount - restricted)? {
            return Ok(Some(error));
        }
        self.record_aid_entry_payment(actor, card_id, amount)?;
        self.instance_mut(card_id)?.reaction_entry_applications = None;
        if restricted > 0.0 {
            self.spend_reaction_purse(actor, card_id, restricted, reversible)?;
        }
        Ok(None)
    }

    /// The restricted part of `reactionCardPaymentNative`: Morden purse uses, the card's entry
    /// application rows and the refundable reactionPurse record.
    fn spend_reaction_purse(
        &mut self,
        actor: &str,
        card_id: &str,
        restricted: f64,
        reversible: f64,
    ) -> EngineResult<()> {
        let restricted_whole = JsNumber(restricted).to_safe_integer().ok_or_else(|| {
            EngineError::Unrepresentable(format!("a restricted reaction payment {restricted}"))
        })?;
        if let Some(application) = self.faction_mut(actor)?.continuity_application.as_mut() {
            application.applied += restricted_whole;
        }
        let available = self.reaction_shadow_grants(actor)?;
        let mut left = restricted_whole;
        let mut grants = Vec::new();
        for (source_id, generation, amount) in available {
            let used = left.min(amount);
            if used != 0 {
                let id = format!("shadow-purse-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let grant = crate::model::CardInstanceReactionEntryApplicationsRows {
                    id,
                    source_id,
                    generation,
                    turn: self.state.turn,
                    amount: used,
                };
                self.faction_mut(actor)?.reaction_shadow_uses.get_or_insert_with(Vec::new).push(grant.clone());
                grants.push(grant);
                left -= used;
            }
        }
        let turn = self.state.turn;
        let card = self.instance_mut(card_id)?;
        card.reaction_entry_applications = Some(Box::new(crate::model::CardInstanceReactionEntryApplications {
            generation: card.entry_generation,
            turn,
            rows: grants.clone(),
        }));
        let mut irreversible = crate::model::js::max(0.0, restricted - crate::model::js::min(restricted, reversible));
        let mut refundable = Vec::new();
        for mut grant in grants {
            let fixed = crate::model::js::min(irreversible, grant.amount as f64);
            irreversible -= fixed;
            if grant.amount as f64 > fixed {
                grant.amount -= super::helpers::safe_integer(fixed, "reactionCardPayment.fixed")?;
                refundable.push(grant);
            }
        }
        if !refundable.is_empty() {
            let amount: i64 = refundable.iter().map(|grant| grant.amount).sum();
            let before = std::mem::replace(&mut self.context.recording_event_effects, true);
            let recorded = self.record_benefit(serde_json::json!({
                "kind": "reactionPurse",
                "seatId": actor,
                "amount": amount,
                "sourceInstanceId": card_id,
                "reactionPurse": refundable,
            }));
            self.context.recording_event_effects = before;
            recorded?;
        }
        Ok(())
    }

    // ts: Engine.payShadowCardSurcharge
    pub(crate) fn pay_shadow_card_surcharge(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let definition = self.def(card)?.into_owned();
        let seat = faction(&self.state, actor)?;
        let surcharge = self.shadow_card_surcharge(seat, &definition)?
            - self.mark_required_play_discount(seat, &definition)?;
        let amount = crate::model::js::max(0.0, surcharge)
            + self.aid_entry_fee(actor, &definition, target_id)?
            + self.agenda_round_fee(actor)?;
        if let Some(error) = self.reaction_card_payment(actor, card_id, amount)? {
            return rejected(error);
        }
        Ok(())
    }

    // ts: Engine.resolveDeclareWithBudgetQuote
    fn resolve_declare_with_budget_quote(
        &mut self,
        actor: &str,
        option: &str,
        species: Option<&str>,
    ) -> EngineResult<()> {
        if option != "decline" {
            self.note_declaration_baseline(actor)?;
        }
        let turn = self.state.turn;
        if let Some(muddy) = self.state.muddy_exchange.as_ref()
            && f64::from(muddy.turn) == turn as f64
            && (actor != muddy.actor || option != format!("declare:{}", muddy.new_card_id))
        {
            return rejected(
                "Only the exact selected Muddy the Waters replacement may use this continuation.",
            );
        }
        if option != "decline" && !self.hidden_agent_declaration_allowed(actor)? {
            return rejected("Inspect the watched faction conflict before choosing yours.");
        }
        if option.starts_with("alien-declare:") {
            return self.declare_alien(actor, option);
        }
        if let Some(id) = option.strip_prefix("declare-plague-repeat:") {
            return self.recurring_plague_declare(actor, id);
        }
        if option == "decline" {
            self.decline_plague_repeats(actor)?;
        }
        if option.starts_with("declare-magic-rock:") {
            return self.begin_magic_rock(actor, option);
        }
        if let Some(id) = option.strip_prefix("declare:")
            && let Some(source) = self.state.instances.get(id)
            && self.behavior(source)?.is_some_and(|b| {
                b.conflict.as_deref().is_some_and(|c| {
                    c.council_policy == Some(crate::model::EffectOpObject70Kind::Plague)
                })
            })
            && self.prompt_plague_species(actor, id, species)?
        {
            return Ok(());
        }
        if let Some(id) = option.strip_prefix("declare:")
            && let Some(source) = self.state.instances.get(id)
        {
            let behavior = self.behavior(source)?;
            let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
            self.monitored_declaration_preflight(actor, source)?;
            if !self.condition_conflict_admission(
                spec.and_then(|s| s.condition_conflict),
                actor,
                source,
                spec,
            )? {
                return rejected("That conflict’s timing or global requirements are not met.");
            }
            let motive_paid = source
                .effect_counters
                .as_ref()
                .and_then(|counters| counters.get("motive-paid"))
                .is_some_and(|paid| *paid == turn);
            if spec.is_some_and(|s| {
                s.search_outcome == Some(crate::model::ConflictBehaviorSearchOutcome::Motives)
            }) && !motive_paid
            {
                let source_id = id.to_owned();
                return self.prompt_motive_payment(actor, &source_id);
            }
        }
        if let Some(rest) = option.strip_prefix("team-player:") {
            return self.declare_team_player(actor, rest);
        }
        if let Some(id) = option.strip_prefix("declare:")
            && self.prompt_initiation_rotation(actor, id, option)?
        {
            return Ok(());
        }
        if let Some(id) = option.strip_prefix("declare:")
            && self.prepare_dark_legacy(actor, id, "conflict", option)?
        {
            return Ok(());
        }
        if let Some(rest) = option.strip_prefix("declare-deck:") {
            let mut parts = rest.split(':');
            let id = parts.next().unwrap_or_default();
            let generation = parts.next().and_then(|g| g.parse::<i64>().ok());
            let legal = match self.state.instances.get(id) {
                Some(source) => {
                    Some(source.entry_generation) == generation
                        && self.can_declare_from_deck(actor, source)?
                }
                None => false,
            };
            if !legal {
                return rejected("That deck conflict action changed.");
            }
            return self.begin_deck_declaration(actor, id);
        }
        if option != "decline" && self.no_conflicts_rule() {
            return rejected("No conflicts may be initiated this turn.");
        }
        let index = self.seat_index(actor)?;
        if option == "decline" {
            self.decline_declaration_sources(actor)?;
            let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
            seat.printed_conflict_declined_turn = Some(turn);
            seat.open_declarations_declined_turn = Some(turn);
        }
        if !self.declaration_source_available(actor, option)? {
            return rejected("That non-card conflict source was already used this turn.");
        }
        if self.agenda_victory_declare(actor, option)? {
            return Ok(());
        }
        if self.open_conflict_declarations()
            && let Some(key) = Self::declaration_option_source(option)
        {
            self.state.pending_declaration_source = Some(literal(json!({
                "actor": actor, "key": key,
            }))?);
        }
        if option.starts_with("declare-inspection:") {
            return self.prompt_pci_declaration(actor, option);
        }
        if option.starts_with("declare-printed:") {
            return self.begin_printed_conflict(actor, option);
        }
        if option.starts_with("declare-recapture:") {
            return self.begin_recapture_conflict(actor, option);
        }
        if let Some(card_id) = self.feint_duty(actor).map(|duty| duty.card_id.clone())
            && self.state.phase == PhaseName::Conflict
            && (option == "decline" || option.starts_with("declare:"))
            && option.strip_prefix("declare:") != Some(card_id.as_str())
        {
            let open = self.open_conflict_declarations();
            if self.card_conflict_offer_legal(actor, self.instance(&card_id)?, false, open)? {
                return rejected("Feint requires the revealed conflict at the next legal opportunity.");
            }
        }
        if option == "decline" && self.offer_unexpected_activity(actor)? {
            return Ok(());
        }
        let open = self.open_conflict_declarations();
        let extra = self.extra_card_conflict_available(actor)?;
        let muddy = self.muddy_declaration(actor, None);
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        if option == "decline" {
            seat.recapture_declined_turn = Some(turn);
            if seat.conflict_declared && !extra {
                seat.psi_inspection_declined_turn = Some(turn);
                self.state.cursor += 1;
                return self.prompt_conflict();
            }
        }
        if option.starts_with("declare-perpetual-war:") {
            return self.declare_perpetual_war(actor, option);
        }
        if seat.conflict_declared && !open && !muddy {
            if !extra {
                return rejected("You already used your conflict declaration.");
            }
            if option != "decline" && !option.starts_with("declare:") {
                return rejected("The second conflict must be from a conflict card.");
            }
            let used = seat
                .extra_card_conflicts_used
                .unwrap_or_else(|| i64::from(seat.extra_card_conflict_used == Some(true)));
            seat.extra_card_conflicts_used = Some(used + 1);
            seat.extra_card_conflict_used = Some(true);
        }
        if option != "decline"
            && self
                .state
                .only_initiator_may_declare_until_turn
                .is_some_and(|until| (turn as f64) <= f64::from(until))
            && self.state.only_initiator_may_declare_seat.as_deref() != Some(actor)
        {
            return rejected(
                "Only the Shine in the Night initiator may declare conflicts this turn.",
            );
        }
        super::helpers::at_mut(&mut self.state.factions, index, "factions")?.conflict_declared =
            true;
        if option != "decline" {
            self.pay_standstill_initiate_cost(actor)?;
            if option.starts_with("declare-table-agenda:") {
                return self.begin_table_agenda(actor, option);
            }
            if option.starts_with("declare-first-one:") {
                return self.begin_first_one_declaration(actor, option);
            }
            if option.starts_with("declare-discard:") {
                return self.prompt_generated_discard(actor, option);
            }
            if option == "declare-war" {
                if self.war_conflict_enemy_seats(actor)?.is_empty() {
                    return rejected("No legal war-conflict opponent remains.");
                }
                let partial = json!({
                    "origin": "war",
                    "initiatorSeat": actor,
                    "type": "military",
                    "cardInstanceId": null,
                    "behaviorId": "conflict.war",
                    "faceDown": false,
                    "resolveFirst": false,
                    "rewardMargin": null,
                    "multiSide": false,
                    "war": true,
                    "automaticOpposition": 0,
                });
                let Value::Object(partial) = partial else {
                    return Err(EngineError::Invariant("a war partial"));
                };
                return self.prompt_war_target(actor, partial);
            }
            return self.declare_conflict_card(actor, option, species);
        }
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    /// The `declare:<cardId>` branch.
    fn declare_conflict_card(&mut self, actor: &str, option: &str, species: Option<&str>) -> EngineResult<()> {
        let card_id = option.get("declare:".len()..).unwrap_or("").to_owned();
        let Some(card) = self.state.instances.get(&card_id) else {
            return rejected("That conflict is not available from your hand or Seizing Advantage.");
        };
        if !self.agenda_round_conflict_available(actor, card)? {
            return rejected("That conflict is not available from your hand or Seizing Advantage.");
        }
        let Some(behavior) = self.behavior(card)? else {
            return rejected("That card does not declare a conflict.");
        };
        let Some(spec) = behavior.conflict.as_deref() else {
            return rejected("That card does not declare a conflict.");
        };
        if !self.conversion_declaration_allowed(actor, card)?
            || !self.agenda_round_conflict_budget_allowed(actor, card)?
        {
            return rejected("That conflict admission requirement is not met.");
        }
        let definition = self.def(card)?.into_owned();
        if card.effect_counters.is_some() {
            self.instance_mut(&card_id)?
                .effect_counters
                .iter_mut()
                .for_each(|counters| {
                    counters.remove("initiation-rotation-paid");
                });
        }
        if !self.first_action_conflict_allowed(actor, &behavior.id, spec)? {
            return rejected(if spec.once_per_player_game == Some(true) {
                "You have already played this conflict this game."
            } else {
                "That conflict must be initiated as the first action."
            });
        }
        if !self.identity_allows(&definition, Some(actor))? {
            return rejected(
                "That conflict identity is already in play or its Unique use is spent.",
            );
        }
        if spec.require_free_trade_between_isa_members == Some(true) && !self.isa_trade_admission()? {
            return rejected("Requires an active Free Trade state between ISA members.");
        }
        // Read while the card is still in hand, as the duty requires.
        let feint_duty_id = self.feint_duty(actor).filter(|duty| duty.card_id == card_id).map(|duty| duty.id.clone());
        let card = self.instance(&card_id)?;
        // A dual declaration commits one new physical source entry; its sibling shares it.
        let dual_generation = if spec.dual_conflict_type.as_deref().is_some_and(|kind| !kind.is_empty())
            && !self.in_play(card)
        {
            Some(card.entry_generation.checked_add(1)
                .ok_or(EngineError::Invariant("a dual declaration entry generation overflowed"))?)
        } else {
            None
        };
        let time_grant = self.time_jump_granted(actor, card);
        let from_discard = card.zone == ZoneName::Discard;
        if from_discard
            && !time_grant
            && let Some(error) = self.reaction_card_payment(actor, &card_id, 5.0)?
        {
            return rejected(error);
        }
        if time_grant {
            self.use_time_jump_grant(actor, &card_id)?;
        }
        self.pay_shadow_card_surcharge(actor, &card_id, None)?;
        if let Some(generation) = dual_generation {
            self.instance_mut(&card_id)?.entry_generation = generation;
        }
        self.move_zone(&card_id, ZoneName::Support)?;
        let card = self.instance_mut(&card_id)?;
        card.controller_seat = actor.to_owned();
        card.face_down = true;
        let immediate = self.state.immediate_declaration.as_ref();
        let immediate_extra = immediate.is_some_and(|frame| frame.normal_slot != Some(true));
        let extra_used = faction(&self.state, actor)?
            .extra_card_conflicts_used
            .is_some_and(|used| used != 0);
        let mut partial = Map::new();
        if let Some(id) = feint_duty_id {
            partial.insert("feintDutyId".to_owned(), json!(id));
        }
        partial.insert("agendaRoundSeparateReveal".to_owned(), json!(immediate.is_none()));
        partial.insert("additionalDeclaration".to_owned(), json!(immediate_extra || extra_used));
        partial.insert("origin".to_owned(), json!("card"));
        if let Some(species) = species {
            partial.insert("councilSpecies".to_owned(), json!(species));
        }
        partial.insert("initiatorSeat".to_owned(), json!(actor));
        partial.insert("type".to_owned(), json!(spec.conflict_type));
        partial.insert("cardInstanceId".to_owned(), json!(card_id));
        partial.insert("behaviorId".to_owned(), json!(behavior.id));
        partial.insert("faceDown".to_owned(), json!(true));
        partial.insert("resolveFirst".to_owned(), json!(spec.resolve_first));
        if let Some(last) = spec.resolve_last {
            partial.insert("resolveLast".to_owned(), json!(last));
        }
        partial.insert("rewardMargin".to_owned(), json!(spec.reward_margin));
        partial.insert("multiSide".to_owned(), json!(spec.multi_side));
        partial.insert("war".to_owned(), json!(spec.war));
        partial.insert(
            "automaticOpposition".to_owned(),
            json!(spec.automatic_opposition),
        );
        partial.insert("initiationOperations".to_owned(), json!([]));
        for key in [
            "alternateParticipationAbilities",
            "locationsCapturedIds",
            "locationsNeutralizedIds",
        ] {
            partial.insert(key.to_owned(), json!([]));
        }
        partial.insert("revealedCardId".to_owned(), Value::Null);
        if definition.identity_class == IdentityClass::Unique && spec.unique_if_won != Some(true) {
            self.consume_unique(&card_id)?;
        }
        self.declaration_requirements(actor, &card_id, spec)?;
        if let Some(wanted) = spec.require_reveal_hand_bold_trait.as_deref().filter(|wanted| !wanted.is_empty()) {
            return self.prompt_densha_reveal(actor, partial, wanted);
        }
        let card = self.instance(&card_id)?;
        match spec.automatic_opposition_from {
            Some(ConflictBehaviorAutomaticOppositionFrom::ShadowInfluence) => {
                partial.insert(
                    "automaticOpposition".to_owned(),
                    number(self.play_shadow_influence(actor, card)?),
                );
            }
            Some(ConflictBehaviorAutomaticOppositionFrom::MaxShadowVorlon) => {
                let amount = crate::model::js::max(
                    self.play_shadow_influence(actor, card)?,
                    self.play_vorlon_influence(actor, card)?,
                );
                partial.insert("automaticOpposition".to_owned(), number(amount));
            }
            _ => {}
        }
        partial.insert("initiationOperations".to_owned(), json!([]));
        if let Some(abilities) = spec
            .allow_alternate_participation
            .as_ref()
            .filter(|list| !list.is_empty())
        {
            partial.insert(
                "alternateParticipationAbilities".to_owned(),
                json!(abilities),
            );
        }
        if let Some(abilities) = spec
            .allow_alternate_opposition
            .as_ref()
            .filter(|list| !list.is_empty())
        {
            partial.insert("alternateOppositionAbilities".to_owned(), json!(abilities));
        }
        if self.defer_conflict_target(actor, &partial, "card", super::initiation_targets::card_conflict_has_target_step(spec))? {
            return Ok(());
        }
        let Some(partial) = self.prompt_card_conflict_target(actor, partial, &behavior, &card_id)? else {
            return Ok(());
        };
        self.add_conflict(&partial)?;
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    /// ts: Engine.promptCardConflictTarget. The card conflict's target step; bug 12 runs it at
    /// declaration only outside the Conflict Round, otherwise at initiation. Gives the partial
    /// back when the card has no target step.
    pub(super) fn prompt_card_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        behavior: &crate::model::Behavior,
        card_id: &str,
    ) -> EngineResult<Option<Map<String, Value>>> {
        let Some(spec) = behavior.conflict.as_deref() else {
            return Ok(Some(partial));
        };
        if spec.multilateral_outcome == Some(ConflictBehaviorMultilateralOutcome::Fight) {
            { self.prompt_multilateral_targets(actor, &partial)?; return Ok(None); }
        }
        if spec.conflict_control == Some(ConflictBehaviorConflictControl::Heart) {
            { self.declare_heart_target(actor, card_id, partial)?; return Ok(None); }
        }
        if spec.condition_conflict == Some(ConflictBehaviorConditionConflict::ForceBack) {
            { self.prompt_force_back(actor, &partial)?; return Ok(None); }
        }
        if spec.pair_target.is_some() {
            { self.prompt_faction_pair(actor, partial, spec)?; return Ok(None); }
        }
        if matches!(
            spec.late_conflict_kind,
            Some(
                crate::model::ConflictBehaviorLateConflictKind::Mercy
                    | crate::model::ConflictBehaviorLateConflictKind::Raid
            )
        ) {
            { self.late_conflict_race_prompt(actor, partial)?; return Ok(None); }
        }
        if spec.time_jump == Some(true) {
            { self.time_jump_prompt(actor, partial)?; return Ok(None); }
        }
        if let Some(gate) = &spec.target_fleet {
            { self.prompt_fleet_conflict_target(actor, partial, gate)?; return Ok(None); }
        }
        if spec.conference == Some(ConflictBehaviorConference::Bluff) {
            { self.prompt_bluff_target(actor, partial)?; return Ok(None); }
        }
        if spec.target_location.is_some() {
            { self.prompt_location_conflict_target(actor, partial, spec)?; return Ok(None); }
        }
        if spec.target_character.is_some() {
            { self.prompt_character_conflict_target(actor, partial, spec)?; return Ok(None); }
        }
        if spec.continuity_policy == Some(crate::model::ContinuityCardPolicy::Defuse)
            || spec.target_conflict_income == Some(true)
            || spec.choose_participation_abilities == Some(true)
        {
            { self.prompt_drakh_conflict_declaration(actor, partial, spec)?; return Ok(None); }
        }
        if let Some(gate) = &spec.target_agenda {
            let copies = behavior.copy_entry_kind == Some(BehaviorCopyEntryKind::Agenda);
            { self.prompt_agenda_conflict_target(actor, partial, spec, gate, copies)?; return Ok(None); }
        }
        if let Some(gate) = &spec.target_discard_character {
            { self.prompt_discard_character_conflict_target(actor, partial, gate.other_owner)?; return Ok(None); }
        }
        if spec.target_any_in_play == Some(true) {
            { self.prompt_any_in_play_conflict_target(actor, partial, spec)?; return Ok(None); }
        }
        if let Some(gate) = &spec.target_faction {
            { self.prompt_faction_conflict_target(actor, partial, gate)?; return Ok(None); }
        }
        use crate::model::ConflictBehaviorCivicOutcome::{Agitation, Euphrates, Genocide};
        match spec.civic_outcome {
            Some(Agitation) => {
                self.prompt_agitation_targets(actor, partial)?;
                return Ok(None);
            }
            Some(Euphrates | Genocide) => {
                self.prompt_single_civic_targets(actor, partial)?;
                return Ok(None);
            }
            _ => {}
        }
        if spec.target_any_race == Some(true) {
            self.prompt_race_conflict_target(actor, partial)?;
            return Ok(None);
        }
        if spec.war || spec.conflict_type == "military" && spec.targetless_military != Some(true) {
            { self.prompt_war_target(actor, partial)?; return Ok(None); }
        }
        Ok(Some(partial))
    }

    // ts: Engine.civicTargetOptions, Agitation
    pub(super) fn agitation_targets(&self, actor: &str) -> EngineResult<Vec<([String; 2], String)>> {
        let kind = DeclaredKind { conflict_type: "diplomacy", behavior_id: "conflict.agitation" };
        let gate: ConflictBehaviorTargetFaction = literal(json!({"otherFaction":false,"raceWide":true}))?;
        let mut endpoints = std::collections::BTreeMap::new();
        for seat in active_factions(&self.state) {
            let race = self.political_race(seat);
            let accepted = self.faction_conflict_target_legal(actor, seat, &gate, &kind)?;
            let entry = endpoints.entry(race.clone()).or_insert_with(|| {
                (true, if seat.faction_id == race { self.name(&seat.seat_id) } else { race })
            });
            entry.0 &= accepted;
        }
        let endpoints: Vec<_> = endpoints.into_iter().filter(|(_, (accepted, _))| *accepted).collect();
        let mut pairs = Vec::new();
        for (index, (a, (_, a_name))) in endpoints.iter().enumerate() {
            for (b, (_, b_name)) in endpoints.iter().skip(index + 1) {
                pairs.push(([a.clone(), b.clone()], format!("{a_name} and {b_name}")));
            }
        }
        Ok(pairs)
    }

    fn prompt_agitation_targets(&mut self, actor: &str, partial: Map<String, Value>) -> EngineResult<()> {
        let source = partial.get("cardInstanceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Agitation: missing source"))?;
        let generation = self.instance(source)?.entry_generation;
        let mut options = Vec::new();
        for (pair, label) in self.agitation_targets(actor)? {
            options.push(json!({"id":civic_option_id(&pair),"label":label}));
        }
        if options.is_empty() {
            return rejected("No legal political target.");
        }
        let choice = self.choice(
            json!({
                "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":"Choose two political races.",
                "publicPrompt":format!("{} is choosing political targets.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({"flow":"civic-targets","partial":&partial,"generation":generation,"turn":self.state.turn}))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.civicTargetOptions, the single-race kinds
    fn single_civic_targets(
        &self,
        actor: &str,
        behavior_id: &str,
        narn_or_centauri: bool,
    ) -> EngineResult<Vec<(String, String)>> {
        let kind = DeclaredKind { conflict_type: "diplomacy", behavior_id };
        let gate: ConflictBehaviorTargetFaction = literal(json!({"otherFaction":false,"raceWide":true}))?;
        let mut endpoints = std::collections::BTreeMap::new();
        for seat in active_factions(&self.state) {
            let race = self.political_race(seat);
            let accepted = self.faction_conflict_target_legal(actor, seat, &gate, &kind)?;
            let entry = endpoints.entry(race.clone()).or_insert_with(|| {
                let label = if seat.faction_id == race { self.name(&seat.seat_id) } else { race };
                (true, label, seat.race.clone())
            });
            entry.0 &= accepted;
        }
        Ok(endpoints.into_iter()
            .filter(|(_, (accepted, _, race))| *accepted && (!narn_or_centauri || race == "Narn" || race == "Centauri"))
            .map(|(endpoint, (_, label, _))| (endpoint, label))
            .collect())
    }

    // ts: Engine.promptCivicTargets, the single-race kinds
    fn prompt_single_civic_targets(&mut self, actor: &str, partial: Map<String, Value>) -> EngineResult<()> {
        let source = partial.get("cardInstanceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Civic target: missing source"))?;
        let generation = self.instance(source)?.entry_generation;
        let behavior_id = partial.get("behaviorId").and_then(Value::as_str).unwrap_or("");
        let euphrates = behavior_id == "conflict.euphrates-treaty";
        let options: Vec<Value> = self.single_civic_targets(actor, behavior_id, euphrates)?.into_iter()
            .map(|(endpoint, label)| json!({"id":civic_option_id(std::slice::from_ref(&endpoint)),"label":label}))
            .collect();
        if options.is_empty() {
            return rejected("No legal political target.");
        }
        let choice = self.choice(
            json!({
                "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":"Choose a political race.",
                "publicPrompt":format!("{} is choosing political targets.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({"flow":"civic-targets","partial":&partial,"generation":generation,"turn":self.state.turn}))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_agitation_targets(
        &mut self, actor: &str, selected: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("Those political targets changed.".to_owned());
        let Some(Value::Object(mut partial)) = pending.resume.get("partial").cloned() else {
            return Err(changed());
        };
        let behavior_id = partial.get("behaviorId").and_then(Value::as_str).unwrap_or("").to_owned();
        if partial.get("initiatorSeat").and_then(Value::as_str) != Some(actor)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !partial.get("cardInstanceId").and_then(Value::as_str)
                .and_then(|id| self.state.instances.get(id)).is_some_and(|source| {
                    source.zone == ZoneName::Support && source.controller_seat == actor
                        && Some(source.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
                })
        {
            return Err(changed());
        }
        let endpoints: Vec<String> = match behavior_id.as_str() {
            "conflict.agitation" => {
                let found = self.agitation_targets(actor)?.into_iter()
                    .find(|(pair, _)| civic_option_id(pair) == selected);
                let Some((pair, _)) = found else { return Err(changed()) };
                pair.to_vec()
            }
            "conflict.euphrates-treaty" | "conflict.proof-of-genocide" => {
                let euphrates = behavior_id == "conflict.euphrates-treaty";
                let found = self.single_civic_targets(actor, &behavior_id, euphrates)?.into_iter()
                    .find(|(endpoint, _)| civic_option_id(std::slice::from_ref(endpoint)) == selected);
                let Some((endpoint, _)) = found else { return Err(changed()) };
                vec![endpoint]
            }
            _ => return Err(EngineError::Invariant("This conflict has no civic targets.")),
        };
        let members = endpoints.iter().map(|endpoint| {
            active_factions(&self.state).find(|seat| self.political_race(seat) == *endpoint)
                .map(|seat| (seat.seat_id.clone(), seat.race.clone())).ok_or_else(changed)
        }).collect::<EngineResult<Vec<_>>>()?;
        partial.insert("civicTargets".to_owned(), json!(endpoints));
        let id = self.add_conflict(&partial)?;
        if let [(seat_id, race)] = members.as_slice() {
            let civil = self.state.civil_war_races.contains(race);
            let conflict = self.conflict_mut(&id)?;
            conflict.target_faction_seat = Some(seat_id.clone());
            if !civil {
                conflict.target_race = Some(race.clone());
            }
        } else {
            let seats: Vec<String> = members.into_iter().map(|(seat, _)| seat).collect();
            self.conflict_mut(&id)?.pair_targets = Some(literal(json!(seats))?);
        }
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    /// The card's initiation requirements, with TypeScript's messages.
    fn declaration_requirements(
        &self,
        actor: &str,
        card_id: &str,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        if let Some(minimum) = spec.require_unique_lowest_influence_and_power {
            let own = faction(&self.state, actor)?;
            let rating = self.reader().effective_influence_rating(own)?;
            let power = self.power_of(own)?;
            let mut beaten = rating < minimum.0;
            for other in active_factions(&self.state).filter(|seat| seat.seat_id != actor) {
                beaten |= self.reader().effective_influence_rating(other)? <= rating || self.power_of(other)? <= power;
            }
            if beaten {
                return rejected("Requires the single lowest influence and power, and sufficient influence.");
            }
        }
        if spec.death_of_kosh == Some(true) && !self.death_kosh_marks(actor)? {
            return rejected("The ambassador needs five marks of one type.");
        }
        let seat = faction(&self.state, actor)?;
        if spec.require_drakh_faction == Some(true) && !seat.drakh {
            return rejected("Only a Drakh faction may initiate this conflict.");
        }
        if let Some(need) = spec.require_faction_marks.as_ref()
            && !self.entry_mark_requirement_met(actor, need, None)?
        {
            return rejected(format!(
                "Requires {} {} marks.",
                need.amount,
                serde_json::to_value(need.mark)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .ok_or(EngineError::Invariant("a mark name"))?
            ));
        }
        if let Some(forbidden) = spec.forbid_own_faction_marks.as_ref()
            && self.faction_mark_total(seat, forbidden.mark)? > 0.0
        {
            return rejected(format!(
                "Cannot initiate while you have {} marks.",
                serde_json::to_value(forbidden.mark)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .ok_or(EngineError::Invariant("a mark name"))?
            ));
        }
        if let Some(wanted) = spec
            .require_controlled_trait
            .as_deref()
            .filter(|t| !t.is_empty())
            && !self.controls_bold_trait(actor, wanted)?
        {
            return rejected(format!("Requires a controlled {wanted}."));
        }
        if let Some(name) = spec
            .require_named_card_in_play
            .as_deref()
            .filter(|n| !n.is_empty())
            && !self.named_card_in_play(&name.to_lowercase(), false)?
        {
            return rejected(format!("{name} must be in play."));
        }
        if spec.require_isa_influence_twice_shadow_vorlon == Some(true) {
            if !self.state.isa.exists || self.state.isa.members.is_empty() {
                return rejected("Requires the ISA with members in play.");
            }
            let mut combined = 0.0;
            for member in &self.state.isa.members {
                combined += faction(&self.state, member)?.influence_rating as f64;
            }
            let card = self.instance(card_id)?;
            let threshold =
                2.0 * (self.play_shadow_influence(actor, card)? + self.play_vorlon_influence(actor, card)?);
            if combined < threshold {
                return rejected(
                    "ISA influence must be at least twice combined Shadow and Vorlon influence.",
                );
            }
        }
        for needle in spec.forbid_name_includes_in_play.iter().flatten() {
            if self.named_card_in_play(&needle.to_lowercase(), true)? {
                return rejected(format!("Cannot initiate while {needle} is in play."));
            }
        }
        for name in spec.forbid_ever_entered_names.iter().flatten() {
            let wanted = name.to_lowercase();
            if self
                .state
                .ever_entered_names
                .iter()
                .any(|entry| entry.to_lowercase() == wanted)
            {
                return rejected(format!("Cannot initiate after {name} has entered play."));
            }
        }
        if let Some(wanted) = spec
            .require_bold_trait_in_play
            .as_deref()
            .filter(|t| !t.is_empty())
        {
            let needle = wanted.to_lowercase();
            let mut found = false;
            for card in self.state.instances.values() {
                if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && self
                        .effective_bold_traits(card)?
                        .iter()
                        .any(|t| t.to_lowercase().contains(&needle))
                {
                    found = true;
                    break;
                }
            }
            if !found {
                return rejected(format!("Requires {wanted} in play."));
            }
        }
        Ok(())
    }

    /// Whether a card in the support row or Inner Circle has the lowercase name, or contains it.
    fn named_card_in_play(&self, needle: &str, contains: bool) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            let name = self.def(card)?.name.to_lowercase();
            if if contains {
                name.contains(needle)
            } else {
                name == needle
            } {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Publishes a target choice with the conflict being declared in its resume record.
    fn prompt_target(
        &mut self,
        actor: &str,
        question: &TargetQuestion<'_>,
        options: Vec<(String, String)>,
        resume: Map<String, Value>,
    ) -> EngineResult<()> {
        let TargetQuestion {
            kind,
            prompt,
            public_noun,
            source,
        } = *question;
        let options: Vec<Value> = options
            .into_iter()
            .map(|(id, label)| json!({ "id": id, "label": label }))
            .collect();
        let mut partial = json!({
            "chooserSeat": actor,
            "kind": kind,
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!("{} is choosing {public_noun}.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        if let (Some(source), Some(map)) = (source, partial.as_object_mut()) {
            map.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.conflictTargetResume
    /// The source's and targets' entry generations, for cards that validate target entries.
    fn conflict_target_resume(
        &self,
        flow: &str,
        partial: &Map<String, Value>,
        option_ids: &[String],
    ) -> EngineResult<Map<String, Value>> {
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!(flow));
        resume.insert("partial".to_owned(), Value::Object(partial.clone()));
        let Some(source) = self
            .state
            .instances
            .get(partial_text(partial, "cardInstanceId"))
        else {
            return Ok(resume);
        };
        let validate = self.behavior(source)?.is_some_and(|b| {
            b.conflict
                .as_ref()
                .is_some_and(|c| c.validate_target_entries == Some(true))
        });
        if !validate {
            return Ok(resume);
        }
        let mut generations = Map::new();
        for option in option_ids {
            let id = option.split_once(':').map_or(option.as_str(), |(_, id)| id);
            if let Some(card) = self.state.instances.get(id) {
                generations.insert(id.to_owned(), json!(card.entry_generation));
            }
        }
        resume.insert(
            "sourceGeneration".to_owned(),
            json!(source.entry_generation),
        );
        resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        Ok(resume)
    }

    // ts: Engine.defuseTargets and Engine.takingCreditTargets
    pub(super) fn drakh_target_conflicts(&self, actor: &str, defuse: bool) -> EngineResult<Vec<&crate::model::ConflictState>> {
        let mut found = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != crate::model::ConflictStateStatus::Initiated {
                continue;
            }
            let keep = if defuse {
                conflict.r#type == "military" && !conflict.multi_side && conflict.initiator_seat != actor
            } else {
                match conflict.card_instance_id.as_deref().filter(|id| !id.is_empty()) {
                    None => true,
                    Some(id) => match self.state.instances.get(id) {
                        Some(card) => self.def(card)?.name != "The Great Machine",
                        None => return Err(EngineError::Invariant("a conflict card in play")),
                    },
                }
            };
            if keep {
                found.push(conflict);
            }
        }
        Ok(found)
    }

    // ts: Engine.promptDrakhConflictDeclaration
    fn prompt_drakh_conflict_declaration(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        let abilities = spec.choose_participation_abilities == Some(true);
        let defuse = spec.continuity_policy == Some(crate::model::ContinuityCardPolicy::Defuse);
        let options: Vec<Value> = if abilities {
            crate::model::ABILITIES
                .iter()
                .map(|ability| json!({"id": super::participation::ability_text(*ability), "label": super::participation::ability_text(*ability)}))
                .collect()
        } else {
            let mut options = Vec::new();
            for conflict in self.drakh_target_conflicts(actor, defuse)? {
                let label = match conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                    Some(card) => self.def(card)?.name.clone(),
                    None => conflict.r#type.clone(),
                };
                options.push(json!({"id": conflict.id, "label": label}));
            }
            options
        };
        if options.is_empty() {
            return rejected("There is no legal target conflict.");
        }
        let source_id = partial_text(&partial, "cardInstanceId").to_owned();
        let generation = self.instance(&source_id)?.entry_generation;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": if abilities {
                    "Choose one to five abilities usable in this conflict."
                } else {
                    "Choose another conflict whose income to claim."
                },
                "publicPrompt": format!("{} is choosing conflict details.", self.name(actor)),
                "options": options, "min": 1, "max": if abilities { 5 } else { 1 },
            }),
            literal(json!({
                "flow": "drakh-declaration", "partial": partial, "sourceId": source_id,
                "generation": generation,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishDrakhDeclaration
    pub(super) fn finish_drakh_declaration(
        &mut self,
        actor: &str,
        ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That declaration source changed.".to_owned());
        let mut partial = resume_partial(pending)?;
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)).ok_or_else(changed)?;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || source.zone != ZoneName::Support
            || source.controller_seat != actor
        {
            return Err(changed());
        }
        let behavior = crate::engine::content::get_behavior(partial.get("behaviorId").and_then(Value::as_str))?;
        let rule = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        if rule.is_some_and(|rule| rule.choose_participation_abilities == Some(true)) {
            let named: Vec<crate::model::AbilityName> =
                ids.iter().filter_map(|id| super::participation::ability_named(id)).collect();
            let distinct = ids.iter().collect::<std::collections::BTreeSet<_>>().len() == ids.len();
            if ids.is_empty() || ids.len() > 5 || !distinct || named.len() != ids.len() {
                return rejected("Choose distinct native abilities.");
            }
            partial.insert("alternateParticipationAbilities".to_owned(), json!(ids));
            let id = self.add_conflict(&partial)?;
            self.conflict_mut(&id)?.chosen_participation_abilities = Some(named);
        } else {
            let defuse = rule.is_some_and(|rule| {
                rule.continuity_policy == Some(crate::model::ContinuityCardPolicy::Defuse)
            });
            let target = match ids {
                [only] => self.drakh_target_conflicts(actor, defuse)?
                    .into_iter().find(|c| &c.id == only).map(|c| c.id.clone()),
                _ => None,
            };
            let Some(target) = target else {
                return rejected("That target conflict changed.");
            };
            let id = self.add_conflict(&partial)?;
            self.conflict_mut(&id)?.target_conflict_id = Some(target);
        }
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.promptAgendaConflictTarget
    fn prompt_agenda_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
        gate: &ConflictBehaviorTargetAgenda,
        copies: bool,
    ) -> EngineResult<()> {
        let physical = partial.get("cardInstanceId").and_then(Value::as_str);
        let options = self.agenda_conflict_targets(actor, physical, spec, gate, copies)?;
        if options.is_empty() {
            return rejected("There is no legal agenda target for that conflict.");
        }
        let ids: Vec<String> = options.iter().map(|(id, _)| id.clone()).collect();
        let resume = self.conflict_target_resume("agenda-conflict-target", &partial, &ids)?;
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "agenda-conflict-target",
                prompt: "Choose the target agenda.",
                public_noun: "an agenda target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.agendaConflictTargets
    pub(super) fn agenda_conflict_targets(
        &self,
        actor: &str,
        physical: Option<&str>,
        spec: &ConflictBehavior,
        gate: &ConflictBehaviorTargetAgenda,
        copies: bool,
    ) -> EngineResult<Vec<(String, String)>> {
        let physical = physical.and_then(|id| self.state.instances.get(id));
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Agenda || card.zone != ZoneName::Agenda {
                continue;
            }
            if copies && (card.face_down || !self.copy_agenda_allowed(actor, &definition, physical)?) {
                continue;
            }
            if spec.continuity_policy == Some(crate::model::ContinuityCardPolicy::Compensation)
                && self.continuity_agenda_power(card)? <= 0.0
            {
                continue;
            }
            if gate.other_controller == Some(true) && card.controller_seat == actor
                || gate.exclude_drakh == Some(true)
                    && definition.printed_race.as_deref() == Some("Drakh")
                || gate.require_non_major == Some(true)
                    && self.behavior(card)?.is_some_and(|b| {
                        b.agenda.as_deref().is_some_and(|a| a.major)
                    })
                || gate.require_hidden == Some(true) && !card.face_down
            {
                continue;
            }
            let label = if card.face_down {
                "Hidden agenda".to_owned()
            } else {
                definition.name.clone()
            };
            options.push((format!("agenda-target:{}", card.id), label));
        }
        Ok(options)
    }

    // ts: Engine.finishAgendaConflictTarget
    fn finish_agenda_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(agenda_id) = option.strip_prefix("agenda-target:") else {
            return rejected("Illegal agenda target.");
        };
        let Some(agenda) = self.state.instances.get(agenda_id) else {
            return rejected("That agenda is missing.");
        };
        let generation = agenda.entry_generation;
        let controller = agenda.controller_seat.clone();
        let face_down = agenda.face_down;
        let definition = self.def(agenda)?;
        let identity_key = definition.identity_key.clone();
        let name = definition.name.clone();
        let partial = resume_partial(pending)?;
        self.validate_reviewed_conflict_target(actor, agenda_id, &partial, pending)?;
        let conflict_id = self.add_conflict(&partial)?;
        let behavior_id = self.conflict(&conflict_id)?.behavior_id.clone();
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        self.conflict_mut(&conflict_id)?.target_card_id = Some(agenda_id.to_owned());
        if behavior.as_ref().is_some_and(|b| {
            b.copy_entry_kind == Some(BehaviorCopyEntryKind::Agenda)
        }) {
            self.plan_agenda_copy(actor, &conflict_id, agenda_id, partial_text(&partial, "cardInstanceId"))?;
        }
        let conflict = self.conflict_mut(&conflict_id)?;
        if spec.is_some_and(|s| {
            s.continuity_policy == Some(crate::model::ContinuityCardPolicy::Compensation)
        }) {
            conflict.continuity_compensation_target =
                Some(ConflictStateContinuityCompensationTarget {
                    id: agenda_id.to_owned(),
                    generation,
                    seat: controller.clone(),
                    identity_key,
                });
        }
        if spec.is_some_and(|s| {
            s.targeted_resolution == Some(crate::model::ConflictBehaviorTargetedResolution::TrialFire)
        }) {
            conflict.target_faction_seat = Some(controller);
        }
        conflict.target_card_generation = Some(generation);
        let target = if face_down { "a hidden agenda" } else { name.as_str() };
        let message = format!("{} targets {target}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.promptTargetConversionAbility
    fn prompt_target_conversion_ability(
        &mut self,
        partial: Map<String, Value>,
        target_id: &str,
        first: Option<&str>,
    ) -> EngineResult<()> {
        let source = self.instance(partial_text(&partial, "cardInstanceId"))?;
        let (source_id, generation) = (source.id.clone(), source.entry_generation);
        let hole = target_conversion_hole(partial_text(&partial, "behaviorId"))?;
        let target = self.instance(target_id)?;
        let (target_generation, controller) = (target.entry_generation, target.controller_seat.clone());
        let chooser = if first.is_some() {
            controller.clone()
        } else {
            partial_text(&partial, "initiatorSeat").to_owned()
        };
        let options: Vec<Value> = conversion_choices(hole)
            .iter()
            .map(|id| json!({ "id": id, "label": id }))
            .collect();
        let question = json!({
            "chooserSeat": chooser,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": if hole {
                "Designate Diplomacy, Intrigue or Leadership for the target."
            } else {
                "Choose an ability usable in this conflict."
            },
            "publicPrompt": format!("{} is choosing a conflict ability.", self.name(&chooser)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        for (key, value) in [
            ("flow", json!("target-conversion-ability")),
            ("partial", Value::Object(partial)),
            ("sourceId", json!(source_id)),
            ("generation", json!(generation)),
            ("targetId", json!(target_id)),
            ("targetGeneration", json!(target_generation)),
            ("targetController", json!(controller)),
            ("turn", json!(self.state.turn)),
        ] {
            resume.insert(key.to_owned(), value);
        }
        if let Some(first) = first {
            resume.insert("first".to_owned(), json!(first));
        }
        let choice = self.choice(question, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishTargetConversionAbility
    pub(crate) fn finish_target_conversion_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let mut partial = resume_partial(pending)?;
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or("");
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let first = pending.resume.get("first").and_then(Value::as_str);
        let behavior = crate::engine::content::get_behavior(Some(partial_text(&partial, "behaviorId")))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        let hole = target_conversion_hole(partial_text(&partial, "behaviorId"))?;
        let source = self.state.instances.get(text("sourceId"));
        let target = self.state.instances.get(text("targetId"));
        let initiator = partial_text(&partial, "initiatorSeat").to_owned();
        let legal = match (source, target, spec) {
            (Some(source), Some(target), Some(spec)) => {
                Some(source.entry_generation) == number("generation")
                    && source.zone == ZoneName::Support
                    && source.controller_seat == initiator
                    && Some(target.entry_generation) == number("targetGeneration")
                    && target.controller_seat == text("targetController")
                    && self.reviewed_conflict_target_legal(&initiator, spec, &target.id)?
                    && actor == if first.is_some() { &target.controller_seat } else { &initiator }
                    && Some(self.state.turn) == number("turn")
                    && conversion_choices(hole).contains(&option)
            }
            _ => false,
        };
        let (true, Some(source), Some(target)) = (legal, source, target) else {
            return rejected("That conflict ability choice changed.");
        };
        let (source_id, target_id, target_generation) =
            (source.id.clone(), target.id.clone(), target.entry_generation);
        if !hole && first.is_none() {
            return self.prompt_target_conversion_ability(partial, &target_id, Some(option));
        }
        if hole {
            let ability = literal(json!(option))?;
            self.instance_mut(&source_id)?.host_ability_selection =
                Some(Box::new(CardInstanceHostAbilitySelection {
                    ability,
                    host_generation: target_generation,
                }));
            partial.insert("alternateOppositionAbilities".to_owned(), json!([option]));
        } else {
            let mut abilities = vec![first.unwrap_or(option)];
            if !abilities.contains(&option) {
                abilities.push(option);
            }
            partial.insert("alternateParticipationAbilities".to_owned(), json!(abilities));
            partial.insert("alternateOppositionAbilities".to_owned(), json!(abilities));
        }
        let named = self.initiating_conflict(None).is_some();
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(target_id.clone());
        conflict.target_card_generation = Some(target_generation);
        if named {
            let initiator = self.conflict(&conflict_id)?.initiator_seat.clone();
            let message = format!("{} targets {}.", self.name(&initiator), self.def(self.instance(&target_id)?)?.name);
            self.log("public", &message, None)?;
        }
        self.next_declaration()
    }

    // ts: Engine.promptFactionConflictTarget
    pub(crate) fn prompt_faction_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        gate: &ConflictBehaviorTargetFaction,
    ) -> EngineResult<()> {
        let conflict_type = partial_text(&partial, "type").to_owned();
        let behavior_id = partial_text(&partial, "behaviorId").to_owned();
        let kind = DeclaredKind {
            conflict_type: &conflict_type,
            behavior_id: &behavior_id,
        };
        let mut options = Vec::new();
        for entry in active_factions(&self.state) {
            if self.faction_conflict_target_legal(actor, entry, gate, &kind)? {
                let label = if gate.other_race == Some(true)
                    && !self.state.civil_war_races.contains(&entry.race)
                {
                    entry.race.clone()
                } else {
                    entry.display_name.clone()
                };
                options.push((format!("faction-target:{}", entry.seat_id), label));
            }
        }
        if options.is_empty() {
            return rejected("There is no legal faction target for that conflict.");
        }
        let ids: Vec<String> = options.iter().map(|(id, _)| id.clone()).collect();
        let resume = self.conflict_target_resume("faction-conflict-target", &partial, &ids)?;
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "faction-conflict-target",
                prompt: "Choose the target faction.",
                public_noun: "a faction target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.promptCharacterConflictTarget
    pub(super) fn prompt_character_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        let targets = self.character_conflict_targets(actor, spec)?;
        let options = self.card_options("char-target:", &targets)?;
        if options.is_empty() {
            return rejected("There is no legal character target for that conflict.");
        }
        let ids: Vec<String> = options.iter().map(|(id, _)| id.clone()).collect();
        let resume = self.conflict_target_resume("character-conflict-target", &partial, &ids)?;
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "character-conflict-target",
                prompt: "Choose the target character.",
                public_noun: "a character target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.promptLocationConflictTarget
    pub(super) fn prompt_location_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        let gate = spec
            .target_location
            .as_ref()
            .ok_or(EngineError::Invariant("a location gate"))?;
        let targets =
            self.location_conflict_targets(actor, partial_text(&partial, "type"), gate)?;
        let options = self.card_options("loc-target:", &targets)?;
        if options.is_empty() {
            return rejected("There is no legal location target for that conflict.");
        }
        let ids: Vec<String> = options.iter().map(|(id, _)| id.clone()).collect();
        let resume = self.conflict_target_resume("location-conflict-target", &partial, &ids)?;
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "location-conflict-target",
                prompt: "Choose the target location.",
                public_noun: "a location target",
                source: None,
            },
            options,
            resume,
        )
    }

    /// `{ id: prefix + card.id, label: name }` for each card.
    fn card_options(&self, prefix: &str, ids: &[String]) -> EngineResult<Vec<(String, String)>> {
        ids.iter()
            .map(|id| {
                let name = self.def(self.instance(id)?)?.name.clone();
                Ok((format!("{prefix}{id}"), name))
            })
            .collect()
    }

    // ts: Engine.promptRaceConflictTarget
    fn prompt_race_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(partial_text(&partial, "cardInstanceId"))
            .map(|source| (source.id.clone(), source.entry_generation));
        let mut races: Vec<String> = Vec::new();
        for entry in active_factions(&self.state) {
            if !races.contains(&entry.race) {
                races.push(entry.race.clone());
            }
        }
        let mut open = Vec::new();
        for race in races {
            if !self.corporate_race_protection(&race)? {
                open.push(race);
            }
        }
        open.sort_by(|a, b| crate::model::js::compare_utf16(a, b));
        let Some((source_id, generation)) = source.filter(|_| !open.is_empty()) else {
            return rejected("There is no race to target.");
        };
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("race-conflict-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        resume.insert("generation".to_owned(), json!(generation));
        let options = open.into_iter().map(|race| (race.clone(), race)).collect();
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "list",
                prompt: "Choose the target race.",
                public_noun: "a race",
                source: Some(&source_id),
            },
            options,
            resume,
        )
    }

    // ts: Engine.anyInPlayConflictTargets
    /// Returns the legal targets' IDs.
    pub(crate) fn any_in_play_targets(
        &self,
        actor: &str,
        behavior_id: &str,
        spec: &ConflictBehavior,
    ) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.crusade_protected(card)?
                && matches!(
                    card.zone,
                    ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
                )
                && !self.non_permanent_target(card)?
                && self.conflict_asset_legal(actor, card, behavior_id, Some(spec))?
            {
                targets.push(card.id.clone());
            }
        }
        Ok(targets)
    }

    // ts: Engine.anyInPlayConflictTargets
    pub(crate) fn any_in_play_conflict_target_options(
        &self,
        actor: &str,
        partial: &Value,
    ) -> EngineResult<Vec<Value>> {
        let behavior_id = match partial.get("behaviorId") {
            None | Some(Value::Null) => "",
            Some(Value::String(id)) => id.as_str(),
            Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => "",
            Some(_) => {
                return Err(EngineError::Invariant("A conflict's behaviorId is not a string."));
            }
        };
        let behavior = super::content::get_behavior((!behavior_id.is_empty()).then_some(behavior_id))?;
        let effect = behavior.as_ref().and_then(|behavior| behavior.conflict.as_deref());
        let ids = if let Some(effect) = effect {
            self.any_in_play_targets(actor, behavior_id, effect)?
        } else {
            let mut targets = Vec::new();
            for card in self.state.instances.values() {
                if !self.crusade_protected(card)?
                    && matches!(
                        card.zone,
                        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
                    )
                    && self.conflict_asset_legal(actor, card, behavior_id, None)?
                {
                    targets.push(card.id.clone());
                }
            }
            targets
        };
        let mut options = Vec::with_capacity(ids.len());
        for id in ids {
            let card = self
                .state
                .instances
                .get(&id)
                .ok_or(EngineError::Invariant("a computed in-play conflict target"))?;
            let definition = self.def(card)?;
            let label = if card.face_down && definition.primary_type == CardType::Agenda {
                "Face-down agenda"
            } else {
                definition.name.as_str()
            };
            options.push(json!({
                "id": format!("any-play-target:{}", card.id),
                "label": label,
            }));
        }
        Ok(options)
    }

    // ts: Engine.controlConflictTargetRefs
    /// Which targets a declaration offer names in advance.
    pub(crate) fn control_conflict_target_refs(
        &self,
        actor: &str,
        card: &crate::model::CardInstance,
    ) -> EngineResult<Option<Vec<String>>> {
        let Some(behavior) = self.behavior(card)? else {
            return Ok(None);
        };
        let Some(spec) = behavior.conflict.as_deref() else {
            return Ok(None);
        };
        if spec.target_any_in_play == Some(true) {
            return Ok(Some(self.any_in_play_targets(actor, &behavior.id, spec)?));
        }
        if spec
            .discard_conflict_target_if_won_by
            .is_some_and(|m| crate::model::js::truthy_number(m.0))
            || spec.psi_attack_sustain == Some(true)
            || spec.verdict == Some(crate::model::ConflictBehaviorVerdict::Blackmail)
        {
            return Ok(Some(self.character_conflict_targets(actor, spec)?));
        }
        if spec.rebellion_location == Some(true)
            && let Some(gate) = spec.target_location.as_ref()
        {
            return Ok(Some(self.location_conflict_targets(
                actor,
                &spec.conflict_type,
                gate,
            )?));
        }
        if spec.inspection_reward
            == Some(crate::model::ConflictBehaviorInspectionReward::FirstPsiHandDiscard)
        {
            let gate = spec.target_faction.as_ref().ok_or(EngineError::Invariant(
                "an inspection reward without a target",
            ))?;
            let kind = DeclaredKind {
                conflict_type: &spec.conflict_type,
                behavior_id: &behavior.id,
            };
            let mut seats = Vec::new();
            for entry in active_factions(&self.state) {
                if self.faction_conflict_target_legal(actor, entry, gate, &kind)? {
                    seats.push(entry.seat_id.clone());
                }
            }
            return Ok(Some(seats));
        }
        Ok(None)
    }

    // ts: Engine.promptAnyInPlayConflictTarget
    fn prompt_any_in_play_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        let behavior_id = partial_text(&partial, "behaviorId").to_owned();
        let mut options = Vec::new();
        for id in self.any_in_play_targets(actor, &behavior_id, spec)? {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            let label = if card.face_down && definition.primary_type == CardType::Agenda {
                "Face-down agenda".to_owned()
            } else {
                definition.name.clone()
            };
            options.push((format!("any-play-target:{id}"), label));
        }
        if options.is_empty() {
            return rejected("There is no legal in-play target for that conflict.");
        }
        let mut entries = Map::new();
        for (option, _) in &options {
            let id = option.strip_prefix("any-play-target:").unwrap_or(option);
            if let Some(card) = self.state.instances.get(id) {
                entries.insert(option.clone(), json!(card.entry_generation));
            }
        }
        let source_generation = self
            .state
            .instances
            .get(partial_text(&partial, "cardInstanceId"))
            .map(|source| source.entry_generation);
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("any-in-play-conflict-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        if let Some(generation) = source_generation {
            resume.insert("sourceGeneration".to_owned(), json!(generation));
        }
        resume.insert("entries".to_owned(), Value::Object(entries));
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "any-in-play-conflict-target",
                prompt: "Choose a card in play.",
                public_noun: "an in-play target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.promptDiscardCharacterConflictTarget
    fn prompt_discard_character_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        other_owner: bool,
    ) -> EngineResult<()> {
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && card.zone == ZoneName::Discard
                && !(other_owner && card.owner_seat == actor)
            {
                options.push((format!("discard-char-target:{}", card.id), definition.name.clone()));
            }
        }
        if options.is_empty() {
            return rejected("There is no legal discard character target for that conflict.");
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("discard-character-conflict-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "discard-character-conflict-target",
                prompt: "Choose a character in discard.",
                public_noun: "a discard character target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.finishDiscardCharacterConflictTarget
    pub(super) fn finish_discard_character_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(id) = option.strip_prefix("discard-char-target:") else {
            return rejected("Illegal discard character target.");
        };
        let Some(character) = self.state.instances.get(id).filter(|card| card.zone == ZoneName::Discard) else {
            return rejected("That character is missing.");
        };
        let message = format!("{} targets {} in discard.", self.name(actor), self.def(character)?.name);
        let conflict_id = self.add_conflict(&resume_partial(pending)?)?;
        self.conflict_mut(&conflict_id)?.target_card_id = Some(id.to_owned());
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.denshaRevealCandidates
    fn densha_reveal_candidates(&mut self, actor: &str, wanted: &str) -> EngineResult<Vec<String>> {
        let needle = wanted.to_lowercase();
        let carries = |engine: &Self, card: &crate::model::CardInstance| -> EngineResult<bool> {
            Ok(engine.effective_bold_traits(card)?.iter().any(|entry| entry.to_lowercase().contains(&needle)))
        };
        let mut in_play = Vec::new();
        for card in self.state.instances.values() {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) && carries(self, card)? {
                in_play.push((card.id.clone(), card.zone));
            }
        }
        for (id, _) in &in_play {
            self.move_zone(id, ZoneName::Removed)?;
        }
        let mut candidates = Vec::new();
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && carries(self, card)?
                && self.identity_allows(&definition, None)?
            {
                candidates.push(card.id.clone());
            }
        }
        for (id, zone) in &in_play {
            self.move_zone(id, *zone)?;
        }
        Ok(candidates)
    }

    // ts: Engine.promptDenshaReveal
    fn prompt_densha_reveal(&mut self, actor: &str, partial: Map<String, Value>, wanted: &str) -> EngineResult<()> {
        let candidates = self.densha_reveal_candidates(actor, wanted)?;
        match candidates.as_slice() {
            [] => rejected(format!("Reveal a hand character with {wanted} whom you could play.")),
            [only] => self.declare_with_densha_reveal(actor, &partial, only),
            _ => {
                let mut options = Vec::new();
                for id in &candidates {
                    options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
                }
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("densha-reveal"));
                resume.insert("partial".to_owned(), Value::Object(partial));
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "densha-reveal", "optional": false, "visibility": "chooser",
                        "prompt": format!("Reveal a {wanted} character from your hand."),
                        "publicPrompt": format!("{} is revealing a {wanted} character.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    resume,
                )?;
                self.prompt(choice);
                Ok(())
            }
        }
    }

    // ts: Engine.finishDenshaReveal
    pub(super) fn finish_densha_reveal(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if !self.state.instances.get(option)
            .is_some_and(|card| self.zone_seat(card) == actor && card.zone == ZoneName::Hand)
        {
            return rejected("That reveal is not legal.");
        }
        self.declare_with_densha_reveal(actor, &resume_partial(pending)?, option)
    }

    fn declare_with_densha_reveal(
        &mut self,
        actor: &str,
        partial: &Map<String, Value>,
        revealed: &str,
    ) -> EngineResult<()> {
        let conflict_id = self.add_conflict(partial)?;
        // ts: Engine.agendaRoundRequiredInformationReveal
        let fee = self.agenda_round_fee(actor)?;
        if fee != 0.0 && !fee.is_nan() && self.pay_influence(actor, fee)?.is_some() {
            return rejected("The additional reveal requirement cannot be paid.");
        }
        self.conflict_mut(&conflict_id)?.revealed_card_id = Some(revealed.to_owned());
        let message = format!("{} reveals {}.", self.name(actor), self.def(self.instance(revealed)?)?.name);
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.promptBluffTarget
    fn prompt_bluff_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
    ) -> EngineResult<()> {
        let targets: Vec<(String, String, i64, String)> = self
            .bluff_targets(actor)?
            .into_iter()
            .map(|card| {
                (
                    card.id.clone(),
                    card.secret_key.clone(),
                    card.entry_generation,
                    card.controller_seat.clone(),
                )
            })
            .collect();
        if targets.is_empty() {
            return rejected("Choose an unrevealed contingency controlled by another faction.");
        }
        let source_id = partial_text(&partial, "cardInstanceId").to_owned();
        let source_generation = self.instance(&source_id)?.entry_generation;
        // With a private key the option names the card by id, which the view replaces with its opaque name.
        let keyed = self.state.private_random.is_some();
        let mut entries = Map::new();
        let mut options = Vec::new();
        for (index, (id, key, generation, controller)) in targets.into_iter().enumerate() {
            let key = if keyed { id.clone() } else { key };
            entries.insert(
                format!("bluff:{key}"),
                json!({ "id": id, "generation": generation }),
            );
            options.push((
                format!("bluff:{key}"),
                format!(
                    "Unrevealed contingency {} ({})",
                    index + 1,
                    self.name(&controller)
                ),
            ));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("bluff-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        resume.insert("sourceGeneration".to_owned(), json!(source_generation));
        resume.insert("entries".to_owned(), Value::Object(entries));
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "list",
                prompt: "Choose an unrevealed contingency.",
                public_noun: "an unrevealed contingency",
                source: Some(&source_id),
            },
            options,
            resume,
        )
    }

    // ts: Engine.warConflictEnemySeats
    /// War relations, and agendas that make war at tension five.
    pub(crate) fn war_conflict_enemy_seats(&self, seat_id: &str) -> EngineResult<Vec<String>> {
        let mut enemies: Vec<String> = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "war" && relation.parties.iter().any(|p| p == seat_id) {
                enemies.extend(
                    relation
                        .parties
                        .iter()
                        .filter(|party| *party != seat_id)
                        .cloned(),
                );
            }
        }
        for owner in active_factions(&self.state) {
            let Some(race) = self
                .active_agenda(owner)?
                .and_then(|agenda| agenda.war_conflict_race_at_five.clone())
                .filter(|race| !race.is_empty())
            else {
                continue;
            };
            for target in active_factions(&self.state)
                .filter(|f| f.seat_id != owner.seat_id && f.race == race)
            {
                let key = super::sponsor_costs::tension_key(
                    &self.political_race(owner),
                    &self.political_race(target),
                );
                if self.state.tensions.get(&key).copied().unwrap_or(2) < 5 {
                    continue;
                }
                if owner.seat_id == seat_id {
                    enemies.push(target.seat_id.clone());
                }
                if target.seat_id == seat_id {
                    enemies.push(owner.seat_id.clone());
                }
            }
        }
        let mut unique = Vec::new();
        for enemy in enemies {
            if !unique.contains(&enemy) {
                unique.push(enemy);
            }
        }
        Ok(unique)
    }

    /// A cease-fire or truce under pair rules, which is not translated.
    pub(super) fn cease_fire_blocks(&self, actor: &str, target: &str, race_wide: bool) -> EngineResult<bool> {
        self.pair_cease_fire_blocks(actor, target, race_wide, false)
    }

    pub(super) fn war_truce_blocks(&self, actor: &str, target: &str, race_wide: bool) -> EngineResult<bool> {
        self.pair_cease_fire_blocks(actor, target, race_wide, true)
    }

    fn pair_cease_fire_blocks(
        &self, actor: &str, target: &str, race_wide: bool, war_only: bool,
    ) -> EngineResult<bool> {
        for rule in self.state.pair_conflict_rules.iter().flatten() {
            if rule.kind != crate::model::PairConflictRulesKind::CeaseFire || rule.war_only.unwrap_or(false) != war_only
                || self.state.turn <= rule.start_turn || rule.until_turn.is_none_or(|last| self.state.turn > last)
            {
                continue;
            }
            let opponent = if rule.pair.0 == actor { &rule.pair.1 }
                else if rule.pair.1 == actor { &rule.pair.0 } else { continue };
            if opponent == target && actor != target
                || race_wide && self.political_race(faction(&self.state, opponent)?)
                    == self.political_race(faction(&self.state, target)?)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.warTargetCosts
    pub(crate) fn war_target_costs(&self, actor: &str) -> EngineResult<Vec<f64>> {
        let mut costs = Vec::new();
        for enemy in self.war_conflict_enemy_seats(actor)? {
            if self.blocked_military(actor, Some(&enemy))?
                || !self.isa_declaration_allowed(actor, "military", "", Some(&enemy), None)?
            {
                continue;
            }
            if !self.corporate_protection(&enemy, true)?
                && !self.cease_fire_blocks(actor, &enemy, true)?
                && !self.war_truce_blocks(actor, &enemy, true)?
            {
                costs.push(self.war_initiation_payment(actor, Some(&enemy), true)?);
            }
            let mut location = false;
            for card in self.state.instances.values() {
                if card.controller_seat == enemy
                    && self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Location
                {
                    location = true;
                    break;
                }
            }
            if location && !self.war_truce_blocks(actor,&enemy,false)? {
                costs.push(self.war_initiation_payment(actor, Some(&enemy), false)?);
            }
        }
        Ok(costs)
    }

    // ts: Engine.warTargetsAffordable
    pub(crate) fn war_targets_affordable(&self, actor: &str) -> EngineResult<bool> {
        let costs = self.war_target_costs(actor)?;
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        Ok(costs.iter().any(|cost| *cost <= spendable))
    }

    // ts: Engine.promptWarTarget
    pub(super) fn prompt_war_target(&mut self, actor: &str, partial: Map<String, Value>) -> EngineResult<()> {
        let war = partial.get("war").and_then(Value::as_bool).unwrap_or(false);
        let conflict_type = partial_text(&partial, "type").to_owned();
        let behavior_id = partial_text(&partial, "behaviorId").to_owned();
        let enemies: Vec<String> = if war {
            self.war_conflict_enemy_seats(actor)?
        } else {
            self.state
                .factions
                .iter()
                .filter(|entry| entry.seat_id != actor && !entry.eliminated)
                .map(|entry| entry.seat_id.clone())
                .collect()
        };
        let mut options: Vec<(String, String)> = Vec::new();
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        for enemy in enemies {
            if self.blocked_military(actor, Some(&enemy))?
                || !self.isa_declaration_allowed(
                    actor,
                    &conflict_type,
                    &behavior_id,
                    Some(&enemy),
                    None,
                )?
            {
                continue;
            }
            let restricted =
                self.isa_declaration_restriction(actor, &conflict_type, &behavior_id, Some(&enemy), None)?;
            let suffix = if restricted {
                " (Babylon 5 loses 1 influence)"
            } else {
                ""
            };
            let seat_cost = if war {
                self.war_initiation_payment(actor, Some(&enemy), true)?
            } else {
                0.0
            };
            if !self.corporate_protection(&enemy, war)? && spendable >= seat_cost
                && (!war || (!self.cease_fire_blocks(actor, &enemy, true)?
                    && !self.war_truce_blocks(actor, &enemy, true)?))
            {
                let paid = if war && seat_cost > 0.0 {
                    format!(
                        " (apply {} influence)",
                        crate::model::js::number_to_string(seat_cost)
                    )
                } else {
                    String::new()
                };
                options.push((
                    format!("war-seat:{enemy}"),
                    format!("Attack {}{paid}{suffix}", self.name(&enemy)),
                ));
            }
            for card in self.state.instances.values() {
                if card.controller_seat != enemy
                    || self.def(card)?.primary_type != CardType::Location
                    || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                    || self.effect_untargetable(card)?
                {
                    continue;
                }
                let cost = if war {
                    self.war_initiation_payment(actor, Some(&enemy), false)?
                } else {
                    0.0
                };
                if spendable >= cost && (!war || !self.war_truce_blocks(actor,&enemy,false)?) {
                    let paid = if war && cost > 0.0 {
                        format!(
                            " (apply {} influence)",
                            crate::model::js::number_to_string(cost)
                        )
                    } else {
                        String::new()
                    };
                    options.push((
                        format!("war-loc:{}", card.id),
                        format!("Attack {}{paid}{suffix}", self.def(card)?.name),
                    ));
                }
            }
        }
        if options.is_empty() {
            let card_id = partial_text(&partial, "cardInstanceId").to_owned();
            if !card_id.is_empty()
                && self.initiating_conflict(None).is_none()
                && self.state.instances.contains_key(&card_id)
            {
                self.move_zone(&card_id, ZoneName::Hand)?;
                self.instance_mut(&card_id)?.face_down = true;
            }
            return rejected("No legal Military target (non-aggression or no enemies).");
        }
        // R2:p135:e10: a war's source is named at declaration and its target at initiation.
        if self.defer_conflict_target(actor, &partial, "war", true)? {
            return Ok(());
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("war-target"));
        resume.insert("conflictPartial".to_owned(), Value::Object(partial));
        if let [(only, _)] = options.as_slice() {
            let only = only.clone();
            return self.finish_war_target(actor, &only, &resume);
        }
        let options: Vec<Value> = options
            .into_iter()
            .map(|(id, label)| json!({ "id": id, "label": label }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "war-target",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the war target.",
            "publicPrompt": format!("{} is choosing a war target.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveWarTarget
    pub(crate) fn finish_war_target(
        &mut self,
        actor: &str,
        option: &str,
        resume: &Map<String, Value>,
    ) -> EngineResult<()> {
        let mut partial = resume
            .get("conflictPartial")
            .and_then(Value::as_object)
            .cloned()
            .ok_or(EngineError::Invariant("a war choice without a partial"))?;
        self.check_war_permission(actor, &partial)?;
        let war = partial.get("war").and_then(Value::as_bool).unwrap_or(false);
        let mut location_id: Option<String> = None;
        let mut target_seat: Option<String> = None;
        if let Some(id) = option.strip_prefix("war-loc:") {
            location_id = Some(id.to_owned());
            target_seat = self
                .state
                .instances
                .get(id)
                .map(|location| location.controller_seat.clone());
        } else if let Some(seat) = option.strip_prefix("war-seat:") {
            target_seat = Some(seat.to_owned());
        }
        let location_id = location_id.filter(|id| !id.is_empty());
        let target = target_seat.as_deref().filter(|seat| !seat.is_empty());
        if location_id.is_none()
            && let Some(target) = target
            && self.corporate_protection(target, war)?
        {
            return rejected("Corporations Go On protects that faction or race.");
        }
        if war
            && target.is_none_or(|target| {
                !self
                    .war_conflict_enemy_seats(actor)
                    .is_ok_and(|enemies| enemies.iter().any(|enemy| enemy == target))
            })
        {
            return rejected("That war-conflict permission is no longer active.");
        }
        if let Some(target) = target
            && self.blocked_military(actor, Some(target))?
        {
            return rejected("Non-aggression prevents that Military conflict.");
        }
        if war && let Some(target) = target {
            if location_id.is_none() && self.cease_fire_blocks(actor, target, true)? {
                return rejected("Cease-Fire prevents that race-targeting war conflict.");
            }
            if self.war_truce_blocks(actor, target, location_id.is_none())? {
                return rejected("Truce prevents that war conflict.");
            }
        }
        match target_seat.as_ref() {
            Some(seat) => {
                partial.insert("warDefenderSeat".to_owned(), json!(seat));
            }
            None => {
                partial.remove("warDefenderSeat");
            }
        }
        partial.insert(
            "warTargetsRace".to_owned(),
            json!(war && location_id.is_none()),
        );
        let conflict_id = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict_id)?.target_location_id = location_id.clone();
        self.commit_targeted_location_opposition(&conflict_id)?;
        self.conflict_mut(&conflict_id)?.target_faction_seat = target_seat.clone();
        let named = match location_id.as_deref() {
            Some(id) => self.def(self.instance(id)?)?.name.clone(),
            None => self.name(target_seat.as_deref().unwrap_or(actor)),
        };
        let message = format!(
            "{} declares war conflict against {named}.",
            self.name(actor)
        );
        self.log("public", &message, None)?;
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.commitTargetedLocationOpposition
    pub(crate) fn commit_targeted_location_opposition(&mut self, conflict_id: &str) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?;
        let Some(location) = conflict
            .target_location_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(());
        };
        if !self.in_play(location)
            || location.face_down
            || location.neutralized
            || self.host_text_blanked(location)?
            || !self.behavior(location)?.is_some_and(|b| {
                b.location
                    .as_ref()
                    .is_some_and(|l| l.auto_oppose_when_targeted == Some(true))
            })
        {
            return Ok(());
        }
        if conflict.commitments.iter().any(|entry| {
            entry.instance_id == location.id && entry.role == crate::model::CommitmentRole::Oppose
        }) {
            return Ok(());
        }
        let commitment = literal(json!({
            "instanceId": location.id,
            "entryGeneration": location.entry_generation,
            "seatId": location.controller_seat,
            "sideSeat": location.controller_seat,
            "role": "oppose",
            "sourceAbility": "military",
            "asAbility": "military",
        }))?;
        self.conflict_mut(conflict_id)?.commitments.push(commitment);
        Ok(())
    }

    // ts: Engine.validateReviewedConflictTarget
    fn validate_reviewed_conflict_target(
        &self,
        actor: &str,
        target_id: &str,
        partial: &Map<String, Value>,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(partial_text(partial, "cardInstanceId"));
        let behavior = match source {
            Some(source) => self.behavior(source)?,
            None => None,
        };
        let Some(spec) = behavior
            .as_ref()
            .and_then(|b| b.conflict.as_deref())
            .filter(|c| c.validate_target_entries == Some(true))
        else {
            return Ok(());
        };
        let generations = pending.resume.get("targetGenerations");
        let recorded = generations
            .and_then(|map| map.get(target_id))
            .and_then(Value::as_i64);
        let source_generation = pending
            .resume
            .get("sourceGeneration")
            .and_then(Value::as_i64);
        let legal = source.is_some_and(|source| {
            source.zone == ZoneName::Support
                && source.controller_seat == actor
                && source_generation == Some(source.entry_generation)
        }) && recorded.is_none_or(|generation| {
            self.state
                .instances
                .get(target_id)
                .is_some_and(|target| target.entry_generation == generation)
        });
        if !legal || !self.reviewed_conflict_target_legal(actor, spec, target_id)? {
            return rejected("That conflict target or entry is no longer legal.");
        }
        Ok(())
    }

    // ts: Engine.payAidEntryRemainder
    pub(super) fn pay_aid_entry_remainder(
        &mut self,
        actor: &str,
        card_id: &str,
        target: Option<&str>,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let (generation, turn) = (card.entry_generation, self.state.turn);
        let definition = self.def(card)?;
        let amount = self.aid_entry_fee(actor, &definition, target)?;
        let paid = card
            .aid_entry_paid
            .as_ref()
            .filter(|prior| prior.turn == turn && prior.generation == generation)
            .map_or(0.0, |prior| prior.amount as f64);
        if amount <= paid {
            return Ok(());
        }
        if let Some(error) = self.pay_influence(actor, amount - paid)? {
            return rejected(error);
        }
        let amount = super::helpers::safe_integer(amount, "an aid entry fee")?;
        let paid = literal(json!({"turn": turn, "generation": generation, "amount": amount}))?;
        self.instance_mut(card_id)?.aid_entry_paid = Some(Box::new(paid));
        Ok(())
    }

    /// The target answers that end a declaration. `partial` conflicts join the state, the cursor
    /// advances and the next seat is asked.
    pub(crate) fn finish_target_answer(
        &mut self,
        actor: &str,
        flow: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let before = self.state.conflicts.len();
        match flow {
            "agenda-conflict-target" => self.finish_agenda_conflict_target(actor, option, pending),
            "faction-conflict-target" => {
                self.finish_faction_conflict_target(actor, option, pending)
            }
            "location-conflict-target" => {
                self.finish_location_conflict_target(actor, option, pending)
            }
            "fleet-conflict-target" => self.finish_fleet_conflict_target(actor, option, pending),
            "character-conflict-target" => {
                self.finish_character_conflict_target(actor, option, pending)
            }
            "any-in-play-conflict-target" => {
                self.finish_any_in_play_conflict_target(actor, option, pending)
            }
            _ => Err(EngineError::Invariant("an unknown target flow")),
        }?;
        let added: Vec<(String, Option<String>)> = self.state.conflicts.iter().skip(before)
            .filter_map(|conflict| {
                let card = conflict.card_instance_id.clone().filter(|id| self.state.instances.contains_key(id))?;
                let target = conflict.target_card_id.as_ref()
                    .or(conflict.target_location_id.as_ref())
                    .or(conflict.target_faction_seat.as_ref());
                Some((card, target.cloned()))
            })
            .collect();
        for (card, target) in added {
            self.pay_aid_entry_remainder(actor, &card, target.as_deref())?;
        }
        Ok(())
    }

    pub(super) fn next_declaration(&mut self) -> EngineResult<()> {
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.finishFactionConflictTargetBeforeAid
    fn finish_faction_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(seat_id) = option.strip_prefix("faction-target:") else {
            return rejected("Illegal faction target.");
        };
        if !self.state.factions.iter().any(|f| f.seat_id == seat_id) {
            return rejected("That faction is missing.");
        }
        let partial = resume_partial(pending)?;
        self.validate_reviewed_conflict_target(actor, seat_id, &partial, pending)?;
        let conflict_id = self.add_conflict(&partial)?;
        let behavior_id = self.conflict(&conflict_id)?.behavior_id.clone();
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        let race = faction(&self.state, seat_id)?.race.clone();
        let political = self.political_race(faction(&self.state, seat_id)?);
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_faction_seat = Some(seat_id.to_owned());
        if spec.is_some_and(|s| {
            s.target_faction
                .as_ref()
                .is_some_and(|g| g.other_race == Some(true) || g.race_wide == Some(true))
        }) {
            conflict.target_race = Some(race);
        }
        if spec.is_some_and(|s| {
            s.on_win
                .as_ref()
                .is_some_and(|ops| ops.iter().any(|op| op.op() == "raiseIncomingTensions"))
        }) {
            conflict.target_race = Some(political);
        }
        let message = format!("{} targets {}.", self.name(actor), self.name(seat_id));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.finishLocationConflictTargetBeforeAid
    fn finish_location_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(location_id) = option.strip_prefix("loc-target:") else {
            return rejected("Illegal location target.");
        };
        let Some(location) = self.state.instances.get(location_id) else {
            return rejected("That location is missing.");
        };
        let controller = location.controller_seat.clone();
        let generation = location.entry_generation;
        let name = self.def(location)?.name.clone();
        let partial = resume_partial(pending)?;
        self.validate_reviewed_conflict_target(actor, location_id, &partial, pending)?;
        if partial_text(&partial, "type") == "military"
            && self.blocked_military(actor, Some(&controller))?
        {
            return rejected("That Military location target is prohibited.");
        }
        let conflict_id = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict_id)?.target_location_id = Some(location_id.to_owned());
        self.commit_targeted_location_opposition(&conflict_id)?;
        let behavior_id = self.conflict(&conflict_id)?.behavior_id.clone();
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        if spec.is_some_and(|s| {
            s.search_outcome == Some(crate::model::ConflictBehaviorSearchOutcome::Unrest)
        }) {
            let location = self.instance(location_id)?;
            let own = faction(&self.state, actor)?;
            if !self.loyal_to(location, Some(&own.race))? {
                let opposition = match self.race(location)? {
                    Some(race) => {
                        let key =
                            super::sponsor_costs::tension_key(&self.political_race(own), &race);
                        self.state.tensions.get(&key).copied().unwrap_or(2)
                    }
                    None => 0,
                };
                self.conflict_mut(&conflict_id)?.automatic_opposition = opposition;
            }
        }
        let conflict = self.conflict_mut(&conflict_id)?;
        if spec.is_some_and(|s| s.validate_target_entries == Some(true)) {
            conflict.target_location_generation = Some(generation);
        }
        if spec.is_some_and(|s| s.rebellion_location == Some(true)) {
            conflict.rebellion_target_generation = Some(generation);
        }
        if spec.is_some_and(|s| s.on_initiate_mutual_tension_war == Some(true)) {
            let defender = self.instance(location_id)?.controller_seat.clone();
            self.apply_outpost_tension(actor, &defender, &conflict_id)?;
        }
        let message = format!("{} targets {name}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.promptFleetConflictTarget
    fn prompt_fleet_conflict_target(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        gate: &crate::model::ConflictBehaviorTargetFleet,
    ) -> EngineResult<()> {
        let targets = self.fleet_conflict_targets(actor, gate)?;
        let options = self.card_options("fleet-target:", &targets)?;
        if options.is_empty() {
            return rejected("There is no legal fleet target for that conflict.");
        }
        let ids: Vec<String> = options.iter().map(|(id, _)| id.clone()).collect();
        let resume = self.conflict_target_resume("fleet-conflict-target", &partial, &ids)?;
        self.prompt_target(
            actor,
            &TargetQuestion {
                kind: "fleet-conflict-target",
                prompt: "Choose the target fleet.",
                public_noun: "a fleet target",
                source: None,
            },
            options,
            resume,
        )
    }

    // ts: Engine.controlsBoldTrait
    pub(super) fn controls_bold_trait(&self, actor: &str, wanted: &str) -> EngineResult<bool> {
        let needle = wanted.to_lowercase();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|t| t.to_lowercase().contains(&needle))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.fleetConflictTargets
    pub(super) fn fleet_conflict_targets(
        &self,
        actor: &str,
        gate: &crate::model::ConflictBehaviorTargetFleet,
    ) -> EngineResult<Vec<String>> {
        let actor_race = faction(&self.state, actor)?.race.clone();
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.def(card)?.primary_type != CardType::Fleet
                || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                || (gate.own_controller == Some(true) && card.controller_seat != actor)
                || (gate.other_controller == Some(true) && card.controller_seat == actor)
                || (gate.own_race_other_controller
                    && (!self.loyal_to(card, Some(&actor_race))? || card.controller_seat == actor))
            {
                continue;
            }
            if let Some(allowed) = &gate.require_controller_unrest {
                let unrest = faction(&self.state, &card.controller_seat)?.unrest as f64;
                if !allowed.iter().any(|value| value.0 == unrest) {
                    continue;
                }
            }
            targets.push(card.id.clone());
        }
        Ok(targets)
    }

    // ts: Engine.finishFleetConflictTargetBeforeAid
    fn finish_fleet_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(fleet_id) = option.strip_prefix("fleet-target:") else {
            return rejected("Illegal fleet target.");
        };
        let Some(fleet) = self.state.instances.get(fleet_id) else {
            return rejected("That fleet is missing.");
        };
        let generation = fleet.entry_generation;
        let name = self.def(fleet)?.name.clone();
        let partial = resume_partial(pending)?;
        self.validate_reviewed_conflict_target(actor, fleet_id, &partial, pending)?;
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(fleet_id.to_owned());
        conflict.target_card_generation = Some(generation);
        let message = format!("{} targets {name}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.finishCharacterConflictTargetBeforeAid
    fn finish_character_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(character_id) = option.strip_prefix("char-target:") else {
            return rejected("Illegal character target.");
        };
        let Some(character) = self.state.instances.get(character_id) else {
            return rejected("That character is missing.");
        };
        let generation = character.entry_generation;
        let name = self.def(character)?.name.clone();
        let mut partial = resume_partial(pending)?;
        self.validate_reviewed_conflict_target(actor, character_id, &partial, pending)?;
        let source = self
            .state
            .instances
            .get(partial_text(&partial, "cardInstanceId"));
        let behavior = match source {
            Some(source) => self.behavior(source)?,
            None => None,
        };
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        if let Some(marks) = spec.and_then(|s| s.automatic_opposition_from_target_faction_marks.as_ref()) {
            let total = self.faction_mark_total(faction(&self.state, &character.controller_seat)?, marks.mark)?;
            partial.insert("automaticOpposition".to_owned(), number(total * marks.multiplier.0));
        }
        if let Some(abilities) = spec
            .and_then(|s| s.allow_alternate_participation.as_ref())
            .filter(|list| !list.is_empty())
        {
            partial.insert(
                "alternateParticipationAbilities".to_owned(),
                json!(abilities),
            );
        }
        if let Some(abilities) = spec
            .and_then(|s| s.allow_alternate_opposition.as_ref())
            .filter(|list| !list.is_empty())
        {
            partial.insert("alternateOppositionAbilities".to_owned(), json!(abilities));
        }
        if spec.is_some_and(|s| {
            matches!(
                s.target_conversion,
                Some(
                    crate::model::ConflictBehaviorTargetConversion::Hole
                        | crate::model::ConflictBehaviorTargetConversion::Revenge
                )
            )
        }) {
            let id = character.id.clone();
            return self.prompt_target_conversion_ability(partial, &id, None);
        }
        if spec.is_some_and(|s| s.target_highest_base_ability == Some(true)) {
            let source_generation = source.map(|source| source.entry_generation)
                .ok_or(EngineError::Invariant("Question Authority without a declared source"))?;
            let controller = character.controller_seat.clone();
            let abilities = self.verdict_abilities(character)?;
            let options: Vec<_> = abilities.iter().map(|ability| json!({"id":ability,"label":ability})).collect();
            let choice = self.choice(
                json!({
                    "chooserSeat":controller,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose the target's highest base ability type for this conflict.",
                    "publicPrompt":format!("{} chooses a highest base ability.",self.name(&controller)),
                    "options":options,"min":1,"max":1,
                }),
                literal(json!({
                    "flow":"conflict-verdict-ability","actor":actor,"partial":partial,
                    "targetId":character_id,"generation":generation,"controller":controller,
                    "sourceGeneration":source_generation,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(character_id.to_owned());
        conflict.target_card_generation = Some(generation);
        let message = format!("{} targets {name}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    pub(super) fn finish_question_authority_ability(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let stale = || EngineError::Rejected("Choose a current highest base ability for the original target.".to_owned());
        let mut partial = resume_partial(pending)?;
        let behavior_id = partial_text(&partial, "behaviorId");
        let declarer = pending.resume.get("actor").and_then(Value::as_str).ok_or_else(stale)?;
        let target_id = pending.resume.get("targetId").and_then(Value::as_str).ok_or_else(stale)?;
        let target = self.state.instances.get(target_id).ok_or_else(stale)?;
        let source = self.state.instances.get(partial_text(&partial, "cardInstanceId")).ok_or_else(stale)?;
        let ability = super::participation::ability_named(choice).ok_or_else(stale)?;
        let spec = super::content::get_behavior(Some(behavior_id))?;
        let spec = spec.as_ref().and_then(|behavior| behavior.conflict.as_deref()).ok_or_else(stale)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(target.entry_generation)
            || target.controller_seat != actor
            || pending.resume.get("controller").and_then(Value::as_str) != Some(actor)
            || pending.resume.get("sourceGeneration").and_then(Value::as_i64) != Some(source.entry_generation)
            || source.controller_seat != declarer
            || !self.reviewed_conflict_target_legal(declarer, spec, target_id)?
            || !self.verdict_abilities(target)?.contains(&ability)
        {
            return Err(stale());
        }
        let generation = target.entry_generation;
        partial.insert("type".to_owned(), json!(ability));
        let id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&id)?;
        conflict.declared_ability = Some(ability);
        conflict.target_card_id = Some(target_id.to_owned());
        conflict.target_card_generation = Some(generation);
        self.next_declaration()
    }

    // ts: Engine.finishAnyInPlayConflictTargetBeforeAid
    fn finish_any_in_play_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let Some(target_id) = option.strip_prefix("any-play-target:") else {
            return rejected("Illegal in-play target.");
        };
        let Some(target) = self.state.instances.get(target_id).filter(|target| {
            matches!(
                target.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            )
        }) else {
            return rejected("That card is missing.");
        };
        let generation = target.entry_generation;
        let face_down_agenda =
            target.face_down && self.def(target)?.primary_type == CardType::Agenda;
        let name = if face_down_agenda {
            "a face-down agenda".to_owned()
        } else {
            self.def(target)?.name.clone()
        };
        let partial = resume_partial(pending)?;
        if let Some(recorded) = pending
            .resume
            .get("sourceGeneration")
            .and_then(Value::as_i64)
            && self
                .state
                .instances
                .get(partial_text(&partial, "cardInstanceId"))
                .map(|source| source.entry_generation)
                != Some(recorded)
        {
            return rejected("That conflict source entry changed.");
        }
        let behavior_id = partial_text(&partial, "behaviorId").to_owned();
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        let recorded = pending
            .resume
            .get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if !self.conflict_asset_legal(actor, target, &behavior_id, spec)?
            || pending.resume.get("entries").is_some() && recorded != Some(generation)
        {
            return rejected("That conflict asset target changed.");
        }
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(target_id.to_owned());
        conflict.target_card_generation = Some(generation);
        if behavior.as_ref().is_some_and(|b| {
            b.copy_entry_kind == Some(BehaviorCopyEntryKind::Reverse)
        }) {
            return self.prompt_copy_enhancement_destination(actor, &conflict_id, target_id);
        }
        if spec.is_some_and(|s| {
            s.continuity_policy == Some(crate::model::ContinuityCardPolicy::ContestPresident)
        }) {
            let frame = self
                .state
                .reaction_president_conflict_seat
                .as_ref()
                .filter(|frame| frame.turn == self.state.turn);
            let seat = match frame {
                Some(frame) => frame.actor.clone(),
                None => {
                    let target = self.instance(target_id)?;
                    Some(
                        self.state
                            .instances
                            .get(target.attached_to.as_deref().unwrap_or(""))
                            .map_or_else(
                                || target.controller_seat.clone(),
                                |host| host.controller_seat.clone(),
                            ),
                    )
                }
            };
            self.conflict_mut(&conflict_id)?.reaction_president_seat = seat;
        }
        let message = format!("{} targets {name}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.finishRaceConflictTarget
    pub(crate) fn finish_race_conflict_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let partial = resume_partial(pending)?;
        let source_id = partial_text(&partial, "cardInstanceId").to_owned();
        let mut races: Vec<String> = Vec::new();
        for entry in active_factions(&self.state) {
            if !races.contains(&entry.race) && !self.corporate_race_protection(&entry.race)? {
                races.push(entry.race.clone());
            }
        }
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let legal = self.state.instances.get(&source_id).is_some_and(|source| {
            source.zone == ZoneName::Support
                && source.controller_seat == actor
                && generation == Some(source.entry_generation)
        }) && races.iter().any(|race| race == option);
        if !legal {
            return rejected("That race is no longer legal.");
        }
        self.instance_mut(&source_id)?.designated_race = Some(option.to_owned());
        let conflict_id = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict_id)?.target_race = Some(option.to_owned());
        let message = format!("{} targets {option}.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_declaration()
    }

    // ts: Engine.finishBluffTarget
    pub(crate) fn finish_bluff_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let partial = resume_partial(pending)?;
        let reference = pending
            .resume
            .get("entries")
            .and_then(|entries| entries.get(option))
            .ok_or_else(|| {
                // TypeScript reads `ref.id` of an unknown option and finds no target.
                EngineError::Rejected("That unrevealed target or source changed.".to_owned())
            })?;
        let ref_id = reference.get("id").and_then(Value::as_str).unwrap_or("");
        let ref_generation = reference.get("generation").and_then(Value::as_i64);
        let target = self
            .bluff_targets(actor)?
            .into_iter()
            .find(|card| card.id == ref_id && ref_generation == Some(card.entry_generation))
            .map(|card| {
                (
                    card.id.clone(),
                    card.entry_generation,
                    card.controller_seat.clone(),
                )
            });
        let source_id = partial_text(&partial, "cardInstanceId").to_owned();
        let generation = pending
            .resume
            .get("sourceGeneration")
            .and_then(Value::as_i64);
        let source_live = self.state.instances.get(&source_id).is_some_and(|source| {
            generation == Some(source.entry_generation)
                && source.controller_seat == actor
                && source.zone == ZoneName::Support
        });
        let Some((target_id, target_generation, controller)) = target.filter(|_| source_live)
        else {
            return rejected("That unrevealed target or source changed.");
        };
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(target_id);
        conflict.target_card_generation = Some(target_generation);
        conflict.target_faction_seat = Some(controller);
        self.next_declaration()
    }
}

/// ts: `JSON.stringify(endpoints)`, the id of a civic target option.
fn civic_option_id(endpoints: &[String]) -> String {
    json!(endpoints).to_string()
}

impl Engine {
    // ts: Engine.completeImmediateDeclaration
    pub(crate) fn complete_immediate_declaration(&mut self) -> EngineResult<()> {
        let frame = self
            .state
            .immediate_declaration
            .clone()
            .ok_or(EngineError::Invariant("completeImmediateDeclaration: the frame"))?;
        let created: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| !frame.before_ids.contains(&conflict.id))
            .map(|conflict| conflict.id.clone())
            .collect();
        if created.is_empty() {
            return rejected("The immediate declaration did not create a conflict.");
        }
        let turn = self.state.turn;
        for id in &created {
            let conflict = self.conflict_mut(id)?;
            conflict.additional_declaration = Some(frame.normal_slot != Some(true));
            conflict.status = crate::model::ConflictStateStatus::Initiated;
            conflict.initiated_turn = Some(turn);
            conflict.face_down = false;
            if let Some(card) = conflict.card_instance_id.clone()
                && let Some(card) = self.state.instances.get_mut(&card)
            {
                card.face_down = false;
            }
            self.determine_declaration_conflict(id)?;
            self.apply_initiation_support(id)?;
        }
        let before = self.state.operations.len();
        let mut generated = Vec::new();
        for id in &created {
            let conflict = self.conflict(id)?;
            let mut entry = Map::new();
            entry.insert("id".to_owned(), json!(id));
            if let Some(card) = conflict.card_instance_id.as_deref() {
                entry.insert("cardId".to_owned(), json!(card));
                if let Some(card) = self.state.instances.get(card) {
                    entry.insert("generation".to_owned(), json!(card.entry_generation));
                }
            }
            generated.push(Value::Object(entry));
        }
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let recorded = self.record_benefit(json!({
            "kind": "conflictGeneration", "seatId": frame.actor, "amount": created.len(),
            "effectTurn": turn, "generatedConflicts": generated,
        }));
        self.context.recording_event_effects = previous;
        recorded?;
        let added: Vec<String> = self.state.operations.iter().skip(before).map(|op| op.id.clone()).collect();
        if let Some(play) = self
            .state
            .event_plays
            .iter_mut()
            .rev()
            .find(|play| play.source_instance_id.as_deref() == Some(frame.event_id.as_str()) && play.turn == Some(turn))
        {
            for id in added {
                if !play.operation_ids.contains(&id) {
                    play.operation_ids.push(id);
                }
            }
        }
        self.state.cursor = frame.cursor;
        self.state.immediate_declaration = None;
        if frame.normal_slot == Some(true) || frame.additional_action == Some(true) {
            self.note_chance(&frame.actor, true)?;
            self.after_action(&frame.actor, true)?;
        }
        Ok(())
    }
}
