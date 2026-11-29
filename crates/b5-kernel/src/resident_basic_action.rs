use crate::influence_payment::{
    consume_scheduled_temporary, influence_split, ordinary_payment_receipt, plan_basic_spend,
};
use crate::resident_action_start::FirstAction;
use crate::resident_conflict_resolution::BasicConflictResolution;
use crate::resident_corporation_payment::{
    ApplicationContext, CorporateApplication, PaymentCommandFrame, PaymentInterruption,
    plan_corporation_payment, settle_corporation_payment, suspend_corporation_payment,
    suspend_corporation_refusal,
};
use crate::resident_crusade::crusade_draw_record;
use crate::resident_damage::{
    BasicHeal, basic_heal_action, basic_heal_native_records, isa_repair_action, repair_action,
    subtract_repair_damage,
};
use crate::resident_event::{BasicEvent, BasicReplacement, is_basic_action_event_benefit};
use crate::resident_finish::AUTOMATIC_CHOICE;
use crate::resident_setup::SetupBoard;
use crate::resident_sponsorship::{
    basic_sponsorship_cost, enter_sponsored_card, marked_sponsorships, response_prompt,
    sponsorship_construction_discount, sponsorship_race_discount, sponsorship_records,
};
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const BUILD_COST: i64 = 3;
const ACTION_FIELDS: [&str; 4] = [
    "paymentReceipts",
    "nativeCharacterRotations",
    "sourceActions",
    "nativeCharacterActions",
];

pub(crate) struct ActionBoard {
    pub(crate) cursor: usize,
    pub(crate) seat: usize,
    pub(crate) sequence: u64,
    pub(crate) serial: u64,
}

#[derive(Default)]
pub(crate) struct PaidActions<'a> {
    by_actor: HashMap<&'a str, (i64, i64)>,
    temporary: HashMap<&'a str, i64>,
    rotated: HashSet<&'a str>,
}

impl PaidActions<'_> {
    pub(crate) fn applied(&self, actor: &str) -> i64 {
        self.by_actor.get(actor).map_or(0, |(applied, _)| *applied)
    }

    pub(crate) fn temporary(&self, actor: &str) -> i64 {
        self.temporary.get(actor).copied().unwrap_or(0)
    }

    pub(crate) fn builds(&self, actor: &str) -> i64 {
        self.by_actor.get(actor).map_or(0, |(_, builds)| *builds)
    }

    pub(crate) fn rotated(&self, source: &str) -> bool {
        self.rotated.contains(source)
    }
}

struct CreditChipUse<'a> {
    actor: &'a str,
    host: &'a str,
    rotation: u64,
    chips: u64,
}

struct SponsorshipPayments<'a> {
    receipts: Vec<&'a Value>,
    credit_payments: usize,
    credit_uses: Vec<CreditChipUse<'a>>,
    current: PaidActions<'a>,
}

enum BasicActionContinuation {
    Action {
        cursor: usize,
        prompt: FirstAction,
    },
    Draw {
        prompt: Value,
        resolution: BasicConflictResolution,
    },
}

pub(crate) fn write_basic_application(
    seat: &mut Value,
    turn: u64,
    applied: Value,
) -> Result<(), KernelError> {
    let total = applied
        .as_i64()
        .zip(seat["appliedInfluence"].as_i64())
        .and_then(|(next, previous)| next.checked_sub(previous))
        .zip(seat["continuityApplication"]["applied"].as_i64())
        .and_then(|(increment, paid)| paid.checked_add(increment))
        .ok_or(KernelError::InvalidSnapshot("continuity application"))?;
    seat["appliedInfluence"] = applied;
    seat["continuityApplication"] = json!({"turn":turn,"applied":total});
    Ok(())
}

fn action_records(
    actor: &str,
    (source, generation): (&str, u64),
    serial: u64,
    sequence: u64,
    kind: &str,
    cost: i64,
    turn: u64,
    payment_key: String,
) -> [Value; 4] {
    let rotation = serial + u64::from(cost > 0);
    let action_id = format!("card-action-{}", rotation + 1);
    [
        json!({
            "id":format!("payment-{serial}"),"actor":actor,"payer":actor,
            "amount":cost,"ordinary":cost,"temporary":0,"restricted":[],
            "turn":turn,"sequence":sequence,"characterId":source,"characterGeneration":generation,
            "actionKey":payment_key,"refunded":false,
        }),
        json!({"id":source,"generation":generation,"turn":turn,"sequence":rotation}),
        json!({"id":action_id,"sourceId":source,"generation":generation,"turn":turn,"rotationSequence":rotation,
            "key":kind,"canceled":false,"preserved":false}),
        json!({"actor":actor,"id":source,"generation":generation,"kind":kind,"paymentKey":payment_key,
            "turn":turn,"actionId":action_id,"rotationSequence":rotation}),
    ]
}

fn build_operation(actor: &str, serial: u64) -> Value {
    build_operation_after_rotation(actor, serial + 1)
}

fn build_operation_after_rotation(actor: &str, rotation: u64) -> Value {
    json!({"id":format!("op-{}",rotation+2),"kind":"buildInfluence","seatId":actor,"amount":1,
        "reversible":false,"reversed":false,"irreversibility":"Building influence is protected."})
}

fn sheridan_generation_operation(actor: &str, card: &str, turn: u64, serial: u64, receipt: u64) -> Value {
    json!({"id":format!("op-{receipt}"),"reversible":true,"reversed":false,
        "kind":"conflictGeneration","seatId":actor,"amount":1,"effectTurn":turn,
        "generatedConflicts":[{"id":format!("conflict-{serial}"),"cardId":card,"generation":1}]})
}

pub(crate) struct OrdinaryVoter {
    pub(crate) id: String,
    pub(crate) seat: String,
    pub(crate) name: String,
    race: String,
    ballot_name: Option<String>,
    ambassador: Value,
    weight: i64,
    cancellations: Vec<(String, String, u64)>,
}

pub(crate) struct OrdinaryVote {
    pub(crate) voters: Vec<OrdinaryVoter>,
    league: Vec<OrdinaryVoter>,
    controllers: Value,
    pub(crate) isa: bool,
}

impl OrdinaryVote {
    pub(crate) fn electorate(&self, league: bool) -> &[OrdinaryVoter] {
        if league { &self.league } else { &self.voters }
    }

    fn recorded_council_votes(&self, round: &Value) -> Option<Value> {
        let votes = Self::recorded_votes(&self.voters, round)?;
        let (yes, no) = Self::tally(&self.voters, &votes)?;
        (yes == no).then_some(votes)
    }

    fn recorded_votes(voters: &[OrdinaryVoter], round: &Value) -> Option<Value> {
        let yes = round["yesAmbassadors"].as_array()?;
        let no = round["noAmbassadors"].as_array();
        let votes = voters
            .iter()
            .map(|voter| {
                let answer = if yes.contains(&voter.ambassador) {
                    "yes"
                } else if no.is_some_and(|no| no.contains(&voter.ambassador)) {
                    "no"
                } else {
                    "abstain"
                };
                (voter.id.clone(), answer.into())
            })
            .collect::<serde_json::Map<String, Value>>();
        Some(Value::Object(votes))
    }

    pub(crate) fn round(&self, votes: &Value, council: Option<&Value>, id: &str) -> Value {
        if self.isa {
            return json!({"id":id,"kind":"isa","phase":"ballot","yesAmbassadors":[]});
        }
        let council_votes = council.unwrap_or(votes);
        let league_ballots = council.into_iter().flat_map(|_| &self.league);
        let ambassadors = |answer: &str| {
            self.voters
                .iter()
                .filter(|voter| council_votes[&voter.id] == answer)
                .chain(
                    league_ballots
                        .clone()
                        .filter(|voter| votes[&voter.id] == answer),
                )
                .map(|voter| voter.ambassador.clone())
                .collect::<Vec<_>>()
        };
        let league_seats = league_ballots
            .clone()
            .map(|voter| (voter.id.clone(), voter.seat.clone().into()))
            .collect::<serde_json::Map<String, Value>>();
        let mut round = json!({"id":id,"kind":"council","phase":"ballot","yesAmbassadors":ambassadors("yes"),
            "abstentionIds":[],"raceAbstentions":[],"leagueBallotSeats":league_seats,"voteControllers":self.controllers});
        let no = ambassadors("no");
        if !no.is_empty() {
            round["noAmbassadors"] = json!(no);
        }
        if council.is_some() {
            let mut races = HashSet::new();
            let no_races: Vec<_> = self
                .voters
                .iter()
                .filter(|voter| council_votes[&voter.id] == "no" && races.insert(&voter.race))
                .map(|voter| &voter.race)
                .collect();
            round["noRaces"] = json!(no_races);
        }
        round
    }

