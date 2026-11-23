use crate::ResidentMatch;
use crate::influence_payment::ordinary_payment_receipt;
use serde_json::{Value, json};

pub(crate) const DAMAGE_FIELDS: [&str; 9] = [
    "neutralized",
    "neutralizedAtTurn",
    "normalDamage",
    "severeDamage",
    "normalDamageTaken",
    "lastNormalDamageTurn",
    "lastDamageTurn",
    "neutralizedAtGeneration",
    "neutralizedAtSequence",
];

pub(crate) fn mark_neutralized_fields(card: &mut Value, generation: u64, turn: u64, sequence: u64) {
    card["neutralized"] = true.into();
    card["neutralizedAtTurn"] = turn.into();
    card["neutralizedAtGeneration"] = generation.into();
    card["neutralizedAtSequence"] = sequence.into();
}

impl ResidentMatch {
    fn explained_severe_damage(&self, id: &str, card: &Value) -> bool {
        if card["neutralized"] != false
            || card["neutralizedAtTurn"] != Value::Null
            || card["normalDamage"] != 0
            || card
                .get("normalDamageTaken")
                .is_some_and(|value| !value.is_null())
            || card
                .get("lastNormalDamageTurn")
                .is_some_and(|value| !value.is_null())
            || card
                .get("neutralizedAtSequence")
                .is_some_and(|value| !value.is_null())
            || card
                .get("neutralizedAtGeneration")
                .is_some_and(|value| !value.is_null())
        {
            return false;
        }
        let Some(severe) = card["severeDamage"].as_u64().filter(|amount| *amount > 0) else {
            return false;
        };
        let Some(turn) = card["lastDamageTurn"].as_u64() else {
            return false;
        };
        let Some(operations) = self.snapshot["operations"].as_array() else {
            return false;
        };
        let Some(plays) = self.snapshot["eventPlays"].as_array() else {
            return false;
        };
        let mut total = 0u64;
        let mut latest = None;
        for operation in operations {
            if operation["kind"] != "damage"
                || operation["severeDamage"] != true
                || operation["reversed"] != false
                || operation["targetInstanceId"] != id
            {
                continue;
            }
            let Some(amount) = operation["amount"].as_u64() else {
                return false;
            };
            let Some(played) = plays.iter().find(|play| {
                play["operationIds"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|entry| entry == &operation["id"]))
            }) else {
                return false;
            };
            let Some(played_turn) = played["turn"].as_u64() else {
                return false;
            };
            total = total.saturating_add(amount);
            latest = Some(latest.unwrap_or(0).max(played_turn));
        }
        for operation in operations {
            if operation["kind"] != "damageRemoval"
                || operation["severeRemoval"] != true
                || operation["reversed"] != false
                || operation["targetInstanceId"] != id
            {
                continue;
            }
            let Some(amount) = operation["amount"].as_u64() else {
                return false;
            };
            if amount > total {
                return false;
            }
            total -= amount;
        }
        severe == total && latest == Some(turn)
    }
}

fn has_damage(card: &Value) -> bool {
    card["neutralized"] != false
        || card["neutralizedAtTurn"] != Value::Null
        || card["normalDamage"] != 0
        || card["severeDamage"] != 0
        || DAMAGE_FIELDS[4..].iter().any(|key| {
            card.get(*key)
                .is_some_and(|value| *key != "neutralizedAtGeneration" || !value.is_null())
        })
}

pub(crate) enum BasicHeal {
    Normal(u64),
    Severe,
    Unneutralize,
}

impl BasicHeal {
    pub(crate) fn quote(card: &Value, turn: u64) -> Option<Self> {
        if card["zone"] != "innerCircle"
            || card["rotated"] != false
            || card["neutralizedAtTurn"] == turn
        {
            return None;
        }
        let normal = card["normalDamage"].as_u64()?;
        let severe = card["severeDamage"].as_u64()?;
        match (card["neutralized"].as_bool()?, normal, severe) {
            (false, 1.., 0) => Some(Self::Normal(normal)),
            (true, 0, 1..) => Some(Self::Severe),
            (true, 0, 0) => Some(Self::Unneutralize),
            _ => None,
        }
    }

    pub(crate) fn option(&self, source: &str, name: &str) -> Value {
        let (normal, severe, unneutralizes) = match self {
            Self::Normal(amount) => (*amount, 0, false),
            Self::Severe => (0, 1, false),
            Self::Unneutralize => (0, 0, true),
        };
        json!({"id":format!("heal:{source}"),
            "recoveryChoices":[{"sourceRef":source,"targetRef":source,"normalRemoved":normal,
                "severeRemoved":severe,"unneutralizes":unneutralizes,"influenceCost":0}],
            "label":format!("Heal {name}.")})
    }

    pub(crate) fn recover(&self, card: &mut Value) {
        match self {
            Self::Normal(_) => card["normalDamage"] = 0.into(),
            Self::Unneutralize => card["neutralized"] = false.into(),
            Self::Severe => {
                let severe = card["severeDamage"].as_u64().expect("validated damage");
                card["severeDamage"] = (severe - 1).into();
            }
        }
    }
}

