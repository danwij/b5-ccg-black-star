//! Play-mark reads shared by sponsorship and event costs: whether a definition's play needs a
//! mark, and whether a seat meets a play mark requirement. The surcharges and fees themselves are
//! in `event_costs.rs`.

use super::{Engine, error::EngineResult, helpers::faction};
use crate::model::{CardDefinition, CardType, MarkAmount, MarkName};

impl Engine {
    // ts: Engine.definitionPlayedMark
    /// A definition's play or sponsorship requires the mark (R2:p108:e1 and p64:e9: a mandatory
    /// purge-to-play is a mark requirement).
    pub(crate) fn definition_played_mark(
        &self,
        definition: Option<&CardDefinition>,
        mark: MarkName,
    ) -> EngineResult<bool> {
        let behavior = match definition {
            Some(definition) => self.definition_behavior(definition)?,
            None => super::content::get_behavior(None)?,
        };
        let Some(b) = behavior else {
            return Ok(false);
        };
        if b.event.as_ref().and_then(|e| e.purge_mark_cost) == Some(mark) {
            return Ok(true);
        }
        if b.played_mark_requirements
            .as_ref()
            .is_some_and(|marks| marks.contains(&mark))
            || b.agenda.as_ref().and_then(|a| a.require_mark) == Some(mark)
        {
            return Ok(true);
        }
        let gates = [
            b.event
                .as_ref()
                .and_then(|e| e.require_faction_marks.clone()),
            b.conflict
                .as_ref()
                .and_then(|c| c.require_faction_marks.clone()),
            b.character
                .as_ref()
                .and_then(|c| c.sponsor_marks_required.clone()),
            b.fleet
                .as_ref()
                .and_then(|f| f.sponsor_marks_required.clone()),
            b.group
                .as_ref()
                .and_then(|g| g.sponsor_marks_required.clone()),
            b.enhancement
                .as_ref()
                .and_then(|e| e.sponsor_marks_required.clone()),
            b.aftermath
                .as_ref()
                .and_then(|a| a.require_faction_marks.clone()),
            b.location
                .as_ref()
                .and_then(|l| l.sponsor_marks_required.clone()),
            b.location
                .as_ref()
                .and_then(|l| l.sponsor_min_marks_in_play.clone()),
        ];
        Ok(gates
            .iter()
            .flatten()
            .any(|gate| gate.mark == mark && gate.amount > 0))
    }

    // ts: Engine.entryMarkRequirementMet, with `actual` defaulted and `extra` 0
    pub(crate) fn entry_mark_requirement_met(
        &self,
        actor: &str,
        need: &MarkAmount,
        actual: Option<f64>,
    ) -> EngineResult<bool> {
        let actual = match actual {
            Some(actual) => actual,
            None => self.faction_mark_total(faction(&self.state, actor)?, need.mark)?,
        };
        let required = self.required_play_marks(need, 0.0)?;
        if actual >= required {
            return Ok(true);
        }
        Ok(matches!(need.mark, MarkName::Shadow | MarkName::Vorlon)
            && self.aid_active(actor)?
            && required <= self.aid_character_marks(need.mark)?)
    }

    // ts: Engine.aidCharacterMarks
    pub(crate) fn aid_character_marks(&self, mark: MarkName) -> EngineResult<f64> {
        let mut total = 0.0;
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                total += self.mark_total(card, mark)?;
            }
        }
        Ok(total)
    }
}