    pub(crate) fn prompt(
        &self,
        votes: &Value,
        league: bool,
        index: usize,
        id: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let electorate = self.electorate(league);
        let voter = electorate.get(index)?;
        let order: Vec<_> = electorate.iter().map(|voter| &voter.id).collect();
        let body = if self.isa {
            "ISA vote: yes, no, or abstain.".to_owned()
        } else if league {
            format!(
                "League tie-break: {}: yes, no, or abstain.",
                voter.ballot_name.as_deref()?
            )
        } else {
            "Council vote: yes, no, or abstain.".to_owned()
        };
        let entries: serde_json::Map<String, Value> = voter
            .cancellations
            .iter()
            .map(|(id, _, generation)| (id.clone(), (*generation).into()))
            .collect();
        let mut options = vec![
            json!({"id":"yes","label":"Yes"}),
            json!({"id":"no","label":"No"}),
            json!({"id":"abstain","label":"Abstain"}),
        ];
        if !self.isa {
            options.extend(voter.cancellations.iter().map(|(id, name, _)| json!({
                "id":format!("cancel-vote:{id}"),"label":format!("Discard {name} to cancel the vote"),
            })));
        }
        Some(json!({
            "chooserSeat":voter.seat,"kind":"vote","optional":false,"visibility":"public",
            "prompt":body,
            "publicPrompt":format!("{0} is casting the vote of {0}.", voter.name),
            "options":options,
            "min":1,"max":1,"resume":{"flow":"vote","order":order,"index":index,"votes":votes,"isa":self.isa,
                "league":league,"playerVote":false,"voteRoundId":id,"ballotSeat":voter.seat,"cancelEntries":entries},
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    pub(crate) fn tally(electorate: &[OrdinaryVoter], votes: &Value) -> Option<(i64, i64)> {
        electorate
            .iter()
            .try_fold((0i64, 0i64), |(yes, no), voter| {
                Some(match votes[&voter.id].as_str()? {
                    "yes" => (yes.checked_add(voter.weight)?, no),
                    "no" => (yes, no.checked_add(voter.weight)?),
                    "abstain" => (yes, no),
                    _ => return None,
                })
            })
    }
}

impl ResidentMatch {
    fn declared_basic_vote_count(&self) -> Option<usize> {
        let count = self.snapshot["eventPlays"]
            .as_array()?
            .iter()
            .filter(|play| {
                self.basic_vote_declaration_key(
                    &self.snapshot["instances"]
                        [play["sourceInstanceId"].as_str().unwrap_or_default()],
                )
                .is_some()
            })
            .count();
        Some(count)
    }

    fn has_pending_council_response(&self) -> bool {
        let pending = &self.snapshot["pending"];
        pending["kind"] == "response"
            && matches!(
                pending["resume"]["trigger"].as_str(),
                Some("duringCouncilVote" | "councilVotePassed")
            )
    }

    pub(crate) fn basic_action_board(&self) -> Option<ActionBoard> {
        if !self.supports_setup_board(SetupBoard::Actions) || self.snapshot["substep"] != "actions"
        {
            self.trace_gameplay_gate("action.board.checkpoint");
            return None;
        }
        let turn = self.snapshot["turn"].as_u64()?;
        let seats = self.snapshot["factions"].as_array()?;
        let initiative = self.snapshot["initiative"].as_array()?;
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .filter(|value| *value <= MAX_SAFE_INTEGER)?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let actor = initiative.get(cursor)?.as_str()?;
        if seats.len() < 2
            || initiative.len() != seats.len()
            || self.snapshot["actionOpportunitySeat"] != actor
        {
            return None;
        }
        let unique: HashSet<_> = initiative.iter().filter_map(Value::as_str).collect();
        let passes = self.snapshot["passMarks"].as_array()?;
        let passed: HashSet<_> = passes.iter().filter_map(Value::as_str).collect();
        if unique.len() != seats.len()
            || passes.len() != passed.len()
            || !passed.is_subset(&unique)
            || passed.len() == seats.len()
        {
            return None;
        }
        let payments = self.snapshot["paymentReceipts"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let Some(paid) = self.validated_paid_actions(payments, serial, sequence) else {
            self.trace_gameplay_gate("action.board.payments");
            return None;
        };
        let sponsorships = self.snapshot["ongoingSponsorships"]
            .as_array()
            .map_or(0, Vec::len);
        let pending = &self.snapshot["pending"];
        let council_response = self.has_pending_council_response();
        let responding = pending["kind"] == "response" && !council_response;
        let retrieving = pending["resume"]["trigger"] == "discardRetrieve";
        if retrieving != self.snapshot.get("pendingDiscardRetrieval").is_some() {
            return None;
        }
        let voting = pending["kind"] == "vote" || council_response;
        let declaring = pending["resume"]["flow"] == "card-play-negation";
        if declaring != self.snapshot.get("cardPlayWindow").is_some() {
            return None;
        }
        if voting != self.snapshot.get("voteRound").is_some() {
            return None;
        }
        let response_index = usize::try_from(self.snapshot["responseIndex"].as_u64()?).ok()?;
        let attaching = self.snapshot["pending"]["kind"] == "attach-enhancement";
        let completed = sponsorships
            .checked_sub(usize::from(attaching))?
            .checked_add(self.top_recovery_history_count()?)?;
        let prior_vote_windows = self.declared_basic_vote_count()?;
        let triggers = usize::try_from(self.snapshot["triggerSerial"].as_u64()?).ok()?;
        if !(completed..=completed + prior_vote_windows.saturating_mul(2 * seats.len() + 1))
            .contains(&triggers)
            || (council_response && triggers == completed)
        {
            return None;
        }
        if retrieving {
            let chooser = initiative.get(response_index)?.as_str()?;
            self.basic_recovery_response(actor, chooser, sequence, serial)?;
        } else if responding {
            let latest = self.snapshot["ongoingSponsorships"].as_array()?.last()?;
            let chooser = initiative.get(response_index)?.as_str()?;
            if latest["actor"] != actor
                || !self.valid_sponsorship_response_events(
                    &initiative[..response_index],
                    latest["sequence"].as_u64()?.checked_add(
                        1 + u64::from(latest["targetId"].as_str().is_some_and(|target| {
                            let card = &self.snapshot["instances"][target];
                            self.basic_attached_flagship(target, card).is_some()
                                || self
                                    .basic_attached_character_enhancement(target, card)
                                    .is_some()
                        })),
                    )?,
                    sequence,
                )
                || self.snapshot["activeSeat"] != chooser
                || self.snapshot["responseQueue"] != self.snapshot["initiative"]
                || self.snapshot["resumeStack"]
                    != json!([{"type":"after-action","actor":actor,"substantive":true}])
            {
                return None;
            }
        } else if (self.snapshot["activeSeat"] != actor
            && !voting
            && !declaring
            && self.basic_superfleet_discard_choices().is_none())
            || (council_response && self.snapshot["responseQueue"] != self.snapshot["initiative"])
            || (!council_response && self.snapshot["responseQueue"] != json!([]))
            || self.snapshot["resumeStack"]
                != if attaching || voting || self.snapshot.get("immediateDeclaration").is_some() {
                    json!([{"type":"after-action","actor":actor,"substantive":true}])
                } else {
                    json!([])
                }
            || (council_response && response_index >= seats.len())
            || (!council_response
                && (prior_vote_windows == 0
                    && response_index != if completed == 0 { 0 } else { seats.len() }
                    || prior_vote_windows > 0
                        && response_index != 0
                        && response_index != seats.len()))
        {
            self.trace_gameplay_gate("action.board.response");
            return None;
        }
        let chance_records = self.snapshot["actionChances"].as_object()?;
        let last_chances = self.snapshot["lastChanceSequence"].as_object()?;
        let ordinals = self.snapshot["actionOrdinal"].as_object()?;
        if ![chance_records, last_chances, ordinals]
            .into_iter()
            .all(|entries| entries.keys().all(|id| unique.contains(id.as_str())))
            || chance_records.len() != last_chances.len()
        {
            return None;
        }
        let held_ready_rotations = self.validate_ready_skips(turn)?;
        let mut acting_index = None;
        for (index, seat) in seats.iter().enumerate() {
            let id = seat["seatId"].as_str()?;
            let ambassador = seat["ambassadorInstanceId"].as_str()?;
            if !unique.contains(id)
                || self.snapshot["openingsSelected"][id] != true
                || seat["conflictDeclared"] != true
            {
                return None;
            }
            let card = &self.snapshot["instances"][ambassador];
            let spent = paid.applied(id);
            let (_, lost_applied) = self.basic_action_influence_losses(id, turn)?;
            let applied = spent
                .checked_sub(paid.temporary(id))?
                .checked_sub(lost_applied)?
                .checked_sub(self.restored_applied(id, turn)?)?
                .checked_sub(self.reversed_forced_applied(id, turn)?)?
                .checked_add(self.forced_applied(id, turn)?)?;
            let builds = paid.builds(id);
            let has_sponsored = self.snapshot["sponsoredCardHistory"]
                .as_array()
                .is_some_and(|history| history.iter().any(|record| record["playerSeat"] == id));
            let rating = seat["beginningTurnRating"]["rating"].as_i64()?;
            if seat["beginningTurnRating"] != json!({"turn":turn,"rating":rating})
                || seat["influenceRating"].as_i64()
                    != rating
                        .checked_add(builds)?
                        .checked_add(self.basic_event_influence(id, turn)?)
                || seat["appliedInfluence"] != applied
                || seat["continuityApplication"] != json!({"turn":turn,"applied":spent})
                || card["rotated"]
                    != (paid.rotated(ambassador)
                        || self.ambassador_participated(ambassador)
                        || self.basic_damage_rotation(ambassador)
                        || (card["rotated"] == true && held_ready_rotations.contains(ambassador))
                        || self.active_lead_record(ambassador).is_some())
                || seat.get("bankedSponsorshipDiscount").is_some() != has_sponsored
                || card.get("rotationPurpose").is_some()
                    != self
                        .basic_development_rotation_purpose(ambassador)
                        .is_some()
                || ordinals
                    .get(id)
                    .is_some_and(|ordinal| !ordinal.as_u64().is_some_and(|n| n < MAX_SAFE_INTEGER))
            {
                self.trace_gameplay_gate("action.board.faction");
                return None;
            }
            if let Some(chance) = chance_records.get(id) {
                let count = chance["count"]
                    .as_u64()
                    .filter(|count| (1..MAX_SAFE_INTEGER).contains(count))?;
                let last = last_chances.get(id)?.as_u64()?;
                let recorded_turn = chance["turn"]
                    .as_u64()
                    .filter(|recorded| (1..=turn).contains(recorded))?;
                if *chance != json!({"turn":recorded_turn,"count":count})
                    || last > sequence
                    || (passed.contains(id) && seat["lastPassSequence"] != last)
                    || seat["lastSubstantiveSequence"].as_u64()? > last
                    || seat["lastPassSequence"]
                        .as_u64()
                        .is_some_and(|pass| pass > last)
                {
                    return None;
                }
            } else if builds > 0 || passed.contains(id) || seat.get("lastPassSequence").is_some() {
                return None;
            }
            if id == actor {
                acting_index = Some(index);
            }
        }
        Some(ActionBoard {
            cursor,
            seat: acting_index?,
            sequence,
            serial,
        })
    }

    pub(crate) fn validated_paid_actions<'a>(
        &'a self,
        payments: &'a [Value],
        next_serial: u64,
        sequence: u64,
    ) -> Option<PaidActions<'a>> {
        self.validate_basic_leadership()?;
        self.top_recovery_history_count()?;
        let turn = self.snapshot["turn"].as_u64()?;
        if turn > 1 {
            return self.validated_round_developments(payments, next_serial, sequence, turn);
        }
        let native = self.snapshot["nativeCharacterActions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let common_good = self.basic_non_action_rotations()?;
        let reversed_rotations = self.marked_event_rotations(true)?;
        let rotations: Vec<_> = self.snapshot["nativeCharacterRotations"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|record| {
                !common_good
                    .iter()
                    .chain(&reversed_rotations)
                    .any(|(id, turn, serial)| {
                        record["id"] == *id
                            && record["turn"] == *turn
                            && record["sequence"] == *serial
                    })
            })
            .collect();
        if rotations.len() != native.len() {
            return None;
        }
        let source_actions: Vec<_> = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| {
                if action["key"]
                    .as_str()
                    .is_some_and(|key| key.starts_with("recovery:"))
                {
                    return false;
                }
                let Some(source) = action["sourceId"].as_str() else {
                    return true;
                };
                let card = &self.snapshot["instances"][source];
                !matches!(
                    action["key"].as_str(),
                    Some("support" | "oppose" | "attack")
                ) || (self.basic_fleet_entry(source, card).is_none()
                    && self.basic_location_entry(source, card).is_none())
            })
            .collect();
        for field in ACTION_FIELDS
            .into_iter()
            .filter(|field| !matches!(*field, "paymentReceipts" | "nativeCharacterRotations"))
        {
            let count = if field == "sourceActions" {
                source_actions.len()
            } else {
                self.snapshot[field].as_array().map_or(0, Vec::len)
            };
            if count != native.len() {
                return None;
            }
        }
        let mut paid = PaidActions::default();
        paid.rotated
            .extend(common_good.iter().map(|(id, _, _)| *id));
        let awards = self.resolution_vote_awards()?;
        let influence_awards = self.resolution_influence_operations()?;
        let operations: Vec<_> = self.snapshot["operations"]
            .as_array()?
            .iter()
            .filter(|operation| {
                operation["kind"] != "uniqueUse"
                    && !is_basic_action_event_benefit(operation)
                    && !influence_awards.contains(operation)
                    && !awards.iter().any(|award| {
                        award.benefits.contains(operation)
                            || (operation["kind"] == "directedChange"
                                && operation["conflictId"] == award.conflict)
                    })
            })
            .collect();
        let mut build_count = 0;
        let mut sponsor_count = 0;
        let mut entries = Vec::<(u64, &str)>::new();
        let mut limited = HashSet::new();
        let mut prior_serial = 0;
        let mut prior_sequence = None;
        let event_payments = self.validated_event_payments(payments)?;
        for payment in &event_payments {
            let payer = payment["payer"].as_str()?;
            let (total, _) = paid.by_actor.entry(payer).or_default();
            *total = total.checked_add(payment["amount"].as_i64()?)?;
            let temporary = paid.temporary.entry(payer).or_default();
            *temporary = temporary.checked_add(payment["temporary"].as_i64().unwrap_or(0))?;
        }
        let mut payments = payments
            .iter()
            .filter(|payment| !event_payments.contains(payment));
        for (index, action) in native.iter().enumerate() {
            let kind = action["kind"].as_str()?;
            if matches!(kind, "participate" | "attack" | "lead") {
                continue;
            }
            let actor = action["actor"].as_str()?;
            let source = action["id"].as_str()?;
            let ongoing = &self.snapshot["ongoingSponsorships"][sponsor_count];
            let free = kind == "sponsor" && ongoing["paid"] == 0;
            let payment = if free { None } else { Some(payments.next()?) };
            let paid_at = payment.unwrap_or(ongoing)["sequence"].as_u64()?;
            let rotation = action["rotationSequence"].as_u64()?;
            let serial = rotation.checked_sub(u64::from(!free))?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            if serial <= prior_serial
                || serial.checked_add(2)? >= next_serial
                || prior_sequence.is_some_and(|prior| paid_at <= prior)
                || paid_at >= sequence
                || seat["ambassadorInstanceId"] != source
                || self.snapshot["instances"][source]["rotationSequence"] != rotation
            {
                return None;
            }
            let built = match kind {
                "build" => {
                    let latest_event = self.snapshot["eventPlays"]
                        .as_array()?
                        .iter()
                        .filter(|play| play["playerSeat"] == actor)
                        .filter_map(|play| play["sequence"].as_u64())
                        .max()
                        .unwrap_or_default();
                    if *operations.get(build_count)? != &build_operation(actor, serial)
                        || serial + 3 >= next_serial
                        || seat["lastSubstantiveSequence"] != (paid_at + 1).max(latest_event)
                    {
                        return None;
                    }
                    build_count += 1;
                    true
                }
                "sponsor" => false,
                _ => return None,
            };
            let cost = if built {
                BUILD_COST
            } else {
                let target = ongoing["targetId"].as_str()?;
                let card = &self.snapshot["instances"][target];
                let definition_id = card["definitionId"].as_str()?;
                let definition = self.event_catalog.as_deref()?.get(definition_id)?;
                let printed = basic_sponsorship_cost(
                    definition,
                    self.snapshot["manifest"]["rulesetId"].as_str()?,
                    &seat["race"],
                )?;
                let construction = sponsorship_construction_discount(ongoing)?;
                let race_discount = sponsorship_race_discount(ongoing)?;
                let cost = printed
                    .checked_sub(construction)
                    .and_then(|price| price.checked_sub(race_discount))
                    .filter(|cost| *cost >= 0)?;
                let [history, mut ongoing_record] =
                    sponsorship_records(actor, target, definition_id, paid_at, cost, 1);
                if construction > 0 {
                    ongoing_record["constructionDiscount"] = construction.into();
                }
                if race_discount > 0 {
                    ongoing_record["raceDiscount"] = race_discount.into();
                }
                if ongoing != &ongoing_record
                    || self.snapshot["sponsoredCardHistory"][sponsor_count] != history
                    || (card["zone"] != "support"
                        && self.retired_succession_character(target, card).is_none())
                    || card["ownerSeat"] != actor
                    || (definition["identityClass"] == "limited"
                        && !limited.insert(definition["identityKey"].as_str()?))
                    || self.snapshot["bannedIdentityKeys"]
                        .as_array()?
                        .contains(&definition["identityKey"])
                {
                    return None;
                }
                let name = definition["name"].as_str()?;
                entries.push((paid_at, name));
                sponsor_count += 1;
                cost
            };
            let key = action["paymentKey"].as_str()?.to_owned();
            let parsed: Value = serde_json::from_str(&key).ok()?;
            if parsed != json!([1, actor, parsed[2].as_u64()?, source, 1, 0, null, kind]) {
                return None;
            }
            let records = action_records(actor, (source, 1), serial, paid_at, kind, cost, 1, key);
            if !paid.rotated.insert(source)
                || seat["beginningTurnRating"]["rating"].as_i64()? < cost
                || free != (cost == 0)
                || payment.is_some_and(|payment| payment != &records[0])
                || ACTION_FIELDS
                    .iter()
                    .zip(records)
                    .skip(1)
                    .any(|(field, expected)| {
                        if *field == "nativeCharacterRotations" {
                            *rotations[index] != expected
                        } else if *field == "sourceActions" {
                            *source_actions[index] != expected
                        } else {
                            self.snapshot[*field][index] != expected
                        }
                    })
            {
                return None;
            }
            let (total, builds) = paid.by_actor.entry(actor).or_default();
            *total = total.checked_add(cost)?;
            *builds = builds.checked_add(i64::from(built))?;
            prior_serial = serial;
            prior_sequence = Some(paid_at);
        }
        let mut marks = marked_sponsorships(sponsor_count).as_array()?.clone();
        marks.extend(self.basic_event_marks()?);
        marks.extend(self.basic_conflict_marks(self.snapshot["conflicts"].as_array()?)?);
        marks.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        if payments.next().is_some()
            || build_count != operations.len()
            || ["ongoingSponsorships", "sponsoredCardHistory"]
                .iter()
                .any(|key| self.snapshot[*key].as_array().map_or(0, Vec::len) != sponsor_count)
            || self.snapshot["everEnteredNames"] != json!(self.validated_entered_names(entries)?)
            || self.snapshot["observedMarkedPlays"] != json!(marks)
        {
            return None;
        }
        Some(paid)
    }

    fn sponsorship_payments<'a>(
        &'a self,
        payments: &'a [Value],
        next_serial: u64,
        sequence: u64,
        turn: u64,
    ) -> Option<SponsorshipPayments<'a>> {
        let records = self.snapshot["ongoingSponsorships"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let history = self.snapshot["sponsoredCardHistory"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let actions: Vec<_> = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| action["key"] == "sponsor")
            .collect();
        let seats = self.snapshot["factions"].as_array()?;
        let council_response = self.has_pending_council_response();
        let retrieving = self.snapshot["pending"]["resume"]["trigger"] == "discardRetrieve";
        let responding = self.snapshot["pending"]["kind"] == "response" && !council_response;
        let attaching = self.snapshot["pending"]["kind"] == "attach-enhancement";
        let completed = records
            .len()
            .checked_sub(usize::from(attaching))?
            .checked_add(self.top_recovery_history_count()?)?;
        let vote_windows = self.declared_basic_vote_count()?;
        let triggers = usize::try_from(self.snapshot["triggerSerial"].as_u64()?).ok()?;
        let response_index = usize::try_from(self.snapshot["responseIndex"].as_u64()?).ok()?;
        let expected_index = if completed == 0 { 0 } else { seats.len() };
        if records.len() != history.len()
            || records.len() != actions.len()
            || !(completed..=completed + vote_windows.saturating_mul(2 * seats.len() + 1))
                .contains(&triggers)
            || (council_response && response_index >= seats.len())
            || (!responding
                && !council_response
                && if vote_windows == 0 {
                    response_index != expected_index
                } else {
                    response_index != 0 && response_index != seats.len()
                })
            || (responding && !retrieving && history.last()?["turn"] != turn)
        {
            return None;
        }
        let mut entries = Vec::<(u64, &str)>::new();
        let mut sponsors = HashSet::new();
        let mut limited = HashSet::new();
        let mut targets = HashSet::new();
        let mut result = SponsorshipPayments {
            receipts: Vec::new(),
            credit_payments: 0,
            credit_uses: Vec::new(),
            current: PaidActions::default(),
        };
        let named_entries = self.named_replacement_entries()?;
        let conflict_removals = self.conflict_reversal_history()?;
        let mut previous = (0, 0);
        for ((record, entered), action) in records.iter().zip(history).zip(actions) {
            let actor = record["actor"].as_str()?;
            let target = record["targetId"].as_str()?;
            let card = &self.snapshot["instances"][target];
            if self.sponsored_character_psi(target, card).is_none()
                && self.world_discarded_character(target, card).is_none()
                && self.basic_fleet_entry(target, card).is_none()
                && self.basic_discarded_superfleet(target, card).is_none()
                && self.basic_discarded_credit_chip(target, card).is_none()
                && self
                    .basic_discarded_superfleet_flagship(target, card)
                    .is_none()
                && self.basic_location_entry(target, card).is_none()
                && self.basic_sponsored_group(target, card).is_none()
                && self.basic_retired_fleet_leader(target, card).is_none()
                && self.basic_retired_participant(target, card).is_none()
                && self.retired_succession_character(target, card).is_none()
                && self.basic_attached_flagship(target, card).is_none()
                && self
                    .basic_attached_character_enhancement(target, card)
                    .is_none()
                && self.basic_pending_attachment(target, card).is_none()
            {
                return None;
            }
            let definition_id = card["definitionId"].as_str()?;
            let definition = self.event_catalog.as_deref()?.get(definition_id)?;
            let seat = seats.iter().find(|seat| seat["seatId"] == actor)?;
            let source = action["sourceId"].as_str()?;
            let sponsor = &self.snapshot["instances"][source];
            let entry_turn = entered["turn"].as_u64()?;
            let generation = if seat["ambassadorInstanceId"] == source {
                sponsor["entryGeneration"].as_u64()?
            } else if named_entries.iter().any(|entry| {
                entry.cost > 0
                    && entry.target == source
                    && entry.actor == actor
                    && record["sequence"]
                        .as_u64()
                        .is_some_and(|paid_at| paid_at < entry.sequence)
            }) {
                1
            } else {
                if sponsor["controllerSeat"] != actor {
                    return None;
                }
                if sponsor["zone"] == "innerCircle" {
                    self.sponsored_character_psi(source, sponsor)?;
                } else if sponsor["rowRevision"] == 1 {
                    self.retired_succession_character(source, sponsor)?;
                } else {
                    return None;
                }
                let source_definition = self
                    .event_catalog
                    .as_ref()?
                    .get(sponsor["definitionId"].as_str()?)?;
                let summary = format!(
                    "{} promotes {}.",
                    seat["displayName"].as_str()?,
                    source_definition["name"].as_str()?
                );
                let paid_at = record["sequence"].as_u64()?;
                if !self.snapshot["events"].as_array()?.iter().any(|event| {
                    event["summary"] == summary
                        && event["type"] == "public"
                        && (event["data"]["commandActorSeatId"] == actor
                            || payments.iter().any(|receipt| {
                                receipt["actor"] == actor
                                    && receipt["payer"] == event["data"]["commandActorSeatId"]
                                    && receipt["sequence"]
                                        .as_u64()
                                        .and_then(|sequence| sequence.checked_add(1))
                                        == event["sequence"].as_u64()
                                    && receipt["actionKey"]
                                        .as_str()
                                        .and_then(|key| serde_json::from_str::<Value>(key).ok())
                                        .is_some_and(|key| key[7] == "promote")
                            }))
                        && event["sequence"]
                            .as_u64()
                            .is_some_and(|sequence| sequence <= paid_at)
                }) {
                    return None;
                }
                2
            };
            let paid_at = record["sequence"].as_u64()?;
            let paid_by_sponsor = record["paid"].as_i64()?;
            let printed = basic_sponsorship_cost(
                definition,
                self.snapshot["manifest"]["rulesetId"].as_str()?,
                &seat["race"],
            )?;
            let construction = sponsorship_construction_discount(record)?;
            let race_discount = sponsorship_race_discount(record)?;
            let cost = printed
                .checked_sub(construction)
                .and_then(|price| price.checked_sub(race_discount))
                .filter(|cost| *cost >= 0)?;
            let rotation = action["rotationSequence"].as_u64()?;
            let uncharged = (cost > 0 && paid_by_sponsor == 0)
                .then(|| self.unapplied_credit_for_action(action))
                .flatten();
            let charged = cost > 0 && uncharged.is_none();
            let serial = rotation.checked_sub(u64::from(charged))?;
            let [expected_history, mut expected_record] = sponsorship_records(
                actor,
                target,
                definition_id,
                paid_at,
                paid_by_sponsor,
                entry_turn,
            );
            if construction > 0 {
                expected_record["constructionDiscount"] = construction.into();
            }
            if race_discount > 0 {
                expected_record["raceDiscount"] = race_discount.into();
            }
            if *entered != expected_history
                || *record != expected_record
                || card["ownerSeat"] != actor
                || card["sponsoredAtTurn"] != entry_turn
                || !(1..=turn).contains(&entry_turn)
                || !sponsors.insert((source, entry_turn))
                || !targets.insert(target)
                || paid_at <= previous.0
                || paid_at >= sequence
                || serial <= previous.1
                || rotation.checked_add(1)? >= next_serial
                || seat["bankedSponsorshipDiscount"] != 0
                || self.basic_development_rotation_purpose(source).as_ref()
                    != self.snapshot["instances"][source].get("rotationPurpose")
                || (self.snapshot["bannedIdentityKeys"]
                    .as_array()?
                    .contains(&definition["identityKey"])
                    && !conflict_removals
                        .iter()
                        .any(|removal| removal.payer == target && removal.sequence > paid_at))
                || (definition["identityClass"] == "limited"
                    && !limited.insert(definition["identityKey"].as_str()?))
            {
                return None;
            }
            let name = definition["name"].as_str()?;
            entries.push((paid_at, name));
            let native_actions = self.snapshot["nativeCharacterActions"].as_array()?;
            let native_rotations = self.snapshot["nativeCharacterRotations"].as_array()?;
            let tail = if serial
                .checked_sub(1)
                .is_some_and(|previous| self.basic_payment_creates_corporate_debt(previous))
            {
                serial.checked_sub(1)?
            } else {
                serial
            };
            let payment_id = format!("payment-{tail}");
            let payment = payments.iter().find(|receipt| receipt["id"] == payment_id);
            let prior_native = native_actions
                .iter()
                .find(|native| native["actionId"] == action["id"]);
            let key_text = if charged {
                let receipt = payment?;
                Some(receipt["actionKey"].as_str()?)
            } else if let Some(row) = uncharged {
                Some(row["key"].as_str()?)
            } else {
                prior_native.and_then(|native| native["paymentKey"].as_str())
            };
            if let Some(key_text) = key_text {
                let key: Value = serde_json::from_str(key_text).ok()?;
                let (prior_rotation, prior_id) = self.previous_basic_action(source, rotation)?;
                if key
                    != json!([
                        entry_turn,
                        actor,
                        key[2].as_u64()?,
                        source,
                        generation,
                        prior_rotation,
                        prior_id,
                        "sponsor"
                    ])
                {
                    return None;
                }
            }
            let [receipt, rotation_record, expected_action, native] = action_records(
                actor,
                (source, generation),
                serial,
                paid_at,
                "sponsor",
                if charged { cost } else { 0 },
                entry_turn,
                key_text.unwrap_or_default().to_owned(),
            );
            let retains_rotations = !native_rotations.iter().any(|rotation| {
                rotation["turn"]
                    .as_u64()
                    .is_some_and(|turn| turn > entry_turn + 1)
            });
            let retains_actions = !native_actions.iter().any(|action| {
                action["turn"]
                    .as_u64()
                    .is_some_and(|turn| turn > entry_turn + 1)
            });
            if *action != expected_action
                || (retains_rotations && !native_rotations.contains(&rotation_record))
                || ((retains_actions || prior_native.is_some())
                    && (key_text.is_none() || prior_native != Some(&native)))
            {
                return None;
            }
            if charged {
                let key = key_text?;
                let credit_row = self.snapshot["characterPayments"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|row| row["key"] == key);
                if let Some(row) = credit_row {
                    if *row
                        != json!({"key":key,"actor":actor,"cardId":source,"generation":generation,"remaining":0})
                    {
                        return None;
                    }
                    result.credit_payments += 1;
                }
                let discount = match payment?.get("discount") {
                    Some(value) if credit_row.is_some() => value.as_i64().filter(|discount| {
                        *discount > 0 && discount % 2 == 0 && *discount < cost
                    })?,
                    Some(_) => return None,
                    None => 0,
                };
                let mut amount = 0i64;
                let mut paid_own = 0i64;
                let mut expected_serial = None;
                let mut own = false;
                for row in payments
                    .iter()
                    .filter(|row| row["actor"] == actor && row["actionKey"] == key)
                {
                    let payer = row["payer"].as_str()?;
                    let applied = row["amount"].as_i64().filter(|amount| *amount > 0)?;
                    let id = row["id"]
                        .as_str()?
                        .strip_prefix("payment-")?
                        .parse::<u64>()
                        .ok()?;
                    let (ordinary, temporary) = influence_split(row, applied)?;
                    let mut expected = receipt.clone();
                    expected["id"] = row["id"].clone();
                    expected["amount"] = applied.into();
                    expected["ordinary"] = ordinary.into();
                    expected["temporary"] = temporary.into();
                    expected["payer"] = payer.into();
                    if discount > 0 {
                        expected["discount"] = discount.into();
                    }
                    if row != &expected
                        || own
                        || id > tail
                        || expected_serial.is_some_and(|number| number != id)
                        || (payer != actor
                            && !self.basic_corporate_foreign_receipt(actor, payer, row))
                    {
                        return None;
                    }
                    expected_serial = Some(id.checked_add(
                        1 + u64::from(self.basic_payment_creates_corporate_debt(id)),
                    )?);
                    amount = amount.checked_add(applied)?;
                    own = payer == actor;
                    if own {
                        paid_own = applied;
                    }
                    result.receipts.push(row);
                    if entry_turn == turn {
                        let (previous, _) = result.current.by_actor.entry(payer).or_default();
                        *previous = previous.checked_add(applied)?;
                        let temporary_total = result.current.temporary.entry(payer).or_default();
                        *temporary_total = temporary_total.checked_add(temporary)?;
                    }
                }
                if amount.checked_add(discount)? != cost
                    || paid_own != paid_by_sponsor
                    || expected_serial != serial.checked_add(1)
                {
                    return None;
                }
                if discount > 0 {
                    result.credit_uses.push(CreditChipUse {
                        actor,
                        host: source,
                        rotation,
                        chips: u64::try_from(discount / 2).ok()?,
                    });
                }
            } else if let Some(row) = uncharged {
                let remaining = row["remaining"].as_u64()?;
                let discount = u64::try_from(cost).ok()?.checked_add(remaining)?;
                let key = key_text?;
                if discount % 2 != 0
                    || *row
                        != json!({
                            "key":key,"actor":actor,"cardId":source,"generation":generation,"remaining":remaining
                        })
                {
                    return None;
                }
                result.credit_payments += 1;
                result.credit_uses.push(CreditChipUse {
                    actor,
                    host: source,
                    rotation,
                    chips: discount / 2,
                });
            } else if paid_by_sponsor != 0 {
                return None;
            }
            if entry_turn == turn
                && (sponsor["rotationSequence"] != rotation
                    || !result.current.rotated.insert(source))
            {
                return None;
            }
            previous = (paid_at, serial);
        }
        let sponsorship_receipt_count = payments
            .iter()
            .filter(|receipt| {
                receipt["actionKey"]
                    .as_str()
                    .and_then(|key| serde_json::from_str::<Value>(key).ok())
                    .is_some_and(|key| key[7] == "sponsor")
            })
            .count();
        (self.snapshot["everEnteredNames"] == json!(self.validated_entered_names(entries)?)
            && sponsorship_receipt_count == result.receipts.len())
        .then_some(result)
    }

    fn validated_entered_names<'a>(
        &'a self,
        mut entries: Vec<(u64, &'a str)>,
    ) -> Option<Vec<&'a str>> {
        for entry in self.named_replacement_entries()? {
            let card = &self.snapshot["instances"][entry.incoming];
            let definition = self
                .event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?;
            entries.push((entry.sequence, definition["name"].as_str()?));
        }
        entries.sort_by_key(|(sequence, _)| *sequence);
        let mut entered_names = Vec::<&str>::new();
        for (_, name) in entries {
            if !entered_names
                .iter()
                .any(|prior| prior.to_lowercase() == name.to_lowercase())
            {
                entered_names.push(name);
            }
        }
        Some(entered_names)
    }

    fn validated_round_developments<'a>(
        &'a self,
        payments: &'a [Value],
        next_serial: u64,
        sequence: u64,
        turn: u64,
    ) -> Option<PaidActions<'a>> {
        let mut marks = marked_sponsorships(
            self.snapshot["ongoingSponsorships"]
                .as_array()
                .map_or(0, Vec::len),
        )
        .as_array()?
        .clone();
        let Some(event_marks) = self.basic_event_marks() else {
            self.trace_gameplay_gate("action.payments.event-history");
            return None;
        };
        marks.extend(event_marks);
        let Some(conflict_marks) =
            self.basic_conflict_marks(self.snapshot["conflicts"].as_array()?)
        else {
            self.trace_gameplay_gate("action.payments.conflict-history");
            return None;
        };
        marks.extend(conflict_marks);
        marks.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        if self.snapshot["observedMarkedPlays"] != json!(marks) {
            self.trace_gameplay_gate("action.payments.mark-history");
            return None;
        }
        if self.snapshot["phase"] != "draw" && self.basic_war_history(None).is_none() {
            self.trace_gameplay_gate("action.payments.war-history");
            return None;
        }
        self.round_development_payments(payments, next_serial, sequence, turn)
    }

    pub(crate) fn round_development_payments<'a>(
        &'a self,
        payments: &'a [Value],
        next_serial: u64,
        sequence: u64,
        turn: u64,
    ) -> Option<PaidActions<'a>> {
        let SponsorshipPayments {
            receipts,
            credit_payments,
            mut credit_uses,
            current: mut paid,
        } = self
            .sponsorship_payments(payments, next_serial, sequence, turn)
            .or_else(|| {
                self.trace_gameplay_gate("action.payments.sponsorship");
                None
            })?;
        for payment in self.validated_event_payments(payments)? {
            if payment["turn"] == turn {
                let (total, _) = paid.by_actor.entry(payment["payer"].as_str()?).or_default();
                *total = total.checked_add(payment["amount"].as_i64()?)?;
            }
        }
        let mut promoted = HashSet::new();
        let mut demotions = self
            .world_demotion_receipts()?
            .into_iter()
            .filter(|receipt| receipt["reversed"] == false)
            .map(|receipt| {
                Some((
                    crate::resident_world::demotion_receipt_serial(receipt)?,
                    receipt["targetInstanceId"].as_str()?,
                    receipt["rowReceipt"]["revision"].as_u64()?,
                ))
            })
            .collect::<Option<Vec<_>>>()?;
        demotions.sort_unstable();
        let mut demotions = demotions.into_iter().peekable();
        let mut apply_demotions =
            |serial,
             promoted: &mut HashSet<&'a str>,
             last_demotion: &mut HashMap<&'a str, (u64, u64)>| {
                while let Some((at, target, revision)) = demotions.next_if(|(at, ..)| *at < serial)
                {
                    let previous = last_demotion
                        .get(target)
                        .map_or(0, |(_, revision)| *revision);
                    if previous.checked_add(2)? != revision || !promoted.remove(target) {
                        return None;
                    }
                    last_demotion.insert(target, (at, revision));
                }
                Some(())
            };
        let mut last_demotion = HashMap::new();
        let instances = self.snapshot["instances"].as_object()?;
        let operations: Vec<_> = self.snapshot["operations"]
            .as_array()?
            .iter()
            .filter(|op| op["kind"] == "buildInfluence")
            .collect();
        let mut build_count = 0;
        let mut prior_developments: HashMap<&str, (u64, u64)> = HashMap::new();
        let character_payments = self.snapshot["characterPayments"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut validated_character_payments = credit_payments;
        let source_actions = self.snapshot["sourceActions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        if source_actions.iter().any(|action| {
            !action["key"]
                .as_str()
                .is_some_and(|key| key.starts_with("recovery:"))
                && !matches!(
                    action["key"].as_str(),
                    Some(
                        "build"
                            | "promote"
                            | "support"
                            | "oppose"
                            | "heal"
                            | "repair"
                            | "isa-repair"
                            | "attack"
                            | "sponsor"
                            | "lead"
                            | "activate:default"
                            | "ability"
                    )
                )
        }) {
            return None;
        }
        for action in source_actions
            .iter()
            .filter(|action| action["key"] == "repair")
        {
            for receipt in self.validated_basic_repair(action)?.receipts {
                if !payments.contains(receipt) {
                    return None;
                }
                if action["turn"] == turn {
                    let (total, _) = paid.by_actor.entry(receipt["payer"].as_str()?).or_default();
                    *total = total.checked_add(receipt["amount"].as_i64()?)?;
                }
            }
        }
        for action in source_actions
            .iter()
            .filter(|action| action["key"] == "isa-repair")
        {
            self.validated_isa_repair(action)?;
            let source = action["sourceId"].as_str()?;
            let action_turn = action["turn"].as_u64()?;
            if action_turn == turn && !paid.rotated.insert(source) {
                return None;
            }
            let rotations = self.snapshot["nativeCharacterRotations"].as_array()?;
            let rotation = json!({"id":source,"generation":action["generation"],
                "turn":action_turn,"sequence":action["rotationSequence"]});
            if !rotations.iter().any(|entry| {
                entry["turn"]
                    .as_u64()
                    .is_some_and(|at| at > action_turn + 1)
            }) && !rotations.contains(&rotation)
            {
                return None;
            }
        }
        for (source, rotated_turn, _) in self.basic_non_action_rotations()? {
            if rotated_turn == turn && !paid.rotated.insert(source) {
                return None;
            }
        }
        let (effect_credits, effect_credit_count) =
            self.validate_sheridan_actions(payments, next_serial, turn, &mut paid)?;
        credit_uses.extend(effect_credits);
        validated_character_payments += effect_credit_count;
        let mut inner_circle_actions = HashMap::<&str, Vec<u64>>::new();
        for action in source_actions.iter().filter(|action| {
            matches!(
                action["key"].as_str(),
                Some("build" | "promote" | "sponsor")
            )
        }) {
            let source = action["sourceId"].as_str()?;
            let rotation = action["rotationSequence"].as_u64()?;
            inner_circle_actions
                .entry(source)
                .or_default()
                .push(rotation);
        }
        let named_entries = self.named_replacement_entries()?;
        for entry in named_entries.iter().filter(|entry| entry.cost > 0) {
            if entry.sequence > sequence {
                return None;
            }
            let matched = self.named_replacement_receipts(entry, payments, next_serial)?;
            if entry.turn == turn {
                for receipt in matched {
                    let (applied, _) = paid.by_actor.entry(receipt["payer"].as_str()?).or_default();
                    *applied = applied.checked_add(receipt["amount"].as_i64()?)?;
                }
            }
        }
        let development_actions = source_actions
            .iter()
            .filter(|action| matches!(action["key"].as_str(), Some("build" | "promote")));
        let development_payments = payments
            .iter()
            .filter(|payment| {
                payment.get("characterId").is_some()
                    && !receipts.contains(payment)
                    && !payment["actionKey"]
                        .as_str()
                        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                        .is_some_and(|key| key[7] == "effect")
            })
            .collect::<Vec<_>>();
        let payment_serial = |payment: &Value| -> Option<u64> {
            payment["id"]
                .as_str()?
                .strip_prefix("payment-")?
                .parse()
                .ok()
        };
        let promotion_target =
            |actor: &str,
             name: &str,
             before: u64,
             rotation: u64,
             paid_total: Option<i64>,
             promoted: &HashSet<&'a str>,
             last_demotion: &HashMap<&'a str, (u64, u64)>| {
                let circle_size = 1 + promoted
                    .iter()
                    .filter(|&&id| instances[id]["controllerSeat"] == actor)
                    .count() as i64;
                let catalog = self.event_catalog.as_deref()?;
                let (_, id, card, cost) = self.snapshot["ongoingSponsorships"]
                    .as_array()?
                    .iter()
                    .filter_map(|entry| {
                        Some((
                            entry["targetId"].as_str()?,
                            entry["actor"].as_str()?,
                            entry["sequence"].as_u64()?,
                        ))
                    })
                    .chain(
                        named_entries
                            .iter()
                            .map(|entry| (entry.incoming, entry.actor, entry.sequence)),
                    )
                    .filter_map(|(id, entered_by, entry_sequence)| {
                        let card = instances.get(id)?;
                        if entered_by != actor
                            || !(card["zone"] == "innerCircle"
                                || card["zone"] == "support"
                                    && card.get("rowRevision").is_some()
                                    && self.world_demotion_of(id, card).is_some()
                                || card["zone"] == "removed" && card["rowRevision"] == 1)
                            || promoted.contains(id)
                            || entry_sequence >= before
                        {
                            return None;
                        }
                        let definition = catalog.get(card["definitionId"].as_str()?)?;
                        let cost = definition["printedCost"]
                            .as_i64()?
                            .checked_add(circle_size)?;
                        let deadline = inner_circle_actions
                            .get(id)
                            .into_iter()
                            .flatten()
                            .copied()
                            .filter(|rotation| {
                                last_demotion.get(id).is_none_or(|(at, _)| at < rotation)
                            })
                            .min()
                            .unwrap_or(u64::MAX);
                        (definition["name"] == name
                            && paid_total.is_none_or(|total| total == cost)
                            && deadline > rotation)
                            .then_some((deadline, id, card, cost))
                    })
                    .min_by_key(|(deadline, ..)| *deadline)?;
                if self.sponsored_character_psi(id, card).is_none() {
                    self.retired_succession_character(id, card)?;
                }
                Some((id, cost))
            };
        let mut last_promotion_sequence = 0;
        let mut payment_groups = development_payments
            .chunk_by(|a, b| a["actionKey"] == b["actionKey"])
            .peekable();
        for development_action in development_actions {
            let rotation = development_action["rotationSequence"].as_u64()?;
            apply_demotions(rotation, &mut promoted, &mut last_demotion)?;
            let group_rotation = payment_groups.peek().and_then(|group| {
                let serial = payment_serial(group.last()?)?;
                serial.checked_add(1 + u64::from(self.basic_payment_creates_corporate_debt(serial)))
            });
            if group_rotation != Some(rotation) {
                let source = development_action["sourceId"].as_str()?;
                let action_turn = development_action["turn"].as_u64()?;
                let kind = development_action["key"].as_str()?;
                let is_build = kind == "build";
                let generation = development_action["generation"].as_u64()?;
                let row = self.unapplied_credit_for_action(development_action)?;
                let key_text = row["key"].as_str()?;
                let key = serde_json::from_str::<Value>(key_text).ok()?;
                let actor = row["actor"].as_str()?;
                let seat = self.snapshot["factions"]
                    .as_array()?
                    .iter()
                    .find(|seat| seat["seatId"] == actor)?;
                let card = instances.get(source)?;
                if card["controllerSeat"] != actor
                    || card["entryGeneration"] != generation
                    || (seat["ambassadorInstanceId"] != source && !promoted.contains(source))
                    || action_turn == 0
                    || action_turn > turn
                    || rotation.checked_add(if is_build { 2 } else { 1 })? >= next_serial
                {
                    return None;
                }
                let (last_turn, last_serial) =
                    prior_developments.get(source).copied().unwrap_or_default();
                let (previous_rotation, previous_id) =
                    self.previous_basic_action(source, rotation)?;
                let remaining = row["remaining"].as_u64()?;
                let cost = if is_build {
                    if *operations.get(build_count)?
                        != &build_operation_after_rotation(actor, rotation)
                    {
                        return None;
                    }
                    build_count += 1;
                    BUILD_COST
                } else {
                    if action_turn <= 1 {
                        return None;
                    }
                    let prefix = format!(
                        "{} promotes ",
                        seat["displayName"].as_str().unwrap_or(actor)
                    );
                    let mut event_turn = 0;
                    let (promoted_at, name) =
                        self.snapshot["events"]
                            .as_array()?
                            .iter()
                            .find_map(|event| {
                                if let Some(turn) = event["data"]["initiative"]["turn"].as_u64() {
                                    event_turn = turn;
                                }
                                let event_sequence = event["sequence"].as_u64()?;
                                if event_turn != action_turn
                                    || event_sequence <= last_promotion_sequence
                                    || event["type"] != "public"
                                    || event["data"]["commandActorSeatId"] != actor
                                {
                                    return None;
                                }
                                Some((
                                    event_sequence,
                                    event["summary"]
                                        .as_str()?
                                        .strip_prefix(&prefix)?
                                        .strip_suffix('.')?,
                                ))
                            })?;
                    let (id, cost) = promotion_target(
                        actor,
                        name,
                        promoted_at.checked_sub(1)?,
                        rotation,
                        None,
                        &promoted,
                        &last_demotion,
                    )?;
                    last_promotion_sequence = promoted_at;
                    promoted.insert(id);
                    cost
                };
                let discount = remaining.checked_add(u64::try_from(cost).ok()?)?;
                if action_turn <= last_turn
                    || rotation <= last_serial
                    || discount % 2 != 0
                    || key
                        != json!([
                            action_turn,
                            actor,
                            key[2].as_u64()?,
                            source,
                            generation,
                            previous_rotation,
                            previous_id,
                            kind
                        ])
                    || *row
                        != json!({"key":key_text,"actor":actor,"cardId":source,"generation":generation,"remaining":remaining})
                    || payments
                        .iter()
                        .any(|receipt| receipt["actionKey"] == key_text)
                {
                    return None;
                }
                let [_, rotation_record, action, native] = action_records(
                    actor,
                    (source, generation),
                    rotation,
                    0,
                    kind,
                    0,
                    action_turn,
                    key_text.to_owned(),
                );
                if *development_action != action {
                    return None;
                }
                credit_uses.push(CreditChipUse {
                    actor,
                    host: source,
                    rotation,
                    chips: discount / 2,
                });
                if action_turn == turn {
                    if !paid.rotated.insert(source)
                        || card["rotationSequence"] != rotation
                        || !self.snapshot["nativeCharacterRotations"]
                            .as_array()?
                            .contains(&rotation_record)
                        || !self.snapshot["nativeCharacterActions"]
                            .as_array()?
                            .contains(&native)
                    {
                        return None;
                    }
                    let (_, builds) = paid.by_actor.entry(actor).or_default();
                    *builds = builds.checked_add(i64::from(is_build))?;
                }
                validated_character_payments += 1;
                prior_developments.insert(source, (action_turn, rotation));
                continue;
            }
            let contributions = payment_groups.next()?;
            let payment = contributions.first()?;
            let actor = payment["actor"].as_str()?;
            let source = payment["characterId"].as_str()?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            let paid_turn = payment["turn"].as_u64()?;
            let paid_at = payment["sequence"].as_u64()?;
            let first_serial = payment_serial(payment)?;
            let last_serial = payment_serial(contributions.last()?)?;
            let key_text = payment["actionKey"].as_str()?;
            let key: Value = serde_json::from_str(key_text).ok()?;
            let kind = key[7].as_str()?;
            let is_build = kind == "build";
            let serial = last_serial.checked_add(u64::from(
                self.basic_payment_creates_corporate_debt(last_serial),
            ))?;
            let generation = if let Some(entry) = named_entries
                .iter()
                .find(|entry| entry.cost > 0 && entry.target == source && entry.actor == actor)
            {
                if paid_at >= entry.sequence {
                    return None;
                }
                1
            } else if seat["ambassadorInstanceId"] == source {
                instances.get(source)?["entryGeneration"].as_u64()?
            } else if promoted.contains(source) {
                let card = instances.get(source)?;
                if card["controllerSeat"] != actor {
                    return None;
                }
                card["entryGeneration"].as_u64()?
            } else {
                return None;
            };
            if !(1..=turn).contains(&paid_turn)
                || serial.checked_add(if is_build { 3 } else { 2 })? >= next_serial
                || paid_at >= sequence
            {
                return None;
            }
            let paid_total = contributions.iter().try_fold(0i64, |total, row| {
                total.checked_add(row["amount"].as_i64()?)
            })?;
            let discount = match payment.get("discount") {
                Some(value) => value
                    .as_i64()
                    .filter(|discount| *discount > 0 && discount % 2 == 0)?,
                None => 0,
            };
            let total = paid_total.checked_add(discount)?;
            let cost = match kind {
                "build" if *operations.get(build_count)? == &build_operation(actor, serial) => {
                    build_count += 1;
                    BUILD_COST
                }
                "promote" if paid_turn > 1 => {
                    let event = self.snapshot["events"].as_array()?.iter().find(|event| {
                        event["sequence"] == paid_at + 1
                            && event["type"] == "public"
                            && (event["data"]["commandActorSeatId"] == actor
                                || contributions
                                    .iter()
                                    .any(|row| row["payer"] == event["data"]["commandActorSeatId"]))
                    })?;
                    let prefix = format!(
                        "{} promotes ",
                        seat["displayName"].as_str().unwrap_or(actor)
                    );
                    let name = event["summary"]
                        .as_str()?
                        .strip_prefix(&prefix)?
                        .strip_suffix('.')?;
                    let (id, cost) = promotion_target(
                        actor,
                        name,
                        paid_at,
                        serial + 1,
                        Some(total),
                        &promoted,
                        &last_demotion,
                    )?;
                    last_promotion_sequence = event["sequence"].as_u64()?;
                    promoted.insert(id);
                    cost
                }
                _ => return None,
            };
            let (previous_turn, previous_serial) =
                prior_developments.get(source).copied().unwrap_or_default();
            let (previous_rotation, previous_id) =
                self.previous_basic_action(source, serial + 1)?;
            if paid_turn <= previous_turn
                || serial <= previous_serial
                || key
                    != json!([
                        paid_turn,
                        actor,
                        key[2].as_u64()?,
                        source,
                        generation,
                        previous_rotation,
                        previous_id,
                        kind
                    ])
            {
                return None;
            }
            prior_developments.insert(source, (paid_turn, serial));
            let [receipt, rotation, action, native] = action_records(
                actor,
                (source, generation),
                serial,
                paid_at,
                kind,
                cost,
                paid_turn,
                key_text.to_owned(),
            );
            if development_action != &action {
                return None;
            }
            let mut character_payment = false;
            if let Some(row) = character_payments.iter().find(|row| row["key"] == key_text) {
                if *row
                    != json!({
                        "key":key_text,"actor":actor,"cardId":source,"generation":generation,"remaining":0
                    })
                {
                    return None;
                }
                character_payment = true;
                validated_character_payments += 1;
            }
            if discount > 0 {
                if !character_payment || discount >= cost {
                    return None;
                }
                credit_uses.push(CreditChipUse {
                    actor,
                    host: source,
                    rotation: serial + 1,
                    chips: u64::try_from(discount / 2).ok()?,
                });
            }
            let mut expected_serial = first_serial;
            let mut self_paid = false;
            for row in contributions {
                let amount = row["amount"].as_i64().filter(|amount| *amount > 0)?;
                let payer = row["payer"].as_str()?;
                let number = payment_serial(row)?;
                let (ordinary, temporary) = influence_split(row, amount)?;
                let mut expected = receipt.clone();
                expected["id"] = format!("payment-{number}").into();
                expected["amount"] = amount.into();
                expected["ordinary"] = ordinary.into();
                expected["temporary"] = temporary.into();
                expected["payer"] = payer.into();
                if discount > 0 {
                    expected["discount"] = discount.into();
                }
                if number != expected_serial
                    || **row != expected
                    || self_paid
                    || (payer != actor && !self.basic_corporate_foreign_receipt(actor, payer, row))
                {
                    return None;
                }
                self_paid = payer == actor;
                expected_serial = number.checked_add(
                    1 + u64::from(self.basic_payment_creates_corporate_debt(number)),
                )?;
            }
            if total != cost || expected_serial != serial.checked_add(1)? {
                return None;
            }
            if paid_turn == turn {
                if !paid.rotated.insert(source)
                    || self.snapshot["instances"][source]["rotationSequence"] != serial + 1
                    || !self.snapshot["nativeCharacterRotations"]
                        .as_array()?
                        .contains(&rotation)
                    || !self.snapshot["nativeCharacterActions"]
                        .as_array()?
                        .contains(&native)
                {
                    return None;
                }
                for row in contributions {
                    let payer = row["payer"].as_str()?;
                    let (applied, _) = paid.by_actor.entry(payer).or_default();
                    *applied = applied.checked_add(row["amount"].as_i64()?)?;
                    let temporary_total = paid.temporary.entry(payer).or_default();
                    *temporary_total =
                        temporary_total.checked_add(row["temporary"].as_i64().unwrap_or(0))?;
                }
                let (_, builds) = paid.by_actor.entry(actor).or_default();
                *builds = builds.checked_add(i64::from(is_build))?;
            }
        }
        apply_demotions(next_serial, &mut promoted, &mut last_demotion)?;
        credit_uses.sort_unstable_by_key(|credit| credit.rotation);
        let mut consumed_chips = HashSet::new();
        for credit in credit_uses {
            let mut remaining = credit.chips;
            for (id, card) in instances {
                if !consumed_chips.contains(id.as_str())
                    && self
                        .credit_chip_discard_for_rotation(
                            id,
                            card,
                            credit.actor,
                            credit.host,
                            credit.rotation,
                        )
                        .is_some()
                {
                    consumed_chips.insert(id.as_str());
                    remaining -= 1;
                    if remaining == 0 {
                        break;
                    }
                }
            }
            if remaining != 0 {
                return None;
            }
        }
        (build_count == operations.len()
            && validated_character_payments == character_payments.len()
            && payment_groups.next().is_none()
            && instances.iter().all(|(id, card)| {
                self.basic_discarded_credit_chip(id, card).is_none()
                    || consumed_chips.contains(id.as_str())
            })
            && instances.iter().all(|(id, card)| {
                if card["zone"] == "support" && last_demotion.contains_key(id.as_str()) {
                    return !promoted.contains(id.as_str());
                }
                !(card["zone"] == "innerCircle"
                    || card["zone"] == "removed" && card["rowRevision"] == 1)
                    || card["lastEntryMethod"] != "sponsor"
                    || promoted.contains(id.as_str())
            }))
        .then_some(paid)
    }

    fn build_pick_prompt(
        &self,
        actor: &str,
        action: &FirstAction,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let catalog = self.event_catalog.as_deref()?;
        let options: Vec<_> = action
            .builder_ids()
            .map(|id| {
                let card = &self.snapshot["instances"][id];
                let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
                Some(json!({"id":id,"label":name}))
            })
            .collect::<Option<_>>()?;
        if options.len() < 2 {
            return None;
        }
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose a character to build influence.","publicPrompt":format!("{name} is choosing a builder."),
            "options":options,"min":1,"max":1,"resume":{"flow":"build-pick"},
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn sponsor_pick_prompt(
        &self,
        actor: &str,
        target: &str,
        quotes: &[Value],
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        if quotes.len() < 2 {
            return None;
        }
        let catalog = self.event_catalog.as_deref()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let name = seat["displayName"].as_str()?;
        let target_card = &self.snapshot["instances"][target];
        let definition = catalog.get(target_card["definitionId"].as_str()?)?;
        let _printed = basic_sponsorship_cost(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
            &seat["race"],
        )?;
        if !matches!(
            definition["primaryType"].as_str(),
            Some("character" | "fleet" | "group")
        ) {
            return None;
        }
        let mut options = Vec::new();
        let mut costs = serde_json::Map::new();
        let mut generations = serde_json::Map::new();
        for quote in quotes {
            let id = quote["sponsorRef"].as_str()?;
            let source = &self.snapshot["instances"][id];
            let name = catalog.get(source["definitionId"].as_str()?)?["name"].as_str()?;
            let cost = quote["cost"].as_i64()?;
            costs.insert(id.to_owned(), cost.into());
            generations.insert(id.to_owned(), source["entryGeneration"].as_u64()?.into());
            options.push(
                json!({"id":id,"influenceCost":cost,"label":format!("{name}: {cost} influence")}),
            );
        }
        Some(json!({
            "chooserSeat":actor,"kind":"sponsor-pick","optional":false,"visibility":"public",
            "prompt":"Choose a sponsor. Readiness can matter, so this stays a choice.",
            "publicPrompt":format!("{name} is choosing a sponsor."),
            "options":options,"min":1,"max":1,"resume":{"flow":"sponsor-pick","instanceId":target,
                "sourceGeneration":target_card["entryGeneration"],"sponsorCosts":costs,
                "sponsorGenerations":generations,"destinationSeat":actor,"questionSourceId":target,
                "questionSourceIdentity":{"id":target,"definitionId":target_card["definitionId"],
                    "ownerSeat":actor,"controllerSeat":actor,"zone":"hand","public":false,"knownTo":[actor]}},
            "questionSourceId":target,"decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn promotion_pick_prompt(
        &self,
        actor: &str,
        target: &str,
        (cost, sponsors): (i64, &[String]),
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        if sponsors.len() < 2 {
            return None;
        }
        let catalog = self.event_catalog.as_deref()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let name = seat["displayName"].as_str()?;
        let character = &self.snapshot["instances"][target];
        let mut options = Vec::new();
        let mut generations = serde_json::Map::new();
        for sponsor in sponsors {
            let card = &self.snapshot["instances"][sponsor];
            let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
            generations.insert(sponsor.clone(), card["entryGeneration"].as_u64()?.into());
            options.push(json!({"id":sponsor,"label":format!("{name}: {cost} influence")}));
        }
        Some(json!({
            "chooserSeat":actor,"kind":"sponsor-pick","optional":false,"visibility":"public",
            "prompt":"Choose which Inner Circle character rotates to promote.",
            "publicPrompt":format!("{name} is choosing a promotion sponsor."),
            "options":options,"min":1,"max":1,"resume":{"flow":"sponsor-pick","mode":"promote","instanceId":target,
                "sourceGeneration":character["entryGeneration"],"sponsorGenerations":generations,"questionSourceId":target,
                "questionSourceIdentity":{"id":target,"definitionId":character["definitionId"],
                    "ownerSeat":actor,"controllerSeat":actor,"zone":"support","public":true,"knownTo":[actor]}},
            "questionSourceId":target,"decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn revalidate_basic_action_prompt(
        &self,
        actor: &str,
        pending: &Value,
        action: &FirstAction,
        board: &ActionBoard,
    ) -> Option<Value> {
        let discard_choices = self.basic_superfleet_discard_choices();
        let serial = board.serial.checked_sub(1 + discard_choices.unwrap_or(0))?;
        let resume = &pending["resume"];
        match resume["flow"].as_str()? {
            "action" => {
                let mut prompt = action.prompt(board.sequence, serial);
                if discard_choices.is_some() {
                    // The first Action prompt was rendered before the discarded hosts left play.
                    // Keep its historical previews while validating every offered action.
                    let options = prompt["options"].as_array_mut()?;
                    let prior = pending["options"].as_array()?;
                    for option in options {
                        let Some(earlier) =
                            prior.iter().find(|earlier| earlier["id"] == option["id"])
                        else {
                            continue;
                        };
                        if let Some(preview) = earlier.get("actionOpportunity") {
                            option["actionOpportunity"] = preview.clone();
                        } else {
                            option.as_object_mut()?.shift_remove("actionOpportunity");
                        }
                    }
                }
                Some(prompt)
            }
            "participation-ability" => {
                let offered = resume["action"].as_str()?;
                if !action.offers(offered) {
                    return None;
                }
                self.untyped_participation_prompt(actor, offered, board.sequence, serial)
                    .or_else(|| {
                        self.typed_participation_prompt(actor, offered, board.sequence, serial)
                    })
            }
            "build-pick" => self.build_pick_prompt(actor, action, board.sequence, serial),
            "attach-contingency" => self.basic_contingency_host_prompt(
                actor,
                resume["instanceId"].as_str()?,
                board.sequence,
                serial,
            ),
            "isa-ambassador-repair" => self.basic_isa_repair_prompt(
                actor,
                resume["sourceId"].as_str()?,
                board.sequence,
                serial,
            ),
            "repair-amount" => self
                .basic_repair(actor, resume["instanceId"].as_str()?)?
                .prompt(actor, board.sequence, serial),
            "sponsor-pick" => {
                let target = resume["instanceId"].as_str()?;
                if resume["mode"] == "promote" {
                    self.promotion_pick_prompt(
                        actor,
                        target,
                        action.promotion_quote(target)?,
                        board.sequence,
                        serial,
                    )
                } else {
                    self.sponsor_pick_prompt(
                        actor,
                        target,
                        action.sponsorship_quotes(target)?,
                        board.sequence,
                        serial,
                    )
                }
            }
            _ => None,
        }
    }

    pub(crate) fn finish_basic_attack(
        &mut self,
        board: &ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        option: &str,
    ) -> Result<Admission, KernelError> {
        let Some(attack) = self.plan_basic_attack(actor, option, board.serial, board.sequence)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let chance = self.action_chance_count(actor, attack.turn);
        let mut staged = self.snapshot.clone();
        let records = if attack.fleet {
            let Some(join) = self.snapshot["conflicts"]
                .as_array()
                .and_then(|conflicts| {
                    conflicts
                        .iter()
                        .find(|entry| entry["id"] == attack.conflict)
                })
                .and_then(|conflict| {
                    self.basic_military_join(
                        attack.source,
                        conflict,
                        "attack",
                        attack.rotation,
                        false,
                    )
                })
            else {
                return Ok(Admission::NeedsGameplay);
            };
            if attack
                .stage(&mut staged, |conflict| join.join(conflict))
                .is_none()
            {
                return Ok(Admission::NeedsGameplay);
            }
            join.records()
        } else {
            let Some(participant) = self.basic_participant(
                actor,
                attack.source,
                attack.conflict,
                "attack",
                (attack.rotation, chance),
                Some(attack.ability_selection()),
            ) else {
                return Ok(Admission::NeedsGameplay);
            };
            if attack
                .stage(&mut staged, |conflict| participant.join(conflict))
                .is_none()
            {
                return Ok(Admission::NeedsGameplay);
            }
            vec![
                ("nativeCharacterRotations", participant.rotation_record()),
                ("sourceActions", participant.action_record()),
                ("participationHistory", participant.history_record()),
                ("nativeCharacterActions", participant.native_record()),
            ]
        };
        let turn = attack.turn;
        let Some(babylon_losses) =
            self.stage_combat_babylon_losses(&mut staged, turn, attack.rotation)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let serial = board
            .serial
            .checked_add(7 + babylon_losses.len() as u64)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let version = self.next_version()?;
        let initiative = self.snapshot["initiative"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("initiative"))?;
        let next = (board.cursor + 1) % initiative.len();
        let next_actor = initiative[next]
            .as_str()
            .expect("validated initiative")
            .to_owned();
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        for (field, record) in records {
            self.append_action_record(field, record);
        }
        for receipt in babylon_losses {
            self.append_action_record("operations", receipt);
        }
        self.note_basic_action(actor, board.seat, turn, chance, board.sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = (serial + 1).into();
        let Some(prompt) = self.plan_basic_action(&next_actor, None, None) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, board.sequence, serial);
        if self.basic_combat_history().is_none() {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        }
        let backup = prompt.is_forced_pass().then_some(original);
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn open_basic_action_choice(
        &mut self,
        command_id: &str,
        args: &Value,
        serial: u64,
        prompt: Value,
    ) -> Result<Admission, KernelError> {
        let version = self.next_version()?;
        let next_serial = serial
            .checked_add(1)
            .filter(|serial| *serial <= MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["pending"] = prompt;
        self.snapshot["nextSerial"] = next_serial.into();
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn submit_basic_action(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board().filter(|_| args.is_object()) else {
            return Ok(self.gameplay_gate(command_id, "action.board"));
        };
        let resume = &self.snapshot["pending"]["resume"];
        if resume["flow"] == "card-play-negation" {
            return self.submit_declared_basic_vote(board, actor, command_id, args);
        }
        if self.snapshot["pending"]["kind"] == "vote" {
            return self.submit_basic_vote(board, actor, command_id, args);
        }
        if resume["flow"] == "response"
            && matches!(
                resume["trigger"].as_str(),
                Some("duringCouncilVote" | "councilVotePassed")
            )
        {
            return self.submit_basic_council_response(board, actor, command_id, args);
        }
        let pending = &self.snapshot["pending"];
        let paying_purge = pending["resume"]["flow"] == "event-mark-cost";
        let signing_tension = pending["resume"]["flow"] == "signed-delta";
        let targeted_event = if pending["resume"]["flow"] == "target"
            || paying_purge
            || signing_tension
        {
            let Some(event) = pending["chooserSeat"].as_str().and_then(|chooser| {
                let event =
                    self.plan_basic_event(chooser, pending["resume"]["instanceId"].as_str()?)?;
                self.plan_first_action(chooser, None, None)?;
                let expected = if paying_purge {
                    self.basic_elder_purge_prompt(
                        chooser,
                        &event,
                        pending["resume"]["targetId"].as_str()?,
                        board.sequence,
                        board.serial - 1,
                    )?
                } else if signing_tension {
                    self.basic_signed_tension_prompt(
                        chooser,
                        &event,
                        pending["resume"]["targetId"].as_str()?,
                        board.sequence,
                        board.serial.checked_sub(1)?,
                    )?
                } else if event.reverses_event() {
                    self.basic_reversal_prompt(chooser, &event, board.sequence, board.serial - 1)?
                } else {
                    self.basic_event_target_prompt(
                        chooser,
                        &event,
                        board.sequence,
                        board.serial - 1,
                    )?
                };
                (expected == *pending).then_some(event)
            }) else {
                return Ok(Admission::NeedsGameplay);
            };
            Some(event)
        } else {
            None
        };
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let responding = pending["kind"] == "response";
        let retrieving = pending["resume"]["trigger"] == "discardRetrieve";
        let picking_builder = pending["resume"]["flow"] == "build-pick";
        let sponsor_target = (pending["resume"]["flow"] == "sponsor-pick")
            .then(|| pending["resume"]["instanceId"].as_str())
            .flatten();
        let current_action = if responding {
            if !retrieving && self.basic_response_index(&board, actor).is_none() {
                return Ok(Admission::NeedsGameplay);
            }
            None
        } else if targeted_event.is_none() {
            let Some(current) = self.plan_first_action(actor, None, None) else {
                return Ok(self.gameplay_gate(command_id, "action.options"));
            };
            let expected = self.revalidate_basic_action_prompt(actor, pending, &current, &board);
            if expected.as_ref() != Some(pending) {
                return Ok(self.gameplay_gate(command_id, "action.pending"));
            }
            Some(current)
        } else {
            None
        };
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [option] = answers else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let Some(selected) = pending["options"]
            .as_array()
            .expect("validated action options")
            .iter()
            .find(|entry| &entry["id"] == option)
        else {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        };

        if option.as_str().is_some_and(|id| id.starts_with("ability:")) {
            let id = option
                .as_str()
                .expect("validated ability option")
                .to_owned();
            return self.submit_printed_ability(board, actor, command_id, args, &id);
        }

        if pending["resume"]["flow"] == "participation-ability" {
            let Some(action) = pending["resume"]["action"].as_str().map(str::to_owned) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((effective, source)) = option
                .as_str()
                .and_then(|id| id.strip_suffix(":full"))
                .and_then(|id| id.split_once(':'))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let selection = json!({"asAbility":effective,"sourceAbility":source});
            let seats = self.snapshot["initiative"]
                .as_array()
                .expect("validated initiative");
            let next = (board.cursor + 1) % seats.len();
            return self.submit_basic_participation(
                actor,
                command_id,
                args,
                Some(&selection),
                &action,
                next,
                board.sequence,
                board.serial,
            );
        }

        if pending["kind"] == "attach-contingency" {
            let Some((source, host)) = pending["resume"]["instanceId"]
                .as_str()
                .zip(option.as_str())
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let (source, host) = (source.to_owned(), host.to_owned());
            return self.place_basic_vote_contingency(
                board,
                actor,
                &source,
                Some(&host),
                command_id,
                args,
            );
        }

        let initiative = self.snapshot["initiative"]
            .as_array()
            .expect("validated initiative");
        if responding {
            if retrieving {
                return self.continue_basic_recovery_response(board, actor, command_id, args);
            }
            return self.continue_sponsorship_response(board, command_id, args);
        }
        if option
            .as_str()
            .is_some_and(|id| id.starts_with("recovery:"))
        {
            return self.start_basic_recovery(board, actor, option, command_id, args);
        }
        let corporation_active =
            self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor);
        let isa_repair_choice = pending["resume"]["flow"] == "isa-ambassador-repair";
        let uses_chip = self.basic_actor_has_credit_chip(actor);
        if option != "pass" && (corporation_active || uses_chip) {
            let supported_event = targeted_event.is_some()
                || option
                    .as_str()
                    .and_then(|id| id.strip_prefix("play:"))
                    .and_then(|id| self.plan_basic_event(actor, id))
                    .is_some();
            let build = picking_builder
                || option == "build"
                || option.as_str().is_some_and(|id| id.starts_with("build:"));
            let sponsorship = sponsor_target.is_some()
                || option.as_str().is_some_and(|id| id.starts_with("sponsor:"));
            let development = sponsorship
                || option
                    .as_str()
                    .is_some_and(|id| id.starts_with("promote:") || id.starts_with("replace:"));
            let repair = pending["resume"]["flow"] == "repair-amount"
                || option.as_str().is_some_and(|id| id.starts_with("repair:"));
            // Each ordinary rotation below is checked by its own action
            // planner and applies no influence.
            let free_rotation = isa_repair_choice
                || option.as_str().is_some_and(|id| {
                    id.starts_with("isa-repair:")
                        || id.starts_with("crusade-draw:")
                        || id.starts_with("support:")
                        || id.starts_with("oppose:")
                        || id.starts_with("lead:")
                        || id.starts_with("attack:")
                        || id.starts_with("heal:")
                        || id.starts_with("ability:")
                });
            let activation = option
                .as_str()
                .is_some_and(|id| id.starts_with("activate:"));
            if uses_chip
                && !(build
                    || development
                    || supported_event
                    || free_rotation
                    || repair
                    || activation)
            {
                return Ok(Admission::NeedsGameplay);
            }
            if !free_rotation
                && (!(supported_event || build || development || repair || activation)
                    || payment_frame.is_none())
            {
                return Ok(Admission::NeedsGameplay);
            }
        }
        if let Some(mut event) = targeted_event {
            let Some(answer) = option.as_str() else {
                return Ok(Admission::NeedsGameplay);
            };
            if signing_tension {
                let Some(amount) = answer
                    .strip_prefix("delta:")
                    .and_then(|amount| amount.parse().ok())
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                let Some(target) = pending["resume"]["targetId"].as_str().map(str::to_owned) else {
                    return Ok(Admission::NeedsGameplay);
                };
                if event.choose_tension_amount(amount).is_none() {
                    return Ok(Admission::NeedsGameplay);
                }
                return self.resolve_basic_event_effects(
                    board,
                    actor,
                    Some(&target),
                    event,
                    command_id,
                    args,
                    payment_frame,
                );
            }
            let target = answer;
            if event.reverses_event() {
                let target = target.to_owned();
                return self.resolve_basic_event_reversal(
                    board,
                    actor,
                    &target,
                    event,
                    command_id,
                    args,
                    payment_frame,
                );
            }
            if event.elder_purge().is_some() {
                if paying_purge {
                    let selected_target = pending["resume"]["targetId"]
                        .as_str()
                        .ok_or_else(|| KernelError::InvalidSnapshot("event target"))?
                        .to_owned();
                    let payer = target.to_owned();
                    return self.resolve_basic_elder_purge(
                        board,
                        actor,
                        (&selected_target, &payer),
                        event,
                        command_id,
                        args,
                        false,
                        payment_frame,
                    );
                }
                let Some(prompt) = self.basic_elder_purge_prompt(
                    actor,
                    &event,
                    target,
                    board.sequence,
                    board.serial,
                ) else {
                    return Ok(Admission::NeedsGameplay);
                };
                if let Some([payer]) = prompt["options"].as_array().map(Vec::as_slice)
                    && let Some(payer) = payer["id"].as_str()
                {
                    let target = target.to_owned();
                    return self.resolve_basic_elder_purge(
                        board,
                        actor,
                        (&target, payer),
                        event,
                        command_id,
                        args,
                        true,
                        payment_frame,
                    );
                }
                return self.open_basic_action_choice(command_id, args, board.serial, prompt);
            }
            if event.effect_operations().is_some() {
                return self.resolve_basic_event_effects(
                    board,
                    actor,
                    Some(target),
                    event,
                    command_id,
                    args,
                    payment_frame,
                );
            }
            return Ok(Admission::NeedsGameplay);
        }
        if let Some(target) = sponsor_target {
            let Some(source) = option.as_str() else {
                return Ok(Admission::NeedsGameplay);
            };
            let (target, source) = (target.to_owned(), source.to_owned());
            if pending["resume"]["mode"] == "promote" {
                let Some((cost, _)) = current_action
                    .as_ref()
                    .and_then(|action| action.promotion_quote(&target))
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                return self.promote_basic_character(
                    board,
                    actor,
                    command_id,
                    args,
                    &target,
                    (&source, cost),
                    payment_frame,
                );
            }
            let Some(cost) = selected["influenceCost"].as_i64() else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.sponsor_basic_card(
                board,
                actor,
                command_id,
                args,
                &target,
                (&source, cost),
                payment_frame,
            );
        }
        let isa_repair_target = if isa_repair_choice {
            pending["resume"]["sourceId"].as_str()
        } else {
            option
                .as_str()
                .and_then(|id| id.strip_prefix("isa-repair:"))
        };
        if let Some(target) = isa_repair_target {
            let Some((seat, _, max)) = self.basic_isa_repair(actor, target) else {
                return Ok(Admission::NeedsGameplay);
            };
            if !isa_repair_choice && max > 1 {
                let Some(prompt) =
                    self.basic_isa_repair_prompt(actor, target, board.sequence, board.serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                return self.open_basic_action_choice(command_id, args, board.serial, prompt);
            }
            let automatic = !isa_repair_choice;
            let amount = if automatic {
                Some(1)
            } else {
                option.as_str().and_then(|id| id.parse::<u64>().ok())
            };
            let Some(amount) = amount.filter(|amount| (1..=max).contains(amount)) else {
                return Ok(Admission::NeedsGameplay);
            };
            let (Some(ambassador), target) = (
                seat["ambassadorInstanceId"].as_str().map(str::to_owned),
                target.to_owned(),
            ) else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.apply_basic_isa_repair(
                board,
                actor,
                command_id,
                args,
                (&ambassador, &target, amount),
                automatic,
            );
        }
        let repair_choice = pending["resume"]["flow"] == "repair-amount";
        let repair_source = if repair_choice {
            pending["resume"]["instanceId"].as_str()
        } else {
            option.as_str().and_then(|id| id.strip_prefix("repair:"))
        };
        if let Some(source) = repair_source {
            let Some(repair) = self.basic_repair(actor, source) else {
                return Ok(Admission::NeedsGameplay);
            };
            let prompt = (!repair_choice)
                .then(|| repair.prompt(actor, board.sequence, board.serial))
                .flatten();
            let automatic = prompt.as_ref().is_some_and(|prompt| {
                prompt["options"]
                    .as_array()
                    .is_some_and(|options| options.len() == 1)
            });
            if let Some(prompt) = prompt.filter(|_| !automatic) {
                return self.open_basic_action_choice(command_id, args, board.serial, prompt);
            }
            let answer = if automatic {
                Some("1")
            } else {
                repair_choice.then(|| option.as_str()).flatten()
            };
            let Some(amount) = repair.amount(answer) else {
                return Ok(Admission::NeedsGameplay);
            };
            let source = source.to_owned();
            return self.apply_basic_repair(
                board,
                actor,
                command_id,
                args,
                (&source, amount),
                automatic,
                payment_frame,
            );
        }
        if let Some(source) = option.as_str().and_then(|id| id.strip_prefix("activate:")) {
            if self
                .tension_reversal_option(actor, source, &self.snapshot["instances"][source])
                .is_some()
            {
                return self.submit_tension_reversal(
                    board,
                    actor,
                    command_id,
                    args,
                    &source.to_owned(),
                );
            }
            return self.open_basic_sheridan_conflict(
                board,
                actor,
                &source.to_owned(),
                command_id,
                args,
                payment_frame,
            );
        }
        if let Some(pair) = option.as_str().and_then(|id| id.strip_prefix("replace:")) {
            let Some((target, incoming)) = pair.split_once(':') else {
                return Ok(Admission::NeedsGameplay);
            };
            let catalog = self.event_catalog.as_deref();
            let paid = catalog.and_then(|catalog| {
                let new = &self.snapshot["instances"][incoming];
                let old = &self.snapshot["instances"][target];
                let definition = catalog.get(new["definitionId"].as_str()?)?;
                let cost = self.basic_paid_successor_cost(actor, target, definition)?;
                let personality =
                    catalog.get(old["definitionId"].as_str()?)?["personalityKey"].as_str()?;
                (new["zone"] == "hand" && new["ownerSeat"] == actor && new["entryGeneration"] == 1)
                    .then_some((personality, u64::try_from(cost).ok()?))
            });
            let Some((personality, cost)) = paid
                .or_else(|| {
                    self.basic_named_replacement(actor, target, incoming)
                        .map(|personality| (personality, 0))
                })
                .map(|(personality, cost)| (personality.to_owned(), cost))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let (target, incoming) = (target.to_owned(), incoming.to_owned());
            return self.finish_basic_replacement(
                board,
                actor,
                command_id,
                args,
                (&target, &incoming, &personality, cost),
                payment_frame,
            );
        }
        let chosen_builder = picking_builder.then(|| option.as_str()).flatten();
        let seat = &self.snapshot["factions"][board.seat];
        let name = seat["displayName"].as_str().unwrap_or(actor);
        let builder = seat["ambassadorInstanceId"]
            .as_str()
            .expect("validated ambassador");
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let prior_count = self.action_chance_count(actor, turn);
        let mut healing = None;
        let mut crusade_draw = None;
        let mut funded_build = None;
        let (serial, build, passes, message) = if option == "pass" {
            let mut passes = self.snapshot["passMarks"]
                .as_array()
                .expect("validated passes")
                .clone();
            if !passes.iter().any(|entry| entry == actor) {
                passes.push(actor.into());
            }
            (board.serial, None, passes, format!("{name} passes."))
        } else if option
            .as_str()
            .is_some_and(|id| id.starts_with("crusade-draw:"))
        {
            let Some((host, pile)) = self.snapshot["crusadeHostId"][actor]
                .as_str()
                .zip(self.snapshot["crusadeOrder"][actor].as_array())
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((top, remaining)) = pile.split_first() else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(top) = top
                .as_str()
                .filter(|id| self.snapshot["instances"][*id]["zone"] == "crusade")
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let serial = board
                .serial
                .checked_add(2)
                .filter(|serial| *serial < MAX_SAFE_INTEGER)
                .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
            crusade_draw = Some((host.to_owned(), top.to_owned(), remaining.to_vec()));
            (
                serial,
                None,
                Vec::new(),
                format!("{name} draws from the Crusade pile."),
            )
        } else if option == &format!("heal:{builder}") {
            let card = &self.snapshot["instances"][builder];
            let Some(recovery) = BasicHeal::quote(card, turn) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(ambassador_name) = card["definitionId"]
                .as_str()
                .and_then(|id| self.event_catalog.as_deref()?.get(id))
                .and_then(|definition| definition["name"].as_str())
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let serial = board
                .serial
                .checked_add(2)
                .filter(|serial| *serial < MAX_SAFE_INTEGER)
                .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
            healing = Some((
                builder.to_owned(),
                recovery,
                self.basic_payment_key(actor, builder, "heal", turn),
            ));
            (
                serial,
                None,
                Vec::new(),
                format!("{name} heals {ambassador_name}."),
            )
        } else if option == "build"
            || chosen_builder.is_some()
            || option.as_str().is_some_and(|id| id.starts_with("build:"))
        {
            let source = if option == "build" {
                let Some(action) = current_action.as_ref() else {
                    return Ok(Admission::NeedsGameplay);
                };
                let mut builders = action.builder_ids();
                let Some(source) = builders.next() else {
                    return Ok(Admission::NeedsGameplay);
                };
                if builders.next().is_some() {
                    let (Some(prompt), Some(next_serial)) = (
                        self.build_pick_prompt(actor, action, board.sequence, board.serial),
                        board
                            .serial
                            .checked_add(1)
                            .filter(|serial| *serial <= MAX_SAFE_INTEGER),
                    ) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    let version = self.next_version()?;
                    self.snapshot["currentArgs"] = args.clone();
                    self.snapshot["pending"] = prompt;
                    self.snapshot["nextSerial"] = next_serial.into();
                    return Ok(self.complete_success(command_id, version));
                }
                source.to_owned()
            } else {
                let Some(source) =
                    chosen_builder.or_else(|| option.as_str()?.strip_prefix("build:"))
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                source.to_owned()
            };
            let generation = self.snapshot["instances"][&source]["entryGeneration"]
                .as_u64()
                .ok_or_else(|| KernelError::InvalidSnapshot("build source generation"))?;
            let rating = seat["influenceRating"].as_i64().expect("validated rating");
            let applied = seat["appliedInfluence"]
                .as_i64()
                .expect("validated applied influence");
            let key = self.basic_payment_key(actor, &source, "build", turn);
            let chips = self.basic_credit_chips(&source);
            let mut stored_temporary = 0i64;
            let (app_serial, next_applied, cost) = if !chips.is_empty() {
                let Some(frame) = payment_frame else {
                    return Ok(Admission::NeedsGameplay);
                };
                let context = ApplicationContext {
                    actor,
                    turn,
                    sequence: board.sequence,
                    amount: BUILD_COST as u64,
                    character: Some((&source, generation, &key)),
                    event: None,
                };
                match self.prepare_basic_credit_application(
                    frame,
                    args,
                    &chips,
                    "build",
                    &context,
                    board.serial,
                )? {
                    Some(crate::resident_credit_chip::CreditApplication::Payment(
                        CorporateApplication::Suspended(snapshot),
                    )) => {
                        let version = self.next_version()?;
                        self.snapshot = snapshot;
                        return Ok(self.complete_success(command_id, version));
                    }
                    Some(crate::resident_credit_chip::CreditApplication::Payment(
                        CorporateApplication::Paid {
                            ledger,
                            next_serial,
                        },
                    )) => {
                        let applied = ledger["factions"][board.seat]["appliedInfluence"]
                            .as_i64()
                            .ok_or_else(|| {
                                KernelError::InvalidSnapshot("build influence application")
                            })?;
                        funded_build = Some(ledger);
                        if next_serial == board.serial {
                            (next_serial, applied, 0)
                        } else {
                            (next_serial - 1, applied, BUILD_COST)
                        }
                    }
                    Some(crate::resident_credit_chip::CreditApplication::Unaffordable) => {
                        return Ok(self.reject_command(
                            command_id,
                            "illegal",
                            crate::resident_credit_chip::CREDIT_CHIP_UNAFFORDABLE,
                        ));
                    }
                    None => return Ok(Admission::NeedsGameplay),
                }
            } else if corporation_active {
                let Some(frame) = payment_frame else {
                    return Ok(Admission::NeedsGameplay);
                };
                let context = ApplicationContext {
                    actor,
                    turn,
                    sequence: board.sequence,
                    amount: BUILD_COST as u64,
                    character: Some((&source, generation, &key)),
                    event: None,
                };
                match self.prepare_corporate_application(
                    frame,
                    &context,
                    Some("build"),
                    args,
                    board.serial,
                )? {
                    Some(CorporateApplication::Suspended(snapshot)) => {
                        let version = self.next_version()?;
                        self.snapshot = snapshot;
                        return Ok(self.complete_success(command_id, version));
                    }
                    Some(CorporateApplication::Paid {
                        ledger,
                        next_serial,
                    }) => {
                        let applied = ledger["factions"][board.seat]["appliedInfluence"]
                            .as_i64()
                            .ok_or_else(|| {
                                KernelError::InvalidSnapshot("build influence application")
                            })?;
                        funded_build = Some(ledger);
                        (next_serial - 1, applied, BUILD_COST)
                    }
                    None => return Ok(Admission::NeedsGameplay),
                }
            } else {
                let Some((ordinary, temporary_spend)) = plan_basic_spend(seat, BUILD_COST) else {
                    return Ok(Admission::NeedsGameplay);
                };
                stored_temporary = temporary_spend;
                (board.serial, applied + ordinary, BUILD_COST)
            };
            let mut records = action_records(
                actor,
                (&source, generation),
                app_serial,
                board.sequence,
                "build",
                cost,
                turn,
                key,
            );
            if stored_temporary > 0 {
                records[0]["ordinary"] = (cost - stored_temporary).into();
                records[0]["temporary"] = stored_temporary.into();
            }
            let rating = rating + 1;
            let rotation = app_serial + u64::from(cost > 0);
            (
                rotation + 3,
                Some((
                    source,
                    records,
                    rating,
                    next_applied,
                    rotation,
                    stored_temporary,
                )),
                Vec::new(),
                format!("{name} builds influence to {rating}."),
            )
        } else if let Some((leader, fleet)) = option
            .as_str()
            .and_then(|id| id.strip_prefix("lead:"))
            .and_then(|id| id.split_once(':'))
        {
            let (leader, fleet) = (leader.to_owned(), fleet.to_owned());
            return self.submit_basic_leadership(board, actor, command_id, args, (&leader, &fleet));
        } else if let Some(target) = option.as_str().and_then(|id| id.strip_prefix("promote:")) {
            let Some(quote @ (cost, sponsors)) = current_action
                .as_ref()
                .and_then(|action| action.promotion_quote(target))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let target = target.to_owned();
            if let [source] = sponsors {
                return self.promote_basic_character(
                    board,
                    actor,
                    command_id,
                    args,
                    &target,
                    (source, cost),
                    payment_frame,
                );
            }
            let Some(prompt) =
                self.promotion_pick_prompt(actor, &target, quote, board.sequence, board.serial)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.open_basic_action_choice(command_id, args, board.serial, prompt);
        } else if let Some(target) = option.as_str().and_then(|id| id.strip_prefix("sponsor:")) {
            let Some(quotes) = selected["sponsorshipQuotes"].as_array() else {
                return Ok(Admission::NeedsGameplay);
            };
            let target = target.to_owned();
            if let [quote] = quotes.as_slice() {
                let (Some(source), Some(cost)) =
                    (quote["sponsorRef"].as_str(), quote["cost"].as_i64())
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                let source = source.to_owned();
                return self.sponsor_basic_card(
                    board,
                    actor,
                    command_id,
                    args,
                    &target,
                    (&source, cost),
                    payment_frame,
                );
            }
            let Some(prompt) =
                self.sponsor_pick_prompt(actor, &target, quotes, board.sequence, board.serial)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.open_basic_action_choice(command_id, args, board.serial, prompt);
        } else if let Some(source) = option.as_str().and_then(|id| id.strip_prefix("place:")) {
            return self.place_basic_vote_contingency(board, actor, source, None, command_id, args);
        } else if let Some(target) = option.as_str().and_then(|id| id.strip_prefix("play:")) {
            let Some(plan) = self.plan_basic_event(actor, target) else {
                return Ok(Admission::NeedsGameplay);
            };
            if self.has_basic_hidden_vote_contingencies() {
                return if plan.calls_vote() {
                    self.declare_basic_vote(board, actor, plan, command_id, args)
                } else {
                    Ok(Admission::NeedsGameplay)
                };
            }
            if plan.calls_vote() {
                return self.open_basic_vote(board, actor, plan, command_id, args);
            }
            if plan.reverses_event() {
                let Some(choices) = self.basic_reversal_choices(actor, &plan.definition) else {
                    return Ok(Admission::NeedsGameplay);
                };
                if let [(play, _)] = choices.as_slice() {
                    let target = play["id"]
                        .as_str()
                        .ok_or_else(|| KernelError::InvalidSnapshot("event play id"))?
                        .to_owned();
                    return self.resolve_basic_event_reversal(
                        board,
                        actor,
                        &target,
                        plan,
                        command_id,
                        args,
                        payment_frame,
                    );
                }
                let Some(prompt) =
                    self.basic_reversal_prompt(actor, &plan, board.sequence, board.serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                return self.open_basic_event_target(
                    plan,
                    prompt,
                    command_id,
                    args,
                    board.sequence,
                    board.serial,
                );
            }
            if plan.uses_controlled_effect_target() {
                let Some(recipients) = self.basic_elder_mark_recipients(actor) else {
                    return Ok(Admission::NeedsGameplay);
                };
                if let [recipient] = recipients.as_slice() {
                    let recipient = (*recipient).to_owned();
                    return self.resolve_basic_event_effects(
                        board,
                        actor,
                        Some(&recipient),
                        plan,
                        command_id,
                        args,
                        payment_frame,
                    );
                }
            }
            if plan.effect_operations().is_some() && !plan.needs_target() {
                return self.resolve_basic_event_effects(
                    board,
                    actor,
                    None,
                    plan,
                    command_id,
                    args,
                    payment_frame,
                );
            }
            if plan.targets_conflict()
                && self
                    .basic_conflict_event_targets(None)
                    .is_some_and(|targets| targets.is_empty())
            {
                return Ok(self.reject_command(command_id, "illegal", "There is no legal target."));
            }
            if plan.requires_world_race()
                && self
                    .world_event_targets(actor, &plan.target)
                    .is_some_and(|targets| targets.is_empty())
            {
                return Ok(self.reject_command(command_id, "illegal", "There is no legal target."));
            }
            if plan.needs_target() {
                let Some(prompt) =
                    self.basic_event_target_prompt(actor, &plan, board.sequence, board.serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                if let Some([target]) = prompt["options"].as_array().map(Vec::as_slice)
                    && let Some(target) = target["id"].as_str()
                {
                    if plan.targets_conflict()
                        || plan.targets_any_faction()
                        || plan.sets_ready_ability()
                        || plan.requires_world_race()
                        || plan.targets_fleet_or_character()
                    {
                        return self.resolve_basic_event_effects(
                            board,
                            actor,
                            Some(target),
                            plan,
                            command_id,
                            args,
                            payment_frame,
                        );
                    }
                }
                return self.open_basic_event_target(
                    plan,
                    prompt,
                    command_id,
                    args,
                    board.sequence,
                    board.serial,
                );
            }
            return Ok(Admission::NeedsGameplay);
        } else if let Some(option) = option.as_str().filter(|id| id.starts_with("attack:")) {
            if option.split(':').count() == 4
                && let Some(prompt) =
                    self.exposed_attack_prompt(actor, option, board.sequence, board.serial)
            {
                return self.open_basic_action_choice(command_id, args, board.serial, prompt);
            }
            return self.finish_basic_attack(&board, actor, command_id, args, option);
        } else if let Some(option) = option
            .as_str()
            .filter(|id| id.starts_with("support:") || id.starts_with("oppose:"))
        {
            let next = (board.cursor + 1) % initiative.len();
            if let Some(prompt) = self
                .untyped_participation_prompt(actor, option, board.sequence, board.serial)
                .or_else(|| {
                    self.typed_participation_prompt(actor, option, board.sequence, board.serial)
                })
            {
                return self.open_basic_action_choice(command_id, args, board.serial, prompt);
            }
            return self.submit_basic_participation(
                actor,
                command_id,
                args,
                None,
                option,
                next,
                board.sequence,
                board.serial,
            );
        } else {
            return Ok(Admission::NeedsGameplay);
        };
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let substantive = build.is_some() || healing.is_some() || crusade_draw.is_some();
        // Substantive actions can change the next seat's legal options and previews.
        let (continuation, backup) = if substantive {
            (None, Some(self.snapshot.clone()))
        } else {
            let Some(continuation) =
                self.plan_basic_action_continuation(board.cursor, passes.len(), sequence, serial)?
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let automatic = match &continuation {
                BasicActionContinuation::Action { prompt, .. } => prompt.is_forced_pass(),
                BasicActionContinuation::Draw { prompt, .. } => prompt["chooserSeat"]
                    .as_str()
                    .is_some_and(|seat| self.auto_declines(seat)),
            };
            (Some(continuation), automatic.then(|| self.snapshot.clone()))
        };
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(actor, message, sequence);
        if let Some((host, top, remaining)) = crusade_draw {
            self.snapshot["crusadeOrder"][actor] = Value::Array(remaining);
            let card = &mut self.snapshot["instances"][&top];
            card["zone"] = "hand".into();
            card["secretKey"] = format!("hand-{top}-{}", board.serial).into();
            let source = &mut self.snapshot["instances"][&host];
            source["rotated"] = true.into();
            source["rotationSequence"] = (board.serial + 1).into();
            self.append_action_record(
                "drawHistory",
                crusade_draw_record(actor, &host, &top, turn, board.sequence),
            );
            self.note_retired_gambler_draw(actor, &top);
        }
        if let Some((source, recovery, payment_key)) = healing {
            let card = &mut self.snapshot["instances"][&source];
            recovery.recover(card);
            card["rotated"] = true.into();
            card["rotationSequence"] = board.serial.into();
            self.snapshot["factions"][board.seat]["healRotations"] = json!([source]);
            self.append_action_record(
                "sourceActions",
                basic_heal_action(&source, turn, board.serial),
            );
            let [rotation, action] =
                basic_heal_native_records(actor, &source, turn, board.serial, &payment_key);
            self.append_action_record("nativeCharacterRotations", rotation);
            self.append_action_record("nativeCharacterActions", action);
        }
        if let Some((builder, records, rating, applied, rotation, temporary_spend)) = build {
            self.snapshot["operations"]
                .as_array_mut()
                .expect("validated operations")
                .push(build_operation_after_rotation(actor, rotation));
            let funded = funded_build.is_some();
            if let Some(mut staged) = funded_build {
                for field in [
                    "factions",
                    "paymentReceipts",
                    "corporateDebts",
                    "characterPayments",
                    "instances",
                    "discardOrder",
                ] {
                    if let Some(value) = staged
                        .as_object_mut()
                        .and_then(|obj| obj.shift_remove(field))
                    {
                        self.snapshot[field] = value;
                    }
                }
            }
            for (field, record) in ACTION_FIELDS.into_iter().zip(records) {
                if !funded || field != "paymentReceipts" {
                    self.append_action_record(field, record);
                }
            }
            self.snapshot["instances"][&builder]["rotated"] = true.into();
            self.snapshot["instances"][&builder]["rotationSequence"] = rotation.into();
            let seat = &mut self.snapshot["factions"][board.seat];
            seat["influenceRating"] = rating.into();
            if !funded {
                write_basic_application(seat, turn, applied.into())?;
                consume_scheduled_temporary(seat, temporary_spend, true)?;
            }
        }
        self.note_basic_action(actor, board.seat, turn, prior_count, sequence, substantive);
        let continuation = match continuation {
            Some(continuation) => continuation,
            None => {
                match self.plan_basic_action_continuation(
                    board.cursor,
                    passes.len(),
                    sequence,
                    serial,
                ) {
                    Ok(Some(continuation)) => continuation,
                    other => {
                        if let Some(original) = backup {
                            self.snapshot = original;
                        }
                        return other.map(|_| Admission::NeedsGameplay);
                    }
                }
            }
        };
        self.snapshot["passMarks"] = json!(passes);
        let backup = backup.filter(|_| {
            !substantive
                || matches!(&continuation, BasicActionContinuation::Action { prompt, .. }
                    if prompt.is_forced_pass())
        });
        self.write_basic_action_continuation(actor, continuation, sequence, serial)?;
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn apply_basic_isa_repair(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        (ambassador, target, amount): (&str, &str, u64),
        automatic: bool,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let generation = self.snapshot["instances"][ambassador]["entryGeneration"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("ambassador generation"))?;
        let sequence = board
            .sequence
            .checked_add(u64::from(automatic))
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("ISA repair sequence"))?;
        let rotation = board.serial + u64::from(automatic);
        let serial = rotation
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("ISA repair serial"))?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let mut staged = self.snapshot.clone();
        let card = &mut staged["instances"][target];
        let Some(total) = card["normalDamageRemovedThisTurn"]
            .as_u64()
            .and_then(|removed| removed.checked_add(amount))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        if subtract_repair_damage(card, amount, turn).is_none() {
            return Ok(Admission::NeedsGameplay);
        }
        card["normalDamageRemovedThisTurn"] = total.into();
        let source = &mut staged["instances"][ambassador];
        source["rotated"] = true.into();
        source["rotationSequence"] = rotation.into();
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        if automatic {
            self.append_automatic_choice(actor, actor, "public", sequence);
        }
        self.append_action_record(
            "nativeCharacterRotations",
            json!({
                "id":ambassador,"generation":generation,"turn":turn,"sequence":rotation
            }),
        );
        self.append_action_record(
            "sourceActions",
            isa_repair_action(ambassador, generation, turn, rotation, target, amount),
        );
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = (serial + 1).into();
        let outcome = self.plan_basic_action_continuation(board.cursor, 0, sequence, serial);
        let continuation = match outcome {
            Ok(Some(continuation)) if self.basic_combat_history().is_some() => continuation,
            other => {
                self.snapshot = original;
                return other.map(|_| Admission::NeedsGameplay);
            }
        };
        if let Err(error) =
            self.write_basic_action_continuation(actor, continuation, sequence, serial)
        {
            self.snapshot = original;
            return Err(error);
        }
        self.complete_basic_action(actor, command_id, version, Some(original))
    }

    fn apply_basic_repair(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        (source, amount): (&str, u64),
        automatic: bool,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        let sequence = board
            .sequence
            .checked_add(u64::from(automatic))
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("repair sequence"))?;
        let mut staged = self.snapshot.clone();
        let payment_start = board.serial + u64::from(automatic);
        let funded =
            self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor);
        let payment_serial = if funded {
            let (Some(frame), Some(payers)) = (payment_frame, self.basic_corporation_payers(actor))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let application = self.snapshot["paymentReceipts"]
                .as_array()
                .map_or(0, Vec::len);
            let plan = match plan_corporation_payment(
                &payers.payer,
                &payers.others,
                &payers.debts,
                payers.source,
                amount,
                application,
                frame.answers,
            ) {
                Ok(plan) => plan,
                Err(PaymentInterruption::Prompt(prompt)) => {
                    let Some(name) = self.basic_corporation_name(prompt.source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    staged["sequence"] = sequence.into();
                    staged["nextSerial"] = payment_start.into();
                    staged["currentArgs"] = args.clone();
                    if automatic {
                        staged["events"].as_array_mut().ok_or_else(|| KernelError::InvalidSnapshot("events"))?
                            .push(json!({"sequence":sequence,"type":"public","summary":AUTOMATIC_CHOICE,
                                "seatId":actor,"data":{"visibility":"public","commandActorSeatId":actor}}));
                    }
                    suspend_corporation_payment(&mut staged, frame, &prompt, name)?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(PaymentInterruption::Refused(source)) => {
                    let Some(name) = self.basic_corporation_name(source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    suspend_corporation_refusal(&mut staged, frame, source, name, None)?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(_) => return Ok(Admission::NeedsGameplay),
            };
            staged["sequence"] = sequence.into();
            let next = settle_corporation_payment(
                &mut staged,
                &plan,
                &ApplicationContext {
                    actor,
                    turn,
                    sequence,
                    amount,
                    character: None,
                    event: None,
                },
                payment_start,
            )?;
            next - 1
        } else {
            let seat = &self.snapshot["factions"][board.seat];
            let Some(amount) = i64::try_from(amount).ok() else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((ordinary, temporary)) = plan_basic_spend(seat, amount) else {
                return Ok(Admission::NeedsGameplay);
            };
            let spent = seat["appliedInfluence"]
                .as_i64()
                .and_then(|applied| applied.checked_add(ordinary))
                .ok_or_else(|| KernelError::InvalidSnapshot("appliedInfluence"))?;
            let seat = &mut staged["factions"][board.seat];
            write_basic_application(seat, turn, spent.into())?;
            consume_scheduled_temporary(seat, temporary, true)?;
            payment_start
        };
        let serial = payment_serial
            .checked_add(3)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("repair serial"))?;
        let next = (board.cursor + 1)
            % self.snapshot["initiative"]
                .as_array()
                .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?
                .len();
        let next_actor = self.snapshot["initiative"][next]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative seat"))?
            .to_owned();
        let chance = self.action_chance_count(actor, turn);
        let version = self.next_version()?;
        let card = &mut staged["instances"][source];
        if subtract_repair_damage(card, amount, turn).is_none() {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(total) = card["normalDamageRemovedThisTurn"]
            .as_u64()
            .and_then(|removed| removed.checked_add(amount))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        card["normalDamageRemovedThisTurn"] = total.into();
        card["rotated"] = true.into();
        card["rotationSequence"] = (payment_serial + 1).into();
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        if automatic {
            self.append_automatic_choice(actor, actor, "public", sequence);
        }
        if !funded {
            self.append_action_record(
                "paymentReceipts",
                ordinary_payment_receipt(actor, payment_serial, sequence, turn, amount),
            );
        }
        self.append_action_record(
            "sourceActions",
            repair_action(source, turn, payment_serial + 1),
        );
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = (serial + 1).into();
        let Some(prompt) = self.plan_basic_action(&next_actor, None, None) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, sequence, serial);
        if self.basic_combat_history().is_none() {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        }
        let backup = prompt.is_forced_pass().then_some(original);
        self.complete_basic_action(actor, command_id, version, backup)
    }

    pub(crate) fn complete_basic_action(
        &mut self,
        actor: &str,
        command_id: &str,
        version: u64,
        backup: Option<Value>,
    ) -> Result<Admission, KernelError> {
        if let Some(backup) = backup {
            let start = self.snapshot["events"]
                .as_array()
                .expect("validated events")
                .len();
            let resolved = self.pump_basic_action_and_draw(actor);
            if !matches!(resolved, Ok(true)) {
                self.snapshot = backup;
                return resolved.map(|_| Admission::NeedsGameplay);
            }
            if backup["activeSeat"] != actor {
                for event in &mut self.snapshot["events"]
                    .as_array_mut()
                    .expect("validated events")[start..]
                {
                    if let Some(data) = event["data"].as_object_mut() {
                        data.shift_remove("commandActorSeatId");
                    }
                }
            }
        }
        Ok(self.complete_success(command_id, version))
    }

    fn pump_basic_action_and_draw(&mut self, actor: &str) -> Result<bool, KernelError> {
        if !self.pump_basic_action_passes(actor)? {
            return Ok(false);
        }
        self.pump_basic_draw(actor)
    }

    fn plan_basic_action_continuation(
        &self,
        cursor: usize,
        pass_count: usize,
        sequence: u64,
        serial: u64,
    ) -> Result<Option<BasicActionContinuation>, KernelError> {
        let order = self.snapshot["initiative"]
            .as_array()
            .expect("validated initiative");
        if pass_count == order.len() {
            let chooser = order[0].as_str().expect("validated initiative");
            let Some(resolution) = self.plan_basic_conflicts(sequence, serial)? else {
                return Ok(None);
            };
            let Some(prompt) = self.basic_discard_prompt_with_returns(
                chooser,
                resolution.sequence,
                resolution.serial,
                None,
                |id| resolution.returns_to_hand(id),
            ) else {
                return Ok(None);
            };
            return Ok(Some(BasicActionContinuation::Draw { prompt, resolution }));
        }
        let cursor = (cursor + 1) % order.len();
        let chooser = order[cursor].as_str().expect("validated initiative");
        let Some(prompt) = self.plan_basic_action(chooser, None, None) else {
            return Ok(None);
        };
        prompt.check_counters(sequence, serial)?;
        Ok(Some(BasicActionContinuation::Action { cursor, prompt }))
    }

    pub(crate) fn finish_skipped_basic_action(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let count = self.snapshot["initiative"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("initiative"))?
            .len();
        let Some(continuation) = self.plan_basic_action_continuation(0, count, sequence, serial)?
        else {
            return Ok(false);
        };
        self.write_basic_action_continuation(actor, continuation, sequence, serial)?;
        self.pump_basic_draw(actor)
    }

    fn write_basic_action_continuation(
        &mut self,
        actor: &str,
        continuation: BasicActionContinuation,
        sequence: u64,
        serial: u64,
    ) -> Result<(), KernelError> {
        match continuation {
            BasicActionContinuation::Action { cursor, prompt } => {
                self.write_basic_action_prompt(cursor, &prompt, sequence, serial);
            }
            BasicActionContinuation::Draw { prompt, resolution } => {
                let (discard_serial, frame) =
                    self.resolve_basic_conflicts(actor, resolution, sequence)?;
                if self.snapshot.get("resolvingConflictId").is_some() {
                    return Ok(());
                }
                self.begin_basic_draw_after_conflicts(prompt, discard_serial, frame)?;
            }
        }
        Ok(())
    }

    pub(crate) fn begin_basic_draw_after_conflicts(
        &mut self,
        mut prompt: Value,
        serial: u64,
        frame: Option<Value>,
    ) -> Result<(), KernelError> {
        let cursor = self.snapshot["cursor"].clone();
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        prompt["decisionId"] = format!("dec-{sequence}-{serial}").into();
        self.begin_basic_draw(prompt, serial);
        if let Some(frame) = frame {
            let choice = self
                .basic_discard_order_prompt(&frame, serial)
                .ok_or(KernelError::InvalidSnapshot("discard order"))?;
            self.snapshot["cursor"] = cursor;
            self.snapshot["activeSeat"] = choice["chooserSeat"].clone();
            self.snapshot["pending"] = choice;
            self.snapshot["discardCommandContinuation"] = frame;
        }
        Ok(())
    }

    pub(crate) fn pump_basic_action_passes(
        &mut self,
        command_actor: &str,
    ) -> Result<bool, KernelError> {
        loop {
            let pending = &self.snapshot["pending"];
            if pending["resume"]["flow"] != "action"
                || pending["options"] != json!([{"id":"pass","label":"Pass"}])
            {
                return Ok(true);
            }
            let Some(board) = self.basic_action_board() else {
                return Ok(false);
            };
            let Some(chooser) = pending["chooserSeat"].as_str().map(str::to_owned) else {
                return Ok(false);
            };
            let seat = &self.snapshot["factions"][board.seat];
            let message = format!(
                "{} passes.",
                seat["displayName"].as_str().unwrap_or(&chooser)
            );
            let turn = self.snapshot["turn"].as_u64().expect("validated turn");
            let mut passes = self.snapshot["passMarks"]
                .as_array()
                .expect("validated passes")
                .clone();
            if !passes.iter().any(|seat| seat == &chooser) {
                passes.push(chooser.as_str().into());
            }
            let sequence = board
                .sequence
                .checked_add(2)
                .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
                .ok_or_else(|| KernelError::InvalidSnapshot("sequence"))?;
            let count = self.action_chance_count(&chooser, turn);
            let Some(continuation) = self.plan_basic_action_continuation(
                board.cursor,
                passes.len(),
                sequence,
                board.serial,
            )?
            else {
                return Ok(false);
            };
            let start = self.snapshot["events"]
                .as_array()
                .expect("validated events")
                .len();
            self.append_automatic_choice(command_actor, &chooser, "public", sequence - 1);
            self.append_public_event(command_actor, message, sequence);
            self.note_basic_action(&chooser, board.seat, turn, count, sequence, false);
            self.snapshot["passMarks"] = json!(passes);
            self.write_basic_action_continuation(
                command_actor,
                continuation,
                sequence,
                board.serial,
            )?;
            self.attribute_basic_pump_events(command_actor, start);
        }
    }

    fn validate_sheridan_actions<'a>(
        &'a self,
        payments: &'a [Value],
        next_serial: u64,
        turn: u64,
        paid: &mut PaidActions<'a>,
    ) -> Option<(Vec<CreditChipUse<'a>>, usize)> {
        let actions = self.snapshot["sourceActions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut effects = 0;
        let mut credits = Vec::new();
        let mut validated_credits = 0;
        let mut operations = 0;
        let mut matched_frame = false;
        let mut once = HashSet::new();
        for action in actions
            .iter()
            .filter(|action| action["key"] == "activate:default")
        {
            let source = action["sourceId"].as_str()?;
            let card = &self.snapshot["instances"][source];
            if self.tension_reversal_source(source, card).is_some() {
                continue;
            }
            let definition = self.basic_named_entry(source, card)?;
            let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
            if !crate::resident_replacement::basic_sheridan_in_hand(definition, ruleset) {
                return None;
            }
            let actor = card["controllerSeat"].as_str()?;
            let seat = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|seat| seat["seatId"] == actor)?;
            let action_turn = action["turn"].as_u64()?;
            let id = action["id"].as_str()?;
            let serial: u64 = id.strip_prefix("card-action-")?.parse().ok()?;
            let rotation = serial.checked_add(1)?;
            let decision = rotation.checked_add(1)?;
            if seat["ambassadorInstanceId"] != source
                || !(1..=turn).contains(&action_turn)
                || !once.insert((source, action_turn))
                || decision >= next_serial
                || *action
                    != json!({"id":id,"sourceId":source,"generation":2,"turn":action_turn,
                    "key":"activate:default","canceled":false,"preserved":false})
            {
                return None;
            }
            let last = serial.checked_sub(1)?;
            let receipt_serial = if self.basic_payment_creates_corporate_debt(last.checked_sub(1)?)
            {
                last.checked_sub(1)?
            } else {
                last
            };
            let prior_id = format!("payment-{receipt_serial}");
            let receipt = payments.iter().find(|receipt| {
                receipt["id"] == prior_id
                    && receipt["actor"] == actor
                    && receipt["characterId"] == source
                    && receipt["turn"] == action_turn
                    && receipt["actionKey"]
                        .as_str()
                        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                        .is_some_and(|key| key[7] == "effect")
            });
            let native = self.snapshot["nativeCharacterActions"]
                .as_array()?
                .iter()
                .find(|native| native["actionId"] == id);
            let character_payments = self.snapshot["characterPayments"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            let waived = if receipt.is_none() {
                character_payments.iter().find_map(|row| {
                    let key: Value = serde_json::from_str(row["key"].as_str()?).ok()?;
                    (key[0] == action_turn
                        && key[1] == actor
                        && key[3] == source
                        && key[7] == "effect")
                        .then_some(key)
                })
            } else {
                None
            };
            let ordinal = if let Some(receipt) = receipt {
                let key: Value = serde_json::from_str(receipt["actionKey"].as_str()?).ok()?;
                key[2].as_u64()?.max(1)
            } else if let Some(key) = &waived {
                key[2].as_u64().filter(|ordinal| *ordinal > 0)?
            } else {
                0
            };
            let cost = ordinal.checked_mul(3)?;
            let (previous_rotation, previous) = self.previous_basic_action(source, rotation)?;
            let key = json!([
                action_turn,
                actor,
                ordinal,
                source,
                2,
                previous_rotation,
                previous,
                "effect"
            ])
            .to_string();
            let credit = character_payments.iter().find(|row| row["key"] == key);
            if let Some(row) = credit {
                let remaining = row["remaining"].as_u64()?;
                if *row
                    != json!({
                        "key":key,"actor":actor,"cardId":source,"generation":2,"remaining":remaining
                    })
                {
                    return None;
                }
                if receipt.is_some() {
                    if remaining != 0 {
                        return None;
                    }
                } else {
                    let discount = cost.checked_add(remaining)?;
                    if cost == 0 || discount % 2 != 0 {
                        return None;
                    }
                    credits.push(CreditChipUse {
                        actor,
                        host: source,
                        rotation,
                        chips: discount / 2,
                    });
                }
                validated_credits += 1;
            } else if waived.is_some() {
                return None;
            }
            if let Some(receipt) = receipt {
                let discount = match receipt.get("discount") {
                    Some(value) if credit.is_some() => value.as_u64().filter(|discount| {
                        *discount > 0 && *discount < cost && discount % 2 == 0
                    })?,
                    Some(_) => return None,
                    None => 0,
                };
                let sequence = receipt["sequence"].as_u64()?;
                let mut amount = 0u64;
                let mut next = None;
                let mut self_paid = false;
                for payment in payments
                    .iter()
                    .filter(|payment| payment["actionKey"] == key)
                {
                    let record = payment["id"]
                        .as_str()?
                        .strip_prefix("payment-")?
                        .parse::<u64>()
                        .ok()?;
                    let payer = payment["payer"].as_str()?;
                    let applied = payment["amount"].as_u64().filter(|n| *n > 0)?;
                    let mut expected =
                        ordinary_payment_receipt(actor, record, sequence, action_turn, applied);
                    expected["characterId"] = source.into();
                    expected["characterGeneration"] = 2.into();
                    expected["actionKey"] = key.clone().into();
                    expected["payer"] = payer.into();
                    if discount > 0 {
                        expected["discount"] = discount.into();
                    }
                    if *payment != expected
                        || self_paid
                        || next.is_some_and(|next| next != record)
                        || (payer != actor
                            && !self.basic_corporate_foreign_receipt(actor, payer, payment))
                    {
                        return None;
                    }
                    self_paid = payer == actor;
                    amount = amount.checked_add(applied)?;
                    next = Some(record.checked_add(
                        1 + u64::from(self.basic_payment_creates_corporate_debt(record)),
                    )?);
                    effects += 1;
                    if action_turn == turn {
                        let (total, _) = paid.by_actor.entry(payer).or_default();
                        *total = total.checked_add(i64::try_from(applied).ok()?)?;
                    }
                }
                if amount.checked_add(discount)? != cost || next != Some(serial) {
                    return None;
                }
                if discount > 0 {
                    credits.push(CreditChipUse {
                        actor,
                        host: source,
                        rotation,
                        chips: discount / 2,
                    });
                }
            }
            if action_turn == turn {
                if !paid.rotated.insert(source)
                    || card["rotationSequence"] != rotation
                    || !self.snapshot["nativeCharacterRotations"]
                        .as_array()?
                        .contains(
                            &json!({"id":source,"generation":2,"turn":turn,"sequence":rotation}),
                        )
                    || native
                        != Some(
                            &json!({"actor":actor,"id":source,"generation":2,"kind":"effect",
                        "paymentKey":key,"turn":turn,"actionId":id}),
                        )
                {
                    return None;
                }
            }
            let source_choice_end = decision.checked_add(1)?;
            let direct_id = format!("conflict-{source_choice_end}");
            let targeted_id = format!("conflict-{}", source_choice_end + 1);
            let history = self.snapshot["conflicts"].as_array()?;
            if let Some(conflict) = history
                .iter()
                .filter(|conflict| conflict["initiatedPhase"] == "action")
                .find(|conflict| {
                    conflict["id"] == direct_id && conflict["targetLocationId"].is_null()
                        || conflict["type"] == "military" && conflict["id"] == targeted_id
                })
            {
                let conflict_serial = conflict["id"]
                    .as_str()?
                    .strip_prefix("conflict-")?
                    .parse()
                    .ok()?;
                if conflict["declaredTurn"] != action_turn
                    || conflict["initiatorSeat"] != actor
                    || !self.snapshot["operations"].as_array()?.contains(
                        &sheridan_generation_operation(
                            actor,
                            conflict["cardInstanceId"].as_str()?,
                            action_turn,
                            conflict_serial,
                            if crate::resident_action_start::arrogant_conflict(conflict) {
                                self.arrogant_immediate_receipt_serial(conflict)?
                            } else {
                                conflict_serial.checked_add(1)?
                            },
                        ),
                    )
                {
                    return None;
                }
                operations += 1;
            } else {
                let frame = &self.snapshot["immediateDeclaration"];
                let pending = &self.snapshot["pending"];
                let choosing_source = pending["kind"] != "war-target";
                let sequence = self.snapshot["sequence"].as_u64()?;
                let expected = if choosing_source {
                    let options = self.basic_sheridan_conflict_sources(actor, None)?;
                    if options.len() < 2 {
                        return None;
                    }
                    self.sheridan_conflict_prompt(actor, source, &key, sequence, decision, options)?
                } else {
                    let card = pending["questionSourceId"].as_str()?;
                    let instance = self.snapshot["instances"].get(card)?;
                    if instance["zone"] != "support"
                        || instance["faceDown"] != true
                        || instance["ownerSeat"] != actor
                        || instance["controllerSeat"] != actor
                        || instance["entryGeneration"] != 1
                    {
                        return None;
                    }
                    let conflict = self.basic_sheridan_conflict(
                        actor,
                        card,
                        source_choice_end,
                        history.len(),
                        turn,
                        None,
                    )?;
                    self.basic_printed_military_target_prompt(
                        actor,
                        card,
                        (sequence, source_choice_end),
                        &conflict,
                        Some(&key),
                    )?
                };
                if matched_frame
                    || action_turn != turn
                    || next_serial != source_choice_end + u64::from(!choosing_source)
                    || *frame
                        != json!({"actor":actor,"eventId":source,"generation":2,
                        "beforeIds":history.iter().map(|conflict| conflict["id"].clone()).collect::<Vec<_>>(),
                        "cursor":self.snapshot["cursor"],"ordinal":ordinal,"choosing":choosing_source,"cardOnly":true})
                    || self.snapshot["initiative"][self.snapshot["cursor"].as_u64()? as usize]
                        != actor
                    || self.action_chance_count(actor, turn) != ordinal + 1
                    || *pending != expected
                {
                    return None;
                }
                matched_frame = true;
            }
        }
        (matched_frame == self.snapshot.get("immediateDeclaration").is_some()
            && operations
                == self.snapshot["operations"]
                    .as_array()?
                    .iter()
                    .filter(|op| op["kind"] == "conflictGeneration")
                    .count()
            && operations
                == self.snapshot["conflicts"]
                    .as_array()?
                    .iter()
                    .filter(|conflict| conflict["initiatedPhase"] == "action")
                    .count()
            && effects
                == payments
                    .iter()
                    .filter(|payment| {
                        payment["actionKey"]
                            .as_str()
                            .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                            .is_some_and(|key| key[7] == "effect")
                    })
                    .count())
        .then_some((credits, validated_credits))
    }

    fn sheridan_conflict_prompt(
        &self,
        actor: &str,
        source: &str,
        payment_key: &str,
        sequence: u64,
        serial: u64,
        options: Vec<Value>,
    ) -> Option<Value> {
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let card = self.snapshot["instances"].get(source)?;
        Some(
            json!({"questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"chooser","prompt":"Choose a legal conflict source to initiate immediately.",
            "publicPrompt":format!("{name} is choosing a conflict source."),"options":options,"min":1,"max":1,
            "resume":{"flow":"immediate-declaration-source","eventId":source,"generation":2,
                "questionSourceId":source,"questionSourceIdentity":{"id":source,"definitionId":card["definitionId"],
                    "ownerSeat":actor,"controllerSeat":actor,"zone":"innerCircle","public":true,"knownTo":[actor]},
                "characterActionActor":{"actor":actor,"id":source,"generation":2,"kind":"effect","paymentKey":payment_key}},
            "decisionId":format!("dec-{sequence}-{serial}")}),
        )
    }

    fn open_basic_sheridan_conflict(
        &mut self,
        board: ActionBoard,
        actor: &str,
        source: &str,
        command_id: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let card = &self.snapshot["instances"][source];
        let seat = &self.snapshot["factions"][board.seat];
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        let ordinal = self.action_chance_count(actor, turn);
        let Some(cost) = ordinal.checked_mul(3) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(applied) = seat["appliedInfluence"]
            .as_u64()
            .and_then(|applied| applied.checked_add(cost))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let chips = self.basic_credit_chips(source);
        let funded = cost > 0
            && (!chips.is_empty()
                || self.basic_active_corporation(actor)
                || self.basic_has_corporate_obligation(actor));
        if seat["ambassadorInstanceId"] != source
            || card["rotated"] != false
            || card["neutralized"] != false
            || seat["influenceRating"]
                .as_u64()
                .is_none_or(|rating| applied > rating)
            || self.basic_named_entry(source, card).is_none()
        {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(options) = self
            .basic_sheridan_conflict_sources(actor, None)
            .filter(|options| !options.is_empty())
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let payment_key = self.basic_payment_key(actor, source, "effect", turn);
        let mut ledger = None;
        let action_serial = if funded {
            let Some(frame) = payment_frame else {
                return Ok(Admission::NeedsGameplay);
            };
            let context = ApplicationContext {
                actor,
                turn,
                sequence: board.sequence,
                amount: cost,
                character: Some((source, 2, &payment_key)),
                event: None,
            };
            match self.prepare_development_payment(
                frame,
                args,
                &chips,
                "effect",
                &context,
                board.serial,
            )? {
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Suspended(snapshot),
                )) => {
                    let version = self.next_version()?;
                    self.snapshot = snapshot;
                    return Ok(self.complete_success(command_id, version));
                }
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Paid {
                        ledger: state,
                        next_serial,
                    },
                )) => {
                    ledger = Some(state);
                    next_serial
                }
                Some(crate::resident_credit_chip::CreditApplication::Unaffordable) => {
                    return Ok(self.reject_command(
                        command_id,
                        "illegal",
                        crate::resident_credit_chip::CREDIT_CHIP_UNAFFORDABLE,
                    ));
                }
                None => return Ok(Admission::NeedsGameplay),
            }
        } else {
            board.serial + u64::from(cost > 0)
        };
        let rotation = action_serial + 1;
        let decision_serial = rotation + 1;
        if decision_serial >= MAX_SAFE_INTEGER - 4 {
            return Err(KernelError::InvalidSnapshot("extra conflict counters"));
        }
        let Some(prompt) = self.sheridan_conflict_prompt(
            actor,
            source,
            &payment_key,
            board.sequence,
            decision_serial,
            options.clone(),
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        let before_ids = self.snapshot["conflicts"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("conflicts"))?
            .iter()
            .map(|entry| entry["id"].clone())
            .collect::<Vec<_>>();
        let version = self.next_version()?;
        let automatic_sequence = if options.len() == 1 {
            Some(self.next_event_sequence()?)
        } else {
            None
        };
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["immediateDeclaration"] = json!({"actor":actor,"eventId":source,"generation":2,
            "beforeIds":before_ids,"cursor":board.cursor,"ordinal":ordinal,"choosing":true,"cardOnly":true});
        if let Some(mut ledger) = ledger {
            for field in [
                "factions",
                "paymentReceipts",
                "corporateDebts",
                "instances",
                "discardOrder",
                "characterPayments",
            ] {
                if let Some(value) = ledger
                    .as_object_mut()
                    .and_then(|state| state.shift_remove(field))
                {
                    self.snapshot[field] = value;
                }
            }
        } else if cost > 0 {
            let mut receipt =
                ordinary_payment_receipt(actor, board.serial, board.sequence, turn, cost);
            if let Some(fields) = receipt.as_object_mut() {
                let index = fields.len() - 1;
                fields.shift_insert(index, "characterId".into(), source.into());
                fields.shift_insert(index + 1, "characterGeneration".into(), 2.into());
                fields.shift_insert(index + 2, "actionKey".into(), payment_key.clone().into());
            }
            self.append_action_record("paymentReceipts", receipt);
            write_basic_application(
                &mut self.snapshot["factions"][board.seat],
                turn,
                applied.into(),
            )?;
        }
        let action_id = format!("card-action-{action_serial}");
        self.append_action_record(
            "sourceActions",
            json!({"id":action_id,"sourceId":source,"generation":2,
            "turn":turn,"key":"activate:default","canceled":false,"preserved":false}),
        );
        self.append_action_record(
            "nativeCharacterRotations",
            json!({"id":source,"generation":2,"turn":turn,"sequence":rotation}),
        );
        self.append_action_record(
            "nativeCharacterActions",
            json!({"actor":actor,"id":source,"generation":2,
            "kind":"effect","paymentKey":payment_key,"turn":turn,"actionId":action_id}),
        );
        self.snapshot["instances"][source]["rotated"] = true.into();
        self.snapshot["instances"][source]["rotationSequence"] = rotation.into();
        self.snapshot["pending"] = prompt;
        self.snapshot["nextSerial"] = (decision_serial + 1).into();
        self.note_basic_action(actor, board.seat, turn, ordinal, board.sequence, true);
        self.snapshot["resumeStack"] =
            json!([{"type":"after-action","actor":actor,"substantive":true}]);
        if let ([sole], Some(sequence)) = (options.as_slice(), automatic_sequence) {
            let Some(id) = sole["id"]
                .as_str()
                .and_then(|id| id.strip_prefix("declare:"))
            else {
                self.snapshot = original;
                return Ok(Admission::NeedsGameplay);
            };
            self.append_automatic_choice(actor, actor, "chooser", sequence);
            let staged = self.select_sheridan_conflict(
                &board,
                actor,
                id,
                decision_serial + 1,
                sequence,
                command_id,
                version,
            );
            if !matches!(&staged, Ok(Admission::Recorded { .. })) {
                self.snapshot = original;
            }
            staged
        } else {
            Ok(self.complete_success(command_id, version))
        }
    }

    pub(crate) fn submit_basic_sheridan_conflict(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board() else {
            return Ok(Admission::NeedsGameplay);
        };
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if pending["decisionId"] != args["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let options = args["optionIds"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let [option] = options else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !pending["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|entry| &entry["id"] == option))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let Some(option) = option.as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        let choosing_target = pending["kind"] == "war-target";
        let card = if choosing_target {
            pending["questionSourceId"].as_str()
        } else {
            option.strip_prefix("declare:")
        };
        let Some(card) = card.map(str::to_owned) else {
            return Ok(Admission::NeedsGameplay);
        };
        let target = choosing_target.then(|| option.to_owned());
        let version = self.next_version()?;
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let result = if choosing_target {
            self.complete_sheridan_conflict(
                &board,
                actor,
                (&card, target.as_deref()),
                board.serial,
                board.sequence,
                command_id,
                version,
            )
        } else {
            self.select_sheridan_conflict(
                &board,
                actor,
                &card,
                board.serial,
                board.sequence,
                command_id,
                version,
            )
        };
        if !matches!(&result, Ok(Admission::Recorded { .. })) {
            self.snapshot = original;
        }
        result
    }

    fn select_sheridan_conflict(
        &mut self,
        board: &ActionBoard,
        actor: &str,
        card: &str,
        serial: u64,
        sequence: u64,
        command_id: &str,
        version: u64,
    ) -> Result<Admission, KernelError> {
        let Some(turn) = self.snapshot["turn"].as_u64() else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(index) = self.snapshot["conflicts"].as_array().map(Vec::len) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(conflict) = self.basic_sheridan_conflict(actor, card, serial, index, turn, None)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let mut target = None;
        let Some((_, behavior)) = self.basic_conflict_card_behavior(card) else {
            return Ok(Admission::NeedsGameplay);
        };
        if crate::resident_declaration::printed_military_needs_target(&behavior["conflict"]) {
            let Some(options) = self.basic_printed_military_targets(actor, turn, Some(serial))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            if let [sole] = options.as_slice() {
                target = sole["id"].as_str().map(str::to_owned);
                if target.is_none() {
                    return Ok(Admission::NeedsGameplay);
                }
            } else if !options.is_empty() {
                let Some(key) =
                    self.snapshot["pending"]["resume"]["characterActionActor"]["paymentKey"]
                        .as_str()
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                let Some(prompt) = self.basic_printed_military_target_prompt(
                    actor,
                    card,
                    (sequence, serial),
                    &conflict,
                    Some(key),
                ) else {
                    return Ok(Admission::NeedsGameplay);
                };
                self.snapshot["instances"][card]["zone"] = "support".into();
                self.snapshot["instances"][card]["faceDown"] = true.into();
                self.snapshot["immediateDeclaration"]["choosing"] = false.into();
                self.snapshot["pending"] = prompt;
                self.snapshot["nextSerial"] = (serial + 1).into();
                return Ok(self.complete_success(command_id, version));
            } else {
                return Ok(Admission::NeedsGameplay);
            }
        }
        self.complete_sheridan_conflict(
            board,
            actor,
            (card, target.as_deref()),
            serial,
            sequence,
            command_id,
            version,
        )
    }

    fn complete_sheridan_conflict(
        &mut self,
        board: &ActionBoard,
        actor: &str,
        (card, target_option): (&str, Option<&str>),
        serial: u64,
        sequence: u64,
        command_id: &str,
        version: u64,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        let index = self.snapshot["conflicts"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("conflicts"))?
            .len();
        let target = if let Some(option) = target_option {
            let Some(target) = self.basic_military_target(option) else {
                return Ok(Admission::NeedsGameplay);
            };
            Some(target)
        } else {
            None
        };
        let Some(mut conflict) = self.basic_sheridan_conflict(
            actor,
            card,
            serial,
            index,
            turn,
            target.map(|(defender, location, _)| (defender, location)),
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        let sequence = if let Some((_, _, target)) = target {
            let seats = self.snapshot["factions"]
                .as_array()
                .ok_or_else(|| KernelError::InvalidSnapshot("factions"))?;
            let name = seats[board.seat]["displayName"]
                .as_str()
                .ok_or_else(|| KernelError::InvalidSnapshot("displayName"))?;
            let sequence = self.next_event_sequence()?;
            self.append_public_event(
                actor,
                format!("{name} declares war conflict against {target}."),
                sequence,
            );
            sequence
        } else {
            sequence
        };
        let conflict_id = format!("conflict-{serial}");
        let Some(receipt_serial) = self.apply_arrogant_immediate_reveal(
            &mut conflict, turn, serial + 1,
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        self.snapshot["instances"][card]["zone"] = "support".into();
        self.snapshot["instances"][card]["faceDown"] = false.into();
        self.append_action_record("conflicts", conflict);
        self.append_action_record(
            "operations",
            sheridan_generation_operation(actor, card, turn, serial, receipt_serial),
        );
        let mut marks = self.snapshot["observedMarkedPlays"]
            .as_array()
            .cloned()
            .ok_or_else(|| KernelError::InvalidSnapshot("marks"))?;
        for prefix in ["", "granted:", "reacted:"] {
            marks.push(format!("{prefix}conflict:{conflict_id}").into());
        }
        marks.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        self.snapshot["observedMarkedPlays"] = json!(marks);
        self.snapshot
            .as_object_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("match"))?
            .shift_remove("immediateDeclaration");
        self.snapshot["resumeStack"] = json!([]);
        self.snapshot["passMarks"] = json!([]);
        let order = self.snapshot["initiative"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?;
        let next = (board.cursor + 1) % order.len();
        let next_actor = order[next]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("next actor"))?;
        let Some(prompt) = self.plan_basic_action(next_actor, None, None) else {
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, sequence, receipt_serial + 1);
        if prompt.is_forced_pass() && !self.pump_basic_action_and_draw(actor)? {
            return Ok(Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn finish_basic_replacement(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        (target, incoming, personality, cost): (&str, &str, &str, u64),
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let mut ledger = None;
        let next_serial = if cost > 0
            && (self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor))
        {
            let Some(frame) = payment_frame else {
                return Ok(Admission::NeedsGameplay);
            };
            let context = ApplicationContext {
                actor,
                turn,
                sequence: board.sequence,
                amount: cost,
                character: None,
                event: None,
            };
            match self.prepare_corporate_application(frame, &context, None, args, board.serial)? {
                Some(CorporateApplication::Suspended(snapshot)) => {
                    self.snapshot = snapshot;
                    return Ok(self.complete_success(command_id, version));
                }
                Some(CorporateApplication::Paid {
                    ledger: state,
                    next_serial,
                }) => {
                    ledger = Some(state);
                    next_serial
                }
                None => return Ok(Admission::NeedsGameplay),
            }
        } else {
            board
                .serial
                .checked_add(u64::from(cost > 0))
                .ok_or_else(|| KernelError::InvalidSnapshot("replacement payment serial"))?
        };
        let serial = Some(next_serial)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("replacement serial"))?;
        let prior_count = self.action_chance_count(actor, turn);
        let order = self.snapshot["initiative"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?;
        let next = (board.cursor + 1) % order.len();
        let next_actor = order[next]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative seat"))?
            .to_owned();
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        if cost > 0 {
            if let Some(mut ledger) = ledger {
                for field in ["factions", "paymentReceipts", "corporateDebts"] {
                    if let Some(value) = ledger
                        .as_object_mut()
                        .and_then(|state| state.shift_remove(field))
                    {
                        self.snapshot[field] = value;
                    }
                }
            } else {
                let seat = &self.snapshot["factions"][board.seat];
                let Some(cost_i) = i64::try_from(cost).ok() else {
                    self.snapshot = original;
                    return Ok(Admission::NeedsGameplay);
                };
                let Some((ordinary, temporary)) = plan_basic_spend(seat, cost_i) else {
                    self.snapshot = original;
                    return Ok(Admission::NeedsGameplay);
                };
                let applied = seat["appliedInfluence"]
                    .as_i64()
                    .and_then(|applied| applied.checked_add(ordinary))
                    .ok_or_else(|| KernelError::InvalidSnapshot("replacement payment"))?;
                let seat = &mut self.snapshot["factions"][board.seat];
                write_basic_application(seat, turn, applied.into())?;
                consume_scheduled_temporary(seat, temporary, true)?;
                let mut receipt =
                    ordinary_payment_receipt(actor, board.serial, board.sequence, turn, cost);
                if temporary > 0 {
                    receipt["ordinary"] = ordinary.into();
                    receipt["temporary"] = temporary.into();
                }
                self.append_action_record("paymentReceipts", receipt);
            }
        }
        let Some(Some(summary)) = self.event_catalog.as_deref().and_then(|catalog| {
            crate::resident_replacement::apply_character_replacement(
                &mut self.snapshot,
                catalog,
                actor,
                turn,
                (target, Some(incoming), personality),
                cost > 0,
            )
        }) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.append_public_event(actor, summary, sequence);
        self.note_basic_action(actor, board.seat, turn, prior_count, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        let Some(prompt) = self.plan_basic_action(&next_actor, None, None) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, sequence, serial);
        let backup = prompt.is_forced_pass().then_some(original);
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn resolve_basic_event_reversal(
        &mut self,
        board: ActionBoard,
        actor: &str,
        target: &str,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        use crate::resident_event::{
            basic_reversal_cost, ordinary_event_payment, special_entry_marks,
        };

        let Some(choices) = self.basic_reversal_choices(actor, &event.definition) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some((play, _)) = choices.into_iter().find(|(play, _)| play["id"] == target) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some((cost, turn, name, target_name, source_name)) = (|| {
            let catalog = self.event_catalog.as_deref()?;
            Some((
                basic_reversal_cost(play)?,
                self.snapshot["turn"].as_u64()?,
                self.snapshot["factions"][board.seat]["displayName"].as_str()?,
                catalog.get(play["definitionId"].as_str()?)?["name"].as_str()?,
                event.definition["name"].as_str()?,
            ))
        })() else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(applied) = self.snapshot["factions"][board.seat]["appliedInfluence"].as_u64()
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let mut staged = self.snapshot.clone();
        let funded = cost != 0
            && (self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor));
        let mut payment_serial = board.serial;
        if funded {
            let (Some(frame), Some(payers)) = (payment_frame, self.basic_corporation_payers(actor))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let application = self.snapshot["paymentReceipts"]
                .as_array()
                .map_or(0, Vec::len);
            let plan = match plan_corporation_payment(
                &payers.payer,
                &payers.others,
                &payers.debts,
                payers.source,
                cost,
                application,
                frame.answers,
            ) {
                Ok(plan) => plan,
                Err(PaymentInterruption::Prompt(prompt)) => {
                    if staged["pending"]["resume"]["flow"] != "target" {
                        staged["instances"][&event.target]["eventDefinitionSnapshot"] =
                            event.definition.clone();
                        staged["instances"][&event.target]["eventApplicationStart"] =
                            json!({"generation":1,"index":application,"sequence":board.sequence});
                    }
                    staged["instances"][&event.target]["eventApplicationDraft"] =
                        json!({"amount":cost,"effectTextPaid":cost,"printedPaid":0});
                    staged["currentArgs"] = args.clone();
                    let Some(name) = self.basic_corporation_name(prompt.source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    suspend_corporation_payment(&mut staged, frame, &prompt, name)?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(PaymentInterruption::Refused(source)) => {
                    let Some(name) = self.basic_corporation_name(source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    suspend_corporation_refusal(
                        &mut staged,
                        frame,
                        source,
                        name,
                        Some(&event.target),
                    )?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(_) => return Ok(Admission::NeedsGameplay),
            };
            payment_serial = settle_corporation_payment(
                &mut staged,
                &plan,
                &ApplicationContext {
                    actor,
                    turn,
                    sequence: board.sequence,
                    amount: cost,
                    character: None,
                    event: Some((&event.target, 1)),
                },
                board.serial,
            )?;
        } else if cost != 0 {
            let Some(cost) = i64::try_from(cost).ok() else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((ordinary, temporary)) =
                plan_basic_spend(&self.snapshot["factions"][board.seat], cost)
            else {
                return Ok(self.reject_command(
                    command_id,
                    "illegal",
                    "Not enough influence after the willing payments.",
                ));
            };
            let spent = i64::try_from(applied)
                .ok()
                .and_then(|applied| applied.checked_add(ordinary))
                .ok_or_else(|| KernelError::InvalidSnapshot("reversal payment"))?;
            let seat = &mut staged["factions"][board.seat];
            write_basic_application(seat, turn, spent.into())?;
            consume_scheduled_temporary(seat, temporary, true)?;
            payment_serial += 1;
        }
        let Some(reversal) = self.apply_event_operations(
            &mut staged,
            &event,
            actor,
            Some(target),
            turn,
            payment_serial,
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        payment_serial = payment_serial
            .checked_add(reversal.effect_serials)
            .ok_or_else(|| KernelError::InvalidSnapshot("reversal serial"))?;
        let sequence = board
            .sequence
            .checked_add(2)
            .filter(|n| *n <= MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("reversal sequence"))?;
        let serial = Some(payment_serial)
            .filter(|n| *n < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("reversal serial"))?;
        let next = (board.cursor + 1)
            % self.snapshot["initiative"]
                .as_array()
                .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?
                .len();
        let next_actor = self.snapshot["initiative"][next]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative seat"))?
            .to_owned();
        let chance = self.action_chance_count(actor, turn);
        let version = self.next_version()?;
        let reversed_summary = format!("{name} reverses {target_name} (Not Meant to Be).");
        let played_summary = format!("{name} plays {source_name}.");
        let source = &event.target;
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        if self.snapshot["pending"]["resume"]["flow"] != "target" {
            if funded {
                self.snapshot["instances"][source]["eventDefinitionSnapshot"] =
                    event.definition.clone();
                self.snapshot["instances"][source]["eventApplicationStart"] = json!({
                    "generation":1, "index":original["paymentReceipts"].as_array().map_or(0, Vec::len),
                    "sequence":board.sequence,
                });
            } else {
                self.stage_basic_event_start(&event, board.sequence);
            }
        }
        if cost != 0 && !funded {
            self.append_action_record(
                "paymentReceipts",
                ordinary_event_payment(actor, board.serial, board.sequence, turn, cost, source),
            );
        }
        let card = &mut self.snapshot["instances"][source];
        card["eventApplicationDraft"] =
            json!({"amount":cost,"effectTextPaid":cost,"printedPaid":0});
        card["eventApplicationActual"] = json!({"generation":1,"amount":cost,"entryAmount":0});
        card["zone"] = "discard".into();
        card["faceDown"] = false.into();
        card["discardedFromPlay"] = false.into();
        if let Some(pile) = self.snapshot["discardOrder"][actor].as_array_mut() {
            pile.insert(0, source.clone().into());
        }
        self.append_action_record("specialCardPlayHistory", json!({
            "definitionId":event.definition["id"],"instanceId":source,"generation":1,"playerSeat":actor,"turn":turn,
        }));
        for mark in special_entry_marks(source, 1) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        if let Some(marks) = self.snapshot["observedMarkedPlays"].as_array_mut() {
            marks.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        }
        self.append_public_event(actor, reversed_summary, sequence - 1);
        self.append_public_event(actor, played_summary, sequence);
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        let Some(prompt) = self.plan_basic_action(&next_actor, None, None) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, sequence, serial);
        let backup = prompt.is_forced_pass().then_some(original);
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn resolve_basic_elder_purge(
        &mut self,
        board: ActionBoard,
        actor: &str,
        (target, payer): (&str, &str),
        event: BasicEvent,
        command_id: &str,
        args: &Value,
        automatic: bool,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        use crate::resident_event::ordinary_event_payment;

        let Some(purge) = event.elder_purge() else {
            return Ok(Admission::NeedsGameplay);
        };
        let seat = &self.snapshot["factions"][board.seat];
        let (turn, name) = (
            self.snapshot["turn"]
                .as_u64()
                .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?,
            seat["displayName"]
                .as_str()
                .ok_or_else(|| KernelError::InvalidSnapshot("seat name"))?,
        );
        let summary = format!(
            "{name} plays {}.",
            event.definition["name"]
                .as_str()
                .ok_or_else(|| KernelError::InvalidSnapshot("event name"))?
        );
        let settlement_sequence = board
            .sequence
            .checked_add(u64::from(automatic))
            .filter(|sequence| *sequence < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("purge event sequence"))?;
        let sequence = settlement_sequence + 1;
        let mut staged = self.snapshot.clone();
        let start_serial = board.serial + u64::from(automatic);
        let funded =
            self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor);
        let payment_serial = if funded {
            let (Some(frame), Some(payers)) = (payment_frame, self.basic_corporation_payers(actor))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let application = self.snapshot["paymentReceipts"]
                .as_array()
                .map_or(0, Vec::len);
            let plan = match plan_corporation_payment(
                &payers.payer,
                &payers.others,
                &payers.debts,
                payers.source,
                purge.cost,
                application,
                frame.answers,
            ) {
                Ok(plan) => plan,
                Err(PaymentInterruption::Prompt(prompt)) => {
                    let Some(name) = self.basic_corporation_name(prompt.source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    staged["sequence"] = settlement_sequence.into();
                    staged["nextSerial"] = start_serial.into();
                    staged["currentArgs"] = args.clone();
                    if automatic {
                        staged["events"].as_array_mut().ok_or_else(|| KernelError::InvalidSnapshot("events"))?
                            .push(json!({"sequence":settlement_sequence,"type":"public","summary":AUTOMATIC_CHOICE,
                                "seatId":actor,"data":{"visibility":"public","commandActorSeatId":actor}}));
                    }
                    let card = &mut staged["instances"][&event.target];
                    card["eventApplicationDraft"] =
                        json!({"amount":purge.cost,"effectTextPaid":0,"printedPaid":purge.cost});
                    card["eventApplicationActual"] =
                        json!({"generation":1,"amount":0,"entryAmount":0});
                    suspend_corporation_payment(&mut staged, frame, &prompt, name)?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(PaymentInterruption::Refused(source)) => {
                    let Some(name) = self.basic_corporation_name(source.id) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    suspend_corporation_refusal(
                        &mut staged,
                        frame,
                        source,
                        name,
                        Some(&event.target),
                    )?;
                    let version = self.next_version()?;
                    self.snapshot = staged;
                    return Ok(self.complete_success(command_id, version));
                }
                Err(_) => return Ok(Admission::NeedsGameplay),
            };
            staged["sequence"] = settlement_sequence.into();
            let next = settle_corporation_payment(
                &mut staged,
                &plan,
                &ApplicationContext {
                    actor,
                    turn,
                    sequence: settlement_sequence,
                    amount: purge.cost,
                    character: None,
                    event: Some((&event.target, 1)),
                },
                start_serial,
            )?;
            next - 1
        } else {
            let Some(cost) = i64::try_from(purge.cost).ok() else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((ordinary, temporary)) = plan_basic_spend(seat, cost) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(spent) = seat["appliedInfluence"]
                .as_i64()
                .and_then(|paid| paid.checked_add(ordinary))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let seat = &mut staged["factions"][board.seat];
            write_basic_application(seat, turn, spent.into())?;
            consume_scheduled_temporary(seat, temporary, true)?;
            start_serial
        };
        let order = self.snapshot["initiative"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?;
        let next = (board.cursor + 1) % order.len();
        let next_actor = order[next]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("initiative seat"))?
            .to_owned();
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let Some(applied) = self.apply_mark_paid_event_operations(
            &mut staged,
            &event,
            actor,
            (target, payer),
            turn,
            payment_serial + 1,
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        let prompt_serial = payment_serial
            .checked_add(2 + applied.receipts.len() as u64 + applied.effect_serials)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("purge event serial"))?;
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        if automatic {
            self.append_automatic_choice(actor, actor, "public", settlement_sequence);
        }
        if !funded {
            self.append_action_record(
                "paymentReceipts",
                ordinary_event_payment(
                    actor,
                    payment_serial,
                    settlement_sequence,
                    turn,
                    purge.cost,
                    &event.target,
                ),
            );
        }
        self.append_public_event(actor, summary, sequence);
        self.apply_basic_event_with_operations(
            actor,
            event,
            turn,
            payment_serial + 1,
            sequence,
            applied.receipts,
            applied.effect_serials,
        );
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        let Some(prompt) = self.plan_basic_action(&next_actor, None, None) else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        self.write_basic_action_prompt(next, &prompt, sequence, prompt_serial);
        let backup = prompt.is_forced_pass().then_some(original);
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn basic_contingency_host_prompt(
        &self,
        actor: &str,
        source: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let card = self.snapshot["instances"].get(source)?;
        self.basic_vote_contingency_definition(card)?;
        if card["zone"] != "hand" || card["controllerSeat"] != actor || card["ownerSeat"] != actor {
            return None;
        }
        let hosts = self.basic_vote_contingency_hosts(card, actor)?;
        if hosts.len() <= 1 {
            return None;
        }
        let catalog = self.event_catalog.as_deref()?;
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let mut options = Vec::with_capacity(hosts.len());
        let mut entries = serde_json::Map::new();
        for (id, host) in hosts {
            let definition = catalog.get(host["definitionId"].as_str()?)?;
            options.push(json!({"id":id,"label":definition["name"]}));
            entries.insert(id.to_owned(), host["entryGeneration"].clone());
        }
        Some(
            json!({"chooserSeat":actor,"kind":"attach-contingency","optional":false,"visibility":"chooser",
            "prompt":"Choose a host for your contingency.","publicPrompt":format!("{name} is placing a contingency."),
            "options": options,"min":1,"max":1,
            "resume":{"flow":"attach-contingency","instanceId":source,"sourceGeneration":card["entryGeneration"],
                "entries":entries,"questionSourceId":source,"questionSourceIdentity":self.vote_question_identity(source,false)?},
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")}),
        )
    }

    fn place_basic_vote_contingency(
        &mut self,
        board: ActionBoard,
        actor: &str,
        source: &str,
        requested_host: Option<&str>,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let card = &self.snapshot["instances"][source];
        if card["zone"] != "hand"
            || card["ownerSeat"] != actor
            || card["controllerSeat"] != actor
            || card["entryGeneration"] != 1
            || self.basic_vote_contingency_definition(card).is_none()
        {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(hosts) = self.basic_vote_contingency_hosts(card, actor) else {
            return Ok(Admission::NeedsGameplay);
        };
        if requested_host.is_none() && hosts.len() > 1 {
            let Some(prompt) =
                self.basic_contingency_host_prompt(actor, source, board.sequence, board.serial)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.open_basic_action_choice(command_id, args, board.serial, prompt);
        }
        let Some((host, host_card)) = hosts
            .into_iter()
            .find(|(host, _)| requested_host.is_none_or(|requested| *host == requested))
        else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "There is no legal host for that contingency.",
            ));
        };
        let catalog = self
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("catalog"))?;
        let host_id = host_card["definitionId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("host definition"))?;
        let host_name = catalog
            .get(host_id)
            .and_then(|definition| definition["name"].as_str())
            .ok_or(KernelError::InvalidSnapshot("host name"))?;
        let name = self.snapshot["factions"][board.seat]["displayName"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("display name"))?;
        let message = format!("{name} places a contingency under {host_name}.");
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let (host, generation) = (host.to_owned(), host_card["entryGeneration"].clone());
        let record = json!({"definitionId":card["definitionId"],"instanceId":source,
            "generation":1,"playerSeat":actor,"turn":turn});
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let card = &mut self.snapshot["instances"][source];
        card["zone"] = "support".into();
        card["attachedTo"] = host.into();
        card["contingencyHostGeneration"] = generation;
        self.append_action_record("specialCardPlayHistory", record);
        for mark in crate::resident_event::special_entry_marks(source, 1) {
            self.append_action_record("observedMarkedPlays", mark);
        }
        self.snapshot["observedMarkedPlays"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("observed marked plays"))?
            .sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        self.append_public_event(actor, message, sequence);
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, sequence, board.serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        if let Err(error) =
            self.write_basic_action_continuation(actor, continuation, sequence, board.serial)
        {
            self.snapshot = original;
            return Err(error);
        }
        self.complete_basic_action(actor, command_id, version, Some(original))
    }

    pub(crate) fn ordinary_vote(&self, caller: &str) -> Option<OrdinaryVote> {
        self.basic_event_table(true)?;
        let isa = self.snapshot["isa"]["exists"].as_bool()?;
        let factions = self.snapshot["factions"].as_array()?;
        let mut seats: Vec<_> = factions
            .iter()
            .filter(|seat| seat["eliminated"] == false)
            .collect();
        let controllers = Value::Object(
            seats
                .iter()
                .map(|seat| Some((seat["seatId"].as_str()?.to_owned(), seat["seatId"].clone())))
                .collect::<Option<serde_json::Map<String, Value>>>()?,
        );
        let league = if !isa && seats.iter().any(|seat| seat["race"] == "Non-Aligned") {
            self.ordinary_league_voters(&seats)?
        } else {
            Vec::new()
        };
        let chair = if isa {
            seats = self.snapshot["isa"]["members"]
                .as_array()?
                .iter()
                .filter_map(|id| seats.iter().copied().find(|seat| seat["seatId"] == *id))
                .collect();
            self.snapshot["isa"]["founderSeat"]
                .as_str()
                .unwrap_or(caller)
        } else {
            seats
                .iter()
                .find(|seat| seat["race"] == "Human")
                .and_then(|seat| seat["seatId"].as_str())
                .unwrap_or(caller)
        };
        let mut voters = Vec::new();
        for seat in seats {
            let id = seat["seatId"].as_str()?;
            let race = seat["race"].as_str()?;
            if !isa && race == "Non-Aligned" {
                continue;
            }
            if !isa
                && (seat["homeFaction"] != false
                    || seat["psiCorps"] != false
                    || !matches!(race, "Human" | "Narn" | "Minbari" | "Centauri" | "Vorlon"))
            {
                return None;
            }
            let ambassador = seat["ambassadorInstanceId"].as_str()?;
            let card = self.snapshot["instances"].get(ambassador)?;
            let weight = if isa {
                1
            } else {
                seat["voteWeight"].as_i64()?.checked_add(1)?
            };
            voters.push(OrdinaryVoter {
                id: id.to_owned(),
                seat: id.to_owned(),
                race: race.to_owned(),
                ballot_name: None,
                name: seat["displayName"].as_str()?.to_owned(),
                ambassador: json!({"id":ambassador,"generation":card["entryGeneration"],"seatId":id}),
                weight,
                cancellations:self.basic_vote_cancellations(id)?,
            });
        }
        if let Some(index) = voters.iter().position(|voter| voter.seat == chair) {
            voters[..=index].rotate_right(1);
        }
        Some(OrdinaryVote {
            voters,
            league,
            controllers,
            isa,
        })
    }

    fn ordinary_league_voters(&self, seats: &[&Value]) -> Option<Vec<OrdinaryVoter>> {
        let catalog = self.event_catalog.as_deref()?;
        let mut voters = Vec::new();
        for (id, card) in self.snapshot["instances"].as_object()? {
            if !matches!(card["zone"].as_str(), Some("innerCircle" | "support")) {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let eligible_trait = definition["boldTraits"]
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .flat_map(|entry| entry.split('.'))
                .any(|entry| entry.trim().eq_ignore_ascii_case("Species Ambassador"));
            if definition["primaryType"] != "character"
                || definition["printedRace"] != "Non-Aligned"
                || !eligible_trait
            {
                continue;
            }
            let Some(seat) = seats
                .iter()
                .find(|seat| seat["seatId"] == card["controllerSeat"])
            else {
                continue;
            };
            let seat_id = seat["seatId"].as_str()?;
            voters.push(OrdinaryVoter {
                id: id.clone(),
                seat: seat_id.to_owned(),
                race: "Non-Aligned".into(),
                weight: 1,
                name: seat["displayName"].as_str()?.to_owned(),
                ballot_name: Some(definition["name"].as_str()?.to_owned()),
                ambassador: json!({"id":id,"generation":card["entryGeneration"],"seatId":seat_id}),
                cancellations: self.basic_vote_cancellations(seat_id)?,
            });
        }
        Some(voters)
    }

    fn declared_vote_frame(&self, actor: &str, source: &str, declined: &Value) -> Value {
        json!({"actor":actor,"sourceId":source,"generation":1,"kind":"event","entry":"event",
            "args":[actor,source,null,null,null,null,null,null,null,null,null,null,null,null],
            "targets":[],"factionTargets":[],"requiresShadow":false,"requiresElder":false,
            "marks":0,"influence":0,"rotations":[],"declined":declined,"usedNames":[],
            "references":{source:1}})
    }

    fn declared_vote_responders(&self) -> Option<Vec<&str>> {
        let instances = self.snapshot["instances"].as_object()?;
        self.snapshot["initiative"]
            .as_array()?
            .iter()
            .map(Value::as_str)
            .filter(|seat| {
                seat.is_some_and(|seat| {
                    instances.iter().any(|(id, card)| {
                        card["controllerSeat"] == seat
                            && self.basic_hidden_vote_contingency(id, card).is_some()
                    })
                })
            })
            .collect()
    }

    pub(crate) fn vote_question_identity(&self, source: &str, public: bool) -> Option<Value> {
        let card = self.snapshot["instances"].get(source)?;
        Some(
            json!({"id":source,"definitionId":card["definitionId"],"ownerSeat":card["ownerSeat"],
            "controllerSeat":card["controllerSeat"],"zone":card["zone"],"public":public,
            "knownTo":[card["controllerSeat"]]}),
        )
    }

    fn declared_vote_prompt(
        &self,
        voter: &str,
        event: &BasicEvent,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == voter)?["displayName"]
            .as_str()?;
        let title = event.definition["name"].as_str()?;
        let source = &event.target;
        let identity = self.vote_question_identity(source, true)?;
        Some(
            json!({"questionSourceId":source,"chooserSeat":voter,"kind":"list","optional":true,
            "visibility":"chooser","prompt":format!("Respond to {title}, or decline."),
            "publicPrompt":format!("{name} may respond to the declared card."),
            "options":[{"id":"decline","label":"Allow the declared card"}],"min":1,"max":1,
            "resume":{"flow":"card-play-negation","stage":"select","offers":[],
                "questionSourceId":source,"questionSourceIdentity":identity},
            "decisionId":format!("dec-{sequence}-{serial}")}),
        )
    }

    fn declare_basic_vote(
        &mut self,
        board: ActionBoard,
        actor: &str,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if self.ordinary_vote(actor).is_none() {
            return Ok(Admission::NeedsGameplay);
        }
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let next = board
            .serial
            .checked_add(1)
            .filter(|next| *next < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
        let Some(prompt) = self.declared_vote_responders().and_then(|voters| {
            self.declared_vote_prompt(voters.first()?, &event, sequence, board.serial)
        }) else {
            return Ok(Admission::NeedsGameplay);
        };
        let caller = self.snapshot["factions"][board.seat]["displayName"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("display name"))?;
        let title = event.definition["name"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("event name"))?;
        let log = format!("{caller} declares {title}.");
        let original = self.snapshot.clone();
        self.stage_basic_event_start(&event, board.sequence);
        let card = &mut self.snapshot["instances"][&event.target];
        card["eventApplicationDraft"] = crate::resident_event::event_application_draft(0);
        card["publicDeclarationKey"] = card["secretKey"].clone();
        self.snapshot["cardPlayWindow"] =
            self.declared_vote_frame(actor, &event.target, &json!([]));
        self.append_public_event(actor, log, sequence);
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["pending"] = prompt;
        self.snapshot["nextSerial"] = next.into();
        self.pump_declared_vote(
            board, actor, actor, event, command_id, args, version, original,
        )
    }

    fn plan_declared_vote(
        &self,
        board: &ActionBoard,
    ) -> Option<(String, BasicEvent, Option<Value>)> {
        let frame = &self.snapshot["cardPlayWindow"];
        let caller = self.snapshot["initiative"][board.cursor].as_str()?;
        let source = frame["sourceId"].as_str()?;
        let event = self.plan_basic_event(caller, source)?;
        let voters = self.declared_vote_responders()?;
        let declined = frame["declined"].as_array()?.len();
        let previous = json!(voters.get(..declined)?);
        let expected = self.declared_vote_prompt(
            voters.get(declined)?,
            &event,
            board.sequence,
            board.serial.checked_sub(1)?,
        )?;
        let card = &self.snapshot["instances"][source];
        let start = card["eventApplicationStart"]["sequence"].as_u64()?;
        let declaration = start.checked_add(1)?;
        let name = self.snapshot["factions"][board.seat]["displayName"].as_str()?;
        let title = event.definition["name"].as_str()?;
        let manifest = format!("{name} declares {title}.");
        let declared = self.snapshot["events"].as_array()?.iter().any(|event| {
            event["sequence"] == declaration
                && event["type"] == "public"
                && event["summary"] == manifest
                && event["data"]["commandActorSeatId"] == caller
        });
        if !event.calls_vote()
            || self.basic_vote_declaration_key(card).is_none()
            || *frame != self.declared_vote_frame(caller, source, &previous)
            || expected != self.snapshot["pending"]
            || expected["chooserSeat"] != self.snapshot["activeSeat"]
            || card["eventDefinitionSnapshot"] != event.definition
            || !declared
            || declaration > board.sequence
            || card["eventApplicationStart"] != self.basic_event_start(start)
            || card["eventApplicationDraft"] != crate::resident_event::event_application_draft(0)
        {
            return None;
        }
        let next = voters.get(declined + 1).and_then(|voter| {
            self.declared_vote_prompt(voter, &event, board.sequence, board.serial)
        });
        Some((caller.to_owned(), event, next))
    }

    fn submit_declared_basic_vote(
        &mut self,
        mut board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let transition = self.plan_declared_vote(&board);
        let Some((caller, event, next)) = transition else {
            return Ok(Admission::NeedsGameplay);
        };
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        if answer != "decline" {
            return Ok(Admission::NeedsGameplay);
        }
        let original = self.snapshot.clone();
        let version = self.next_version()?;
        if let Some(prompt) = next {
            let next = board
                .serial
                .checked_add(1)
                .filter(|next| *next < MAX_SAFE_INTEGER)
                .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
            self.snapshot["cardPlayWindow"]["declined"]
                .as_array_mut()
                .ok_or(KernelError::InvalidSnapshot("declined responders"))?
                .push(actor.into());
            self.snapshot["currentArgs"] = args.clone();
            self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = next.into();
            return self.pump_declared_vote(
                board, &caller, actor, event, command_id, args, version, original,
            );
        }

        board.sequence = self.snapshot["sequence"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        let result = self.commit_declared_vote(board, &caller, actor, event, command_id, args);
        if !matches!(&result, Ok(Admission::Recorded { .. })) {
            self.snapshot = original;
        }
        result
    }

    fn commit_declared_vote(
        &mut self,
        board: ActionBoard,
        caller: &str,
        actor: &str,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        self.snapshot
            .as_object_mut()
            .ok_or(KernelError::InvalidSnapshot("snapshot"))?
            .shift_remove("cardPlayWindow");
        self.snapshot["activeSeat"] = actor.into();
        self.open_basic_vote(board, caller, event, command_id, args)
    }

    fn pump_declared_vote(
        &mut self,
        mut board: ActionBoard,
        caller: &str,
        actor: &str,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
        version: u64,
        original: Value,
    ) -> Result<Admission, KernelError> {
        let result = (|| {
            loop {
                let Some(chooser) = self.snapshot["pending"]["chooserSeat"]
                    .as_str()
                    .filter(|id| self.auto_declines(id))
                    .map(str::to_owned)
                else {
                    return Ok(self.complete_success(command_id, version));
                };
                let next_serial = self.snapshot["nextSerial"]
                    .as_u64()
                    .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
                let sequence = self.next_event_sequence()?;
                self.append_automatic_choice(actor, &chooser, "chooser", sequence);
                let declined = self.snapshot["cardPlayWindow"]["declined"]
                    .as_array_mut()
                    .ok_or(KernelError::InvalidSnapshot("declined responders"))?;
                declined.push(chooser.into());
                let index = declined.len();
                let next = self.declared_vote_responders().and_then(|voters| {
                    voters
                        .get(index)
                        .and_then(|id| self.declared_vote_prompt(id, &event, sequence, next_serial))
                });
                if let Some(prompt) = next {
                    self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
                    self.snapshot["pending"] = prompt;
                    self.snapshot["nextSerial"] = next_serial
                        .checked_add(1)
                        .filter(|next| *next < MAX_SAFE_INTEGER)
                        .ok_or(KernelError::InvalidSnapshot("vote serial"))?
                        .into();
                } else {
                    board.sequence = sequence;
                    board.serial = next_serial;
                    return self
                        .commit_declared_vote(board, caller, actor, event, command_id, args);
                }
            }
        })();
        if !matches!(&result, Ok(Admission::Recorded { .. })) {
            self.snapshot = original;
        }
        result
    }

    pub(crate) fn apply_preference_in_vote(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        version: u64,
        before: Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board() else {
            self.snapshot = before;
            return Ok(Admission::NeedsGameplay);
        };
        let pending = &self.snapshot["pending"];
        if pending["resume"]["flow"] == "card-play-negation" {
            let Some((caller, event, _)) = self.plan_declared_vote(&board) else {
                self.snapshot = before;
                return Ok(Admission::NeedsGameplay);
            };
            return self.pump_declared_vote(
                board, &caller, actor, event, command_id, args, version, before,
            );
        }
        if pending["kind"] == "response" {
            if self.basic_council_response_frame(&board).is_none() {
                self.snapshot = before;
                return Ok(Admission::NeedsGameplay);
            }
            return self.advance_and_pump_council_response(
                board, actor, command_id, version, before, None,
            );
        }
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn vote_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<String, Admission> {
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Err(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Err(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Err(Admission::NeedsGameplay),
        };
        let [answer] = answers else {
            return Err(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if let Some(choice) = answer.as_str()
            && pending["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|option| option["id"] == choice))
        {
            Ok(choice.to_owned())
        } else {
            Err(self.reject_command(command_id, "hidden-reject", "That is not a legal choice."))
        }
    }

    fn council_response_prompt(
        &self,
        index: usize,
        trigger: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let actor = self.snapshot["initiative"]
            .as_array()?
            .get(index)?
            .as_str()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut entries = serde_json::Map::new();
        let mut options = Vec::new();
        let mut first = None;
        for (id, card) in instances
            .iter()
            .filter(|(_, card)| card["controllerSeat"] == actor)
        {
            let Some((host, _)) = self.basic_hidden_vote_contingency(id, card) else {
                continue;
            };
            let host = instances.get(host)?;
            let definition = self.basic_vote_contingency_definition(card)?;
            let behavior = self.basic_vote_contingency_behavior(definition["id"].as_str()?)?;
            if behavior["contingency"]["trigger"] != trigger
                || (trigger == "duringCouncilVote"
                    && (host["rotated"] != false || host["neutralized"] != false))
                || self.snapshot["revealedThisTrigger"]
                    .as_array()?
                    .contains(&definition["id"])
            {
                continue;
            }
            let name = definition["name"].as_str()?;
            options.push(json!({"id":format!("reveal:{id}"),"label":format!("Reveal {name}")}));
            entries.insert(id.clone(), card["entryGeneration"].clone());
            first.get_or_insert(id);
        }
        options.insert(0, json!({"id":"decline","label":if first.is_some() { "Decline to reveal" } else { "Continue" }}));
        let mut pending = json!({"chooserSeat":actor,"kind":"response","optional":true,"visibility":"chooser",
            "prompt":"You may reveal a contingency.","publicPrompt":"A response window is open.",
            "options":options,"min":1,"max":1,"resume":{"flow":"response","trigger":trigger,"entries":entries},
            "decisionId":format!("dec-{sequence}-{serial}")});
        if let Some(id) = first.filter(|_| {
            pending["options"]
                .as_array()
                .is_some_and(|options| options.len() == 2)
        }) {
            pending["questionSourceId"] = id.as_str().into();
            pending["resume"]["questionSourceId"] = id.as_str().into();
            pending["resume"]["questionSourceIdentity"] = self.vote_question_identity(id, false)?;
        }
        Some(pending)
    }

    fn write_council_response(&mut self, prompt: Value) -> Result<(), KernelError> {
        Self::stage_council_response(&mut self.snapshot, prompt)
            .ok_or(KernelError::InvalidSnapshot("response trigger"))
    }

    fn stage_council_response(staged: &mut Value, prompt: Value) -> Option<()> {
        let trigger = staged["triggerSerial"]
            .as_u64()?
            .checked_add(1)
            .filter(|trigger| *trigger <= MAX_SAFE_INTEGER)?;
        staged["triggerSerial"] = trigger.into();
        staged["revealedThisTrigger"] = json!([]);
        staged["responseQueue"] = staged["initiative"].clone();
        staged["responseIndex"] = 0.into();
        staged["activeSeat"] = prompt["chooserSeat"].clone();
        staged["pending"] = prompt;
        Some(())
    }

    fn council_ballot_state(&self, mut round: Value, prompt: &Value) -> Value {
        let resume = &prompt["resume"];
        round["phase"] = "before".into();
        round["ballot"] = json!({"order":resume["order"],"index":resume["index"],"votes":resume["votes"],
            "isa":false,"league":resume["league"],"playerVote":false,"ordered":false});
        round
    }

    pub(crate) fn stage_called_vote(
        &self,
        staged: &mut Value,
        actor: &str,
        serial: u64,
    ) -> Option<()> {
        let vote = self.ordinary_vote(actor)?;
        if !vote.isa
            && staged["babylonDestroyedCount"]
                .as_u64()
                .is_some_and(|count| count > 0)
        {
            return None;
        }
        let decision_serial = serial
            .checked_add(1)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)?;
        let sequence = staged["sequence"].as_u64()?;
        let vote_id = format!("vote-{serial}");
        let votes = json!({});
        let prompt = vote.prompt(&votes, false, 0, &vote_id, sequence, decision_serial)?;
        let round = vote.round(&votes, None, &vote_id);
        staged["resumeStack"] = json!([{"type":"after-action","actor":actor,"substantive":true}]);
        if !vote.isa && self.has_basic_hidden_vote_contingencies() {
            let response =
                self.council_response_prompt(0, "duringCouncilVote", sequence, decision_serial)?;
            staged["voteRound"] = self.council_ballot_state(round, &prompt);
            Self::stage_council_response(staged, response)?;
        } else {
            staged["voteRound"] = round;
            staged["activeSeat"] = prompt["chooserSeat"].clone();
            staged["pending"] = prompt;
        }
        Some(())
    }

    fn open_basic_vote(
        &mut self,
        board: ActionBoard,
        actor: &str,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let name = self.snapshot["factions"][board.seat]["displayName"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("display name"))?;
        let title = event.definition["name"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("event name"))?;
        let message = format!("{name} plays {title}.");
        let chance = self.action_chance_count(actor, turn);
        let command_actor = self.snapshot["activeSeat"]
            .as_str()
            .unwrap_or(actor)
            .to_owned();
        let mut staged = self.snapshot.clone();
        let Some(applied) =
            self.apply_event_operations(&mut staged, &event, actor, None, turn, board.serial)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let next_serial = board
            .serial
            .checked_add(1 + applied.effect_serials + applied.receipts.len() as u64)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
        let hidden = staged["pending"]["resume"]["flow"] == "response";
        // Attribute the play to the command actor before handing over to the ballot chooser.
        let ballot_chooser = std::mem::replace(
            &mut staged["activeSeat"],
            self.snapshot["activeSeat"].clone(),
        );
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(&command_actor, message, sequence);
        self.apply_basic_event_with_operations(
            actor,
            event,
            turn,
            board.serial,
            sequence,
            applied.receipts,
            applied.effect_serials,
        );
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["activeSeat"] = ballot_chooser;
        self.snapshot["nextSerial"] = next_serial.into();
        if hidden {
            return self.advance_and_pump_council_response(
                board,
                &command_actor,
                command_id,
                version,
                original,
                None,
            );
        }
        Ok(self.complete_success(command_id, version))
    }

    fn passed_council_state(
        &self,
        vote: &OrdinaryVote,
        votes: &Value,
        council: Option<&Value>,
        vote_id: &str,
    ) -> Value {
        let mut round = vote.round(votes, council, vote_id);
        if council.is_some() {
            round["leaguePowerAwarded"] = true.into();
        } else {
            let mut seen = HashSet::new();
            let no_races: Vec<_> = vote
                .voters
                .iter()
                .filter(|voter| votes[&voter.id] == "no" && seen.insert(&voter.race))
                .map(|voter| &voter.race)
                .collect();
            round["noRaces"] = json!(no_races);
        }
        round["phase"] = "passed".into();
        round["passed"] = true.into();
        round["noPassivesApplied"] = true.into();
        round["passivesApplied"] = true.into();
        round["after"] = json!({});
        round
    }

    fn basic_council_response_frame(&self, board: &ActionBoard) -> Option<(String, usize)> {
        let pending = &self.snapshot["pending"];
        let round = &self.snapshot["voteRound"];
        let caller = self.snapshot["initiative"][board.cursor].as_str()?;
        let play = self.basic_vote_event()?;
        let play_sequence = play["sequence"].as_u64()?;
        let source = self.snapshot["instances"].get(play["sourceInstanceId"].as_str()?)?;
        self.basic_vote_declaration_key(source)?;
        let vote = self.ordinary_vote(caller)?;
        if vote.isa || play["playerSeat"] != caller || play["turn"] != self.snapshot["turn"] {
            return None;
        }
        let play_serial = play["id"]
            .as_str()?
            .strip_prefix("event-play-")?
            .parse::<u64>()
            .ok()?;
        let vote_id = format!("vote-{}", play_serial.checked_sub(2)?);
        let seats = self.snapshot["initiative"].as_array()?.len();
        let response_index = usize::try_from(self.snapshot["responseIndex"].as_u64()?).ok()?;
        let trigger = pending["resume"]["trigger"].as_str()?;
        let mut reveal_serials = 0;
        let offset = match trigger {
            "duringCouncilVote" => {
                let ballot = &round["ballot"];
                let index = usize::try_from(ballot["index"].as_u64()?).ok()?;
                let votes = &ballot["votes"];
                let league = ballot["league"].as_bool()?;
                let council = if league {
                    Some(vote.recorded_council_votes(round)?)
                } else {
                    None
                };
                let prior = vote.electorate(league).get(..index)?;
                let prompt =
                    vote.prompt(votes, league, index, &vote_id, board.sequence, board.serial)?;
                if !self.has_basic_hidden_vote_contingencies()
                    || board.sequence < play_sequence
                    || votes.as_object()?.len() != prior.len()
                    || !prior.iter().all(|voter| {
                        matches!(votes[&voter.id].as_str(), Some("yes" | "no" | "abstain"))
                    })
                    || *round
                        != self.council_ballot_state(
                            vote.round(votes, council.as_ref(), &vote_id),
                            &prompt,
                        )
                {
                    return None;
                }
                index + if league { vote.voters.len() } else { 0 }
            }
            "councilVotePassed" => {
                let league = !round["leagueBallotSeats"].as_object()?.is_empty();
                let council = if league {
                    Some(vote.recorded_council_votes(round)?)
                } else {
                    None
                };
                let electorate = vote.electorate(league);
                let votes = OrdinaryVote::recorded_votes(electorate, round)?;
                let (yes, no) = OrdinaryVote::tally(electorate, &votes)?;
                if yes <= no
                    || board.sequence <= play_sequence
                    || *round
                        != self.passed_council_state(&vote, &votes, council.as_ref(), &vote_id)
                {
                    return None;
                }
                let pass = self.snapshot["events"]
                    .as_array()?
                    .iter()
                    .rev()
                    .find(|event| {
                        event["type"] == "public" && event["summary"] == "The measure passes."
                    })?["sequence"]
                    .as_u64()?;
                if pass <= play_sequence || pass > board.sequence {
                    return None;
                }
                let reveal_history = self.basic_festival_reveals()?;
                let reveals: Vec<_> = reveal_history
                    .iter()
                    .filter(|reveal| reveal.passed_sequence == pass)
                    .collect();
                let mut previous = pass;
                for reveal in &reveals {
                    if !self
                        .only_automatic_chooser_events(previous, reveal.sequence.checked_sub(1)?)
                    {
                        return None;
                    }
                    previous = reveal.sequence;
                    reveal_serials += 1 + self.snapshot["changeLog"]
                        .as_array()?
                        .iter()
                        .filter(|change| {
                            change["sequence"].as_u64() == reveal.sequence.checked_sub(1)
                        })
                        .count();
                }
                let revealed: Vec<_> = reveals.iter().map(|reveal| reveal.definition).collect();
                if !self.only_automatic_chooser_events(previous, board.sequence)
                    || self.snapshot["revealedThisTrigger"] != json!(revealed)
                    || (reveals.is_empty() && !self.has_basic_hidden_vote_contingencies())
                {
                    return None;
                }
                electorate.len() + if league { vote.voters.len() } else { 0 }
            }
            _ => return None,
        };
        let first = offset == 0 && response_index == 0;
        let sequence = if first {
            board.sequence.checked_sub(1)?
        } else {
            board.sequence
        };
        let serial = if first {
            play_serial.checked_sub(1)?
        } else {
            board.serial.checked_sub(1)?
        };
        let expected = self.council_response_prompt(response_index, trigger, sequence, serial)?;
        let delta = offset
            .checked_mul(seats + 1)?
            .checked_add(response_index + 1)?
            .checked_add(reveal_serials)?;
        (board.serial.checked_sub(delta as u64)? == play_serial
            && *pending == expected
            && self.snapshot["activeSeat"] == expected["chooserSeat"])
            .then(|| (trigger.to_owned(), response_index))
    }

    fn submit_basic_council_response(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some((trigger, index)) = self.basic_council_response_frame(&board) else {
            return Ok(Admission::NeedsGameplay);
        };
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        if let Some(source) = answer.strip_prefix("reveal:") {
            return match trigger.as_str() {
                "duringCouncilVote" => {
                    self.reveal_basic_payoff(board, actor, source, command_id, args)
                }
                "councilVotePassed" => {
                    self.reveal_basic_festival(board, actor, source, command_id, args)
                }
                _ => Ok(Admission::NeedsGameplay),
            };
        }
        if answer != "decline" {
            return Ok(Admission::NeedsGameplay);
        }
        let version = self.next_version()?;
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        self.advance_and_pump_council_response(
            board,
            actor,
            command_id,
            version,
            original,
            Some((&trigger, index)),
        )
    }

    fn advance_council_decline(
        &mut self,
        board: &ActionBoard,
        trigger: &str,
        index: usize,
    ) -> Result<Option<bool>, KernelError> {
        let next = board
            .serial
            .checked_add(1)
            .filter(|next| *next < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
        let count = self.snapshot["initiative"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("initiative"))?
            .len();
        let last = index + 1 == count;
        let prompt = if !last {
            self.council_response_prompt(index + 1, &trigger, board.sequence, board.serial)
        } else if trigger == "duringCouncilVote" {
            let round = &self.snapshot["voteRound"];
            let caller = self.snapshot["initiative"][board.cursor]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("vote caller"))?;
            self.ordinary_vote(caller).and_then(|vote| {
                let ballot = &round["ballot"];
                let index = usize::try_from(ballot["index"].as_u64()?).ok()?;
                vote.prompt(
                    &ballot["votes"],
                    ballot["league"].as_bool()?,
                    index,
                    round["id"].as_str()?,
                    board.sequence,
                    board.serial,
                )
            })
        } else {
            None
        };
        if let Some(prompt) = prompt {
            self.snapshot["responseIndex"] = (index + 1).into();
            if last {
                self.snapshot["responseQueue"] = json!([]);
                self.snapshot["voteRound"]["phase"] = "ballot".into();
            }
            self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = next.into();
            return Ok(Some(false));
        }
        if !last || trigger != "councilVotePassed" {
            return Ok(None);
        }
        self.snapshot["responseIndex"] = count.into();
        self.snapshot["responseQueue"] = json!([]);
        Ok(Some(true))
    }

    fn advance_and_pump_council_response(
        &mut self,
        mut board: ActionBoard,
        actor: &str,
        command_id: &str,
        version: u64,
        original: Value,
        manual: Option<(&str, usize)>,
    ) -> Result<Admission, KernelError> {
        let result = (|| {
            if let Some((trigger, index)) = manual {
                match self.advance_council_decline(&board, trigger, index)? {
                    Some(true) => return Ok(Some(true)),
                    Some(false) => {}
                    None => return Ok(None),
                }
            }
            loop {
                let pending = &self.snapshot["pending"];
                let Some(chooser) = pending["chooserSeat"]
                    .as_str()
                    .filter(|id| self.auto_declines(id))
                    .map(str::to_owned)
                else {
                    return Ok(Some(false));
                };
                let Some(trigger) = pending["resume"]["trigger"]
                    .as_str()
                    .filter(|trigger| matches!(*trigger, "duringCouncilVote" | "councilVotePassed"))
                    .map(str::to_owned)
                else {
                    return Ok(Some(false));
                };
                if pending["options"] != json!([{"id":"decline","label":"Continue"}]) {
                    return Ok(Some(false));
                }
                let index = self.snapshot["responseIndex"]
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or(KernelError::InvalidSnapshot("response index"))?;
                board.serial = self.snapshot["nextSerial"]
                    .as_u64()
                    .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
                board.sequence = self.next_event_sequence()?;
                self.append_automatic_choice(actor, &chooser, "chooser", board.sequence);
                match self.advance_council_decline(&board, &trigger, index)? {
                    Some(true) => return Ok(Some(true)),
                    Some(false) => {}
                    None => return Ok(None),
                }
            }
        })();
        match result {
            Ok(Some(true)) => {
                self.close_basic_vote(&board, actor, command_id, version, board.sequence, original)
            }
            Ok(Some(false)) => Ok(self.complete_success(command_id, version)),
            other => {
                self.snapshot = original;
                other.map(|_| Admission::NeedsGameplay)
            }
        }
    }

    fn reveal_basic_festival(
        &mut self,
        mut board: ActionBoard,
        actor: &str,
        source: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        use crate::resident_event::basic_festival_rule;
        let card = &self.snapshot["instances"][source];
        let plan = (|| {
            self.basic_hidden_vote_contingency(source, card)?;
            let definition = self.basic_vote_contingency_definition(card)?;
            let id = definition["id"].as_str()?;
            let rule = self.basic_vote_contingency_behavior(id)?;
            basic_festival_rule(&rule)?;
            let title = definition["name"].as_str()?;
            let seats = self.snapshot["factions"].as_array()?;
            let name =
                seats.iter().find(|seat| seat["seatId"] == actor)?["displayName"].as_str()?;
            let index = usize::try_from(self.snapshot["responseIndex"].as_u64()?).ok()?;
            let discard = self.snapshot["discardOrder"][actor].as_array()?;
            let revealed = self.snapshot["revealedThisTrigger"].as_array()?;
            if discard.iter().any(|id| id == source) || revealed.contains(&definition["id"]) {
                return None;
            }
            Some((
                id.to_owned(),
                format!("{name} reveals {title}."),
                rule["contingency"]["ops"][0].clone(),
                index,
            ))
        })();
        let Some((id, message, operation, index)) = plan else {
            return Ok(Admission::NeedsGameplay);
        };
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let mut staged = self.snapshot.clone();
        staged["sequence"] = board.sequence.into();
        let Some(applied) = self.stage_vote_tension_operation(
            &mut staged,
            &operation,
            source,
            actor,
            None,
            board.serial,
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        let prompt_serial = board
            .serial
            .checked_add(applied.effect_serials)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("Festival serial"))?;
        let original = self.snapshot.clone();
        let prepared = (|| {
            self.snapshot["tensions"] = std::mem::take(&mut staged["tensions"]);
            self.snapshot["changeLog"] = std::mem::take(&mut staged["changeLog"]);
            let card = &mut self.snapshot["instances"][source];
            card["zone"] = "discard".into();
            card["faceDown"] = false.into();
            card["attachedTo"] = Value::Null;
            card["discardedFromPlay"] = true.into();
            self.snapshot["discardOrder"][actor]
                .as_array_mut()
                .ok_or(KernelError::InvalidSnapshot("discard order"))?
                .insert(0, source.into());
            self.append_action_record("revealedThisTrigger", id.into());
            let Some(prompt) =
                self.council_response_prompt(index, "councilVotePassed", sequence, prompt_serial)
            else {
                return Ok(false);
            };
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = (prompt_serial + 1).into();
            self.snapshot["currentArgs"] = args.clone();
            self.append_public_event(actor, message, sequence);
            Ok(true)
        })();
        match prepared {
            Ok(true) => {
                board.sequence = sequence;
                self.advance_and_pump_council_response(
                    board, actor, command_id, version, original, None,
                )
            }
            other => {
                self.snapshot = original;
                other.map(|_| Admission::NeedsGameplay)
            }
        }
    }

    fn reveal_basic_payoff(
        &mut self,
        mut board: ActionBoard,
        actor: &str,
        source: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let card = &self.snapshot["instances"][source];
        let Some((host, generation)) = self.basic_hidden_vote_contingency(source, card) else {
            return Ok(Admission::NeedsGameplay);
        };
        let owner = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().position(|seat| seat["seatId"] == actor))
            .ok_or(KernelError::InvalidSnapshot("payoff seat"))?;
        let seat = &self.snapshot["factions"][owner];
        let power = seat["powerBonus"]
            .as_i64()
            .and_then(|power| power.checked_sub(1))
            .ok_or(KernelError::InvalidSnapshot("power bonus"))?;
        let name = seat["displayName"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("display name"))?;
        let message = format!("{name} cancels the Babylon 5 vote; its results are not applied.");
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let next = board
            .serial
            .checked_add(2)
            .filter(|next| *next < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("payoff serial"))?;
        let rotation = board.serial;
        let host = host.to_owned();
        let definition = card["definitionId"].clone();
        let original = self.snapshot.clone();
        self.snapshot["instances"][&host]["rotated"] = true.into();
        self.snapshot["instances"][&host]["rotationSequence"] = rotation.into();
        self.append_action_record(
            "nativeCharacterRotations",
            json!({"id":host,"generation":generation,"turn":turn,"sequence":rotation}),
        );
        let card = &mut self.snapshot["instances"][source];
        card["zone"] = "discard".into();
        card["faceDown"] = false.into();
        card["entryGeneration"] = 2.into();
        card["attachedTo"] = Value::Null;
        card["discardedFromPlay"] = true.into();
        card["combatRestrictions"] = json!([]);
        card["neutralizedAtGeneration"] = Value::Null;
        self.snapshot["discardOrder"][actor]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("payoff discard order"))?
            .insert(0, source.into());
        self.snapshot["factions"][owner]["powerBonus"] = power.into();
        self.append_action_record(
            "operations",
            crate::resident_event::basic_payoff_operation(source, actor, rotation + 1),
        );
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["revealedThisTrigger"] = json!([definition]);
        self.snapshot["responseQueue"] = json!([]);
        self.snapshot["responseIndex"] = 0.into();
        self.append_public_event(actor, message, sequence);
        board.serial = next;
        self.close_basic_vote(&board, actor, command_id, version, sequence, original)
    }

    fn submit_basic_vote(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let pending = &self.snapshot["pending"];
        let frame = (|| {
            let play = self.basic_vote_event()?;
            let caller = self.snapshot["initiative"][board.cursor].as_str()?;
            let vote = self.ordinary_vote(caller)?;
            let play_serial = play["id"]
                .as_str()?
                .strip_prefix("event-play-")?
                .parse::<u64>()
                .ok()?;
            let vote_id = format!("vote-{}", play_serial.checked_sub(2)?);
            let index = usize::try_from(pending["resume"]["index"].as_u64()?).ok()?;
            let votes = &pending["resume"]["votes"];
            let league = pending["resume"]["league"].as_bool()?;
            let council = if league {
                Some(vote.recorded_council_votes(&self.snapshot["voteRound"])?)
            } else {
                None
            };
            let prior_votes = votes.as_object()?;
            let prior_voters = vote.electorate(league).get(..index)?;
            let offset = index + if league { vote.voters.len() } else { 0 };
            let source = self.snapshot["instances"].get(play["sourceInstanceId"].as_str()?)?;
            let window = !vote.isa && self.basic_vote_declaration_key(source).is_some();
            let seats = self.snapshot["initiative"].as_array()?.len();
            let delta = if window {
                (offset + 1).checked_mul(seats + 1)?
            } else {
                1 + offset
            };
            if play["playerSeat"] != caller
                || play["turn"] != self.snapshot["turn"]
                || (!window && play["sequence"] != board.sequence)
                || (window && play["sequence"].as_u64()? > board.sequence)
                || prior_votes.len() != index
                || board.serial.checked_sub(delta as u64)? != play_serial
                || !prior_voters.iter().all(|voter| {
                    matches!(votes[&voter.id].as_str(), Some("yes" | "no" | "abstain"))
                })
            {
                return None;
            }
            let (sequence, serial) = if offset == 0 && !window {
                (board.sequence.checked_sub(1)?, play_serial.checked_sub(1)?)
            } else {
                (board.sequence, board.serial.checked_sub(1)?)
            };
            let expected = vote.prompt(votes, league, index, &vote_id, sequence, serial)?;
            let state = vote.round(votes, council.as_ref(), &vote_id);
            let state = if window {
                let mut state = self.council_ballot_state(state, &expected);
                state["phase"] = "ballot".into();
                state
            } else {
                state
            };
            (expected == *pending
                && self.snapshot["activeSeat"] == expected["chooserSeat"]
                && self.snapshot["voteRound"] == state)
                .then(|| (vote, votes.clone(), vote_id, index, league, council, window))
        })();
        let Some((vote, mut votes, vote_id, index, league, council, window)) = frame else {
            return Ok(Admission::NeedsGameplay);
        };
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        if let Some(source) = answer.strip_prefix("cancel-vote:") {
            return self.cancel_basic_vote_with_aftermath(board, actor, source, command_id, args);
        }
        let electorate = vote.electorate(league);
        let voter = electorate
            .get(index)
            .ok_or(KernelError::InvalidSnapshot("vote index"))?;
        votes[&voter.id] = answer.into();
        let version = self.next_version()?;
        let next = vote.prompt(
            &votes,
            league,
            index + 1,
            &vote_id,
            board.sequence,
            board.serial,
        );
        let (prompt, round) = if let Some(prompt) = next {
            (prompt, vote.round(&votes, council.as_ref(), &vote_id))
        } else {
            let (yes, no) = OrdinaryVote::tally(electorate, &votes)
                .ok_or(KernelError::InvalidSnapshot("vote tally"))?;
            if !league && yes == no && !vote.league.is_empty() {
                let league_votes = json!({});
                let prompt = vote
                    .prompt(
                        &league_votes,
                        true,
                        0,
                        &vote_id,
                        board.sequence,
                        board.serial,
                    )
                    .ok_or(KernelError::InvalidSnapshot("League vote index"))?;
                (prompt, vote.round(&league_votes, Some(&votes), &vote_id))
            } else {
                if window && yes > no {
                    let sequence = self.next_event_sequence()?;
                    let serial = board
                        .serial
                        .checked_add(1)
                        .filter(|next| *next < MAX_SAFE_INTEGER)
                        .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
                    let Some(response) = self.council_response_prompt(
                        0,
                        "councilVotePassed",
                        sequence,
                        board.serial,
                    ) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    let original = self.snapshot.clone();
                    let round =
                        self.passed_council_state(&vote, &votes, council.as_ref(), &vote_id);
                    self.apply_basic_council_yes(&round)?;
                    self.snapshot["currentArgs"] = args.clone();
                    self.snapshot["voteRound"] = round;
                    self.append_public_event(actor, "The measure passes.".into(), sequence);
                    self.write_council_response(response)?;
                    self.snapshot["nextSerial"] = serial.into();
                    return self.advance_and_pump_council_response(
                        board, actor, command_id, version, original, None,
                    );
                }
                let message = match (league, yes.cmp(&no)) {
                    (true, std::cmp::Ordering::Equal) => "The League tie vote abstains.",
                    (_, std::cmp::Ordering::Greater) => "The measure passes.",
                    _ => "The measure fails.",
                };
                let passed =
                    (!vote.isa && yes > no).then(|| vote.round(&votes, council.as_ref(), &vote_id));
                return self.finish_basic_vote(
                    board,
                    actor,
                    command_id,
                    args,
                    message,
                    version,
                    passed.as_ref(),
                );
            }
        };
        let serial = board
            .serial
            .checked_add(1)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("vote serial"))?;
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        if window {
            let Some(response) =
                self.council_response_prompt(0, "duringCouncilVote", board.sequence, board.serial)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            self.snapshot["voteRound"] = self.council_ballot_state(round, &prompt);
            self.write_council_response(response)?;
        } else {
            self.snapshot["voteRound"] = round;
            self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
            self.snapshot["pending"] = prompt;
        }
        self.snapshot["nextSerial"] = serial.into();
        if window {
            return self.advance_and_pump_council_response(
                board, actor, command_id, version, original, None,
            );
        }
        Ok(self.complete_success(command_id, version))
    }

    fn cancel_basic_vote_with_aftermath(
        &mut self,
        board: ActionBoard,
        actor: &str,
        source: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let card = &self.snapshot["instances"][source];
        if self.snapshot["voteRound"]["kind"] != "council"
            || card["controllerSeat"] != actor
            || self.basic_ballot_aftermath_entry(source, card).is_none()
            || self.snapshot["pending"]["resume"]["cancelEntries"][source]
                != card["entryGeneration"]
        {
            return Ok(Admission::NeedsGameplay);
        }
        let name = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
            .and_then(|seat| seat["displayName"].as_str())
            .ok_or(KernelError::InvalidSnapshot("ballot actor"))?;
        let message = format!("{name} cancels the Babylon 5 vote; its results are not applied.");
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let original = self.snapshot.clone();
        let card = &mut self.snapshot["instances"][source];
        crate::resident_conflict_resolution::discard_basic_support(card, 2);
        card.as_object_mut()
            .ok_or(KernelError::InvalidSnapshot("aftermath"))?
            .shift_remove("enhancedFactionSeat");
        self.snapshot["discardOrder"][actor]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("discard order"))?
            .insert(0, source.into());
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(actor, message, sequence);
        self.close_basic_vote(&board, actor, command_id, version, sequence, original)
    }

    fn finish_basic_vote(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        message: &str,
        version: u64,
        passed: Option<&Value>,
    ) -> Result<Admission, KernelError> {
        let sequence = self.next_event_sequence()?;
        let original = self.snapshot.clone();
        if let Some(passed) = passed {
            self.apply_basic_council_yes(passed)?;
        }
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(actor, message.into(), sequence);
        self.close_basic_vote(&board, actor, command_id, version, sequence, original)
    }

    fn apply_basic_council_yes(&mut self, round: &Value) -> Result<(), KernelError> {
        let instances = self.snapshot["instances"]
            .as_object()
            .ok_or(KernelError::InvalidSnapshot("instances"))?;
        let seats = self.snapshot["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        let ballots = round["yesAmbassadors"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("Council yes ballots"))?;
        let mut updates = Vec::new();
        for (id, card) in instances {
            if card["zone"] != "support"
                || card["faceDown"] != false
                || card["neutralized"] != false
                || card["suppressed"] == true
            {
                continue;
            }
            let Some(count) = self.basic_council_diplomacy_counter(id, card) else {
                continue;
            };
            let controller = &card["controllerSeat"];
            let Some(ambassador) = seats
                .iter()
                .find(|seat| seat["seatId"] == *controller)
                .and_then(|seat| seat["ambassadorInstanceId"].as_str())
                .and_then(|id| instances.get(id))
            else {
                continue;
            };
            if ballots.iter().any(|vote| {
                vote["seatId"] == *controller
                    && vote["id"] == ambassador["id"]
                    && vote["generation"] == ambassador["entryGeneration"]
            }) {
                let next = count
                    .checked_add(1)
                    .ok_or(KernelError::InvalidSnapshot("Council yes counter"))?;
                updates.push((id.clone(), next));
            }
        }
        for (id, count) in updates {
            self.snapshot["instances"][&id]["effectCounters"] = json!({"councilYes":count});
        }
        Ok(())
    }

    fn close_basic_vote(
        &mut self,
        board: &ActionBoard,
        actor: &str,
        command_id: &str,
        version: u64,
        sequence: u64,
        original: Value,
    ) -> Result<Admission, KernelError> {
        if let Some(fields) = self.snapshot.as_object_mut() {
            fields.shift_remove("voteRound");
        }
        self.snapshot["resumeStack"] = json!([]);
        self.snapshot["passMarks"] = json!([]);
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, sequence, board.serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        if let Err(error) =
            self.write_basic_action_continuation(actor, continuation, sequence, board.serial)
        {
            self.snapshot = original;
            return Err(error);
        }
        self.complete_basic_action(actor, command_id, version, Some(original))
    }

    fn resolve_basic_event_effects(
        &mut self,
        board: ActionBoard,
        actor: &str,
        target: Option<&str>,
        event: BasicEvent,
        command_id: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        use crate::resident_event::ordinary_event_payment;
        if event.replaces_limited() {
            match target.and_then(|target| self.plan_basic_replacement(actor, target)) {
                Some(BasicReplacement::Reject(message)) => {
                    return Ok(self.reject_command(command_id, "illegal", message));
                }
                Some(_) => {}
                None => return Ok(Admission::NeedsGameplay),
            }
        }
        if event.signed_tension_magnitude().is_some()
            && self.snapshot["pending"]["resume"]["flow"] != "signed-delta"
        {
            let Some(prompt) = target.and_then(|target| {
                self.basic_signed_tension_prompt(
                    actor,
                    &event,
                    target,
                    board.sequence,
                    board.serial,
                )
            }) else {
                return Ok(Admission::NeedsGameplay);
            };
            return self.open_basic_event_target(
                event,
                prompt,
                command_id,
                args,
                board.sequence,
                board.serial,
            );
        }
        let Some(source_generation) =
            self.snapshot["instances"][&event.target]["entryGeneration"].as_u64()
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let factions = self.snapshot["factions"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("factions"))?;
        let seat = &factions[board.seat];
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        if event.joins_before_founding() && self.snapshot["isa"]["exists"] != true {
            return Ok(self.reject_command(command_id, "illegal", "The ISA does not exist."));
        }
        match event.transfer_would_cross_floor(&self.snapshot, actor, target) {
            Some(true) => {
                return Ok(self.reject_command(
                    command_id,
                    "illegal",
                    "That transfer would drop the donor below 3 influence.",
                ));
            }
            Some(false) => {}
            None => return Ok(Admission::NeedsGameplay),
        }
        if !event.has_required_build(
            self.snapshot["operations"]
                .as_array()
                .ok_or_else(|| KernelError::InvalidSnapshot("operations"))?,
            actor,
        ) {
            return Ok(self.reject_command(command_id, "illegal", "There is no build to examine."));
        }
        let name = seat["displayName"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("display name"))?;
        let card_name = event.definition["name"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("event name"))?;
        let summary = format!("{name} plays {card_name}.");
        let funded = event
            .effect_operations()
            .is_some_and(|operations| operations.cost > 0)
            && (self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor));
        let mut ledger = None;
        let mut payment_tail = board.serial;
        let Some(operations) = event.effect_operations() else {
            return Ok(Admission::NeedsGameplay);
        };
        let cost = operations.cost;
        let world_answer = payment_frame
            .filter(|_| event.requires_world_race())
            .and_then(|frame| frame.answers.last())
            .filter(|answer| answer.key.starts_with("[\"world-race\","));
        let mut event_ordinary = 0i64;
        let mut event_temporary = 0i64;
        let applied = if funded {
            let Some(frame) = payment_frame else {
                return Ok(Admission::NeedsGameplay);
            };
            let payment_answers = if world_answer.is_some() {
                &frame.answers[..frame.answers.len() - 1]
            } else {
                frame.answers
            };
            let payment_only = PaymentCommandFrame {
                answers: payment_answers,
                ..*frame
            };
            let context = ApplicationContext {
                actor,
                turn,
                sequence: board.sequence,
                amount: cost,
                character: None,
                event: Some((&event.target, source_generation)),
            };
            match self.prepare_corporate_application(
                &payment_only,
                &context,
                None,
                args,
                board.serial,
            )? {
                Some(CorporateApplication::Suspended(mut snapshot)) => {
                    if snapshot["pending"]["resume"]["flow"] == "continuity-rule-choice" {
                        let card = &mut snapshot["instances"][&event.target];
                        card["eventDefinitionSnapshot"] = event.definition.clone();
                        card["eventApplicationStart"] = json!({"generation":source_generation,"index":self.snapshot["paymentReceipts"].as_array().map_or(0,Vec::len),"sequence":board.sequence});
                        card["eventApplicationDraft"] =
                            json!({"amount":cost,"effectTextPaid":0,"printedPaid":cost});
                        card["eventApplicationActual"] =
                            json!({"generation":source_generation,"amount":0,"entryAmount":0});
                    }
                    let version = self.next_version()?;
                    self.snapshot = snapshot;
                    return Ok(self.complete_success(command_id, version));
                }
                Some(CorporateApplication::Paid {
                    ledger: state,
                    next_serial,
                }) => {
                    let applied = state["factions"][board.seat]["appliedInfluence"]
                        .as_u64()
                        .ok_or_else(|| {
                            KernelError::InvalidSnapshot("trade influence application")
                        })?;
                    ledger = Some(state);
                    payment_tail = next_serial - 1;
                    applied
                }
                None => return Ok(Admission::NeedsGameplay),
            }
        } else {
            let Some(cost) = i64::try_from(cost).ok() else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some((ordinary, temporary)) = plan_basic_spend(seat, cost) else {
                return Ok(Admission::NeedsGameplay);
            };
            event_ordinary = ordinary;
            event_temporary = temporary;
            let Some(applied) = seat["appliedInfluence"].as_i64().and_then(|spent| {
                spent
                    .checked_add(ordinary)
                    .and_then(|spent| u64::try_from(spent).ok())
            }) else {
                return Ok(Admission::NeedsGameplay);
            };
            applied
        };
        let event_serial = payment_tail
            .checked_add(u64::from(cost > 0))
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let mut staged = ledger.unwrap_or_else(|| self.snapshot.clone());
        let faction = &mut staged["factions"][board.seat];
        if cost > 0 && !funded {
            write_basic_application(faction, turn, applied.into())?;
            consume_scheduled_temporary(faction, event_temporary, true)?;
        }
        faction["appliedInfluence"] = applied.into();
        if event.rotates_ambassador() {
            let Some(ambassador) = seat["ambassadorInstanceId"]
                .as_str()
                .and_then(|id| self.snapshot["instances"].get(id))
            else {
                return Ok(Admission::NeedsGameplay);
            };
            if ambassador["rotated"] != false || ambassador["neutralized"] != false {
                return Ok(self.reject_command(
                    command_id,
                    "illegal",
                    "Your ambassador must be ready to rotate.",
                ));
            }
        }
        let ordinary_payment = (cost > 0 && !funded).then(|| {
            let mut payment = ordinary_event_payment(
                actor,
                board.serial,
                board.sequence,
                turn,
                cost,
                &event.target,
            );
            payment["eventSourceGeneration"] = source_generation.into();
            if event_temporary > 0 {
                payment["ordinary"] = event_ordinary.into();
                payment["temporary"] = event_temporary.into();
            }
            payment
        });
        if event.requires_world_race() && world_answer.is_none() {
            let (Some(frame), Some(target)) = (payment_frame, target) else {
                return Ok(Admission::NeedsGameplay);
            };
            let Some(prompt) =
                crate::resident_world::world_race_prompt(&staged, actor, &event.target, target)
            else {
                return Ok(Admission::NeedsGameplay);
            };
            let card = &mut staged["instances"][&event.target];
            card["eventDefinitionSnapshot"] = event.definition.clone();
            if self.snapshot["pending"]["resume"]["flow"] != "target" {
                card["eventApplicationStart"] = self.basic_event_start(board.sequence);
            }
            card["eventApplicationDraft"] = crate::resident_event::event_application_draft(cost);
            card["eventApplicationActual"] = json!({"generation":1,"amount":cost,"entryAmount":0});
            if let Some(payment) = ordinary_payment {
                if let Some(payments) = staged["paymentReceipts"].as_array_mut() {
                    payments.push(payment);
                } else {
                    staged["paymentReceipts"] = json!([payment]);
                }
            }
            staged["currentArgs"] = args.clone();
            staged["nextSerial"] = event_serial.into();
            crate::resident_rule_choice::suspend_rule_choice(
                &mut staged,
                frame,
                &prompt,
                card_name,
            )?;
            self.snapshot = staged;
            return Ok(self.complete_success(command_id, version));
        }
        let validate_combat = (event.deals_damage() || event.suppresses_fleet_leadership())
            && staged.get("attackHistory").is_some();
        let Some(applied) = self.apply_event_operations_with_world_choice(
            &mut staged,
            &event,
            actor,
            target,
            turn,
            event_serial,
            world_answer,
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        let (operations, notices, effect_serials) =
            (applied.receipts, applied.notices, applied.effect_serials);
        let first_sequence = self.next_event_sequence()?;
        let sequence = first_sequence
            .checked_add(notices.len() as u64)
            .filter(|n| *n <= MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("event sequence"))?;
        let serial = event_serial
            .checked_add(
                1 + operations.len() as u64
                    + u64::from(event.rotates_ambassador())
                    + effect_serials,
            )
            .filter(|n| *n < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let old = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        if self.snapshot["pending"]["resume"]["flow"] != "target" {
            if funded {
                let card = &mut self.snapshot["instances"][&event.target];
                card["eventDefinitionSnapshot"] = event.definition.clone();
                card["eventApplicationStart"] = json!({"generation":source_generation,"index":old["paymentReceipts"].as_array().map_or(0,Vec::len),"sequence":board.sequence});
            } else {
                self.stage_basic_event_start(&event, board.sequence);
            }
        }
        if let Some(payment) = ordinary_payment {
            if let Some(payments) = self.snapshot["paymentReceipts"].as_array_mut() {
                // The cost precedes payments forced by the event's effects.
                let start = old["paymentReceipts"].as_array().map_or(0, Vec::len);
                payments.insert(start, payment);
            } else {
                self.append_action_record("paymentReceipts", payment);
            }
        }
        for (offset, notice) in notices.into_iter().enumerate() {
            self.append_public_event(actor, notice, first_sequence + offset as u64);
        }
        self.append_public_event(actor, summary, sequence);
        self.apply_basic_event_with_operations(
            actor,
            event,
            turn,
            event_serial,
            sequence,
            operations,
            effect_serials,
        );
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = serial.into();
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = old;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let needs_backup = matches!(&continuation, BasicActionContinuation::Action {prompt, ..}
            if prompt.is_forced_pass());
        if let Err(error) =
            self.write_basic_action_continuation(actor, continuation, sequence, serial)
        {
            self.snapshot = old;
            return Err(error);
        }
        if validate_combat && self.basic_combat_history().is_none() {
            self.snapshot = old;
            return Ok(Admission::NeedsGameplay);
        }
        self.complete_basic_action(actor, command_id, version, needs_backup.then_some(old))
    }

    pub(crate) fn note_basic_action(
        &mut self,
        actor: &str,
        seat_index: usize,
        turn: u64,
        prior_count: u64,
        sequence: u64,
        substantive: bool,
    ) {
        let seat = &mut self.snapshot["factions"][seat_index];
        if substantive {
            seat["lastSubstantiveSequence"] = sequence.into();
            let ordinal = self.snapshot["actionOrdinal"][actor].as_u64().unwrap_or(0);
            self.snapshot["actionOrdinal"][actor] = (ordinal + 1).into();
        } else {
            seat["lastPassSequence"] = sequence.into();
        }
        self.snapshot["actionChances"][actor] = json!({"turn":turn,"count":prior_count+1});
        self.snapshot["lastChanceSequence"][actor] = sequence.into();
    }

    pub(crate) fn append_action_record(&mut self, field: &str, record: Value) {
        if self.snapshot[field].is_null() {
            self.snapshot[field] = json!([]);
        }
        let history = self.snapshot[field]
            .as_array_mut()
            .expect("validated action history");
        if matches!(field, "nativeCharacterRotations" | "nativeCharacterActions") {
            let turn = record["turn"].as_u64().expect("validated action turn");
            history.retain(|entry| entry["turn"].as_u64().is_some_and(|n| n >= turn - 1));
        }
        history.push(record);
    }

    pub(crate) fn previous_basic_action(
        &self,
        source: &str,
        rotation: u64,
    ) -> Option<(u64, Option<&str>)> {
        let rotation_at = |action: &Value| {
            action["rotationSequence"].as_u64().or_else(|| {
                if action["key"] != "activate:default" {
                    return None;
                }
                let serial: u64 = action["id"]
                    .as_str()?
                    .strip_prefix("card-action-")?
                    .parse()
                    .ok()?;
                serial.checked_add(1)
            })
        };
        let action = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .rev()
            .find(|action| {
                action["sourceId"] == source
                    && rotation_at(action).is_some_and(|prior| prior < rotation)
            });
        let event_rotation = self
            .basic_non_action_rotations()?
            .into_iter()
            .filter(|(id, _, serial)| *id == source && *serial < rotation)
            .map(|(_, _, serial)| serial)
            .max()
            .unwrap_or(0);
        let prior = action
            .and_then(rotation_at)
            .unwrap_or(0)
            .max(event_rotation);
        Some((prior, action.and_then(|action| action["id"].as_str())))
    }

    pub(crate) fn action_chance_count(&self, actor: &str, turn: u64) -> u64 {
        let chance = &self.snapshot["actionChances"][actor];
        if chance["turn"] == turn {
            chance["count"].as_u64().unwrap_or(0)
        } else {
            0
        }
    }

    fn basic_payment_key(&self, actor: &str, source: &str, kind: &str, turn: u64) -> String {
        let prior = self.snapshot["sourceActions"]
            .as_array()
            .and_then(|actions| {
                actions
                    .iter()
                    .rev()
                    .find(|action| action["sourceId"] == source)
            })
            .map(|action| action["id"].clone())
            .unwrap_or(Value::Null);
        let rotation = self.snapshot["instances"][source]["rotationSequence"]
            .as_u64()
            .unwrap_or(0);
        json!([
            turn,
            actor,
            self.action_chance_count(actor, turn),
            source,
            self.snapshot["instances"][source]["entryGeneration"],
            rotation,
            prior,
            kind
        ])
        .to_string()
    }

    fn submit_tension_reversal(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        source: &str,
    ) -> Result<Admission, KernelError> {
        let Some(definition) =
            self.tension_reversal_source(source, &self.snapshot["instances"][source])
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let seat = &self.snapshot["factions"][board.seat];
        let Some(since) = seat["lastSubstantiveSequence"].as_u64() else {
            return Ok(Admission::NeedsGameplay);
        };
        if self.snapshot["changeLog"]
            .as_array()
            .and_then(|changes| crate::resident_event::recent_tension_change(changes, since))
            .is_none()
        {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "There is no tension change to reverse.",
            ));
        }
        let summary = format!(
            "{} uses {}'s ability.",
            seat["displayName"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("display name"))?,
            definition["name"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("ability name"))?
        );
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let serial = board
            .serial
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let sequence = board
            .sequence
            .checked_add(2)
            .filter(|value| *value < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        let mut staged = self.snapshot.clone();
        let card = &mut staged["instances"][source];
        card["rotated"] = true.into();
        card["rotationSequence"] = board.serial.into();
        let action = json!({"id":format!("card-action-{}",serial-1),"sourceId":source,
            "generation":card["entryGeneration"],"turn":turn,"rotationSequence":board.serial,
            "key":"activate:default","canceled":false,"preserved":false});
        let Some(applied) =
            self.apply_group_tension_reversal(&mut staged, actor, source, turn, serial)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let [notice] = applied.notices.as_slice() else {
            return Ok(Admission::NeedsGameplay);
        };
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let original = std::mem::replace(&mut self.snapshot, staged);
        self.snapshot["currentArgs"] = args.clone();
        self.append_action_record("sourceActions", action);
        self.append_public_event(actor, notice.clone(), sequence - 1);
        self.append_public_event(actor, summary, sequence);
        self.note_basic_action(actor, board.seat, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = serial.into();
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let automatic = matches!(&continuation, BasicActionContinuation::Action { prompt, .. } if prompt.is_forced_pass());
        if let Err(error) =
            self.write_basic_action_continuation(actor, continuation, sequence, serial)
        {
            self.snapshot = original;
            return Err(error);
        }
        self.complete_basic_action(actor, command_id, version, automatic.then_some(original))
    }

    pub(crate) fn submit_ability_target(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board() else {
            return Ok(Admission::NeedsGameplay);
        };
        let pending = self.snapshot["pending"].clone();
        if pending["chooserSeat"] != actor || pending["decisionId"] != args["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "That decision is no longer current.",
            ));
        }
        let source = pending["resume"]["source"].as_str().unwrap_or("");
        let kind = pending["resume"]["kind"].as_str().unwrap_or("");
        let Some(prompt) = self.ability_target_prompt(
            actor,
            source,
            kind,
            pending["resume"]["sequence"].as_u64().unwrap_or(0),
            pending["resume"]["rotation"].as_u64().unwrap_or(0),
        ) else {
            return Ok(Admission::NeedsGameplay);
        };
        if prompt != pending {
            return Ok(Admission::NeedsGameplay);
        }
        let options = args["optionIds"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let [option] = options else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let Some(target) = option.as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        if !prompt["options"]
            .as_array()
            .is_some_and(|entries| entries.iter().any(|entry| entry["id"] == target))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let rotation = pending["resume"]["rotation"].as_u64().unwrap_or(0);
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let serial = rotation
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let payment_key = self.basic_payment_key(actor, source, "ability", turn);
        let original = self.snapshot.clone();
        if self
            .apply_printed_ability(
                actor,
                source,
                kind,
                turn,
                rotation,
                &payment_key,
                Some(target),
            )
            .is_none()
        {
            return Ok(Admission::NeedsGameplay);
        }
        self.snapshot["currentArgs"] = args.clone();
        self.note_basic_action(actor, board.seat, turn, chance, board.sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = serial.into();
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, board.sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let backup = matches!(&continuation, BasicActionContinuation::Action { prompt, .. }
            if prompt.is_forced_pass())
        .then_some(original);
        self.write_basic_action_continuation(actor, continuation, board.sequence, serial)?;
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn submit_printed_ability(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        option: &str,
    ) -> Result<Admission, KernelError> {
        let Some((source, kind)) = option
            .strip_prefix("ability:")
            .and_then(|tail| tail.split_once(':'))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let serial = board
            .serial
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let payment_key = self.basic_payment_key(actor, source, "ability", turn);
        let original = self.snapshot.clone();
        let stored_target = if crate::resident_ability_actions::ability_needs_target(kind) {
            let targets = self
                .ability_targets(actor, source, kind)
                .unwrap_or_default();
            if targets.len() != 1 {
                let Some(prompt) =
                    self.ability_target_prompt(actor, source, kind, board.sequence, board.serial)
                else {
                    return Ok(Admission::NeedsGameplay);
                };
                let version = self.next_version()?;
                self.snapshot["currentArgs"] = args.clone();
                self.snapshot["pending"] = prompt;
                self.snapshot["nextSerial"] = (board.serial + 1).into();
                return Ok(self.complete_success(command_id, version));
            }
            Some(targets[0].clone())
        } else {
            None
        };
        if self
            .apply_printed_ability(
                actor,
                source,
                kind,
                turn,
                board.serial,
                &payment_key,
                stored_target.as_deref(),
            )
            .is_none()
        {
            return Ok(Admission::NeedsGameplay);
        }
        self.snapshot["currentArgs"] = args.clone();
        self.note_basic_action(actor, board.seat, turn, chance, board.sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = serial.into();
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, board.sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let backup = matches!(&continuation, BasicActionContinuation::Action { prompt, .. }
            if prompt.is_forced_pass())
        .then_some(original);
        self.write_basic_action_continuation(actor, continuation, board.sequence, serial)?;
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn submit_basic_leadership(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        (leader, fleet): (&str, &str),
    ) -> Result<Admission, KernelError> {
        let generation = self.snapshot["instances"][leader]["entryGeneration"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("leader generation"))?;
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let serial = board
            .serial
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let version = self.next_version()?;
        let chance = self.action_chance_count(actor, turn);
        let records = crate::resident_leadership::lead_records(
            actor,
            (leader, generation),
            fleet,
            turn,
            board.serial,
            &self.basic_payment_key(actor, leader, "lead", turn),
        );
        let original = self.snapshot.clone();
        let card = &mut self.snapshot["instances"][leader];
        card["rotated"] = true.into();
        card["rotationSequence"] = board.serial.into();
        card["leaderOf"] = fleet.into();
        card["sustainLeadership"] = true.into();
        let lead_action = format!("card-action-{}", board.serial + 1);
        if self
            .record_leadership_in_conflicts(actor, fleet, leader, generation, &lead_action)
            .is_none()
        {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        }
        for (field, record) in [
            "nativeCharacterRotations",
            "sourceActions",
            "nativeCharacterActions",
        ]
        .into_iter()
        .zip(records)
        {
            self.append_action_record(field, record);
        }
        self.snapshot["currentArgs"] = args.clone();
        self.note_basic_action(actor, board.seat, turn, chance, board.sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = serial.into();
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, board.sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let backup = matches!(&continuation, BasicActionContinuation::Action { prompt, .. }
            if prompt.is_forced_pass())
        .then_some(original);
        self.write_basic_action_continuation(actor, continuation, board.sequence, serial)?;
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn promote_basic_character(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        target: &str,
        (source, cost): (&str, i64),
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let seat = &self.snapshot["factions"][board.seat];
        let character = &self.snapshot["instances"][target];
        let source_card = &self.snapshot["instances"][source];
        if turn <= 1
            || character["zone"] != "support"
            || character["rotated"] != false
            || character["controllerSeat"] != actor
            || self.sponsored_character_psi(target, character).is_none()
            || self.printed_cannot_promote(character)
            || source_card["rotated"] != false
            || source_card["neutralized"] != false
            || source_card["neutralizedAtTurn"] == turn
            || source_card["zone"] != "innerCircle"
            || source_card["controllerSeat"] != actor
        {
            return Ok(Admission::NeedsGameplay);
        }
        let generation = source_card["entryGeneration"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("promotion sponsor generation"))?;
        let Some(name) = character["definitionId"]
            .as_str()
            .and_then(|id| self.event_catalog.as_deref()?.get(id))
            .and_then(|definition| definition["name"].as_str())
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let applied = seat["appliedInfluence"]
            .as_i64()
            .expect("validated applied influence");
        let key = self.basic_payment_key(actor, source, "promote", turn);
        let chips = self.basic_credit_chips(source);
        let funded = cost > 0
            && (!chips.is_empty()
                || self.basic_active_corporation(actor)
                || self.basic_has_corporate_obligation(actor));
        let mut ledger = None;
        let mut stored_temporary = 0i64;
        let (payment_tail, next_applied, charged) = if funded {
            let Some(frame) = payment_frame else {
                return Ok(Admission::NeedsGameplay);
            };
            let context = ApplicationContext {
                actor,
                turn,
                sequence: board.sequence,
                amount: cost as u64,
                character: Some((source, generation, &key)),
                event: None,
            };
            let payment = self.prepare_development_payment(
                frame,
                args,
                &chips,
                "promote",
                &context,
                board.serial,
            )?;
            match payment {
                Some(crate::resident_credit_chip::CreditApplication::Unaffordable) => {
                    return Ok(self.reject_command(
                        command_id,
                        "illegal",
                        crate::resident_credit_chip::CREDIT_CHIP_UNAFFORDABLE,
                    ));
                }
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Suspended(snapshot),
                )) => {
                    let version = self.next_version()?;
                    self.snapshot = snapshot;
                    return Ok(self.complete_success(command_id, version));
                }
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Paid {
                        ledger: state,
                        next_serial,
                    },
                )) => {
                    ledger = Some(state);
                    if next_serial == board.serial {
                        (next_serial, applied, false)
                    } else {
                        (next_serial - 1, applied, true)
                    }
                }
                None => return Ok(Admission::NeedsGameplay),
            }
        } else {
            let Some((ordinary, temporary_spend)) = plan_basic_spend(seat, cost) else {
                return Ok(Admission::NeedsGameplay);
            };
            stored_temporary = temporary_spend;
            (board.serial, applied + ordinary, cost > 0)
        };
        let message = format!(
            "{} promotes {name}.",
            seat["displayName"].as_str().unwrap_or(actor)
        );
        let rotation = payment_tail + u64::from(charged);
        let serial = rotation
            .checked_add(2)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("nextSerial"))?;
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let source = source.to_owned();
        let prior_count = self.action_chance_count(actor, turn);
        let records = action_records(
            actor,
            (&source, generation),
            payment_tail,
            board.sequence,
            "promote",
            if charged { cost } else { 0 },
            turn,
            key,
        );
        let mut records = records;
        if stored_temporary > 0 {
            records[0]["ordinary"] = (cost - stored_temporary).into();
            records[0]["temporary"] = stored_temporary.into();
        }
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(actor, message, sequence);
        if let Some(mut ledger) = ledger {
            for field in [
                "factions",
                "paymentReceipts",
                "corporateDebts",
                "characterPayments",
                "instances",
                "discardOrder",
            ] {
                if let Some(value) = ledger
                    .as_object_mut()
                    .and_then(|state| state.shift_remove(field))
                {
                    self.snapshot[field] = value;
                }
            }
        }
        for (field, record) in ACTION_FIELDS.into_iter().zip(records) {
            if field != "paymentReceipts" || charged && !funded {
                self.append_action_record(field, record);
            }
        }
        let character = &mut self.snapshot["instances"][target];
        if crate::resident_row::move_character_row(character, "innerCircle").is_none() {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        }
        let sponsor = &mut self.snapshot["instances"][&source];
        sponsor["rotated"] = true.into();
        sponsor["rotationSequence"] = rotation.into();
        sponsor["rotationPurpose"] = json!({"turn":turn,"action":"promote"});
        if !funded {
            let seat = &mut self.snapshot["factions"][board.seat];
            write_basic_application(seat, turn, next_applied.into())?;
            consume_scheduled_temporary(seat, stored_temporary, true)?;
        }
        self.note_basic_action(actor, board.seat, turn, prior_count, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        let continuation =
            match self.plan_basic_action_continuation(board.cursor, 0, sequence, serial) {
                Ok(Some(continuation)) => continuation,
                other => {
                    self.snapshot = original;
                    return other.map(|_| Admission::NeedsGameplay);
                }
            };
        let backup = matches!(&continuation, BasicActionContinuation::Action { prompt, .. }
            if prompt.is_forced_pass())
        .then_some(original);
        self.write_basic_action_continuation(actor, continuation, sequence, serial)?;
        self.complete_basic_action(actor, command_id, version, backup)
    }

    fn sponsor_basic_card(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
        target: &str,
        (source, quoted_cost): (&str, i64),
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let seat = &self.snapshot["factions"][board.seat];
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let source_card = &self.snapshot["instances"][source];
        let generation = source_card["entryGeneration"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("sponsor generation"))?;
        let target_card = &self.snapshot["instances"][target];
        let Some(definition_id) = target_card["definitionId"].as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(definition) = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(definition_id))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .expect("validated ruleset");
        let name = definition["name"].as_str().expect("quoted target name");
        let superfleet = crate::resident_sponsorship::basic_superfleet_rule(definition, ruleset);
        let Some(printed) = basic_sponsorship_cost(definition, ruleset, &seat["race"]) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(discount) = self.construction_discount(actor, definition) else {
            return Ok(Admission::NeedsGameplay);
        };
        let ambassador = seat["ambassadorInstanceId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("sponsor faction ambassador"))?;
        let Some(race_discount) = self.relationship_discount(actor, ambassador, source, definition)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        if printed
            .checked_sub(discount)
            .and_then(|price| price.checked_sub(race_discount))
            .filter(|price| *price >= 0)
            != Some(quoted_cost)
            || source_card["rotated"] != false
            || source_card["controllerSeat"] != actor
            || source_card["zone"] != "innerCircle"
            || target_card["ownerSeat"] != actor
            || target_card["zone"] != "hand"
        {
            return Ok(Admission::NeedsGameplay);
        }
        let applied = seat["appliedInfluence"]
            .as_i64()
            .expect("validated influence");
        let key = self.basic_payment_key(actor, source, "sponsor", turn);
        let mut ledger = None;
        let chips = self.basic_credit_chips(source);
        let funded = quoted_cost > 0
            && (!chips.is_empty()
                || self.basic_active_corporation(actor)
                || self.basic_has_corporate_obligation(actor));
        let mut stored_temporary = 0i64;
        let (app_serial, next_applied, charged) = if funded {
            let Some(frame) = payment_frame else {
                return Ok(Admission::NeedsGameplay);
            };
            let context = ApplicationContext {
                actor,
                turn,
                sequence: board.sequence,
                amount: quoted_cost as u64,
                character: Some((source, generation, &key)),
                event: None,
            };
            let payment = self.prepare_development_payment(
                frame,
                args,
                &chips,
                "sponsor",
                &context,
                board.serial,
            )?;
            match payment {
                Some(crate::resident_credit_chip::CreditApplication::Unaffordable) => {
                    return Ok(self.reject_command(
                        command_id,
                        "illegal",
                        crate::resident_credit_chip::CREDIT_CHIP_UNAFFORDABLE,
                    ));
                }
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Suspended(snapshot),
                )) => {
                    let version = self.next_version()?;
                    self.snapshot = snapshot;
                    return Ok(self.complete_success(command_id, version));
                }
                Some(crate::resident_credit_chip::CreditApplication::Payment(
                    CorporateApplication::Paid {
                        ledger: state,
                        next_serial,
                    },
                )) => {
                    let applied = state["factions"][board.seat]["appliedInfluence"]
                        .as_i64()
                        .ok_or_else(|| {
                            KernelError::InvalidSnapshot("sponsor influence application")
                        })?;
                    ledger = Some(state);
                    if next_serial == board.serial {
                        (next_serial, applied, false)
                    } else {
                        (next_serial - 1, applied, true)
                    }
                }
                None => return Ok(Admission::NeedsGameplay),
            }
        } else {
            let Some((ordinary, temporary_spend)) = plan_basic_spend(seat, quoted_cost) else {
                return Ok(Admission::NeedsGameplay);
            };
            stored_temporary = temporary_spend;
            (board.serial, applied + ordinary, quoted_cost > 0)
        };
        let character_attachment =
            crate::resident_sponsorship::basic_character_attachment_rule(definition, ruleset)
                .is_some();
        let attaches = character_attachment
            || crate::resident_sponsorship::basic_flagship_rule(definition, ruleset).is_some();
        let mut choose_host = false;
        let attachment = if attaches {
            let Some(hosts) = self.basic_attachment_hosts(actor, definition) else {
                return Ok(Admission::NeedsGameplay);
            };
            match hosts.as_slice() {
                [] => return Ok(Admission::NeedsGameplay),
                [host] => {
                    let host_def = self.event_catalog.as_deref().and_then(|catalog| {
                        catalog.get(self.snapshot["instances"][host]["definitionId"].as_str()?)
                    });
                    let Some(host_name) = host_def.and_then(|def| def["name"].as_str()) else {
                        return Ok(Admission::NeedsGameplay);
                    };
                    Some((host.to_string(), format!("{name} attaches to {host_name}.")))
                }
                _ => {
                    choose_host = true;
                    None
                }
            }
        } else {
            None
        };
        let sequence = self.next_event_sequence()?;
        let response_sequence = sequence
            .checked_add(u64::from(attachment.is_some()))
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or_else(|| KernelError::InvalidSnapshot("sponsorship sequence"))?;
        let rotation_serial = app_serial + u64::from(charged);
        let serial = rotation_serial + 2;
        if serial >= MAX_SAFE_INTEGER {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let version = self.next_version()?;
        let [payment, rotation, source_action, native_action] = action_records(
            actor,
            (source, generation),
            app_serial,
            board.sequence,
            "sponsor",
            if charged { quoted_cost } else { 0 },
            turn,
            key,
        );
        let mut payment = payment;
        if stored_temporary > 0 {
            payment["ordinary"] = (quoted_cost - stored_temporary).into();
            payment["temporary"] = stored_temporary.into();
        }
        let sponsor_paid = if !funded && charged {
            quoted_cost
        } else {
            next_applied - applied
        };
        let [history, mut ongoing] = sponsorship_records(
            actor,
            target,
            definition_id,
            board.sequence,
            sponsor_paid,
            turn,
        );
        if discount > 0 {
            ongoing["constructionDiscount"] = discount.into();
        }
        if race_discount > 0 {
            ongoing["raceDiscount"] = race_discount.into();
        }
        let spent = if discount > 0 {
            self.construction_source_ids(actor, definition)
        } else {
            Vec::new()
        };
        let queue = self.snapshot["initiative"].clone();
        let mode_fleet = crate::resident_fleet_mode::is_sponsor_mode_fleet(definition, ruleset);
        let asks_entry_choice =
            crate::resident_entry_choices::asks_entry_choice(definition, ruleset);
        let backup = (choose_host
            || mode_fleet
            || asks_entry_choice
            || self.auto_declines(queue[0].as_str().expect("validated initiative")))
        .then(|| self.snapshot.clone());
        let message = format!(
            "{} sponsors {name}.",
            seat["displayName"].as_str().unwrap_or(actor)
        );
        let name = name.to_owned();
        let source = source.to_owned();
        let count = self.snapshot["triggerSerial"]
            .as_u64()
            .expect("validated trigger")
            + 1;
        self.snapshot["currentArgs"] = args.clone();
        self.append_public_event(actor, message, sequence);
        if let Some(mut ledger) = ledger {
            for field in [
                "factions",
                "paymentReceipts",
                "corporateDebts",
                "characterPayments",
                "instances",
                "discardOrder",
            ] {
                if let Some(value) = ledger
                    .as_object_mut()
                    .and_then(|obj| obj.shift_remove(field))
                {
                    self.snapshot[field] = value;
                }
            }
        }
        let seat = &mut self.snapshot["factions"][board.seat];
        if !funded {
            write_basic_application(seat, turn, next_applied.into())?;
            consume_scheduled_temporary(seat, stored_temporary, true)?;
        }
        seat["bankedSponsorshipDiscount"] = 0.into();
        let sponsor = &mut self.snapshot["instances"][&source];
        sponsor["rotated"] = true.into();
        sponsor["rotationSequence"] = rotation_serial.into();
        sponsor["rotationPurpose"] = json!({"turn":turn,"action":"sponsor"});
        let discard_immediately = superfleet.is_some_and(|rule| {
            self.snapshot["babylon5Influence"].as_i64()
                < rule["discardBelowBabylonInfluence"].as_i64()
        });
        let card = &mut self.snapshot["instances"][target];
        if character_attachment {
            crate::resident_sponsorship::enter_character_attachment(card, actor, turn);
            if choose_host {
                card["uncontrolledGlobal"] = false.into();
            }
        } else {
            enter_sponsored_card(card, actor, turn);
        }
        if discard_immediately {
            crate::resident_conflict_resolution::discard_basic_support(card, 3);
            self.snapshot["discardOrder"][actor]
                .as_array_mut()
                .expect("validated discard pile")
                .insert(0, target.into());
        }
        if let Some((host, message)) = attachment {
            if character_attachment {
                self.copy_basic_attachment_control(target, &host);
            }
            self.snapshot["instances"][target]["attachedTo"] = host.into();
            self.append_public_event(actor, message, response_sequence);
        }
        for id in &spent {
            if self.snapshot["instances"][id]
                .get("constructionTokens")
                .is_some()
            {
                self.snapshot["instances"][id]["constructionTokens"] = 0.into();
            }
        }
        if charged && !funded {
            self.append_action_record("paymentReceipts", payment);
        }
        for (field, record) in [
            ("nativeCharacterRotations", rotation),
            ("sourceActions", source_action),
            ("sponsoredCardHistory", history),
            ("ongoingSponsorships", ongoing),
            ("nativeCharacterActions", native_action.clone()),
        ] {
            self.append_action_record(field, record);
        }
        let names = self.snapshot["everEnteredNames"]
            .as_array_mut()
            .expect("validated names");
        let normalized_name = name.to_lowercase();
        if !names
            .iter()
            .filter_map(Value::as_str)
            .any(|entry| entry.to_lowercase() == normalized_name)
        {
            names.push(name.into());
        }
        let mut marks = self.snapshot["observedMarkedPlays"]
            .as_array()
            .expect("validated marks")
            .clone();
        marks.extend(
            marked_sponsorships(count as usize)
                .as_array()
                .expect("sponsor marks")
                .iter()
                .cloned(),
        );
        marks.sort_by(|left, right| left.as_str().cmp(&right.as_str()));
        marks.dedup();
        self.snapshot["observedMarkedPlays"] = json!(marks);
        self.snapshot["resumeStack"] =
            json!([{"type":"after-action","actor":actor,"substantive":true}]);
        if choose_host {
            let Some(prompt) =
                self.attachment_host_prompt(actor, target, &native_action, sequence, serial)
            else {
                if let Some(backup) = backup {
                    self.snapshot = backup;
                }
                return Ok(Admission::NeedsGameplay);
            };
            self.snapshot["sequence"] = sequence.into();
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = (serial + 1).into();
            return Ok(self.complete_success(command_id, version));
        }
        self.snapshot["responseQueue"] = queue;
        self.snapshot["triggerSerial"] = count.into();
        if mode_fleet {
            let Some(prompt) = self.fleet_mode_prompt(actor, &target, sequence, serial) else {
                self.snapshot = backup.expect("a fleet-mode choice keeps its preimage");
                return Ok(Admission::NeedsGameplay);
            };
            self.snapshot["sequence"] = sequence.into();
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = (serial + 1).into();
            return Ok(self.complete_success(command_id, version));
        }
        if asks_entry_choice {
            let follow_sequence = self.snapshot["sequence"]
                .as_u64()
                .expect("validated sequence");
            match self.prepare_entry_followup(actor, &target, follow_sequence, serial) {
                crate::resident_entry_choices::EntryFollowup::Prompt(prompt) => {
                    self.snapshot["pending"] = prompt;
                    self.snapshot["nextSerial"] = (serial + 1).into();
                    return Ok(self.complete_success(command_id, version));
                }
                crate::resident_entry_choices::EntryFollowup::Blocked => {
                    self.snapshot = backup.expect("an entry choice keeps its preimage");
                    return Ok(Admission::NeedsGameplay);
                }
                crate::resident_entry_choices::EntryFollowup::Ready => {}
            }
        }
        let progress = self.advance_sponsorship_responses(
            board.cursor,
            0,
            response_sequence,
            serial,
            actor,
            Some(&native_action),
        );
        if !matches!(progress, Ok(true)) {
            self.snapshot = backup.expect("a fresh manual response always fits");
            return progress.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn copy_basic_attachment_control(&mut self, source: &str, host: &str) {
        let uncontrolled = self.snapshot["instances"][host]
            .get("uncontrolledGlobal")
            .cloned();
        if let Some(card) = self.snapshot["instances"][source].as_object_mut() {
            if let Some(value) = uncontrolled {
                card.insert("uncontrolledGlobal".to_owned(), value);
            } else {
                card.shift_remove("uncontrolledGlobal");
            }
        }
    }

    fn attachment_host_prompt(
        &self,
        actor: &str,
        target: &str,
        action: &Value,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let card = &self.snapshot["instances"][target];
        let definition = self.basic_attachment_entry(target, card)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let fleet = crate::resident_sponsorship::basic_flagship_rule(definition, ruleset).is_some();
        let catalog = self.event_catalog.as_deref()?;
        let options = self
            .basic_attachment_hosts(actor, definition)?
            .into_iter()
            .map(|host| {
                let name = catalog
                    .get(self.snapshot["instances"][host]["definitionId"].as_str()?)?["name"]
                    .as_str()?;
                Some(json!({"id":host,"label":name}))
            })
            .collect::<Option<Vec<_>>>()?;
        if options.len() < 2 {
            return None;
        }
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let name = seat["displayName"].as_str()?;
        let target_definition = &self.snapshot["instances"][target]["definitionId"];
        let mut prompt = json!({
            "chooserSeat":actor,"kind":"attach-enhancement","optional":false,"visibility":"public",
            "prompt":if fleet {"Choose a fleet for this enhancement."} else {"Choose a host for this enhancement."},
            "publicPrompt":format!("{name} is attaching an enhancement."),
            "options":options,"min":1,"max":1,
            "resume":{
                "flow":"attach-enhancement","instanceId":target,"openResponses":true,
                "questionSourceId":target,"questionSourceIdentity":{
                    "id":target,"definitionId":target_definition,"ownerSeat":actor,
                    "controllerSeat":actor,"zone":"support","public":true,"knownTo":[actor],
                },
                "characterActionActor":crate::resident_sponsorship::sponsorship_actor(action),
            },
            "questionSourceId":target,"decisionId":format!("dec-{sequence}-{serial}"),
        });
        if !fleet {
            let generations = options
                .iter()
                .map(|option| {
                    let id = option["id"].as_str()?;
                    let generation = self.snapshot["instances"][id]["entryGeneration"].as_u64()?;
                    Some((id.to_owned(), Value::from(generation)))
                })
                .collect::<Option<serde_json::Map<String, Value>>>()?;
            prompt["resume"]["sourceGeneration"] = card["entryGeneration"].as_u64()?.into();
            prompt["resume"]["targetGenerations"] = generations.into();
        }
        Some(prompt)
    }

    fn validated_attachment_host_prompt(&self, board: &ActionBoard) -> Option<(&str, &Value)> {
        let pending = &self.snapshot["pending"];
        let target = pending["resume"]["instanceId"].as_str()?;
        let card = self.snapshot["instances"].get(target)?;
        let definition = self.basic_pending_attachment(target, card)?;
        let action = self.snapshot["nativeCharacterActions"].as_array()?.last()?;
        let entry = self.snapshot["ongoingSponsorships"].as_array()?.last()?;
        let actor = self.snapshot["actionOpportunitySeat"].as_str()?;
        let name = self.snapshot["factions"][board.seat]["displayName"].as_str()?;
        let message = format!("{name} sponsors {}.", definition["name"].as_str()?);
        let decision_serial = board.serial.checked_sub(1)?;
        if action["actor"] != actor
            || action["kind"] != "sponsor"
            || entry["actor"] != actor
            || entry["sequence"].as_u64()?.checked_add(1)? != board.sequence
            || self.snapshot["instances"][action["id"].as_str()?]["rotationSequence"]
                .as_u64()?
                .checked_add(2)?
                != decision_serial
            || !self.snapshot["events"].as_array()?.iter().any(|event| {
                event["sequence"] == board.sequence
                    && event["type"] == "public"
                    && event["summary"] == message
                    && event["data"]["commandActorSeatId"] == actor
            })
            || self.attachment_host_prompt(
                actor,
                target,
                action,
                board.sequence,
                decision_serial,
            )? != *pending
        {
            return None;
        }
        Some((target, action))
    }

    pub(crate) fn submit_basic_attachment_host(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(board) = self.basic_action_board().filter(|_| args.is_object()) else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some((target, action)) = self.validated_attachment_host_prompt(&board) else {
            return Ok(Admission::NeedsGameplay);
        };
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Ok(self.reject_command(command_id, "illegal", "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Ok(self.reject_command(
                command_id,
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [option] = answers else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let Some(host) = pending["options"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|entry| &entry["id"] == option)
        else {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        };
        let Some((flagship_name, host_name)) = self
            .basic_attachment_entry(target, &self.snapshot["instances"][target])
            .and_then(|definition| Some((definition["name"].as_str()?, host["label"].as_str()?)))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let message = format!("{flagship_name} attaches to {host_name}.");
        let sequence = self.next_event_sequence()?;
        let version = self.next_version()?;
        let count = self.snapshot["triggerSerial"]
            .as_u64()
            .and_then(|value| value.checked_add(1))
            .ok_or(KernelError::InvalidSnapshot("triggerSerial"))?;
        let character_attachment = pending["resume"].get("sourceGeneration").is_some();
        let (target, action) = (target.to_owned(), action.clone());
        let backup = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let card = &mut self.snapshot["instances"][target.as_str()];
        card["attachedTo"] = option.clone();
        if character_attachment {
            self.copy_basic_attachment_control(
                &target,
                option
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("attachment host"))?,
            );
        }
        self.append_public_event(actor, message, sequence);
        let definition_id = self.snapshot["instances"][target.as_str()]["definitionId"]
            .as_str()
            .unwrap_or("")
            .to_owned();
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .unwrap_or("")
            .to_owned();
        let asks_entry_choice = self
            .event_catalog
            .as_ref()
            .and_then(|catalog| catalog.get(&definition_id))
            .is_some_and(|definition| {
                crate::resident_entry_choices::asks_entry_choice(definition, &ruleset)
            });
        if asks_entry_choice {
            match self.prepare_entry_followup(actor, &target, sequence, board.serial) {
                crate::resident_entry_choices::EntryFollowup::Prompt(prompt) => {
                    self.snapshot["pending"] = prompt;
                    self.snapshot["nextSerial"] = (board.serial + 1).into();
                    return Ok(self.complete_success(command_id, version));
                }
                crate::resident_entry_choices::EntryFollowup::Blocked => {
                    self.snapshot = backup;
                    return Ok(Admission::NeedsGameplay);
                }
                crate::resident_entry_choices::EntryFollowup::Ready => {}
            }
        }
        self.snapshot["responseQueue"] = self.snapshot["initiative"].clone();
        self.snapshot["triggerSerial"] = count.into();
        let progress = self.advance_sponsorship_responses(
            board.cursor,
            0,
            sequence,
            board.serial,
            actor,
            Some(&action),
        );
        if !matches!(progress, Ok(true)) {
            self.snapshot = backup;
            return progress.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn basic_response_index(&self, board: &ActionBoard, chooser: &str) -> Option<usize> {
        let sponsor = self.snapshot["ongoingSponsorships"].as_array()?.last()?;
        let action = self.snapshot["nativeCharacterActions"].as_array()?.last()?;
        let response_index = self.snapshot["responseIndex"].as_u64()?;
        let index = usize::try_from(response_index).ok()?;
        let target = sponsor["targetId"].as_str()?;
        let card = &self.snapshot["instances"][target];
        let attachment = self
            .basic_attached_flagship(target, card)
            .or_else(|| self.basic_attached_character_enhancement(target, card));
        let selected_host = if let Some(definition) = attachment {
            self.basic_attachment_hosts(sponsor["actor"].as_str()?, definition)?
                .len()
                > 1
        } else {
            false
        };
        let expected_serial =
            self.snapshot["instances"][action["id"].as_str()?]["rotationSequence"]
                .as_u64()?
                .checked_add(response_index.checked_add(3 + u64::from(selected_host))?)?;
        (action["actor"] == sponsor["actor"]
            && action["kind"] == "sponsor"
            && expected_serial == board.serial
            && self.snapshot["pending"]
                == response_prompt(
                    chooser,
                    (response_index == 0).then_some(action),
                    board.sequence,
                    board.serial.checked_sub(1)?,
                ))
        .then_some(index)
    }

    pub(crate) fn apply_preference_in_action(&mut self, actor: &str) -> Result<bool, KernelError> {
        let Some(board) = self.basic_action_board() else {
            return Ok(false);
        };
        let pending = &self.snapshot["pending"];
        if self.snapshot.get("immediateDeclaration").is_some() {
            // The action board validated the mandatory prompt. Optional-response preferences
            // do not advance either stage of this declaration.
            return Ok(true);
        }
        let Some(chooser) = pending["chooserSeat"].as_str() else {
            return Ok(false);
        };
        if pending["kind"] == "attach-enhancement" {
            return Ok(self.validated_attachment_host_prompt(&board).is_some());
        }
        if pending["kind"] != "response" {
            let Some(action) = self.plan_first_action(chooser, None, None) else {
                return Ok(false);
            };
            let expected = self.revalidate_basic_action_prompt(chooser, pending, &action, &board);
            return Ok(expected.as_ref() == Some(pending));
        }
        let Some(index) = self.basic_response_index(&board, chooser) else {
            return Ok(false);
        };
        if !self.auto_declines(chooser) {
            return Ok(true);
        }
        if chooser != actor {
            return Ok(false);
        }
        // The current response already reserved one decision serial.
        self.advance_sponsorship_responses(
            board.cursor,
            index,
            board.sequence,
            board.serial - 1,
            actor,
            None,
        )
    }

    fn continue_sponsorship_response(
        &mut self,
        board: ActionBoard,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let version = self.next_version()?;
        let index = self.snapshot["responseIndex"]
            .as_u64()
            .expect("validated index") as usize
            + 1;
        let actor = self.snapshot["activeSeat"]
            .as_str()
            .expect("validated responder")
            .to_owned();
        if !self.advance_sponsorship_responses(
            board.cursor,
            index,
            board.sequence,
            board.serial,
            &actor,
            None,
        )? {
            return Ok(Admission::NeedsGameplay);
        }
        self.snapshot["currentArgs"] = args.clone();
        Ok(self.complete_success(command_id, version))
    }

    fn basic_recovery_response(
        &self,
        owner: &str,
        chooser: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<()> {
        let turn = self.snapshot["turn"].as_u64()?;
        let frame = &self.snapshot["pendingDiscardRetrieval"];
        let source = frame["cardId"].as_str()?;
        let generation = frame["generation"].as_u64()?;
        let latest = self.snapshot["sourceActions"].as_array()?.last()?;
        let index = usize::try_from(self.snapshot["responseIndex"].as_u64()?).ok()?;
        let initiative = self.snapshot["initiative"].as_array()?;
        let recovery_serial: u64 = latest["id"]
            .as_str()?
            .strip_prefix("card-action-")?
            .parse()
            .ok()?;
        let (retrieved_at, _) = self
            .validated_top_discard_recovery_costs(owner, turn)?
            .last()
            .copied()?;
        let card = &self.snapshot["instances"][source];
        let valid = *frame
            == json!({"cardId":source,"seatId":owner,"ownerSeat":owner,"generation":generation})
            && latest["sourceId"] == source
            && latest["turn"] == turn
            && latest["generation"] == generation
            && latest["key"]
                .as_str()
                .is_some_and(|key| key.starts_with("recovery:"))
            && card["zone"] == "discard"
            && card["ownerSeat"] == owner
            && card["entryGeneration"] == generation
            && self.snapshot["activeSeat"] == chooser
            && self.snapshot["responseQueue"] == self.snapshot["initiative"]
            && self.snapshot["resumeStack"]
                == json!([{"type":"after-action","actor":owner,"substantive":true}])
            && recovery_serial.checked_add(2 + index as u64)? == serial
            && self.valid_sponsorship_response_events(
                initiative.get(..index)?,
                retrieved_at,
                sequence,
            )
            && self.snapshot["pending"]
                == crate::resident_sponsorship::empty_response_prompt(
                    chooser,
                    "discardRetrieve",
                    sequence,
                    serial.checked_sub(1)?,
                );
        valid.then_some(())
    }

    fn start_basic_recovery(
        &mut self,
        board: ActionBoard,
        actor: &str,
        option: &Value,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(offer) = self
            .top_recovery_offer(actor)
            .filter(|offer| offer.option["id"] == *option)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        if self.basic_event_table_without_reactions().is_none() {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(turn) = self.snapshot["turn"].as_u64() else {
            return Ok(Admission::NeedsGameplay);
        };
        let seat = &self.snapshot["factions"][board.seat];
        let Some((rating, applied)) = seat["influenceRating"]
            .as_i64()
            .zip(seat["appliedInfluence"].as_i64())
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some((loss, from_applied)) =
            crate::resident_event::basic_influence_loss(offer.cost, rating, applied)
                .filter(|(loss, _)| *loss == offer.cost)
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(trigger) = self.snapshot["triggerSerial"]
            .as_u64()
            .and_then(|n| n.checked_add(1))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let source = offer.source.to_owned();
        let generation = offer.generation;
        let name = &seat["displayName"];
        let Some(name) = name.as_str() else {
            return Ok(Admission::NeedsGameplay);
        };
        let summary = format!("{name} retrieves {} from discard.", offer.name);
        let Some(id) = option.as_str().and_then(|key| key.rsplit(':').next()) else {
            return Ok(Admission::NeedsGameplay);
        };
        let key = format!("recovery:{id}");
        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let chance = self.action_chance_count(actor, turn);
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["factions"][board.seat]["influenceRating"] = (rating - loss).into();
        self.snapshot["factions"][board.seat]["appliedInfluence"] = (applied - from_applied).into();
        self.append_action_record("sourceActions", json!({
            "id":format!("card-action-{}", board.serial + 1),"sourceId":source,"generation":generation,
            "turn":turn,"key":key,"canceled":false,"preserved":false
        }));
        self.note_basic_action(actor, board.seat, turn, chance, board.sequence, true);
        self.append_public_event(actor, summary, sequence);
        self.snapshot["triggerSerial"] = trigger.into();
        self.snapshot["revealedThisTrigger"] = json!([]);
        self.snapshot["resumeStack"] =
            json!([{"type":"after-action","actor":actor,"substantive":true}]);
        self.snapshot["responseQueue"] = self.snapshot["initiative"].clone();
        self.snapshot["pendingDiscardRetrieval"] = json!({
            "cardId":source,"seatId":actor,"ownerSeat":actor,"generation":generation
        });
        match self.advance_basic_recovery_responses(
            board.cursor,
            0,
            sequence,
            board.serial + 2,
            actor,
        ) {
            Ok(true) => self.complete_basic_action(actor, command_id, version, Some(original)),
            other => {
                self.snapshot = original;
                other.map(|_| Admission::NeedsGameplay)
            }
        }
    }

    fn continue_basic_recovery_response(
        &mut self,
        board: ActionBoard,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let version = self.next_version()?;
        let Some(index) = self.snapshot["responseIndex"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
        else {
            return Ok(Admission::NeedsGameplay);
        };
        let original = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        match self.advance_basic_recovery_responses(
            board.cursor,
            index + 1,
            board.sequence,
            board.serial,
            actor,
        ) {
            Ok(true) => self.complete_basic_action(actor, command_id, version, Some(original)),
            other => {
                self.snapshot = original;
                other.map(|_| Admission::NeedsGameplay)
            }
        }
    }

    fn advance_basic_recovery_responses(
        &mut self,
        cursor: usize,
        mut index: usize,
        mut sequence: u64,
        mut serial: u64,
        actor: &str,
    ) -> Result<bool, KernelError> {
        let queue = self.snapshot["responseQueue"]
            .as_array()
            .cloned()
            .ok_or_else(|| KernelError::InvalidSnapshot("responseQueue"))?;
        for seat in queue.iter().skip(index) {
            let seat = seat
                .as_str()
                .ok_or_else(|| KernelError::InvalidSnapshot("responseQueue"))?;
            if !self.auto_declines(seat) {
                self.snapshot["pending"] = crate::resident_sponsorship::empty_response_prompt(
                    seat,
                    "discardRetrieve",
                    sequence,
                    serial,
                );
                self.snapshot["activeSeat"] = seat.into();
                self.snapshot["responseIndex"] = index.into();
                self.snapshot["nextSerial"] = (serial + 1).into();
                return Ok(true);
            }
            sequence += 1;
            serial += 1;
            index += 1;
            self.append_automatic_choice(actor, seat, "public", sequence);
        }
        let frame = self.snapshot["pendingDiscardRetrieval"].clone();
        let Some((source, owner)) = frame["cardId"].as_str().zip(frame["ownerSeat"].as_str())
        else {
            return Ok(false);
        };
        let card = &mut self.snapshot["instances"][source];
        if card["zone"] != "discard"
            || card["ownerSeat"] != owner
            || card["entryGeneration"] != frame["generation"]
        {
            return Ok(false);
        }
        card["zone"] = "hand".into();
        card["faceDown"] = true.into();
        card["controllerSeat"] = owner.into();
        card["attachedTo"] = Value::Null;
        card["secretKey"] = format!("hand-{source}-{serial}").into();
        if let Some(fields) = card.as_object_mut() {
            fields.shift_remove("discardedFromPlay");
        }
        let Some(pile) = self.snapshot["discardOrder"][owner].as_array_mut() else {
            return Ok(false);
        };
        let Some(at) = pile.iter().position(|id| id == source) else {
            return Ok(false);
        };
        pile.remove(at);
        self.snapshot["responseIndex"] = index.into();
        self.snapshot["responseQueue"] = json!([]);
        self.snapshot["resumeStack"] = json!([]);
        self.snapshot["passMarks"] = json!([]);
        if let Some(fields) = self.snapshot.as_object_mut() {
            fields.shift_remove("pendingDiscardRetrieval");
        }
        let Some(continuation) =
            self.plan_basic_action_continuation(cursor, 0, sequence, serial + 1)?
        else {
            return Ok(false);
        };
        self.write_basic_action_continuation(actor, continuation, sequence, serial + 1)?;
        Ok(true)
    }

    fn valid_sponsorship_response_events(
        &self,
        completed: &[Value],
        first_sequence: u64,
        sequence: u64,
    ) -> bool {
        let Some(count) = sequence
            .checked_sub(first_sequence)
            .and_then(|n| usize::try_from(n).ok())
        else {
            return false;
        };
        let Some(events) = self.snapshot["events"].as_array() else {
            return false;
        };
        if count > completed.len() || count > events.len() {
            return false;
        }
        let mut completed = completed.iter();
        events[events.len() - count..]
            .iter()
            .enumerate()
            .all(|(offset, event)| {
                event["sequence"] == first_sequence + 1 + offset as u64
                    && event["type"] == "public"
                    && event["summary"] == AUTOMATIC_CHOICE
                    && event["data"]["visibility"] == "public"
                    && completed.any(|seat| *seat == event["seatId"])
            })
    }

    pub(crate) fn advance_sponsorship_responses(
        &mut self,
        cursor: usize,
        index: usize,
        sequence: u64,
        serial: u64,
        actor: &str,
        first_action: Option<&Value>,
    ) -> Result<bool, KernelError> {
        let initiative = self.snapshot["initiative"]
            .as_array()
            .expect("validated initiative");
        let automatic: Vec<_> = initiative[index..]
            .iter()
            .map(|seat| seat.as_str().expect("validated seat"))
            .take_while(|seat| self.auto_declines(seat))
            .map(str::to_owned)
            .collect();
        let index = index + automatic.len();
        let final_sequence = sequence
            .checked_add(automatic.len() as u64)
            .filter(|sequence| *sequence <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        let serial = serial
            .checked_add(automatic.len() as u64)
            .filter(|serial| *serial < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let response = initiative
            .get(index)
            .map(|chooser| {
                let chooser = chooser
                    .as_str()
                    .ok_or_else(|| KernelError::InvalidSnapshot("initiative"))?;
                Ok::<_, KernelError>(response_prompt(
                    chooser,
                    first_action.filter(|_| index == 0),
                    final_sequence,
                    serial,
                ))
            })
            .transpose()?;
        let action = if response.is_none() {
            let next = (cursor + 1) % initiative.len();
            let next_actor = initiative[next].as_str().expect("validated next seat");
            let Some(prompt) = self.plan_basic_action(next_actor, None, None) else {
                return Ok(false);
            };
            prompt.check_counters(final_sequence, serial)?;
            Some((next, prompt))
        } else {
            None
        };
        let backup = action
            .as_ref()
            .filter(|(_, prompt)| prompt.is_forced_pass())
            .map(|_| self.snapshot.clone());
        for (offset, seat) in automatic.iter().enumerate() {
            self.append_automatic_choice(actor, seat, "public", sequence + offset as u64 + 1);
        }
        self.snapshot["sequence"] = final_sequence.into();
        if let Some(prompt) = response {
            self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
            self.snapshot["pending"] = prompt;
            self.snapshot["nextSerial"] = (serial + 1).into();
        } else if let Some((next, prompt)) = action {
            self.snapshot["responseQueue"] = json!([]);
            self.snapshot["resumeStack"] = json!([]);
            self.snapshot["passMarks"] = json!([]);
            self.write_basic_action_prompt(next, &prompt, final_sequence, serial);
        }
        self.snapshot["responseIndex"] = index.into();
        if let Some(backup) = backup {
            let progress = self.pump_basic_action_and_draw(actor);
            if !matches!(progress, Ok(true)) {
                self.snapshot = backup;
                return progress;
            }
        }
        Ok(true)
    }
}
