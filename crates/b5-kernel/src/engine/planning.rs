//! What the engine offers a turn planner (`b5-player`): the limits on a simulated engine and the
//! forecast steps that have no command of their own.

use super::{Engine, error::EngineError};
use crate::model::{CardInstance, ConflictState, ConflictStateStatus};
use serde::Serialize;
use serde_json::{Value, json};

/// What TypeScript's `fork` patches onto a simulated engine.
#[derive(Debug, Clone, PartialEq)]
pub struct Sandbox {
    /// The planning seat. Other seats show no hand, and their menus offer only a pass.
    pub viewer: String,
    /// The planning seat's own menu is limited to passing and joining conflicts.
    pub participation_only: bool,
    /// The sponsors the viewer's cards entered through.
    pub sponsorships: Vec<Sponsorship>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sponsorship {
    pub card_ref: String,
    pub sponsor_ref: String,
    pub influence_cost: f64,
}

impl Engine {
    /// The planning view of this state without its pending choice, derived from `projected` (this
    /// state's planning view) when the choice shows only in its `pending` field. The choice also
    /// reaches the view through a hand inspection (which cards are inspected) and `resume.cards` (the
    /// order of inspected table cards): then `None`, and the caller projects again.
    pub fn quiet_planning_view(&self, projected: &Value) -> Option<Value> {
        if let Some(pending) = &self.state.pending
            && (pending.resume.get("flow").and_then(Value::as_str) == Some("hand-inspection")
                || pending.resume.get("cards").is_some_and(|cards| cards.as_array().is_none_or(|cards| !cards.is_empty())))
        {
            return None;
        }
        let mut quiet = projected.clone();
        if let Some(fields) = quiet.as_object_mut() {
            fields.insert("pending".into(), Value::Null);
        }
        Some(quiet)
    }

    /// The forecast's resolution setup, and the conflicts in resolution order.
    pub fn forecast_resolution_start(&mut self) -> Result<Vec<String>, EngineError> {
        self.apply_intervention_policies()?;
        self.reconcile_resolution_psi_departure()?;
        self.resolution_order()
    }

    /// A conflict the planner initiated, with several sides read as its own against the strongest rival.
    /// Multilateral outcomes score by their own rules and stay unknown.
    pub fn own_conflict_strength(&self, conflict: &ConflictState) -> Result<Option<Value>, EngineError> {
        if !conflict.multi_side {
            return self.public_conflict_strength(conflict);
        }
        let rule = super::content::get_behavior(Some(&conflict.behavior_id))?;
        if self.conflict_estimate_blocked(conflict)
            || rule.as_ref().and_then(|b| b.conflict.as_ref()).is_none_or(|rule| rule.multilateral_outcome.is_some())
        {
            return Ok(None);
        }
        let (mut support, mut opposition) = (0.0_f64, 0.0_f64);
        for (seat, total) in self.live_multi_side_totals(conflict)? {
            if seat == conflict.initiator_seat {
                support = total;
            } else {
                opposition = opposition.max(total);
            }
        }
        Ok(Some(json!({"support": support, "opposition": opposition, "requiredMargin": 1.0})))
    }

    /// `offerFleetResolutionSupport`, `promptResolutionCharacterOpposition`, `promptIncomeVeto`.
    pub fn forecast_offers(&mut self, id: &str) -> Result<bool, EngineError> {
        if self.offer_fleet_resolution_support(id)?
            || self.prompt_resolution_character_opposition(id)?
        {
            return Ok(true);
        }
        self.prompt_income_veto(id)
    }

    pub fn forecast_resolved(&mut self, id: &str) -> Result<(), EngineError> {
        self.conflict_mut(id)?.status = ConflictStateStatus::Resolved;
        self.apply_scheduled_conflict_marks(id)?;
        self.cleanup_conflict(id)
    }

    pub fn forecast_support_strength(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> Result<f64, EngineError> {
        self.eligible_public_participation_strength(
            card,
            conflict,
            super::helpers::literal(json!("support"))?,
        )
    }

    /// The observed turn position on a reconstructed state.
    pub fn planning_start(&mut self, view: &Value, recipient: &str) -> Result<(), EngineError> {
        self.context.planning_actor = Some(recipient.to_owned());
        let field = |key: &str| view.get(key).cloned().unwrap_or(Value::Null);
        self.state.turn = view.get("turn").and_then(Value::as_i64).unwrap_or(self.state.turn);
        self.state.phase = super::helpers::literal(field("phase"))?;
        self.state.substep = field("substep").as_str().unwrap_or_default().to_owned();
        self.state.initiative = super::helpers::literal(field("initiative"))?;
        self.state.status = super::helpers::literal(json!("playing"))?;
        let cursor = self.turn_order().iter().position(|seat| seat == recipient);
        self.state.cursor = cursor.and_then(|at| i64::try_from(at).ok()).unwrap_or(-1);
        self.state.active_seat = Some(recipient.to_owned());
        Ok(())
    }
}
