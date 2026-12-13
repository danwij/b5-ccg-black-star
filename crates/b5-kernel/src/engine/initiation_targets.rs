//! Bug 12 (R1 p. 12 step 2; R2:p135:e10): in the Conflict Round a declared conflict names its
//! target at initiation, after every card is revealed, in declaration order. Mirrors the TypeScript
//! helpers beside `Engine.initiateNextConflict`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
};
use crate::model::{
    CardType, ConflictBehavior, ConflictBehaviorCivicOutcome, ConflictBehaviorConditionConflict,
    ConflictBehaviorConference, ConflictBehaviorConflictControl, ConflictBehaviorLateConflictKind,
    ConflictBehaviorMultilateralOutcome, ConflictState, ConflictStateStatus, ContinuityCardPolicy, JsNumber,
    PhaseName, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

// ts: Engine.cardConflictHasTargetStep
pub(crate) fn card_conflict_has_target_step(c: &ConflictBehavior) -> bool {
    c.multilateral_outcome == Some(ConflictBehaviorMultilateralOutcome::Fight)
        || c.conflict_control == Some(ConflictBehaviorConflictControl::Heart)
        || c.condition_conflict == Some(ConflictBehaviorConditionConflict::ForceBack)
        || c.pair_target.is_some()
        || matches!(
            c.late_conflict_kind,
            Some(ConflictBehaviorLateConflictKind::Mercy | ConflictBehaviorLateConflictKind::Raid)
        )
        || c.time_jump == Some(true)
        || c.target_fleet.is_some()
        || c.conference == Some(ConflictBehaviorConference::Bluff)
        || c.target_location.is_some()
        || c.target_character.is_some()
        || c.continuity_policy == Some(ContinuityCardPolicy::Defuse)
        || c.target_conflict_income == Some(true)
        || c.choose_participation_abilities == Some(true)
        || c.target_agenda.is_some()
        || c.target_discard_character.is_some()
        || c.target_any_in_play == Some(true)
        || c.target_faction.is_some()
        || matches!(
            c.civic_outcome,
            Some(
                ConflictBehaviorCivicOutcome::Agitation
                    | ConflictBehaviorCivicOutcome::Euphrates
                    | ConflictBehaviorCivicOutcome::Genocide
            )
        )
        || c.target_any_race == Some(true)
        || c.war
        || c.conflict_type == "military" && c.targetless_military != Some(true)
}

impl Engine {
    // ts: Engine.noteDeclarationBaseline
    pub(crate) fn note_declaration_baseline(&mut self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        if self.state.declaration_baseline.as_ref().is_some_and(|b| b.actor == actor && b.turn.0 == turn as f64) {
            return Ok(());
        }
        let seat = faction(&self.state, actor)?;
        let (applied, temporary) = (seat.applied_influence, seat.temporary_influence);
        // Only cards in play rotate to pay; ids of hidden cards would not survive a public view.
        let ready = controlled(&self.state.instances, actor)
            .filter(|c| !c.rotated && self.in_play(c))
            .map(|c| c.id.clone())
            .collect();
        self.state.declaration_baseline = Some(crate::model::DeclarationBaseline {
            actor: actor.to_owned(),
            turn: JsNumber(turn as f64),
            applied: JsNumber(applied as f64),
            temporary: JsNumber(temporary as f64),
            ready,
        });
        Ok(())
    }

    // ts: Engine.deferNow
    pub(crate) fn defer_now(&self) -> bool {
        self.state.phase == PhaseName::Conflict
            && self.state.immediate_declaration.is_none()
            && self.state.initiating_conflict_id.is_none()
            && !self.context.planning_ready_boundary
    }

    // ts: Engine.generatedEntry
    fn generated_entry(&self, conflict: &ConflictState) -> Option<String> {
        let entry = conflict.generated_source.as_ref()?.entry.as_ref()?;
        let card = self.state.instances.get(&entry.id)?;
        (card.entry_generation == entry.generation).then(|| card.id.clone())
    }

    // ts: Engine.initiatingConflict
    pub(crate) fn initiating_conflict(&self, kind: Option<&str>) -> Option<String> {
        let id = self.state.initiating_conflict_id.as_deref()?;
        let conflict = self.state.conflicts.iter().find(|c| c.id == id && c.target_pending.is_some())?;
        kind.is_none_or(|kind| conflict.target_pending.as_deref() == Some(kind)).then(|| conflict.id.clone())
    }

    // ts: Engine.completeNamedTarget
    /// Conflicts the old flow created already initiated (printed sources, recapture, agenda victory)
    /// initiate here as they did then.
    pub(crate) fn complete_named_target(&mut self, id: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        let conflict = self.conflict_mut(id)?;
        let kind = conflict.target_pending.take();
        conflict.declaration_paid = None;
        if matches!(kind.as_deref(), Some("printed" | "recapture" | "agenda-victory" | "people-first")) {
            conflict.status = ConflictStateStatus::Initiated;
            conflict.initiated_turn = Some(turn);
            if matches!(kind.as_deref(), Some("agenda-victory" | "people-first")) {
                self.apply_initiation_support(id)?;
            }
            self.finalize_isa_declaration(id)?;
        }
        Ok(())
    }

    // ts: Engine.deferConflictTarget
    pub(crate) fn defer_conflict_target(
        &mut self,
        actor: &str,
        partial: &Map<String, Value>,
        kind: &str,
        needed: bool,
    ) -> EngineResult<bool> {
        if !needed || !self.defer_now() {
            return Ok(false);
        }
        let mut partial = partial.clone();
        partial.insert("targetPending".to_owned(), json!(kind));
        let id = self.add_conflict(&partial)?;
        self.record_declaration_paid(actor, &id)?;
        self.state.cursor += 1;
        self.prompt_conflict()?;
        Ok(true)
    }

    // ts: Engine.recordDeclarationPaid
    pub(crate) fn record_declaration_paid(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        if let Some(b) = self.state.declaration_baseline.take()
            && b.actor == actor
            && b.turn.0 == turn as f64
        {
            let rotated: Vec<String> = b
                .ready
                .iter()
                .filter(|id| self.state.instances.get(id.as_str()).is_some_and(|c| c.rotated))
                .cloned()
                .collect();
            let seat = faction(&self.state, actor)?;
            let influence = seat.applied_influence as f64 - b.applied.0;
            let temporary = b.temporary.0 - seat.temporary_influence as f64;
            if influence != 0.0 || temporary != 0.0 || !rotated.is_empty() {
                self.conflict_mut(id)?.declaration_paid = Some(crate::model::ConflictStateDeclarationPaid {
                    influence: JsNumber(influence),
                    temporary: JsNumber(temporary),
                    rotated,
                    chaos: None,
                });
            }
        }
        Ok(())
    }

    // ts: Engine.initiateNextConflict
    /// Step 2: initiate the revealed conflicts one at a time in declaration order.
    pub(crate) fn initiate_next_conflict(&mut self) -> EngineResult<()> {
        loop {
            let next = self
                .state
                .conflicts
                .iter()
                .filter(|c| c.status == ConflictStateStatus::Declared && !c.face_down)
                .min_by(|a, b| (a.declaration_order as f64).total_cmp(&(b.declaration_order as f64)))
                .map(|c| (c.id.clone(), c.target_pending.is_some()));
            let Some((id, pending)) = next else {
                self.state.initiating_conflict_id = None;
                return self.after_conflict_initiations();
            };
            if pending {
                self.state.initiating_conflict_id = Some(id.clone());
                if !self.prompt_pending_conflict_target(&id)? {
                    continue;
                }
                if self.conflict(&id)?.target_pending.is_some() {
                    return Ok(());
                }
                self.state.initiating_conflict_id = None;
                if self.conflict(&id)?.status == ConflictStateStatus::Declared {
                    self.finish_conflict_initiation(&id)?;
                }
                continue;
            }
            self.finish_conflict_initiation(&id)?;
        }
    }

    /// The `promptConflict` hook while a target is being named: once it is named, carry on.
    pub(crate) fn continue_initiation(&mut self) -> EngineResult<()> {
        let id = self.state.initiating_conflict_id.clone().unwrap_or_default();
        let named = self.state.conflicts.iter().find(|c| c.id == id).map(|c| (c.target_pending.is_none(), c.status));
        if named.is_none() || named.is_some_and(|(done, _)| done) {
            self.state.cursor = i64::try_from(self.turn_order().len())
                .map_err(|_| EngineError::Unrepresentable("turn order length".to_owned()))?;
            self.state.repeat_conflict_seat = None;
            self.state.initiating_conflict_id = None;
            if named.is_some_and(|(_, status)| status == ConflictStateStatus::Declared) {
                self.finish_conflict_initiation(&id)?;
            }
            self.initiate_next_conflict()?;
        }
        Ok(())
    }

    // ts: Engine.promptPendingConflictTarget
    /// Opens the conflict's target step; false if it had no legal target and was discarded (Q1, D09).
    fn prompt_pending_conflict_target(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?.clone();
        let kind = conflict.target_pending.clone().unwrap_or_default();
        let actor = conflict.initiator_seat.clone();
        let Value::Object(mut partial) =
            serde_json::to_value(&conflict).map_err(|_| EngineError::Invariant("a conflict partial"))?
        else {
            return Err(EngineError::Invariant("a conflict partial"));
        };
        partial.remove("targetPending");
        let before = self.state.pending.clone();
        let outcome = self.open_target_step(id, &kind, &actor, partial, &conflict);
        match outcome {
            Ok(()) => Ok(true),
            Err(EngineError::Rejected(message)) => {
                let still = self.state.initiating_conflict_id.as_deref() == Some(id)
                    && self.state.conflicts.iter().any(|c| c.id == id && c.target_pending.is_some())
                    && self.state.pending == before;
                if !still {
                    return Err(EngineError::Rejected(message));
                }
                self.discard_unnamed_conflict(id)?;
                Ok(false)
            }
            Err(error) => Err(error),
        }
    }

    fn open_target_step(
        &mut self,
        id: &str,
        kind: &str,
        actor: &str,
        partial: Map<String, Value>,
        conflict: &ConflictState,
    ) -> EngineResult<()> {
        match kind {
            "card" => {
                let card_id = conflict.card_instance_id.clone().unwrap_or_default();
                let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
                let Some(behavior) = behavior.filter(|b| b.conflict.is_some() && self.state.instances.contains_key(&card_id))
                else {
                    return rejected("The conflict source left play.");
                };
                if self.prompt_card_conflict_target(actor, partial, &behavior, &card_id)?.is_some() {
                    return Err(EngineError::Invariant("a deferred card conflict without a target step"));
                }
                Ok(())
            }
            "printed" => {
                let Some(source_id) = self.generated_entry(conflict) else {
                    return rejected("The additional conflict source left play.");
                };
                let source = self.instance(&source_id)?;
                let Some(printed) = self.printed_conflict_kind(source)? else {
                    return rejected("The additional conflict source left play.");
                };
                if printed == "arthur" || printed == "knowledge" {
                    return self.complete_named_target(id);
                }
                let generation = source.entry_generation;
                let mut options = Vec::new();
                let mut entries = Map::new();
                for card in self.printed_conflict_target_cards(printed)? {
                    options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                    entries.insert(card.id.clone(), json!(card.entry_generation));
                }
                if options.is_empty() {
                    return rejected("There is no legal character target.");
                }
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                        "prompt": "Choose the additional conflict's character target.",
                        "publicPrompt": format!("{} is choosing a character.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({
                        "flow": "printed-conflict-target", "sourceId": source_id,
                        "generation": generation, "entries": entries,
                    }))?,
                )?;
                self.prompt(choice);
                Ok(())
            }
            "inspection" => {
                let source_id = conflict.inspection_source_id.clone().unwrap_or_default();
                let Some(source) = self.state.instances.get(&source_id) else {
                    return rejected("The inspection source left play.");
                };
                let Some(inspection) = self.inspection_declaration_kind(source)? else {
                    return rejected("The inspection source left play.");
                };
                let generation = source.entry_generation;
                let options: Vec<_> = self
                    .inspection_declaration_targets(actor, inspection)?
                    .into_iter()
                    .map(|seat| json!({"id": seat, "label": self.name(&seat)}))
                    .collect();
                if options.is_empty() {
                    return rejected("There is no legal conflict target.");
                }
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                        "prompt": format!("Choose another player for the additional {} conflict.", inspection.label()),
                        "publicPrompt": format!("{} is choosing a conflict target.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(json!({
                        "flow": "declare-psi-inspection", "sourceId": source_id,
                        "generation": generation, "phase": self.state.phase,
                    }))?,
                )?;
                self.prompt(choice);
                Ok(())
            }
            "recapture" => {
                let found = conflict.recapture_source.as_ref().and_then(|r| {
                    self.state
                        .instances
                        .get(&r.location_id)
                        .filter(|l| l.entry_generation as f64 == r.location_generation.0 && self.in_play(l) && l.controller_seat != actor)
                        .map(|l| (l.id.clone(), l.controller_seat.clone()))
                });
                let Some((location, seat)) = found else {
                    return rejected("The recapture location is no longer a legal target.");
                };
                let conflict = self.conflict_mut(id)?;
                conflict.target_location_id = Some(location);
                conflict.target_faction_seat = Some(seat);
                self.complete_named_target(id)
            }
            "plague" => {
                let target = conflict
                    .card_instance_id
                    .as_deref()
                    .and_then(|card| self.state.instances.get(card))
                    .and_then(|card| card.plague_return.as_ref())
                    .map(|r| r.target.clone())
                    .filter(|target| active_factions(&self.state).any(|f| &f.seat_id == target));
                let Some(target) = target else {
                    return rejected("The Nanotech Plague target left the game.");
                };
                self.conflict_mut(id)?.target_faction_seat = Some(target);
                self.complete_named_target(id)
            }
            "agenda-victory" => self.complete_named_target(id),
            "war" => self.prompt_war_target(actor, partial),
            "requested-agenda" => {
                let Some(source_id) = self.generated_entry(conflict) else {
                    return rejected("The agenda left play.");
                };
                let source = self.instance(&source_id)?.clone();
                self.prompt_requested_agenda(actor, &source)
            }
            "people-first" => {
                let Some(source_id) = self.generated_entry(conflict) else {
                    return rejected("The agenda left play.");
                };
                let conflict_type = conflict.r#type.clone();
                let behavior_id = format!("conflict.people-first-{conflict_type}");
                let mut candidates = Vec::new();
                let mut options = Vec::new();
                for target in self.agenda_victory_people_targets(actor)? {
                    let seat = Some(target.controller_seat.as_str());
                    if self.isa_declaration_allowed(actor, &conflict_type, &behavior_id, seat, Some(&target.id))? {
                        candidates.push(target.id.clone());
                        options.push(json!({"id": target.id, "label": self.def(target)?.name}));
                    }
                }
                if candidates.is_empty() {
                    return rejected("There is no loyal target.");
                }
                let parts = vec![json!(self.state.turn), json!(conflict_type)];
                let Some(answer) =
                    self.continuity_rule_decision(actor, &source_id, "people-target", parts, options, false)?
                else {
                    return Ok(());
                };
                if !candidates.contains(&answer) {
                    return rejected("That loyal target changed.");
                }
                let target = self.instance(&answer)?;
                let (generation, name) = (target.entry_generation, self.def(target)?.name.clone());
                let conflict = self.conflict_mut(id)?;
                conflict.target_card_id = Some(answer);
                conflict.target_card_generation = Some(generation);
                let message = format!("{} targets {name}.", self.name(actor));
                self.log("public", &message, None)?;
                self.complete_named_target(id)
            }
            _ => Err(EngineError::Invariant("an unknown deferred target step")),
        }
    }

    // ts: Engine.discardUnnamedConflict
    /// Q1 (R1 p. 12; R2:p106:e5,e7,e10) and D09: no legal target at initiation discards the
    /// conflict, uninitiated, and returns what was paid to declare it.
    fn discard_unnamed_conflict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?.clone();
        let initiator = conflict.initiator_seat.clone();
        if let Some(paid) = conflict.declaration_paid.as_ref() {
            let influence = safe_integer(paid.influence.0, "declarationPaid.influence")?;
            let temporary = safe_integer(paid.temporary.0, "declarationPaid.temporary")?;
            let seat = self.faction_mut(&initiator)?;
            seat.applied_influence -= influence;
            seat.temporary_influence += temporary;
            for card in &paid.rotated {
                if let Some(card) = self.state.instances.get_mut(card) {
                    card.rotated = false;
                }
            }
            for spent in paid.chaos.iter().flatten() {
                if let Some(card) = self.state.instances.get_mut(&spent.id)
                    && card.entry_generation == spent.generation
                {
                    card.chaos += spent.amount;
                }
            }
        }
        self.state.conflicts.retain(|c| c.id != id);
        self.state.initiating_conflict_id = None;
        if let Some(card_id) = conflict.card_instance_id.as_deref().filter(|card| !card.is_empty())
            && let Some(card) = self.state.instances.get(card_id)
            && card.zone == ZoneName::Support
            && self.def(card)?.primary_type == CardType::Conflict
        {
            self.move_zone(card_id, ZoneName::Discard)?;
        }
        let message = format!("{}'s conflict has no legal target and is discarded.", self.name(&initiator));
        self.log("public", &message, None)
    }

    // ts: Engine.finishConflictInitiation
    fn finish_conflict_initiation(&mut self, id: &str) -> EngineResult<()> {
        // The ISA restriction and its Superfleet override depend on the target, so a target named at initiation is checked here.
        self.finalize_isa_declaration(id)?;
        let turn = self.state.turn;
        let conflict = self.conflict_mut(id)?;
        conflict.declaration_paid = None;
        conflict.face_down = false;
        conflict.status = ConflictStateStatus::Initiated;
        conflict.initiated_turn = Some(turn);
        self.determine_declaration_conflict(id)?;
        self.apply_initiation_support(id)?;
        let conflict = self.conflict(id)?;
        let initiator = conflict.initiator_seat.clone();
        let kind = conflict.r#type.clone();
        if let Some(card_id) = conflict.card_instance_id.clone().filter(|card| !card.is_empty()) {
            self.instance_mut(&card_id)?.face_down = false;
        }
        let message = format!("{} reveals a {kind} conflict.", self.name(&initiator));
        self.log("public", &message, None)
    }

    // ts: Engine.afterConflictInitiations
    fn after_conflict_initiations(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let done: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.initiated_turn == Some(turn) && c.status == ConflictStateStatus::Initiated
            })
            .map(|c| c.id.clone())
            .collect();
        for id in &done {
            let conflict = self.conflict(id)?;
            let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
            if conflict.declaration_blanked_at_reveal != Some(true)
                && behavior.as_ref().is_some_and(|b| {
                    b.conflict.as_ref().is_some_and(|c| c.conference == Some(ConflictBehaviorConference::Bluff))
                })
            {
                let target_id = conflict.target_card_id.clone().unwrap_or_default();
                let generation = conflict.target_card_generation;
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

    // ts: Engine.nameInitiatingConflictTarget
    /// The target step's resume binds its choice onto the declared conflict instead of creating one.
    pub(crate) fn name_initiating_conflict_target(
        &mut self,
        id: &str,
        partial: &Map<String, Value>,
    ) -> EngineResult<String> {
        let defender = partial.get("warDefenderSeat").and_then(Value::as_str).map(str::to_owned);
        let targets_race = partial.get("warTargetsRace").and_then(Value::as_bool) == Some(true);
        if defender.as_deref().is_some_and(|d| !d.is_empty())
            && targets_race
            && self.corporate_protection(defender.as_deref().unwrap_or(""), true)?
        {
            return rejected("Corporations Go On protects that target.");
        }
        if partial.get("war").and_then(Value::as_bool) == Some(true) {
            let initiator = partial.get("initiatorSeat").and_then(Value::as_str).unwrap_or_default().to_owned();
            let cost = self.war_initiation_payment(&initiator, defender.as_deref(), targets_race)?;
            if let Some(error) = self.pay_influence(&initiator, cost)? {
                return Err(EngineError::Rejected(error));
            }
            let conflict = self.conflict_mut(id)?;
            if conflict.initiation_influence_cost.is_none() {
                conflict.initiation_influence_cost = Some(super::helpers::safe_integer(cost, "initiationInfluenceCost")?);
            }
        }
        const KEEP: [&str; 10] = [
            "id", "status", "faceDown", "declarationOrder", "declaredTurn", "initiatedTurn", "initiatedPhase",
            "commitments", "initiationInfluenceCost", "targetPending",
        ];
        let Value::Object(mut merged) = serde_json::to_value(self.conflict(id)?)
            .map_err(|_| EngineError::Invariant("a conflict to merge"))?
        else {
            return Err(EngineError::Invariant("a conflict to merge"));
        };
        for (key, value) in partial {
            if !KEEP.contains(&key.as_str()) {
                merged.insert(key.clone(), value.clone());
            }
        }
        let conflict: ConflictState = literal(Value::Object(merged))?;
        *self.conflict_mut(id)? = conflict;
        self.complete_named_target(id)?;
        Ok(id.to_owned())
    }

    // ts: Engine.conflictRoundView
    /// Bug 12 view (plan section 4): computed per seat, never stored. Card identity only once
    /// revealed or for its own initiator.
    pub(crate) fn conflict_round_view(&self, you: Option<&str>) -> EngineResult<Option<Value>> {
        if self.state.phase != PhaseName::Conflict {
            return Ok(None);
        }
        let turn = self.state.turn;
        let initiating = self.state.initiating_conflict_id.as_deref();
        let mut round: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.declared_turn == Some(turn)
                    && c.initiated_phase == Some(PhaseName::Conflict)
                    && c.status != ConflictStateStatus::Canceled
            })
            .collect();
        round.sort_by(|a, b| (a.declaration_order as f64).total_cmp(&(b.declaration_order as f64)));
        if !round.iter().any(|c| c.status == ConflictStateStatus::Declared) {
            return Ok(None);
        }
        let current_order = initiating
            .and_then(|id| round.iter().find(|c| c.id == id))
            .map_or(-1.0, |c| c.declaration_order as f64);
        let mut entries = Vec::new();
        for c in &round {
            let card = c.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id));
            let hidden = c.face_down && Some(c.initiator_seat.as_str()) != you;
            let name: Value = if hidden {
                Value::Null
            } else if let Some(card) = card {
                json!(self.def(card)?.name)
            } else if let Some(source) = c.generated_source.as_ref().filter(|s| s.public) {
                self.content.definition(&source.definition_id).map_or(Value::Null, |d| json!(d.name))
            } else if c.war {
                json!("War")
            } else {
                Value::Null
            };
            let status = if Some(c.id.as_str()) == initiating {
                "choosing"
            } else if c.status != ConflictStateStatus::Declared
                || (!c.face_down
                    && c.target_pending.is_none()
                    && initiating.is_some()
                    && (c.declaration_order as f64) < current_order)
            {
                "named"
            } else if c.face_down || initiating.is_none() {
                "declared"
            } else {
                "revealed"
            };
            let label = if c.target_pending.is_some() { None } else { self.public_conflict_target_label_for_viewer(c, you)? };
            entries.push(json!({
                "conflictId": c.id, "initiatorSeat": c.initiator_seat, "origin": c.origin, "name": name,
                "type": if hidden { Value::Null } else { json!(c.r#type) },
                "targetLabel": label, "status": status,
            }));
        }
        let index = initiating.and_then(|id| round.iter().position(|c| c.id == id));
        let mut pending_seats: Vec<String> = Vec::new();
        for c in round.iter().filter(|c| c.target_pending.is_some()) {
            if !pending_seats.contains(&c.initiator_seat) {
                pending_seats.push(c.initiator_seat.clone());
            }
        }
        Ok(Some(json!({
            "step": if initiating.is_some() { "initiate" } else { "declare" },
            "entries": entries,
            "currentIndex": index,
            "chooserSeat": self.state.pending.as_ref().map(|p| p.chooser_seat.clone()),
            "pendingSeats": pending_seats,
        })))
    }
}
