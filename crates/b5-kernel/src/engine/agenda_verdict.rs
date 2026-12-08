//! The agenda verdicts of `beginInspectionVerdict`: Plans Revealed guesses a hidden agenda's
//! title, Statement of Position lets the agenda's owner discard it or accept an aftermath.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{CardType, ConflictBehaviorInspectionVerdict, EffectOp, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.beginInspectionVerdict, plans and statement
    pub(super) fn begin_agenda_verdict(&mut self, id: &str, plans: bool) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict
            .card_instance_id
            .clone()
            .ok_or(EngineError::Invariant("an agenda verdict without its conflict card"))?;
        let target = self.live_conflict_card_target(conflict).map(|card| (card.id.clone(), card.entry_generation, card.zone));
        let Some((target_id, generation, zone)) = target else {
            return Ok(());
        };
        if zone != ZoneName::Agenda {
            return Ok(());
        }
        let mode = if plans { ConflictBehaviorInspectionVerdict::Plans } else { ConflictBehaviorInspectionVerdict::Statement };
        let context = json!({
            "kind": "verdict-review", "mode": mode, "conflictId": id, "sourceId": source,
            "seatId": conflict.target_faction_seat,
            "remaining": (conflict.support - conflict.opposition).div_euclid(10),
            "targetId": target_id, "targetGeneration": generation,
        });
        self.prompt_agenda_verdict(&actor, context)
    }

    // ts: Engine.promptInspectionVerdict, plans and statement
    fn prompt_agenda_verdict(&mut self, actor: &str, context: Value) -> EngineResult<()> {
        let conflict_id = context.get("conflictId").and_then(Value::as_str).unwrap_or("").to_owned();
        let plans = context.get("mode").and_then(Value::as_str) == Some("plans");
        let target = context
            .get("targetId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|target| {
                Some(target.entry_generation) == context.get("targetGeneration").and_then(Value::as_i64)
                    && target.zone == ZoneName::Agenda
            });
        let Some(target) = target else {
            return self.finish_telepathic_inspection(&conflict_id);
        };
        let Value::Object(mut resume) = context else {
            return Err(EngineError::Invariant("an agenda verdict context is not an object"));
        };
        resume.insert("flow".to_owned(), json!("conflict-verdict-choice"));
        let choice = if plans {
            let mut names: Vec<(String, String)> = Vec::new();
            for definition in self.content.definitions().filter(|d| d.primary_type == CardType::Agenda) {
                match names.iter_mut().find(|(name, _)| *name == definition.name) {
                    Some(entry) => entry.1.clone_from(&definition.id),
                    None => names.push((definition.name.clone(), definition.id.clone())),
                }
            }
            names.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            let options: Vec<Value> = names.iter().map(|(name, id)| json!({"id": id, "label": name})).collect();
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Guess the agenda title before revealing it.",
                "publicPrompt": "Guess the target agenda title.",
                "options": options, "min": 1, "max": 1,
            })
        } else {
            let owner = target.owner_seat.clone();
            let id = target.id.clone();
            let major = self.behavior(target)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major));
            let discard = !major
                && !self.agenda_discard_protected(target)?
                && !self.statement_locks_agenda(&id)?
                && !self.agenda_disrupted(&target.controller_seat)?;
            let mut options = vec![json!({"id": "lock", "label": "Accept the aftermath restriction"})];
            if discard {
                options.push(json!({"id": "discard", "label": "Discard the agenda"}));
            }
            json!({
                "chooserSeat": owner, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Discard the agenda or accept the replacement restriction?",
                "publicPrompt": "The agenda owner chooses the result.",
                "options": options, "min": 1, "max": 1,
            })
        };
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.agendaDiscardProtected
    pub(crate) fn agenda_discard_protected(&self, card: &crate::model::CardInstance) -> EngineResult<bool> {
        Ok(self.reader().card_irrevocable(card)?
            || card.zone == ZoneName::Agenda
                && !card.face_down
                && self.behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.cannot_be_discarded == Some(true)))
                && !self.host_text_blanked(card)?)
    }

    // ts: Engine.forceAgendaDiscard
    pub(super) fn force_agenda_discard(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        if card.zone != ZoneName::Agenda || self.agenda_discard_protected(card)? {
            return Ok(());
        }
        if self.behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major)) {
            return Err(EngineError::Unsupported("forceAgendaDiscard: a major agenda"));
        }
        self.remove_instance(id, ZoneName::Discard)
    }

    // ts: Engine.revealForcedAgenda
    fn reveal_forced_agenda(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let agenda = self.behavior(card)?.and_then(|b| b.agenda.clone());
        let controller = card.controller_seat.clone();
        if let Some(mark) = agenda.as_ref().and_then(|a| a.require_mark) {
            let marked = self
                .ambassador_card(faction(&self.state, &controller)?)
                .is_some_and(|ambassador| ambassador.marks.get(mark).unwrap_or(0) >= 1);
            if !marked {
                let name = self.def(card)?.name.clone();
                self.force_agenda_discard(id)?;
                return self.log("public", &format!("{name} is discarded because its reveal requirement failed."), None);
            }
        }
        self.instance_mut(id)?.face_down = false;
        if let Some(ops) = agenda.and_then(|a| a.on_reveal) {
            self.apply_ops(&controller, id, &ops, &[])?;
        }
        Ok(())
    }

    // ts: Engine.resolveInspectionVerdict, plans and statement
    pub(super) fn answer_agenda_verdict(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let context: Map<String, Value> = pending.resume.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        let text = |key: &str| context.get(key).and_then(Value::as_str).unwrap_or("").to_owned();
        let (conflict_id, source_id, target_id) = (text("conflictId"), text("sourceId"), text("targetId"));
        let plans = text("mode") == "plans";
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == conflict_id) else {
            return rejected("That conflict result is no longer available.");
        };
        if !self.state.instances.contains_key(&source_id) {
            return rejected("That conflict result is no longer available.");
        }
        let initiator = conflict.initiator_seat.clone();
        let live = self.state.instances.get(&target_id).is_some_and(|target| {
            target.zone == ZoneName::Agenda
                && Some(target.entry_generation) == context.get("targetGeneration").and_then(Value::as_i64)
        });
        if !live {
            return rejected("That agenda entry changed.");
        }
        if plans {
            let guessed = self.content.definition(option).filter(|d| d.primary_type == CardType::Agenda).map(|d| d.name.clone());
            let Some(guessed) = guessed.filter(|_| actor == initiator) else {
                return rejected("Choose an agenda title.");
            };
            let name = self.def(self.instance(&target_id)?)?.name.clone();
            self.log("public", &format!("{} guesses {guessed}; the agenda is {name}.", self.name(actor)), None)?;
            if self.instance(&target_id)?.face_down {
                self.reveal_forced_agenda(&target_id)?;
            }
            if guessed == name && self.instance(&target_id)?.zone == ZoneName::Agenda {
                self.force_agenda_discard(&target_id)?;
            }
        } else {
            let target = self.instance(&target_id)?;
            if actor != target.owner_seat {
                return rejected("The agenda owner must decide.");
            }
            match option {
                "discard" => {
                    let major = self.behavior(target)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major));
                    if major || self.statement_locks_agenda(&target_id)? {
                        return rejected("That agenda cannot be discarded.");
                    }
                    self.remove_instance(&target_id, ZoneName::Discard)?;
                }
                "lock" => {
                    let convert: EffectOp = literal(json!({"op":"convertConflict","cardType":"aftermath","target":"conflict-target","subtypes":[]}))?;
                    self.with_conflict_benefit(&conflict_id, |engine| engine.apply_ops(&initiator, &source_id, &[convert], &[]))?;
                    let source = self.instance_mut(&source_id)?;
                    if source.converted_card_type != Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath) {
                        return rejected("The aftermath was not created.");
                    }
                    source.attached_to = Some(target_id.clone());
                }
                _ => return rejected("Choose discard or aftermath."),
            }
        }
        self.finish_telepathic_inspection(&conflict_id)
    }
}
