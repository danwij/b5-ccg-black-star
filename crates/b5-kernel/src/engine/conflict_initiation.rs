//! Declared conflicts coming into being and being revealed (gameplay spine, milestone 10):
//! `addConflict`, `finalizeIsaDeclaration`, `revealConflicts`, `determineDeclarationConflict`
//! and `applyInitiationSupport`.
//!
//! Card mechanisms that act at declaration or reveal are not translated: each returns
//! `Unsupported` when a card or record that could act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
};
use crate::model::{
    ConflictStateIsaOverridePayment, JsNumber,
    MarkName,
    ConflictStateInitiationOperations, ConflictStateInitiationOperationsMark, SeatIdAmount,
    Amount, IdGeneration,
    CardInstance, CardType, ConflictBehaviorAutomaticOppositionFrom, ConflictBehaviorConference,
    ConflictBehaviorConflictControl, ConflictState, ConflictStateStatus, ContinuityCardPolicy,
    PhaseName, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

/// The `addConflict` partial fields that are copied into the conflict when present, in the order
/// of TypeScript's object literal.
const COPIED: [&str; 30] = [
    "feintDutyId",
    "lateConflictRootId",
    "lateConflictSibling",
    "alienTransfer",
    "initiationTextCostPaid",
    "agendaVictorySource",
    "agendaRoundSeparateReveal",
    "agendaRoundInitiationDone",
    "civicTargets",
    "pairTargets",
    "warDefenderSeat",
    "warTargetsRace",
    "discardSourceOnWin",
    "perpetualSource",
    "deckInspectionReward",
    "inspectionSourceId",
    "origin",
    "generatedByEvent",
    "initiationOperations",
    "recaptureSource",
    "printedSource",
    "generatedSource",
    "elderTarget",
    "resolveLast",
    "serviceGoal",
    "serviceAbility",
    "serviceOutcomeDone",
    "targetBeginningPsi",
    "councilSpecies",
    "initiationInfluenceCost",
];

/// The fields TypeScript's literal always takes from the partial.
const REQUIRED: [&str; 10] = [
    "initiatorSeat",
    "type",
    "cardInstanceId",
    "behaviorId",
    "faceDown",
    "resolveFirst",
    "rewardMargin",
    "multiSide",
    "war",
    "automaticOpposition",
];

fn text<'v>(partial: &'v Map<String, Value>, key: &str) -> Option<&'v str> {
    partial.get(key).and_then(Value::as_str)
}

fn flag(partial: &Map<String, Value>, key: &str) -> bool {
    partial.get(key).and_then(Value::as_bool).unwrap_or(false)
}

impl Engine {
    // ts: Engine.playShadowInfluence, without a preview
    pub(crate) fn play_shadow_influence(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        let selected = self.selected_legacy_influence(actor, card, MarkName::Shadow)?;
        Ok(selected.unwrap_or(self.state.shadow_influence as f64))
    }

    // ts: Engine.playVorlonInfluence, without a preview
    pub(crate) fn play_vorlon_influence(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        let selected = self.selected_legacy_influence(actor, card, MarkName::Vorlon)?;
        Ok(selected.unwrap_or(self.state.vorlon_influence as f64))
    }

