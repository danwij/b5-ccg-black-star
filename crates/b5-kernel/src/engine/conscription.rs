//! Conscription and its put-into-play entry with the host prompt (gameplay spine, milestone 39).

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    random::random_shuffle,
    sponsor_costs::js_name,
};
use crate::model::{CardInstance, CardType, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.deck, with the "conscription" purpose
    /// A planning world may read the deck of the seat named by `public_conscription_deck`.
    fn conscription_deck(&self, actor: &str) -> Vec<String> {
        let crossed = self.context.crossed_deck.get();
        let deck = self.deck(actor);
        if self.context.public_conscription_deck.as_deref() == Some(actor) {
            self.context.crossed_deck.set(crossed);
        }
        deck
    }

    // ts: Engine.conscriptionEligible
    pub(super) fn conscription_eligible(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let definition = self.def(card)?;
        if definition.printed_race.as_deref() != Some(seat.race.as_str())
            || definition.printed_race.as_deref() == Some("Drakh")
            || definition.subtypes.iter().any(|kind| kind == "Drakh")
            || definition.primary_type == CardType::Agenda
                && controlled(&self.state.instances, actor)
                    .into_iter()
                    .any(|card| card.zone == ZoneName::Agenda)
        {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        if let Some(need) = behavior
            .as_ref()
            .and_then(|b| b.character.as_ref()?.entry_faction_marks_required.as_ref())
            && self.faction_mark_total(seat, need.mark)? < self.required_play_marks(need, 0.0)?
        {
            return Ok(false);
        }
        let mut held = card.clone();
        held.zone = ZoneName::Hand;
        self.can_sponsor(seat, &held, false, true)
    }

    // ts: Engine.beginConscription
    pub(crate) fn begin_conscription(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut found = None;
        for id in self.conscription_deck(actor) {
            if self.conscription_eligible(actor, self.instance(&id)?)? {
                found = Some(id);
                break;
            }
        }
        let Some(id) = found else {
            return self.shuffle_owned_deck(actor, "conscription");
        };
        let card = self.instance(&id)?;
        let behavior = self.behavior(card)?;
        let effect = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let mut choices = Vec::new();
        let mut generations = Map::new();
        if effect.is_some_and(|e| e.attach_to.is_some() || e.squadron == Some(true)) {
            for host in self.state.instances.values() {
                if self.enhancement_attachment_legal(card, host)? {
                    choices.push(json!({
                        "id": host.id,
                        "label": self.def(host)?.name,
                        "generation": host.entry_generation,
                    }));
                    generations.insert(host.id.clone(), json!(host.entry_generation));
                }
            }
        }
        if choices.is_empty()
            && effect.is_some_and(|e| {
                e.target_faction == Some(true)
                    || e.faction_cost
                        .as_ref()
                        .is_some_and(|c| js_name(&c.scope).as_deref() == Some("target"))
                    || e.faction_build_limit.is_some()
                    || e.blocks_standard_victory_at_unrest.is_some()
                    || js_name(&e.paid_draw_cost).as_deref() == Some("hand-groups-of-four")
                    || e.requires_conflict_win_to_check_victory == Some(true)
                    || e.block_fleet_repair.is_some()
            })
        {
            for seat in self.legal_faction_enhancement_targets(card, false)? {
                let id = format!("seat:{seat}");
                choices.push(json!({ "id": id, "label": self.name(&seat), "generation": 0 }));
                generations.insert(id, json!(0));
            }
        }
        if choices.is_empty() {
            return self.commit_conscript_entry(actor, &id, None, None);
        }
        // `conscriptPlacementPreview` projects each placement of a board without hidden cards.
        if self.public_development_quote_safe() {
            return Err(EngineError::Unsupported("conscriptPlacementPreview"));
        }
        let name = self.def(card)?.name.clone();
        let source = self.instance(source_id)?;
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("conscript-entry")),
            ("sourceId".to_owned(), json!(source.id)),
            ("cardId".to_owned(), json!(card.id)),
            ("generation".to_owned(), json!(card.entry_generation)),
            ("key".to_owned(), json!(card.secret_key)),
            ("options".to_owned(), Value::Object(generations)),
        ]);
        let partial = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose where {name} enters play."),
            "publicPrompt": format!("{} is placing the conscripted card.", self.name(actor)),
            "options": choices,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishConscriptEntry
    pub(crate) fn finish_conscript_entry(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let card = data
            .get("cardId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        let unchanged = match card {
            Some(card)
                if self.zone_seat(card) == actor
                    && card.zone == ZoneName::Deck
                    && data.get("generation").and_then(Value::as_i64)
                        == Some(card.entry_generation)
                    && data.get("key").and_then(Value::as_str) == Some(&card.secret_key) =>
            {
                let mut held = card.clone();
                held.zone = ZoneName::Hand;
                self.can_sponsor(faction(&self.state, actor)?, &held, false, true)?
            }
            _ => false,
        };
        let Some(card) = card.filter(|_| unchanged) else {
            return rejected("The conscripted entry changed.");
        };
        let id = card.id.clone();
        if let Some(seat) = option.strip_prefix("seat:") {
            if !self
                .legal_faction_enhancement_targets(card, false)?
                .iter()
                .any(|legal| legal == seat)
            {
                return rejected("That faction target changed.");
            }
            return self.commit_conscript_entry(actor, &id, None, Some(seat));
        }
        let expected = data
            .get("options")
            .and_then(|options| options.get(option))
            .and_then(Value::as_i64);
        let legal = match self.state.instances.get(option) {
            Some(host) => {
                expected == Some(host.entry_generation)
                    && self.enhancement_attachment_legal(card, host)?
            }
            None => false,
        };
        if !legal {
            return rejected("That entry host changed.");
        }
        self.commit_conscript_entry(actor, &id, Some(option), None)
    }

    // ts: Engine.commitConscriptEntry
    fn commit_conscript_entry(
        &mut self,
        actor: &str,
        card_id: &str,
        host_id: Option<&str>,
        target_faction: Option<&str>,
    ) -> EngineResult<()> {
        let zone = if self.def(self.instance(card_id)?)?.primary_type == CardType::Agenda {
            ZoneName::Agenda
        } else {
            ZoneName::Support
        };
        self.enter_play_by(card_id, zone, actor, actor, EntryMethod::PutIntoPlay)?;
        if let Some(seat) = target_faction {
            self.instance_mut(card_id)?.enhanced_faction_seat = Some(seat.to_owned());
        }
        if let Some(host) = host_id {
            self.apply_attach_enhancement(actor, card_id, host, false)?;
        }
        let definition = self.def(self.instance(card_id)?)?;
        if definition.marks_granted.shadow.unwrap_or(0) != 0
            || definition.marks_granted.vorlon.unwrap_or(0) != 0
        {
            return Err(EngineError::Unsupported("giveMarks"));
        }
        let name = definition.name.clone();
        let seat = self.name(actor);
        self.log(
            "public",
            &format!("{seat} puts {name} into play with Conscription."),
            None,
        )?;
        self.shuffle_owned_deck(actor, "conscription")
    }

    // ts: Engine.shuffleOwnedDeck, with Engine.markConflictIrreversible
    pub(super) fn shuffle_owned_deck(&mut self, actor: &str, label: &str) -> EngineResult<()> {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(context) = self.context.conflict_reward_context_id.as_deref()
            && let Some(conflict) = self
                .state
                .conflicts
                .iter_mut()
                .find(|conflict| conflict.id == context)
        {
            conflict.irreversible_effect_reason =
                Some("A printed conflict effect shuffled a deck (REV01).".to_owned());
        }
        let deck = if label == "conscription" { self.conscription_deck(actor) } else { self.deck(actor) };
        let label = format!("{label}:{actor}:{}", self.state.sequence);
        let order = random_shuffle(&mut self.state, deck, &label)?;
        let order = self.set_deck_order(actor, order)?;
        for id in order {
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            self.instance_mut(&id)?.secret_key = format!("deck-{actor}-{serial}");
        }
        let seat = self.name(actor);
        self.log("public", &format!("{seat} shuffles their deck."), None)
    }
}
