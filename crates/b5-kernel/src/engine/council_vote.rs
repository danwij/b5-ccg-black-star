//! Ordinary Council ballots opened by the untargeted callVote operation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{CardType, JsRecord, PendingChoice, PhaseName, VoteRoundKind, VoteRoundPhase, VoteRoundYesAmbassadors};
use serde::Deserialize;
use serde_json::{Map, Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ballot {
    order: Vec<String>,
    index: usize,
    votes: JsRecord<String>,
    isa: bool,
    league: bool,
    player_vote: bool,
    vote_round_id: String,
    ballot_seat: String,
    cancel_entries: Map<String, Value>,
}

const SPECIAL: EngineError = EngineError::Unsupported("callVote: a special Council rule");

impl Engine {
    fn ordinary_council_guard(&self) -> EngineResult<()> {
        if self.state.phase != PhaseName::Action
            || self.state.isa.exists
            || self.state.council_vote_effect.is_some()
            || self.state.monitored_deals.is_some()
            || self.state.league_support_seat.is_some()
            || self.state.council_vote_controls.iter().flatten().next().is_some()
            || self.state.council_abstentions.iter().flatten().next().is_some()
            || active_factions(&self.state).any(|seat| {
                seat.home_faction || seat.psi_corps || seat.race == "Non-Aligned"
            })
        {
            return Err(SPECIAL);
        }
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            if card.face_down
                && card.attached_to.as_ref().is_some_and(|host| !host.is_empty())
                && self.def(card)?.primary_type == CardType::Contingency
            {
                return Err(SPECIAL);
            }
            if self.behavior(card)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|value| {
                    matches!(js_name(&value.leaders_world_character).as_deref(), Some("citizen" | "kosh"))
                }) || behavior.enhancement.as_ref().is_some_and(|value| {
                    value.leaders_world_backroom == Some(true)
                        || value.vorlon_proxy == Some(true)
                        || value.host_diplomacy_per_council_yes == Some(true)
                        || value.host_diplomacy_per_council_no == Some(true)
                }) || behavior.aftermath.as_ref().is_some_and(|value| {
                    value.next_council_race_abstention == Some(true)
                        || value.cancel_council_vote_on_ballot == Some(true)
                })
            }) {
                return Err(SPECIAL);
            }
            if js_name(&card.converted_card_type).as_deref() == Some("aftermath")
                && self.definition_behavior(self.def(card)?.as_ref())?.is_some_and(|behavior| {
                    behavior.conflict.as_ref().is_some_and(|conflict| {
                        js_name(&conflict.late_conflict_kind).as_deref() == Some("legitimacy")
                    })
                })
            {
                return Err(SPECIAL);
            }
        }
        Ok(())
    }

    pub(crate) fn open_ordinary_council_vote(&mut self, actor: &str) -> EngineResult<()> {
        if self.state.babylon_destroyed_count.is_some_and(|count| count.0 != 0.0)
            && !self.state.isa.exists
        {
            return Err(EngineError::Rejected("Babylon 5 votes can no longer be called.".to_owned()));
        }
        self.ordinary_council_guard()?;
        if self.state.vote_round.is_some() {
            return Err(SPECIAL);
        }
        let factions = active_factions(&self.state).collect::<Vec<_>>();
        let chair = factions.iter()
            .find(|seat| seat.race == "Human")
            .map_or(actor, |seat| seat.seat_id.as_str());
        let mut order = factions.iter()
            .filter(|seat| {
                matches!(seat.race.as_str(), "Human" | "Minbari" | "Centauri" | "Narn" | "Vorlon")
                    && self.ambassador_card(seat).is_some()
            })
            .map(|seat| seat.seat_id.clone())
            .collect::<Vec<_>>();
        if let Some(position) = order.iter().position(|seat| seat == chair) {
            let chair = order.remove(position);
            order.insert(0, chair);
        }
        let mut controllers = JsRecord::new();
        for seat in factions {
            controllers.insert(seat.seat_id.clone(), seat.seat_id.clone())?;
        }
        let id = format!("vote-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.vote_round = Some(literal(json!({
            "id": id, "kind": "council", "phase": "ballot",
            "yesAmbassadors": [], "abstentionIds": [], "raceAbstentions": [],
            "leagueBallotSeats": {}, "voteControllers": controllers,
        }))?);
        self.ask_ordinary_council_vote(&id, &order, 0, &JsRecord::new())
    }

    fn ask_ordinary_council_vote(
        &mut self,
        round: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
    ) -> EngineResult<()> {
        let Some(seat) = order.get(index) else {
            let mut yes = 0i128;
            let mut no = 0i128;
            for seat in order {
                let weight = i128::from(faction(&self.state, seat)?.vote_weight) + 1;
                match votes.get(seat).map(String::as_str) {
                    Some("yes") => yes += weight,
                    Some("no") => no += weight,
                    _ => {}
                }
            }
            let message = if yes > no { "The measure passes." } else { "The measure fails." };
            self.log("public", message, None)?;
            self.state.vote_round = None;
            return Ok(());
        };
        let resume = literal(json!({
            "flow": "vote", "order": order, "index": index, "votes": votes,
            "isa": false, "league": false, "playerVote": false,
            "voteRoundId": round, "ballotSeat": seat, "cancelEntries": {},
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": seat, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": "Council vote: yes, no, or abstain.",
            "publicPrompt": format!("{} is casting the vote of {}.", self.name(seat), self.name(seat)),
            "options": [
                {"id": "yes", "label": "Yes"},
                {"id": "no", "label": "No"},
                {"id": "abstain", "label": "Abstain"}
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(crate) fn finish_ordinary_council_vote(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        options: &[String],
    ) -> EngineResult<()> {
        self.ordinary_council_guard()?;
        let ballot: Ballot = literal(serde_json::to_value(&pending.resume).map_err(|error| {
            EngineError::Unrepresentable(format!("Council ballot: {error}"))
        })?)?;
        let Some(round) = self.state.vote_round.as_ref() else {
            return Err(SPECIAL);
        };
        if round.kind != VoteRoundKind::Council
            || round.phase != VoteRoundPhase::Ballot
            || round.id != ballot.vote_round_id
            || ballot.isa || ballot.league || ballot.player_vote
            || round.sponsored.is_some()
            || round.ballot.is_some()
            || round.after.is_some()
            || round.proxy_vote.is_some()
            || round.abstention_ids.iter().flatten().next().is_some()
            || round.race_abstentions.iter().flatten().next().is_some()
            || round.vote_controllers.iter().any(|controllers| {
                controllers.iter().any(|(seat, chooser)| seat != chooser)
            })
            || round.backroom_virtual_votes.iter().any(|votes| votes.iter().next().is_some())
            || round.league_ballot_seats.iter().any(|seats| seats.iter().next().is_some())
            || !ballot.cancel_entries.is_empty()
        {
            return Err(SPECIAL);
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose one Council vote.".to_owned()));
        };
        if ballot.order.get(ballot.index).map(String::as_str) != Some(actor)
            || ballot.ballot_seat != actor
            || !matches!(option.as_str(), "yes" | "no" | "abstain")
        {
            return Err(EngineError::Rejected("That Council ballot changed.".to_owned()));
        }
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat).map(|card| VoteRoundYesAmbassadors {
            id: card.id.clone(),
            generation: card.entry_generation,
            seat_id: actor.to_owned(),
        });
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("a Council vote round"))?;
        if let Some(ambassador) = ambassador {
            match option.as_str() {
                "yes" => round.yes_ambassadors.push(ambassador),
                "no" => round.no_ambassadors.get_or_insert_default().push(ambassador),
                _ => {}
            }
        }
        let mut votes = ballot.votes;
        votes.insert(actor.to_owned(), option.clone())?;
        self.ask_ordinary_council_vote(&ballot.vote_round_id, &ballot.order, ballot.index + 1, &votes)
    }
}
