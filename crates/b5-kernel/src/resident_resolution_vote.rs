use crate::resident_basic_action::OrdinaryVote;
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};

const INVALID: KernelError = KernelError::InvalidSnapshot("resolution Council vote");

pub(crate) struct ResolutionVoteRule {
    tension: i64,
    tension_op: Value,
    spec: Value,
}

impl ResolutionVoteRule {
    pub(crate) fn parse(rewards: &Value) -> Option<Self> {
        let [tension, vote] = rewards.as_array()?.as_slice() else {
            return None;
        };
        let amount = tension["amount"]
            .as_i64()
            .filter(|amount| (-5..=5).contains(amount))?;
        if *tension != json!({"op":"adjustAllTensions","amount":amount})
            || vote["op"] != "councilVote"
            || vote.as_object()?.len() != 2
        {
            return None;
        }
        let spec = &vote["spec"];
        if spec.as_object()?.len() != 2 {
            return None;
        }
        for outcome in ["pass", "fail"] {
            for effect in spec[outcome].as_array()? {
                if effect.as_object()?.len() != 2
                    || !matches!(effect["kind"].as_str(), Some("actorInfluence" | "babylon"))
                    || effect["amount"]
                        .as_i64()
                        .is_none_or(|amount| !(1..=20).contains(&amount))
                {
                    return None;
                }
            }
        }
        Some(Self {
            tension: amount,
            tension_op: tension.clone(),
            spec: spec.clone(),
        })
    }
}

impl ResidentMatch {
    pub(crate) fn resolution_vote_reward(&self, conflict: &Value) -> Option<ResolutionVoteRule> {
        if conflict["won"] != true || conflict["rewardThresholdMet"] != true {
            return None;
        }
        let source = conflict["cardInstanceId"].as_str()?;
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        ResolutionVoteRule::parse(&behavior["conflict"]["onWin"])
    }

    pub(crate) fn ordinary_resolution_vote(&self, actor: &str) -> Option<OrdinaryVote> {
        if self.snapshot["instances"]
            .as_object()?
            .iter()
            .any(|(id, card)| self.basic_hidden_vote_contingency(id, card).is_some())
        {
            return None;
        }
        let vote = self.ordinary_vote(actor)?;
        (!vote.voters.is_empty()).then_some(vote)
    }

