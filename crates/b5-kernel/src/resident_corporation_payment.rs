use crate::KernelError;
use crate::resident_rule_choice::RuleAnswer;
pub(crate) use crate::resident_rule_choice::{
    RuleCommandFrame as PaymentCommandFrame, RuleOption, RulePrompt as PaymentPrompt,
    RuleSource as CorporationSource, suspend_rule_choice as suspend_corporation_payment,
};
use serde_json::{Value, json};

pub(crate) struct Payer<'a> {
    pub(crate) id: &'a str,
    pub(crate) name: &'a str,
    pub(crate) available: u64,
}

pub(crate) struct CorporateDebt<'a> {
    pub(crate) id: &'a str,
    pub(crate) borrower: &'a str,
    pub(crate) source: CorporationSource<'a>,
    pub(crate) amount: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Reimbursement<'a> {
    Settle(&'a str),
    Create(CorporationSource<'a>),
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Contribution<'a> {
    pub(crate) payer: &'a str,
    pub(crate) amount: u64,
    pub(crate) reimbursement: Option<Reimbursement<'a>>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PaymentInterruption<'a> {
    Prompt(PaymentPrompt<'a>),
    Refused(CorporationSource<'a>),
    Insufficient,
    InvalidTrace,
}

struct PaymentChoices<'a> {
    remaining: &'a [RuleAnswer],
}

impl<'a> PaymentChoices<'a> {
    fn choose<'source>(
        &mut self,
        source: CorporationSource<'source>,
        chooser: &'source str,
        kind: &'static str,
        key: Value,
        options: Vec<RuleOption>,
    ) -> Result<&'a str, PaymentInterruption<'source>> {
        let Value::Array(key_parts) = key else {
            return Err(PaymentInterruption::InvalidTrace);
        };
        let prompt = PaymentPrompt::new(source, chooser, kind, key_parts, options, false);
        let Some((answer, remaining)) = self.remaining.split_first() else {
            return Err(PaymentInterruption::Prompt(prompt));
        };
        if !prompt.accepts(answer) {
            return Err(PaymentInterruption::InvalidTrace);
        }
        self.remaining = remaining;
        Ok(&answer.option_id)
    }

    fn refusal<'source>(
        &self,
        reason: PaymentInterruption<'source>,
    ) -> PaymentInterruption<'source> {
        if self.remaining.is_empty() {
            reason
        } else {
            PaymentInterruption::InvalidTrace
        }
    }
}

pub(crate) fn plan_corporation_payment<'a>(
    actor: &'a Payer<'a>,
    others: &'a [Payer<'a>],
    debts_owed_to_actor: &'a [CorporateDebt<'a>],
    source: Option<CorporationSource<'a>>,
    amount: u64,
    application: usize,
    answers: &[RuleAnswer],
) -> Result<Vec<Contribution<'a>>, PaymentInterruption<'a>> {
    if amount == 0 && answers.is_empty() {
        return Ok(Vec::new());
    }
    let mut choices = PaymentChoices { remaining: answers };
    let mut contributions = Vec::new();
    let mut remaining = amount;
    let mut capacities: Vec<_> = others.iter().map(|payer| payer.available).collect();
    for debt in debts_owed_to_actor {
        if debt.amount == 0 || debt.amount > remaining {
            continue;
        }
        let Some(index) = others
            .iter()
            .position(|payer| payer.id == debt.borrower && payer.id != actor.id)
        else {
            continue;
        };
        if capacities[index] < debt.amount {
            continue;
        }
        let accept = choices.choose(
            debt.source,
            actor.id,
            "corporation-require",
            json!([debt.id, application, remaining]),
            vec![
                RuleOption::new("later", "Keep the future reimbursement requirement"),
                RuleOption::new(
                    "require",
                    format!(
                        "Require the agreed {} influence for this action",
                        debt.amount
                    ),
                ),
            ],
        )?;
        if accept == "require" {
            capacities[index] -= debt.amount;
            remaining -= debt.amount;
            contributions.push(Contribution {
                payer: debt.borrower,
                amount: debt.amount,
                reimbursement: Some(Reimbursement::Settle(debt.id)),
            });
        }
    }
    if let Some(source) = source {
        let mut considered = Vec::new();
        for round in 0..=others.len() {
            if remaining == 0 {
                break;
            }
            let mut options = Vec::new();
            if actor.available >= remaining {
                options.push(RuleOption::new(
                    "self",
                    format!("Apply the remaining {remaining} influence yourself"),
                ));
            }
            for (payer, capacity) in others.iter().zip(&capacities) {
                if payer.id == actor.id || considered.contains(&payer.id) {
                    continue;
                }
                for amount in 1..=remaining.min(*capacity) {
                    let id = json!([payer.id, amount]).to_string();
                    let label = format!("Ask {} to apply {amount} influence", payer.name);
                    options.push(RuleOption::new(id, label));
                }
            }
            if options.is_empty() {
                return Err(choices.refusal(PaymentInterruption::Refused(source)));
            }
            let ask = choices.choose(
                source,
                actor.id,
                "corporation-request",
                json!([application, round, remaining, considered]),
                options,
            )?;
            if ask == "self" {
                break;
            }
            let (requested, amount): (String, u64) =
                serde_json::from_str(ask).map_err(|_| PaymentInterruption::InvalidTrace)?;
            let payer = others
                .iter()
                .find(|payer| payer.id == requested)
                .ok_or_else(|| PaymentInterruption::InvalidTrace)?;
            considered.push(payer.id);
            let willingness = choices.choose(
                source,
                payer.id,
                "corporation-willing",
                json!([application, round, actor.id, amount]),
                vec![
                    RuleOption::new("decline", "Decline to apply influence"),
                    RuleOption::new(
                        "gift",
                        format!("Apply {amount} influence without reimbursement"),
                    ),
                    RuleOption::new(
                        "require",
                        format!("Apply {amount} influence, requiring exact future reimbursement"),
                    ),
                ],
            )?;
            if willingness == "decline" {
                continue;
            }
            let reimbursement = if willingness == "require" {
                let consent = choices.choose(
                    source,
                    actor.id,
                    "corporation-permission",
                    json!([application, round, payer.id, amount]),
                    vec![
                        RuleOption::new("decline", "Decline that reimbursement requirement"),
                        RuleOption::new(
                            "accept",
                            format!("Accept the future {amount} influence requirement"),
                        ),
                    ],
                )?;
                if consent != "accept" {
                    continue;
                }
                Some(Reimbursement::Create(source))
            } else {
                None
            };
            remaining -= amount;
            contributions.push(Contribution {
                payer: payer.id,
                amount,
                reimbursement,
            });
        }
    }
    if actor.available < remaining {
        return Err(choices.refusal(source.map_or(
            PaymentInterruption::Insufficient,
            PaymentInterruption::Refused,
        )));
    }
    if !choices.remaining.is_empty() {
        return Err(PaymentInterruption::InvalidTrace);
    }
    if remaining > 0 {
        contributions.push(Contribution {
            payer: actor.id,
            amount: remaining,
            reimbursement: None,
        });
    }
    Ok(contributions)
}