pub(crate) struct BasicRepair<'a> {
    pub source: &'a str,
    name: &'a str,
    card: &'a Value,
    damage: u64,
    affordable: u64,
}

impl BasicRepair<'_> {
    fn preview(&self, amount: u64) -> Value {
        json!({"sourceRef":self.source,"targetRef":self.source,"normalRemoved":amount,
            "severeRemoved":0,"unneutralizes":false,"influenceCost":amount})
    }

    pub(crate) fn option(&self) -> Value {
        let amounts = if self.affordable < self.damage {
            1..=self.affordable
        } else {
            self.damage..=self.damage
        };
        json!({"id":format!("repair:{}",self.source),
            "recoveryChoices":amounts.map(|amount|self.preview(amount)).collect::<Vec<_>>(),
            "label":format!("Repair {}.",self.name)})
    }

    pub(crate) fn prompt(&self, actor: &str, sequence: u64, serial: u64) -> Option<Value> {
        if self.affordable == self.damage {
            return None;
        }
        let options: Vec<_> = (1..=self.affordable)
            .map(|amount| {
                json!({
                    "id":amount.to_string(),"recoveryChoices":[self.preview(amount)],
                    "label":format!("Repair {amount} normal damage ({amount} influence)"),
                })
            })
            .collect();
        Some(
            json!({"chooserSeat":actor,"kind":"amount","optional":false,"visibility":"public",
            "prompt":format!("How much normal damage should {} repair?", self.name),
            "publicPrompt":format!("{} is choosing a repair amount.", self.name),
            "options":options,"min":1,"max":1,
            "resume":{"flow":"repair-amount","instanceId":self.source,"generation":2,
                "questionSourceId":self.source,"questionSourceIdentity":{"id":self.source,
                    "definitionId":self.card["definitionId"],"ownerSeat":self.card["ownerSeat"],
                    "controllerSeat":actor,"zone":"support","public":true,"knownTo":[actor]}},
            "questionSourceId":self.source,"decisionId":format!("dec-{sequence}-{serial}")}),
        )
    }

    pub(crate) fn amount(&self, selected: Option<&str>) -> Option<u64> {
        match selected {
            None if self.affordable == self.damage => Some(self.damage),
            Some(value) if self.affordable < self.damage => value
                .parse::<u64>()
                .ok()
                .filter(|n| (1..=self.affordable).contains(n)),
            _ => None,
        }
    }
}

pub(crate) fn repair_action(source: &str, turn: u64, rotation: u64) -> Value {
    json!({"id":format!("card-action-{}",rotation+1),"sourceId":source,"generation":2,
        "turn":turn,"rotationSequence":rotation,"key":"repair","canceled":false,"preserved":false})
}

pub(crate) fn isa_repair_action(
    source: &str,
    generation: u64,
    turn: u64,
    rotation: u64,
    target: &str,
    amount: u64,
) -> Value {
    json!({"id":format!("card-action-{}",rotation+1),"sourceId":source,"generation":generation,
        "turn":turn,"rotationSequence":rotation,"key":"isa-repair","canceled":false,"preserved":false,
        "isaRepair":{"targetId":target,"targetGeneration":2,"amount":amount}})
}

pub(crate) fn subtract_repair_damage(fields: &mut Value, amount: u64, turn: u64) -> Option<()> {
    if fields["neutralized"] != false || fields["lastDamageTurn"].as_u64()? > turn {
        return None;
    }
    fields["normalDamage"] = fields["normalDamage"].as_u64()?.checked_sub(amount)?.into();
    Some(())
}