    fn resolution_chair<'a>(&'a self, actor: &'a str, vote: &OrdinaryVote) -> Option<&'a str> {
        let chair = if vote.isa {
            self.snapshot["isa"]["founderSeat"].as_str()
        } else {
            self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| {
                    seat["race"] == "Human"
                        && vote.voters.iter().any(|voter| seat["seatId"] == voter.seat)
                })
                .and_then(|seat| seat["seatId"].as_str())
        };
        Some(chair.unwrap_or(actor))
    }

    pub(crate) fn open_resolution_vote(
        &mut self,
        index: usize,
        rule: ResolutionVoteRule,
        sequence: u64,
        serial: u64,
    ) -> Result<u64, KernelError> {
        let conflict = &self.snapshot["conflicts"][index];
        let conflict_id = conflict["id"].as_str().ok_or(INVALID)?.to_owned();
        let source = conflict["cardInstanceId"]
            .as_str()
            .ok_or(INVALID)?
            .to_owned();
        let actor = conflict["initiatorSeat"]
            .as_str()
            .ok_or(INVALID)?
            .to_owned();
        let turn = self.snapshot["turn"].as_u64().ok_or(INVALID)?;
        self.snapshot["resolvingConflictId"] = conflict_id.clone().into();
        let voters = self.ordinary_resolution_vote(&actor).ok_or(INVALID)?;
        let order = self.snapshot["initiative"].as_array().ok_or(INVALID)?;
        let target = order
            .iter()
            .filter_map(Value::as_str)
            .find(|seat| *seat != actor)
            .unwrap_or(&actor);
        let chair = self
            .resolution_chair(&actor, &voters)
            .ok_or(INVALID)?
            .to_owned();
        let mut staged = self.snapshot.clone();
        staged["sequence"] = sequence.into();
        let applied = self
            .stage_vote_tension_operation(
                &mut staged,
                &rule.tension_op,
                &source,
                &actor,
                Some(&conflict_id),
                serial,
            )
            .ok_or(INVALID)?;
        let vote_serial = serial
            .checked_add(applied.effect_serials + applied.receipts.len() as u64)
            .filter(|serial| *serial < MAX_SAFE_INTEGER - 2)
            .ok_or(INVALID)?;
        let first_decision = vote_serial + 1;
        let vote_id = format!("vote-{vote_serial}");
        let votes = json!({});
        let prompt = self
            .resolution_vote_prompt(
                &voters,
                &chair,
                &source,
                &votes,
                &vote_id,
                0,
                false,
                sequence,
                first_decision,
            )
            .ok_or(INVALID)?;
        let effect = json!({"sourceSnapshot":self.snapshot["instances"][&source],
            "afterConflictId":conflict_id,"sourceId":source,"actorSeat":actor,"chair":chair,
            "targetSeat":target,"spec":rule.spec,"sequence":sequence,"turn":turn,"yesSeats":[]});
        self.snapshot["tensions"] = std::mem::take(&mut staged["tensions"]);
        self.snapshot["changeLog"] = std::mem::take(&mut staged["changeLog"]);
        for receipt in applied.receipts {
            self.append_action_record("operations", receipt);
        }
        self.snapshot["phase"] = "resolution".into();
        self.snapshot["substep"] = "order".into();
        self.snapshot["cursor"] = 0.into();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["aftermathMarks"] = json!([]);
        self.snapshot["nextSerial"] = (first_decision + 1).into();
        self.snapshot["pending"] = prompt;
        self.snapshot["voteRound"] = voters.round(&votes, None, &vote_id);
        self.snapshot["councilVoteEffect"] = effect;
        Ok(first_decision + 1)
    }

    #[allow(clippy::too_many_arguments)]
    fn resolution_vote_prompt(
        &self,
        voters: &OrdinaryVote,
        chair: &str,
        source: &str,
        votes: &Value,
        vote_id: &str,
        index: usize,
        ordered: bool,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let mut prompt = if !ordered && index + 1 < voters.voters.len() {
            let name = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == chair)?["displayName"]
                .as_str()?;
            let order: Vec<_> = voters.voters.iter().map(|voter| &voter.id).collect();
            let options: Vec<_> = voters.voters[index..]
                .iter()
                .map(|voter| json!({"id":voter.id,"label":voter.name}))
                .collect();
            json!({"chooserSeat":chair,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose who votes next.","publicPrompt":format!("{name} is ordering the vote."),
                "options":options,"min":1,"max":1,"resume":{"flow":"council-vote-order","order":order,
                    "index":index,"votes":votes,"isa":voters.isa,"league":false},
                "decisionId":format!("dec-{sequence}-{serial}")})
        } else {
            voters.prompt(votes, false, index, vote_id, sequence, serial)?
        };
        prompt["questionSourceId"] = source.into();
        prompt["resume"]["questionSourceId"] = source.into();
        prompt["resume"]["questionSourceIdentity"] = self.vote_question_identity(source, true)?;
        Some(prompt)
    }
}

struct ResolutionBallot {
    vote: OrdinaryVote,
    effect: Value,
    votes: Value,
    id: String,
    index: usize,
    sequence: u64,
    serial: u64,
    ordered: bool,
}

