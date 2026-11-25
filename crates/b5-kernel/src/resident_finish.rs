use crate::resident_corporation_payment::PaymentCommandFrame;
use crate::{Admission, CommandHeader, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub(crate) const AUTOMATIC_CHOICE: &str = "A determined choice was resolved automatically.";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResidentCommand {
    #[serde(flatten)]
    pub header: CommandHeader,
    pub match_id: String,
    pub kind: String,
    #[serde(default)]
    pub args: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishedMatchView<'a> {
    pub version: u64,
    pub status: &'static str,
    pub phase: &'static str,
    pub winners: Vec<PublicWinner<'a>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicWinner<'a> {
    seat_id: &'a str,
    method: &'a str,
}

impl ResidentMatch {
    pub(crate) fn gameplay_gate(&self, command_id: &str, gate: &'static str) -> Admission {
        if std::env::var_os("B5_KERNEL_PARITY_DIAGNOSTICS").is_some() {
            eprintln!("b5-kernel needs-gameplay at {gate} for command {command_id:?}");
        }
        Admission::NeedsGameplay
    }

    pub(crate) fn trace_gameplay_gate(&self, gate: &'static str) {
        if std::env::var_os("B5_KERNEL_PARITY_DIAGNOSTICS").is_some() {
            eprintln!("b5-kernel needs-gameplay at {gate}");
        }
    }

    /// Apply commands covered by the resident implementation. Fresh commands
    /// outside this slice leave all match data unchanged.
    pub fn apply(
        &mut self,
        actor: &str,
        command: &ResidentCommand,
    ) -> Result<Admission, KernelError> {
        if self.snapshot["matchId"] != command.match_id.as_str() {
            return Err(KernelError::WrongMatch);
        }
        let admission = self.admit(&command.header)?;
        if admission != Admission::NeedsGameplay {
            return Ok(admission);
        }
        match command.kind.as_str() {
            "finishGame" => self.finish_game(actor, &command.header.command_id),
            "acknowledge" => {
                self.acknowledge_setup(actor, &command.header.command_id, &command.args)
            }
            "submitDeck" => self.submit_deck(actor, &command.header.command_id, &command.args),
            "selectOpening" => {
                self.select_opening(actor, &command.header.command_id, &command.args)
            }
            _ => self.apply_choice_command(actor, command),
        }
    }

    pub(crate) fn apply_choice_command(
        &mut self,
        actor: &str,
        command: &ResidentCommand,
    ) -> Result<Admission, KernelError> {
        let owns_discard_execution =
            self.discard_execution.is_none() && self.may_order_basic_discards();
        if owns_discard_execution {
            self.discard_execution = Some(crate::resident_discard_order::DiscardExecution::new(
                json!({
                    "checkpoint":self.snapshot,"actor":actor,
                    "command":{"matchId":command.match_id,"commandId":command.header.command_id,
                        "expectedVersion":command.header.expected_version,"kind":command.kind,"args":command.args},
                    "answers":[],
                }),
            ));
        }
        let previous = self.reconcile_draw_ready_applications();
        let result = match command.kind.as_str() {
            "setPreference" => {
                self.set_preference(actor, &command.header.command_id, &command.args)
            }
            "submitChoice"
                if self.snapshot["pending"]["resume"]["flow"] == "continuity-rule-choice" =>
            {
                self.resume_basic_rule_choice(actor, &command.header.command_id, &command.args)
            }
            "submitChoice"
                if self.snapshot["pending"]["resume"]["flow"] == "corporation-refusal" =>
            {
                self.resume_basic_corporation_refusal(
                    actor,
                    &command.header.command_id,
                    &command.args,
                )
            }
            _ => self.apply_ordinary_choice(actor, command),
        };
        if owns_discard_execution {
            self.discard_execution = None;
        }
        if !matches!(&result, Ok(Admission::Recorded {result}) if result["ok"] == true) {
            if let Some(previous) = previous {
                self.restore_draw_ready_applications(previous);
            }
        }
        result
    }

    fn apply_ordinary_choice(
        &mut self,
        actor: &str,
        command: &ResidentCommand,
    ) -> Result<Admission, KernelError> {
        let world_draw = command.kind == "submitChoice"
            && self.snapshot["phase"] == "draw"
            && self.has_world_obligation_due();
        let world_play = matches!(command.kind.as_str(), "playEvent" | "submitChoice")
            && self.snapshot["phase"] == "action"
            && self.has_world_event_in_hand(actor);
        let state = (world_draw || world_play || (corporate_root_kind(&command.kind)
            && (self.basic_active_corporation(actor) || self.basic_has_corporate_obligation(actor)
                || self.basic_actor_has_credit_chip(actor))))
            .then(|| (self.snapshot.clone(), json!({
                "matchId":command.match_id,"commandId":command.header.command_id,
                "expectedVersion":command.header.expected_version,"kind":command.kind,"args":command.args,
            })));
        let frame = state
            .as_ref()
            .map(|(checkpoint, command)| PaymentCommandFrame {
                checkpoint,
                actor,
                command,
                answers: &[],
            });
        self.dispatch_choice(
            actor,
            &command.header.command_id,
            &command.kind,
            &command.args,
            frame.as_ref(),
        )
    }

    pub(crate) fn replay_corporate_root(
        &mut self,
        receipt_id: &str,
        frame: &PaymentCommandFrame<'_>,
    ) -> Result<Admission, KernelError> {
        let Some(kind) = frame.command["kind"]
            .as_str()
            .filter(|kind| corporate_root_kind(kind))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        self.dispatch_choice(
            frame.actor,
            receipt_id,
            kind,
            &frame.command["args"],
            Some(frame),
        )
    }

    fn dispatch_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        kind: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        if kind == "submitChoice" {
            self.submit_resident_choice(actor, command_id, args, payment_frame)
        } else {
            self.apply_named_choice(actor, command_id, kind, args, payment_frame)
        }
    }

    pub(crate) fn submit_resident_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        match self.snapshot["pending"]["resume"]["flow"].as_str() {
            Some("war-target") if self.snapshot["phase"] == "action" => {
                self.submit_basic_sheridan_conflict(actor, command_id, args)
            }
            Some(
                "declare"
                | "war-target"
                | "any-in-play-conflict-target"
                | "faction-conflict-target",
            ) => self.submit_declaration(actor, command_id, args),
            Some("council-vote-order" | "vote") if self.snapshot["phase"] == "resolution" => {
                self.submit_resolution_vote(actor, command_id, args)
            }
            Some(
                "action"
                | "vote"
                | "card-play-negation"
                | "response"
                | "target"
                | "event-mark-cost"
                | "signed-delta"
                | "participation-ability"
                | "build-pick"
                | "attach-contingency"
                | "sponsor-pick"
                | "repair-amount"
                | "isa-ambassador-repair",
            ) => self.submit_basic_action(actor, command_id, args, payment_frame),
            Some("immediate-declaration-source") => {
                self.submit_basic_sheridan_conflict(actor, command_id, args)
            }
            Some("attach-enhancement") => {
                self.submit_basic_attachment_host(actor, command_id, args)
            }
            Some("aftermath") => self.submit_basic_aftermath(actor, command_id, args),
            Some("aftermath-resolution") => {
                self.submit_conflict_reversal_payer(actor, command_id, args)
            }
            Some("return-conflict-hand") => self.submit_conflict_return(actor, command_id, args),
            Some("babylon4-offer" | "babylon4-remove" | "babylon4-add" | "babylon4-hand") => {
                self.submit_babylon_four_choice(actor, command_id, args)
            }
            Some("discard" | "buy") => {
                self.submit_basic_draw(actor, command_id, args, payment_frame)
            }
            Some("discard-command-order") => {
                self.submit_basic_discard_order(actor, command_id, args)
            }
            Some("sustain") => self.submit_basic_sustain(actor, command_id, args),
            Some("flagship-transfer") => {
                self.submit_basic_flagship_transfer(actor, command_id, args)
            }
            Some("fleet-mode") => self.submit_fleet_mode(actor, command_id, args),
            Some("ability-target") => self.submit_ability_target(actor, command_id, args),
            Some(
                "tualakh-ability"
                | "enhancement-highest-ability"
                | "sponsorship-race"
                | "exposed-attack",
            ) => self.submit_entry_choice(actor, command_id, args),
            _ => self.submit_crusade_choice(actor, command_id, args),
        }
    }

    fn apply_named_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        kind: &str,
        args: &Value,
        payment_frame: Option<&PaymentCommandFrame<'_>>,
    ) -> Result<Admission, KernelError> {
        let pending = &self.snapshot["pending"];
        let alternate_participation = kind == "participate"
            && self.snapshot["conflicts"]
                .as_array()
                .is_some_and(|conflicts| {
                    conflicts.iter().any(|conflict| {
                        conflict["id"] == args["conflictId"]
                            && conflict["status"] == "initiated"
                            && conflict["alternateOppositionAbilities"] == json!(["intrigue"])
                    })
                });
        if self.snapshot["status"] != "playing"
            || !args.is_object()
            || (!alternate_participation
                && (!args["sourceAbility"].is_null() || !args["asAbility"].is_null()))
            || !pending["decisionId"].is_string()
        {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(option) = named_option(kind, args) else {
            return Ok(Admission::NeedsGameplay);
        };
        let mut choice = json!({"decisionId":pending["decisionId"],"optionIds":[option]});
        if alternate_participation {
            for key in ["sourceAbility", "asAbility"] {
                if let Some(value) = args.get(key) {
                    choice[key] = value.clone();
                }
            }
        }
        let admission = self.submit_resident_choice(actor, command_id, &choice, payment_frame)?;
        if matches!(&admission, Admission::Recorded { result } if result["ok"] == true)
            && self.snapshot["pending"]["resume"]["flow"] != "corporation-refusal"
        {
            self.snapshot["currentArgs"] = args.clone();
        }
        Ok(admission)
    }

    /// Public terminal metadata only. The migration does not expose private
    /// receipts, pending choices or an incomplete substitute for a seat view.
    pub fn finished_view(&self) -> Result<Option<FinishedMatchView<'_>>, KernelError> {
        if self.snapshot["status"] != "finished" || self.snapshot["phase"] != "finished" {
            return Ok(None);
        }
        let winners = self.snapshot["winners"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("winners"))?
            .iter()
            .map(|winner| {
                Ok(PublicWinner {
                    seat_id: winner["seatId"]
                        .as_str()
                        .ok_or(KernelError::InvalidSnapshot("winners.seatId"))?,
                    method: winner["method"]
                        .as_str()
                        .ok_or(KernelError::InvalidSnapshot("winners.method"))?,
                })
            })
            .collect::<Result<Vec<_>, KernelError>>()?;
        Ok(Some(FinishedMatchView {
            version: self.version,
            status: "finished",
            phase: "finished",
            winners,
        }))
    }

    fn finish_game(&mut self, actor: &str, command_id: &str) -> Result<Admission, KernelError> {
        let status = self.snapshot["status"]
            .as_str()
            .filter(|s| matches!(*s, "setup" | "playing" | "finished"))
            .ok_or(KernelError::InvalidSnapshot("status"))?;
        let seats = self.snapshot["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        for seat in seats {
            if !seat["seatId"].is_string()
                || seat
                    .get("displayName")
                    .is_some_and(|n| !n.is_null() && !n.is_string())
                || seat.get("eliminated").is_some_and(|n| !n.is_boolean())
                || seat
                    .get("forfeitCause")
                    .is_some_and(|n| !n.is_null() && !n.is_string())
            {
                return Err(KernelError::InvalidSnapshot("factions"));
            }
        }
        let Some(index) = seats.iter().position(|seat| seat["seatId"] == actor) else {
            let result = json!({
                "ok": false, "commandId": command_id, "version": self.version,
                "error": {"code": "auth", "message": "You are not seated."}, "events": [],
            });
            self.clear_reaction_quotes();
            return Ok(self.record_receipt(command_id, result));
        };

        // The remaining monitored hooks need their own parity slice.
        if !self.snapshot["monitoredDeals"].is_null() || !self.snapshot["monitoredPsi"].is_null() {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(event_updates) = self.plan_event_finalization()? else {
            return Ok(Admission::NeedsGameplay);
        };
        let version = self.next_version()?;
        if !self.snapshot["events"].is_array() {
            return Err(KernelError::InvalidSnapshot("events"));
        }
        if status != "finished" {
            let sequence = self.next_event_sequence()?;
            let mut remaining = seats.iter().enumerate().filter(|(i, seat)| {
                *i != index
                    && seat["eliminated"] != true
                    && seat["forfeitCause"].as_str().is_none_or(str::is_empty)
            });
            let winners = match (remaining.next(), remaining.next()) {
                (Some((_, seat)), None) => json!([{"seatId":seat["seatId"],"method":"concession"}]),
                _ => json!([]),
            };
            let name = seats[index]["displayName"].as_str().unwrap_or(actor);
            let message = format!("{name} conceded the game. This counts as a loss.");

            self.snapshot["status"] = "finished".into();
            self.snapshot["phase"] = "finished".into();
            self.snapshot["pending"] = Value::Null;
            self.snapshot["factions"][index]["eliminated"] = true.into();
            self.snapshot["factions"][index]["forfeitCause"] = "concession".into();
            self.snapshot["winners"] = winners;
            self.append_public_event(actor, message, sequence);
        }
        self.apply_event_finalization(event_updates)?;
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn next_version(&self) -> Result<u64, KernelError> {
        self.version
            .checked_add(1)
            .filter(|&version| version <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("version"))
    }

    pub(crate) fn next_event_sequence(&self) -> Result<u64, KernelError> {
        self.snapshot["sequence"]
            .as_u64()
            .and_then(|sequence| sequence.checked_add(1))
            .filter(|&sequence| sequence <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("sequence"))
    }

    pub(crate) fn append_public_event(&mut self, actor: &str, message: String, sequence: u64) {
        let mut event = json!({
            "sequence": sequence, "type": "public", "summary": message, "data": {"visibility":"public"},
        });
        if self.snapshot["activeSeat"] == actor {
            event["data"]["commandActorSeatId"] = actor.into();
        }
        self.snapshot["sequence"] = sequence.into();
        self.snapshot["events"]
            .as_array_mut()
            .expect("events were validated")
            .push(event);
    }

    pub(crate) fn auto_declines(&self, seat: &str) -> bool {
        self.snapshot["preferences"][seat]["autoDeclineOptional"] == true
    }

    pub(crate) fn attribute_basic_pump_events(&mut self, actor: &str, start: usize) {
        let events = self.snapshot["events"]
            .as_array_mut()
            .expect("validated events");
        for event in &mut events[start..] {
            if event["data"]["visibility"] == "public" {
                let data = event["data"].as_object_mut().expect("validated event data");
                if !data.contains_key("commandActorSeatId") {
                    data.shift_insert(1, "commandActorSeatId".into(), actor.into());
                }
            }
        }
    }

    pub(crate) fn append_automatic_choice(
        &mut self,
        actor: &str,
        chooser: &str,
        visibility: &str,
        sequence: u64,
    ) {
        let mut event = json!({"sequence":sequence,"type":visibility,
            "summary":AUTOMATIC_CHOICE,"seatId":chooser,"data":{"visibility":visibility}});
        if visibility == "public" {
            event["data"]["commandActorSeatId"] = actor.into();
        }
        self.snapshot["sequence"] = sequence.into();
        self.snapshot["events"]
            .as_array_mut()
            .expect("validated events")
            .push(event);
    }

    pub(crate) fn complete_success(&mut self, command_id: &str, version: u64) -> Admission {
        self.version = version;
        self.snapshot["version"] = version.into();
        self.clear_reaction_quotes();
        let events = self.snapshot["events"]
            .as_array()
            .expect("events were validated");
        let result = json!({
            "ok": true, "commandId": command_id, "version": version,
            "events": &events[events.len().saturating_sub(8)..],
        });
        self.record_receipt(command_id, result)
    }

    pub(crate) fn clear_reaction_quotes(&mut self) {
        for seat in self.snapshot["factions"]
            .as_array_mut()
            .expect("factions were validated")
        {
            seat.as_object_mut()
                .expect("seat ID was validated")
                .shift_remove("reactionBudgetQuote");
        }
    }

    pub(crate) fn record_receipt(&mut self, command_id: &str, result: Value) -> Admission {
        self.snapshot["receipts"][command_id] = result.clone();
        Admission::Recorded { result }
    }
}

pub(crate) fn corporate_root_kind(kind: &str) -> bool {
    matches!(
        kind,
        "submitChoice" | "build" | "sponsor" | "promote" | "playEvent" | "repair"
    )
}

fn named_option(kind: &str, args: &Value) -> Option<String> {
    let field = |key| match args.get(key) {
        None => Some("undefined"),
        Some(Value::Null) => Some("null"),
        Some(Value::String(value)) => Some(value.as_str()),
        _ => None,
    };
    let option = match kind {
        "pass" | "build" => kind.into(),
        "declineConflict" => "decline".into(),
        "sponsor" | "playEvent" | "placeContingency" | "promote" | "heal" | "repair" | "bid" => {
            let prefix = match kind {
                "playEvent" => "play",
                "placeContingency" => "place",
                _ => kind,
            };
            format!("{prefix}:{}", field("instanceId")?)
        }
        "lead" => format!("lead:{}:{}", field("characterId")?, field("fleetId")?),
        "participate" => format!(
            "{}:{}:{}",
            field("role")?,
            field("instanceId")?,
            field("conflictId")?
        ),
        "attack" => format!(
            "attack:{}:{}:{}",
            field("attackerId")?,
            field("targetId")?,
            field("conflictId")?
        ),
        _ => return None,
    };
    Some(option)
}
