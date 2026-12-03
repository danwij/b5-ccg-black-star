//! Public type-filtered disclosure from a seat's private hand or deck.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::active_factions,
    sponsor_costs::js_name,
};
use crate::model::{ActorOrTarget, DeckOrHand, EffectOpObject2};

impl Engine {
    // ts: Engine.revealSelectedCardType
    pub(super) fn reveal_selected_card_type(
        &mut self,
        actor: &str,
        op: &EffectOpObject2,
        targets: &[String],
    ) -> EngineResult<()> {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(conflict) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(
                &conflict,
                "A printed conflict effect revealed information (REV03).",
            );
        }
        let seat = match op.who {
            ActorOrTarget::Actor => actor.to_owned(),
            ActorOrTarget::Target => self.target_seat(
                &targets.iter().map(String::as_str).collect::<Vec<_>>(),
                actor,
            ),
        };
        if !active_factions(&self.state).any(|entry| entry.seat_id == seat) {
            return Err(EngineError::Rejected(
                "Choose an active player for public revelation.".to_owned(),
            ));
        }

        let card_type = js_name(&op.card_type)
            .ok_or_else(|| EngineError::Invariant("A revealed card type has no name."))?;
        let mut zones = Vec::new();
        for zone in &op.zones {
            if zones.contains(zone) {
                continue;
            }
            zones.push(*zone);
            let (zone_name, ids): (_, Vec<String>) = match zone {
                DeckOrHand::Deck => ("deck", self.deck(&seat)),
                DeckOrHand::Hand => (
                    "hand",
                    self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect(),
                ),
            };
            let mut matching = Vec::new();
            for id in ids {
                if self.def(self.instance(&id)?)?.primary_type == op.card_type {
                    matching.push(id);
                }
            }

            let mut revealed = Vec::new();
            for id in matching {
                let fee = self.agenda_round_fee(&seat)?;
                if fee != 0.0 && self.pay_influence(&seat, fee)?.is_some() {
                    break;
                }
                revealed.push(id);
            }
            let mut names = Vec::new();
            for id in revealed {
                if *zone == DeckOrHand::Hand {
                    let card = self.instance_mut(&id)?;
                    card.revealed_hand_key = Some(card.secret_key.clone());
                }
                names.push(self.def(self.instance(&id)?)?.name.clone());
            }
            let names = if names.is_empty() { "none".to_owned() } else { names.join(", ") };
            let name = self.name(&seat);
            self.log(
                "public",
                &format!("{name} reveals {card_type} cards from {zone_name}: {names}."),
                None,
            )?;
        }
        if op.shuffle_deck == Some(true) {
            self.shuffle_owned_deck(&seat, "public-type-reveal")?;
        }
        Ok(())
    }
}
