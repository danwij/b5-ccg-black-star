//! The sponsorship quote a card search shows for each deck candidate.

use super::{Engine, error::EngineResult, helpers::faction};
use crate::model::{CardInstance, CardType, JsNumber, MarkName, ZoneName};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.searchSponsorshipPreview
    pub(crate) fn search_sponsorship_preview(&self, actor: &str, card: &CardInstance) -> EngineResult<Option<Value>> {
        // Withhold hypothetical requirements whenever a concealed in-play source could affect them.
        if self.state.instances.values().any(|c| c.face_down && self.in_play(c)) {
            return Ok(None);
        }
        let definition = self.def(card)?;
        if !matches!(
            definition.primary_type,
            CardType::Character | CardType::Fleet | CardType::Group | CardType::Enhancement | CardType::Location | CardType::Agenda
        ) {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let behavior = self.behavior(card)?;
        let need = behavior.as_ref().and_then(|b| {
            b.character.as_ref().and_then(|c| c.sponsor_marks_required.clone())
                .or_else(|| b.fleet.as_ref().and_then(|f| f.sponsor_marks_required.clone()))
                .or_else(|| b.group.as_ref().and_then(|g| g.sponsor_marks_required.clone()))
                .or_else(|| b.enhancement.as_ref().and_then(|e| e.sponsor_marks_required.clone()))
        });
        let mut in_hand = card.clone();
        in_hand.zone = ZoneName::Hand;
        let mut preview = Map::new();
        preview.insert("requirementsMet".to_owned(), json!(self.can_sponsor(seat, &in_hand, false, true)?));
        if let Some(need) = need {
            let available = if need.mark == MarkName::Conspiracy {
                self.sponsorship_conspiracy(seat, &definition)?
            } else {
                self.faction_mark_total(seat, need.mark)?
            };
            preview.insert("marks".to_owned(), json!({
                "mark": need.mark,
                "required": JsNumber(self.required_play_marks(&need, 0.0)?),
                "available": JsNumber(available),
            }));
        }
        Ok(Some(Value::Object(preview)))
    }
}