impl ResidentMatch {
    pub(crate) fn basic_isa_repair(
        &self,
        actor: &str,
        target: &str,
    ) -> Option<(&Value, &Value, u64)> {
        if self.snapshot["isa"]["exists"] != true
            || !self.snapshot["isa"]["members"]
                .as_array()?
                .iter()
                .any(|member| member == actor)
        {
            return None;
        }
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor && seat["eliminated"] == false)?;
        let ambassador = self.snapshot["instances"].get(seat["ambassadorInstanceId"].as_str()?)?;
        if ambassador["zone"] != "innerCircle"
            || ambassador["rotated"] != false
            || ambassador["neutralized"] != false
            || ambassador["neutralizedAtTurn"] == self.snapshot["turn"]
        {
            return None;
        }
        let card = self.snapshot["instances"].get(target)?;
        if card["faceDown"] != false || card["neutralized"] != false {
            return None;
        }
        let definition = self.basic_sponsored_fleet(target, card)?;
        let cap = self.basic_isa_repair_cap(definition)?;
        let maximum = card["normalDamage"].as_u64()?.min(cap);
        (maximum > 0).then_some((seat, definition, maximum))
    }

    pub(crate) fn basic_isa_repair_prompt(
        &self,
        actor: &str,
        target: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let (seat, definition, max) = self.basic_isa_repair(actor, target)?;
        let ambassador = &seat["ambassadorInstanceId"];
        let card = &self.snapshot["instances"][target];
        let name = definition["name"].as_str()?;
        let chooser = seat["displayName"].as_str()?;
        let options: Vec<_> = (1..=max)
            .map(
                |amount| json!({"id":amount.to_string(),"label":format!("Remove {amount} damage")}),
            )
            .collect();
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":format!("Choose damage to remove from {name}."),
            "publicPrompt":format!("{chooser} is choosing repair damage."),
            "options":options,"min":1,"max":1,"questionSourceId":target,
            "resume":{"flow":"isa-ambassador-repair","sourceId":target,"generation":card["entryGeneration"],
                "ambassadorId":ambassador,"ambassadorGeneration":self.snapshot["instances"][ambassador.as_str()?]["entryGeneration"],
                "questionSourceId":target,"questionSourceIdentity":{"id":target,"definitionId":card["definitionId"],
                "ownerSeat":card["ownerSeat"],"controllerSeat":card["controllerSeat"],"zone":"support","public":true,
                "knownTo":[card["controllerSeat"]]}},
            "decisionId":format!("dec-{sequence}-{serial}"),
        }))
    }

    fn basic_isa_repair_cap(&self, definition: &Value) -> Option<u64> {
        crate::resident_sponsorship::basic_victory_fleet_rule(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
        )?["isaAmbassadorRepair"]
            .as_u64()
    }

    pub(crate) fn validated_isa_repair<'a>(&'a self, action: &'a Value) -> Option<(&'a str, u64)> {
        let target = action["isaRepair"]["targetId"].as_str()?;
        let amount = action["isaRepair"]["amount"].as_u64()?;
        let card = self.snapshot["instances"].get(target)?;
        let definition = self.basic_fleet_entry(target, card)?;
        let source = action["sourceId"].as_str()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["ambassadorInstanceId"] == source)?;
        let actor = seat["seatId"].as_str()?;
        let turn = action["turn"].as_u64()?;
        let rotation = action["rotationSequence"].as_u64()?;
        let generation = self.snapshot["instances"][source]["entryGeneration"].as_u64()?;
        if !(1..=self.basic_isa_repair_cap(definition)?).contains(&amount)
            || !(card["sponsoredAtTurn"].as_u64()?..=self.snapshot["turn"].as_u64()?)
                .contains(&turn)
            || rotation.checked_add(1)? >= self.snapshot["nextSerial"].as_u64()?
            || !self
                .basic_isa_members_at_declaration(turn, Some(rotation))?
                .iter()
                .any(|member| member == actor)
            || *action != isa_repair_action(source, generation, turn, rotation, target, amount)
            || self.snapshot["sourceActions"]
                .as_array()?
                .iter()
                .any(|prior| {
                    prior["sourceId"] == source
                        && prior["turn"] == turn
                        && prior != action
                        && prior["rotationSequence"]
                            .as_u64()
                            .is_some_and(|serial| serial <= rotation)
                })
        {
            return None;
        }
        Some((target, amount))
    }

    pub(crate) fn basic_repair<'a>(
        &'a self,
        actor: &str,
        source: &'a str,
    ) -> Option<BasicRepair<'a>> {
        let card = self.snapshot["instances"].get(source)?;
        if card["zone"] != "support"
            || card["rotated"] != false
            || card["neutralized"] != false
            || card["controllerSeat"] != actor
            || card["neutralizedAtTurn"] == self.snapshot["turn"]
        {
            return None;
        }
        let damage = card["normalDamage"].as_u64()?;
        if damage == 0 {
            return None;
        }
        let definition = self
            .basic_sponsored_fleet(source, card)
            .or_else(|| self.basic_sponsored_location(source, card))?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let mut spendable = seat["influenceRating"]
            .as_u64()?
            .checked_sub(seat["appliedInfluence"].as_u64()?)?;
        if self.basic_active_corporation(actor) {
            let payers = self.basic_corporation_payers(actor)?;
            for other in payers.others {
                spendable = spendable.checked_add(other.available)?;
            }
        }
        let affordable = damage.min(spendable);
        (affordable > 0).then_some(BasicRepair {
            source,
            name: definition["name"].as_str()?,
            card,
            damage,
            affordable,
        })
    }

    pub(crate) fn validated_basic_repair<'a>(
        &'a self,
        action: &Value,
    ) -> Option<ValidatedBasicRepair<'a>> {
        let source = action["sourceId"].as_str()?;
        let card = self.snapshot["instances"].get(source)?;
        let turn = action["turn"].as_u64()?;
        let rotation = action["rotationSequence"].as_u64()?;
        let serial = rotation.checked_sub(1)?;
        if serial == 0
            || rotation.checked_add(1)? >= self.snapshot["nextSerial"].as_u64()?
            || !(card["sponsoredAtTurn"].as_u64()?..=self.snapshot["turn"].as_u64()?)
                .contains(&turn)
            || *action != repair_action(source, turn, rotation)
            || self.snapshot["sourceActions"]
                .as_array()?
                .iter()
                .any(|prior| {
                    prior["sourceId"] == source
                        && prior["turn"] == turn
                        && prior["rotationSequence"]
                            .as_u64()
                            .is_some_and(|prior| prior < rotation)
                })
        {
            return None;
        }
        let actor = if self.basic_location_entry(source, card).is_some() {
            self.basic_location_control(source, card, turn)?.0
        } else {
            self.basic_fleet_entry_at(source, card, rotation)?;
            card["controllerSeat"].as_str()?
        };
        let mut end = serial.checked_add(1)?;
        let payments = self.snapshot["paymentReceipts"].as_array()?;
        let last_serial = if self.basic_payment_creates_corporate_debt(serial.checked_sub(1)?) {
            serial.checked_sub(1)?
        } else {
            serial
        };
        let id = format!("payment-{last_serial}");
        let mut matching = payments
            .iter()
            .enumerate()
            .filter(|(_, receipt)| receipt["id"] == id);
        let (last, _) = matching.next()?;
        if matching.next().is_some() {
            return None;
        }
        let sequence = payments[last]["sequence"].as_u64()?;
        if sequence > self.snapshot["sequence"].as_u64()? {
            return None;
        }
        let mut receipts = Vec::new();
        let mut amount = 0u64;
        for receipt in payments[..=last].iter().rev() {
            if receipt["actor"] != actor
                || receipt["turn"] != turn
                || receipt["sequence"] != sequence
                || receipt.get("eventSourceId").is_some()
                || receipt.get("characterId").is_some()
            {
                break;
            }
            let paid_at = receipt["id"]
                .as_str()?
                .strip_prefix("payment-")?
                .parse::<u64>()
                .ok()?;
            let next = paid_at
                .checked_add(1 + u64::from(self.basic_payment_creates_corporate_debt(paid_at)))?;
            if next != end {
                break;
            }
            let paid = receipt["amount"].as_u64().filter(|paid| *paid > 0)?;
            let payer = receipt["payer"].as_str()?;
            let mut expected = ordinary_payment_receipt(actor, paid_at, sequence, turn, paid);
            expected["payer"] = payer.into();
            if *receipt != expected
                || (payer == actor && !receipts.is_empty())
                || (payer != actor && !self.basic_corporate_foreign_receipt(actor, payer, receipt))
            {
                return None;
            }
            amount = amount.checked_add(paid)?;
            end = paid_at;
            receipts.push(receipt);
        }
        (!receipts.is_empty()).then_some(ValidatedBasicRepair { amount, receipts })
    }
}

