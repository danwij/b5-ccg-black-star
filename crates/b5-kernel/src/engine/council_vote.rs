//! Ordinary Council ballots opened by the untargeted callVote operation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{CardType, JsRecord, PendingChoice, PhaseName, VoteRoundKind, VoteRoundPhase, VoteRoundYesAmbassadors, ZoneName};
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
                }) || behavior.aftermath.as_ref().is_some_and(|value| {
                    value.next_council_race_abstention == Some(true)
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

    fn political_pull_sources(&self, actor: &str) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat == actor && self.in_play(card) && !card.face_down
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.aftermath.as_ref()
                        .is_some_and(|effect| effect.cancel_council_vote_on_ballot == Some(true))
                })
                && !self.host_text_blanked(card)?
                && self.faction_enhancement_targets(card)?.iter().any(|target| target == actor)
            {
                sources.push(card);
            }
        }
        Ok(sources)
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
            let mut no_races = Vec::new();
            for seat in order {
                let faction = faction(&self.state, seat)?;
                let weight = i128::from(faction.vote_weight) + 1;
                match votes.get(seat).map(String::as_str) {
                    Some("yes") => yes += weight,
                    Some("no") => {
                        no += weight;
                        if !no_races.contains(&faction.race) {
                            no_races.push(faction.race.clone());
                        }
                    }
                    _ => {}
                }
            }
            let passed = yes > no;
            self.apply_ordinary_council_outcome(passed, no_races)?;
            let message = if passed { "The measure passes." } else { "The measure fails." };
            self.log("public", message, None)?;
            self.state.vote_round = None;
            return Ok(());
        };
        let mut options = vec![
            json!({"id": "yes", "label": "Yes"}),
            json!({"id": "no", "label": "No"}),
            json!({"id": "abstain", "label": "Abstain"}),
        ];
        let mut cancel_entries = Map::new();
        for source in self.political_pull_sources(seat)? {
            options.push(json!({
                "id": format!("cancel-vote:{}", source.id),
                "label": format!("Discard {} to cancel the vote", self.def(source)?.name),
            }));
            cancel_entries.insert(source.id.clone(), json!(source.entry_generation));
        }
        let resume = literal(json!({
            "flow": "vote", "order": order, "index": index, "votes": votes,
            "isa": false, "league": false, "playerVote": false,
            "voteRoundId": round, "ballotSeat": seat, "cancelEntries": cancel_entries,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": seat, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": "Council vote: yes, no, or abstain.",
            "publicPrompt": format!("{} is casting the vote of {}.", self.name(seat), self.name(seat)),
            "options": options,
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.noteVoteResult, ordinary Council Yes passives only.
    fn apply_ordinary_council_outcome(
        &mut self,
        passed: bool,
        no_races: Vec<String>,
    ) -> EngineResult<()> {
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("a Council vote round"))?;
        round.passed = Some(passed);
        let races = round.no_races.get_or_insert_default();
        for race in no_races {
            if !races.contains(&race) {
                races.push(race);
            }
        }
        let no_races = races.clone();
        let award_no = round.no_passives_applied != Some(true);
        round.no_passives_applied = Some(true);
        if award_no {
            self.award_council_no(&no_races)?;
        }
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("a Council vote round"))?;
        if !passed || round.passives_applied == Some(true) {
            return Ok(());
        }
        round.passives_applied = Some(true);
        let yes = round.yes_ambassadors.clone();
        let sources: Vec<_> = self.state.instances.values().map(|card| card.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if !self.in_play(source)
                || source.face_down
                || source.neutralized
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|effect| effect.host_diplomacy_per_council_yes == Some(true))
                })
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = source.attached_to.as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            let seat = faction(&self.state, &source.controller_seat)?;
            let Some(ambassador) = self.ambassador_card(seat) else {
                continue;
            };
            if !yes.iter().any(|vote| {
                vote.id == ambassador.id
                    && vote.generation == ambassador.entry_generation
                    && vote.seat_id == source.controller_seat
            }) {
                continue;
            }
            let host_id = host.id.clone();
            self.award_council_counter(&source_id, &host_id, "councilYes")?;
        }
        Ok(())
    }

    fn award_council_no(&mut self, races: &[String]) -> EngineResult<()> {
        if races.is_empty() {
            return Ok(());
        }
        let sources: Vec<_> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if !self.in_play(source) || source.face_down || source.neutralized
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|effect| effect.host_diplomacy_per_council_no == Some(true))
                })
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = source.attached_to.as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            let definition = self.def(host)?;
            let loyalties = self.reader().effective_loyalties(host, &definition)?;
            if !loyalties.iter().flatten().any(|race| races.contains(race)) {
                continue;
            }
            let host_id = host.id.clone();
            self.award_council_counter(&source_id, &host_id, "councilNo")?;
        }
        Ok(())
    }

    fn award_council_counter(&mut self, source: &str, host: &str, key: &str) -> EngineResult<()> {
        let counters = self.instance_mut(source)?.effect_counters.get_or_insert_default();
        let previous = counters.get(key).copied().unwrap_or(0);
        let next = previous.checked_add(1)
            .ok_or(EngineError::Invariant("a Council counter overflowed"))?;
        counters.insert(key.to_owned(), next)?;
        self.check_neutralization(host)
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
        {
            return Err(SPECIAL);
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose one Council vote.".to_owned()));
        };
        if ballot.order.get(ballot.index).map(String::as_str) != Some(actor)
            || ballot.ballot_seat != actor
        {
            return Err(EngineError::Rejected("That Council ballot changed.".to_owned()));
        }
        if let Some(id) = option.strip_prefix("cancel-vote:") {
            let generation = ballot.cancel_entries.get(id).and_then(Value::as_i64);
            if !self.political_pull_sources(actor)?.iter().any(|source| {
                source.id == id && Some(source.entry_generation) == generation
            }) {
                return Err(EngineError::Rejected("That vote cancellation is no longer legal.".to_owned()));
            }
            self.remove_instance(id, ZoneName::Discard)?;
            self.state.response_queue.clear();
            self.state.response_index = 0;
            self.log("public", &format!(
                "{} cancels the Babylon 5 vote; its results are not applied.", self.name(actor)
            ), None)?;
            self.state.vote_round = None;
            return Ok(());
        }
        if !matches!(option.as_str(), "yes" | "no" | "abstain") {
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
