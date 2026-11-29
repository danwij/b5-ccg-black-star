use crate::influence_payment::{consume_scheduled_temporary, plan_basic_spend};
use crate::resident_finish::AUTOMATIC_CHOICE;
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

const BUY_COST: i64 = 3;

enum DrawStep {
    Applied,
    Unsupported,
    Rejected(&'static str, &'static str),
}

struct DeckDraw {
    top: String,
    remaining: Vec<String>,
}

impl DeckDraw {
    fn prepare(ordering: &[Value]) -> Option<Self> {
        let (top, remaining) = ordering.split_first()?;
        Some(Self {
            top: top.as_str()?.to_owned(),
            remaining: remaining
                .iter()
                .map(|id| id.as_str().map(str::to_owned))
                .collect::<Option<_>>()?,
        })
    }
}

fn basic_draw_prompt(
    actor: &str,
    name: &str,
    sequence: u64,
    serial: u64,
    discards: Option<(Vec<Value>, bool)>,
) -> Value {
    let (kind, visibility, prompt, public_prompt, options) = match discards {
        Some((options, may_surrender)) => {
            const DISCARD_PROMPT: &str = "Discard cards from hand, then choose Done discarding to continue to the draw step.";
            let mut prompt = DISCARD_PROMPT.to_owned();
            if may_surrender {
                prompt.push_str(" You may also surrender unconditionally.");
            }
            (
                "discard",
                "chooser",
                prompt,
                format!("{name} is choosing discards."),
                options,
            )
        }
        None => (
            "buy",
            "public",
            format!("Buy another card for {BUY_COST} influence, or decline."),
            format!("{name} may buy a card."),
            vec![
                json!({"id":"decline","label":"Decline"}),
                json!({"id":"buy","label":format!("Apply {BUY_COST} influence and draw")}),
            ],
        ),
    };
    json!({
        "chooserSeat":actor,"kind":kind,"optional":true,"visibility":visibility,"prompt":prompt,
        "publicPrompt":public_prompt,"options":options,"min":1,"max":1,"resume":{"flow":kind},
        "decisionId":format!("dec-{sequence}-{serial}"),
    })
}

impl ResidentMatch {
    pub(crate) fn basic_discard_prompt(
        &self,
        actor: &str,
        sequence: u64,
        serial: u64,
        discarding: Option<&str>,
    ) -> Option<Value> {
        self.basic_discard_prompt_with_returns(actor, sequence, serial, discarding, |_| false)
    }

    pub(crate) fn basic_discard_prompt_with_returns(
        &self,
        actor: &str,
        sequence: u64,
        serial: u64,
        discarding: Option<&str>,
        returns_to_hand: impl Fn(&str) -> bool,
    ) -> Option<Value> {
        let catalog = self.event_catalog.as_deref()?;
        let factions = self.snapshot["factions"].as_array()?;
        let name = factions.iter().find(|seat| seat["seatId"] == actor)?["displayName"].as_str()?;
        let mut options = vec![json!({"id":"none","label":"Done discarding"})];
        for (id, card) in self.snapshot["instances"].as_object()? {
            if card["ownerSeat"] == actor
                && (card["zone"] == "hand" || returns_to_hand(id))
                && discarding != Some(id.as_str())
            {
                let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
                options
                    .push(json!({"id":format!("discard:{id}"),"label":format!("Discard {name}")}));
            }
        }
        let relations = self.snapshot["relations"].as_array()?;
        let mut may_surrender = false;
        for opponent in self.snapshot["initiative"].as_array()? {
            if opponent == actor
                || !relations.iter().any(|relation| {
                    relation["kind"] == "war"
                        && relation["parties"].as_array().is_some_and(|parties| {
                            parties.iter().any(|seat| seat == actor) && parties.contains(opponent)
                        })
                })
            {
                continue;
            }
            let name = factions.iter().find(|seat| seat["seatId"] == *opponent)?["displayName"]
                .as_str()?;
            options.push(json!({
                "id":format!("surrender:{}",opponent.as_str()?),
                "label":format!("Surrender to {name}"),
            }));
            may_surrender = true;
        }
        Some(basic_draw_prompt(
            actor,
            name,
            sequence,
            serial,
            Some((options, may_surrender)),
        ))
    }

