//! Ordinary Council ballots opened by the untargeted callVote operation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{CardType, ContingencyTrigger, CouncilVoteEffect, EffectOp, JsRecord, ZoneName, PendingChoice, PhaseName, VoteRoundKind, VoteRoundPhase, VoteRoundYesAmbassadors};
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
    pub(crate) fn payoff_ambassador(&self, actor: &str) -> EngineResult<Option<&crate::model::CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let Some(card) = self.ambassador_card(seat) else {
            return Ok(None);
        };
        if !self.in_play(card)
            || card.rotated
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(card, "vote-payoff")?
        {
            return Ok(None);
        }
        if card.controller_seat != actor {
            return Err(EngineError::Unsupported("payoffAmbassador: foreign rotation"));
        }
        if !self.can_rotate_card_for_cost(card)?
            || self.payment_spendable(seat)? < self.host_rotate_influence_cost(card)?
        {
            return Ok(None);
        }
        Ok(Some(card))
    }

    fn ordinary_council_guard(&self) -> EngineResult<()> {
        let resolving_vote = self.state.council_vote_effect.as_ref().is_some_and(|effect| {
            self.affirmation_effect(effect)
        });
        if (self.state.phase != PhaseName::Action && !(self.state.phase == PhaseName::Resolution && resolving_vote))
            || self.state.isa.exists
            || self.state.council_vote_effect.as_ref().is_some_and(|effect| {
                !resolving_vote && !Self::spirit_effect(effect)
            })
            || self.state.monitored_deals.is_some()
            || self.state.league_support_seat.is_some()
            || self.state.council_vote_controls.iter().flatten().next().is_some()
            || self.state.council_abstentions.iter().flatten().next().is_some()
            || active_factions(&self.state).any(|seat| {
                seat.home_faction || seat.psi_corps
            })
        {
            return Err(SPECIAL);
        }
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            if card.face_down
                && card.attached_to.as_ref().is_some_and(|host| !host.is_empty())
                && self.def(card)?.primary_type == CardType::Contingency
                && !self.behavior(card)?.is_some_and(|behavior| matches!(
                    behavior.id.as_str(), "contingency.centauri-festival" | "contingency.diplomatic-payoff"
                ))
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

    fn affirmation_effect(&self, effect: &CouncilVoteEffect) -> bool {
        effect.after_conflict_id.as_deref().is_some_and(|id| {
            self.state.resolving_conflict_id.as_deref() == Some(id)
                && self.state.conflicts.iter().any(|conflict| {
                    conflict.id == id && conflict.behavior_id == "conflict.affirmation-of-peace"
                        && conflict.card_instance_id.as_deref() == Some(effect.source_id.as_str())
                })
        })
    }

    fn spirit_effect(effect: &CouncilVoteEffect) -> bool {
        effect.after_conflict_id.is_none()
            && effect.source_snapshot.as_ref().is_some_and(|card| card.definition_id == "owner:1385")
    }

    pub(super) fn open_named_council_vote(&mut self, actor: &str, source: &str, spec: &Value, targets: &[String]) -> EngineResult<()> {
        if self.state.babylon_destroyed_count.is_some_and(|count| count.0 != 0.0) {
            return Ok(());
        }
        if self.state.council_vote_effect.is_some() {
            return Err(EngineError::Rejected("A council vote is already pending.".to_owned()));
        }
        let source_card = self.instance(source)?;
        let conflict = self.current_resolving()?.filter(|conflict| {
            conflict.behavior_id == "conflict.affirmation-of-peace"
                && conflict.card_instance_id.as_deref() == Some(source)
        });
        if conflict.is_none() && source_card.definition_id != "owner:1385" {
            return Err(SPECIAL);
        }
        let chair = active_factions(&self.state).find(|seat| {
            seat.race == "Human" && !seat.home_faction && !seat.psi_corps && self.ambassador_card(seat).is_some()
        }).map_or(actor, |seat| seat.seat_id.as_str());
        let target_ids: Vec<&str> = targets.iter().map(String::as_str).collect();
        let mut frame = Map::new();
        if let Some(action) = self.ongoing_action_id(source)? {
            frame.insert("actionId".to_owned(), json!(action));
        }
        frame.insert("sourceSnapshot".to_owned(), json!(source_card));
        if let Some(conflict) = conflict {
            frame.insert("afterConflictId".to_owned(), json!(conflict.id));
        }
        frame.insert("sourceId".to_owned(), json!(source));
        frame.insert("actorSeat".to_owned(), json!(actor));
        frame.insert("chair".to_owned(), json!(chair));
        if let Some(target) = targets.first() {
            frame.insert("targetId".to_owned(), json!(target));
            if let Some(card) = self.state.instances.get(target) {
                frame.insert("targetGeneration".to_owned(), json!(card.entry_generation));
            }
        }
        frame.insert("targetSeat".to_owned(), json!(self.target_seat(&target_ids, actor)));
        frame.insert("spec".to_owned(), spec.clone());
        frame.insert("sequence".to_owned(), json!(self.state.sequence));
        frame.insert("turn".to_owned(), json!(self.state.turn));
        frame.insert("yesSeats".to_owned(), json!([]));
        self.state.council_vote_effect = Some(literal(Value::Object(frame))?);
        self.open_ordinary_council_vote(actor)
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
        let chair = self.state.council_vote_effect.as_ref().map_or_else(
            || factions.iter().find(|seat| seat.race == "Human").map_or(actor, |seat| seat.seat_id.as_str()),
            |effect| effect.chair.as_str(),
        );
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

    pub(super) fn cancel_native_council_vote(&mut self, actor: &str) -> EngineResult<()> {
        self.state.response_queue.clear();
        self.state.response_index = 0;
        self.log("public", &format!(
            "{} cancels the Babylon 5 vote; its results are not applied.", self.name(actor)
        ), None)?;
        let parent = self.state.council_vote_effect.take().and_then(|effect| effect.after_conflict_id);
        self.finish_native_vote(parent.as_deref())
    }

    fn finish_native_vote(&mut self, parent: Option<&str>) -> EngineResult<()> {
        self.state.vote_round = None;
        if let Some(id) = parent && self.state.resolving_conflict_id.as_deref() == Some(id) {
            self.continue_resolved_conflict(id)?;
        }
        Ok(())
    }

    fn league_ballot(&self) -> bool {
        self.state.council_vote_effect.as_ref().and_then(|effect| effect.ballot_seats.as_ref())
            .or_else(|| self.state.vote_round.as_ref().and_then(|round| round.league_ballot_seats.as_ref()))
            .is_some_and(|seats| seats.iter().next().is_some())
    }

    fn council_ballot_owner<'a>(&'a self, voter: &'a str) -> &'a str {
        self.state.council_vote_effect.as_ref().and_then(|effect| effect.ballot_seats.as_ref())
            .or_else(|| self.state.vote_round.as_ref().and_then(|round| round.league_ballot_seats.as_ref()))
            .and_then(|seats| seats.get(voter)).map_or(voter, String::as_str)
    }

    fn open_league_tie_break(
        &mut self,
        yes: i128,
        no: i128,
        no_races: &[String],
        yes_seats: &[String],
    ) -> EngineResult<bool> {
        if !active_factions(&self.state).any(|seat| seat.race == "Non-Aligned") {
            return Ok(false);
        }
        let mut order = Vec::new();
        let mut seats = JsRecord::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, Some("Non-Aligned"))? && self.species_ambassador(card)?
                && !faction(&self.state, &card.controller_seat)?.eliminated
            {
                order.push(card.id.clone());
                seats.insert(card.id.clone(), card.controller_seat.clone())?;
            }
            if self.in_play(card) && card.zone == ZoneName::Agenda && !card.face_down
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.agenda.as_ref().is_some_and(|agenda| agenda.league_tie_power.is_some())
                }) && !self.host_text_blanked(card)?
            {
                return Err(SPECIAL);
            }
        }
        if order.is_empty() {
            return Ok(false);
        }
        let round = self.state.vote_round.as_mut().ok_or(SPECIAL)?;
        let id = round.id.clone();
        round.no_races = Some(no_races.to_vec());
        if let Some(effect) = self.state.council_vote_effect.as_mut() {
            effect.council_yes = Some(i64::try_from(yes).map_err(|_| SPECIAL)?);
            effect.council_no = Some(i64::try_from(no).map_err(|_| SPECIAL)?);
            effect.yes_seats = yes_seats.to_vec();
            effect.ballot_seats = Some(seats);
        } else {
            round.league_ballot_seats = Some(seats);
        }
        self.ask_ordinary_council_vote(&id, &order, 0, &JsRecord::new())?;
        Ok(true)
    }

    fn finish_affirmation_vote(&mut self, passed: bool) -> EngineResult<Option<String>> {
        let Some(effect) = self.state.council_vote_effect.clone() else { return Ok(None) };
        if !self.affirmation_effect(&effect) {
            return Err(SPECIAL);
        }
        let proof = json!({"pass":[{"kind":"actorInfluence","amount":2},{"kind":"babylon","amount":2}],"fail":[]});
        if json!(effect.spec) != proof {
            return Err(SPECIAL);
        }
        if passed {
            let ops: Vec<EffectOp> = literal(json!([
                {"op":"gainInfluence","amount":2}, {"op":"gainBabylonInfluence","amount":2}
            ]))?;
            let context = std::mem::replace(&mut self.context.conflict_reward_context_id, effect.after_conflict_id.clone());
            let action = std::mem::replace(&mut self.context.current_source_action_id, effect.action_id.clone());
            let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
            let result = self.apply_ops(&effect.actor_seat, &effect.source_id, &ops, &[]);
            self.context.recording_event_effects = recording;
            self.context.current_source_action_id = action;
            self.context.conflict_reward_context_id = context;
            result?;
        }
        self.state.council_vote_effect = None;
        Ok(effect.after_conflict_id)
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

    fn has_hidden_council_contingencies(&self) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if card.face_down && self.in_play(card) && card.attached_to.as_deref().is_some_and(|host| !host.is_empty())
                && self.def(card)?.primary_type == CardType::Contingency
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(super) fn finish_council_responses(&mut self, trigger: ContingencyTrigger) -> EngineResult<()> {
        if trigger == ContingencyTrigger::CouncilVotePassed {
            let parent = self.state.vote_round.as_ref().and_then(|round| round.after.as_ref())
                .and_then(|after| after.after_conflict_id.clone());
            return self.finish_native_vote(parent.as_deref());
        }
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("Council response: missing vote round"))?;
        let round_id = round.id.clone();
        let ballot = round.ballot.clone().ok_or(EngineError::Invariant("Council response: missing ballot"))?;
        let index = usize::try_from(ballot.index).map_err(|_| EngineError::Invariant("Council response: ballot index"))?;
        self.ask_ordinary_council_ballot(&round_id, &ballot.order, index, &ballot.votes, true, ballot.ordered)
    }

    fn ask_ordinary_council_vote(
        &mut self,
        round: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
    ) -> EngineResult<()> {
        self.ask_ordinary_council_ballot(round, order, index, votes, false, false)
    }

    fn ask_ordinary_council_ballot(
        &mut self,
        round: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
        responded: bool,
        ordered: bool,
    ) -> EngineResult<()> {
        let league = self.league_ballot();
        let Some(voter) = order.get(index) else {
            let mut yes = 0i128;
            let mut no = 0i128;
            let mut no_races = Vec::new();
            for seat in order {
                let faction = faction(&self.state, self.council_ballot_owner(seat))?;
                let weight = if league { 1 } else { i128::from(faction.vote_weight) + 1 };
                match votes.get(seat).map(String::as_str) {
                    Some("yes") => yes += weight,
                    Some("no") => {
                        no += weight;
                        if !league && !no_races.contains(&faction.race) {
                            no_races.push(faction.race.clone());
                        }
                    }
                    _ => {}
                }
            }
            let yes_seats: Vec<_> = order.iter().filter(|id| votes.get(id.as_str()).is_some_and(|vote| vote == "yes"))
                .map(|id| self.council_ballot_owner(id).to_owned()).collect();
            if !league && yes == no && self.open_league_tie_break(yes, no, &no_races, &yes_seats)? {
                return Ok(());
            }
            if league && no > yes {
                no_races.push("Non-Aligned".to_owned());
            }
            let passed = yes > no;
            self.apply_ordinary_council_outcome(passed, no_races)?;
            let message = if passed { "The measure passes." }
                else if league && yes == no && self.state.council_vote_effect.is_none() { "The League tie vote abstains." }
                else { "The measure fails." };
            self.log("public", message, None)?;
            if self.state.council_vote_effect.as_ref().is_some_and(Self::spirit_effect) {
                if self.finish_spirit_vote(passed, yes_seats)? {
                    return Ok(());
                }
            }
            let parent = self.finish_affirmation_vote(passed)?;
            if passed && self.has_hidden_council_contingencies()? {
                let vote = self.state.vote_round.as_mut()
                    .ok_or(EngineError::Invariant("Council pass: missing vote round"))?;
                vote.phase = VoteRoundPhase::Passed;
                vote.ballot = None;
                vote.after = Some(crate::model::VoteRoundAfter { aftermath_play_id: None, after_conflict_id: parent });
                return self.open_council_responses(ContingencyTrigger::CouncilVotePassed);
            }
            return self.finish_native_vote(parent.as_deref());
        };
        let waiting = !responded && self.has_hidden_council_contingencies()?;
        let vote = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("Council response: missing vote round"))?;
        if waiting {
            vote.phase = VoteRoundPhase::Before;
            vote.ballot = Some(literal(json!({
                "order": order, "index": index, "votes": votes, "isa": false,
                "league": league, "playerVote": false, "ordered": ordered,
            }))?);
            return self.open_council_responses(ContingencyTrigger::DuringCouncilVote);
        }
        vote.phase = VoteRoundPhase::Ballot;
        let question_source = self.state.council_vote_effect.as_ref().map(|effect| effect.source_id.clone());
        if let Some(effect) = self.state.council_vote_effect.as_ref()
            && !ordered && index + 1 < order.len()
        {
            let options: Vec<_> = order[index..].iter().map(|id| {
                let owner = self.name(self.council_ballot_owner(id));
                let label = match self.state.instances.get(id) {
                    Some(card) if league => format!("{owner}: {}", self.def(card)?.name),
                    _ => owner,
                };
                Ok(json!({"id": id, "label": label}))
            }).collect::<EngineResult<_>>()?;
            let choice = self.choice(json!({
                "questionSourceId": effect.source_id, "chooserSeat": effect.chair, "kind": "list",
                "optional": false, "visibility": "public", "prompt": "Choose who votes next.",
                "publicPrompt": format!("{} is ordering the vote.", self.name(&effect.chair)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "council-vote-order", "order": order, "index": index,
                "votes": votes, "isa": false, "league": league,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        }
        let seat = self.council_ballot_owner(voter);
        let prompt = if league {
            match self.state.instances.get(voter) {
                Some(card) => format!("League tie-break: {}: yes, no, or abstain.", self.def(card)?.name),
                None => "League tie-break: yes, no, or abstain.".to_owned(),
            }
        } else {
            "Council vote: yes, no, or abstain.".to_owned()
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
            "isa": false, "league": league, "playerVote": false,
            "voteRoundId": round, "ballotSeat": seat, "cancelEntries": cancel_entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": question_source, "chooserSeat": seat, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!("{} is casting the vote of {}.", self.name(seat), self.name(seat)),
            "options": options,
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn finish_spirit_vote(&mut self, passed: bool, yes_seats: Vec<String>) -> EngineResult<bool> {
        let effect = self.state.council_vote_effect.clone().ok_or(SPECIAL)?;
        let expected = json!({
            "pass":[{"kind":"ambassadorMark","mark":"destiny","amount":1},{"kind":"drawYesVoters","amount":2}],
            "fail":[{"kind":"discardActor","amount":2}],
        });
        if json!(effect.spec) != expected {
            return Err(SPECIAL);
        }
        let start = self.state.operations.len();
        if passed {
            let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
            let result: EngineResult<bool> = (|| {
                if let Some(ambassador) = self.ambassador_card(faction(&self.state, &effect.actor_seat)?) {
                    let target = ambassador.id.clone();
                    let mark: EffectOp = literal(json!({"op":"addMark","mark":"destiny","amount":1}))?;
                    self.apply_ops(&effect.actor_seat, &effect.source_id, &[mark], &[target])?;
                }
                let draw: EffectOp = literal(json!({"op":"drawCards","amount":2}))?;
                let mut drawn = false;
                let mut seen = Vec::new();
                for seat in effect.yes_seats.iter().chain(&yes_seats) {
                    if seen.contains(&seat) { continue; }
                    seen.push(seat);
                    let before = self.hand(seat)?.len();
                    self.apply_ops(seat, &effect.source_id, std::slice::from_ref(&draw), &[])?;
                    drawn |= self.hand(seat)?.len() > before;
                }
                Ok(drawn)
            })();
            self.context.recording_event_effects = recording;
            let drawn = result?;
            self.link_spirit_operations(&effect, start, drawn);
        } else {
            let mut rows = Vec::new();
            let mut entries = Map::new();
            for card in self.hand(&effect.actor_seat)? {
                if card.id == effect.source_id {
                    continue;
                }
                rows.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let count = rows.len().min(2);
            if count > 0 {
                let choice = self.choice(json!({
                    "questionSourceId": effect.source_id, "chooserSeat": effect.actor_seat,
                    "kind": "hand-discard", "optional": false, "visibility": "chooser",
                    "prompt": format!("Choose {count} cards to discard."),
                    "publicPrompt": format!("{} is choosing cards to discard.", self.name(&effect.actor_seat)),
                    "options": rows, "min": count, "max": count,
                }), literal(json!({"flow":"council-discard", "entries":entries}))?)?;
                self.prompt(choice);
                return Ok(true);
            }
        }
        self.state.council_vote_effect = None;
        Ok(false)
    }

    fn link_spirit_operations(&mut self, effect: &CouncilVoteEffect, start: usize, drawn: bool) {
        if let Some(play) = self.state.event_plays.iter_mut()
            .find(|play| Some(play.id.as_str()) == effect.event_play_id.as_deref())
        {
            for op in &self.state.operations[start..] {
                if !play.operation_ids.contains(&op.id) {
                    play.operation_ids.push(op.id.clone());
                }
            }
            if drawn {
                play.irreversible_reason = Some("Cards drawn after a vote reveal private information (REV03).".to_owned());
            }
        }
    }

    pub(super) fn answer_spirit_discard(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        options: &[String],
    ) -> EngineResult<()> {
        let effect = self.state.council_vote_effect.clone().filter(Self::spirit_effect).ok_or(SPECIAL)?;
        if actor != effect.actor_seat || options.iter().any(|id| {
            self.state.instances.get(id).is_none_or(|card| {
                card.zone != ZoneName::Hand || card.owner_seat != actor
                    || pending.resume.get("entries").and_then(|entries| entries.get(id))
                        .and_then(Value::as_i64) != Some(card.entry_generation)
            })
        }) {
            return Err(EngineError::Rejected("Those hand entries changed.".to_owned()));
        }
        let start = self.state.operations.len();
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let discarded = self.with_discard_batch(|engine| {
            for id in options {
                engine.move_zone(id, ZoneName::Discard)?;
                let card = engine.instance_mut(id)?;
                card.face_down = false;
                let generation = card.entry_generation;
                engine.record_benefit(json!({
                    "kind":"handDiscard", "seatId":actor, "amount":1,
                    "targetInstanceId":id, "targetEntryGeneration":generation,
                }))?;
            }
            Ok(())
        });
        self.context.recording_event_effects = recording;
        discarded?;
        self.link_spirit_operations(&effect, start, false);
        self.state.council_vote_effect = None;
        self.finish_native_vote(None)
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

    pub(super) fn answer_ordinary_council_order(&mut self, actor: &str, pending: &PendingChoice, options: &[String]) -> EngineResult<()> {
        self.ordinary_council_guard()?;
        let effect = self.state.council_vote_effect.as_ref().filter(|effect| effect.chair == actor).ok_or(SPECIAL)?;
        if !self.affirmation_effect(effect) && !Self::spirit_effect(effect) {
            return Err(SPECIAL);
        }
        #[derive(Deserialize)]
        struct Order {
            order: Vec<String>,
            index: usize,
            votes: JsRecord<String>,
            isa: bool,
            league: bool,
        }
        let saved: Order = literal(json!(&pending.resume))?;
        let round_id = self.state.vote_round.as_ref()
            .filter(|round| round.kind == VoteRoundKind::Council && round.phase == VoteRoundPhase::Ballot)
            .ok_or(SPECIAL)?.id.clone();
        let [answer] = options else { return Err(SPECIAL) };
        let mut order = saved.order;
        let position = order.iter().enumerate().skip(saved.index).find(|(_, id)| *id == answer)
            .map(|(index, _)| index)
            .ok_or_else(|| EngineError::Rejected("That voter is no longer available.".to_owned()))?;
        if saved.isa || saved.league != self.league_ballot() {
            return Err(SPECIAL);
        }
        let voter = order.remove(position);
        order.insert(saved.index, voter);
        self.ask_ordinary_council_ballot(&round_id, &order, saved.index, &saved.votes, false, true)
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
            || ballot.isa || ballot.league != self.league_ballot() || ballot.player_vote
            || round.sponsored.is_some()
            || round.ballot.as_ref().is_some_and(|saved| {
                saved.isa || saved.player_vote
            })
            || round.after.is_some()
            || round.proxy_vote.is_some()
            || round.abstention_ids.iter().flatten().next().is_some()
            || round.race_abstentions.iter().flatten().next().is_some()
            || round.vote_controllers.iter().any(|controllers| {
                controllers.iter().any(|(seat, chooser)| seat != chooser)
            })
            || round.backroom_virtual_votes.iter().any(|votes| votes.iter().next().is_some())
        {
            return Err(SPECIAL);
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose one Council vote.".to_owned()));
        };
        let voter = ballot.order.get(ballot.index).ok_or(SPECIAL)?;
        if self.council_ballot_owner(voter) != actor || ballot.ballot_seat != actor {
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
            return self.cancel_native_council_vote(actor);
        }
        if !matches!(option.as_str(), "yes" | "no" | "abstain") {
            return Err(EngineError::Rejected("That Council ballot changed.".to_owned()));
        }
        let seat = faction(&self.state, actor)?;
        let ambassador = if ballot.league {
            self.state.instances.get(voter)
        } else {
            self.ambassador_card(seat)
        }.map(|card| VoteRoundYesAmbassadors {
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
        votes.insert(voter.clone(), option.clone())?;
        self.ask_ordinary_council_vote(&ballot.vote_round_id, &ballot.order, ballot.index + 1, &votes)
    }
}
