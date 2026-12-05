//! The unrestricted search: look at the top cards, take one or none, then reshuffle.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    random::random_shuffle,
};
use crate::model::{PendingChoice, ZoneName};

impl Engine {
    // ts: Engine.openSearch
    pub(super) fn open_search(
        &mut self,
        actor: &str,
        count: usize,
        source_id: &str,
    ) -> EngineResult<()> {
        let looked: Vec<String> = self.deck(actor).into_iter().take(count).collect();
        let mut options = vec![json!({"id": "none", "label": "Leave them"})];
        for id in &looked {
            let key = format!("seen-{id}-{}", self.state.trigger_serial);
            self.instance_mut(id)?.secret_key = key;
            options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
        }
        let Value::Object(mut resume) = json!({"flow": "search", "ids": looked}) else {
            return Err(EngineError::Invariant("a search resume is not an object"));
        };
        if let Some(trace) = self.doomed_search_source(actor, source_id)? {
            resume.insert("trace".to_owned(), trace);
        }
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "search",
                "optional": true, "visibility": "chooser",
                "prompt": "Choose one looked-at card, or leave them.",
                "publicPrompt": format!("{} is looking at cards.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishSearch
    pub(super) fn finish_open_search(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let ids: Vec<&str> = pending
            .resume
            .get("ids")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        if selected != "none" {
            if !ids.contains(&selected) || self.state.instances.get(selected).is_none() {
                return Err(EngineError::Rejected("That card was not in the search.".to_owned()));
            }
            self.move_zone(selected, ZoneName::Hand)?;
            self.instance_mut(selected)?.face_down = true;
            self.record_doomed_search(actor, selected, pending)?;
        }
        let left: Vec<&str> = ids.iter().copied().filter(|id| *id != selected).collect();
        let mut order: Vec<String> = left.iter().map(|id| (*id).to_owned()).collect();
        order.extend(
            self.deck(actor)
                .into_iter()
                .filter(|id| !left.contains(&id.as_str()) && id != selected),
        );
        let shuffled = random_shuffle(&mut self.state, order, &format!("reshuffle:{actor}"))?;
        self.set_deck_order(actor, shuffled.clone())?;
        for (index, id) in shuffled.iter().enumerate() {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}-{index}");
        }
        let summary = format!("{} finishes a search.", self.name(actor));
        self.log("public", &summary, None)
    }
}
