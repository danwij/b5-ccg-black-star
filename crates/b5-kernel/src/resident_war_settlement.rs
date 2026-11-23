use crate::{
    ResidentMatch,
    resident_event::{is_basic_action_event_benefit, political_race},
    resident_vote_contingency::{reverse_tension_change, tension_changes, tension_record_matches},
};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

pub(crate) struct BasicWarOutcome {
    pub winner: usize,
    pub defender: usize,
    pub transfer: i64,
    pub turn: u64,
    won: bool,
    capture: Option<Capture>,
    conflict: String,
    tension_key: String,
    before: i64,
    after: i64,
}

struct Capture {
    id: String,
    name: String,
    suppressed: bool,
}

impl BasicWarOutcome {
    pub(crate) fn counters(&self) -> (u64, u64) {
        let reward = u64::from(self.transfer > 0);
        (
            reward + u64::from(self.capture.is_some()),
            reward + u64::from(self.before != self.after),
        )
    }

    pub(crate) fn advance_preview(&self, ratings: &mut [i64], tensions: &mut Map<String, Value>) {
        self.apply_ratings(ratings);
        tensions.insert(self.tension_key.clone(), self.after.into());
    }

    pub(crate) fn stage_capture(&self, snapshot: &mut Value) -> Option<()> {
        let Some(capture) = &self.capture else {
            return Some(());
        };
        let winner = snapshot["factions"][self.winner]["seatId"]
            .as_str()?
            .to_owned();
        let card = snapshot["instances"].get_mut(&capture.id)?;
        let revision = card["locationControlRevision"]
            .as_u64()
            .unwrap_or(0)
            .checked_add(1)?;
        card["capturedFromSeat"] = card["controllerSeat"].as_str()?.to_owned().into();
        card["controllerSeat"] = winner.into();
        card["suppressed"] = capture.suppressed.into();
        card["captureMethod"] = "war".into();
        card["locationControlRevision"] = revision.into();
        Some(())
    }

    pub(crate) fn apply_ratings(&self, ratings: &mut [i64]) {
        ratings[self.defender] -= self.transfer;
        ratings[self.winner] += self.transfer;
    }

    fn gain(&self, winner: &Value, turn: u64, serial: u64) -> Value {
        json!({"id":format!("op-{serial}"),"kind":"gainInfluence","effectPhase":"resolution",
            "effectTurn":turn,"seatId":winner,"amount":self.transfer,"reversible":true,
            "reversed":false,"conflictId":self.conflict,"homeworldCandidates":[]})
    }

    fn loss(&self, winner: &Value, defender: &Value, turn: u64) -> Value {
        json!({"turn":turn,"seatId":defender,"conflictId":self.conflict,"initiatorSeat":winner})
    }

    fn change(&self, turn: u64, sequence: u64, serial: u64) -> Value {
        json!({"id":format!("chg-{serial}"),"kind":"tension","turn":turn,"before":self.before,
            "tensionKey":self.tension_key,"amount":self.after-self.before,"sequence":sequence,
            "reversed":false})
    }
}

impl ResidentMatch {
    pub(crate) fn basic_war_outcome(
        &self,
        conflict: &Value,
        initial_ratings: &[i64],
        tensions: &Map<String, Value>,
        civil_races: &[Value],
    ) -> Option<BasicWarOutcome> {
        let seats = self.snapshot["factions"].as_array()?;
        let winner = seats
            .iter()
            .position(|seat| seat["seatId"] == conflict["initiatorSeat"])?;
        let defender = seats
            .iter()
            .position(|seat| seat["seatId"] == conflict["warDefenderSeat"])?;
        let tension_key = format!(
            "{}->{}",
            political_race(&seats[defender], civil_races)?,
            political_race(&seats[winner], civil_races)?
        );
        let before = tensions
            .get(&tension_key)
            .and_then(Value::as_i64)
            .unwrap_or(2);
        if !(1..=5).contains(&before) {
            return None;
        }
        let won = conflict["won"].as_bool()?;
        let contested = conflict["contested"].as_bool()?;
        let location = conflict["targetLocationId"].as_str();
        let capture = if let Some(id) = location.filter(|_| won) {
            let card = &self.snapshot["instances"][id];
            let definition = self.basic_location_entry(id, card)?;
            Some(Capture {
                id: id.to_owned(),
                name: definition["name"].as_str()?.to_owned(),
                suppressed: self
                    .basic_location_suppressed(definition, conflict["initiatorSeat"].as_str()?)?,
            })
        } else {
            None
        };
        let transfer = i64::from(
            location.is_none() && won && !contested && *initial_ratings.get(defender)? > 3,
        );
        Some(BasicWarOutcome {
            winner,
            defender,
            transfer,
            won,
            capture,
            turn: conflict["declaredTurn"].as_u64()?,
            conflict: conflict["id"].as_str()?.to_owned(),
            tension_key,
            before,
            after: (before + 1).min(5),
        })
    }

