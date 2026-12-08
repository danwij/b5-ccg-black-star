//! Open control bids: a fleet or character anyone may pay for, and an enhancement whose marks
//! buy its host until the end of the turn.
use super::{
    Engine,
    control_transfer::ControlTransfer,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
};
use crate::model::{JsNumber, ZoneName, js};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    fn control_bid_used(&self, id: &str) -> bool {
        self.state.control_bid_used_turn.get(id).map_or(-1.0, |turn| turn.0) == self.state.turn as f64
    }

    // ts: Engine.finishControlBid
    pub(crate) fn finish_control_bid(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let bid = match self.state.instances.get(instance_id) {
            Some(card) => self.behavior(card)?.and_then(|b| b.fleet.as_ref()?.open_control_bid.clone()),
            None => None,
        };
        let Some(bid) = bid else {
            return rejected("That control bid is not available.");
        };
        if self.control_bid_used(instance_id) {
            return rejected("That control bid was already used this turn.");
        }
        if let Some(error) = self.pay_influence(actor, bid.cost.0)? {
            return rejected(&error);
        }
        let turn = self.state.turn as f64;
        self.state.control_bid_used_turn.insert(instance_id.to_owned(), JsNumber(turn))?;
        self.transfer_control(instance_id, actor, &ControlTransfer::default())?;
        let name = self.def(self.instance(instance_id)?)?.name.clone();
        let message = format!("{} pays {} to control {name}.", self.name(actor), js::number_to_string(bid.cost.0));
        self.log("public", &message, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishCharacterOpenControl
    /// `char-control-bid:{id}:pay` or `char-control-bid:{id}:discard:{handId}`.
    pub(crate) fn finish_character_open_control(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let parts: Vec<&str> = option.split(':').collect();
        let instance_id = parts.get(1).copied().unwrap_or_default();
        let mode = parts.get(2).copied().unwrap_or_default();
        let bid = match self.state.instances.get(instance_id) {
            Some(card) => self.behavior(card)?.and_then(|b| b.character.as_ref()?.open_control_bid.clone()),
            None => None,
        };
        let Some(bid) = bid else {
            return rejected("That control bid is not available.");
        };
        if self.control_bid_used(instance_id) {
            return rejected("That control bid was already used this turn.");
        }
        match mode {
            "pay" => {
                let Some(cost) = bid.influence_cost else {
                    return rejected("That payment is not available.");
                };
                if let Some(error) = self.pay_influence(actor, cost.0)? {
                    return rejected(&error);
                }
            }
            "discard" => {
                if bid.discard_copy_from_hand != Some(true) {
                    return rejected("That payment is not available.");
                }
                let hand_id = parts.get(3).copied().unwrap_or_default();
                let Some(copy) = self.state.instances.get(hand_id) else {
                    return rejected("Choose a hand copy to discard.");
                };
                if self.zone_seat(copy) != actor || copy.zone != ZoneName::Hand {
                    return rejected("Choose a hand copy to discard.");
                }
                if self.def(copy)?.name != self.def(self.instance(instance_id)?)?.name {
                    return rejected("Discard a copy of that character.");
                }
                self.move_zone(hand_id, ZoneName::Discard)?;
                self.instance_mut(hand_id)?.face_down = false;
            }
            _ => return rejected("Illegal control bid."),
        }
        let turn = self.state.turn as f64;
        self.state.control_bid_used_turn.insert(instance_id.to_owned(), JsNumber(turn))?;
        let transfer = ControlTransfer { until_end_of_turn: true, ..ControlTransfer::default() };
        self.transfer_control(instance_id, actor, &transfer)?;
        let name = self.def(self.instance(instance_id)?)?.name.clone();
        let message = format!("{} takes control of {name} until end of turn.", self.name(actor));
        self.log("public", &message, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishPurgeMarkControl
    pub(crate) fn finish_purge_mark_control(&mut self, actor: &str, enhancement_id: &str) -> EngineResult<()> {
        let (host_id, bid) = match self.state.instances.get(enhancement_id) {
            Some(enhancement) => (
                enhancement.attached_to.clone().filter(|host| !host.is_empty()),
                self.behavior(enhancement)?.and_then(|b| b.enhancement.as_ref()?.open_control_by_purge_mark.clone()),
            ),
            None => (None, None),
        };
        let (Some(host_id), Some(bid)) = (host_id, bid) else {
            return rejected("That control ability is not available.");
        };
        let mark = super::replacement::mark_key(bid.mark);
        if self.purge_mark_blocked(bid.mark)? {
            return rejected(&format!("{mark} marks cannot be purged while Ulkesh Kosh is in play."));
        }
        if !self.state.instances.contains_key(&host_id) {
            return rejected("Host missing.");
        }
        if (self.faction_mark_total(faction(&self.state, actor)?, bid.mark)? as f64) < bid.amount.0 {
            return rejected("Not enough marks to purge.");
        }
        let mut remaining = bid.amount.0;
        let holders: Vec<String> = controlled(&self.state.instances, actor).map(|card| card.id.clone()).collect();
        for id in holders {
            if remaining <= 0.0 {
                break;
            }
            let card = self.instance_mut(&id)?;
            let have = card.marks.get(bid.mark).unwrap_or(0) as f64;
            if have <= 0.0 {
                continue;
            }
            let take = js::min(have, remaining);
            super::declare_choices::set_mark(&mut card.marks, bid.mark, super::helpers::safe_integer(have - take, "marks")?);
            remaining -= take;
        }
        if remaining > 0.0 {
            return rejected("Not enough marks to purge.");
        }
        let transfer = ControlTransfer { until_end_of_turn: true, ..ControlTransfer::default() };
        self.transfer_control(&host_id, actor, &transfer)?;
        let name = self.def(self.instance(&host_id)?)?.name.clone();
        let message = format!("{} purges {mark} marks to control {name}.", self.name(actor));
        self.log("public", &message, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