pub(crate) struct ApplicationContext<'a> {
    pub(crate) actor: &'a str,
    pub(crate) turn: u64,
    pub(crate) sequence: u64,
    pub(crate) amount: u64,
    pub(crate) character: Option<(&'a str, u64, &'a str)>,
    pub(crate) event: Option<(&'a str, u64)>,
}

pub(crate) fn settle_corporation_payment(
    state: &mut Value,
    plan: &[Contribution<'_>],
    application: &ApplicationContext<'_>,
    mut serial: u64,
) -> Result<u64, crate::KernelError> {
    use crate::influence_payment::ordinary_payment_receipt;
    use crate::resident_basic_action::write_basic_application;
    use crate::{KernelError, MAX_SAFE_INTEGER};

    let invalid = || KernelError::InvalidSnapshot("corporate application");
    let sum = plan
        .iter()
        .try_fold(0u64, |sum, entry| sum.checked_add(entry.amount));
    if sum != Some(application.amount)
        || state["turn"] != application.turn
        || state["sequence"] != application.sequence
    {
        return Err(invalid());
    }
    if plan.is_empty() {
        return Ok(serial);
    }
    let mut factions = state["factions"].as_array().ok_or_else(invalid)?.clone();
    let mut receipts = state["paymentReceipts"]
        .as_array()
        .ok_or_else(invalid)?
        .clone();
    let mut debts = match state.get("corporateDebts") {
        None => None,
        Some(debts) => Some(debts.as_array().ok_or_else(invalid)?.clone()),
    };
    for contribution in plan {
        let payer = factions
            .iter_mut()
            .find(|seat| seat["seatId"] == contribution.payer && seat["eliminated"] == false)
            .ok_or_else(invalid)?;
        let applied = payer["appliedInfluence"].as_u64().ok_or_else(invalid)?;
        let rating = payer["influenceRating"].as_u64().ok_or_else(invalid)?;
        let next = applied
            .checked_add(contribution.amount)
            .filter(|next| *next <= rating);
        if contribution.amount == 0
            || next.is_none()
            || payer["temporaryInfluence"] != 0
            || payer["continuityApplication"]["turn"] != application.turn
            || !payer["continuityApplication"]["limit"].is_null()
            || payer["reactionBudgetQuote"]["active"] == true
            || payer["restrictedRestorations"]
                .as_array()
                .is_some_and(|entries| entries.iter().any(|entry| entry["remaining"] != 0))
        {
            return Err(invalid());
        }
        write_basic_application(payer, application.turn, next.ok_or_else(invalid)?.into())?;
        let mut receipt = ordinary_payment_receipt(
            application.actor,
            serial,
            application.sequence,
            application.turn,
            contribution.amount,
        );
        receipt["payer"] = contribution.payer.into();
        if let Some((character, generation, action_key)) = application.character {
            receipt["characterId"] = character.into();
            receipt["characterGeneration"] = generation.into();
            receipt["actionKey"] = action_key.into();
        }
        if let Some((event, generation)) = application.event {
            receipt["eventSourceId"] = event.into();
            receipt["eventSourceGeneration"] = generation.into();
        }
        serial = serial
            .checked_add(1)
            .filter(|serial| *serial <= MAX_SAFE_INTEGER)
            .ok_or_else(invalid)?;
        match &contribution.reimbursement {
            Some(Reimbursement::Settle(id)) => {
                let debt = debts
                    .as_mut()
                    .and_then(|debts| debts.iter_mut().find(|debt| debt["id"] == *id))
                    .ok_or_else(invalid)?;
                if debt["settled"] != false
                    || debt["borrower"] != contribution.payer
                    || debt["lender"] != application.actor
                    || debt["amount"] != contribution.amount
                    || debt["turn"]
                        .as_u64()
                        .is_none_or(|turn| turn >= application.turn)
                {
                    return Err(invalid());
                }
                debt["settled"] = true.into();
                debt["paymentId"] = receipt["id"].clone();
            }
            Some(Reimbursement::Create(source)) => {
                if contribution.payer == application.actor {
                    return Err(invalid());
                }
                debts.get_or_insert_with(Vec::new).push(json!({
                    "id":format!("corporation-debt-{serial}"), "borrower":application.actor,
                    "lender":contribution.payer,"amount":contribution.amount, "turn":application.turn,
                    "sourceId":source.id,"sourceGeneration":source.generation, "settled":false,
                }));
                serial = serial
                    .checked_add(1)
                    .filter(|serial| *serial <= MAX_SAFE_INTEGER)
                    .ok_or_else(invalid)?;
            }
            None => {}
        }
        receipts.push(receipt);
    }
    state["factions"] = factions.into();
    state["paymentReceipts"] = receipts.into();
    if let Some(debts) = debts {
        state["corporateDebts"] = debts.into();
    }
    Ok(serial)
}

pub(crate) struct CorporationPayers<'a> {
    pub(crate) source: Option<CorporationSource<'a>>,
    pub(crate) payer: Payer<'a>,
    pub(crate) others: Vec<Payer<'a>>,
    pub(crate) debts: Vec<CorporateDebt<'a>>,
}
impl crate::ResidentMatch {
    pub(crate) fn basic_corporation_name(&self, id: &str) -> Option<&str> {
        let card = self.snapshot["instances"].get(id)?;
        self.event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?["name"]
            .as_str()
    }

