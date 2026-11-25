//! From the reveal into the Action Round (gameplay spine, milestone 1): `completeVerdictReveal`,
//! the action-start payments and the action prompt. Card-specific prompts on the way are guarded
//! as in `declarations.rs`: nothing happens unless a card that could prompt is present, and such
//! a card is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{
    ConflictStateStatus, EnhancementBehaviorConflictControl, PhaseName,
};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

impl Engine {
    /// Whether any in-play card's behavior satisfies `test`.
    fn any_in_play_behavior(
        &self,
        test: impl Fn(&crate::model::Behavior) -> bool,
    ) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source) && self.behavior(source)?.is_some_and(|behavior| test(&behavior)) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.completeVerdictReveal
    pub(crate) fn complete_verdict_reveal(&mut self) -> EngineResult<()> {
        if self.prompt_settlement_partner()? {
            return unsupported("completeVerdictReveal: a settlement partner");
        }
        // promptVerdictTension: only a conflict initiated this turn without its tension offer.
        let turn = self.state.turn;
        if self.state.conflicts.iter().any(|conflict| {
            conflict.status == ConflictStateStatus::Initiated
                && conflict.initiated_turn == Some(turn)
                && conflict.verdict_tension_offered != Some(true)
        }) {
            return unsupported("promptVerdictTension");
        }
        self.state.verdict_reveal_pending = None;
        // continueMuddyExchanges: needs a Muddy the Waters enhancement in play.
        if self.any_in_play_behavior(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|enhancement| enhancement.muddy_waters == Some(true))
        })? {
            return unsupported("continueMuddyExchanges");
        }
        self.state.action_first_seat = None;
        self.state.phase = PhaseName::Action;
        "actions".clone_into(&mut self.state.substep);
        self.state.pass_marks = Vec::new();
        self.state.cursor = 0;
        if self.state.skip_action_round_until_turn == Some(turn) {
            return unsupported("completeVerdictReveal: Impasse skips the Action round");
        }
        self.prompt_action_start_payments()
    }

    // ts: Engine.promptActionStartPayments
    fn prompt_action_start_payments(&mut self) -> EngineResult<()> {
        // promptCallingShots, then the unrest-upkeep and host action-start payments.
        if self.any_in_play_behavior(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|enhancement| enhancement.calling_shots == Some(true))
                || behavior.aftermath.as_ref().is_some_and(|aftermath| {
                    aftermath.unrest_upkeep == Some(true)
                        || aftermath.host_action_start_payment.is_some()
                })
        })? {
            return unsupported("promptActionStartPayments");
        }
        self.prompt_action(false)
    }

    // ts: Engine.promptAction
    pub(crate) fn prompt_action(&mut self, mercenary: bool) -> EngineResult<()> {
        if mercenary {
            return unsupported("promptAction: a mercenary action");
        }
        // reconcileDefenseTreaties: needs a converted treaty enhancement in play.
        if self.any_in_play_behavior(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| {
                enhancement.conflict_control == Some(EnhancementBehaviorConflictControl::Treaty)
            })
        })? {
            return unsupported("reconcileDefenseTreaties");
        }
        // bindFavorObligations: needs an unbound obligation.
        if self.state.favor_obligations.iter().flatten().any(|grant| {
            !crate::model::js::truthy_str(grant.conflict_id.as_deref())
        }) {
            return unsupported("bindFavorObligations");
        }
        self.state.ongoing_consents = None;
        self.state.media_permissions = None;
        self.state.vorlon_dream_payment = None;
        let seats = self.turn_order();
        if seats.is_empty() {
            return unsupported("finishMatchNoPlayers");
        }
        if self.state.immediate_action_burst.is_none()
            && !self.state.pass_marks.is_empty()
            && seats.iter().all(|seat| self.state.pass_marks.contains(seat))
        {
            return unsupported("endAction");
        }
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let seat_id = seats
            .get(cursor % seats.len())
            .cloned()
            .ok_or(EngineError::Invariant("promptAction: no seat"))?;
        self.state.action_opportunity_seat = Some(seat_id.clone());
        self.state.active_seat = Some(seat_id.clone());
        // actionDutySources marks the duty offered.
        if self.any_in_play_behavior(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|enhancement| enhancement.action_influence_duty_cost.is_some())
        })? {
            return unsupported("actionDutySources");
        }
        self.offer_action(&seat_id)
    }
}
