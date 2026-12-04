//! My Good Friend!: reveal to the first character, then restore spent influence up to its cost.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::{CardType, IdGenerationKey, PendingChoice, ZoneName};

impl Engine {
    /// The most that may be restored for the revealed character, if any.
    fn revealed_maximum(&self, actor: &str, character: Option<&str>) -> EngineResult<i64> {
        let Some(id) = character else {
            return Ok(0);
        };
        let definition = self.def(self.instance(id)?)?;
        Ok(match definition.printed_cost {
            Some(cost) if definition.undefined_influence_cost != Some(true) => {
                cost.min(faction(&self.state, actor)?.applied_influence)
            }
            _ => 0,
        })
    }

    // ts: Engine.beginRevealedCharacterPrefix
    pub(super) fn begin_revealed_character_prefix(
        &mut self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<()> {
        let mut prefix = Vec::new();
        for id in self.deck(actor) {
            let character = self.def(self.instance(&id)?)?.primary_type == CardType::Character;
            prefix.push(id);
            if character {
                break;
            }
        }
        // ts: Engine.agendaRoundInformationPrefix: each card revealed costs the round's fee.
        let mut entries = Vec::new();
        let mut names = Vec::new();
        let mut character = None;
        for id in prefix {
            let fee = self.agenda_round_fee(actor)?;
            if fee != 0.0 && self.pay_influence(actor, fee)?.is_some() {
                break;
            }
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if character.is_none() && definition.primary_type == CardType::Character {
                character = Some(id.clone());
            }
            names.push(definition.name.clone());
            entries.push(json!({"id": id, "generation": card.entry_generation, "key": card.secret_key}));
        }
        let shown = if names.is_empty() { "none".to_owned() } else { names.join(", ") };
        self.log(
            "public",
            &format!("{} reveals from the top of the deck: {shown}.", self.name(actor)),
            None,
        )?;
        let maximum = self.revealed_maximum(actor, character.as_deref())?;
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("revealed-prefix-restore"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        if let Some(id) = character {
            resume.insert("characterId".to_owned(), json!(id));
        }
        resume.insert("entries".to_owned(), Value::Array(entries));
        if maximum <= 0 {
            return self.finish_revealed_prefix(actor, &resume, 0);
        }
        let options: Vec<Value> = (0..=maximum)
            .map(|amount| json!({"id": amount.to_string(), "label": format!("Restore {amount} spent influence")}))
            .collect();
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Restore any amount from 0 to {maximum} of your spent influence."),
                "publicPrompt": format!("{} is choosing how much spent influence to restore.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishRevealedPrefix
    fn finish_revealed_prefix(
        &mut self,
        actor: &str,
        resume: &serde_json::Map<String, Value>,
        amount: i64,
    ) -> EngineResult<()> {
        let rejected = |text: &str| EngineError::Rejected(text.to_owned());
        if amount < 0 {
            return Err(rejected("Choose a nonnegative influence restoration."));
        }
        let entries: Vec<IdGenerationKey> = resume
            .get("entries")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|error| EngineError::Unrepresentable(format!("revealed entries: {error}")))?
            .ok_or(EngineError::Invariant("the revealed entries are missing"))?;
        let deck = self.deck(actor);
        for (index, entry) in entries.iter().enumerate() {
            let same = deck.get(index) == Some(&entry.id)
                && self.state.instances.get(&entry.id).is_some_and(|card| {
                    card.entry_generation == entry.generation && card.secret_key == entry.key
                });
            if !same {
                return Err(rejected("The revealed deck prefix changed."));
            }
        }
        let character = resume.get("characterId").and_then(Value::as_str);
        if let Some(id) = character
            && (entries.last().is_none_or(|entry| entry.id != id)
                || self.def(self.instance(id)?)?.primary_type != CardType::Character)
        {
            return Err(rejected("That revealed character changed."));
        }
        if amount > self.revealed_maximum(actor, character)? {
            return Err(rejected(
                "That restoration exceeds the printed cost or actual spent influence.",
            ));
        }
        self.with_discard_batch(|engine| {
            engine.faction_mut(actor)?.applied_influence -= amount;
            if let Some(id) = character {
                engine.move_zone(id, ZoneName::Hand)?;
                let serial = engine.state.next_serial;
                engine.state.next_serial += 1;
                let card = engine.instance_mut(id)?;
                card.face_down = true;
                card.secret_key = format!("hand-{actor}-{serial}");
                card.revealed_hand_key = Some(card.secret_key.clone());
            }
            let order = engine
                .state
                .deck_order
                .get(actor)
                .into_iter()
                .flatten()
                .filter(|id| !entries.iter().any(|entry| entry.id == **id))
                .cloned()
                .collect();
            engine.set_deck_order(actor, order)?;
            for entry in &entries {
                if Some(entry.id.as_str()) != character {
                    engine.remove_instance(&entry.id, ZoneName::Discard)?;
                }
            }
            Ok(())
        })
    }

    // ts: the revealed-prefix-restore flow of Engine.resolveOptionNative
    pub(super) fn answer_revealed_prefix(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let amount = selected.parse().map_err(|_| {
            EngineError::Rejected("Choose a nonnegative influence restoration.".to_owned())
        })?;
        let resume = pending
            .resume
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        self.finish_revealed_prefix(actor, &resume, amount)
    }
}