    pub(crate) fn basic_corporation_payers(&self, actor: &str) -> Option<CorporationPayers<'_>> {
        let instances = self.snapshot["instances"].as_object()?;
        let source = instances.iter().find_map(|(id, card)| {
            if card["controllerSeat"] != actor || card["zone"] != "support" {
                return None;
            }
            self.basic_sponsored_corporation(id, card)?;
            Some(CorporationSource {
                id,
                generation: card["entryGeneration"].as_u64()?,
            })
        });
        let mut own = None;
        let mut others = Vec::new();
        let turn = self.snapshot["turn"].as_u64()?;
        for seat in self.snapshot["factions"]
            .as_array()?
            .iter()
            .filter(|seat| seat["eliminated"] == false)
        {
            if seat["temporaryInfluence"] != 0
                || !seat["continuityApplication"]["limit"].is_null()
                || seat["reactionBudgetQuote"]["active"] == true
                || seat["restrictedRestorations"]
                    .as_array()
                    .is_some_and(|items| items.iter().any(|item| item["remaining"] != 0))
            {
                return None;
            }
            let payer = Payer {
                id: seat["seatId"].as_str()?,
                name: seat["displayName"].as_str()?,
                available: seat["influenceRating"]
                    .as_u64()?
                    .checked_sub(seat["appliedInfluence"].as_u64()?)?,
            };
            if payer.id == actor {
                own = Some(payer);
            } else {
                others.push(payer);
            }
        }
        let mut debts = Vec::new();
        for debt in self.snapshot["corporateDebts"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if debt["lender"] != actor || debt["settled"] != false || debt["turn"].as_u64()? >= turn
            {
                continue;
            }
            let id = debt["sourceId"].as_str()?;
            let card = instances.get(id)?;
            debts.push(CorporateDebt {
                id: debt["id"].as_str()?,
                borrower: debt["borrower"].as_str()?,
                source: CorporationSource {
                    id,
                    generation: card["entryGeneration"].as_u64()?,
                },
                amount: debt["amount"].as_u64()?,
            });
        }
        Some(CorporationPayers {
            source,
            payer: own?,
            others,
            debts,
        })
    }

    fn attribute_corporate_replay(&mut self, from: usize, actor: &str) {
        if let Some(events) = self.snapshot["events"].as_array_mut() {
            for event in events.iter_mut().skip(from) {
                if event["data"].get("commandActorSeatId").is_some() {
                    event["data"]["commandActorSeatId"] = actor.into();
                }
            }
        }
    }

    pub(crate) fn resume_basic_rule_choice(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<crate::Admission, crate::KernelError> {
        use crate::{Admission, resident_credit_chip::CREDIT_CHIP_UNAFFORDABLE};
        let pending = &self.snapshot["pending"];
        let saved = &self.snapshot["continuityRuleChoice"];
        if !matches!(
            saved["kind"].as_str(),
            Some(
                "corporation-request"
                    | "corporation-willing"
                    | "corporation-permission"
                    | "corporation-require"
                    | "credit-chip"
                    | "world-penalty"
                    | "world-race"
            )
        ) {
            return Ok(Admission::NeedsGameplay);
        }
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
        let choices = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(choices) => choices.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [selection] = choices else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !pending["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|option| option["id"] == *selection))
        {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let Some((key, selected)) = saved["key"].as_str().zip(selection.as_str()) else {
            return Ok(Admission::NeedsGameplay);
        };
        let is_credit_chip = saved["kind"] == "credit-chip";
        let is_world_penalty = saved["kind"] == "world-penalty";
        let Some((checkpoint, root_actor, command, mut answers)) = (|| {
            let checkpoint = saved.get("checkpoint")?.clone();
            let command = saved.get("command")?.clone();
            let actor = saved["actor"].as_str()?.to_owned();
            let version = checkpoint["version"].as_u64()?;
            let root_id = command["commandId"].as_str()?;
            let original = &self.snapshot["receipts"][root_id];
            if checkpoint["matchId"] != self.snapshot["matchId"]
                || checkpoint["phase"] != if is_world_penalty { "draw" } else { "action" }
                || (is_world_penalty && command["kind"] != "submitChoice")
                || checkpoint.get("continuityRuleChoice").is_some()
                || checkpoint["pending"]["chooserSeat"] != actor
                || command["expectedVersion"]
                    .as_u64()
                    .is_none_or(|expected| expected > version)
                || version >= self.version
                || command["matchId"] != checkpoint["matchId"]
                || !command["kind"]
                    .as_str()
                    .is_some_and(crate::resident_finish::corporate_root_kind)
                || original["ok"] != true
                || command["expectedVersion"]
                    .as_u64()
                    .and_then(|expected| expected.checked_add(1))
                    .is_none_or(|accepted| original["version"] != accepted)
            {
                return None;
            }
            let answers: Vec<RuleAnswer> = match saved.get("guardAnswers") {
                None => Vec::new(),
                Some(value) => serde_json::from_value(value.clone()).ok()?,
            };
            Some((checkpoint, actor, command, answers))
        })() else {
            return Ok(Admission::NeedsGameplay);
        };
        let answer = RuleAnswer {
            key: key.to_owned(),
            chooser: actor.to_owned(),
            option_id: selected.to_owned(),
        };
        let version = self.version;
        let original = self.snapshot.clone();
        let mut base = checkpoint.clone();
        base["version"] = version.into();
        base["receipts"] = original["receipts"].clone();

        self.snapshot = base.clone();
        let frame = PaymentCommandFrame {
            checkpoint: &checkpoint,
            actor: &root_actor,
            command: &command,
            answers: &answers,
        };
        let check = self.replay_corporate_root(command_id, &frame);
        let event_start = checkpoint["events"].as_array().map_or(0, Vec::len);
        let prior_actor = answers
            .last()
            .map_or(root_actor.as_str(), |answer| answer.chooser.as_str());
        if prior_actor != root_actor {
            self.attribute_corporate_replay(event_start, prior_actor);
        }
        self.snapshot["version"] = original["version"].clone();
        self.snapshot["receipts"] = original["receipts"].clone();
        let same_pause = matches!(&check, Ok(Admission::Recorded { result }) if result["ok"] == true)
            && self.snapshot == original;
        self.version = version;
        self.snapshot = original.clone();
        if !same_pause {
            return check.map(|_| Admission::NeedsGameplay);
        }

        self.snapshot = base;
        answers.push(answer);
        let frame = PaymentCommandFrame {
            checkpoint: &checkpoint,
            actor: &root_actor,
            command: &command,
            answers: &answers,
        };
        let result = self.replay_corporate_root(command_id, &frame);
        if !matches!(&result, Ok(Admission::Recorded { result }) if result["ok"] == true) {
            self.snapshot = original;
            self.version = version;
            if is_credit_chip
                && selected == "keep"
                && matches!(&result, Ok(Admission::Recorded { result }) if result["error"]["message"] == CREDIT_CHIP_UNAFFORDABLE)
            {
                return Ok(self.reject_command(command_id, "illegal", CREDIT_CHIP_UNAFFORDABLE));
            }
            return result.map(|_| Admission::NeedsGameplay);
        }
        if root_actor == actor {
            return result;
        }
        self.attribute_corporate_replay(event_start, actor);
        Ok(self.complete_success(command_id, self.version))
    }
}

pub(crate) fn suspend_corporation_refusal(
    state: &mut Value,
    frame: &PaymentCommandFrame<'_>,
    source: CorporationSource<'_>,
    source_name: &str,
    event: Option<&str>,
) -> Result<(), crate::KernelError> {
    let checkpoint = state.clone();
    let name = state["factions"]
        .as_array()
        .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == frame.actor))
        .and_then(|seat| seat["displayName"].as_str())
        .ok_or_else(|| crate::KernelError::InvalidSnapshot("corporate refusal seat"))?
        .to_owned();
    let refusal = PaymentPrompt {
        source,
        chooser: frame.actor,
        kind: "corporation-refusal",
        key: String::new(),
        private_choice: false,
        options: vec![
            RuleOption::new("abandon", "Abandon this attempted payment"),
            RuleOption::new("retry", "Propose the action's payment again"),
        ],
    };
    suspend_corporation_payment(state, frame, &refusal, source_name)?;
    let pending = &mut state["pending"];
    pending["prompt"] = "The proposed foreign application was declined.".into();
    pending["publicPrompt"] = format!("{name} is reconsidering an unfunded action.").into();
    let identity = pending["resume"]["questionSourceIdentity"].clone();
    pending["resume"] = json!({
        "flow":"corporation-refusal","actor":frame.actor,
        "checkpoint":checkpoint,"retryActor":frame.actor,"retryCommand":frame.command,
        "questionSourceId":source.id,"questionSourceIdentity":identity,
    });
    if let Some(event) = event {
        pending["resume"]["eventId"] = event.into();
    }
    state
        .as_object_mut()
        .ok_or_else(|| crate::KernelError::InvalidSnapshot("corporate refusal state"))?
        .shift_remove("continuityRuleChoice");
    Ok(())
}