pub(crate) struct ValidatedBasicRepair<'a> {
    pub(crate) amount: u64,
    pub(crate) receipts: Vec<&'a Value>,
}

pub(crate) fn basic_heal_action(source: &str, turn: u64, rotation: u64) -> Value {
    json!({"id":format!("card-action-{}",rotation+1),"sourceId":source,"generation":1,
        "turn":turn,"rotationSequence":rotation,"key":"heal","canceled":false,"preserved":false})
}

pub(crate) fn basic_heal_native_records(
    actor: &str,
    source: &str,
    turn: u64,
    rotation: u64,
    payment_key: &str,
) -> [Value; 2] {
    [
        json!({"id":source,"generation":1,"turn":turn,"sequence":rotation}),
        json!({"actor":actor,"id":source,"generation":1,"kind":"heal","paymentKey":payment_key,"turn":turn,
            "actionId":format!("card-action-{}",rotation+1),"rotationSequence":rotation}),
    ]
}

pub(crate) fn record_basic_conflict_neutralization(
    conflict: &mut Value,
    source: &str,
    definition: &Value,
) {
    record_conflict_character_neutralization(conflict, source, definition, 1, "innerCircle");
}

pub(crate) fn record_conflict_character_neutralization(
    conflict: &mut Value,
    source: &str,
    definition: &Value,
    generation: u64,
    zone: &str,
) {
    let Some(entry) = conflict["commitments"].as_array().and_then(|entries| {
        entries
            .iter()
            .find(|entry| entry["instanceId"] == source && entry["entryGeneration"] == generation)
    }) else {
        return;
    };
    let seat = &entry["seatId"];
    let printed: serde_json::Map<String, Value> =
        ["diplomacy", "intrigue", "psi", "military", "leadership"]
            .into_iter()
            .map(|ability| {
                (
                    ability.to_owned(),
                    definition["printedAbilities"][ability]
                        .as_i64()
                        .unwrap_or(0)
                        .into(),
                )
            })
            .collect();
    let recovery = json!({"id":source,"generation":generation,"seatId":seat,"type":"character"});
    let casualty = json!({"id":source,"generation":generation,"zone":zone,"printed":printed,"ability":entry["sourceAbility"]});
    let neutralized = json!({"id":source,"generation":generation,"seatId":seat,"multiple":definition["identityClass"]=="multiple"});
    for (field, record) in [
        ("recoveryNeutralizations", recovery),
        ("casualtyNeutralizations", casualty),
        ("neutralizedCharacterEntries", neutralized),
    ] {
        if conflict[field].is_null() {
            conflict[field] = json!([]);
        }
        conflict[field]
            .as_array_mut()
            .expect("validated conflict ledger")
            .push(record);
    }
}

impl ResidentMatch {
    pub(crate) fn basic_conflict_strength(
        &self,
        card: &Value,
        definition: &Value,
        ability: &str,
        turn: u64,
    ) -> Option<i64> {
        let strength = self.basic_conflict_strength_before_arrogant(card, definition, ability, turn)?;
        let penalty = if self.snapshot["turn"] == turn {
            self.arrogant_ability_penalty(card)?
        } else {
            0
        };
        Some(strength.saturating_sub(penalty).max(0))
    }