    // ts: Engine.finalizeIsaDeclaration
    pub(crate) fn finalize_isa_declaration(&mut self, conflict_id: &str) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?.clone();
        let initiator = conflict.initiator_seat.as_str();
        let target = conflict
            .target_faction_seat
            .as_deref()
            .filter(|seat| !seat.is_empty());
        if let Some(race) = conflict
            .target_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && active_factions(&self.state).any(|f| {
                (f.race == race || self.political_race(f) == race)
                    && self.race_psi_ward(initiator, &f.seat_id)
            })
        {
            return Err(EngineError::Rejected(
                "This player cannot be targeted by your conflicts this turn.".to_owned(),
            ));
        }
        let card_target = conflict
            .target_card_id
            .as_deref()
            .or(conflict.target_location_id.as_deref());
        if let Some(seat) = target
            && (conflict.war || card_target.is_none_or(str::is_empty))
            && self.race_psi_ward(initiator, seat)
        {
            return Err(EngineError::Rejected(
                "This player cannot be targeted by your conflicts this turn.".to_owned(),
            ));
        }
        if !self.response_military_allowed(
            initiator,
            &conflict.r#type,
            &conflict.behavior_id,
            target,
            card_target,
            true,
        )? {
            return Err(EngineError::Rejected(
                "Grey Council Fleet permits Military declarations only against a war enemy."
                    .to_owned(),
            ));
        }
        if conflict.isa_declaration_checked == Some(true) {
            return Ok(());
        }
        let mut restricted =
            self.isa_declaration_restriction(
                initiator,
                &conflict.r#type,
                &conflict.behavior_id,
                target,
                card_target,
            )?;
        if let Some((first, second)) = conflict.pair_targets.as_ref() {
            for pair in [first, second] {
                if restricted {
                    break;
                }
                restricted = self.isa_declaration_restriction(
                    initiator,
                    &conflict.r#type,
                    &conflict.behavior_id,
                    Some(pair),
                    None,
                )?;
            }
        }
        if restricted {
            let source = self.isa_override_source(initiator)?;
            let Some((source_id, generation)) = source.filter(|_| {
                self.state.babylon5_influence >= 1
                    && self.active_turn_rules(TurnRuleKind::ProtectBabylonLoss).is_empty()
            }) else {
                return Err(EngineError::Rejected(
                    "The ISA prohibits that Military declaration.".to_owned(),
                ));
            };
            self.state.babylon5_influence -= 1;
            self.conflict_mut(conflict_id)?.isa_override_payment =
                Some(ConflictStateIsaOverridePayment {
                    source_id,
                    generation: JsNumber(generation as f64),
                    amount: JsNumber(1.0),
                });
            self.log(
                "public",
                "Babylon 5 loses 1 influence for an Alliance Superfleet Military declaration override.",
                None,
            )?;
        }
        self.conflict_mut(conflict_id)?.isa_declaration_checked = Some(true);
        Ok(())
    }

    // ts: Engine.addConflict
    /// A conflict added as initiated (recapture, generated and paired sources), a war's payment
    /// and the Unexpected Activity bookkeeping are not translated.
    pub(crate) fn add_conflict(&mut self, partial: &Map<String, Value>) -> EngineResult<String> {
        self.add_conflict_from_declaration(partial, None)
    }

    pub(super) fn add_effect_generated_conflict(&mut self, partial: &Map<String, Value>) -> EngineResult<String> {
        self.add_conflict_inner(partial, None, true)
    }

    fn add_conflict_from_declaration(
        &mut self,
        partial: &Map<String, Value>,
        sibling_parent: Option<&ConflictState>,
    ) -> EngineResult<String> {
        self.add_conflict_inner(partial, sibling_parent, false)
    }

    fn add_conflict_inner(
        &mut self,
        partial: &Map<String, Value>,
        sibling_parent: Option<&ConflictState>,
        generated_by_effect: bool,
    ) -> EngineResult<String> {
        let initiator = text(partial, "initiatorSeat")
            .ok_or(EngineError::Invariant("a conflict without an initiator"))?
            .to_owned();
        let defender = text(partial, "warDefenderSeat").map(str::to_owned);
        if defender.as_deref().is_some_and(|d| !d.is_empty())
            && flag(partial, "warTargetsRace")
            && self.corporate_protection(defender.as_deref().unwrap_or(""), true)?
        {
            return Err(EngineError::Rejected(
                "Corporations Go On protects that target.".to_owned(),
            ));
        }
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty() {
            return Err(EngineError::Rejected(
                "No conflicts may be initiated this turn.".to_owned(),
            ));
        }
        let war = flag(partial, "war");
        let mut war_payment = 0.0;
        if war {
            war_payment = self.war_initiation_payment(
                &initiator,
                defender.as_deref(),
                flag(partial, "warTargetsRace"),
            )?;
            if let Some(error) = self.pay_influence_outside_actions(&initiator, war_payment)? {
                return Err(EngineError::Rejected(error));
            }
        }
        let status = text(partial, "status").unwrap_or("declared").to_owned();
        // TypeScript builds an initiated conflict the same way; only an initiated war keeps a stop.
        if status == "initiated" && sibling_parent.is_none() && war {
            return Err(EngineError::unsupported_named("addConflict: an initiated war", text(partial, "behaviorId").unwrap_or("none")));
        }
        if status != "declared" && status != "initiated" && sibling_parent.is_none() {
            return Err(EngineError::unsupported_named("addConflict: another status", &status));
        }
        if self.state.unexpected_declaration.is_some() {
            return unsupported("addConflict: Unexpected Activity");
        }
        let behavior_id = text(partial, "behaviorId")
            .ok_or(EngineError::Unsupported("addConflict: a conflict without a behavior"))?
            .to_owned();
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        if flag(partial, "lateConflictSibling") != sibling_parent.is_some() {
            return unsupported("addConflict: a paired conflict");
        }
        let recurring = spec.and_then(|s| s.recurring_kind);
        let card_id = text(partial, "cardInstanceId").map(str::to_owned);
        let traits = match partial.get("initiatingCardTraits") {
            Some(traits) if !traits.is_null() => traits.clone(),
            _ => match card_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id))
            {
                Some(card) => json!(self.effective_bold_traits(card)?),
                None => json!([]),
            },
        };
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("conflict-{serial}");
        let mut conflict = Map::new();
        for key in COPIED {
            if let Some(value) = partial.get(key) {
                conflict.insert(key.to_owned(), value.clone());
            }
        }
        for key in REQUIRED {
            if let Some(value) = partial.get(key) {
                conflict.insert(key.to_owned(), value.clone());
            }
        }
        if let Some(kind) = recurring {
            conflict.insert(
                "recurringKind".to_owned(),
                serde_json::to_value(kind)
                    .map_err(|_| EngineError::Invariant("a recurring kind"))?,
            );
        }
        conflict.insert("initiatingCardTraits".to_owned(), traits);
        conflict.insert("id".to_owned(), json!(id));
        conflict.insert("commitments".to_owned(), json!([]));
        conflict.insert("won".to_owned(), Value::Null);
        conflict.insert("rewardThresholdMet".to_owned(), Value::Null);
        conflict.insert("contested".to_owned(), Value::Null);
        conflict.insert("support".to_owned(), json!(0));
        conflict.insert("opposition".to_owned(), json!(0));
        conflict.insert("sides".to_owned(), json!({}));
        conflict.insert(
            "declarationOrder".to_owned(),
            json!(self.state.conflicts.len()),
        );
        conflict.insert("immediateAftermaths".to_owned(), json!([]));
        conflict.insert("selectedFilter".to_owned(), Value::Null);
        conflict.insert("status".to_owned(), json!(status));
        conflict.insert("targetLocationId".to_owned(), Value::Null);
        conflict.insert(
            "targetFactionSeat".to_owned(),
            partial.get("targetFactionSeat").cloned().unwrap_or(Value::Null),
        );
        conflict.insert("targetCardId".to_owned(), Value::Null);
        for key in [
            "alternateParticipationAbilities",
            "alternateOppositionAbilities",
            "halfAlternateOppositionAbilities",
        ] {
            conflict.insert(
                key.to_owned(),
                partial.get(key).cloned().unwrap_or_else(|| json!([])),
            );
        }
        if recurring == Some(crate::model::ConflictStateRecurringKind::Thirdspace) {
            for key in [
                "chosenParticipationAbilities",
                "alternateParticipationAbilities",
                "alternateOppositionAbilities",
            ] {
                conflict.insert(key.to_owned(), json!(["intrigue", "military"]));
            }
        }
        for key in [
            "participantHalfDamageSeats",
            "locationsCapturedIds",
            "locationsNeutralizedIds",
        ] {
            conflict.insert(key.to_owned(), json!([]));
        }
        conflict.insert("revealedCardId".to_owned(), Value::Null);
        conflict.insert("declaredTurn".to_owned(), json!(self.state.turn));
        let monitored = match partial.get("monitoredInitiator") {
            Some(value) if !value.is_null() => value.clone(),
            _ => {
                // No conditional effect or current source action exists while a seat declares,
                // and foreign character frames act in the Action round only. An effect-generated
                // conflict comes from `applyOps`, which sets `conditionalEffectActor` to its actor
                // (the initiator here), so only a payment or source action makes it voluntary.
                let voluntary = self.context.event_payment_source.is_some()
                    || self.context.current_source_action_id.is_some()
                    || (!generated_by_effect
                        && matches!(self.state.phase, PhaseName::Conflict | PhaseName::Action));
                json!({
                    "actor": initiator,
                    "origin": if voluntary { "voluntary" } else { "mandatory" },
                })
            }
        };
        conflict.insert("monitoredInitiator".to_owned(), monitored);
        conflict.insert(
            "initiatedPhase".to_owned(),
            match partial.get("initiatedPhase") {
                Some(value) if !value.is_null() => value.clone(),
                _ => serde_json::to_value(self.state.phase)
                    .map_err(|_| EngineError::Invariant("a phase name"))?,
            },
        );
        if let Some(value) = partial.get("initiatedTurn") {
            conflict.insert("initiatedTurn".to_owned(), value.clone());
        } else if text(partial, "status") == Some("initiated") {
            conflict.insert("initiatedTurn".to_owned(), json!(self.state.turn));
        }
        if !partial.contains_key("initiationInfluenceCost") {
            conflict.insert(
                "initiationInfluenceCost".to_owned(),
                json!(safe_integer(war_payment, "initiationInfluenceCost")?),
            );
        }
        if self
            .state
            .pending_declaration_source
            .as_ref()
            .is_some_and(|source| source.actor == initiator)
            && let Some(source) = self.state.pending_declaration_source.take()
        {
            let record = literal(json!({
                "actor": source.actor,
                "key": source.key,
                "turn": self.state.turn,
            }))?;
            self.state
                .declaration_source_uses
                .get_or_insert_with(Vec::new)
                .push(record);
        }
        if spec.is_some_and(|s| s.once_per_player_game == Some(true)) {
            let record = literal(json!({ "seatId": initiator, "behaviorId": behavior_id }))?;
            self.state
                .conflict_game_uses
                .get_or_insert_with(Vec::new)
                .push(record);
        }
        let mut conflict: ConflictState = literal(Value::Object(conflict))?;
        if let Some(parent) = sibling_parent {
            conflict.target_card_id.clone_from(&parent.target_card_id);
            conflict.target_card_generation = parent.target_card_generation;
            conflict.target_location_id.clone_from(&parent.target_location_id);
            conflict.target_location_generation = parent.target_location_generation;
            conflict.target_faction_seat.clone_from(&parent.target_faction_seat);
            conflict.target_race.clone_from(&parent.target_race);
        }
        if let Some(duty) = self.state.feint_duties.iter_mut().flatten().find(|duty| {
            text(partial, "feintDutyId") == Some(duty.id.as_str())
                && duty.canceled != Some(true)
                && !crate::model::js::truthy_str(duty.conflict_id.as_deref())
                && duty.actor == conflict.initiator_seat
                && conflict.card_instance_id.as_deref() == Some(duty.card_id.as_str())
        }) {
            duty.conflict_id = Some(conflict.id.clone());
        }
        self.state.conflicts.push(conflict);
        // ts: `if (conflict.status === "initiated")`: siblings and the initiated (generated) conflicts
        // admitted above.
        if sibling_parent.is_some() || status == "initiated" {
            self.finalize_isa_declaration(&id)?;
            self.determine_declaration_conflict(&id)?;
            self.apply_initiation_support(&id)?;
        }
        Ok(id)
    }

    // ts: Engine.warInitiationPayment
    /// Agreed war costs from pair rules are not translated.
    pub(crate) fn war_initiation_payment(
        &self,
        actor: &str,
        target: Option<&str>,
        race_wide: bool,
    ) -> EngineResult<f64> {
        let seat = faction(&self.state, actor)?;
        let mut base = 0.0;
        if self.reader().effective_influence_rating(seat)? <= self.effective_babylon_influence()?.0
        {
            for source in self.state.instances.values() {
                if self.in_play(source) && !source.face_down && !self.host_text_blanked(source)? {
                    base += self.behavior(source)?.map_or(0.0, |b| {
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.war_initiation_payment_unless_above_babylon)
                            .map_or(0.0, |amount| amount.0)
                    });
                }
            }
        }
        if let Some(target) = target {
            for rule in self.state.pair_conflict_rules.iter().flatten() {
                if rule.kind != crate::model::PairConflictRulesKind::WarCost
                    || !rule.war_ids.as_ref().is_some_and(|ids| {
                        self.state.relations.iter().any(|relation| relation.kind == "war" && ids.contains(&relation.id))
                    })
                {
                    continue;
                }
                let opponent = if rule.pair.0 == actor { &rule.pair.1 }
                    else if rule.pair.1 == actor { &rule.pair.0 } else { continue };
                if rule.pair.0 == target || rule.pair.1 == target
                    || (race_wide && self.political_race(faction(&self.state, opponent)?)
                        == self.political_race(faction(&self.state, target)?))
                {
                    base += seat.unrest as f64;
                }
            }
        }
        Ok(base)
    }

    // ts: Engine.revealConflicts
    pub(crate) fn reveal_conflicts(&mut self) -> EngineResult<()> {
        let mut declared: Vec<(String, f64)> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Declared)
            .map(|conflict| (conflict.id.clone(), conflict.declaration_order as f64))
            .collect();
        declared.sort_by(|a, b| a.1.total_cmp(&b.1));
        // R1 p12: reveal every declared card before any initiation effects run.
        for (id, _) in &declared {
            let conflict = self.conflict(id)?;
            let initiator = conflict.initiator_seat.clone();
            let separate = conflict.agenda_round_separate_reveal != Some(false);
            if let Some(card_id) = conflict
                .card_instance_id
                .clone()
                .filter(|card| !card.is_empty())
            {
                if separate {
                    self.agenda_round_reveal(&card_id, &initiator)?;
                }
                self.copy_entry_shadow_pay(&initiator, &card_id)?;
                self.instance_mut(&card_id)?.face_down = false;
            }
            self.conflict_mut(id)?.face_down = false;
        }
        for (id, _) in &declared {
            let turn = self.state.turn;
            let conflict = self.conflict_mut(id)?;
            conflict.face_down = false;
            conflict.status = ConflictStateStatus::Initiated;
            conflict.initiated_turn = Some(turn);
            self.determine_declaration_conflict(id)?;
            self.apply_initiation_support(id)?;
            let conflict = self.conflict(id)?;
            let initiator = conflict.initiator_seat.clone();
            let kind = conflict.r#type.clone();
            if let Some(card_id) = conflict
                .card_instance_id
                .clone()
                .filter(|card| !card.is_empty())
            {
                self.instance_mut(&card_id)?.face_down = false;
            }
            let message = format!("{} reveals a {kind} conflict.", self.name(&initiator));
            self.log("public", &message, None)?;
        }
        for (id, _) in &declared {
            let conflict = self.conflict(id)?;
            let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
            if conflict.declaration_blanked_at_reveal != Some(true)
                && behavior.as_ref().is_some_and(|b| {
                    b.conflict
                        .as_ref()
                        .is_some_and(|c| c.conference == Some(ConflictBehaviorConference::Bluff))
                })
            {
                let target_id = conflict.target_card_id.clone().unwrap_or_default();
                let generation = conflict.target_card_generation;
                let turn = self.state.turn;
                if let Some(target) = self.state.instances.get_mut(&target_id)
                    && Some(target.entry_generation) == generation
                {
                    target.bluff_reveal_ban = Some(literal(json!({
                        "turn": turn,
                        "generation": target.entry_generation,
                    }))?);
                }
            }
        }
        self.complete_verdict_reveal()
    }

    // ts: Engine.agendaRoundReveal
    pub(crate) fn agenda_round_reveal(&mut self, card_id: &str, actor: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if card.face_down && !self.recurring_free_reveal(card) {
            let fee = self.agenda_round_fee(actor)?;
            if let Some(error) = self.pay_influence(actor, fee)? {
                return Err(EngineError::Rejected(error));
            }
        }
        Ok(())
    }

    // ts: Engine.copyEntryShadowPay
    /// Choosing between several Shadow sources needs a replayed rule decision.
    pub(crate) fn copy_entry_shadow_pay(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let admitted = card
            .shadow_of_shadow_admission
            .as_ref()
            .is_some_and(|grant| {
                grant.actor == actor
                    && grant.generation == card.entry_generation
                    && grant.turn == self.state.turn
            });
        if admitted {
            return Ok(());
        }
        // Rangers already waives this Babylon 5 fleet requirement at native admission.
        if self.rangers_fleet_permission(faction(&self.state, actor)?, &*self.def(card)?)? {
            return Ok(());
        }
        let sources = self.copy_entry_shadow_sources(actor, card)?;
        if sources.is_empty() {
            let behavior = self.behavior(card)?;
            let needs_conflict_war = !self.state.shadow_war
                && behavior.as_ref().and_then(|b| b.conflict.as_ref()).is_some_and(|s| {
                    s.requires_shadow_war == Some(true)
                        || s.condition_conflict
                            == Some(crate::model::ConflictBehaviorConditionConflict::ForceBack)
                });
            if (self.needs_shadow_war_admission(card)? || needs_conflict_war)
                && !self.shadow_war_sponsor_admitted(actor, card)?
            {
                return Err(EngineError::Rejected(
                    "There is no Shadow War entry permission.".to_owned(),
                ));
            }
            return Ok(());
        }
        let selection = card.shadow_of_shadow_selected_source.as_deref();
        if let Some(selection) = selection
            && (selection.card_generation != card.entry_generation
                || !sources.iter().any(|source| {
                    source.id == selection.id && source.entry_generation as f64 == selection.generation.0
                }))
        {
            return Err(EngineError::Rejected(
                "That chosen Shadow of a Shadow source changed.".to_owned(),
            ));
        }
        let mut chosen = match (selection, sources.as_slice()) {
            (Some(selection), _) => Some(selection.id.clone()),
            (None, [only]) => Some(only.id.clone()),
            (None, _) => None,
        };
        if chosen.is_none() {
            let mut options = Vec::new();
            for source in &sources {
                let label = format!("Remove 10 Chaos from {}", self.def(source)?.name);
                options.push(serde_json::json!({"id":source.id,"label":label}));
            }
            let parts = vec![serde_json::json!(card.entry_generation), serde_json::json!(self.state.turn)];
            chosen = self.continuity_rule_decision(actor, card_id, "shadow-entry-source", parts, options, false)?;
        }
        let card = self.instance(card_id)?;
        let sources = self.copy_entry_shadow_sources(actor, card)?;
        let Some(source) = sources.iter().find(|source| Some(&source.id) == chosen.as_ref()) else {
            return Err(EngineError::Rejected(
                "That Shadow of a Shadow payment changed.".to_owned(),
            ));
        };
        let (source_id, source_generation) = (source.id.clone(), source.entry_generation);
        let admission = literal(serde_json::json!({
            "generation": card.entry_generation,
            "actor": actor,
            "turn": self.state.turn,
            "sourceId": source_id,
            "sourceGeneration": source_generation,
        }))?;
        let used = literal(serde_json::json!({
            "actor": actor,
            "sourceId": source_id,
            "cardId": card_id,
        }))?;
        let card = self.instance_mut(card_id)?;
        card.shadow_of_shadow_admission = Some(admission);
        card.shadow_of_shadow_selected_source = None;
        self.instance_mut(&source_id)?.chaos -= 10;
        self.state.shadow_of_shadow_history.get_or_insert_default().push(used);
        Ok(())
    }

    // ts: Engine.determineDeclarationConflict
    /// R2:p28:e7: declaration determines conflict effects at reveal, not resolution.
    pub(super) fn determine_declaration_conflict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(card_id) = conflict
            .card_instance_id
            .clone()
            .filter(|card| !card.is_empty())
        else {
            return Ok(());
        };
        let behavior_id = conflict.behavior_id.clone();
        let Some(card) = self.state.instances.get(&card_id) else {
            return Ok(());
        };
        let generation = card.entry_generation;
        let behavior = crate::engine::content::get_behavior(Some(&behavior_id))?;
        let rule = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let tyranny = behavior_id == "conflict.tyranny-enthroned"
            && rule.is_some_and(|rule| {
                rule.late_conflict_kind == Some(crate::model::ConflictBehaviorLateConflictKind::Tyranny)
                    && rule.dual_conflict_type.is_none()
            });
        let sleeper = behavior_id == "conflict.sleeper-personality" && rule.is_some_and(|rule| {
            rule.late_conflict_kind == Some(crate::model::ConflictBehaviorLateConflictKind::Sleeper)
                && rule.dual_conflict_type.as_deref() == Some("psi")
        });
        if !tyranny && !sleeper
            && rule.is_some_and(|r| r.late_conflict_kind.is_some() || r.dual_conflict_type.is_some())
        {
            return unsupported("determineDeclarationConflict: a late conflict");
        }
        if sleeper {
            self.conflict_mut(id)?.declaration_source_generation = Some(generation);
            self.expand_sleeper_conflict(id)?;
        }
        let card = self.instance(&card_id)?;
        let blanked = self.reader().declaration_blanks(card)?;
        let card_behavior = self.behavior(card)?;
        let effect = card_behavior.as_ref().and_then(|b| b.conflict.clone());
        let initiator_seat = self.conflict(id)?.initiator_seat.clone();
        let shadow = self.play_shadow_influence(&initiator_seat, card)?;
        let vorlon = self.play_vorlon_influence(&initiator_seat, card)?;
        let conflict = self.conflict_mut(id)?;
        conflict.declaration_source_generation = Some(generation);
        if tyranny {
            let abilities = vec![
                crate::model::AbilityName::Diplomacy,
                crate::model::AbilityName::Intrigue,
                crate::model::AbilityName::Military,
            ];
            conflict.chosen_participation_abilities = Some(abilities.clone());
            conflict.alternate_participation_abilities = abilities.clone();
            conflict.alternate_opposition_abilities = Some(abilities);
        }
        conflict.declaration_blanked_at_reveal = Some(blanked);
        let Some(effect) = effect else {
            return Ok(());
        };
        if let Some(ability) = conflict.declared_ability {
            conflict.r#type = serde_json::to_value(ability)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .ok_or(EngineError::Invariant("an ability name"))?;
        }
        conflict.resolve_first = effect.resolve_first;
        conflict.resolve_last = effect.resolve_last;
        conflict.reward_margin = effect
            .reward_margin
            .map(|margin| safe_integer(margin.0, "rewardMargin"))
            .transpose()?;
        conflict.multi_side = effect.multi_side;
        // Numeric effects are determined at reveal too; the template's zero is only a default.
        match effect.automatic_opposition_from {
            Some(ConflictBehaviorAutomaticOppositionFrom::ShadowInfluence) => {
                conflict.automatic_opposition = safe_integer(shadow, "automaticOpposition")?;
            }
            Some(ConflictBehaviorAutomaticOppositionFrom::MaxShadowVorlon) => {
                conflict.automatic_opposition =
                    safe_integer(crate::model::js::max(shadow, vorlon), "automaticOpposition")?;
            }
            _ => {
                if effect
                    .automatic_opposition_from_target_faction_marks
                    .is_none()
                    && effect.search_outcome
                        != Some(crate::model::ConflictBehaviorSearchOutcome::Unrest)
                {
                    conflict.automatic_opposition =
                        safe_integer(effect.automatic_opposition.0, "automaticOpposition")?;
                }
            }
        }
        Ok(())
    }

    fn expand_sleeper_conflict(&mut self, id: &str) -> EngineResult<()> {
        let parent = self.conflict(id)?;
        if parent.late_conflict_root_id.is_some() || parent.late_conflict_sibling == Some(true) {
            return Ok(());
        }
        if parent.status != ConflictStateStatus::Initiated || parent.r#type != "intrigue"
            || parent.face_down || parent.war
        {
            return unsupported("lateConflictExpand: a distinct Sleeper declaration");
        }
        let parent = parent.clone();
        let Value::Object(mut partial) = serde_json::to_value(&parent).map_err(|error| {
            EngineError::Unrepresentable(format!("Sleeper declaration: {error}"))
        })? else {
            return Err(EngineError::Invariant("a Sleeper conflict is not an object"));
        };
        partial.insert("type".to_owned(), json!("psi"));
        partial.insert("lateConflictSibling".to_owned(), json!(true));
        partial.insert("lateConflictRootId".to_owned(), json!(id));
        partial.insert("agendaRoundSeparateReveal".to_owned(), json!(false));
        partial.insert("initiationOperations".to_owned(), json!([]));
        self.conflict_mut(id)?.late_conflict_root_id = Some(id.to_owned());
        self.add_conflict_from_declaration(&partial, Some(&parent))?;
        Ok(())
    }

    /// The `cosmic.initiationCost` branch of `applyInitiationSupport`: the initiator pays the
    /// printed cost, or the conflict is canceled and its card discarded.
    fn pay_initiation_text_cost(
        &mut self,
        id: &str,
        spec: &crate::model::ConflictBehavior,
        cost: f64,
        card_id: &str,
    ) -> EngineResult<()> {
        if spec.cosmic_outcome == Some(crate::model::ConflictBehaviorCosmicOutcome::Coup) {
            return unsupported("cosmicCoupTarget");
        }
        let initiator = self.conflict(id)?.initiator_seat.clone();
        let seat = faction(&self.state, &initiator)?;
        let ordinary_before = seat.applied_influence;
        let temporary_before = seat.temporary_influence;
        self.conflict_mut(id)?.initiation_text_cost_paid = Some(true);
        if self
            .pay_influence_outside_actions(&initiator, cost)?
            .is_some()
        {
            self.conflict_mut(id)?.status = ConflictStateStatus::Canceled;
            if self.state.instances.contains_key(card_id) {
                self.move_zone(card_id, ZoneName::Discard)?;
            }
            return Ok(());
        }
        let paid = safe_integer(cost, "initiationCost")?;
        let conflict = self.conflict_mut(id)?;
        conflict.initiation_influence_cost =
            Some(conflict.initiation_influence_cost.unwrap_or(0) + paid);
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let seat = faction(&self.state, &initiator)?;
        let mut operation = json!({
            "id": format!("op-{serial}"),
            "kind": "effectTextApplication",
            "seatId": seat.seat_id,
            "amount": paid,
            "ordinaryApplied": seat.applied_influence - ordinary_before,
            "temporaryApplied": temporary_before - seat.temporary_influence,
            "conflictId": id,
            "reversible": false,
            "reversed": false,
        });
        if self.state.instances.contains_key(card_id)
            && let Some(map) = operation.as_object_mut()
        {
            map.insert("sourceInstanceId".to_owned(), json!(card_id));
        }
        let operation = literal(operation)?;
        self.state.operations.push(operation);
        Ok(())
    }

    // ts: Engine.agendaRoundApplyInitiation
    fn agenda_round_apply_initiation(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.agenda_round_initiation_done == Some(true)
            || conflict.status != ConflictStateStatus::Initiated
        {
            return Ok(());
        }
        let skip = conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.initiation_operations.as_ref().is_some_and(|ops| !ops.is_empty());
        let card_id = conflict.card_instance_id.clone().unwrap_or_default();
        let actor = conflict.initiator_seat.clone();
        let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
        self.conflict_mut(id)?.agenda_round_initiation_done = Some(true);
        let Some(effect) = behavior.as_ref().and_then(|b| b.conflict.as_ref()) else {
            return Ok(());
        };
        if skip || !self.state.instances.contains_key(&card_id) {
            return Ok(());
        }
        self.conflict_mut(id)?.initiation_operations.get_or_insert_with(Vec::new);
        let mut ops = Vec::new();
        if let Some(grant) = &effect.on_initiate_ambassador_marks {
            let mark = grant.mark;
            let target = match self.ambassador_card(faction(&self.state, &actor)?) {
                Some(card) if self.mark_gain_allowed(card, mark)? => Some(card.id.clone()),
                _ => None,
            };
            if let Some(target) = target {
                let before: std::collections::HashMap<String, i64> = self
                    .state
                    .instances
                    .values()
                    .map(|c| (c.id.clone(), c.marks.get(mark).unwrap_or(0)))
                    .collect();
                let op = literal(json!({"op":"addMark","mark":mark,"amount":grant.amount}))?;
                self.apply_ops(&actor, &card_id, &[op], &[target])?;
                for recipient in self.state.instances.values() {
                    let gained = recipient.marks.get(mark).unwrap_or(0)
                        - before.get(&recipient.id).copied().unwrap_or(0);
                    if gained > 0 {
                        ops.push(ConflictStateInitiationOperations::Mark(
                            ConflictStateInitiationOperationsMark {
                                target_id: recipient.id.clone(),
                                generation: recipient.entry_generation,
                                mark,
                                amount: gained,
                            },
                        ));
                    }
                }
            }
        }
        if let Some(unrest) = effect.on_initiate_set_unrest {
            let before = faction(&self.state, &actor)?.unrest;
            self.set_unrest(&actor, unrest.0, "", &actor)?;
            let after = faction(&self.state, &actor)?.unrest;
            self.record_unrest_change(&actor, after - before)?;
            ops.push(ConflictStateInitiationOperations::Unrest(SeatIdAmount {
                seat_id: actor.clone(),
                amount: after - before,
            }));
            let message = format!("{}'s unrest is set to {after}.", self.name(&actor));
            self.log("public", &message, None)?;
        }
        self.conflict_mut(id)?
            .initiation_operations
            .get_or_insert_with(Vec::new)
            .extend(ops);
        Ok(())
    }

    // ts: Engine.markRotated
    fn mark_rotated(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        if card.rotated {
            return Ok(());
        }
        let definition = self.def(card)?;
        let primary_character = definition.primary_type == CardType::Character;
        let character = match card.converted_card_type {
            Some(converted) => serde_json::to_value(converted).is_ok_and(|value| value == "character"),
            None => primary_character,
        };
        let mage = primary_character && self.has_character_trait(Some(card), &definition, "Techno-mage")?;
        let controller = card.controller_seat.clone();
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let card = self.instance_mut(id)?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        let generation = card.entry_generation;
        if character {
            let rotation = literal(json!({"id": id, "generation": generation, "turn": turn, "sequence": sequence}))?;
            let rotations = self.state.native_character_rotations.get_or_insert_default();
            rotations.retain(|rotation| rotation.turn >= turn - 1);
            rotations.push(rotation);
        }
        if mage {
            let mut sources = Vec::new();
            for source in controlled(&self.state.instances, &controller) {
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character.as_ref().is_some_and(|c| c.ready_mage_after_action == Some(true))
                    })
                    && source.effect_counters.as_ref().and_then(|counters| counters.get("mageReady").copied()) != Some(turn)
                {
                    sources.push(json!({"id": source.id, "generation": source.entry_generation}));
                }
            }
            if !sources.is_empty() {
                let offer = literal(json!({"targetId": id, "generation": generation, "rotation": sequence,
                    "turn": turn, "sources": sources}))?;
                self.state.mage_ready_offers.get_or_insert_default().push(offer);
            }
        }
        self.queue_draw_rotation_offers(id, primary_character, sequence)?;
        self.apply_doom_rotation_damage(id)
    }

    // ts: Engine.applyInitiationSupport
    /// Coup costs and taking sides are not translated.
    pub(super) fn apply_initiation_support(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let initiator = conflict.initiator_seat.clone();
        let initiated = conflict.status == ConflictStateStatus::Initiated;
        let card_id = conflict.card_instance_id.clone().unwrap_or_default();
        let conflict_type = conflict.r#type.clone();
        let blanked = conflict.declaration_blanked_at_reveal == Some(true);
        let war = conflict.war;
        if spec.is_some_and(|s| s.conflict_control == Some(ConflictBehaviorConflictControl::Treaty))
            && let Some(target) = conflict.target_faction_seat.clone()
            && conflict.treaty_opposition_applied != Some(true)
        {
            let tension = self.tension_toward_seat(&initiator, &target)?
                + self.tension_toward_seat(&target, &initiator)?;
            let conflict = self.conflict_mut(id)?;
            conflict.automatic_opposition =
                safe_integer(conflict.automatic_opposition as f64 + tension, "automaticOpposition")?;
            conflict.treaty_opposition_applied = Some(true);
        }
        self.agenda_round_apply_initiation(id)?;
        if spec.is_some_and(|s| s.council_policy == Some(crate::model::EffectOpObject70Kind::Plague))
            && let Some(species) = self.conflict(id)?.council_species.clone().filter(|species| !species.is_empty())
            && self.conflict(id)?.council_species_entries.is_none()
        {
            let mut entries = Vec::new();
            for card in self.state.instances.values() {
                if self.in_play(card) && self.is_species_member(card, &species)? {
                    entries.push(IdGeneration { id: card.id.clone(), generation: card.entry_generation });
                }
            }
            self.conflict_mut(id)?.council_species_entries = Some(entries);
        }
        let source_exists = self.state.instances.contains_key(&card_id);
        if source_exists
            && spec.is_some_and(|s| s.late_conflict_kind == Some(crate::model::ConflictBehaviorLateConflictKind::Raid))
            && conflict_type == "military"
            && self.conflict(id)?.late_conflict_initiation_done != Some(true)
            && !blanked
        {
            self.conflict_mut(id)?.late_conflict_initiation_done = Some(true);
            let before = self.state.babylon5_influence;
            let op = literal(json!({"op": "loseBabylonInfluence", "amount": 1}))?;
            self.apply_ops(&initiator, &card_id, &[op], &[])?;
            let amount = self.state.babylon5_influence - before;
            self.conflict_mut(id)?
                .initiation_operations
                .get_or_insert_with(Vec::new)
                .push(ConflictStateInitiationOperations::Babylon(Amount { amount }));
        }
        if let Some(source) = self.state.instances.get(&card_id)
            && source.search_magic_support.as_ref().is_some_and(|magic| {
                magic.turn == self.state.turn && magic.generation == source.entry_generation
            })
        {
            self.conflict_mut(id)?.search_magic_support = Some(JsNumber(10.0));
            self.instance_mut(&card_id)?.search_magic_support = None;
        }
        if let Some(spec) = spec {
            if spec.condition_conflict == Some(crate::model::ConflictBehaviorConditionConflict::Virus)
                && self.shadow_marks_in_play()? < 7.0
            {
                self.conflict_mut(id)?.status = ConflictStateStatus::Canceled;
                if source_exists {
                    self.move_zone(&card_id, ZoneName::Discard)?;
                }
                return Ok(());
            }
            if let Some(cost) = spec
                .initiation_cost
                .filter(|cost| crate::model::js::truthy_number(cost.0))
                && self.conflict(id)?.initiation_text_cost_paid != Some(true)
            {
                self.pay_initiation_text_cost(id, spec, cost.0, &card_id)?;
                if self.conflict(id)?.status == ConflictStateStatus::Canceled {
                    return Ok(());
                }
            }
            if spec.cosmic_outcome == Some(crate::model::ConflictBehaviorCosmicOutcome::Arrogant)
                && self.conflict(id)?.cosmic_ambassadors.is_none()
            {
                self.conflict_mut(id)?.cosmic_ambassadors = Some(Vec::new());
                for seat in self.active_isa_members() {
                    let Some(ambassador) = self.ambassador_card(faction(&self.state, &seat)?) else { continue };
                    if !self.in_play(ambassador) {
                        continue;
                    }
                    let entry = IdGeneration { id: ambassador.id.clone(), generation: ambassador.entry_generation };
                    let ambassador_id = entry.id.clone();
                    self.conflict_mut(id)?.cosmic_ambassadors.get_or_insert_with(Vec::new).push(entry);
                    self.mark_rotated(&ambassador_id)?;
                }
            }
        }
        if self.conflict(id)?.seasons_sources.is_none() {
            let multi_side = self.conflict(id)?.multi_side;
            let mut seasons = Vec::new();
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.enhancement.as_ref().is_some_and(|e| {
                            e.attachment_policy
                                == Some(crate::model::EnhancementBehaviorAttachmentPolicy::Seasons)
                        })
                    })
                    && source.controller_seat != initiator
                    && !multi_side
                {
                    seasons.push(json!({ "id": source.id, "generation": source.entry_generation }));
                }
            }
            let seasons = literal(Value::Array(seasons))?;
            self.conflict_mut(id)?.seasons_sources = Some(seasons);
        }
        if !blanked
            && self.conflict(id)?.targeted_initiation_done != Some(true)
            && spec.is_some_and(|s| s.death_of_kosh == Some(true))
        {
            self.conflict_mut(id)?.targeted_initiation_done = Some(true);
            let amount = self.faction_mark_total(faction(&self.state, &initiator)?, MarkName::Vorlon)?;
            if source_exists && crate::model::js::truthy_number(amount) && !self.purge_mark_blocked(MarkName::Vorlon)? {
                let op = literal(json!({"op": "purgeFactionMark", "mark": "vorlon", "amount": amount, "upTo": true}))?;
                self.apply_ops(&initiator, &card_id, &[op], &[])?;
            }
        }
        if war {
            let mut majeure = Vec::new();
            for source in controlled(&self.state.instances, &initiator) {
                if source.zone == ZoneName::Agenda
                    && self.behavior(source)?.is_some_and(|b| {
                        b.agenda.as_ref().is_some_and(|a| a.force_majeure == Some(true))
                    })
                {
                    majeure.push((source.id.clone(), source.entry_generation));
                }
            }
            for (source_id, generation) in majeure {
                self.instance_mut(&source_id)?
                    .effect_counters
                    .get_or_insert_default()
                    .insert(format!("force:{id}"), generation)?;
            }
        }
        if initiated
            && !blanked
            && spec.is_some_and(|s| s.continuity_policy == Some(ContinuityCardPolicy::WarCrimes))
            && self.conflict(id)?.agenda_victory_war_vote.is_none()
        {
            let vote = literal(json!({
                "turn": self.state.turn, "called": false, "passed": false,
            }))?;
            self.conflict_mut(id)?.agenda_victory_war_vote = Some(vote);
        }
        if initiated && self.conflict(id)?.politics_initiated != Some(true) {
            // ts: Engine.politicsMilitaryInitiated
            if conflict_type == "military" {
                for source in self.state.instances.values() {
                    if self.continuity_kind(source)? == Some(ContinuityCardPolicy::TakingSides)
                        && self.in_play(source)
                    {
                        return unsupported("politicsMilitaryInitiated");
                    }
                }
            }
            self.conflict_mut(id)?.politics_initiated = Some(true);
        }
        let conflict = self.conflict(id)?;
        if conflict.initiation_automatic_support.is_some() {
            return Ok(());
        }
        let magic = conflict.search_magic_support.map_or(0.0, |m| m.0);
        let rules = self
            .active_turn_rules(TurnRuleKind::AutomaticConflictSupport)
            .iter()
            .filter(|rule| rule.target_seat.as_deref() == Some(initiator.as_str()))
            .count();
        let mut bonus = 0.0;
        for card in controlled(&self.state.instances, &initiator) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !self.host_text_blanked(card)?
                && let Some(behavior) = self.behavior(card)?
                && let Some(support) = behavior
                    .character
                    .as_ref()
                    .and_then(|c| c.on_initiate_automatic_support.as_ref())
                && support.conflict_type == conflict_type
            {
                bonus += support.amount.0;
            }
        }
        let total =
            magic + 10.0 * super::helpers::length_i64(rules, "support rules")? as f64 + bonus;
        let conflict = self.conflict_mut(id)?;
        conflict.initiated_type = Some(conflict_type);
        conflict.initiation_automatic_support =
            Some(safe_integer(total, "initiationAutomaticSupport")?);
        Ok(())
    }
}