    pub(crate) fn begin_basic_draw(&mut self, prompt: Value, serial: u64) {
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let mut sizes = serde_json::Map::new();
        for seat in self.snapshot["factions"]
            .as_array()
            .expect("validated seats")
        {
            let actor = seat["seatId"].as_str().expect("validated seat");
            let size = self.snapshot["instances"]
                .as_object()
                .expect("validated cards")
                .values()
                .filter(|card| card["zone"] == "hand" && card["ownerSeat"] == actor)
                .count();
            sizes.insert(actor.to_owned(), size.into());
        }
        self.snapshot["mobilizationResolutionTurn"] = turn.into();
        self.snapshot["resolutionSearchTurn"] = turn.into();
        self.snapshot["drawRoundStart"] = json!({"turn":turn,"handSizes":sizes});
        self.snapshot["freeDrawForfeits"] = json!({"turn":turn,"seats":[]});
        self.snapshot["phase"] = "draw".into();
        self.snapshot["substep"] = "cleanup".into();
        self.write_draw_prompt(0, serial, prompt);
    }

    fn write_draw_prompt(&mut self, cursor: usize, serial: u64, prompt: Value) {
        self.snapshot["cursor"] = cursor.into();
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["pending"] = prompt;
    }

    fn draw_cursor(&self) -> Option<usize> {
        let turn = self.snapshot["turn"].as_u64()?;
        if !self.supports_setup_board(SetupBoard::Draw)
            || self.snapshot["resumeStack"] != json!([])
            || self.snapshot["responseQueue"] != json!([])
            || self.snapshot["mobilizationResolutionTurn"] != turn
            || self.snapshot["resolutionSearchTurn"] != turn
            || self.snapshot["freeDrawForfeits"] != json!({"turn":turn,"seats":[]})
        {
            return None;
        }
        let conflicts = self.snapshot["conflicts"].as_array()?;
        if conflicts.iter().any(|conflict| {
            conflict["status"] == "canceled"
                || (conflict["type"] == "military"
                    && (conflict["origin"] == "card" || conflict["fleetRoleEntries"].is_array()))
        }) {
            self.basic_conflict_marks(conflicts)?;
        }
        let seats = self.snapshot["factions"].as_array()?;
        if seats.iter().any(|seat| {
            seat["roundGambler"]["id"]
                .as_str()
                .is_some_and(|id| self.snapshot["instances"].get(id).is_some())
        }) {
            return None;
        }
        let order = self.snapshot["initiative"].as_array()?;
        let cursor = usize::try_from(self.snapshot["cursor"].as_u64()?).ok()?;
        let passes = self.snapshot["passMarks"].as_array()?;
        let skipped = self.action_round_was_skipped(turn)?;
        if order.len() != seats.len()
            || passes.len() != if skipped { 0 } else { seats.len() }
            || order.get(cursor)? != &self.snapshot["pending"]["chooserSeat"]
            || !seats.iter().all(|seat| {
                order.contains(&seat["seatId"])
                    && (skipped || passes.contains(&seat["seatId"]))
                    && seat["conflictDeclared"] == true
                    && self.snapshot["openingsSelected"]
                        [seat["seatId"].as_str().unwrap_or_default()]
                        == true
            })
        {
            return None;
        }
        let instances = self.snapshot["instances"].as_object()?;
        let discard_order = self.snapshot["discardOrder"].as_object()?;
        if discard_order.len() != seats.len() {
            return None;
        }
        let mut discarded = HashSet::new();
        for (actor, pile) in discard_order {
            if !seats.iter().any(|seat| seat["seatId"] == actor.as_str()) {
                return None;
            }
            for id in pile.as_array()? {
                let id = id.as_str()?;
                let card = instances.get(id)?;
                if card["zone"] != "discard"
                    || card["ownerSeat"] != actor.as_str()
                    || !discarded.insert(id)
                {
                    return None;
                }
            }
        }
        if instances
            .values()
            .filter(|card| card["zone"] == "discard")
            .count()
            != discarded.len()
        {
            return None;
        }
        let history = self.snapshot["drawHistory"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut drawn = HashSet::new();
        let mut all_drawn = HashSet::new();
        let mut free = HashSet::new();
        let sequence = self.snapshot["sequence"].as_u64()?;
        let mut first_sequence = sequence;
        for event in self.snapshot["events"].as_array()?.iter().rev() {
            if event["sequence"] != first_sequence || event["summary"] != AUTOMATIC_CHOICE {
                break;
            }
            first_sequence = first_sequence.checked_sub(1)?;
        }
        let mut prior_draw_sequence = first_sequence;
        let mut purchases = Vec::new();
        let mut purchase_costs = HashMap::new();
        let mut prior_position = 0;
        let aftermath_draws = self.validated_aftermath_draws()?;
        for entry in history {
            if entry["pile"] == "crusade" {
                // The setup-board guard checks the private action draw and host rotation.
                if !all_drawn.insert(entry["instanceId"].as_str()?) {
                    return None;
                }
                continue;
            }
            let actor = entry["seatId"].as_str()?;
            let position = order.iter().position(|seat| seat == actor)?;
            let id = entry["instanceId"].as_str()?;
            let card = instances.get(id)?;
            let kind = entry["kind"].as_str()?;
            let draw_turn = entry["turn"].as_u64()?;
            if !(1..=turn).contains(&draw_turn)
                || card["ownerSeat"] != actor
                || !all_drawn.insert(id)
            {
                return None;
            }
            if draw_turn < turn {
                let sponsored_after_draw =
                    matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                        && card["sponsoredAtTurn"]
                            .as_u64()
                            .is_some_and(|entry_turn| draw_turn < entry_turn && entry_turn <= turn)
                        && (self.sponsored_character_psi(id, card).is_some()
                            || self.basic_sponsored_fleet(id, card).is_some()
                            || self.basic_sponsored_location(id, card).is_some()
                            || self.basic_sponsored_corporation(id, card).is_some()
                            || self.basic_attached_flagship(id, card).is_some()
                            || self
                                .basic_attached_character_enhancement(id, card)
                                .is_some());
                if !matches!(card["zone"].as_str(), Some("hand" | "discard"))
                    && !sponsored_after_draw
                    && self.retired_succession_character(id, card).is_none()
                    && self.basic_named_entry(id, card).is_none()
                {
                    return None;
                }
                continue;
            }
            if aftermath_draws.contains(&entry) {
                if !matches!(card["zone"].as_str(), Some("hand" | "discard")) {
                    return None;
                }
                continue;
            }
            let hand_serial = card["secretKey"]
                .as_str()?
                .strip_prefix(&format!("hand-{id}-"))?
                .parse::<u64>()
                .ok()?;
            let draw_sequence = entry["sequence"].as_u64()?;
            if position < prior_position
                || position > cursor
                || (position == cursor && self.snapshot["pending"]["kind"] != "buy")
                || card["zone"] != "hand"
                || card["ownerSeat"] != actor
                || !drawn.insert(id)
                || !(prior_draw_sequence..=sequence).contains(&draw_sequence)
                || *entry != draw_record(actor, id, draw_sequence, kind, turn)
                || (match kind {
                    "free" => !free.insert(actor),
                    "purchase" => !free.contains(actor),
                    _ => true,
                })
            {
                return None;
            }
            if kind == "purchase" {
                purchases.push(buy_payment(
                    actor,
                    draw_sequence,
                    hand_serial.checked_sub(1)?,
                    turn,
                    BUY_COST,
                    0,
                ));
                *purchase_costs.entry(actor).or_insert(0) += BUY_COST;
            }
            prior_position = position;
            prior_draw_sequence = draw_sequence;
        }
        let payments = self.snapshot["paymentReceipts"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let (actions, recorded_buys) =
            payments.split_at_checked(payments.len().checked_sub(purchases.len())?)?;
        let mut purchase_temporary: HashMap<&str, i64> = HashMap::new();
        if recorded_buys.len() != purchases.len() {
            return None;
        }
        for (recorded, mut expected) in recorded_buys.iter().zip(purchases) {
            let (ordinary, temporary) =
                crate::influence_payment::influence_split(recorded, BUY_COST)?;
            expected["ordinary"] = ordinary.into();
            expected["temporary"] = temporary.into();
            if recorded != &expected {
                return None;
            }
            let payer = recorded["payer"].as_str()?;
            let spent = purchase_temporary.entry(payer).or_default();
            *spent = spent.checked_add(temporary)?;
        }
        let paid =
            self.validated_paid_actions(actions, self.snapshot["nextSerial"].as_u64()?, sequence)?;
        let initial_ratings: Vec<_> = seats
            .iter()
            .map(|seat| {
                let id = seat["seatId"].as_str()?;
                let builds = paid.builds(id);
                seat["beginningTurnRating"]["rating"]
                    .as_i64()?
                    .checked_add(builds)?
                    .checked_add(self.basic_event_influence(id, turn)?)
            })
            .collect::<Option<_>>()?;
        let wars = self.basic_war_history(Some(&initial_ratings))?;
        let mut ratings = initial_ratings;
        let mut losses = vec![0; seats.len()];
        for war in wars.iter().filter(|war| war.turn == turn) {
            war.apply_ratings(&mut ratings);
            losses[war.defender] += war.transfer;
        }
        let reversed_gains = self.resolution_influence_operations()?;
        let reversal_plays = self.conflict_reversal_history()?;
        let unrest_plays = self.unrest_aftermath_history()?;
        let held_ready_rotations = self.validate_ready_skips(turn)?;
        for (index, seat) in seats.iter().enumerate() {
            let actor = seat["seatId"].as_str()?;
            let action_cost = paid.applied(actor);
            let purchase_cost = purchase_costs.get(actor).copied().unwrap_or(0);
            let (printed_loss, printed_applied_loss) =
                self.resolution_influence_loss(actor, turn)?;
            let rating = ratings[index]
                .checked_add(self.resolution_vote_influence(actor, turn)?)?
                .checked_add(self.resolution_influence_gain(actor, turn)?)?
                .checked_sub(printed_loss)?;
            let (_, lost_applied) = self.basic_action_influence_losses(actor, turn)?;
            let pre_war_applied = action_cost
                .checked_sub(lost_applied)?
                .checked_sub(self.restored_applied(actor, turn)?)?
                .checked_sub(self.reversed_forced_applied(actor, turn)?)?
                .checked_add(self.forced_applied(actor, turn)?)?;
            let reversed = reversed_gains
                .iter()
                .filter(|operation| {
                    operation["effectTurn"] == turn
                        && operation["seatId"] == actor
                        && operation["reversed"] == true
                })
                .try_fold(0i64, |total, operation| {
                    total.checked_add(operation["amount"].as_i64()?)
                })?;
            let ordinary_losses = losses[index]
                .checked_add(reversed)?
                .checked_add(printed_applied_loss)?;
            let applied = pre_war_applied - pre_war_applied.min(ordinary_losses) + purchase_cost
                - purchase_temporary.get(actor).copied().unwrap_or(0)
                - paid.temporary(actor);
            let ambassador_id = seat["ambassadorInstanceId"].as_str()?;
            let ambassador = &instances[ambassador_id];
            if seat["influenceRating"] != rating
                || seat["appliedInfluence"] != applied
                || seat["continuityApplication"]
                    != json!({"turn":turn,"applied":action_cost + purchase_cost})
                || seat["influenceRating"].as_i64()? < applied
                || ambassador["rotated"]
                    != (paid.rotated(ambassador_id)
                        || self.ambassador_participated(ambassador_id)
                        || self.basic_damage_rotation(ambassador_id)
                        || (ambassador["rotated"] == true
                            && held_ready_rotations.contains(ambassador_id))
                        || self.active_lead_record(ambassador_id).is_some())
            {
                return None;
            }
        }
        let sizes = self.snapshot["drawRoundStart"]["handSizes"].as_object()?;
        if sizes.len() != seats.len()
            || seats.iter().any(|seat| {
                let actor = seat["seatId"].as_str().unwrap_or_default();
                let remaining = instances
                    .iter()
                    .filter(|(id, card)| {
                        card["ownerSeat"] == actor
                            && card["zone"] == "hand"
                            && !drawn.contains(id.as_str())
                    })
                    .count();
                let discarded = instances
                    .values()
                    .filter(|card| {
                        card["ownerSeat"] == actor
                            && card["zone"] == "discard"
                            && card.get("eventDefinitionSnapshot").is_none()
                            && card["discardedFromPlay"] == false
                    })
                    .count();
                let played = reversal_plays
                    .iter()
                    .filter(|play| play.actor == actor && play.turn == turn)
                    .count()
                    + unrest_plays
                        .iter()
                        .filter(|(play, _)| play["playerSeat"] == actor && play["turn"] == turn)
                        .count();
                let Some(discarded) = discarded.checked_sub(played) else {
                    return true;
                };
                sizes.get(actor).and_then(Value::as_u64).is_none_or(|size| {
                    if turn == 1 {
                        size != (remaining + discarded) as u64
                    } else {
                        !(remaining as u64..=(remaining + discarded) as u64).contains(&size)
                    }
                })
            })
            || instances.iter().any(|(id, card)| {
                card["zone"] == "hand"
                    && card["secretKey"]
                        .as_str()
                        .is_some_and(|key| key.starts_with("hand-"))
                    && !all_drawn.contains(id.as_str())
                    && card["ownerSeat"]
                        .as_str()
                        .is_none_or(|owner| !self.completed_babylon_four_rebuild(owner))
            })
        {
            return None;
        }
        let expected_free = cursor + usize::from(self.snapshot["pending"]["kind"] == "buy");
        (free.len() == expected_free).then_some(cursor)
    }

    pub(crate) fn submit_basic_draw(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        world_frame: Option<&crate::resident_rule_choice::RuleCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let backup = self.snapshot["initiative"]
            .as_array()
            .is_some_and(|order| {
                order
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|seat| self.auto_declines(seat))
            })
            .then(|| self.snapshot.clone());
        match self.resolve_basic_draw(actor, args, None, world_frame)? {
            DrawStep::Applied => {}
            DrawStep::Rejected(code, message) => {
                return Ok(self.reject_command(command_id, code, message));
            }
            DrawStep::Unsupported => return Ok(Admission::NeedsGameplay),
        }
        if let Some(backup) = backup {
            let next = self.pump_basic_draw_with_world_frame(actor, world_frame);
            if !matches!(next, Ok(true)) {
                self.snapshot = backup;
                return next.map(|_| Admission::NeedsGameplay);
            }
        }
        let version = self.next_version()?;
        self.snapshot["currentArgs"] = args.clone();
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn pump_basic_draw(&mut self, command_actor: &str) -> Result<bool, KernelError> {
        self.pump_basic_draw_with_world_frame(command_actor, None)
    }

    fn pump_basic_draw_with_world_frame(
        &mut self,
        command_actor: &str,
        world_frame: Option<&crate::resident_rule_choice::RuleCommandFrame<'_>>,
    ) -> Result<bool, KernelError> {
        // Action entry can consume an entire forced round and return to Draw.
        for _ in 0..5000 {
            if self.snapshot["phase"] != "draw" {
                return Ok(true);
            }
            let pending = &self.snapshot["pending"];
            if pending["resume"]["flow"] == "discard-command-order"
                || pending["resume"]["flow"] == "continuity-rule-choice"
            {
                return Ok(true);
            }
            let Some(chooser) = pending["chooserSeat"]
                .as_str()
                .filter(|seat| self.auto_declines(seat))
                .map(str::to_owned)
            else {
                return Ok(true);
            };
            let option = match pending["kind"].as_str() {
                Some("discard") => "none",
                Some("buy") => "decline",
                _ => return Ok(false),
            };
            let args = json!({"decisionId":pending["decisionId"],"optionIds":[option]});
            if !matches!(
                self.resolve_basic_draw(&chooser, &args, Some(command_actor), world_frame)?,
                DrawStep::Applied
            ) {
                return Ok(false);
            }
        }
        Ok(false)
    }

    pub(crate) fn apply_preference_in_draw(&mut self, actor: &str) -> Result<bool, KernelError> {
        if self.draw_cursor().is_none() {
            return Ok(false);
        }
        let pending = &self.snapshot["pending"];
        let (Some(chooser), Some(sequence)) = (
            pending["chooserSeat"].as_str(),
            self.snapshot["sequence"].as_u64(),
        ) else {
            return Ok(false);
        };
        if self.auto_declines(chooser) {
            return if chooser == actor {
                self.pump_basic_draw(actor)
            } else {
                Ok(false)
            };
        }
        let Some(serial) = self.snapshot["nextSerial"]
            .as_u64()
            .and_then(|serial| serial.checked_sub(1))
        else {
            return Ok(false);
        };
        let expected = if pending["kind"] == "discard" {
            self.basic_discard_prompt(chooser, sequence, serial, None)
        } else {
            self.snapshot["factions"].as_array().and_then(|seats| {
                let seat = seats.iter().find(|seat| seat["seatId"] == chooser)?;
                let available = seat["influenceRating"]
                    .as_i64()?
                    .checked_sub(seat["appliedInfluence"].as_i64()?)?
                    .checked_add(seat["temporaryInfluence"].as_i64().unwrap_or(0))?;
                (available >= BUY_COST
                    && !self.snapshot["deckOrder"][chooser].as_array()?.is_empty())
                .then_some(basic_draw_prompt(
                    chooser,
                    seat["displayName"].as_str()?,
                    sequence,
                    serial,
                    None,
                ))
            })
        };
        Ok(expected.as_ref() == Some(pending))
    }

    fn resolve_basic_draw(
        &mut self,
        actor: &str,
        args: &Value,
        automatic: Option<&str>,
        world_frame: Option<&crate::resident_rule_choice::RuleCommandFrame<'_>>,
    ) -> Result<DrawStep, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let Some(cursor) = self.draw_cursor().filter(|_| args.is_object()) else {
            return Ok(DrawStep::Unsupported);
        };
        let pending = &self.snapshot["pending"];
        if pending["chooserSeat"] != actor {
            return Ok(DrawStep::Rejected("illegal", "It is not your decision."));
        }
        if args["decisionId"] != pending["decisionId"] {
            return Ok(DrawStep::Rejected(
                "stale-version",
                "That decision is no longer current.",
            ));
        }
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(DrawStep::Unsupported),
        };
        let [answer] = answers else {
            return Ok(DrawStep::Rejected(
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .expect("validated sequence");
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .expect("validated serial");
        let seats = self.snapshot["factions"]
            .as_array()
            .expect("validated factions");
        let index = seats
            .iter()
            .position(|seat| seat["seatId"] == actor)
            .expect("validated actor");
        let seat = &seats[index];
        let name = seat["displayName"]
            .as_str()
            .expect("validated display name");
        let ordering = self.snapshot["deckOrder"][actor]
            .as_array()
            .expect("validated deck");
        let discarding = pending["kind"] == "discard";
        let Some(expected) = (if discarding {
            self.basic_discard_prompt(actor, sequence, serial - 1, None)
        } else {
            Some(basic_draw_prompt(actor, name, sequence, serial - 1, None))
        }) else {
            return Ok(DrawStep::Unsupported);
        };
        let (Some(rating), Some(applied)) = (
            seat["influenceRating"].as_i64(),
            seat["appliedInfluence"].as_i64(),
        ) else {
            return Ok(DrawStep::Unsupported);
        };
        let Some(spendable) = rating.checked_sub(applied).and_then(|ordinary| {
            ordinary.checked_add(seat["temporaryInfluence"].as_i64().unwrap_or(0))
        }) else {
            return Ok(DrawStep::Unsupported);
        };
        if *pending != expected || (!discarding && (spendable < BUY_COST || ordering.is_empty())) {
            return Ok(DrawStep::Unsupported);
        }
        if !expected["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|option| &option["id"] == answer))
        {
            return Ok(DrawStep::Rejected(
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let answer = answer.as_str().expect("validated option");
        if answer.starts_with("surrender:") {
            return Ok(DrawStep::Unsupported);
        }
        self.next_version()?;
        let sequence = if automatic.is_some() {
            self.next_event_sequence()?
        } else {
            sequence
        };
        if let Some(id) = answer.strip_prefix("discard:") {
            let Some(prompt) = self.basic_discard_prompt(actor, sequence, serial, Some(id)) else {
                return Ok(DrawStep::Unsupported);
            };
            check_serial(serial)?;
            let card = &mut self.snapshot["instances"][id];
            card["zone"] = "discard".into();
            card["faceDown"] = false.into();
            card["discardedFromPlay"] = false.into();
            self.snapshot["discardOrder"][actor]
                .as_array_mut()
                .expect("validated discard pile")
                .insert(0, id.into());
            self.write_draw_prompt(cursor, serial, prompt);
        } else {
            let drawing = answer != "decline";
            let buying = answer == "buy";
            let Some(draw_serial) = serial.checked_add(u64::from(buying)) else {
                return Err(KernelError::InvalidSnapshot("nextSerial"));
            };
            let draw = if drawing {
                let Some(draw) = DeckDraw::prepare(ordering) else {
                    return Ok(DrawStep::Unsupported);
                };
                Some(draw)
            } else {
                None
            };
            let prompt_serial = draw_serial + if drawing { ordering.len() as u64 } else { 0 };
            check_serial(prompt_serial)?;
            let (next, prompt) = if drawing
                && ordering.len() > 1
                && spendable >= BUY_COST * if buying { 2 } else { 1 }
            {
                (
                    cursor,
                    Some(basic_draw_prompt(
                        actor,
                        name,
                        sequence,
                        prompt_serial,
                        None,
                    )),
                )
            } else {
                let next = cursor + 1;
                let prompt = if let Some(next_actor) = self.snapshot["initiative"][next].as_str() {
                    let Some(prompt) =
                        self.basic_discard_prompt(next_actor, sequence, prompt_serial, None)
                    else {
                        return Ok(DrawStep::Unsupported);
                    };
                    Some(prompt)
                } else {
                    None
                };
                (next, prompt)
            };
            // A later phase may need an unported card effect. Stage only this
            // phase boundary so the draw and any payment can be rolled back.
            let previous = prompt.is_none().then(|| self.snapshot.clone());
            if buying {
                let Some((ordinary, temporary)) =
                    plan_basic_spend(&self.snapshot["factions"][index], BUY_COST)
                else {
                    return Ok(DrawStep::Unsupported);
                };
                let applied = applied + ordinary;
                self.snapshot["factions"][index]["appliedInfluence"] = applied.into();
                let application =
                    &mut self.snapshot["factions"][index]["continuityApplication"]["applied"];
                *application = (application
                    .as_i64()
                    .expect("validated continuity application")
                    + BUY_COST)
                    .into();
                consume_scheduled_temporary(
                    &mut self.snapshot["factions"][index],
                    temporary,
                    false,
                )?;
                self.append_draw_record(
                    "paymentReceipts",
                    buy_payment(actor, sequence, serial, turn, ordinary, temporary),
                );
            }
            if let Some(command_actor) = automatic {
                let visibility = if discarding { "chooser" } else { "public" };
                self.append_automatic_choice(command_actor, actor, visibility, sequence);
            }
            if let Some(draw) = draw {
                self.draw_basic_card(actor, sequence, draw_serial, buying, turn, draw);
            }
            if let Some(prompt) = prompt {
                self.write_draw_prompt(next, prompt_serial, prompt);
            } else {
                if self.has_world_obligation_due() {
                    self.snapshot["cursor"] = next.into();
                }
                let event_start = self.snapshot["events"]
                    .as_array()
                    .expect("validated events")
                    .len();
                let draw_applications = automatic.map(|_| self.draw_ready_applications());
                match self.begin_next_basic_turn(
                    automatic.unwrap_or(actor),
                    sequence,
                    prompt_serial,
                    world_frame,
                ) {
                    Ok(true) => {
                        if let Some(previous) = draw_applications {
                            self.restore_draw_ready_applications(previous);
                        }
                        if let Some(command_actor) = automatic {
                            self.attribute_basic_pump_events(command_actor, event_start);
                        }
                    }
                    result => {
                        self.snapshot = previous.expect("staged round transition");
                        return result.map(|_| DrawStep::Unsupported);
                    }
                }
            }
        }
        Ok(DrawStep::Applied)
    }

    // Ready reached inside the pump retains the previous turn's application
    // totals until the next command reconciles the table.
    fn draw_ready_applications(&self) -> Vec<Value> {
        self.snapshot["factions"]
            .as_array()
            .expect("validated factions")
            .iter()
            .map(|seat| seat["continuityApplication"].clone())
            .collect()
    }

    pub(crate) fn restore_draw_ready_applications(&mut self, previous: Vec<Value>) {
        for (seat, application) in self.snapshot["factions"]
            .as_array_mut()
            .expect("validated factions")
            .iter_mut()
            .zip(previous)
        {
            seat["continuityApplication"] = application;
        }
    }

    pub(crate) fn reconcile_draw_ready_applications(&mut self) -> Option<Vec<Value>> {
        let turn = self.snapshot["turn"].as_u64()?.checked_sub(1)?;
        if turn == 0
            || self.snapshot["status"] != "playing"
            || !matches!(
                self.snapshot["phase"].as_str(),
                Some("action" | "conflict" | "ready")
            )
            || self.snapshot["readyRounds"] != turn
            || self.validate_event_turn_rules(turn + 1).is_none()
        {
            return None;
        }
        let seats = self.snapshot["factions"].as_array()?;
        if !seats.iter().any(|seat| {
            seat["seatId"]
                .as_str()
                .is_some_and(|id| self.auto_declines(id))
        }) || !seats.iter().all(|seat| {
            let application = &seat["continuityApplication"];
            seat["appliedInfluence"] == 0
                && application["turn"] == turn
                && application["applied"].as_u64().is_some()
                && application
                    .as_object()
                    .is_some_and(|fields| fields.len() == 2)
        }) {
            return None;
        }
        let previous = self.draw_ready_applications();
        for seat in self.snapshot["factions"]
            .as_array_mut()
            .expect("validated factions")
        {
            seat["continuityApplication"] = json!({"turn":turn + 1,"applied":0});
        }
        Some(previous)
    }

    fn draw_basic_card(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
        bought: bool,
        turn: u64,
        draw: DeckDraw,
    ) {
        let DeckDraw { top, remaining } = draw;
        for (position, id) in remaining.iter().enumerate() {
            self.snapshot["instances"][id]["secretKey"] =
                format!("deck-{actor}-{position}-{}", serial + position as u64 + 1).into();
        }
        self.snapshot["deckOrder"][actor] =
            Value::Array(remaining.into_iter().map(Value::String).collect());
        let card = &mut self.snapshot["instances"][&top];
        card["zone"] = "hand".into();
        card["secretKey"] = format!("hand-{top}-{serial}").into();
        self.append_draw_record(
            "drawHistory",
            draw_record(
                actor,
                &top,
                sequence,
                if bought { "purchase" } else { "free" },
                turn,
            ),
        );
        self.note_retired_gambler_draw(actor, &top);
    }

    fn append_draw_record(&mut self, field: &str, record: Value) {
        if self.snapshot[field].is_null() {
            self.snapshot[field] = json!([]);
        }
        self.snapshot[field]
            .as_array_mut()
            .expect("validated draw history")
            .push(record);
    }
}

fn draw_record(actor: &str, id: &str, sequence: u64, kind: &str, turn: u64) -> Value {
    let mut record = Map::new();
    record.insert("kind".into(), kind.into());
    if kind == "purchase" {
        record.insert("influencePaid".into(), BUY_COST.into());
    }
    record.extend([
        ("seatId".into(), actor.into()),
        ("instanceId".into(), id.into()),
        ("generation".into(), 1.into()),
        ("turn".into(), turn.into()),
        ("phase".into(), "draw".into()),
        ("sequence".into(), sequence.into()),
        ("pile".into(), "deck".into()),
    ]);
    Value::Object(record)
}

fn buy_payment(
    actor: &str,
    sequence: u64,
    serial: u64,
    turn: u64,
    ordinary: i64,
    temporary: i64,
) -> Value {
    json!({
        "id":format!("payment-{serial}"),"actor":actor,"payer":actor,"amount":BUY_COST,
        "ordinary":ordinary,"temporary":temporary,"restricted":[],"turn":turn,"sequence":sequence,"refunded":false,
    })
}

fn check_serial(serial: u64) -> Result<(), KernelError> {
    if serial >= MAX_SAFE_INTEGER {
        return Err(KernelError::InvalidSnapshot("nextSerial"));
    }
    Ok(())
}