    pub(crate) fn arrogant_ability_penalty(&self, card: &Value) -> Option<i64> {
        if self.snapshot["isa"]["exists"] != true
            || !self.snapshot["isa"]["members"]
                .as_array()?
                .contains(&card["controllerSeat"])
        {
            return Some(0);
        }
        let Some(id) = card["id"].as_str() else {
            return Some(0);
        };
        let actions = self.snapshot["sourceActions"].as_array();
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let count = conflicts
            .iter()
            .filter(|conflict| {
                matches!(conflict["status"].as_str(), Some("initiated" | "resolved"))
                    && conflict["declarationBlankedAtReveal"] != true
                    && crate::resident_action_start::arrogant_conflict(conflict)
                    && conflict["commitments"].as_array().is_some_and(|entries| {
                        entries.iter().any(|entry| {
                            entry["instanceId"] == id
                                && (entry.get("entryGeneration").is_none()
                                    || entry["entryGeneration"] == card["entryGeneration"])
                                && entry["cardActionId"].as_str()
                                    .filter(|id| !id.is_empty())
                                    .is_none_or(|id| {
                                        actions.is_some_and(|actions| actions.iter().any(|action| {
                                            action["id"] == id
                                                && action["canceled"] != true
                                                && action["stopped"] != true
                                        }))
                                    })
                        })
                    })
            })
            .count();
        i64::try_from(count).ok()?.checked_mul(2)
    }

