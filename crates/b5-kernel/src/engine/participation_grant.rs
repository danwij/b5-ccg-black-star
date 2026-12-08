//! Directed participation (ts: Engine.participationGrant): another seat's card joins a conflict on a
//! director's say, through `withParticipationGrant`, `directedJoinLegal` and `recordDirectedJoin`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{CardInstance, ConflictState, IdGeneration, SupportOrOppose};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// ts: `participationGrant.countFor`: whose participation the joined card counts as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GrantCount {
    Owner,
    Director,
}

/// ts: Engine.participationGrant, in TypeScript's field order (it is copied into `pending.resume.grant`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParticipationGrant {
    pub(crate) director: String,
    pub(crate) owner_seat: String,
    pub(crate) count_for: GrantCount,
    pub(crate) ignore_race_and_faction: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) foreign_fleet: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reversal_source: Option<IdGeneration>,
}

impl ParticipationGrant {
    pub(crate) fn new(director: &str, owner_seat: &str, count_for: GrantCount, ignore_race_and_faction: bool) -> Self {
        Self {
            director: director.to_owned(),
            owner_seat: owner_seat.to_owned(),
            count_for,
            ignore_race_and_faction,
            foreign_fleet: None,
            reversal_source: None,
        }
    }

    /// The record as it is copied into `pending.resume.grant`.
    pub(crate) fn to_json(&self) -> EngineResult<Value> {
        serde_json::to_value(self).map_err(|_| EngineError::Invariant("participationGrant: serialize"))
    }

    /// `pending.resume.grant`, absent when the participation was not directed.
    pub(crate) fn from_resume(resume: &crate::model::JsRecord<Value>) -> EngineResult<Option<Self>> {
        match resume.get("grant") {
            None | Some(Value::Null) => Ok(None),
            Some(grant) => Ok(Some(literal(grant.clone())?)),
        }
    }
}

/// ts: Engine.participationChoicePending.
fn participation_choice_flow(flow: Option<&str>) -> bool {
    matches!(
        flow,
        Some("conflict-modifier-payment" | "participation-ability" | "participation-side" | "character-ability-use")
    )
}

impl Engine {
    // ts: Engine.withParticipationGrant
    /// The participation read scope of TypeScript only memoizes; the port computes directly.
    pub(crate) fn with_participation_grant<T>(
        &mut self,
        grant: Option<ParticipationGrant>,
        run: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let prior = self.context.participation_grant.replace(grant.clone());
        let prior_pending = self.state.pending.clone();
        let outcome = run(self);
        let fresh = self.state.pending.is_some() && self.state.pending != prior_pending;
        if let Some(pending) = self.state.pending.as_mut().filter(|pending| fresh && participation_choice_flow(pending.flow())) {
            match &grant {
                Some(grant) => {
                    pending.resume.insert("grant".to_owned(), grant.to_json()?)
                        .map_err(|_| EngineError::Invariant("withParticipationGrant: resume key"))?;
                }
                // `resume.grant = undefined` drops out of the serialized state.
                None => {
                    pending.resume.remove("grant");
                }
            }
        }
        self.context.participation_grant.replace(prior);
        outcome
    }

    /// ts: `this.participationGrant`.
    pub(crate) fn participation_grant(&self) -> Option<ParticipationGrant> {
        self.context.participation_grant.borrow().clone()
    }

    // ts: Engine.participationAdmissionSeat
    pub(crate) fn participation_admission_seat(&self, card: &CardInstance) -> EngineResult<String> {
        if let Some(grant) = self.participation_grant()
            && grant.count_for == GrantCount::Director
            && grant.foreign_fleet != Some(true)
        {
            return Ok(grant.director);
        }
        Ok(self.character_action_seat(card)?.to_owned())
    }

    /// `participationGrant?.ignoreRaceAndFaction`.
    pub(crate) fn grant_ignores_race(&self) -> bool {
        self.context.participation_grant.borrow().as_ref().is_some_and(|grant| grant.ignore_race_and_faction)
    }

    // ts: Engine.directedJoinLegal
    pub(crate) fn directed_join_legal(
        &self,
        actor: &str,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        count_for: GrantCount,
        ignore_race_and_faction: bool,
    ) -> EngineResult<bool> {
        if role == SupportOrOppose::Oppose && conflict.multi_side {
            return Ok(false);
        }
        let grant = ParticipationGrant::new(actor, &card.controller_seat, count_for, ignore_race_and_faction);
        // `withParticipationGrant` around a read: no prompt can open, so only the grant is scoped.
        let prior = self.context.participation_grant.replace(Some(grant));
        let legal = self.can_participate(card, conflict, role, actor);
        self.context.participation_grant.replace(prior);
        legal
    }

    // ts: Engine.recordDirectedJoin
    pub(crate) fn record_directed_join(&mut self, actor: &str, card_id: &str, conflict_id: &str) -> EngineResult<()> {
        let Some(reversal) = self.participation_grant().and_then(|grant| grant.reversal_source) else {
            return Ok(());
        };
        if self.state.instances.get(&reversal.id).is_none_or(|source| source.entry_generation != reversal.generation) {
            return Err(EngineError::Rejected("That participation event changed.".to_owned()));
        }
        let card = self.instance(card_id)?.clone();
        let latest = self.latest_card_action(&card.id, card.entry_generation).map(|action| action.id.clone());
        let change_id = format!("directed-{}", self.state.next_serial);
        self.state.next_serial += 1;
        if let Some(added) = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == conflict_id)
            .and_then(|conflict| {
                conflict.commitments.iter_mut().find(|entry| entry.instance_id == card.id && entry.card_action_id == latest)
            })
        {
            added.participation_change_id = Some(change_id.clone());
        }
        let start = self.state.operations.len();
        let prior = std::mem::replace(&mut self.context.recording_event_effects, true);
        let turn = self.state.turn;
        let recorded = self
            .record_benefit(json!({
                "kind": "forcedRotation", "seatId": card.controller_seat, "amount": 1, "targetInstanceId": card.id,
                "targetEntryGeneration": card.entry_generation, "effectSequence": card.rotation_sequence, "effectTurn": turn,
            }))
            .and_then(|()| {
                self.record_benefit(json!({
                    "kind": "participationWithdrawal", "seatId": actor, "amount": 0, "addedParticipationId": change_id,
                    "targetInstanceId": card.id, "targetEntryGeneration": card.entry_generation, "effectTurn": turn,
                }))
            });
        self.context.recording_event_effects = prior;
        recorded?;
        // Chained choices finish after the event play was already recorded.
        if !prior {
            let ids: Vec<String> = self.state.operations.iter().skip(start).map(|operation| operation.id.clone()).collect();
            if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| {
                play.source_instance_id.as_deref() == Some(reversal.id.as_str()) && play.turn == Some(turn) && !play.reversed
            }) {
                play.operation_ids.extend(ids);
            }
        }
        Ok(())
    }
}
