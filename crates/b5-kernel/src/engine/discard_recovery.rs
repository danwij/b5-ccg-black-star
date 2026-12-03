//! The top-discard recovery printed on You Have No Power Here.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    CardInstance, DiscardRecoveryAction, DiscardRecoveryActionKind, DiscardRecoveryActionSelection,
    PremonitionReplaysResumeStackType, ZoneName,
};
use serde_json::{Value, json};

const RECOVERY_ACTION: &str = "recovery:recover";

pub(super) fn self_discard_recovery(behavior_id: &str, action: &DiscardRecoveryAction) -> bool {
    behavior_id == "event.you-have-no-power-here"
        && action.id == "recover"
        && action.kind == DiscardRecoveryActionKind::Recover
        && action.selection.unwrap_or(DiscardRecoveryActionSelection::Top)
            == DiscardRecoveryActionSelection::Top
        && action.from_discard == Some(true)
        && action.lose_influence.is_some_and(|cost| cost.0 == 2.0)
        && action.types.is_none()
        && action.names.is_none()
        && action.filter.is_none()
        && action.rotate != Some(true)
        && action.rotate_ambassador != Some(true)
        && action.influence.is_none()
        && action.printed_military.is_none()
        && action.discard_hand.is_none()
        && action.purge.is_none()
}

impl Engine {
    fn self_discard_recovery_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if card.owner_seat != actor
            || card.zone != ZoneName::Discard
            || self.action_banned(card, RECOVERY_ACTION)?
            || faction(&self.state, actor)?.influence_rating < 5
            || self.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(actor))
                .is_some_and(|tail| !tail.is_empty())
        {
            return Ok(false);
        }
        Ok(self.checked_discard_pile(actor, &[])?.first() == Some(&card.id))
    }

    pub(super) fn self_discard_recovery_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat != actor || card.zone != ZoneName::Discard {
                continue;
            }
            if let Some(behavior) = self.behavior(card)?
                && let Some(action) = behavior.discard_recovery_actions.iter().flatten()
                    .find(|action| self_discard_recovery(&behavior.id, action))
                && self.self_discard_recovery_legal(actor, card)?
            {
                options.push(json!({
                    "id": format!("recovery:{}:{}", card.id, action.id),
                    "label": format!("{}: {}", self.def(card)?.name, action.label),
                }));
            }
        }
        Ok(options)
    }

    pub(super) fn begin_self_discard_recovery(
        &mut self,
        actor: &str,
        recovery: &str,
    ) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That recovery action is unavailable.".to_owned());
        let mut parts = recovery.split(':');
        let id = parts.next().ok_or_else(unavailable)?;
        let action_id = parts.next().ok_or_else(unavailable)?;
        let card = self.state.instances.get(id).ok_or_else(unavailable)?;
        let behavior = self.behavior(card)?.ok_or_else(unavailable)?;
        let action = behavior.discard_recovery_actions.iter().flatten()
            .find(|action| action.id == action_id).ok_or_else(unavailable)?;
        if !self_discard_recovery(&behavior.id, action) {
            return Err(EngineError::Unsupported("recoveryActionLegal"));
        }
        if !self.self_discard_recovery_legal(actor, card)? {
            return Err(unavailable());
        }
        let generation = card.entry_generation;
        let owner = card.owner_seat.clone();
        let name = self.def(card)?.name.clone();
        let resume = literal(json!({
            "flow": "discard-recovery-payment", "sourceId": id, "sourceGeneration": generation,
            "actionId": action_id, "plan": {
                "ownerSeat": owner, "instanceId": id, "definitionId": card.definition_id,
                "generation": generation, "query": {"selection": "top"},
            },
        }))?;
        // The reference allocates a zero-answer decision and resolves it inline.
        self.choice(json!({
            "questionSourceId": id, "chooserSeat": actor, "kind": "list",
            "optional": false, "visibility": "public", "prompt": "Recovery",
            "publicPrompt": "Recovery", "options": [], "min": 0, "max": 0,
        }), resume)?;
        self.lose_rating(actor, 2.0, 3.0)?;
        self.begin_card_action(id, RECOVERY_ACTION)?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        self.log("public", &format!("{} retrieves {name} from discard.", self.name(actor)), None)?;
        self.state.pending_discard_retrieval = Some(literal(json!({
            "cardId": id, "seatId": actor, "generation": generation, "ownerSeat": owner,
        }))?);
        self.open_discard_retrieve_responses()
    }
}
