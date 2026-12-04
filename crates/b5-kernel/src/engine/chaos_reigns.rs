//! Chaos Reigns: players replace their hands with as many cards as they have Shadow Marks.

use serde_json::{Value, json};

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
};
use crate::model::{DrawRecordKind, MarkName, PendingChoice, ZoneName};

impl Engine {
    // ts: Engine.offerShadowRefresh
    fn offer_shadow_refresh(&mut self, queue: &[String], source_id: &str) -> EngineResult<()> {
        let mut rest = queue;
        while let Some((actor, remaining)) = rest.split_first() {
            rest = remaining;
            if !active_factions(&self.state).any(|seat| &seat.seat_id == actor)
                || self.faction_mark_total(faction(&self.state, actor)?, MarkName::Shadow)? < 1.0
            {
                continue;
            }
            let Value::Object(resume) =
                json!({"flow": "shadow-refresh-offer", "queue": rest, "sourceId": source_id})
            else {
                return Err(EngineError::Invariant("a shadow refresh resume is not an object"));
            };
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                    "prompt": "Shuffle your hand into your deck and draw cards equal to your Shadow Marks?",
                    "publicPrompt": format!("{} may replace their hand.", self.name(actor)),
                    "options": [{"id": "accept", "label": "Replace hand"}, {"id": "decline", "label": "Keep hand"}],
                    "min": 1, "max": 1,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        Ok(())
    }

    // ts: Engine.refreshShadowHand
    pub(super) fn refresh_shadow_hand(
        &mut self,
        actor: &str,
        source_id: &str,
        queue: &[String],
    ) -> EngineResult<()> {
        let count = self.faction_mark_total(faction(&self.state, actor)?, MarkName::Shadow)?;
        let hidden: Vec<String> = self
            .hand(actor)?
            .into_iter()
            .filter(|card| card.id != source_id)
            .map(|card| card.id.clone())
            .collect();
        // ts: Engine.concealInDeck
        let mut order: Vec<String> = self
            .state
            .deck_order
            .get(actor)
            .into_iter()
            .flatten()
            .filter(|id| !hidden.contains(id))
            .cloned()
            .collect();
        for id in &hidden {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.controller_seat = card.owner_seat.clone();
            card.secret_key = format!("deck-{actor}-{serial}");
        }
        order.extend(hidden);
        self.set_deck_order(actor, order)?;
        self.shuffle_owned_deck(actor, "chaos-reigns")?;
        let available = self.deck(actor).len();
        let mut drawn = 0_u32;
        while f64::from(drawn) < count && usize::try_from(drawn).is_ok_and(|n| n < available) {
            let deck = self.deck(actor);
            let context = DrawKind { kind: DrawRecordKind::CardEffect, influence_paid: None };
            self.draw_one(actor, &deck, context)?;
            drawn += 1;
        }
        // The loop stops short of `count` only when the deck had too few cards.
        if f64::from(drawn) < count {
            let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
            let mut options = Vec::new();
            for card in controlled(&self.state.instances, actor) {
                if card.zone == ZoneName::InnerCircle && Some(&card.id) != ambassador.as_ref() {
                    options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                }
            }
            if options.is_empty() {
                let seat = self.faction_mut(actor)?;
                seat.eliminated = true;
                seat.forfeit_cause = Some("deck-exhaustion".to_owned());
                self.log("public", &format!("{} forfeits after a failed draw.", self.name(actor)), None)?;
            } else {
                let Value::Object(resume) = json!({
                    "flow": "shadow-refresh-exhaustion", "queue": queue, "sourceId": source_id,
                }) else {
                    return Err(EngineError::Invariant("a shadow refresh resume is not an object"));
                };
                let choice = self.choice(
                    json!({
                        "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                        "prompt": "Your deck is empty, so you could not draw. Discard an Inner Circle character other than your ambassador.",
                        "publicPrompt": format!("{} could not draw because their deck is empty and must discard an Inner Circle character other than their ambassador.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    resume,
                )?;
                self.prompt(choice);
                return Ok(());
            }
        }
        self.offer_shadow_refresh(queue, source_id)
    }

    // ts: the shadow-refresh-offer and shadow-refresh-exhaustion flows of Engine.resolveOptionNative
    pub(super) fn answer_shadow_refresh(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let queue: Vec<String> = pending
            .resume
            .get("queue")
            .and_then(Value::as_array)
            .ok_or(EngineError::Invariant("a shadow refresh queue is missing"))?
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        let source = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a shadow refresh source is missing"))?;
        if pending.flow() == Some("shadow-refresh-offer") {
            if selected != "accept" {
                return self.offer_shadow_refresh(&queue, source);
            }
            if self.faction_mark_total(faction(&self.state, actor)?, MarkName::Shadow)? < 1.0 {
                return Err(EngineError::Rejected("No Shadow marks remain.".to_owned()));
            }
            return self.refresh_shadow_hand(actor, source, &queue);
        }
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let allowed = self.state.instances.get(selected).is_some_and(|card| {
            card.controller_seat == actor
                && card.zone == ZoneName::InnerCircle
                && Some(card.id.as_str()) != ambassador
        });
        if !allowed {
            return Err(EngineError::Rejected(
                "Choose an Inner Circle character other than the ambassador.".to_owned(),
            ));
        }
        self.remove_instance(selected, ZoneName::Discard)?;
        // TypeScript deletes and re-adds the entry, which moves it to the end of the record.
        if let Some(card) = self.state.instances.remove(selected) {
            self.state.instances.insert(selected.to_owned(), card)?;
        }
        self.offer_shadow_refresh(&queue, source)
    }
}
