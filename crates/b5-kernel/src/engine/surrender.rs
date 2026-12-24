//! Unconditional surrender (R1 p. 25): the surrendering faction leaves, its war enemy gains 3
//! influence, and its ambassador may be offered asylum.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
};
use crate::model::{
    AgendaBehaviorConditionAgenda, CardInstanceLastEntryMethod, PhaseName, Status, ZoneName,
};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.applyUnconditionalSurrender
    pub(crate) fn apply_unconditional_surrender(
        &mut self,
        actor: &str,
        recipient: &str,
        advance_draw: bool,
    ) -> EngineResult<()> {
        if !self.war_enemy_seats(actor).contains(&recipient) {
            return Err(EngineError::Rejected(
                "You may only surrender to a race with whom you are at war.".to_owned(),
            ));
        }
        let same_race = faction(&self.state, actor)?.race == faction(&self.state, recipient)?.race;
        let seat = self
            .state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("a surrendering faction"))?;
        seat.eliminated = true;
        seat.forfeit_cause = Some("surrender".to_owned());
        if same_race {
            let mut agendas = Vec::new();
            for agenda in controlled(&self.state.instances, recipient).filter(|card| card.zone == ZoneName::Agenda) {
                if !agenda.face_down
                    && !self.host_text_blanked(agenda)?
                    && self.behavior(agenda)?.is_some_and(|b| {
                        b.agenda.as_ref().is_some_and(|a| a.condition_agenda == Some(AgendaBehaviorConditionAgenda::Supremacy))
                    })
                {
                    agendas.push(agenda.id.clone());
                }
            }
            for agenda in agendas {
                let bonus = literal(json!({"op": "powerBonus", "amount": 5}))?;
                self.apply_ops(recipient, &agenda, &[bonus], &[])?;
            }
        }
        let conflict = if advance_draw { None } else { self.context.conflict_reward_context_id.clone() };
        self.gain_under_rules(recipient, 3.0, conflict.as_deref())?;
        let message = format!(
            "{} surrenders unconditionally to {} (+3 influence). Asylum is offered separately.",
            self.name(actor),
            self.name(recipient),
        );
        self.log("public", &message, None)?;
        self.politics_asylum(actor, recipient)?;
        if self.check_last_survivor_surrender_victory()? {
            return Ok(());
        }
        if advance_draw {
            self.next_draw_seat(actor)?;
        }
        Ok(())
    }

    // ts: Engine.checkLastSurvivorSurrenderVictory
    /// D05: the last player wins only when every other seat left by unconditional surrender.
    fn check_last_survivor_surrender_victory(&mut self) -> EngineResult<bool> {
        if self.race_teams() {
            return self.check_last_race();
        }
        let active: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let [winner] = active.as_slice() else {
            return Ok(false);
        };
        let inactive: Vec<_> = self.state.factions.iter().filter(|seat| &seat.seat_id != winner).collect();
        if inactive.is_empty() || !inactive.iter().all(|seat| seat.forfeit_cause.as_deref() == Some("surrender")) {
            return Ok(false);
        }
        self.state.winners = vec![literal(json!({"seatId": winner, "method": "last-survivor-surrender"}))?];
        self.state.status = Status::Finished;
        self.state.phase = PhaseName::Finished;
        self.state.pending = None;
        let message = format!("Victory: {} (last-survivor-surrender).", self.name(winner));
        self.log("public", &message, None)?;
        Ok(true)
    }

    fn auto_declines(&self, seat: &str) -> bool {
        self.state.preferences.get(seat).is_some_and(|preferences| preferences.auto_decline_optional)
    }

    // ts: Engine.politicsAsylum
    fn politics_asylum(&mut self, actor: &str, recipient: &str) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let home = seat.home_faction;
        let ambassador = seat.ambassador_instance_id.clone().filter(|id| self.state.instances.contains_key(id));
        let leaving: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == actor || card.controller_seat == actor)
            .map(|card| card.id.clone())
            .collect();
        self.with_discard_batch(|engine| {
            for id in &leaving {
                let card = engine.instance(id)?;
                let hidden = card.face_down && matches!(card.zone, ZoneName::Hand | ZoneName::Deck);
                engine.move_zone(id, ZoneName::Removed)?;
                if hidden {
                    engine.state.instances.remove(id);
                } else {
                    engine.instance_mut(id)?.face_down = false;
                }
            }
            Ok(())
        })?;
        self.state.deck_order.insert(actor.to_owned(), Vec::new())?;
        let Some(ambassador) = ambassador else { return Ok(()) };
        let card = self.instance(&ambassador)?;
        let definition = self.def(card)?.into_owned();
        let starting_home = self
            .behavior(card)?
            .is_some_and(|b| b.character.as_ref().is_some_and(|c| c.starting_home_faction == Some(true)));
        if home || starting_home {
            return Ok(());
        }
        let recipients: Vec<(String, String)> = active_factions(&self.state)
            .filter(|seat| seat.seat_id != actor)
            .map(|seat| (seat.seat_id.clone(), seat.display_name.clone()))
            .collect();
        if recipients.is_empty() || self.auto_declines(actor) {
            return Ok(());
        }
        let mut options = vec![json!({"id": "decline", "label": "Do not request asylum"})];
        options.extend(recipients.iter().map(|(id, name)| json!({"id": id, "label": format!("Request asylum from {name}")})));
        let turn = self.state.turn;
        let chosen = self.continuity_rule_decision(
            actor, &ambassador, "surrender-asylum-recipient", vec![json!(turn), json!(recipient)], options, false,
        )?;
        let Some(chosen) = chosen.filter(|chosen| chosen != "decline") else {
            return Ok(());
        };
        if self.auto_declines(&chosen) {
            return Ok(());
        }
        let mut legal = self.identity_allows(&definition, Some(&chosen))? && self.round_definition_allowed(&chosen, &definition)?;
        let printed = serde_json::to_value(&definition.printed_marks)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        for (mark, amount) in printed.as_object().into_iter().flatten() {
            if !legal {
                break;
            }
            if amount.as_f64().is_some_and(|amount| amount != 0.0) {
                let mark = literal(Value::from(mark.as_str()))?;
                legal = self.mark_compatible(faction(&self.state, &chosen)?, mark)?;
            }
        }
        let mut options = vec![json!({"id": "decline", "label": "Decline asylum"})];
        if legal {
            options.push(json!({"id": "accept", "label": format!("Accept {} as a supporting character", definition.name)}));
        }
        let answer = self.continuity_rule_decision(
            &chosen, &ambassador, "surrender-asylum-accept", vec![json!(turn), json!(actor), json!(chosen)], options, false,
        )?;
        if answer.as_deref() != Some("accept") {
            return Ok(());
        }
        let copy = self.make_instance(&chosen, &definition.id, ZoneName::Support)?;
        let marks = definition.printed_marks.clone();
        let card = self.instance_mut(&copy)?;
        card.face_down = false;
        card.marks = marks;
        card.last_entry_method = Some(CardInstanceLastEntryMethod::PutIntoPlay);
        card.asylum_exile = Some(true);
        self.state.used_unique.push(definition.identity_key.clone());
        let message = format!("{} receives asylum in {} and cannot be promoted.", definition.name, self.name(&chosen));
        self.log("public", &message, None)
    }
}
