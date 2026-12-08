//! The pump's entry prompts: `promptJupharDraw`, `promptZathrasEntryTransfer` and
//! `promptEntryMarkPurge`, with their answers.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{CardInstance, CardType, MarkName, PendingChoice};
use serde_json::{Map, Value, json};

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    /// Restores the choice a queued entry prompt interrupted, re-prompting it as TypeScript does.
    fn restore_previous(&mut self, pending: &PendingChoice, reprompt: bool) -> EngineResult<()> {
        let previous: Option<PendingChoice> =
            literal(pending.resume.get("previous").cloned().unwrap_or(Value::Null))?;
        self.state.pending = previous.clone();
        match previous {
            Some(previous) if reprompt => {
                if previous.flow() == Some("action") {
                    return self.prompt_action(false);
                }
                self.prompt(previous);
                Ok(())
            }
            _ => Ok(()),
        }
    }

    // ts: Engine.promptJupharDraw
    pub(crate) fn prompt_juphar_draw(&mut self) -> EngineResult<bool> {
        let Some(entry) = self.state.juphar_draws.as_ref().and_then(|queue| queue.first()).cloned() else {
            return Ok(false);
        };
        if self.pending_flow() == Some("juphar-draw") {
            return Ok(false);
        }
        let resume = literal(json!({"flow": "juphar-draw", "sourceId": entry.source_id, "previous": self.state.pending}))?;
        let choice = self.choice(json!({
            "chooserSeat": entry.actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Draw one card for replacing Vizak?",
            "publicPrompt": format!("{} may draw for replacing Vizak.", self.name(&entry.actor)),
            "options": [{"id": "draw", "label": "Draw one card"}, {"id": "decline", "label": "Decline"}],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, flow "juphar-draw"
    pub(crate) fn finish_juphar_draw(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let entry = self.state.juphar_draws.as_ref().and_then(|queue| queue.first()).cloned();
        let Some(entry) = entry.filter(|entry| {
            entry.actor == actor && pending.resume.get("sourceId").and_then(Value::as_str) == Some(entry.source_id.as_str())
        }) else {
            return Err(rejected("That replacement draw changed."));
        };
        if option == "draw" {
            let op = literal(json!({"op": "drawCards", "amount": 1}))?;
            self.apply_ops(actor, &entry.source_id, &[op], &[])?;
        } else if option != "decline" {
            return Err(rejected("Choose drawing or decline."));
        }
        if let Some(queue) = self.state.juphar_draws.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        self.restore_previous(pending, false)
    }

    // ts: Engine.zathrasEntryDonors
    fn zathras_entry_donors(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<String>> {
        let mut donors = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            let character = match card.converted_card_type {
                Some(converted) => super::sponsor_costs::js_name(&converted).as_deref() == Some("character"),
                None => self.def(card)?.primary_type == CardType::Character,
            };
            if character && card.id != source.id && self.in_play(card) && self.mark_total(card, MarkName::Destiny)? > 0.0 {
                donors.push(card.id.clone());
            }
        }
        Ok(donors)
    }

    /// The live donors of a queued Zathras entry transfer, or none when its source changed.
    fn zathras_transfer_donors(&self, source_id: &str, generation: i64, actor: &str) -> EngineResult<Vec<String>> {
        match self.state.instances.get(source_id) {
            Some(source) if self.in_play(source)
                && source.entry_generation == generation
                && self.mark_gain_allowed(source, MarkName::Destiny)? =>
            {
                self.zathras_entry_donors(actor, source)
            }
            _ => Ok(Vec::new()),
        }
    }

    // ts: Engine.promptZathrasEntryTransfer
    pub(crate) fn prompt_zathras_entry_transfer(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("zathras-entry-transfer") {
            return Ok(false);
        }
        while let Some(entry) = self.state.zathras_entry_transfers.as_ref().and_then(|queue| queue.first()).cloned() {
            let donors = self.zathras_transfer_donors(&entry.source_id, entry.generation, &entry.actor)?;
            if donors.is_empty() {
                if let Some(queue) = self.state.zathras_entry_transfers.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            let mut options = vec![json!({"id": "decline", "label": "Transfer no mark"})];
            let mut generations = Map::new();
            for id in &donors {
                let card = self.instance(id)?;
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                generations.insert(card.id.clone(), json!(card.entry_generation));
            }
            let mut resume: Map<String, Value> = Map::new();
            resume.insert("flow".to_owned(), json!("zathras-entry-transfer"));
            resume.extend(literal::<Map<String, Value>>(json!(entry))?);
            resume.insert("previous".to_owned(), json!(self.state.pending));
            resume.insert("donors".to_owned(), Value::Object(generations));
            let choice = self.choice(json!({
                "chooserSeat": entry.actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Transfer a Destiny Mark to Zathras Who Was?",
                "publicPrompt": format!("{} may transfer a Destiny Mark.", self.name(&entry.actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishZathrasEntryTransfer
    pub(crate) fn finish_zathras_entry_transfer(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        if option != "decline" {
            let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
            let changed = || rejected("That Destiny transfer changed.");
            let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
            let donor = self.state.instances.get(option).ok_or_else(changed)?;
            if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
                || !self.in_play(source)
                || source.controller_seat != actor
                || !self.mark_gain_allowed(source, MarkName::Destiny)?
                || Some(donor.entry_generation)
                    != pending.resume.get("donors").and_then(|donors| donors.get(option)).and_then(Value::as_i64)
                || !self.zathras_entry_donors(actor, source)?.iter().any(|id| id == option)
            {
                return Err(changed());
            }
            let remove = literal(json!({"op": "removeMark", "mark": "destiny", "amount": 1}))?;
            self.apply_ops(actor, &source_id, &[remove], &[option.to_owned()])?;
            let add = literal(json!({"op": "addMark", "mark": "destiny", "amount": 1}))?;
            self.apply_ops(actor, &source_id, &[add], std::slice::from_ref(&source_id))?;
        }
        if let Some(queue) = self.state.zathras_entry_transfers.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        self.restore_previous(pending, true)
    }

    // ts: Engine.markCostSources, with purgePaymentHolders and purgePaymentAvailable
    pub(super) fn mark_cost_sources(&self, actor: &str, mark: MarkName) -> EngineResult<Vec<String>> {
        if self.purge_mark_blocked(mark)? {
            return Ok(Vec::new());
        }
        self.fate_awaits_guard()?;
        let mut holders = Vec::new();
        let mut total = 0.0;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location)
            {
                continue;
            }
            let marks = self.simple_purgeable_total(card, mark)?;
            if marks > 0.0 {
                total += marks;
                holders.push(card.id.clone());
            }
        }
        if total < 1.0 {
            holders.clear();
        }
        Ok(holders)
    }

    // ts: Engine.promptEntryMarkPurge
    pub(crate) fn prompt_entry_mark_purge(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("entry-mark-purge") {
            return Ok(false);
        }
        while let Some(entry) = self.state.entry_mark_purges.as_ref().and_then(|queue| queue.first()).cloned() {
            let sources = self.mark_cost_sources(&entry.actor, entry.mark)?;
            if sources.is_empty() {
                if let Some(queue) = self.state.entry_mark_purges.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            let mark = super::sponsor_costs::js_name(&entry.mark).unwrap_or_default();
            let mut options = Vec::new();
            let mut generations = Map::new();
            for id in &sources {
                let card = self.instance(id)?;
                let total = crate::model::js::number_to_string(self.mark_total(card, entry.mark)?);
                options.push(json!({"id": card.id, "label": format!("{} ({total} marks)", self.def(card)?.name)}));
                generations.insert(card.id.clone(), json!(card.entry_generation));
            }
            let resume = literal(json!({
                "flow": "entry-mark-purge", "entry": entry, "generations": generations, "previous": self.state.pending,
            }))?;
            let choice = self.choice(json!({
                "questionSourceId": entry.source_id, "chooserSeat": entry.actor, "kind": "target", "optional": false,
                "visibility": "public",
                "prompt": format!("Choose one of your {mark} marks to purge for this character's entry."),
                "publicPrompt": format!("{} must choose a {mark} mark to purge.", self.name(&entry.actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishEntryMarkPurge
    pub(crate) fn finish_entry_mark_purge(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let illegal = || rejected("Choose a current legal mark to purge.");
        let entry: crate::model::EntryMarkPurges =
            literal(pending.resume.get("entry").cloned().unwrap_or(Value::Null))?;
        let first = self.state.entry_mark_purges.as_ref().and_then(|queue| queue.first());
        let target = self.state.instances.get(option);
        if first.is_none_or(|first| first.source_id != entry.source_id || first.generation != entry.generation || first.mark != entry.mark)
            || actor != entry.actor
            || self.purge_mark_blocked(entry.mark)?
            || target.is_none_or(|target| Some(target.entry_generation)
                != pending.resume.get("generations").and_then(|g| g.get(option)).and_then(Value::as_i64))
            || !self.mark_cost_sources(actor, entry.mark)?.iter().any(|id| id == option)
        {
            return Err(illegal());
        }
        if !self.state.instances.contains_key(&entry.source_id) {
            return Err(rejected("The entry source is missing."));
        }
        // ts: Engine.payPurgeCost of one mark, the first from the chosen holder
        let op = json!({"op": "purgeMark", "mark": entry.mark, "amount": 1, "exactQuantity": true});
        self.purge_mark(&entry.source_id, &op, &[option.to_owned()])?;
        if let Some(queue) = self.state.entry_mark_purges.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        self.restore_previous(pending, true)
    }
}