impl crate::ResidentMatch {
    pub(crate) fn resume_basic_corporation_refusal(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<crate::Admission, crate::KernelError> {
        use crate::Admission;
        let pending = &self.snapshot["pending"];
        let resume = &pending["resume"];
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
        let choices = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(choices) => choices.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [selection] = choices else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        if !matches!(selection.as_str(), Some("abandon" | "retry")) {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        }
        let Some((mut checkpoint, command, sequence, serial, cursor)) = (|| {
            let checkpoint = resume.get("checkpoint")?;
            let command = resume.get("retryCommand")?;
            let serial = checkpoint["nextSerial"].as_u64()?;
            let sequence = checkpoint["sequence"].as_u64()?;
            let cursor = usize::try_from(checkpoint["cursor"].as_u64()?).ok()?;
            if resume["actor"] != actor
                || resume["retryActor"] != actor
                || !command["kind"]
                    .as_str()
                    .is_some_and(crate::resident_finish::corporate_root_kind)
                || command["matchId"] != checkpoint["matchId"]
                || checkpoint["matchId"] != self.snapshot["matchId"]
                || checkpoint["phase"] != "action"
                || checkpoint["pending"]["chooserSeat"] != actor
                || checkpoint["initiative"][cursor] != actor
                || checkpoint["turn"] != self.snapshot["turn"]
                || checkpoint["version"].as_u64()?.checked_add(1)? != self.version
                || self.snapshot["nextSerial"] != serial.checked_add(1)?
                || self.snapshot["sequence"] != sequence
                || checkpoint.get("continuityRuleChoice").is_some()
                || checkpoint.get("corporateDebts") != self.snapshot.get("corporateDebts")
            {
                return None;
            }
            Some((
                checkpoint.clone(),
                command.clone(),
                sequence,
                serial,
                cursor,
            ))
        })() else {
            return Ok(Admission::NeedsGameplay);
        };
        // The refusal leaves gameplay at its original checkpoint. Validate that replay anchor
        // before reusing it, ignoring only the prompt and the latest transport receipts.
        let mut equivalent = self.snapshot.clone();
        for field in ["version", "pending", "nextSerial", "receipts"] {
            equivalent[field] = checkpoint[field].clone();
        }
        if equivalent != checkpoint {
            return Ok(Admission::NeedsGameplay);
        }
        let old_version = self.version;
        checkpoint["version"] = old_version.into();
        checkpoint["receipts"] = self.snapshot["receipts"].clone();
        let original = std::mem::replace(&mut self.snapshot, checkpoint.clone());
        let result = if selection == "retry" {
            let frame = PaymentCommandFrame {
                checkpoint: &checkpoint,
                actor,
                command: &command,
                answers: &[],
            };
            self.replay_corporate_root(command_id, &frame)
        } else {
            let result = self.next_version();
            match (result, self.plan_basic_action(actor, None, None)) {
                (Ok(version), Some(prompt)) if !prompt.is_forced_pass() => {
                    self.write_basic_action_prompt(cursor, &prompt, sequence, serial);
                    Ok(self.complete_success(command_id, version))
                }
                (Err(error), _) => Err(error),
                _ => Ok(Admission::NeedsGameplay),
            }
        };
        if !matches!(&result, Ok(Admission::Recorded { result }) if result["ok"] == true) {
            self.snapshot = original;
            self.version = old_version;
        }
        result
    }
}

impl crate::ResidentMatch {
    pub(crate) fn basic_has_corporate_obligation(&self, actor: &str) -> bool {
        self.snapshot["phase"] == "action"
            && self.snapshot["corporateDebts"]
                .as_array()
                .is_some_and(|debts| {
                    debts.iter().any(|debt| {
                        debt["lender"] == actor
                            && debt["settled"] == false
                            && debt["turn"]
                                .as_u64()
                                .zip(self.snapshot["turn"].as_u64())
                                .is_some_and(|(created, current)| created < current)
                    })
                })
    }

