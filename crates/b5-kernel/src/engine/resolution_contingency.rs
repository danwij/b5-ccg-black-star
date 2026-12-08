//! Contingencies on a conflict card that answer its resolution: the four `resolutionOutcome` cards
//! (Further Gains, Parlay Gains, Peace Dividend, Power in Consensus) and Shady Dealings.
use super::{
    Engine,
    conflict_rewards::operation_kind,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{
    CardInstance, CardType, CommitmentRole, ConflictState, ConflictStateStatus,
    ContingencyBehaviorResolutionOutcome as Outcome, ContingencyTrigger, ContinuityCardPolicy,
    EnhancementOrContingencyOrAftermath, OperationRecord, OperationRecordZoneChange, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    // ts: Engine.resolutionParticipantCharacters, with a source
    fn resolution_enhancement_hosts(
        &self, conflict: &ConflictState, source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut cards: Vec<&CardInstance> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let card = self.instance(&entry.instance_id)?;
            if !cards.iter().any(|seen| seen.id == card.id)
                && self.def(card)?.primary_type == CardType::Character
                && self.enhancement_attachment_legal(source, card)?
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.resolutionContingencyEligible
    pub(super) fn resolution_contingency_eligible(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let Some((rule, outcome)) = behavior.as_ref().and_then(|b| b.contingency.as_ref())
            .and_then(|rule| Some((rule, rule.resolution_outcome?)))
        else {
            return Ok(false);
        };
        let Some(conflict) = self.current_resolving()? else { return Ok(false) };
        if !card.face_down || !self.in_play(card) || self.host_text_blanked(card)?
            || conflict.status != ConflictStateStatus::Resolved
            || conflict.card_instance_id != card.attached_to
            || card.conflict_contingency_id.as_ref().is_some_and(|id| *id != conflict.id)
            || conflict.initiator_seat != card.controller_seat
            || rule.require_opposable_conflict == Some(true) && conflict.multi_side
        {
            return Ok(false);
        }
        Ok(match outcome {
            Outcome::MarginInfluence => conflict.won == Some(true) && Self::conflict_outcome_margin(conflict) >= 10,
            Outcome::ParticipantEnhancement => {
                conflict.won == Some(true) && !self.resolution_enhancement_hosts(conflict, card)?.is_empty()
            }
            Outcome::PeaceBabylon => conflict.attack_occurred != Some(true),
            Outcome::ConsensusInfluence => {
                self.resolution_participant_entries(conflict).into_iter()
                    .filter(|entry| entry.role == CommitmentRole::Support)
                    .map(|entry| entry.seat_id.as_str())
                    .collect::<std::collections::HashSet<_>>().len() >= 3
            }
        })
    }

    // ts: Engine.contingencyMatchesTrigger, for Shady Dealings at `hostConflictResolved`
    pub(super) fn shady_dealings_eligible(&self, card: &CardInstance) -> EngineResult<bool> {
        let Some(conflict) = self.current_resolving()? else { return Ok(false) };
        Ok(card.attached_to == conflict.card_instance_id && self.in_play(card) && card.face_down
            && !self.host_text_blanked(card)? && self.continuity_shady_eligible(card, conflict)?
            && !self.continuity_promotion_targets(&card.controller_seat, conflict)?.is_empty())
    }

    // ts: Engine.continuityShadyEligible
    pub(super) fn continuity_shady_eligible(&self, source: &CardInstance, conflict: &ConflictState) -> EngineResult<bool> {
        for operation in &self.state.operations {
            if operation.conflict_id.as_ref() == Some(&conflict.id) && !operation.reversed && operation.amount > 0
                && self.harmed_seat(operation) != Some(source.controller_seat.as_str())
                && harmful(operation)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn harmed_seat<'a>(&'a self, operation: &'a OperationRecord) -> Option<&'a str> {
        let Some(target) = operation.target_instance_id.as_deref().filter(|id| !id.is_empty()) else {
            return Some(&operation.seat_id);
        };
        operation.prior_controller.as_deref()
            .or_else(|| operation.discarded_enhancement.as_ref().and_then(|card| card.controller_seat.as_deref()))
            .or_else(|| self.state.instances.get(target).map(|card| card.controller_seat.as_str()))
    }

    // ts: Engine.continuityPromotionTargets
    pub(super) fn continuity_promotion_targets(&self, actor: &str, conflict: &ConflictState) -> EngineResult<Vec<&CardInstance>> {
        let mut cards: Vec<&CardInstance> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            let card = self.instance(&entry.instance_id)?;
            if !cards.iter().any(|seen| seen.id == card.id)
                && card.controller_seat == actor && card.zone == ZoneName::Support && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
                && (!self.promotion_restriction(card)? || self.promotion_permission(card)?)
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: the reveal of Engine.resolveResponse, for a resolution outcome or Shady Dealings
    /// False when the card is neither, so another reveal applies.
    pub(super) fn reveal_outcome_contingency(
        &mut self, actor: &str, id: &str, pending: &PendingChoice, trigger: ContingencyTrigger,
    ) -> EngineResult<bool> {
        let Some(card) = self.state.instances.get(id) else { return Ok(false) };
        let Some(rule) = self.behavior(card)?.and_then(|b| b.contingency.clone()) else { return Ok(false) };
        let shady = rule.continuity_policy == Some(ContinuityCardPolicy::Shady);
        if !shady && rule.resolution_outcome.is_none() {
            return Ok(false);
        }
        if card.controller_seat != actor
            || pending.resume.get("entries").is_some_and(|entries| {
                entries.get(id).and_then(Value::as_i64) != Some(card.entry_generation)
            })
        {
            return Err(rejected("That contingency cannot be revealed."));
        }
        if !self.matches_board_trigger(card, trigger)? {
            return Err(rejected("That contingency cannot be revealed now."));
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return Err(rejected("That contingency already answered this occurrence."));
        }
        let definition_id = card.definition_id.clone();
        let host = card.attached_to.clone();
        self.state.revealed_this_trigger.push(definition_id);
        if let Some(outcome) = rule.resolution_outcome {
            self.reveal_resolution_contingency(actor, id, outcome)?;
            return Ok(true);
        }
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        self.move_zone(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        let targets: Vec<String> = host.into_iter().collect();
        self.apply_ops(actor, id, &rule.ops, &targets)?;
        if self.pending_flow() == Some("continuity-card") {
            return Ok(true);
        }
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        self.prompt_board_response(trigger)?;
        Ok(true)
    }

    // ts: Engine.revealResolutionContingency
    fn reveal_resolution_contingency(&mut self, actor: &str, id: &str, outcome: Outcome) -> EngineResult<()> {
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        if outcome == Outcome::ParticipantEnhancement {
            let source = self.instance(id)?;
            let conflict = self.current_resolving()?
                .ok_or(EngineError::Invariant("revealResolutionContingency: no resolving conflict"))?;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.resolution_enhancement_hosts(conflict, source)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let resume = literal(json!({
                "flow": "parlay-participant", "sourceId": id, "generation": source.entry_generation,
                "conflictId": conflict.id, "entries": entries,
            }))?;
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": "Choose a participant character for Parlay Gains.",
                "publicPrompt": format!("{} is choosing a participant.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        self.remove_instance(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        if outcome == Outcome::PeaceBabylon {
            let gain = literal(json!({"op": "gainBabylonInfluence", "amount": 2}))?;
            self.apply_ops(actor, id, &[gain], &[])?;
        } else {
            let start = self.state.operations.len();
            self.gain_under_policies(actor, 1.0, None, None)?;
            for operation in self.state.operations.iter_mut().skip(start) {
                if operation_kind(operation)? == "gainInfluence" {
                    operation.source_instance_id = Some(id.to_owned());
                }
            }
        }
        self.prompt_board_response(ContingencyTrigger::HostConflictResolved)
    }

    // ts: Engine.resolveOptionNative, flow "parlay-participant"
    pub(super) fn finish_parlay_participant(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || rejected("That participant entry changed.");
        let source = resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|source| resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation))
            .ok_or_else(changed)?;
        let target = self.state.instances.get(option)
            .filter(|target| resume.get("entries").and_then(|entries| entries.get(option))
                .and_then(Value::as_i64) == Some(target.entry_generation))
            .ok_or_else(changed)?;
        let conflict = self.current_resolving()?
            .filter(|conflict| resume.get("conflictId").and_then(Value::as_str) == Some(conflict.id.as_str()))
            .ok_or_else(changed)?;
        if !self.resolution_enhancement_hosts(conflict, source)?.iter().any(|card| card.id == target.id) {
            return Err(changed());
        }
        let id = source.id.clone();
        let summary = format!("{} enhances {}.", self.def(source)?.name, self.def(target)?.name);
        let source = self.instance_mut(&id)?;
        source.converted_card_type = Some(EnhancementOrContingencyOrAftermath::Enhancement);
        source.converted_subtypes = Some(vec!["Character".to_owned()]);
        source.attached_to = Some(option.to_owned());
        self.agenda_round_reveal(&id, actor)?;
        self.instance_mut(&id)?.face_down = false;
        self.log("public", &summary, None)?;
        self.prompt_board_response(ContingencyTrigger::HostConflictResolved)
    }

    // ts: Engine.applyContinuityCard, shady
    pub(super) fn continuity_shady(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let none = || rejected("No eligible participant can be promoted.");
        let conflict = self.current_resolving()?.ok_or_else(none)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in self.continuity_promotion_targets(actor, conflict)? {
            options.push(json!({"id": card.id, "label": format!("Promote {}", self.def(card)?.name)}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        if options.is_empty() {
            return Err(none());
        }
        let data = literal(json!({"entries": entries, "conflictId": conflict.id}))?;
        self.continuity_prompt_with(actor, source_id, "shady-promote", options, data, false)
    }

    // ts: Engine.finishContinuityCard, shady-promote
    pub(super) fn finish_shady_promotion(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|source| resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn))
            .ok_or_else(|| rejected("That effect entry expired."))?;
        let ineligible = || rejected("Choose a current eligible participant.");
        let conflict = self.state.conflicts.iter()
            .find(|conflict| resume.get("conflictId").and_then(Value::as_str) == Some(conflict.id.as_str()))
            .ok_or_else(ineligible)?;
        if !self.state.instances.get(option).is_some_and(|card| {
            resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                == Some(card.entry_generation)
        }) {
            return Err(rejected("That selected entry changed."));
        }
        if !self.continuity_promotion_targets(actor, conflict)?.iter().any(|card| card.id == option) {
            return Err(ineligible());
        }
        let source_id = source.id.clone();
        let promote = literal(json!({"op": "promoteReversibly"}))?;
        self.apply_ops(actor, &source_id, &[promote], &[option.to_owned()])?;
        self.prompt_board_response(ContingencyTrigger::HostConflictResolved)
    }
}

/// The losses Shady Dealings answers.
fn harmful(operation: &OperationRecord) -> EngineResult<bool> {
    Ok(match operation_kind(operation)?.as_str() {
        "loseInfluence" | "damage" => true,
        "neutralizationState" => operation.neutralization_after == Some(true),
        "rowTransition" => operation.row_receipt.as_ref()
            .is_some_and(|row| row.before == ZoneName::InnerCircle && row.after == ZoneName::Support),
        "eventZoneChange" => operation.zone_change == Some(OperationRecordZoneChange::Discard)
            && matches!(operation.zone_before, Some(ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda)),
        _ => false,
    })
}
