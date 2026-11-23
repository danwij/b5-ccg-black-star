use crate::resident_corporation_payment::{
    ApplicationContext, Contribution, CorporateApplication, CorporationSource, PaymentCommandFrame,
    PaymentPrompt, RuleOption, settle_corporation_payment, suspend_corporation_payment,
};
use crate::resident_sponsorship::basic_credit_chip_rule;
use crate::{KernelError, ResidentMatch};
use serde_json::{Value, json};

pub(crate) const CREDIT_CHIP_UNAFFORDABLE: &str =
    "Not enough influence after the willing payments.";

pub(crate) enum CreditApplication {
    Payment(CorporateApplication),
    Unaffordable,
}

impl ResidentMatch {
    pub(crate) fn basic_credit_chips(&self, host: &str) -> Vec<&str> {
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return Vec::new();
        };
        self.snapshot["instances"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, card)| {
                if card["zone"] != "support"
                    || card["attachedTo"] != host
                    || card["faceDown"] != false
                    || card["suppressed"] != false
                {
                    return None;
                }
                let definition = self.basic_attached_character_enhancement(id, card)?;
                basic_credit_chip_rule(definition, ruleset)?;
                Some(id.as_str())
            })
            .collect()
    }

    pub(crate) fn basic_actor_has_credit_chip(&self, actor: &str) -> bool {
        self.snapshot["phase"] == "action"
            && self.snapshot["instances"]
                .as_object()
                .into_iter()
                .flatten()
                .any(|(id, card)| {
                    card["controllerSeat"] == actor
                        && matches!(card["zone"].as_str(), Some("innerCircle" | "support"))
                        && !self.basic_credit_chips(id).is_empty()
                })
    }

    pub(crate) fn prepare_development_payment(
        &self,
        frame: &PaymentCommandFrame<'_>,
        args: &Value,
        chips: &[&str],
        kind: &str,
        context: &ApplicationContext<'_>,
        serial: u64,
    ) -> Result<Option<CreditApplication>, KernelError> {
        if chips.is_empty() {
            return self
                .prepare_corporate_application(frame, context, Some(kind), args, serial)
                .map(|payment| payment.map(CreditApplication::Payment));
        }
        self.prepare_basic_credit_application(frame, args, chips, kind, context, serial)
    }

    pub(crate) fn prepare_basic_credit_application(
        &self,
        frame: &PaymentCommandFrame<'_>,
        args: &Value,
        chips: &[&str],
        kind: &str,
        context: &ApplicationContext<'_>,
        serial: u64,
    ) -> Result<Option<CreditApplication>, KernelError> {
        let Some((host, generation, key)) = context.character else {
            return Ok(None);
        };
        let mut staged = self.snapshot.clone();
        let payment_index = staged["paymentReceipts"].as_array().map_or(0, Vec::len);
        let chooser = context.actor;
        if staged.get("characterPayments").is_none() {
            staged["characterPayments"] = json!([]);
        }
        let rows = staged["characterPayments"]
            .as_array_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("character payments"))?;
        if rows.iter().any(|row| row["key"] == key) {
            return Ok(None);
        }
        rows.push(
            json!({"key":key,"actor":chooser,"cardId":host,"generation":generation,"remaining":0}),
        );
        let (accepted, remaining_answers) =
            frame.answers.split_at(frame.answers.len().min(chips.len()));
        let mut discount = 0;
        for (index, chip) in chips.iter().enumerate() {
            let Some(card) = self.snapshot["instances"].get(*chip) else {
                return Ok(None);
            };
            let Some(source_generation) = card["entryGeneration"].as_u64() else {
                return Ok(None);
            };
            let Some(name) = self.basic_corporation_name(chip) else {
                return Ok(None);
            };
            let answer_key = json!([
                "credit-chip",
                chip,
                source_generation,
                key,
                payment_index,
                context.amount
            ])
            .to_string();
            let Some(answer) = accepted.get(index) else {
                let prompt = PaymentPrompt {
                    source: CorporationSource {
                        id: chip,
                        generation: source_generation,
                    },
                    chooser,
                    kind: "credit-chip",
                    key: answer_key,
                    private_choice: false,
                    options: vec![
                        RuleOption::new("keep", "Keep Credit Chip"),
                        RuleOption::new(
                            "discard",
                            "Discard Credit Chip: reduce this character action's cost by 2",
                        ),
                    ],
                };
                staged["currentArgs"] = args.clone();
                suspend_corporation_payment(&mut staged, frame, &prompt, name)?;
                staged["pending"]["resume"]["characterActionActor"] = json!({"actor":chooser,"generation":generation,"id":host,"kind":kind,"paymentKey":key});
                return Ok(Some(CreditApplication::Payment(
                    CorporateApplication::Suspended(staged),
                )));
            };
            if answer.chooser != chooser || answer.key != answer_key {
                return Ok(None);
            }
            match answer.option_id.as_str() {
                "keep" => {}
                "discard" => {
                    discount += 2;
                    let card = &mut staged["instances"][chip];
                    crate::resident_conflict_resolution::discard_basic_support(
                        card,
                        source_generation + 1,
                    );
                    card["attachedTo"] = Value::Null;
                    staged["discardOrder"][chooser]
                        .as_array_mut()
                        .ok_or_else(|| KernelError::InvalidSnapshot("discard order"))?
                        .insert(0, (*chip).into());
                    staged["characterPayments"]
                        .as_array_mut()
                        .and_then(|rows| rows.last_mut())
                        .ok_or_else(|| KernelError::InvalidSnapshot("character payments"))?["remaining"] =
                        discount.into();
                }
                _ => return Ok(None),
            }
        }
        let amount = context.amount.saturating_sub(discount);
        let remaining = discount.saturating_sub(context.amount);
        staged["characterPayments"]
            .as_array_mut()
            .and_then(|rows| rows.last_mut())
            .ok_or_else(|| KernelError::InvalidSnapshot("character payments"))?["remaining"] =
            remaining.into();
        if amount == 0 {
            if !matches!(kind, "build" | "sponsor" | "promote" | "effect")
                || !remaining_answers.is_empty()
            {
                return Ok(None);
            }
            return Ok(Some(CreditApplication::Payment(
                CorporateApplication::Paid {
                    ledger: staged,
                    next_serial: serial,
                },
            )));
        }
        let adjusted = ApplicationContext { amount, ..*context };
        if self.basic_active_corporation(chooser) || self.basic_has_corporate_obligation(chooser) {
            let Some(mut payment) = self.prepare_staged_corporate_application(
                frame,
                &adjusted,
                Some(kind),
                args,
                serial,
                staged,
                chips.len(),
            )?
            else {
                return Ok(None);
            };
            if discount > 0
                && let CorporateApplication::Paid { ledger, .. } = &mut payment
            {
                for receipt in ledger["paymentReceipts"]
                    .as_array_mut()
                    .ok_or_else(|| KernelError::InvalidSnapshot("payment receipts"))?
                    .iter_mut()
                    .skip(payment_index)
                {
                    receipt["discount"] = discount.into();
                }
            }
            return Ok(Some(CreditApplication::Payment(payment)));
        }
        if !remaining_answers.is_empty() {
            return Ok(None);
        }
        let budget = self.snapshot["factions"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|seat| seat["seatId"] == chooser)
            .and_then(|seat| {
                seat["influenceRating"]
                    .as_u64()?
                    .checked_sub(seat["appliedInfluence"].as_u64()?)
            });
        let Some(budget) = budget else {
            return Ok(None);
        };
        if budget < amount {
            return Ok(Some(CreditApplication::Unaffordable));
        }
        let next_serial = settle_corporation_payment(
            &mut staged,
            &[Contribution {
                payer: chooser,
                amount,
                reimbursement: None,
            }],
            &adjusted,
            serial,
        )?;
        if discount > 0 {
            staged["paymentReceipts"][payment_index]["discount"] = discount.into();
        }
        Ok(Some(CreditApplication::Payment(
            CorporateApplication::Paid {
                ledger: staged,
                next_serial,
            },
        )))
    }

    pub(crate) fn basic_discarded_credit_chip(&self, id: &str, card: &Value) -> Option<&Value> {
        if card["zone"] != "discard" || card["discardedFromPlay"] != true {
            return None;
        }
        let receipts = self.snapshot["paymentReceipts"].as_array()?;
        if let Some(definition) = receipts
            .iter()
            .find_map(|receipt| self.credit_chip_discard_for_receipt(id, card, receipt))
        {
            return Some(definition);
        }
        self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .filter(|action| {
                matches!(
                    action["key"].as_str(),
                    Some("build" | "sponsor" | "promote" | "activate:default")
                )
            })
            .find_map(|action| {
                let row = self.unapplied_credit_for_action(action)?;
                let rotation = if action["key"] == "activate:default" {
                    let serial = action["id"]
                        .as_str()?
                        .strip_prefix("card-action-")?
                        .parse::<u64>()
                        .ok()?;
                    serial.checked_add(1)?
                } else {
                    action["rotationSequence"].as_u64()?
                };
                self.credit_chip_discard_for_rotation(
                    id,
                    card,
                    row["actor"].as_str()?,
                    row["cardId"].as_str()?,
                    rotation,
                )
            })
    }

    pub(crate) fn unapplied_credit_for_action(&self, action: &Value) -> Option<&Value> {
        let source = action["sourceId"].as_str()?;
        let card = self.snapshot["instances"].get(source)?;
        let actor = card["controllerSeat"].as_str()?;
        let kind = match action["key"].as_str()? {
            "activate:default" => "effect",
            kind => kind,
        };
        let receipts = self.snapshot["paymentReceipts"].as_array()?;
        self.snapshot["characterPayments"]
            .as_array()?
            .iter()
            .find(|row| {
                row["actor"] == actor
                    && row["cardId"] == action["sourceId"]
                    && row["generation"] == action["generation"]
                    && row["key"]
                        .as_str()
                        .and_then(|text| serde_json::from_str::<Value>(text).ok())
                        .is_some_and(|key| key[0] == action["turn"] && key[7] == kind)
                    && !receipts
                        .iter()
                        .any(|receipt| receipt["actionKey"] == row["key"])
            })
    }

    pub(crate) fn unapplied_sponsorship_credit(&self, target: &str) -> Option<&Value> {
        let entries = self.snapshot["ongoingSponsorships"].as_array()?;
        let actions = self.snapshot["sourceActions"].as_array()?;
        let (_, action) = entries
            .iter()
            .zip(actions.iter().filter(|action| action["key"] == "sponsor"))
            .find(|(entry, _)| entry["targetId"] == target)?;
        self.unapplied_credit_for_action(action)
    }

    pub(crate) fn credit_chip_discard_for_rotation(
        &self,
        id: &str,
        card: &Value,
        actor: &str,
        host: &str,
        rotation: u64,
    ) -> Option<&Value> {
        let entries = self.snapshot["ongoingSponsorships"].as_array()?;
        let actions = self.snapshot["sourceActions"].as_array()?;
        let attached_before = entries
            .iter()
            .zip(actions.iter().filter(|action| action["key"] == "sponsor"))
            .any(|(entry, action)| {
                entry["targetId"] == id
                    && entry["actor"] == actor
                    && action["rotationSequence"]
                        .as_u64()
                        .is_some_and(|r| r < rotation)
            });
        if !attached_before {
            return None;
        }
        self.recall_discarded_credit_chip(id, card, actor, host)
    }

    pub(crate) fn credit_chip_discard_for_receipt(
        &self,
        id: &str,
        card: &Value,
        receipt: &Value,
    ) -> Option<&Value> {
        if !receipt["discount"]
            .as_u64()
            .is_some_and(|discount| discount > 0 && discount % 2 == 0)
        {
            return None;
        }
        let entry = self.snapshot["ongoingSponsorships"]
            .as_array()?
            .iter()
            .find(|row| row["targetId"] == id)?;
        let joined_at = entry["sequence"].as_u64()?.checked_add(2)?;
        if receipt["sequence"].as_u64()? <= joined_at {
            return None;
        }
        self.recall_discarded_credit_chip(
            id,
            card,
            receipt["actor"].as_str()?,
            receipt["characterId"].as_str()?,
        )
    }

    fn recall_discarded_credit_chip(
        &self,
        id: &str,
        card: &Value,
        actor: &str,
        host: &str,
    ) -> Option<&Value> {
        if card["zone"] != "discard"
            || card["entryGeneration"] != 3
            || card["discardedFromPlay"] != true
            || card["faceDown"] != false
            || !card["attachedTo"].is_null()
            || card["ownerSeat"] != actor
        {
            return None;
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        basic_credit_chip_rule(definition, ruleset)?;
        let mut recalled = card.clone();
        recalled["zone"] = "support".into();
        recalled["entryGeneration"] = 2.into();
        recalled.as_object_mut()?.shift_remove("discardedFromPlay");
        recalled["attachedTo"] = host.into();
        self.basic_attached_character_enhancement(id, &recalled)?;
        Some(definition)
    }
}