    pub(crate) fn basic_payment_creates_corporate_debt(&self, serial: u64) -> bool {
        serial.checked_add(1).is_some_and(|serial| {
            let id = format!("corporation-debt-{serial}");
            self.snapshot["corporateDebts"]
                .as_array()
                .is_some_and(|debts| debts.iter().any(|debt| debt["id"] == id))
        })
    }

    pub(crate) fn basic_corporate_foreign_receipt(
        &self,
        actor: &str,
        payer: &str,
        receipt: &Value,
    ) -> bool {
        let Some((turn, sequence)) = receipt["turn"].as_u64().zip(receipt["sequence"].as_u64())
        else {
            return false;
        };
        self.snapshot["factions"]
            .as_array()
            .is_some_and(|seats| seats.iter().any(|seat| seat["seatId"] == payer))
            && (self.basic_corporation_sponsored_before(actor, turn, sequence)
                || self.snapshot["corporateDebts"]
                    .as_array()
                    .is_some_and(|debts| {
                        debts.iter().any(|debt| {
                            debt["settled"] == true
                                && debt["paymentId"] == receipt["id"]
                                && debt["borrower"] == payer
                                && debt["lender"] == actor
                                && debt["amount"] == receipt["amount"]
                        })
                    }))
    }

    pub(crate) fn basic_corporate_debt_history(&self, payments: &[Value]) -> Option<()> {
        let Some(debts) = self.snapshot.get("corporateDebts") else {
            return Some(());
        };
        let mut last = 0;
        let mut repaid = std::collections::HashSet::new();
        for debt in debts.as_array()? {
            let id = debt["id"].as_str()?;
            let serial = id.strip_prefix("corporation-debt-")?.parse::<u64>().ok()?;
            let borrower = debt["borrower"].as_str()?;
            let lender = debt["lender"].as_str()?;
            let turn = debt["turn"].as_u64()?;
            let amount = debt["amount"].as_u64()?;
            let source_id = debt["sourceId"].as_str()?;
            let source = self.snapshot["instances"].get(source_id)?;
            let proof = payments.iter().find(|payment| {
                payment["id"] == format!("payment-{}", serial.checked_sub(1).unwrap_or(0))
            })?;
            let sequence = proof["sequence"].as_u64()?;
            let repair = || {
                self.snapshot["sourceActions"]
                    .as_array()
                    .is_some_and(|actions| {
                        actions.iter().any(|action| {
                            action["key"] == "repair"
                                && action["turn"] == turn
                                && action["rotationSequence"]
                                    .as_u64()
                                    .is_some_and(|rotation| rotation > serial)
                                && self
                                    .validated_basic_repair(action)
                                    .is_some_and(|row| row.receipts.contains(&proof))
                        })
                    })
            };
            let replacement = || {
                self.named_replacement_entries().is_some_and(|entries| {
                    entries.iter().any(|entry| {
                        entry.actor == borrower
                            && entry.turn == turn
                            && entry.sequence.checked_sub(1) == Some(sequence)
                            && self.snapshot["nextSerial"]
                                .as_u64()
                                .and_then(|next| {
                                    self.named_replacement_receipts(entry, payments, next)
                                })
                                .is_some_and(|receipts| receipts.contains(&proof))
                    })
                })
            };
            if serial <= last
                || borrower == lender
                || amount == 0
                || proof["actor"] != borrower
                || proof["payer"] != lender
                || proof["turn"] != turn
                || proof["amount"] != amount
                || proof["refunded"] != false
                || !(proof["eventSourceId"].is_string()
                    || proof["actionKey"]
                        .as_str()
                        .and_then(|key| serde_json::from_str::<Value>(key).ok())
                        .is_some_and(|key| {
                            matches!(key[7].as_str(), Some("build" | "sponsor" | "promote"))
                                || key[7] == "effect"
                                    && self.snapshot["sourceActions"].as_array().is_some_and(
                                        |actions| {
                                            actions.iter().any(|action| {
                                                action["key"] == "activate:default"
                                                    && action["turn"] == turn
                                                    && action["sourceId"] == proof["characterId"]
                                            })
                                        },
                                    )
                        })
                    || repair()
                    || replacement())
                || source["controllerSeat"] != borrower
                || source["entryGeneration"] != debt["sourceGeneration"]
                || !source["sponsoredAtTurn"]
                    .as_u64()
                    .is_some_and(|created| created <= turn)
                || self
                    .basic_sponsored_corporation(source_id, source)
                    .is_none()
                || !self.snapshot["ongoingSponsorships"]
                    .as_array()?
                    .iter()
                    .any(|record| {
                        record["targetId"] == source_id
                            && record["sequence"]
                                .as_u64()
                                .is_some_and(|entry| entry < sequence)
                    })
            {
                return None;
            }
            let settled = debt["settled"].as_bool()?;
            let mut expected = json!({"id":id, "borrower":borrower, "lender":lender,
                "amount":amount,"turn":turn,"sourceId":source_id,"sourceGeneration":source["entryGeneration"],
                "settled":settled});
            if settled {
                let payment_id = debt["paymentId"].as_str()?;
                let payment = payments
                    .iter()
                    .find(|payment| payment["id"] == payment_id)?;
                if !repaid.insert(payment_id)
                    || payment["actor"] != lender
                    || payment["payer"] != borrower
                    || payment["amount"] != amount
                    || payment["turn"].as_u64()? <= turn
                    || payment["refunded"] != false
                {
                    return None;
                }
                expected["paymentId"] = payment_id.into();
            }
            if *debt != expected {
                return None;
            }
            last = serial;
        }
        Some(())
    }
}

pub(crate) enum CorporateApplication {
    Suspended(Value),
    Paid { ledger: Value, next_serial: u64 },
}

impl crate::ResidentMatch {
    pub(crate) fn prepare_corporate_application(
        &self,
        frame: &PaymentCommandFrame<'_>,
        context: &ApplicationContext<'_>,
        kind: Option<&str>,
        args: &Value,
        serial: u64,
    ) -> Result<Option<CorporateApplication>, KernelError> {
        self.prepare_staged_corporate_application(
            frame,
            context,
            kind,
            args,
            serial,
            self.snapshot.clone(),
            0,
        )
    }