impl ResidentMatch {
    fn resolution_ballot(&self) -> Option<ResolutionBallot> {
        if self.snapshot["substep"] != "order" || !self.supports_setup_board(SetupBoard::Aftermath)
        {
            return None;
        }
        let history = self.snapshot["conflicts"].as_array()?;
        self.basic_conflict_marks(history)?;
        let conflict = history
            .iter()
            .find(|entry| entry["id"] == self.snapshot["resolvingConflictId"])?;
        let rule = self.resolution_vote_reward(conflict)?;
        let effect = self.snapshot["councilVoteEffect"].clone();
        let source = conflict["cardInstanceId"].as_str()?;
        let initiator = conflict["initiatorSeat"].as_str()?;
        let identity = self.snapshot["instances"].get(source)?;
        let start = effect["sequence"].as_u64()?;
        let sequence = self.snapshot["sequence"].as_u64()?;
        if effect["spec"] != rule.spec
            || effect["actorSeat"] != initiator
            || effect["afterConflictId"] != conflict["id"]
            || effect["sourceId"] != source
            || effect["sourceSnapshot"] != *identity
            || effect["turn"] != self.snapshot["turn"]
            || effect["yesSeats"] != json!([])
            || sequence.checked_sub(start)? != 2
        {
            return None;
        }
        let mut vote = self.ordinary_resolution_vote(initiator)?;
        let chair = self.resolution_chair(initiator, &vote)?;
        let target = self.snapshot["initiative"]
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .find(|seat| *seat != initiator)
            .unwrap_or(initiator);
        if effect["chair"] != chair
            || effect["targetSeat"] != target
            || effect.as_object()?.len() != 10
        {
            return None;
        }
        let pending = &self.snapshot["pending"];
        let resume = &pending["resume"];
        let ordered = resume["flow"] == "vote";
        let index = usize::try_from(resume["index"].as_u64()?).ok()?;
        let order = resume["order"].as_array()?;
        if order.len() != vote.voters.len()
            || index >= order.len()
            || vote
                .voters
                .iter()
                .any(|voter| !order.iter().any(|id| *id == voter.id))
        {
            return None;
        }
        vote.voters
            .sort_by_key(|voter| order.iter().position(|id| *id == voter.id));
        let votes = resume["votes"].clone();
        let answers = votes.as_object()?;
        if answers.len() != index
            || !order[..index].iter().all(|id| {
                id.as_str()
                    .is_some_and(|id| matches!(votes[id].as_str(), Some("yes" | "no" | "abstain")))
            })
        {
            return None;
        }
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let round = &self.snapshot["voteRound"];
        let id = round["id"].as_str()?.to_owned();
        let vote_serial = id.strip_prefix("vote-")?.parse::<u64>().ok()?;
        let decision_serial = serial.checked_sub(1)?;
        if vote_serial >= decision_serial
            || *round != vote.round(&votes, None, &id)
            || *pending
                != self.resolution_vote_prompt(
                    &vote,
                    chair,
                    source,
                    &votes,
                    &id,
                    index,
                    ordered,
                    if decision_serial == vote_serial + 1 {
                        start
                    } else {
                        sequence
                    },
                    decision_serial,
                )?
            || self.snapshot["activeSeat"] != pending["chooserSeat"]
        {
            return None;
        }
        Some(ResolutionBallot {
            vote,
            effect,
            votes,
            id,
            index,
            sequence,
            serial,
            ordered,
        })
    }

