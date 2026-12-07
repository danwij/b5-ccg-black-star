//! Drakh actor conditions of activations (`requireActorDrakh`, `requireActorUnrestAbove`).

use super::{Engine, error::EngineResult, helpers::faction};
use crate::model::{ActivatedBehavior, ActivatedBehaviorTarget};

/// Shiv'kala: any Drakh faction above an unrest threshold rotates him to lower its own unrest.
pub(super) fn shivkala_unrest(ability: &ActivatedBehavior) -> bool {
    ability.require_actor_drakh == Some(true)
        && ability.require_actor_unrest_above.is_some()
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && matches!(ability.ops.as_slice(), [op] if op.op() == "adjustUnrest")
}

impl Engine {
    // ts: Engine.activationActorAllowed, its requireActorDrakh and requireActorUnrestAbove clauses
    pub(super) fn activation_actor_conditions(&self, actor: &str, ability: &ActivatedBehavior) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        Ok((ability.require_actor_drakh != Some(true) || seat.drakh)
            && ability.require_actor_unrest_above.is_none_or(|limit| seat.unrest as f64 > limit.0))
    }
}
