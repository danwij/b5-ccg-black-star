//! The Corps is Father: its beneficiary check, its legality and its deck search.

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction},
};
use crate::model::{
    CardInstance, CardType, NextActionEventProtections, PendingChoice, ZoneName,
    js::contains_word_ignore_ascii_case,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.fatherHost
    pub(super) fn father_host(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(None);
        };
        Ok((host.controller_seat == actor
            && host.zone == ZoneName::Agenda
            && self.def(host)?.name.to_lowercase() == "the corps is mother")
            .then_some(host))
    }

    // ts: Engine.fatherAgendas
    pub(super) fn father_agendas(&self, actor: &str, source: Option<&CardInstance>) -> EngineResult<Vec<String>> {
        let mut preview = None;
        if let Some(source) = source {
            // A plain copy, as TypeScript's `new Engine(..., this.snapshot())`.
            let mut world = Engine::new(self.state.clone(), self.content.clone());
            let mut ids = vec![source.id.clone()];
            if let Some(host) = self.father_host(actor, source)? {
                ids.push(host.id.clone());
                ids.extend(self.attached_descendants(&host.id)?);
            }
            for id in ids {
                if let Some(card) = world.state.instances.get_mut(&id) {
                    card.zone = ZoneName::Removed;
                }
            }
            preview = Some(world);
        }
        let preview = preview.as_ref().unwrap_or(self);
        let seat = faction(&preview.state, actor)?;
        let mut agendas = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Agenda
                && !definition.subtypes.iter().any(|kind| kind == "Drakh")
                && preview.can_sponsor(seat, preview.instance(&id)?, true, true)?
            {
                agendas.push(id);
            }
        }
        Ok(agendas)
    }

    /// The `corpsFatherSearch` clause of `activatedTargetLegal`.
    pub(super) fn father_search_legal(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(source.attached_to.is_some()
            && !self.father_agendas(actor, Some(source))?.is_empty()
            && self.father_host(actor, source)?.is_some())
    }

    /// The `beneficiaryOnly` clause of `activationActorAllowed` with `attachedHostBeneficiary`.
    pub(super) fn father_beneficiary(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
            || source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                .is_some_and(|host| host.controller_seat == actor))
    }

    // ts: Engine.beginFatherSearch
    pub(super) fn begin_father_search(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let host = self.father_host(actor, source)?.map(|host| host.id.clone());
        let Some(host) = host else {
            return rejected("A legal deck agenda and The Corps is Mother are required.");
        };
        if self.father_agendas(actor, Some(source))?.is_empty() {
            return rejected("A legal deck agenda and The Corps is Mother are required.");
        }
        let source = source_id.to_owned();
        self.with_discard_batch(|engine| {
            engine.remove_instance(&source, ZoneName::Discard)?;
            engine.remove_instance(&host, ZoneName::Discard)
        })?;
        self.prompt_father_search(actor, "agenda", source_id)
    }

    fn father_stage_match(&self, stage: &str, card: &CardInstance) -> EngineResult<bool> {
        Ok(if stage == "cop" {
            self.def(card)?.primary_type == CardType::Character
                && self.effective_bold_traits(card)?.iter().any(|t| contains_word_ignore_ascii_case(t, "Psi Cop"))
        } else {
            self.def(card)?.primary_type == CardType::Group && self.instance_psi_corps(card)?
        })
    }

    // ts: Engine.promptFatherSearch
    fn prompt_father_search(&mut self, actor: &str, stage: &str, source_id: &str) -> EngineResult<()> {
        let cards = if stage == "agenda" {
            self.father_agendas(actor, None)?
        } else {
            let mut cards = Vec::new();
            for id in self.deck(actor) {
                if self.father_stage_match(stage, self.instance(&id)?)? {
                    cards.push(id);
                }
            }
            cards
        };
        if cards.is_empty() {
            return match stage {
                "agenda" => rejected("The mandatory deck agenda changed."),
                "cop" => self.prompt_father_search(actor, "group", source_id),
                _ => self.finish_father_search_effect(actor),
            };
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(id.clone(), json!({"generation":card.entry_generation,"key":card.secret_key}));
        }
        let prompt = match stage {
            "agenda" => "Choose a legal deck agenda to put into play.",
            "cop" => "Choose a Psi Cop to take into your hand.",
            _ => "Choose a Psi Corps Group to take into your hand.",
        };
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("corps-father-deck"));
        resume.insert("stage".to_owned(), json!(stage));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(json!({
            "questionSourceId":source_id,"chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":prompt,"publicPrompt":format!("{} is searching the deck.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishFatherSearch
    pub(super) fn finish_father_search(&mut self, actor: &str, pending: &PendingChoice, id: &str) -> EngineResult<()> {
        let stage = pending.resume.get("stage").and_then(Value::as_str).unwrap_or_default().to_owned();
        let entry = pending.resume.get("entries").and_then(|entries| entries.get(id));
        let unchanged = self.state.instances.get(id).is_some_and(|card| {
            self.zone_seat(card) == actor
                && card.zone == ZoneName::Deck
                && entry.and_then(|e| e.get("generation")).and_then(Value::as_i64) == Some(card.entry_generation)
                && entry.and_then(|e| e.get("key")).and_then(Value::as_str) == Some(card.secret_key.as_str())
        });
        if !unchanged {
            return rejected("That searched deck entry changed.");
        }
        let source = pending.question_source_id.clone().unwrap_or_default();
        if stage == "agenda" {
            if !self.father_agendas(actor, None)?.iter().any(|agenda| agenda == id) {
                return rejected("That agenda is no longer legal.");
            }
            self.enter_play_by(id, ZoneName::Agenda, actor, actor, EntryMethod::PutIntoPlay)?;
            let marks = &self.def(self.instance(id)?)?.marks_granted;
            if marks.shadow.unwrap_or(0) != 0 || marks.vorlon.unwrap_or(0) != 0 {
                return Err(EngineError::Unsupported("giveMarks"));
            }
            return self.prompt_father_search(actor, "cop", &source);
        }
        if !self.father_stage_match(&stage, self.instance(id)?)? {
            return rejected("The searched card no longer matches.");
        }
        self.move_zone(id, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(id)?;
        card.face_down = true;
        card.secret_key = format!("father-search-{serial}");
        if stage == "cop" {
            self.prompt_father_search(actor, "group", &source)
        } else {
            self.finish_father_search_effect(actor)
        }
    }

    // ts: Engine.finishFatherSearchEffect
    fn finish_father_search_effect(&mut self, actor: &str) -> EngineResult<()> {
        self.shuffle_owned_deck(actor, "corps-father")?;
        let seats: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let grants = self.state.next_action_event_protections.get_or_insert_default();
        for seat in seats {
            grants.push(NextActionEventProtections { protected_seat: actor.to_owned(), actor_seat: seat, event_name: None });
        }
        Ok(())
    }
}

impl Engine {
    // ts: the tualakh-ability branch of Engine.resolveOptionNative
    pub(super) fn finish_tualakh_ability(&mut self, pending: &PendingChoice, keep: &str) -> EngineResult<()> {
        let id = pending.resume.get("instanceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        if let Some(card) = self.state.instances.get(&id) {
            let definition = self.def(card)?;
            let printed = definition.printed_abilities.clone();
            let name = definition.name.clone();
            let card = self.instance_mut(&id)?;
            let zeroed = |ability: &str, value: Option<i64>| Some(if ability == keep { 0 } else { -value.unwrap_or(0) });
            card.printed_delta.diplomacy = zeroed("diplomacy", printed.diplomacy);
            card.printed_delta.intrigue = zeroed("intrigue", printed.intrigue);
            card.printed_delta.leadership = zeroed("leadership", printed.leadership);
            self.log("public", &format!("{name} keeps printed {keep}; other abilities become zero."), None)?;
        }
        if pending.resume.get("openResponses").and_then(Value::as_bool) == Some(true) {
            self.open_character_sponsored_responses()?;
        }
        Ok(())
    }
}