    pub(crate) fn prepare_staged_corporate_application(
        &self,
        frame: &PaymentCommandFrame<'_>,
        context: &ApplicationContext<'_>,
        kind: Option<&str>,
        args: &Value,
        serial: u64,
        mut staged: Value,
        answered: usize,
    ) -> Result<Option<CorporateApplication>, KernelError> {
        let Some(answers) = frame.answers.get(answered..) else {
            return Ok(None);
        };
        let Some(payers) = self.basic_corporation_payers(context.actor) else {
            return Ok(None);
        };
        let application = self.snapshot["paymentReceipts"]
            .as_array()
            .map_or(0, Vec::len);
        match plan_corporation_payment(
            &payers.payer,
            &payers.others,
            &payers.debts,
            payers.source,
            context.amount,
            application,
            answers,
        ) {
            Ok(plan) => {
                let next_serial = settle_corporation_payment(&mut staged, &plan, context, serial)?;
                Ok(Some(CorporateApplication::Paid {
                    ledger: staged,
                    next_serial,
                }))
            }
            Err(PaymentInterruption::Prompt(prompt)) => {
                let Some(name) = self.basic_corporation_name(prompt.source.id) else {
                    return Ok(None);
                };
                staged["currentArgs"] = args.clone();
                suspend_corporation_payment(&mut staged, frame, &prompt, name)?;
                if prompt.chooser == context.actor
                    && let (Some((id, generation, key)), Some(kind)) = (context.character, kind)
                {
                    staged["pending"]["resume"]["characterActionActor"] = json!({"actor":context.actor,"generation":generation,"id":id,
                            "kind":kind,"paymentKey":key});
                }
                Ok(Some(CorporateApplication::Suspended(staged)))
            }
            Err(PaymentInterruption::Refused(source)) => {
                let Some(name) = self.basic_corporation_name(source.id) else {
                    return Ok(None);
                };
                suspend_corporation_refusal(
                    &mut staged,
                    frame,
                    source,
                    name,
                    context.event.map(|(id, _)| id),
                )?;
                Ok(Some(CorporateApplication::Suspended(staged)))
            }
            Err(_) => Ok(None),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: CorporationSource<'static> = CorporationSource {
        id: "inst-97",
        generation: 2,
    };
    const ACTOR: Payer<'static> = Payer {
        id: "b",
        name: "B",
        available: 4,
    };
    const OTHERS: [Payer<'static>; 1] = [Payer {
        id: "a",
        name: "A",
        available: 1,
    }];

