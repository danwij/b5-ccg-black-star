//! The character search prompts and the elder conflict cancellation.

use std::collections::HashSet;

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
};
use crate::model::{
    CardInstance, CardType, CharacterSearchRequest, CharacterSearchRequestFilter, CharacterSearchResume,
    ConflictState, ConflictStateStatus, PendingChoice, ZoneName,
};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.promptCharacterSearch
    pub(super) fn prompt_character_search(&mut self, advance: bool) -> EngineResult<bool> {
        if self.state.character_search_resume.is_some() && !advance {
            return Ok(true);
        }
        let Some(request) = self.state.character_searches.as_ref().and_then(|q| q.first()).cloned() else {
            return Ok(false);
        };
        if self.state.character_search_resume.is_none() {
            self.state.character_search_resume = Some(CharacterSearchResume {
                pending: self.state.pending.clone(),
                after_draw: None,
            });
        }
        let crusade = request.from_crusade == Some(true);
        let pile = if crusade { "Crusade pile" } else { "deck" };
        let partial = json!({
            "chooserSeat": request.actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": if crusade { "Search your Crusade pile?" } else { "Search your deck?" },
            "publicPrompt": format!("{} may search their {pile}.", self.name(&request.actor)),
            "options": [{"id": "search", "label": "Search and shuffle"}, {"id": "decline", "label": "Do not search"}],
            "min": 1, "max": 1,
        });
        let resume = literal(json!({"flow": "character-search-offer", "sourceId": request.source_id}))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishCharacterSearch
    pub(super) fn finish_character_search(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let request = self.state.character_searches.as_ref().and_then(|q| q.first()).cloned();
        let source = pending.resume.get("sourceId").and_then(Value::as_str);
        let Some(request) = request.filter(|r| r.actor == actor && Some(r.source_id.as_str()) == source) else {
            return rejected("That search changed.");
        };
        let by_name = matches!(
            request.filter,
            CharacterSearchRequestFilter::AftermathCopies | CharacterSearchRequestFilter::Isabelle
        );
        let aftermaths = request.filter == CharacterSearchRequestFilter::AftermathCopies;
        let crusade = request.from_crusade == Some(true);
        if pending.flow() == Some("character-search-offer") {
            match ids.first().map(String::as_str) {
                Some("decline") => return self.complete_character_search(),
                Some("search") => {}
                _ => return rejected("Choose whether to search."),
            }
            let (options, entries, names) = self.search_matches(&request)?;
            if entries.is_empty() {
                if !crusade {
                    self.finish_search(actor, &[])?;
                }
                return self.complete_character_search();
            }
            let max = if by_name { names } else { 1 };
            let mut all = if aftermaths { Vec::new() } else { vec![json!({"id": "none", "label": "Take no card"})] };
            all.extend(options);
            let partial = json!({
                "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "chooser",
                "prompt": if aftermaths { "Choose at most one copy of each eligible aftermath." } else { "Choose a matching card." },
                "publicPrompt": format!("{} is selecting from their deck.", self.name(actor)),
                "options": all, "min": i32::from(!aftermaths), "max": max,
            });
            let resume = literal(json!({
                "flow": "character-search-select", "sourceId": request.source_id, "max": max, "entries": entries,
            }))?;
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let max = pending.resume.get("max").and_then(Value::as_u64).unwrap_or(0);
        let distinct: HashSet<&String> = ids.iter().collect();
        if ids.is_empty() && pending.min > 0
            || distinct.len() != ids.len()
            || ids.len() as u64 > max
            || ids.iter().any(|id| id == "none") && ids.len() != 1
        {
            return rejected("Choose distinct legal search results.");
        }
        let mut selected: Vec<&str> = Vec::new();
        let mut names = HashSet::new();
        if ids.first().is_some_and(|id| id != "none") {
            let matches = self.character_search_matches(&request)?;
            for id in ids {
                let card = matches.iter().find(|card| &card.id == id);
                let entry = pending
                    .resume
                    .get("entries")
                    .and_then(Value::as_array)
                    .and_then(|list| list.iter().find(|e| e.get("id").and_then(Value::as_str) == Some(id)));
                let (Some(card), Some(entry)) = (card, entry) else {
                    return rejected("That deck entry changed.");
                };
                if entry.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
                    || entry.get("key").and_then(Value::as_str) != Some(card.secret_key.as_str())
                {
                    return rejected("That deck entry changed.");
                }
                names.insert(self.def(card)?.name.clone());
                selected.push(id);
            }
        }
        if by_name && names.len() != selected.len() {
            return rejected("Choose no more than one copy of each aftermath.");
        }
        if crusade {
            for &id in &selected {
                self.move_zone(id, ZoneName::Hand)?;
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let card = self.state.instances.get_mut(id).ok_or(EngineError::Invariant("a searched card"))?;
                card.face_down = true;
                card.secret_key = format!("hand-{serial}");
            }
            let order: Vec<String> = self
                .state
                .crusade_order
                .get(actor)
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|id| !selected.contains(&id.as_str()))
                .collect();
            self.state.crusade_order.insert(actor.to_owned(), order)?;
        } else {
            self.finish_search(actor, &selected)?;
            // ts: Engine.recordDoomedSearch
            if let (Some(trace), false) = (&request.doomed_trace, selected.is_empty()) {
                let mut cards = Vec::new();
                for &id in &selected {
                    let card = self.instance(id)?;
                    cards.push(json!({"id": id, "generation": card.entry_generation, "key": card.secret_key}));
                }
                let row = literal(json!({
                    "sourceId": trace.source_id, "sourceGeneration": trace.source_generation,
                    "actor": actor, "turn": self.state.turn, "sequence": self.state.sequence, "cards": cards,
                }))?;
                self.state.doomed_searches.get_or_insert_default().push(row);
            }
        }
        self.complete_character_search()
    }

    /// The offered options and entries of a search, with the number of distinct names.
    fn search_matches(&self, request: &CharacterSearchRequest) -> EngineResult<(Vec<Value>, Vec<Value>, usize)> {
        let (mut options, mut entries, mut names) = (Vec::new(), Vec::new(), HashSet::new());
        for card in self.character_search_matches(request)? {
            let name = &self.def(card)?.name;
            options.push(json!({"id": card.id, "label": name}));
            entries.push(json!({"id": card.id, "generation": card.entry_generation, "key": card.secret_key}));
            names.insert(name.clone());
        }
        Ok((options, entries, names.len()))
    }

    // ts: Engine.completeCharacterSearch
    fn complete_character_search(&mut self) -> EngineResult<()> {
        if let Some(queue) = self.state.character_searches.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
            if !queue.is_empty() {
                self.prompt_character_search(true)?;
                return Ok(());
            }
        }
        let resume = self.state.character_search_resume.take();
        let after_draw = resume.as_ref().is_some_and(|r| r.after_draw == Some(true));
        self.state.pending = resume.and_then(|r| r.pending);
        if after_draw {
            return self.begin_draw();
        }
        if self.pending_flow() == Some("action") {
            self.prompt_action(self.state.substep == "mercenary")?;
        }
        Ok(())
    }

    // ts: Engine.openFindFocus
    pub(super) fn open_find_focus(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        if !self.find_focus_legal(actor)? {
            return rejected("Find Focus prerequisites changed.");
        }
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or(EngineError::Invariant("Find Focus: an ambassador"))?
            .id
            .clone();
        self.rotate_for_cost(&ambassador, actor)?;
        self.prompt_find_focus_selection(actor, Some(source_id))
    }

    // ts: Engine.promptFindFocusSelection
    pub(super) fn prompt_find_focus_selection(&mut self, actor: &str, source_id: Option<&str>) -> EngineResult<()> {
        let (mut options, mut entries) = (Vec::new(), Vec::new());
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Agenda
                && self.can_sponsor(faction(&self.state, actor)?, card, true, false)?
            {
                options.push(json!({"id": id, "label": definition.name}));
                entries.push(json!({"id": id, "generation": card.entry_generation, "key": card.secret_key}));
            }
        }
        if options.is_empty() {
            return self.shuffle_owned_deck(actor, "find-focus");
        }
        let partial = json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose a legal agenda to sponsor for free.",
            "publicPrompt": format!("{} is searching for an agenda.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = literal(json!({"flow": "find-focus-agenda", "entries": entries}))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishFindFocus
    pub(super) fn finish_find_focus(&mut self, actor: &str, pending: &PendingChoice, id: &str) -> EngineResult<()> {
        let offered = |card: &CardInstance| {
            pending.resume.get("entries").and_then(Value::as_array).is_some_and(|entries| {
                entries.iter().any(|e| {
                    e.get("id").and_then(Value::as_str) == Some(id)
                        && e.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                        && e.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
                })
            })
        };
        let card = self.state.instances.get(id).filter(|card| card.zone == ZoneName::Deck && offered(card));
        let legal = match card {
            Some(card) => {
                !controlled(&self.state.instances, actor).any(|other| other.zone == ZoneName::Agenda)
                    && self.can_sponsor(faction(&self.state, actor)?, card, true, false)?
            }
            None => false,
        };
        if !legal {
            return rejected("That agenda is no longer a legal search choice.");
        }
        self.enter_play_sponsored(id, ZoneName::Agenda, actor, actor, None)?;
        let card = self.instance(id)?;
        let marks = &self.def(card)?.marks_granted;
        if marks.shadow.unwrap_or(0) != 0 || marks.vorlon.unwrap_or(0) != 0 {
            return Err(EngineError::Unsupported("giveMarks"));
        }
        let binding = literal(json!({"seatId": actor, "agendaId": id, "generation": card.entry_generation}))?;
        self.state.influence_only_agenda_bindings.get_or_insert_default().push(binding);
        self.shuffle_owned_deck(actor, "find-focus")?;
        self.open_character_sponsored_responses()
    }

    // ts: Engine.elderCancelConflicts
    pub(super) fn elder_cancel_conflicts(&self) -> Vec<&ConflictState> {
        self.state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && (c.war || c.card_instance_id.as_deref().is_some_and(|id| !id.is_empty()))
            })
            .collect()
    }

    // ts: Engine.beginElderCancel
    pub(super) fn begin_elder_cancel(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut options = Vec::new();
        for conflict in self.elder_cancel_conflicts() {
            options.push(json!({"id": conflict.id, "label": self.conflict_title(conflict, actor)?}));
        }
        if options.is_empty() {
            return rejected("No war conflict or conflict card can be canceled.");
        }
        let generation = self.instance(source_id)?.entry_generation;
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Cancel a war conflict or a conflict card.",
            "publicPrompt": format!("{} is choosing a conflict to cancel.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = literal(json!({
            "flow": "elder-cancel-target", "sourceId": source_id, "generation": generation,
            "turn": self.state.turn, "actor": actor,
        }))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the elder-cancel-target and elder-cancel-pay flows
    pub(super) fn finish_elder_cancel(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let mut data: serde_json::Map<String, Value> = literal(
            serde_json::to_value(&pending.resume)
                .map_err(|error| EngineError::Unrepresentable(format!("an elder cancel resume: {error}")))?,
        )?;
        let turn_matches = data.get("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if pending.flow() == Some("elder-cancel-target") {
            let source = data
                .get("sourceId")
                .and_then(Value::as_str)
                .and_then(|id| self.state.instances.get(id));
            if source.is_none_or(|s| data.get("generation").and_then(Value::as_i64) != Some(s.entry_generation))
                || !turn_matches
                || data.get("actor").and_then(Value::as_str) != Some(actor)
                || !self.elder_cancel_conflicts().iter().any(|c| c.id == option)
            {
                return rejected("That conflict cancellation changed.");
            }
            data.insert("conflictId".to_owned(), json!(option));
            data.insert("price".to_owned(), json!(self.state.vorlon_influence));
            data.insert("paid".to_owned(), json!(0));
            data.insert("asked".to_owned(), json!([]));
            return self.prompt_elder_cancel_payment(data);
        }
        let conflict_id = data.get("conflictId").and_then(Value::as_str);
        let open = self
            .state
            .conflicts
            .iter()
            .any(|c| Some(c.id.as_str()) == conflict_id && c.status == ConflictStateStatus::Initiated);
        let mut asked: Vec<Value> = data.get("asked").and_then(Value::as_array).cloned().unwrap_or_default();
        if !open || !turn_matches || asked.iter().any(|v| v.as_str() == Some(actor)) {
            return rejected("That cancellation payment changed.");
        }
        let price = data.get("price").and_then(Value::as_f64).unwrap_or(0.0);
        let paid = data.get("paid").and_then(Value::as_f64).unwrap_or(0.0);
        if option == "negate" {
            if price != 0.0 {
                return rejected("Choose an offered contribution.");
            }
            return self.log("public", "The cancellation is negated.", None);
        }
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let amount = option.strip_prefix("pay:").unwrap_or(option).parse::<u32>().ok().map(f64::from);
        let Some(amount) = amount.filter(|a| *a <= (price - paid).max(0.0).min(spendable)) else {
            return rejected("Choose an offered contribution.");
        };
        if amount > 0.0
            && let Some(error) = self.pay_influence(actor, amount)?
        {
            return rejected(&error);
        }
        let next_paid = paid + amount;
        asked.push(json!(actor));
        if price > 0.0 && next_paid >= price {
            return self.log("public", "The cancellation is negated.", None);
        }
        data.insert("paid".to_owned(), super::participation::number(next_paid)?);
        data.insert("asked".to_owned(), Value::Array(asked));
        self.prompt_elder_cancel_payment(data)
    }

    // ts: Engine.promptElderCancelPayment
    fn prompt_elder_cancel_payment(&mut self, mut data: serde_json::Map<String, Value>) -> EngineResult<()> {
        let conflict_id = data.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let open: Option<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .find(|c| c.id == conflict_id && c.status == ConflictStateStatus::Initiated);
        if open.is_none() || data.get("turn").and_then(Value::as_i64) != Some(self.state.turn) {
            return rejected("That conflict cancellation changed.");
        }
        let price = data.get("price").and_then(Value::as_f64).unwrap_or(0.0);
        let paid = data.get("paid").and_then(Value::as_f64).unwrap_or(0.0);
        let asked = data.get("asked").and_then(Value::as_array).cloned().unwrap_or_default();
        if paid >= price && price > 0.0 {
            return self.log("public", "The cancellation is negated.", None);
        }
        let Some(next) = self
            .turn_order()
            .into_iter()
            .find(|seat| !asked.iter().any(|v| v.as_str() == Some(seat)))
        else {
            return self.cancel_effect_conflict(&[conflict_id]);
        };
        let affordable = (price - paid).max(0.0).min(self.payment_spendable(faction(&self.state, &next)?)?);
        let options = if price == 0.0 {
            vec![json!({"id": "negate", "label": "Negate the cancellation"}), json!({"id": "pay:0", "label": "Do not negate"})]
        } else {
            let mut options = vec![json!({"id": "pay:0", "label": "Apply no influence"})];
            let mut amount = 1;
            while f64::from(amount) <= affordable {
                options.push(json!({"id": format!("pay:{amount}"), "label": format!("Apply {amount} influence")}));
                amount += 1;
            }
            options
        };
        let prompt = if price == 0.0 {
            "Negate the conflict cancellation?".to_owned()
        } else {
            format!("Apply influence toward {price} to negate the cancellation ({paid} applied).")
        };
        let partial = json!({
            "chooserSeat": next, "kind": "list", "optional": false, "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!("{} may contribute influence to negate a cancellation.", self.name(&next)),
            "options": options, "min": 1, "max": 1,
        });
        data.insert("flow".to_owned(), json!("elder-cancel-pay"));
        data.insert("asked".to_owned(), Value::Array(asked));
        data.insert("paid".to_owned(), data.get("paid").cloned().unwrap_or(json!(0)));
        let choice = self.choice(partial, data)?;
        self.prompt(choice);
        Ok(())
    }
}
