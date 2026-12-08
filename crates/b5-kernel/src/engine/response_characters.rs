//! The characters of the response cards: Lorien's free promotion and Kulan's fleet and entry.

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    sponsor_sources::RotationPurpose,
};
use crate::model::{AgendaBehaviorAgendaRoundPolicy, PendingChoice, ResponseCardPolicy, ZoneName, js};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.finishResponseCharacter, lorien-promotion and kulan-fleet
    pub(super) fn finish_response_character(
        &mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let entry = |id: &str| resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = self.state.instances.get(&source_id).filter(|source| {
            Some(source.entry_generation) == number("generation")
                && number("turn") == Some(self.state.turn)
                && source.controller_seat == actor
                && self.in_play(source)
        });
        let Some(source) = source else {
            return rejected("That character effect changed.");
        };
        if self.host_text_blanked(source)? {
            return rejected("That character effect changed.");
        }
        if kind == "lorien-promotion" {
            let chosen = self.lorien_promotion_options(actor, source)?.into_iter()
                .find(|(payer, other)| format!("{}|{}", payer.id, other.id) == option)
                .filter(|(payer, other)| {
                    entry(&payer.id) == Some(payer.entry_generation) && entry(&other.id) == Some(other.entry_generation)
                })
                .map(|(payer, other)| (payer.id.clone(), other.id.clone()));
            let Some((payer, other)) = chosen else {
                return rejected("That free promotion payment changed.");
            };
            // ts: Engine.rotateForSponsorship
            let seat = self.character_action_seat(self.instance(&payer)?)?.to_owned();
            if self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(&seat))?.is_empty() {
                self.rotate_card(&payer, &seat, |engine, card| engine.can_rotate_card(card, &seat, RotationPurpose::Cost))?;
                let purpose = literal(json!({ "turn": self.state.turn, "action": "promote" }))?;
                self.instance_mut(&payer)?.rotation_purpose = Some(purpose);
            }
            self.begin_card_action(&payer, "promote")?;
            self.move_zone(&other, ZoneName::Support)?;
            self.move_zone(&source_id, ZoneName::InnerCircle)?;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let legal = match self.state.instances.get(option) {
            Some(fleet) => {
                entry(option) == Some(fleet.entry_generation)
                    && self.kulan_fleets(actor, source)?.iter().any(|card| card.id == option)
            }
            None => false,
        };
        if !legal {
            return rejected("Choose a current legal small fleet.");
        }
        self.enter_play_by(option, ZoneName::Support, actor, actor, EntryMethod::PutIntoPlay)?;
        self.instance_mut(&source_id)?.leader_of = Some(option.to_owned());
        let leader_generation = self.instance(&source_id)?.entry_generation;
        let lease = literal(json!({
            "leaderId": source_id,
            "leaderGeneration": leader_generation,
            "generation": self.instance(option)?.entry_generation,
        }))?;
        self.instance_mut(option)?.response_kulan_lease = Some(lease);
        let summary = format!(
            "{} leads the borrowed {}.",
            self.def(self.instance(&source_id)?)?.name,
            self.def(self.instance(option)?)?.name,
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.responseKulanAftermath
    pub(super) fn response_kulan_aftermath(&self, actor: &str, card: &str, conflict: &str) -> EngineResult<bool> {
        let source = self.instance(card)?;
        let conflict = self.conflict(conflict)?;
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || self.response_kind(Some(source))? != Some(ResponseCardPolicy::Kulan)
            || self.reader().effective_influence_rating(faction(&self.state, actor)?)? < 10.0
            || conflict.won != Some(true)
            || conflict.initiator_seat != actor
        {
            return Ok(false);
        }
        let Some(printed) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        Ok(self.effective_bold_traits(printed)?.iter().any(|entry| js::contains_word_ignore_ascii_case(entry, "Crusade"))
            && self.identity_allows(&*self.def(source)?, Some(actor))?)
    }

    // ts: Engine.resolveAftermath, kulan-aftermath
    pub(super) fn finish_kulan_aftermath(&mut self, actor: &str, card: &str, conflict: &str) -> EngineResult<()> {
        if !self.state.instances.contains_key(card) || !self.response_kulan_aftermath(actor, card, conflict)? {
            return rejected("Kulan cannot enter at this aftermath window.");
        }
        self.enter_play_by(card, ZoneName::Support, actor, actor, EntryMethod::PutIntoPlay)?;
        self.state.aftermath_marks = Vec::new();
        self.advance_aftermath_round()
    }

    // ts: Engine.reconcileResponseCharacters
    pub(super) fn reconcile_response_characters(&mut self) -> EngineResult<()> {
        let leased: Vec<String> = self.state.instances.values()
            .filter(|card| card.response_kulan_lease.is_some()).map(|card| card.id.clone()).collect();
        for id in leased {
            let fleet = self.instance(&id)?;
            let Some(lease) = fleet.response_kulan_lease.as_deref() else {
                continue;
            };
            let left = lease.generation != fleet.entry_generation || !self.in_play(fleet);
            let led = self.state.instances.get(&lease.leader_id).is_some_and(|leader| {
                lease.leader_generation == leader.entry_generation
                    && self.in_play(leader)
                    && super::stat_reads::led_fleet_ids(&self.state, leader).contains(&id.as_str())
            });
            if !left && led {
                continue;
            }
            self.instance_mut(&id)?.response_kulan_lease = None;
            if !left {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }
}