    fn answer(key: &str, chooser: &str, option: &str) -> RuleAnswer {
        RuleAnswer {
            key: key.into(),
            chooser: chooser.into(),
            option_id: option.into(),
        }
    }

    #[test]
    fn renders_the_public_payment_prompt_and_preserves_the_private_checkpoint() -> Result<(), String>
    {
        let checkpoint = json!({"matchId":"fixture","version":16,"sequence":20,"nextSerial":370});
        let command = json!({"matchId":"fixture","expectedVersion":16,"commandId":"reverse",
            "kind":"submitChoice","args":{"decisionId":"dec-20-369","optionIds":["play:inst-127"]}});
        let mut state = json!({"matchId":"fixture","sequence":20,"nextSerial":370,
            "factions":[{"seatId":"a","displayName":"A"},{"seatId":"b","displayName":"B"}],
            "instances":{"inst-97":{"id":"inst-97","ownerSeat":"b","controllerSeat":"b",
            "zone":"support","faceDown":false,"entryGeneration":2,"definitionId":"owner:707","secretKey":"secret-98"}}
        });
        let answers = [answer(
            r#"["corporation-request","inst-97",2,2,0,5,[]]"#,
            "b",
            r#"["a",1]"#,
        )];
        let Err(PaymentInterruption::Prompt(prompt)) =
            plan_corporation_payment(&ACTOR, &OTHERS, &[], Some(SOURCE), 5, 2, &answers)
        else {
            return Err("No response prompt".into());
        };
        let frame = PaymentCommandFrame {
            checkpoint: &checkpoint,
            actor: "b",
            command: &command,
            answers: &answers,
        };
        suspend_corporation_payment(&mut state, &frame, &prompt, "Interstellar Corporation")
            .map_err(|error| error.to_string())?;
        let key = r#"["corporation-willing","inst-97",2,2,0,"b",1]"#;
        assert_eq!(
            state["pending"],
            json!({
                "questionSourceId":"inst-97","chooserSeat":"a","kind":"list","optional":true,
                "visibility":"public","prompt":"Use Interstellar Corporation?",
                "publicPrompt":"A may use Interstellar Corporation.",
                "options":[
                    {"id":"decline","label":"Decline to apply influence"},
                    {"id":"gift","label":"Apply 1 influence without reimbursement"},
                    {"id":"require","label":"Apply 1 influence, requiring exact future reimbursement"},
                ],
                "min":1,"max":1,"resume":{
                    "flow":"continuity-rule-choice","key":key,"questionSourceId":"inst-97",
                    "questionSourceIdentity":{"id":"inst-97","definitionId":"owner:707",
                        "ownerSeat":"b","controllerSeat":"b","zone":"support","public":true,"knownTo":["b"]},
                },"decisionId":"dec-20-370",
            })
        );
        assert_eq!(
            state["continuityRuleChoice"],
            json!({
                "checkpoint":checkpoint,"actor":"b","command":command,"answers":[],"key":key,
                "chooser":"a","sourceId":"inst-97","generation":2,"kind":"corporation-willing",
                "options":["decline","gift","require"],"guardAnswers":answers,
            })
        );
        assert_eq!(state["activeSeat"], "a");
        assert_eq!(state["nextSerial"], 371);
        Ok(())
    }