    pub(crate) fn apply_basic_war_outcome(
        &mut self,
        actor: &str,
        outcome: &BasicWarOutcome,
        turn: u64,
        mut sequence: u64,
        mut serial: u64,
    ) -> Option<u64> {
        let winner = &self.snapshot["factions"][outcome.winner];
        let defender = &self.snapshot["factions"][outcome.defender];
        let winner_name = winner["displayName"]
            .as_str()
            .expect("validated winner")
            .to_owned();
        let gain = outcome.gain(&winner["seatId"], turn, serial);
        let loss = outcome.loss(&winner["seatId"], &defender["seatId"], turn);
        if let Some(capture) = &outcome.capture {
            let prior = self.snapshot["instances"][&capture.id]["controllerSeat"].clone();
            let defender_name = self.snapshot["factions"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|seat| seat["seatId"] == prior)
                .and_then(|seat| seat["displayName"].as_str())
                .unwrap_or_default()
                .to_owned();
            outcome.stage_capture(&mut self.snapshot)?;
            sequence += 1;
            self.append_public_event(
                actor,
                format!("{} is captured from {defender_name}.", capture.name),
                sequence,
            );
        }
        if outcome.won {
            self.snapshot["factions"][outcome.defender]["lastTargetOfWonWarTurn"] = turn.into();
        }
        if outcome.transfer > 0 {
            let defender = &mut self.snapshot["factions"][outcome.defender];
            let rating = defender["influenceRating"]
                .as_i64()
                .expect("validated rating");
            let applied = defender["appliedInfluence"]
                .as_i64()
                .expect("validated application");
            defender["influenceRating"] = (rating - outcome.transfer).into();
            defender["appliedInfluence"] = (applied - applied.min(outcome.transfer)).into();
            let winner = &mut self.snapshot["factions"][outcome.winner]["influenceRating"];
            *winner = (winner.as_i64().expect("validated rating") + outcome.transfer).into();
            self.snapshot["operations"]
                .as_array_mut()
                .expect("validated operations")
                .push(gain);
            self.snapshot["leadersWorldConflictLosses"]
                .as_array_mut()
                .expect("validated war losses")
                .push(loss);
            serial += 1;
            sequence += 1;
            self.append_public_event(
                actor,
                format!("{winner_name} gains 1 influence from the uncontested war."),
                sequence,
            );
        }
        self.snapshot["tensions"][&outcome.tension_key] = outcome.after.into();
        if outcome.before != outcome.after {
            self.snapshot["changeLog"]
                .as_array_mut()
                .expect("validated changes")
                .push(outcome.change(turn, sequence, serial));
        }
        Some(sequence)
    }