    pub(crate) fn submit_resolution_vote(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(ballot) = self.resolution_ballot() else {
            return Ok(Admission::NeedsGameplay);
        };
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        let version = self.next_version()?;
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let result = self.advance_resolution_vote(actor, ballot, &answer);
        if !matches!(result, Ok(true)) {
            self.snapshot = original;
            return result.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn advance_resolution_vote(
        &mut self,
        actor: &str,
        mut ballot: ResolutionBallot,
        answer: &str,
    ) -> Result<bool, KernelError> {
        let source = ballot.effect["sourceId"].as_str().ok_or(INVALID)?;
        let chair = ballot.effect["chair"].as_str().ok_or(INVALID)?;
        if ballot.serial >= MAX_SAFE_INTEGER {
            return Err(INVALID);
        }
        if !ballot.ordered {
            let position = ballot
                .vote
                .voters
                .iter()
                .position(|voter| voter.id == answer)
                .filter(|position| *position >= ballot.index)
                .ok_or(INVALID)?;
            ballot.vote.voters[ballot.index..=position].rotate_right(1);
        } else if matches!(answer, "yes" | "no" | "abstain") {
            let voter = ballot.vote.voters.get(ballot.index).ok_or(INVALID)?;
            ballot.votes[&voter.id] = answer.into();
            ballot.index += 1;
        } else {
            return Ok(false);
        }

        if ballot.index < ballot.vote.voters.len() {
            let prompt = self
                .resolution_vote_prompt(
                    &ballot.vote,
                    chair,
                    source,
                    &ballot.votes,
                    &ballot.id,
                    ballot.index,
                    !ballot.ordered,
                    ballot.sequence,
                    ballot.serial,
                )
                .ok_or(INVALID)?;
            self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
            self.snapshot["pending"] = prompt;
            self.snapshot["voteRound"] = ballot.vote.round(&ballot.votes, None, &ballot.id);
            self.snapshot["nextSerial"] = (ballot.serial + 1).into();
            return Ok(true);
        }
        let (yes, no) = OrdinaryVote::tally(&ballot.vote.voters, &ballot.votes).ok_or(INVALID)?;
        if yes == no
            && !ballot.vote.isa
            && (!ballot.vote.electorate(true).is_empty()
                || self.snapshot["leagueSupportSeat"].is_string())
        {
            return Ok(false);
        }
        self.settle_resolution_vote(actor, ballot, yes > no)
    }

    fn settle_resolution_vote(
        &mut self,
        actor: &str,
        ballot: ResolutionBallot,
        passed: bool,
    ) -> Result<bool, KernelError> {
        let conflict_id = ballot.effect["afterConflictId"].as_str().ok_or(INVALID)?;
        let source = ballot.effect["sourceId"].as_str().ok_or(INVALID)?;
        let winner = ballot.effect["actorSeat"].as_str().ok_or(INVALID)?;
        let turn = self.snapshot["turn"].as_u64().ok_or(INVALID)?;
        let sequence = self.next_event_sequence()?;
        let mut serial = ballot.serial;
        self.append_public_event(
            actor,
            if passed {
                "The measure passes."
            } else {
                "The measure fails."
            }
            .into(),
            sequence,
        );
        let outcome = if passed { "pass" } else { "fail" };
        for effect in ballot.effect["spec"][outcome].as_array().ok_or(INVALID)? {
            let amount = effect["amount"].as_i64().ok_or(INVALID)?;
            let kind = effect["kind"].as_str().ok_or(INVALID)?;
            if kind == "actorInfluence" {
                let faction = self.snapshot["factions"]
                    .as_array_mut()
                    .ok_or(INVALID)?
                    .iter_mut()
                    .find(|seat| seat["seatId"] == winner)
                    .ok_or(INVALID)?;
                let rating = faction["influenceRating"].as_i64().ok_or(INVALID)?;
                faction["influenceRating"] = rating.checked_add(amount).ok_or(INVALID)?.into();
            } else {
                let influence = self.snapshot["babylon5Influence"].as_i64().ok_or(INVALID)?;
                self.snapshot["babylon5Influence"] =
                    influence.checked_add(amount).ok_or(INVALID)?.into();
            }
            let record = vote_benefit(kind, serial, amount, turn, winner, conflict_id, source);
            self.append_action_record("operations", record);
            serial = serial
                .checked_add(1)
                .filter(|next| *next < MAX_SAFE_INTEGER)
                .ok_or(INVALID)?;
        }
        let fields = self.snapshot.as_object_mut().ok_or(INVALID)?;
        fields.shift_remove("voteRound");
        fields.shift_remove("councilVoteEffect");
        self.finish_basic_resolution_reward(actor, conflict_id, sequence, serial)
    }
}
pub(crate) struct ResolutionVoteAward<'a> {
    pub(crate) conflict: &'a str,
    pub(crate) actor: &'a str,
    pub(crate) turn: u64,
    pub(crate) start: u64,
    pub(crate) tension: i64,
    pub(crate) result: Option<u64>,
    pub(crate) benefits: Vec<&'a Value>,
}

fn vote_benefit(
    kind: &str,
    serial: u64,
    amount: i64,
    turn: u64,
    actor: &str,
    conflict: &str,
    source: &str,
) -> Value {
    if kind == "actorInfluence" {
        json!({"id":format!("op-{serial}"),"kind":"gainInfluence","effectPhase":"resolution",
            "effectTurn":turn,"seatId":actor,"amount":amount,"reversible":true,"reversed":false,
            "conflictId":conflict,"sourceInstanceId":source,"homeworldCandidates":[]})
    } else {
        json!({"id":format!("op-{serial}"),"reversible":true,"reversed":false,
            "conflictId":conflict,"kind":"babylonInfluence","seatId":actor,"amount":amount})
    }
}

impl ResidentMatch {
    pub(crate) fn resolution_vote_awards(&self) -> Option<Vec<ResolutionVoteAward<'_>>> {
        let mut eligible: Vec<_> = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .filter_map(|conflict| {
                self.resolution_vote_reward(conflict)
                    .map(|rule| (conflict, rule))
            })
            .collect();
        if eligible.is_empty() {
            return Some(Vec::new());
        }
        eligible.sort_by_key(|(conflict, _)| {
            (
                conflict["resolvedTurn"].as_u64(),
                conflict["resolveFirst"] != true,
            )
        });
        let mut events = self.snapshot["events"].as_array()?.iter();
        let operations = self.snapshot["operations"].as_array()?;
        let factions = self.snapshot["factions"].as_array()?;
        let serial_limit = self.snapshot["nextSerial"].as_u64()?;
        let mut awards = Vec::new();
        for (conflict, rule) in eligible {
            let id = conflict["id"].as_str()?;
            let actor = conflict["initiatorSeat"].as_str()?;
            let source = conflict["cardInstanceId"].as_str()?;
            let (definition, _) = self.basic_conflict_card_behavior(source)?;
            let name =
                factions.iter().find(|seat| seat["seatId"] == actor)?["displayName"].as_str()?;
            let title = definition["name"].as_str()?;
            let reward = format!("{name} receives the conflict reward from {title}.");
            let start = events
                .find(|event| event["type"] == "public" && event["summary"] == reward)?["sequence"]
                .as_u64()?
                .checked_sub(1)?;
            let turn = conflict["resolvedTurn"].as_u64()?;
            let mut benefits = Vec::new();
            let result = if self.snapshot["councilVoteEffect"]["afterConflictId"] == id {
                None
            } else {
                let event = events.find(|event| {
                    event["type"] == "public"
                        && matches!(
                            event["summary"].as_str(),
                            Some("The measure passes." | "The measure fails.")
                        )
                })?;
                let list = if event["summary"] == "The measure passes." {
                    "pass"
                } else {
                    "fail"
                };
                let mut entries = operations
                    .iter()
                    .filter(|op| op["conflictId"] == id && op["kind"] != "directedChange");
                let mut previous: Option<u64> = None;
                for effect in rule.spec[list].as_array()? {
                    let op = entries.next()?;
                    let serial = op["id"]
                        .as_str()?
                        .strip_prefix("op-")?
                        .parse::<u64>()
                        .ok()?;
                    let expected = vote_benefit(
                        effect["kind"].as_str()?,
                        serial,
                        effect["amount"].as_i64()?,
                        turn,
                        actor,
                        id,
                        source,
                    );
                    if serial >= serial_limit
                        || previous.is_some_and(|serial_before| serial != serial_before + 1)
                        || *op != expected
                    {
                        return None;
                    }
                    previous = Some(serial);
                    benefits.push(op);
                }
                if entries.next().is_some() {
                    return None;
                }
                Some(event["sequence"].as_u64()?)
            };
            awards.push(ResolutionVoteAward {
                conflict: id,
                actor,
                turn,
                start,
                tension: rule.tension,
                result,
                benefits,
            });
        }
        Some(awards)
    }

    pub(crate) fn resolution_vote_influence(&self, actor: &str, turn: u64) -> Option<i64> {
        self.resolution_vote_awards()?
            .into_iter()
            .filter(|award| award.actor == actor && award.turn == turn)
            .flat_map(|award| award.benefits)
            .filter(|op| op["kind"] == "gainInfluence")
            .try_fold(0i64, |total, op| total.checked_add(op["amount"].as_i64()?))
    }
}