    #[test]
    fn uses_receipt_then_debt_serial_order_and_settles_atomically() -> Result<(), crate::KernelError>
    {
        let seats = |turn, a| {
            json!([
                {"seatId":"a", "influenceRating":4,"appliedInfluence":a,"temporaryInfluence":0,
                 "eliminated":false,"continuityApplication":{"turn":turn,"applied":a}},
                {"seatId":"b", "influenceRating":4,"appliedInfluence":0,"temporaryInfluence":0,
                 "eliminated":false,"continuityApplication":{"turn":turn,"applied":0}},
            ])
        };
        let mut state = json!({"turn":2,"sequence":20,"factions":seats(2,3),"paymentReceipts":[]});
        let draft = ApplicationContext {
            actor: "b",
            turn: 2,
            sequence: 20,
            amount: 5,
            character: None,
            event: Some(("inst-127", 1)),
        };
        let mut loan = [
            Contribution {
                payer: "a",
                amount: 1,
                reimbursement: Some(Reimbursement::Create(SOURCE)),
            },
            Contribution {
                payer: "b",
                amount: 4,
                reimbursement: None,
            },
        ];
        let before = state.clone();
        loan[1].amount = 5;
        assert!(
            settle_corporation_payment(
                &mut state,
                &loan,
                &ApplicationContext { amount: 6, ..draft },
                370
            )
            .is_err()
        );
        assert_eq!(state, before);
        loan[1].amount = 4;
        assert_eq!(
            settle_corporation_payment(&mut state, &loan, &draft, 370)?,
            373
        );
        assert_eq!(
            state["paymentReceipts"][0],
            json!({
                "id":"payment-370","actor":"b","payer":"a","amount":1,"ordinary":1,"temporary":0,
                "restricted":[],"turn":2,"sequence":20,"eventSourceId":"inst-127",
                "eventSourceGeneration":1,"refunded":false,
            })
        );
        assert_eq!(state["paymentReceipts"][1]["id"], "payment-372");
        assert_eq!(state["factions"][0]["appliedInfluence"], 4);
        assert_eq!(state["factions"][1]["appliedInfluence"], 4);
        assert_eq!(
            state["corporateDebts"][0],
            json!({
                "id":"corporation-debt-371","borrower":"b","lender":"a","amount":1,
                "turn":2,"sourceId":"inst-97","sourceGeneration":2,"settled":false,
            })
        );
        state["turn"] = 3.into();
        state["sequence"] = 28.into();
        state["factions"] = seats(3, 0);
        let build = ApplicationContext {
            actor: "a",
            turn: 3,
            sequence: 28,
            amount: 3,
            event: None,
            character: Some(("inst-1", 1, r#"[3,"a",0,"inst-1",1,0,null,"build"]"#)),
        };
        let reimburse = [
            Contribution {
                payer: "b",
                amount: 1,
                reimbursement: Some(Reimbursement::Settle("corporation-debt-371")),
            },
            Contribution {
                payer: "a",
                amount: 2,
                reimbursement: None,
            },
        ];
        assert_eq!(
            settle_corporation_payment(&mut state, &reimburse, &build, 461)?,
            463
        );
        assert_eq!(state["corporateDebts"][0]["settled"], true);
        assert_eq!(state["corporateDebts"][0]["paymentId"], "payment-461");
        assert_eq!(
            state["paymentReceipts"][2]["actionKey"],
            r#"[3,"a",0,"inst-1",1,0,null,"build"]"#
        );
        assert_eq!(state["factions"][0]["appliedInfluence"], 2);
        assert_eq!(state["factions"][1]["appliedInfluence"], 1);
        Ok(())
    }

    #[test]
    fn requests_lender_consent_and_honors_a_prior_debt() -> Result<(), String> {
        let request = r#"["corporation-request","inst-97",2,2,0,5,[]]"#;
        let willing = r#"["corporation-willing","inst-97",2,2,0,"b",1]"#;
        let permission = r#"["corporation-permission","inst-97",2,2,0,"a",1]"#;
        let own = r#"["corporation-request","inst-97",2,2,1,4,["a"]]"#;
        let choices = [
            answer(request, "b", r#"["a",1]"#),
            answer(willing, "a", "require"),
            answer(permission, "b", "accept"),
            answer(own, "b", "self"),
        ];
        let plan = |answers: &[RuleAnswer]| {
            plan_corporation_payment(&ACTOR, &OTHERS, &[], Some(SOURCE), 5, 2, answers)
        };
        let Err(PaymentInterruption::Prompt(prompt)) = plan(&choices[..2]) else {
            return Err("No borrower consent prompt".into());
        };
        assert_eq!(prompt.key, permission);
        assert_eq!(
            plan(&choices)
                .map_err(|reason| format!("{reason:?}"))?
                .first(),
            Some(&Contribution {
                payer: "a",
                amount: 1,
                reimbursement: Some(Reimbursement::Create(SOURCE)),
            })
        );
        let debts = [CorporateDebt {
            id: "corporation-debt-372",
            borrower: "a",
            source: SOURCE,
            amount: 1,
        }];
        let replay = [answer(
            r#"["corporation-require","inst-97",2,"corporation-debt-372",4,5]"#,
            "b",
            "require",
        )];
        assert_eq!(
            plan_corporation_payment(&ACTOR, &OTHERS, &debts, None, 5, 4, &replay),
            Ok(vec![
                Contribution {
                    payer: "a",
                    amount: 1,
                    reimbursement: Some(Reimbursement::Settle(debts[0].id))
                },
                Contribution {
                    payer: "b",
                    amount: 4,
                    reimbursement: None
                },
            ])
        );
        Ok(())
    }

    #[test]
    fn matches_type_script_request_and_gift_for_not_meant_to_be() -> Result<(), String> {
        let request = r#"["corporation-request","inst-97",2,2,0,5,[]]"#;
        let willing = r#"["corporation-willing","inst-97",2,2,0,"b",1]"#;
        let own = r#"["corporation-request","inst-97",2,2,1,4,["a"]]"#;
        let plan = |answers: &[RuleAnswer]| {
            plan_corporation_payment(&ACTOR, &OTHERS, &[], Some(SOURCE), 5, 2, answers)
        };
        let Err(PaymentInterruption::Prompt(prompt)) = plan(&[]) else {
            return Err("No request prompt".into());
        };
        assert_eq!(prompt.key, request);
        assert_eq!(
            prompt.options,
            vec![RuleOption::new(r#"["a",1]"#, "Ask A to apply 1 influence")]
        );
        let prefix = |choice| {
            [
                answer(request, "b", r#"["a",1]"#),
                answer(willing, "a", choice),
            ]
        };
        assert_eq!(
            plan(&prefix("decline")),
            Err(PaymentInterruption::Refused(SOURCE))
        );
        let Err(PaymentInterruption::Prompt(prompt)) = plan(&prefix("gift")) else {
            return Err("No self payment prompt after gift".into());
        };
        assert_eq!(prompt.key, own);
        assert_eq!(
            prompt.options,
            vec![RuleOption::new(
                "self",
                "Apply the remaining 4 influence yourself"
            )]
        );
        let mut choices = prefix("gift").into_iter().collect::<Vec<_>>();
        choices.push(answer(own, "b", "self"));
        assert_eq!(
            plan(&choices),
            Ok(vec![
                Contribution {
                    payer: "a",
                    amount: 1,
                    reimbursement: None
                },
                Contribution {
                    payer: "b",
                    amount: 4,
                    reimbursement: None
                },
            ])
        );
        choices[1].chooser = "b".into();
        assert_eq!(plan(&choices), Err(PaymentInterruption::InvalidTrace));
        Ok(())
    }
}