    pub(crate) fn basic_war_history<'a>(
        &'a self,
        current_ratings: Option<&[i64]>,
    ) -> Option<Vec<BasicWarOutcome>> {
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let seats = self.snapshot["factions"].as_array()?;
        let operations = self.snapshot["operations"].as_array()?;
        let awards = self.resolution_vote_awards()?;
        let influence_awards = self.resolution_influence_operations()?;
        let mut rewards = operations.iter().filter(|op| {
            !matches!(
                op["kind"].as_str(),
                Some("buildInfluence" | "conflictGeneration" | "uniqueUse")
            ) && !is_basic_action_event_benefit(op)
                && !crate::resident_event::is_conflict_discard_receipt(op)
                && !influence_awards.contains(op)
                && !awards.iter().any(|award| {
                    award.benefits.contains(op)
                        || (op["kind"] == "directedChange" && op["conflictId"] == award.conflict)
                })
        });
        let mut changes = self.snapshot["changeLog"]
            .as_array()?
            .iter()
            .filter(|change| change["kind"] != "unrest")
            .collect::<Vec<_>>()
            .into_iter();
        let reversals = self.conflict_reversal_history()?;
        let mut losses = self.snapshot["leadersWorldConflictLosses"]
            .as_array()?
            .iter()
            .filter(|loss| {
                !influence_awards.iter().any(|receipt| {
                    receipt["kind"] == "loseInfluence"
                        && receipt["conflictId"] == loss["conflictId"]
                        && receipt["seatId"] == loss["seatId"]
                        && conflicts.iter().any(|conflict| {
                            conflict["id"] == loss["conflictId"]
                                && conflict["resolvedTurn"] == loss["turn"]
                                && conflict["initiatorSeat"] == loss["initiatorSeat"]
                        })
                }) && !reversals.iter().any(|reversal| {
                    loss["conflictId"] == reversal.conflict_id
                        && loss["turn"] == reversal.turn
                        && influence_awards.iter().any(|receipt| {
                            receipt["conflictId"] == reversal.conflict_id
                                && receipt["seatId"] == loss["seatId"]
                                && receipt["reversed"] == true
                        })
                })
            });
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut tensions = self.snapshot["startingTensions"].as_object()?.clone();
        let festival_reveals = self.basic_festival_reveals()?;
        let mut tension_rewards = Vec::new();
        for festival in &festival_reveals {
            tension_rewards.push((
                festival.sequence.checked_sub(1)?,
                festival.turn,
                Some(festival.race.as_str()),
                festival.amount,
                None,
            ));
        }
        for award in &awards {
            tension_rewards.push((award.start, award.turn, None, award.tension, Some(award)));
        }
        tension_rewards.sort_by_key(|reward| reward.0);
        let event_adjustments = self.played_tension_adjustments()?;
        let has_tension_rewards = !tension_rewards.is_empty() || !event_adjustments.is_empty();
        let mut event_adjustments = event_adjustments.iter().peekable();
        let mut tension_rewards = tension_rewards.into_iter().peekable();
        let mut last_losses = vec![None; seats.len()];
        let mut last_turn = 0;
        let mut ratings = Vec::new();
        let mut history = Vec::new();
        let resolution_order = |index: usize, conflict: &Value| {
            (
                conflict["resolvedTurn"].as_u64(),
                conflict["resolveFirst"] != true,
                index,
            )
        };
        let mut military: Vec<_> = conflicts
            .iter()
            .enumerate()
            .filter(|(_, conflict)| {
                conflict["type"] == "military" && conflict["status"] == "resolved"
            })
            .collect();
        military.sort_by_key(|&(index, conflict)| resolution_order(index, conflict));
        let mut printed_gains = influence_awards
            .iter()
            .copied()
            .filter(|operation| operation["reversed"] != true)
            .map(|operation| {
                let (index, conflict) = conflicts
                    .iter()
                    .enumerate()
                    .find(|(_, conflict)| conflict["id"] == operation["conflictId"])?;
                Some((resolution_order(index, conflict), operation))
            })
            .collect::<Option<Vec<_>>>()?;
        printed_gains.sort_by_key(|&(order, _)| order);
        let mut printed_gains = printed_gains.into_iter().peekable();
        let mut outcomes = self.snapshot["events"].as_array()?.iter().filter(|event| {
            matches!(
                event["summary"].as_str(),
                Some("military conflict succeeds." | "military conflict fails.")
            )
        });

        let next_serial = self.snapshot["nextSerial"].as_u64()?;
        let civil_war = self.basic_war_politics()?;
        let mut reunifications = civil_war.reunifications.iter().peekable();
        let mut tension_reversals = self.tension_reversal_history()?.into_iter().peekable();
        let mut applied_changes = Vec::new();
        let mut reversed_changes = HashSet::new();
        let mut consume_tension_rewards = |until: u64,
                                           tensions: &mut Map<String, Value>,
                                           changes: &mut std::vec::IntoIter<&'a Value>,
                                           applied: &mut Vec<&'a Value>,
                                           reversed: &mut HashSet<&'a str>|
         -> Option<()> {
            loop {
                let next_reward = tension_rewards
                    .peek()
                    .map_or(until, |reward| reward.0.min(until));
                let next_adjustment = event_adjustments
                    .peek()
                    .map_or(until, |change| change.sequence.min(until));
                let next_reversal = tension_reversals
                    .peek()
                    .copied()
                    .unwrap_or(until)
                    .min(until);
                if let Some((_, race, civil_races)) = reunifications.next_if(|(sequence, _, _)| {
                    *sequence < next_reward
                        && *sequence <= next_adjustment
                        && *sequence <= next_reversal
                }) {
                    crate::resident_event::merge_reunified_tensions(
                        tensions,
                        seats,
                        civil_races,
                        race,
                    )?;
                    continue;
                }
                if let Some(adjustment) = event_adjustments.next_if(|change| {
                    change.sequence < next_reward && change.sequence <= next_reversal
                }) {
                    adjustment.replay(tensions, changes, applied)?;
                    continue;
                }
                if let Some(sequence) =
                    tension_reversals.next_if(|sequence| *sequence < next_reward)
                {
                    let change = applied.iter().rev().find(|change| {
                        change["sequence"].as_u64().is_some_and(|at| at < sequence)
                            && change["id"]
                                .as_str()
                                .is_some_and(|id| !reversed.contains(id))
                    })?;
                    if change["reversed"] != true || !reversed.insert(change["id"].as_str()?) {
                        return None;
                    }
                    reverse_tension_change(tensions, change)?;
                    continue;
                }
                let Some((sequence, turn, race, amount, award)) =
                    tension_rewards.next_if(|reward| reward.0 < until)
                else {
                    break;
                };
                let mut last_serial = None;
                let expected_changes = tension_changes(tensions, seats, race, amount)?;
                let count = expected_changes.len() as u64;
                let mut benefits = operations.iter().filter(|op| {
                    award.is_some_and(|award| {
                        op["kind"] == "directedChange" && op["conflictId"] == award.conflict
                    })
                });
                for expected in expected_changes {
                    let change = changes.next()?;
                    let serial = change["id"]
                        .as_str()?
                        .strip_prefix("chg-")?
                        .parse::<u64>()
                        .ok()?;
                    if serial >= next_serial
                        || last_serial.is_some_and(|last| serial != last + 1)
                        || !tension_record_matches(change, expected.record(turn, sequence, serial))
                    {
                        return None;
                    }
                    if let Some(award) = award {
                        let operation_serial = serial
                            .checked_add(count)
                            .filter(|serial| *serial < next_serial)?;
                        let benefit = json!({"id":format!("op-{operation_serial}"),"reversible":true,"reversed":false,
                            "conflictId":award.conflict,"kind":"directedChange","seatId":award.actor,
                            "amount":expected.amount(),"ruleEffectId":change["id"]});
                        if *benefits.next()? != benefit {
                            return None;
                        }
                    }
                    last_serial = Some(serial);
                    expected.apply(tensions);
                    applied.push(change);
                }
                if benefits.next().is_some() {
                    return None;
                }
            }
            Some(())
        };
        let mut award_index = 0;
        for (order, conflict) in military {
            let event = outcomes.next()?;
            consume_tension_rewards(
                event["sequence"].as_u64()?,
                &mut tensions,
                &mut changes,
                &mut applied_changes,
                &mut reversed_changes,
            )?;
            let won = conflict["won"].as_bool()?;
            if won != (event["summary"] == "military conflict succeeds.") {
                return None;
            }
            if conflict["origin"] != "war" {
                continue;
            }
            let turn = conflict["resolvedTurn"].as_u64()?;
            if turn == 0 || turn > current_turn || conflict["declaredTurn"] != turn {
                return None;
            }
            if last_turn != turn {
                ratings = match current_ratings.filter(|_| current_turn == turn) {
                    Some(ratings) => ratings.to_vec(),
                    None => self.ratings_before_basic_war(turn)?,
                };
                last_turn = turn;
            }
            while let Some((order, gain)) = printed_gains
                .next_if(|(gain_order, _)| *gain_order < resolution_order(order, conflict))
            {
                if order.0 == Some(turn) {
                    let recipient = seats
                        .iter()
                        .position(|seat| seat["seatId"] == gain["seatId"])?;
                    let amount = gain["amount"].as_i64()?;
                    ratings[recipient] = if gain["kind"] == "gainInfluence" {
                        ratings[recipient].checked_add(amount)?
                    } else {
                        ratings[recipient].checked_sub(amount)?
                    };
                }
            }
            while let Some(award) = awards.get(award_index).filter(|award| {
                award
                    .result
                    .zip(event["sequence"].as_u64())
                    .is_some_and(|(result, event)| result < event)
            }) {
                if award.turn == turn {
                    let index = seats
                        .iter()
                        .position(|seat| seat["seatId"] == award.actor)?;
                    for gain in award
                        .benefits
                        .iter()
                        .filter(|op| op["kind"] == "gainInfluence")
                    {
                        ratings[index] = ratings[index].checked_add(gain["amount"].as_i64()?)?;
                    }
                }
                award_index += 1;
            }
            let outcome = self.basic_war_outcome(
                conflict,
                &ratings,
                &tensions,
                civil_war.civil_races_through(turn),
            )?;
            let winner = &seats[outcome.winner]["seatId"];
            let defender = &seats[outcome.defender]["seatId"];
            let sequence = event["sequence"].as_u64()?.checked_sub(1)?;
            let gain_serial = if outcome.transfer > 0 {
                let reward = rewards.next()?;
                let serial = reward["id"]
                    .as_str()?
                    .strip_prefix("op-")?
                    .parse::<u64>()
                    .ok()?;
                if serial >= next_serial
                    || *reward != outcome.gain(winner, turn, serial)
                    || *losses.next()? != outcome.loss(winner, defender, turn)
                {
                    return None;
                }
                Some(serial)
            } else {
                None
            };
            if outcome.before != outcome.after {
                let change = changes.next()?;
                let serial = change["id"]
                    .as_str()?
                    .strip_prefix("chg-")?
                    .parse::<u64>()
                    .ok()?;
                if serial >= next_serial
                    || gain_serial.is_some_and(|gain| gain + 1 != serial)
                    || !tension_record_matches(change, outcome.change(turn, sequence, serial))
                {
                    return None;
                }
                applied_changes.push(change);
            }
            outcome.advance_preview(&mut ratings, &mut tensions);
            if outcome.won {
                last_losses[outcome.defender] = conflict.get("resolvedTurn");
            }
            history.push(outcome);
        }
        consume_tension_rewards(
            u64::MAX,
            &mut tensions,
            &mut changes,
            &mut applied_changes,
            &mut reversed_changes,
        )?;
        (rewards.next().is_none()
            && changes.next().is_none()
            && losses.next().is_none()
            && outcomes.next().is_none()
            && applied_changes.iter().all(|change| {
                change["reversed"]
                    == change["id"]
                        .as_str()
                        .is_some_and(|id| reversed_changes.contains(id))
            })
            && ((!has_tension_rewards
                && history.is_empty()
                && civil_war.reunifications.is_empty())
                || self.snapshot["tensions"] == Value::Object(tensions))
            && seats
                .iter()
                .zip(last_losses)
                .all(|(seat, turn)| seat.get("lastTargetOfWonWarTurn") == turn))
        .then_some(history)
    }

    fn ratings_before_basic_war(&self, turn: u64) -> Option<Vec<i64>> {
        let mut initiatives = self.snapshot["events"]
            .as_array()?
            .iter()
            .filter(|event| event["data"]["initiative"]["turn"] == turn);
        let ranks = initiatives.next()?["data"]["initiative"]["ranked"].as_array()?;
        if initiatives.next().is_some() {
            return None;
        }
        let seats = self.snapshot["factions"].as_array()?;
        let payments = self.snapshot["paymentReceipts"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        seats
            .iter()
            .map(|seat| {
                let start = ranks.iter().find(|rank| rank["seatId"] == seat["seatId"])?["rating"]
                    .as_i64()?;
                let builds = payments
                    .iter()
                    .filter(|payment| {
                        payment["turn"] == turn
                            && payment["actor"] == seat["seatId"]
                            && payment.get("characterId").is_some()
                    })
                    .try_fold(0i64, |count, payment| {
                        let key: Value =
                            serde_json::from_str(payment["actionKey"].as_str()?).ok()?;
                        count.checked_add(i64::from(key[7] == "build"))
                    })?;
                start
                    .checked_add(builds)?
                    .checked_add(self.basic_event_influence(seat["seatId"].as_str()?, turn)?)
            })
            .collect()
    }
}
