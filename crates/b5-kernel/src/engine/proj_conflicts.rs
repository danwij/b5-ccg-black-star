//! Seat projection: a conflict's public strength and Drakh presentation.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
};
use crate::model::{CardInstance, ConflictState, ZoneName, js};
use serde_json::{Map, Value, json, to_value};

impl Engine {
    // ts: Engine.publicConflictStrength
    pub fn public_conflict_strength(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<Option<Value>> {
        if self.conflict_estimate_blocked(conflict) || conflict.multi_side {
            return Ok(None);
        }
        let (support, opposition) = self.conflict_strength(conflict)?;
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let rule = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref());
        let opposition_by_seat = self.opposition_providers(conflict)?;
        let mut opposition_power_seats = Vec::new();
        for card in self.state.instances.values() {
            if !matches!(card.zone, ZoneName::Agenda) || card.face_down {
                continue;
            }
            let has_power = self.behavior(card)?.is_some_and(|behavior| {
                behavior
                    .agenda
                    .as_ref()
                    .and_then(|agenda| agenda.opposition_loss_permanent_power)
                    == Some(true)
            });
            if has_power && !self.host_text_blanked(card)? {
                opposition_power_seats.push(card.controller_seat.clone());
            }
        }
        let required_margin = self.public_required_margin(conflict)?;
        let bonus_margin = rule
            .and_then(|rule| rule.win_margin_ops.as_ref())
            .map(|ops| ops.at_least.0)
            .or_else(|| {
                rule.and_then(|rule| rule.bonus_gain_influence_if_won_by.as_ref())
                    .map(|value| value.0)
            })
            .or_else(|| {
                rule.and_then(|rule| rule.discard_conflict_target_if_won_by.as_ref())
                    .map(|value| value.0)
            })
            .or_else(|| {
                (rule.and_then(|rule| rule.limited_strike) == Some(true)
                    || rule.and_then(|rule| rule.gunboat_diplomacy) == Some(true))
                .then_some(10.0)
            });
        let mut strength = Map::new();
        strength.insert("basis".to_owned(), json!("current-phase"));
        strength.insert("support".to_owned(), json!(support));
        strength.insert("opposition".to_owned(), json!(opposition));
        strength.insert(
            "oppositionBySeat".to_owned(),
            to_value(&opposition_by_seat)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?,
        );
        strength.insert("oppositionPowerSeats".to_owned(), json!(opposition_power_seats));
        strength.insert("requiredMargin".to_owned(), json!(required_margin));
        if let Some(bonus) = bonus_margin {
            strength.insert("bonusMargin".to_owned(), json!(bonus));
        }
        // Bonuses that count only while the conflict resolves (Euphrates Treaty, R2:p38:e10) show beside the current numbers.
        if self.state.resolving_conflict_id.as_deref() != Some(conflict.id.as_str()) {
            let mut preview = Self::new(self.state.clone(), self.content.clone());
            preview.state.phase = crate::model::PhaseName::Resolution;
            preview.state.resolving_conflict_id = Some(conflict.id.clone());
            let resolving = preview.conflict_strength(preview.conflict(&conflict.id)?)?;
            if resolving != (support, opposition) {
                strength.insert("resolutionSupport".to_owned(), json!(resolving.0));
                strength.insert("resolutionOpposition".to_owned(), json!(resolving.1));
            }
        }
        Ok(Some(Value::Object(strength)))
    }

    // ts: Engine.publicRequiredMargin
    pub(crate) fn public_required_margin(&self, conflict: &ConflictState) -> EngineResult<f64> {
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let rule = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref());
        if rule
            .and_then(|rule| rule.lose_babylon_influence_per_win_margin.as_ref())
            .is_some_and(|value| js::truthy_number(value.0))
        {
            return Ok(1.0);
        }
        let reward_margin = conflict.reward_margin.map_or(1.0, |margin| margin as f64);
        let discard = rule
            .and_then(|rule| rule.discard_conflict_target_if_won_by.as_ref())
            .map_or(0.0, |value| value.0);
        Ok(js::max_of([1.0, reward_margin, discard]))
    }

    // ts: Engine.liveConflictCardTarget
    pub(crate) fn live_conflict_card_target(&self, conflict: &ConflictState) -> Option<&CardInstance> {
        let target = conflict
            .target_card_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id))?;
        (self.in_play(target)
            && conflict
                .target_card_generation
                .is_none_or(|generation| generation == target.entry_generation))
        .then_some(target)
    }

    // ts: Engine.drakhConflictPresentation
    pub(crate) fn drakh_conflict_presentation(
        &self,
        conflict: &ConflictState,
        you: Option<&str>,
    ) -> EngineResult<Map<String, Value>> {
        let mut presentation = Map::new();
        if conflict.face_down && you != Some(conflict.initiator_seat.as_str()) {
            return Ok(presentation);
        }
        let pawn_conflict = get_behavior(Some(&conflict.behavior_id))?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.pawn_conflict))
            .unwrap_or(false);
        if let Some(abilities) = &conflict.chosen_participation_abilities {
            let abilities = to_value(abilities)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            presentation.insert("participationAbilities".to_owned(), abilities.clone());
            presentation.insert("oppositionAbilities".to_owned(), abilities);
            return Ok(presentation);
        }
        if pawn_conflict {
            let target = self.live_conflict_card_target(conflict);
            let opposition = self.opposition_abilities(conflict)?;
            presentation.insert("participationAbilities".to_owned(), json!(["intrigue", "psi"]));
            presentation.insert(
                "oppositionAbilities".to_owned(),
                to_value(&opposition)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?,
            );
            if let Some(target) = target {
                presentation.insert("targetCharacterRef".to_owned(), json!(target.id));
            }
            return Ok(presentation);
        }
        if let Some(target) = conflict
            .target_conflict_id
            .as_deref()
            .filter(|id| !id.is_empty())
        {
            presentation.insert("targetConflictId".to_owned(), json!(target));
        }
        Ok(presentation)
    }
}
