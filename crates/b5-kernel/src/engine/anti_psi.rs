//! Anti-Psi Training's action: rotate a character to apply +2 opposition to the psi conflict the
//! event targeted, without participating (`antiPsiPlays`, `antiPsiOptions`, `beginAntiPsi`,
//! `finishAntiPsi`).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
    sponsor_sources::RotationPurpose,
};
use crate::model::{ConflictStateStatus, PendingChoice};
use serde_json::json;

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    // ts: Engine.antiPsiPlays
    /// The ids and target conflicts of this turn's live Anti-Psi Training plays.
    fn anti_psi_plays(&self) -> EngineResult<Vec<(String, String)>> {
        let mut plays = Vec::new();
        for play in &self.state.event_plays {
            if play.turn != Some(self.state.turn) || play.reversed {
                continue;
            }
            let (Some(conflict_id), Some(source_id)) = (play.target_conflict_id.as_deref(), play.source_instance_id.as_deref())
            else {
                continue;
            };
            let Some(source) = self.state.instances.get(source_id) else { continue };
            let training = self.behavior(source)?.is_some_and(|b| b.event.as_ref().is_some_and(|e| e.anti_psi_training == Some(true)));
            let live = self.state.conflicts.iter().any(|conflict| {
                conflict.id == conflict_id
                    && conflict.status == ConflictStateStatus::Initiated
                    && conflict.r#type == "psi"
                    && !conflict.multi_side
            });
            if training && live {
                plays.push((play.id.clone(), conflict_id.to_owned()));
            }
        }
        Ok(plays)
    }

    // ts: Engine.antiPsiOptions
    pub(crate) fn anti_psi_options(&self, actor: &str) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        if self.state.phase != crate::model::PhaseName::Action || self.state.substep == "mercenary" {
            return Ok(options);
        }
        let plays = self.anti_psi_plays()?;
        if plays.is_empty() {
            return Ok(options);
        }
        for card in controlled(&self.state.instances, actor) {
            if !self.search_cost_character_ready(actor, card)?
                || !self.can_rotate_card(card, actor, RotationPurpose::Effect)?
            {
                continue;
            }
            for (play_id, conflict_id) in &plays {
                if self.action_banned(card, &format!("anti-psi:{play_id}"))? {
                    continue;
                }
                let conflict = self.state.conflicts.iter().find(|c| &c.id == conflict_id)
                    .ok_or(EngineError::Invariant("antiPsiOptions: the conflict"))?;
                let label = format!(
                    "Rotate {}: +2 opposition to {}",
                    self.def(card)?.name,
                    self.conflict_title(conflict, actor)?
                );
                options.push((format!("psi:{}:{conflict_id}:{play_id}", card.id), label));
            }
        }
        Ok(options)
    }

    // ts: Engine.beginAntiPsi
    pub(crate) fn begin_anti_psi(&mut self, actor: &str) -> EngineResult<()> {
        let options = self.anti_psi_options(actor)?;
        if options.is_empty() {
            return Err(rejected("No character can apply Anti-Psi Training."));
        }
        let options: Vec<_> = options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Rotate a character to apply +2 opposition. The character does not become a participant.",
            "publicPrompt": format!("{} is using Anti-Psi Training.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "anti-psi"}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishAntiPsi
    pub(crate) fn finish_anti_psi(&mut self, actor: &str, _pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let parts: Vec<&str> = option.split(':').collect();
        let [kind, character_id, conflict_id, play_id] = [0, 1, 2, 3].map(|i| parts.get(i).copied().unwrap_or_default());
        let play = self.anti_psi_plays()?.into_iter().find(|(id, _)| id == play_id);
        if kind != "psi"
            || !self.state.instances.contains_key(character_id)
            || play.is_none_or(|(_, target)| target != conflict_id)
            || !self.state.conflicts.iter().any(|c| c.id == conflict_id)
            || !self.anti_psi_options(actor)?.iter().any(|(id, _)| id == option)
        {
            return Err(rejected("That Anti-Psi rotation is no longer legal."));
        }
        self.rotate_by_controller(character_id, actor, RotationPurpose::Effect)?;
        let action = self.begin_card_action(character_id, &format!("anti-psi:{play_id}"))?;
        let previous = self.context.current_source_action_id.replace(action);
        let before = self.state.operations.len();
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let op = literal(json!({"op": "conflictStrength", "role": "oppose", "amount": 2}))?;
        let applied = self.apply_ops(actor, character_id, &[op], &[conflict_id.to_owned()]);
        self.context.recording_event_effects = recording;
        self.context.current_source_action_id = previous;
        applied?;
        let ids: Vec<String> = self.state.operations.iter().skip(before).map(|operation| operation.id.clone()).collect();
        if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.id == play_id) {
            play.operation_ids.extend(ids);
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