    pub(crate) fn basic_conflict_strength_before_arrogant(
        &self,
        card: &Value,
        definition: &Value,
        ability: &str,
        turn: u64,
    ) -> Option<i64> {
        if turn == self.snapshot["turn"].as_u64()? {
            let printed =
                crate::resident_event::printed_ability_with_delta(card, definition, ability)?;
            let printed = if ability == "diplomacy" {
                printed.checked_add(self.basic_council_diplomacy_bonus(card)?)?
            } else {
                printed
            };
            let current = card["continuous"]
                .as_array()?
                .iter()
                .filter(|modifier| {
                    modifier["ability"] == ability && self.sustained_modifier_active(modifier)
                })
                .try_fold(printed, |strength, modifier| {
                    let amount = modifier["amount"].as_i64()?;
                    let extra = if let Some(mark) = modifier["perMark"].as_str() {
                        card["marks"][mark]
                            .as_i64()
                            .unwrap_or(0)
                            .checked_mul(modifier["perMarkAmount"].as_i64()?)?
                    } else {
                        0
                    };
                    strength.checked_add(amount)?.checked_add(extra)
                })?;
            let bonus = match card["id"].as_str() {
                Some(id) => self.attached_ability_bonus(id, ability)?,
                None => 0,
            };
            let lead = if ability == "leadership" {
                card["leaderOf"]
                    .as_str()
                    .map(|fleet| self.combined_leadership_bonus(fleet))
                    .unwrap_or(0)
            } else {
                0
            };
            let circle = self.inner_circle_bonus(card, definition, ability)?;
            let current = current
                .checked_add(bonus)?
                .checked_add(lead)?
                .checked_add(circle)?;
            let damage = card["normalDamage"]
                .as_i64()
                .filter(|damage| *damage >= 0)?;
            let damage = if self.ignores_damage_reduction(card) {
                0
            } else {
                damage
            };
            return Some(if card["neutralized"] == true {
                0
            } else {
                current.saturating_sub(damage).max(0)
            });
        }
        let printed = if card
            .get("printedDelta")
            .is_none_or(|delta| delta.as_object().is_some_and(serde_json::Map::is_empty))
        {
            definition["printedAbilities"][ability]
                .as_i64()
                .unwrap_or(0)
        } else {
            let deltas = self.printed_deltas_at(turn)?;
            match deltas.get(card["id"].as_str()?) {
                Some(record) => {
                    crate::resident_event::printed_ability_with_delta(record, definition, ability)?
                }
                None => {
                    crate::resident_event::printed_ability_with_delta(card, definition, ability)?
                }
            }
        };
        // Passive Inner Circle and aura bonuses are only derived for the live
        // board, so an earlier turn with one in play fails closed.
        if self.inner_circle_bonus(card, definition, ability)? != 0
            || self.historical_aura_unsafe(card, ability)
        {
            return None;
        }
        let printed = if ability == "diplomacy" {
            printed.checked_add(self.basic_archived_council_diplomacy(card, turn)?[0])?
        } else {
            printed
        };
        if self.ignores_damage_reduction(card) {
            // Damage never lowers these abilities, but an earlier neutralization
            // would, and that history is not replayed here.
            if card["neutralized"] == true || !card["neutralizedAtTurn"].is_null() {
                return None;
            }
            return Some(printed.max(0));
        }
        if self.snapshot.get("attackHistory").is_some() {
            let (neutralized, normal) = self.attack_damage_at_turn(card["id"].as_str()?, turn)?;
            return Some(if neutralized {
                0
            } else {
                printed.saturating_sub(normal).max(0)
            });
        }
        // Recover the ability as of settlement for the one tracked injury,
        // even if a later Heal removed the damage from the current instance.
        if !card["lastDamageTurn"]
            .as_u64()
            .is_some_and(|injured| injured <= turn)
        {
            return Some(printed.max(0));
        }
        let healed = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|action| {
                action["key"] == "heal"
                    && action["sourceId"] == card["id"]
                    && action["turn"].as_u64().is_some_and(|healed| healed <= turn)
            });
        if card["neutralizedAtTurn"]
            .as_u64()
            .is_some_and(|injured| injured <= turn)
        {
            return Some(if healed && card["neutralized"] == false {
                printed.max(0)
            } else {
                0
            });
        }
        let normal = if healed {
            0
        } else {
            card["normalDamageTaken"]["amount"]
                .as_i64()
                .filter(|damage| *damage >= 0)?
        };
        Some(printed.saturating_sub(normal).max(0))
    }

    pub(crate) fn has_basic_damage(&self) -> bool {
        self.snapshot["instances"].as_object().is_some_and(|cards| {
            cards
                .values()
                .any(|card| card["zone"] == "innerCircle" && has_damage(card))
        })
    }

    pub(crate) fn plan_basic_damage(
        &self,
        target: &str,
        amount: u64,
        turn: u64,
        sequence: u64,
    ) -> Option<(Value, Option<Value>)> {
        self.basic_event_table_without_reactions()?;
        if self.snapshot.get("attackHistory").is_some() {
            if self.basic_damage_event()?.is_some() {
                return None;
            }
            return self.basic_character_hit(
                target,
                &self.snapshot["instances"][target],
                amount,
                turn,
                sequence,
            );
        }
        if self.has_basic_damage() || self.snapshot.get("neutralizationHistory").is_some() {
            return None;
        }
        self.basic_damage_outcome(target, amount, turn, sequence)
    }

    pub(crate) fn basic_damage_outcome(
        &self,
        target: &str,
        amount: u64,
        turn: u64,
        sequence: u64,
    ) -> Option<(Value, Option<Value>)> {
        let card = &self.snapshot["instances"][target];
        let def = self.basic_conflict_character(target, card)?;
        let generation = self.ordinary_combat_generation(target, card)?;
        let owner = card["controllerSeat"].as_str()?;
        let abilities = def["printedAbilities"].as_object()?;
        let mut threshold = 0u64;
        for ability in ["diplomacy", "intrigue", "military", "leadership", "psi"] {
            let printed = abilities.get(ability).and_then(Value::as_u64).unwrap_or(0);
            let circle = self.inner_circle_bonus(card, def, ability)?;
            let adjusted = i64::try_from(printed).ok()?.checked_add(circle)?.max(0);
            threshold = threshold.max(u64::try_from(adjusted).ok()?);
        }
        let neutralized = amount >= threshold;
        let severe = if neutralized {
            (amount - threshold).checked_add(self.neutralization_extra_severe(card))?
        } else {
            0
        };
        let mut fields = json!({
            "neutralized":neutralized,"neutralizedAtTurn":neutralized.then_some(turn),
            "normalDamage":if neutralized {0} else {amount},
            "severeDamage":severe,
            "normalDamageTaken":{"turn":turn,"amount":amount},
            "lastNormalDamageTurn":turn,"lastDamageTurn":turn,
        });
        if neutralized {
            mark_neutralized_fields(&mut fields, generation, turn, sequence);
        } else if generation == 2 {
            fields["neutralizedAtGeneration"] = Value::Null;
        }
        let history = neutralized.then(|| {
            json!([{
                "id":target,"generation":generation,"seatId":owner,"turn":turn,
            }])
        });
        Some((fields, history))
    }

    pub(crate) fn validates_basic_damage(&self, effect: Option<(u64, u64, u64)>) -> bool {
        self.validate_damage_and_healing(effect).is_some()
    }

    fn validate_damage_and_healing(&self, effect: Option<(u64, u64, u64)>) -> Option<()> {
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut injuries = Vec::new();
        let mut history = Vec::new();
        if let Some((amount, turn, sequence)) = effect {
            if current_turn < turn {
                return None;
            }
            let (target, _) = self.snapshot["instances"]
                .as_object()?
                .iter()
                .find(|(_, card)| card["zone"] == "innerCircle" && has_damage(card))?;
            let (fields, records) = self.basic_damage_outcome(target, amount, turn, sequence)?;
            injuries.push((target.as_str(), fields));
            if let Some(records) = records {
                for record in records.as_array()? {
                    history.push((turn, sequence, record.clone()));
                }
            }
        }
        for conflict in self.snapshot["conflicts"].as_array()? {
            let Some(casualties) = self.archived_fusion_loss(conflict)? else {
                continue;
            };
            for loss in casualties.entries() {
                if loss.turn > current_turn || injuries.iter().any(|(id, _)| *id == loss.target) {
                    return None;
                }
                injuries.push((loss.target, loss.damage_fields()));
                history.push((loss.turn, loss.sequence, loss.history_record()));
            }
        }
        let injuries: Vec<_> = injuries.iter().map(|(id, fields)| (*id, fields)).collect();
        self.validate_basic_recoveries(&injuries, effect.map_or(0, |(_, turn, _)| turn))?;
        history.sort_by_key(|(turn, sequence, _)| (*turn, *sequence));
        let expected = (!history.is_empty()).then(|| {
            Value::Array(
                history
                    .into_iter()
                    .filter_map(|(turn, _, record)| (turn == current_turn).then_some(record))
                    .collect(),
            )
        });
        (self.snapshot.get("neutralizationHistory") == expected.as_ref()).then_some(())
    }

    pub(crate) fn basic_heal_actions(&self) -> Option<Vec<&Value>> {
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut heals = Vec::new();
        let mut rounds = std::collections::HashSet::new();
        let mut previous_rotation = 0;
        let mut previous_turn = 0;
        for heal in self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| action["key"] == "heal")
        {
            let target = heal["sourceId"].as_str()?;
            let turn = heal["turn"].as_u64()?;
            let rotation = heal["rotationSequence"].as_u64()?;
            if rotation <= previous_rotation
                || turn < previous_turn
                || !(1..=current_turn).contains(&turn)
                || !rounds.insert((target, turn))
            {
                return None;
            }
            heals.push(heal);
            previous_rotation = rotation;
            previous_turn = turn;
        }
        for seat in self.snapshot["factions"].as_array()? {
            let id = seat["ambassadorInstanceId"].as_str()?;
            let expected = if rounds.contains(&(id, current_turn)) {
                json!([id])
            } else {
                json!([])
            };
            if seat["healRotations"] != expected {
                return None;
            }
        }
        if self.snapshot["nativeCharacterActions"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|record| {
                record["kind"] == "heal"
                    && !heals.iter().any(|heal| heal["id"] == record["actionId"])
            })
        {
            return None;
        }
        Some(heals)
    }

    fn validate_basic_recoveries(
        &self,
        injuries: &[(&str, &Value)],
        earliest_heal_turn: u64,
    ) -> Option<()> {
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut healed = std::collections::HashSet::new();
        let mut final_damage: std::collections::HashMap<_, _> = injuries
            .iter()
            .map(|(id, fields)| (*id, (*fields).clone()))
            .collect();
        for heal in self.basic_heal_actions()? {
            let id = heal["sourceId"].as_str()?;
            let heal_turn = heal["turn"]
                .as_u64()
                .filter(|round| *round >= earliest_heal_turn)?;
            if !healed.insert(id) {
                return None;
            }
            let fields = final_damage.get_mut(id)?;
            self.apply_validated_recovery(
                id,
                &self.snapshot["instances"][id],
                fields,
                heal,
                heal_turn,
                current_turn,
            )?;
        }
        self.validate_basic_damage_fields(&final_damage)
    }

    pub(crate) fn validate_basic_damage_fields(
        &self,
        fields: &std::collections::HashMap<&str, Value>,
    ) -> Option<()> {
        for (id, card) in self.snapshot["instances"].as_object()? {
            if let Some(expected) = fields.get(id.as_str()) {
                if DAMAGE_FIELDS.iter().any(|key| {
                    let value = if *key == "neutralizedAtGeneration"
                        && card["zone"] == "discard"
                        && (self.basic_fleet_entry(id, card).is_some()
                            || self.basic_location_entry(id, card).is_some()
                            || self.basic_retired_fleet_leader(id, card).is_some()
                            || self.basic_retired_participant(id, card).is_some())
                    {
                        Some(&Value::Null)
                    } else {
                        expected.get(*key)
                    };
                    card.get(*key) != value
                }) {
                    return None;
                }
            } else if (card["zone"] == "innerCircle"
                || self.basic_fleet_entry(id, card).is_some()
                || self.basic_discarded_superfleet(id, card).is_some()
                || self.basic_location_entry(id, card).is_some()
                || self.basic_retired_fleet_leader(id, card).is_some()
                || self.basic_retired_participant(id, card).is_some()
                || self.sponsored_character_psi(id, card).is_some())
                && has_damage(card)
                && !self.explained_severe_damage(id, card)
            {
                return None;
            }
        }
        Some(())
    }

    pub(crate) fn apply_validated_recovery(
        &self,
        target: &str,
        card: &Value,
        fields: &mut Value,
        heal: &Value,
        heal_turn: u64,
        current_turn: u64,
    ) -> Option<()> {
        let rotation = heal["rotationSequence"].as_u64()?;
        let mut injured = fields.clone();
        injured["zone"] = "innerCircle".into();
        injured["rotated"] = false.into();
        let recovery = BasicHeal::quote(&injured, heal_turn)?;
        recovery.recover(fields);
        if rotation == 0
            || rotation.checked_add(1)? >= self.snapshot["nextSerial"].as_u64()?
            || *heal != basic_heal_action(target, heal_turn, rotation)
            || ((heal_turn == current_turn || fields["neutralized"] == true)
                && (card["rotated"] != true || card["rotationSequence"] != rotation))
        {
            return None;
        }
        let owner = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == card["controllerSeat"])?;
        let last_action_turn =
            self.snapshot["sourceActions"].as_array()?.last()?["turn"].as_u64()?;
        let retained = heal_turn >= last_action_turn.saturating_sub(1);
        let actor = owner["seatId"].as_str()?;
        let mut native_heals = self.snapshot["nativeCharacterActions"]
            .as_array()?
            .iter()
            .filter(|record| {
                record["actionId"] == heal["id"]
                    || (record["kind"] == "heal"
                        && record["id"] == target
                        && record["turn"] == heal_turn)
            });
        if retained {
            let native = native_heals.next()?;
            let payment_key = native["paymentKey"].as_str()?;
            let key: Value = serde_json::from_str(payment_key).ok()?;
            let chance = key[2].as_u64()?;
            let (previous_rotation, previous_action) =
                self.previous_basic_action(target, rotation)?;
            let [native_rotation, native_action] =
                basic_heal_native_records(actor, target, heal_turn, rotation, payment_key);
            if key
                != json!([
                    heal_turn,
                    actor,
                    chance,
                    target,
                    1,
                    previous_rotation,
                    previous_action,
                    "heal"
                ])
                || (heal_turn == current_turn
                    && self.action_chance_count(actor, current_turn) <= chance)
                || *native != native_action
                || !self.snapshot["nativeCharacterRotations"]
                    .as_array()?
                    .contains(&native_rotation)
            {
                return None;
            }
        }
        if native_heals.next().is_some() {
            return None;
        }
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let summary = format!(
            "{} heals {}.",
            owner["displayName"].as_str()?,
            definition["name"].as_str()?
        );
        let mut active_turn = 1;
        let mut logged = false;
        for event in self.snapshot["events"].as_array()? {
            if let Some(round) = event["data"]["initiative"]["turn"].as_u64() {
                active_turn = round;
            }
            if active_turn == heal_turn
                && event["summary"] == summary
                && event["data"]["commandActorSeatId"] == owner["seatId"]
            {
                if logged || event["type"] != "public" {
                    return None;
                }
                logged = true;
            }
        }
        if !logged {
            return None;
        }

        Some(())
    }
    // The caller has already verified the recovery and its source action.
    pub(crate) fn basic_damage_rotation(&self, source: &str) -> bool {
        let turn = &self.snapshot["turn"];
        let card = &self.snapshot["instances"][source];
        let neutralized = card["neutralized"] == true;
        let retained = card["neutralizedAtTurn"]
            .as_u64()
            .filter(|injury| neutralized && turn.as_u64().is_some_and(|round| *injury < round));
        self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|action| {
                action["sourceId"] == source
                    && action["generation"] == 1
                    && ((action["key"] == "heal"
                        && (&action["turn"] == turn
                            || (neutralized
                                && action["rotationSequence"] == card["rotationSequence"])))
                        || (action["turn"]
                            .as_u64()
                            .is_some_and(|round| Some(round) == retained)
                            && action["rotationSequence"] == card["rotationSequence"])
                        || (action["key"] == "lead"
                            && action["rotationSequence"] == card["rotationSequence"]
                            && retained.is_some_and(|injury| {
                                self.basic_combat_history().is_some_and(|combat| {
                                    combat.fleet_leader_neutralized(source, injury)
                                })
                            })))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arrogant_penalty_counts_each_conflict_with_a_live_commitment() {
        let conflict = json!({
            "behaviorId":"conflict.secret-and-arrogant","status":"initiated",
            "commitments":[
                {"instanceId":"character","entryGeneration":2,"cardActionId":"active"},
                {"instanceId":"character","entryGeneration":2}
            ],
        });
        let mut resolved = conflict.clone();
        resolved["status"] = "resolved".into();
        let mut blanked = conflict.clone();
        blanked["declarationBlankedAtReveal"] = true.into();
        let mut stale = conflict.clone();
        stale["commitments"] = json!([{"instanceId":"character","entryGeneration":1}]);
        let mut stopped = conflict.clone();
        stopped["commitments"] = json!([{"instanceId":"character","cardActionId":"stopped"}]);
        let mut match_state = ResidentMatch {
            snapshot: json!({
                "isa":{"exists":true,"members":["a"]},
                "sourceActions":[{"id":"active"},{"id":"stopped","stopped":true}],
                "conflicts":[conflict,resolved,blanked,stale,stopped],
            }),
            version: 1,
            event_catalog: None,
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        };
        let card = json!({"id":"character","controllerSeat":"a","entryGeneration":2});
        assert_eq!(match_state.arrogant_ability_penalty(&card), Some(4));
        match_state.snapshot["isa"]["members"] = json!([]);
        assert_eq!(match_state.arrogant_ability_penalty(&card), Some(0));
    }

    #[test]
    fn direct_neutralization_preserves_damage() {
        let mut fields = json!({
            "neutralized":false,
            "normalDamage":2,
            "severeDamage":1,
            "lastDamageTurn":3,
        });
        mark_neutralized_fields(&mut fields, 5, 4, 27);
        assert_eq!(
            fields,
            json!({
                "neutralized":true,
                "normalDamage":2,
                "severeDamage":1,
                "lastDamageTurn":3,
                "neutralizedAtTurn":4,
                "neutralizedAtGeneration":5,
                "neutralizedAtSequence":27,
            })
        );
    }
}
