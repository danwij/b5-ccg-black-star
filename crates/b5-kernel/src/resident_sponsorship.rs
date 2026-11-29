use crate::{ResidentMatch, deck_validation::builtin_rules};
use serde_json::{Value, json};

impl ResidentMatch {
    pub(crate) fn basic_development_rotation_purpose(&self, source: &str) -> Option<Value> {
        let action = self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .rev()
            .find(|action| {
                action["sourceId"] == source
                    && matches!(action["key"].as_str(), Some("sponsor" | "promote"))
            })?;
        Some(json!({"turn":action["turn"].as_u64()?,"action":action["key"]}))
    }

    pub(crate) fn last_sponsored_rotation(&self, id: &str) -> Option<&Value> {
        self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .rev()
            .find(|action| {
                action["sourceId"] == id
                    && ((action["key"] == "activate:default"
                        && action["rotationSequence"].is_u64())
                        || matches!(
                            action["key"].as_str(),
                            Some(
                                "build"
                                    | "sponsor"
                                    | "promote"
                                    | "lead"
                                    | "support"
                                    | "oppose"
                                    | "attack"
                                    | "repair"
                                    | "ability"
                            )
                        ))
            })
    }

    pub(crate) fn basic_sponsored_definition(
        &self,
        id: &str,
        card: &Value,
        generation: u64,
    ) -> Option<&Value> {
        let owner = card["ownerSeat"].as_str()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == owner)?;
        let definition_id = card["definitionId"].as_str()?;
        let definition = self.event_catalog.as_deref()?.get(definition_id)?;
        let cost = basic_sponsorship_cost(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
            &seat["race"],
        )?;
        let turn = card["sponsoredAtTurn"].as_u64()?;
        if (card["controllerSeat"] != owner && definition["primaryType"] != "location")
            || card["entryGeneration"] != generation
            || !(1..=self.snapshot["turn"].as_u64()?).contains(&turn)
            || card["sponsoredBySeat"] != owner
            || card["lastEntryMethod"] != "sponsor"
            || !self.snapshot["ongoingSponsorships"]
                .as_array()?
                .iter()
                .any(|record| {
                    let (Some(sequence), Some(paid)) =
                        (record["sequence"].as_u64(), record["paid"].as_i64())
                    else {
                        return false;
                    };
                    let Ok(body) = sponsorship_body(record) else {
                        return false;
                    };
                    if body
                        != sponsorship_records(owner, id, definition_id, sequence, paid, turn)[1]
                    {
                        return false;
                    }
                    let Some(construction) = sponsorship_construction_discount(record) else {
                        return false;
                    };
                    let Some(race_discount) = sponsorship_race_discount(record) else {
                        return false;
                    };
                    if paid
                        .checked_add(construction)
                        .and_then(|paid| paid.checked_add(race_discount))
                        == Some(cost)
                        || paid == 0
                            && construction == 0
                            && race_discount == 0
                            && self.unapplied_sponsorship_credit(id).is_some()
                    {
                        return true;
                    }
                    let mut own = 0i64;
                    let mut total = 0i64;
                    let mut shared_discount = None;
                    for receipt in self.snapshot["paymentReceipts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|row| {
                            row["actor"] == owner
                                && row["turn"] == turn
                                && row["sequence"] == sequence
                                && row["actionKey"]
                                    .as_str()
                                    .and_then(|text| serde_json::from_str::<Value>(text).ok())
                                    .is_some_and(|key| key[7] == "sponsor")
                        })
                    {
                        let Some(amount) = receipt["amount"].as_i64().filter(|amount| *amount > 0)
                        else {
                            return false;
                        };
                        let Some(next) = total.checked_add(amount) else {
                            return false;
                        };
                        total = next;
                        let discount = if let Some(value) = receipt.get("discount") {
                            let Some(discount) = value.as_i64().filter(|d| *d > 0 && d % 2 == 0)
                            else {
                                return false;
                            };
                            discount
                        } else {
                            0
                        };
                        if shared_discount.is_some_and(|previous| previous != discount) {
                            return false;
                        }
                        shared_discount = Some(discount);
                        if receipt["payer"] == owner {
                            let Some(next) = own.checked_add(amount) else {
                                return false;
                            };
                            own = next;
                        }
                    }
                    total
                        .checked_add(shared_discount.unwrap_or_default())
                        .and_then(|total| total.checked_add(construction))
                        == Some(cost)
                        && own == paid
                })
        {
            return None;
        }
        Some(definition)
    }

    pub(crate) fn basic_flagship_hosts(&self, actor: &str) -> Option<Vec<&str>> {
        Some(
            self.snapshot["instances"]
                .as_object()?
                .iter()
                .filter_map(|(id, card)| {
                    (card["controllerSeat"] == actor
                        && card["faceDown"] == false
                        && self.basic_sponsored_fleet(id, card).is_some())
                    .then_some(id.as_str())
                })
                .collect(),
        )
    }

    pub(crate) fn basic_attachment_hosts(
        &self,
        actor: &str,
        definition: &Value,
    ) -> Option<Vec<&str>> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        if basic_flagship_rule(definition, ruleset).is_some() {
            return self.basic_flagship_hosts(actor);
        }
        let effect = basic_character_attachment_rule(definition, ruleset)?;
        Some(
            self.snapshot["instances"]
                .as_object()?
                .iter()
                .filter_map(|(id, card)| {
                    if (effect["hostControl"] != "any" && card["controllerSeat"] != actor)
                        || (effect["allowNeutralizedHost"] != true && card["neutralized"] != false)
                    {
                        return None;
                    }
                    if effect.get("ambassadorRaceSponsorship").is_some() {
                        let ambassador = self.snapshot["factions"]
                            .as_array()?
                            .iter()
                            .find(|seat| seat["seatId"] == actor)?["ambassadorInstanceId"]
                            .as_str()?;
                        if id != ambassador {
                            return None;
                        }
                    }
                    if effect["uniquePerHost"] == true
                        && self.snapshot["instances"].as_object()?.values().any(|other| {
                            other["attachedTo"] == id.as_str()
                                && other["zone"] == "support"
                                && self
                                    .event_catalog
                                    .as_ref()
                                    .and_then(|catalog| {
                                        catalog.get(other["definitionId"].as_str()?)
                                    })
                                    .is_some_and(|definition| {
                                        crate::resident_entry_choices::character_enhancement_effect(
                                            definition, ruleset,
                                        )
                                        .is_some_and(|effect| effect["hostHighestAbilityBonus"] == 1)
                                    })
                        })
                    {
                        return None;
                    }
                    self.basic_conflict_character(id, card)
                        .filter(|_| {
                            matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                        })
                        .map(|_| id.as_str())
                })
                .collect(),
        )
    }

    pub(crate) fn basic_attachment_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        if let Some(definition) = self.basic_flagship_entry(id, card) {
            return Some(definition);
        }
        let definition = self.basic_sponsored_definition(id, card, 2)?;
        basic_character_attachment_rule(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
        )?;
        (card["zone"] == "support" && card["neutralized"] == false && card["rotated"] == false)
            .then_some(definition)
    }

    pub(crate) fn basic_attached_character_enhancement(
        &self,
        id: &str,
        card: &Value,
    ) -> Option<&Value> {
        let definition = self.basic_attachment_entry(id, card)?;
        let effect = basic_character_attachment_rule(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
        )?;
        let actor = card["ownerSeat"].as_str()?;
        let host = card["attachedTo"].as_str()?;
        let instances = self.snapshot["instances"].as_object()?;
        let current = instances.get(host)?;
        if (effect["hostControl"] != "any" && current["controllerSeat"] != actor)
            || !matches!(current["zone"].as_str(), Some("innerCircle" | "support"))
        {
            return None;
        }
        let entry = self.snapshot["ongoingSponsorships"]
            .as_array()?
            .iter()
            .find(|entry| entry["targetId"] == id)?;
        let attach_sequence = entry["sequence"].as_u64()?.checked_add(2)?;
        let replacements = self.named_replacement_entries()?;
        let original = replacements
            .iter()
            .find(|entry| {
                entry.cost > 0
                    && entry.incoming == host
                    && entry.actor == actor
                    && entry.sequence > attach_sequence
            })
            .map_or(host, |entry| entry.target);
        let original = instances.get(original)?;
        if card.get("uncontrolledGlobal") != original.get("uncontrolledGlobal") {
            return None;
        }
        let catalog = self.event_catalog.as_deref()?;
        let original_definition = catalog.get(original["definitionId"].as_str()?)?;
        let name = definition["name"].as_str()?;
        let host_name = original_definition["name"].as_str()?;
        let expected = format!("{name} attaches to {host_name}.");
        self.snapshot["events"]
            .as_array()?
            .iter()
            .any(|event| {
                event["sequence"] == attach_sequence
                    && event["type"] == "public"
                    && event["data"]["commandActorSeatId"] == actor
                    && event["summary"] == expected
            })
            .then_some(definition)
    }

    // Save snapshots keep the accumulated effect on its source. Older votes do not
    // retain individual ballots, so their successful results bound the saved counter.
    pub(crate) fn basic_council_diplomacy_counter(&self, id: &str, card: &Value) -> Option<i64> {
        let definition = self.basic_attached_character_enhancement(id, card)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        if basic_character_attachment_rule(definition, ruleset)?["hostDiplomacyPerCouncilYes"]
            != true
        {
            return None;
        }
        let Some(counters) = card.get("effectCounters") else {
            return Some(0);
        };
        let amount = counters["councilYes"].as_i64()?.max(0);
        let attached = self.snapshot["ongoingSponsorships"]
            .as_array()?
            .iter()
            .find(|record| record["targetId"] == id)?["sequence"]
            .as_u64()?
            .checked_add(2)?;
        let successful = self.snapshot["events"]
            .as_array()?
            .iter()
            .filter(|event| {
                event["type"] == "public"
                    && event["summary"] == "The measure passes."
                    && event["sequence"]
                        .as_u64()
                        .is_some_and(|sequence| sequence > attached)
            })
            .count();
        (amount > 0
            && *counters == json!({"councilYes":amount})
            && usize::try_from(amount).ok()? <= successful)
            .then_some(amount)
    }

    pub(crate) fn basic_council_diplomacy_bonus(&self, host: &Value) -> Option<i64> {
        Some(self.council_diplomacy_bonus_before(host, None)?[0])
    }

    pub(crate) fn basic_archived_council_diplomacy(
        &self,
        host: &Value,
        turn: u64,
    ) -> Option<[i64; 2]> {
        let cutoff = self.snapshot["events"]
            .as_array()?
            .iter()
            .find(|event| {
                event["data"]["initiative"]["turn"]
                    .as_u64()
                    .is_some_and(|next| next > turn)
            })
            .and_then(|event| event["sequence"].as_u64());
        self.council_diplomacy_bonus_before(host, cutoff)
    }

    fn council_diplomacy_bonus_before(
        &self,
        host: &Value,
        cutoff: Option<u64>,
    ) -> Option<[i64; 2]> {
        let mut records = self.snapshot["ongoingSponsorships"]
            .as_array()
            .into_iter()
            .flatten();
        let host_id = host["id"].as_str()?;
        let instances = self.snapshot["instances"].as_object()?;
        records.try_fold([0i64; 2], |[earliest, latest], record| {
            let id = record["targetId"].as_str()?;
            let card = instances.get(id)?;
            if card["attachedTo"] != host_id
                || card["faceDown"] != false
                || card["neutralized"] != false
                || card["suppressed"] == true
            {
                return Some([earliest, latest]);
            }
            let Some(count) = self.basic_council_diplomacy_counter(id, card) else {
                return Some([earliest, latest]);
            };
            let mut lower = count;
            let mut upper = count;
            if let Some(cutoff) = cutoff {
                let attached = record["sequence"].as_u64()?.checked_add(2)?;
                if attached >= cutoff {
                    return Some([earliest, latest]);
                }
                let mut older = 0i64;
                let mut newer = 0i64;
                for event in self.snapshot["events"].as_array()? {
                    if event["type"] != "public" || event["summary"] != "The measure passes." {
                        continue;
                    }
                    let sequence = event["sequence"].as_u64()?;
                    if sequence >= cutoff {
                        newer = newer.checked_add(1)?;
                    } else if sequence > attached {
                        older = older.checked_add(1)?;
                    }
                }
                // Closed vote snapshots retain the count on the card, with no
                // individual ballots. Bound the saved result using later successes.
                lower = count.saturating_sub(newer).max(0);
                upper = count.min(older);
            }
            Some([
                earliest.checked_add(1)?.checked_add(lower)?,
                latest.checked_add(1)?.checked_add(upper)?,
            ])
        })
    }

    pub(crate) fn basic_armor_reduction(&self, host: &str, sequence: u64) -> Option<u64> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let instances = self.snapshot["instances"].as_object()?;
        let replacements = self.named_replacement_entries()?;
        let empty = Vec::new();
        let sponsorships = self.snapshot["ongoingSponsorships"]
            .as_array()
            .unwrap_or(&empty);
        sponsorships.iter().try_fold(0u64, |total, record| {
            let id = record["targetId"].as_str()?;
            let card = instances.get(id)?;
            let Some(definition) = self.basic_attached_character_enhancement(id, card) else {
                return Some(total);
            };
            let attached_at = record["sequence"].as_u64()?.checked_add(2)?;
            if attached_at >= sequence {
                return Some(total);
            }
            let current = card["attachedTo"].as_str()?;
            let prior = replacements.iter().find(|entry| {
                entry.cost > 0
                    && entry.incoming == current
                    && entry.sequence > sequence
                    && entry.sequence > attached_at
            });
            if prior.map_or(current, |entry| entry.target) != host {
                return Some(total);
            }
            let reduction =
                basic_character_attachment_rule(definition, ruleset)?["hostAttackDamageReduction"]
                    .as_u64()
                    .unwrap_or(0);
            total.checked_add(reduction)
        })
    }

    pub(crate) fn basic_fleet_leader_capacity(&self, fleet: &str) -> u64 {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str();
        self.snapshot["instances"]
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, card)| card["attachedTo"] == fleet)
            .filter_map(|(id, card)| {
                let definition = self.basic_attached_flagship(id, card)?;
                basic_flagship_rule(definition, ruleset?)?["maxFleetLeaders"].as_u64()
            })
            .max()
            .unwrap_or(1)
    }

    pub(crate) fn basic_flagship_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_sponsored_definition(id, card, 2)?;
        basic_flagship_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        (card["zone"] == "support" && card["neutralized"] == false && card["rotated"] == false)
            .then_some(definition)
    }

    pub(crate) fn basic_pending_attachment(&self, id: &str, card: &Value) -> Option<&Value> {
        let pending = &self.snapshot["pending"];
        let entry = self.snapshot["ongoingSponsorships"].as_array()?.last()?;
        if pending["resume"]["flow"] != "attach-enhancement"
            || pending["resume"]["instanceId"] != id
            || pending["chooserSeat"] != card["ownerSeat"]
            || entry["targetId"] != id
            || card["sponsoredAtTurn"] != self.snapshot["turn"]
            || !card["attachedTo"].is_null()
        {
            return None;
        }
        self.basic_attachment_entry(id, card)
    }

    pub(crate) fn basic_attached_flagship(&self, id: &str, card: &Value) -> Option<&Value> {
        self.basic_flagship_provenance(id, card)
            .map(|(definition, _)| definition)
    }

    pub(crate) fn basic_discarded_superfleet_flagship(
        &self,
        id: &str,
        card: &Value,
    ) -> Option<&Value> {
        if card["zone"] != "discard"
            || card["discardedFromPlay"] != true
            || card["rotated"] != false
            || card["neutralized"] != false
            || !self.snapshot["discardOrder"][card["ownerSeat"].as_str()?]
                .as_array()?
                .iter()
                .any(|entry| entry == id)
        {
            return None;
        }
        let definition = self.basic_sponsored_definition(id, card, 2)?;
        basic_flagship_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        let host = card["attachedTo"].as_str()?;
        let fleet = self.snapshot["instances"].get(host)?;
        self.basic_discarded_superfleet(host, fleet)?;
        self.basic_flagship_host_history(
            id,
            card["ownerSeat"].as_str()?,
            definition["name"].as_str()?,
            host,
        )?;
        Some(definition)
    }

    fn basic_flagship_provenance(&self, id: &str, card: &Value) -> Option<(&Value, Vec<&str>)> {
        let definition = self.basic_flagship_entry(id, card)?;
        let actor = card["ownerSeat"].as_str()?;
        let host = card["attachedTo"].as_str()?;
        if !self.basic_flagship_hosts(actor)?.contains(&host) {
            return None;
        }
        let history =
            self.basic_flagship_host_history(id, actor, definition["name"].as_str()?, host)?;
        Some((definition, history))
    }

    fn basic_flagship_host_history<'a>(
        &'a self,
        id: &str,
        actor: &str,
        name: &str,
        current: &str,
    ) -> Option<Vec<&'a str>> {
        let entries = self.snapshot["ongoingSponsorships"].as_array()?;
        let entry = entries.iter().find(|entry| entry["targetId"] == id)?;
        let attached_at = entry["sequence"].as_u64()?.checked_add(2)?;
        let hosts = entries
            .iter()
            .filter(|entry| entry["actor"] == actor)
            .filter_map(|entry| {
                let host = entry["targetId"].as_str()?;
                let card = self.snapshot["instances"].get(host)?;
                let definition = self
                    .basic_fleet_entry(host, card)
                    .or_else(|| self.basic_discarded_superfleet(host, card))?;
                Some((
                    host,
                    definition["name"].as_str()?,
                    entry["sequence"].as_u64()?,
                ))
            })
            .collect::<Vec<_>>();
        let initial = format!("{name} attaches to ");
        let transfer = format!("{name} moves to ");
        let mut history = Vec::new();
        for event in self.snapshot["events"].as_array()? {
            if event["type"] != "public" || event["data"]["commandActorSeatId"] != actor {
                continue;
            }
            let sequence = event["sequence"].as_u64()?;
            let summary = event["summary"].as_str()?;
            let host_name = if sequence == attached_at {
                summary.strip_prefix(&initial)?.strip_suffix('.')?
            } else if sequence > attached_at {
                let Some(host_name) = summary
                    .strip_prefix(&transfer)
                    .and_then(|text| text.strip_suffix('.'))
                else {
                    continue;
                };
                host_name
            } else {
                continue;
            };
            if history.is_empty() && sequence != attached_at {
                return None;
            }
            history.push(
                hosts
                    .iter()
                    .filter_map(|(id, printed_name, sponsored_at)| {
                        (*printed_name == host_name && sponsored_at.saturating_add(2) <= sequence)
                            .then_some(*id)
                    })
                    .collect::<Vec<_>>(),
            );
        }
        let current = history.pop()?.into_iter().find(|host| *host == current)?;
        let mut candidates = vec![current];
        let mut visited = candidates.clone();
        // The log names fleets rather than exposing instance IDs. Walk back
        // from the current host to account for same-name destinations.
        for mut earlier in history.into_iter().rev() {
            earlier.retain(|host| candidates.iter().any(|later| later != host));
            if earlier.is_empty() {
                return None;
            }
            visited.extend(earlier.iter().copied());
            candidates = earlier;
        }
        Some(visited)
    }

    pub(crate) fn basic_previous_flagship_capacity(&self, fleet: &str) -> u64 {
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return 1;
        };
        self.snapshot["instances"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, card)| {
                let (definition, history) = self.basic_flagship_provenance(id, card)?;
                if !history.contains(&fleet) {
                    return None;
                }
                basic_flagship_rule(definition, ruleset)?["maxFleetLeaders"].as_u64()
            })
            .max()
            .unwrap_or(1)
    }

    pub(crate) fn basic_sponsored_corporation(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_sponsored_group(id, card)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        basic_corporation_cost(definition, ruleset).map(|_| definition)
    }

    pub(crate) fn basic_sponsored_group(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_sponsored_definition(id, card, 2)?;
        (definition["primaryType"] == "group"
            && card["zone"] == "support"
            && card["neutralized"] == false
            && card["faceDown"] == false
            && card["suppressed"] == false)
            .then_some(definition)
    }

    pub(crate) fn basic_active_corporation(&self, actor: &str) -> bool {
        self.snapshot["phase"] == "action"
            && self.snapshot["instances"].as_object().is_some_and(|cards| {
                cards.iter().any(|(id, card)| {
                    card["controllerSeat"] == actor
                        && self.basic_sponsored_corporation(id, card).is_some()
                })
            })
    }

    pub(crate) fn basic_corporation_sponsored_before(
        &self,
        actor: &str,
        turn: u64,
        sequence: u64,
    ) -> bool {
        let Some(cards) = self.snapshot["instances"].as_object() else {
            return false;
        };
        cards.iter().any(|(id, card)| {
            card["controllerSeat"] == actor
                && card["sponsoredAtTurn"]
                    .as_u64()
                    .is_some_and(|entry| entry <= turn)
                && self.basic_sponsored_corporation(id, card).is_some()
                && self.snapshot["ongoingSponsorships"]
                    .as_array()
                    .is_some_and(|records| {
                        records.iter().any(|record| {
                            record["targetId"] == *id
                                && record["actor"] == actor
                                && record["sequence"]
                                    .as_u64()
                                    .is_some_and(|entry| entry < sequence)
                        })
                    })
        })
    }

    pub(crate) fn basic_sponsored_location(&self, id: &str, card: &Value) -> Option<&Value> {
        (card["zone"] == "support")
            .then(|| self.basic_location_entry(id, card))
            .flatten()
    }

    pub(crate) fn basic_location_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        self.basic_military_entry(id, card, "location")
    }

    pub(crate) fn basic_location_control<'a>(
        &'a self,
        id: &str,
        card: &'a Value,
        before_turn: u64,
    ) -> Option<(&'a str, Option<&'a str>, u64)> {
        self.basic_location_entry(id, card)?;
        let mut controller = card["ownerSeat"].as_str()?;
        let mut prior = None;
        let mut revision = 0u64;
        for conflict in self.snapshot["conflicts"].as_array()? {
            if conflict["targetLocationId"] == id
                && conflict["status"] == "resolved"
                && conflict["resolvedTurn"].as_u64()? < before_turn
                && conflict["locationsCapturedIds"] == json!([id])
            {
                prior = Some(controller);
                controller = conflict["initiatorSeat"].as_str()?;
                revision = revision.checked_add(1)?;
            }
        }
        Some((controller, prior, revision))
    }

    pub(crate) fn basic_location_suppressed(
        &self,
        definition: &Value,
        controller: &str,
    ) -> Option<bool> {
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == controller)?;
        Some(!definition["printedRace"].is_null() && definition["printedRace"] != seat["race"])
    }

    pub(crate) fn basic_sponsored_fleet(&self, id: &str, card: &Value) -> Option<&Value> {
        if card["zone"] != "support" {
            return None;
        }
        self.basic_fleet_entry(id, card)
    }

    pub(crate) fn basic_fleet_entry(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_military_entry(id, card, "fleet")?;
        if basic_alliance_fleet_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)
            .is_some()
            && !self.snapshot["isa"]["members"]
                .as_array()?
                .contains(&card["controllerSeat"])
        {
            return None;
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        if basic_victory_fleet_rule(definition, ruleset).is_some() {
            self.basic_isa_sponsorship(id, card)?;
        }
        if let Some(rule) = basic_superfleet_rule(definition, ruleset) {
            let minimum = rule["discardBelowBabylonInfluence"].as_i64()?;
            if self.basic_superfleet_sponsor_influence(id, card, &rule)? < minimum
                || self.snapshot["babylon5Influence"].as_i64()? < minimum
                || !self.snapshot["isa"]["members"]
                    .as_array()?
                    .contains(&card["controllerSeat"])
            {
                return None;
            }
        }
        Some(definition)
    }

    fn basic_isa_sponsorship(&self, id: &str, card: &Value) -> Option<(&Value, u64)> {
        let actor = card["sponsoredBySeat"].as_str()?;
        let record = self.snapshot["ongoingSponsorships"]
            .as_array()?
            .iter()
            .find(|record| record["targetId"] == id && record["actor"] == actor)?;
        let paid_at = self.snapshot["paymentReceipts"]
            .as_array()?
            .iter()
            .find(|receipt| {
                receipt["actor"] == actor
                    && receipt["sequence"] == record["sequence"]
                    && receipt["turn"] == card["sponsoredAtTurn"]
            })?;
        let serial = paid_at["id"]
            .as_str()?
            .strip_prefix("payment-")?
            .parse()
            .ok()?;
        let members =
            self.basic_isa_members_at_declaration(card["sponsoredAtTurn"].as_u64()?, Some(serial))?;
        members
            .iter()
            .any(|member| member == actor)
            .then_some((record, serial))
    }

    fn basic_superfleet_sponsor_influence(
        &self,
        id: &str,
        card: &Value,
        rule: &Value,
    ) -> Option<i64> {
        let (record, serial) = self.basic_isa_sponsorship(id, card)?;
        let sequence = record["sequence"].as_u64()?;
        let turn = card["sponsoredAtTurn"].as_u64()?;
        let catalog = self.event_catalog.as_deref()?;
        let instances = self.snapshot["instances"].as_object()?;
        let mut fellow_fleets = 0u64;
        for prior in self.snapshot["ongoingSponsorships"].as_array()? {
            if prior["sequence"].as_u64()? >= sequence {
                break;
            }
            let card = instances.get(prior["targetId"].as_str()?)?;
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            if !is_babylon_fleet(definition) {
                continue;
            }
            if card["zone"] == "discard" && card["neutralized"] == false {
                continue;
            }
            if card["zone"] == "discard" && card["neutralizedAtTurn"].as_u64()? < turn {
                continue;
            }
            fellow_fleets = fellow_fleets.checked_add(1)?;
        }
        if fellow_fleets < rule["sponsorOtherBabylonFleets"].as_u64()? {
            return None;
        }
        self.basic_babylon_influence_before(serial)
    }

    pub(crate) fn basic_discarded_superfleet(&self, id: &str, card: &Value) -> Option<&Value> {
        if card["zone"] != "discard"
            || card["neutralized"] != false
            || card["discardedFromPlay"] != true
            || !self.snapshot["discardOrder"][card["ownerSeat"].as_str()?]
                .as_array()?
                .iter()
                .any(|entry| entry == id)
        {
            return None;
        }
        let definition = self.basic_sponsored_definition(id, card, 3)?;
        let rule =
            basic_superfleet_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        let minimum = rule["discardBelowBabylonInfluence"].as_i64()?;
        let (_, sponsor) = self.basic_isa_sponsorship(id, card)?;
        (self.basic_superfleet_sponsor_influence(id, card, &rule)? < minimum
            || self.basic_superfleet_expires_between(sponsor, u64::MAX, minimum)?)
        .then_some(definition)
    }

    pub(crate) fn basic_retired_superfleet_at(
        &self,
        id: &str,
        card: &Value,
        serial: u64,
    ) -> Option<&Value> {
        if card["zone"] != "discard"
            || card["discardedFromPlay"] != true
            || card["neutralized"] != false
        {
            return None;
        }
        let definition = self.basic_sponsored_definition(id, card, 3)?;
        let rule =
            basic_superfleet_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)?;
        let minimum = rule["discardBelowBabylonInfluence"].as_i64()?;
        let (_, sponsor) = self.basic_isa_sponsorship(id, card)?;
        (sponsor < serial
            && self.basic_superfleet_sponsor_influence(id, card, &rule)? >= minimum
            && self.basic_superfleet_expires_between(sponsor, u64::MAX, minimum)?
            && !self.basic_superfleet_expires_between(sponsor, serial, minimum)?)
        .then_some(definition)
    }

    pub(crate) fn basic_fleet_entry_at(
        &self,
        id: &str,
        card: &Value,
        serial: u64,
    ) -> Option<&Value> {
        self.basic_fleet_entry(id, card)
            .or_else(|| self.basic_retired_superfleet_at(id, card, serial))
    }

    fn basic_superfleet_expires_between(
        &self,
        sponsor: u64,
        cutoff: u64,
        minimum: i64,
    ) -> Option<bool> {
        for conflict in self.snapshot["conflicts"].as_array()? {
            if conflict.get("isaOverridePayment").is_none() {
                continue;
            }
            let serial = conflict["id"]
                .as_str()?
                .strip_prefix("conflict-")?
                .parse::<u64>()
                .ok()?;
            if sponsor < serial
                && serial < cutoff
                && self.basic_babylon_influence_before(serial)? <= minimum
            {
                return Some(true);
            }
        }
        Some(false)
    }

    pub(crate) fn basic_superfleet_override_source(
        &self,
        actor: &str,
        cutoff: u64,
    ) -> Option<Option<&str>> {
        if self.basic_babylon_influence_before(cutoff)? < 6 {
            return Some(None);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        for (id, card) in self.snapshot["instances"].as_object()? {
            if card["controllerSeat"] != actor || card["lastEntryMethod"] != "sponsor" {
                continue;
            }
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(rule) = basic_superfleet_rule(definition, ruleset) else {
                continue;
            };
            if rule["overrideIsaMilitaryDeclarations"] != true || card["neutralized"] != false {
                continue;
            }
            let (_, sponsor) = self.basic_isa_sponsorship(id, card)?;
            let minimum = rule["discardBelowBabylonInfluence"].as_i64()?;
            if sponsor < cutoff
                && self.basic_superfleet_sponsor_influence(id, card, &rule)? >= minimum
                && !self.basic_superfleet_expires_between(sponsor, cutoff, minimum)?
            {
                return Some(Some(id));
            }
        }
        Some(None)
    }

    pub(crate) fn basic_fleet_military_at(
        &self,
        definition: &Value,
        military: i64,
        turn: u64,
        cutoff: u64,
    ) -> Option<i64> {
        let Some(rule) =
            basic_superfleet_rule(definition, self.snapshot["manifest"]["rulesetId"].as_str()?)
        else {
            return Some(military);
        };
        let members = self.basic_isa_members_at_declaration(turn, Some(cutoff))?;
        let active = self.snapshot["factions"]
            .as_array()?
            .iter()
            .filter(|seat| seat["eliminated"] == false && members.contains(&seat["seatId"]))
            .count();
        military.checked_add(
            rule["militaryPerIsaMember"]
                .as_i64()?
                .checked_mul(i64::try_from(active).ok()?)?,
        )
    }

    fn basic_military_entry(&self, id: &str, card: &Value, kind: &str) -> Option<&Value> {
        let generation = match card["zone"].as_str()? {
            "support" => 2,
            "discard" if card["discardedFromPlay"] == true && card["neutralized"] == true => {
                let casualty_turn = card["neutralizedAtTurn"].as_u64()?;
                let turn = self.snapshot["turn"].as_u64()?;
                if casualty_turn < turn
                    || (casualty_turn == turn && self.snapshot["phase"] == "draw")
                {
                    3
                } else {
                    return None;
                }
            }
            _ => return None,
        };
        let definition = self.basic_sponsored_definition(id, card, generation)?;
        (definition["primaryType"] == kind).then_some(definition)
    }

    pub(crate) fn basic_retired_fleet_leader(&self, id: &str, card: &Value) -> Option<&Value> {
        if card["zone"] != "discard"
            || card["discardedFromPlay"] != true
            || card["neutralized"] != true
            || card.get("rowRevision").is_some()
            || card["normalDamage"] != 0
            || card["severeDamage"] != 0
        {
            return None;
        }
        let turn = self.snapshot["turn"].as_u64()?;
        let injury = card["neutralizedAtTurn"].as_u64()?;
        if injury > turn || (injury == turn && self.snapshot["phase"] != "draw") {
            return None;
        }
        let action = self.last_sponsored_rotation(id)?;
        let definition = self.basic_sponsored_definition(id, card, 3)?;
        (action["key"] == "lead"
            && action["generation"] == 2
            && definition["primaryType"] == "character")
            .then_some(definition)
    }

    pub(crate) fn basic_retired_participant(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_sponsored_definition(id, card, 3)?;
        let injury = card["neutralizedAtTurn"].as_u64()?;
        let turn = self.snapshot["turn"].as_u64()?;
        if card["zone"] != "discard"
            || card["discardedFromPlay"] != true
            || card["neutralized"] != true
            || card.get("rowRevision").is_some()
            || card["lastDamageTurn"] != injury
            || (injury >= turn && (injury != turn || self.snapshot["phase"] != "draw"))
            || definition["primaryType"] != "character"
            || !self.ordinary_combat_involves(id)
        {
            return None;
        }
        Some(definition)
    }

    fn ordinary_combat_involves(&self, id: &str) -> bool {
        self.snapshot["attackHistory"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|attack| {
                matches!(attack["asAbility"].as_str(), Some("diplomacy" | "intrigue"))
                    && ((attack["attackerId"] == id && attack["attackerGeneration"] == 2)
                        || (attack["targetId"] == id && attack["targetGeneration"] == 2))
            })
    }

    pub(crate) fn basic_succession_character(&self, id: &str, card: &Value) -> Option<&Value> {
        let definition = self.basic_sponsored_definition(id, card, 2)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        (definition["primaryType"] == "character"
            && definition["identityClass"] == "limited"
            && definition["personalityKey"].is_string()
            && definition["behaviorRefsByRuleset"][ruleset].is_null()
            && card["normalDamage"] == 0
            && card["severeDamage"] == 0
            && card["neutralized"] == false
            && !self.ordinary_combat_involves(id))
        .then_some(definition)
    }

    pub(crate) fn retired_succession_character(&self, id: &str, card: &Value) -> Option<&Value> {
        if card["zone"] != "removed" || !self.basic_succession_history()?.contains_key(id) {
            return None;
        }
        self.conflict_reversal_retiree(id)
            .map(|(_, definition)| definition)
            .or_else(|| self.basic_succession_character(id, card))
    }

    pub(crate) fn sponsored_character_psi(&self, id: &str, card: &Value) -> Option<i64> {
        let named = self.basic_named_entry(id, card);
        let definition = named.or_else(|| self.basic_sponsored_definition(id, card, 2))?;
        let turn = self.snapshot["turn"].as_u64()?;
        let action_turn = turn.checked_sub(u64::from(self.snapshot["phase"] == "ready"))?;
        let rotated = self.active_lead_record(id).is_some()
            || self.last_sponsored_rotation(id).is_some_and(|action| {
                (action["turn"] == action_turn
                    && self.snapshot["pending"]["resume"]["timing"] != "endReady")
                    || (card["neutralized"] == true && action["key"] == "lead")
            });
        let world_row = card["rowRevision"].as_u64().is_some_and(|revision| {
            self.row_revision_after_world_demotion(id, card) == Some(revision)
        });
        if definition["primaryType"] != "character"
            || ((card["normalDamage"] != 0 || card["severeDamage"] != 0)
                && !self.ordinary_combat_involves(id))
            || !(world_row
                || card["zone"] == "support" && card.get("rowRevision").is_none()
                || card["zone"] == "innerCircle" && (card["rowRevision"] == 1 || named.is_some()))
            || card["rotated"] != rotated
        {
            return None;
        }
        Some(
            definition["printedAbilities"]["psi"]
                .as_i64()
                .unwrap_or(0)
                .max(0),
        )
    }
}

pub(crate) fn enter_sponsored_card(card: &mut Value, actor: &str, turn: u64) {
    card["zone"] = "support".into();
    card["entryGeneration"] = 2.into();
    card["faceDown"] = false.into();
    card["lastEntryMethod"] = "sponsor".into();
    for (key, value) in json!({
        "uncontrolledGlobal":false,"combatRestrictions":[],"neutralizedAtGeneration":null,
        "attackDamageResistUntilEot":0,"ignoreNormalDamageUntilEot":false,
        "purgedAttachedMarks":{},"temporaryMarkGrants":[],"contextualMarkGrants":[],
        "purgedPrintedMarks":{},"textSuppressions":[],"sponsoredAtTurn":turn,"sponsoredBySeat":actor,
    })
    .as_object()
    .expect("entry fields")
    {
        card[key] = value.clone();
    }
}

pub(crate) fn enter_character_attachment(card: &mut Value, actor: &str, turn: u64) {
    enter_sponsored_card(card, actor, turn);
    if let Some(fields) = card.as_object_mut() {
        fields.shift_remove("uncontrolledGlobal");
    }
}

pub(crate) fn basic_flagship_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if definition["primaryType"] != "enhancement"
        || definition["identityClass"] != "limited"
        || definition["subtypes"] != json!(["Fleet"])
        || definition["boldTraits"] != json!(["Flagship."])
    {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    let effect = &rule["enhancement"];
    (rule.as_object()?.len() == 2
        && effect.as_object()?.len() == 4
        && effect["attachTo"] == "fleet"
        && effect["flagshipTransfer"] == "ready"
        && effect["allowNeutralizedHost"] == true
        && effect["maxFleetLeaders"]
            .as_u64()
            .is_some_and(|capacity| capacity > 1))
    .then(|| crate::card_rules::take_rule_field(rule, "enhancement"))?
}

pub(crate) fn basic_credit_chip_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if definition["primaryType"] != "enhancement"
        || definition["subtypes"] != json!(["Character"])
        || !definition["printedRace"].is_null()
        || !definition["boldTraits"].as_array()?.is_empty()
    {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    (*rule == json!({"id":rule["id"],"finalPaymentKind":"chip","enhancement":{"attachTo":"character"}}))
        .then(|| crate::card_rules::take_rule_field(rule, "enhancement"))?
}

pub(crate) fn basic_character_attachment_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if let Some(chip) = basic_credit_chip_rule(definition, ruleset) {
        return Some(chip);
    }
    if definition["primaryType"] != "enhancement"
        || definition["subtypes"] != json!(["Character"])
        || !definition["printedRace"].is_null()
    {
        return None;
    }
    if let Some(effect) =
        crate::resident_entry_choices::character_enhancement_effect(definition, ruleset)
    {
        return Some(effect);
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    let effect = &rule["enhancement"];
    if definition["boldTraits"] == json!([])
        && *rule
            == json!({"id":rule["id"],"enhancement":{
                "attachTo":"character","hostControl":"any","allowNeutralizedHost":true,"hostDiplomacyPerCouncilYes":true
            }})
    {
        return crate::card_rules::take_rule_field(rule, "enhancement");
    }
    if definition["boldTraits"] != json!(["Armor."]) {
        return None;
    }
    let reduction = effect["hostAttackDamageReduction"]
        .as_u64()
        .filter(|value| *value > 0)?;
    (*rule == json!({"id":rule["id"],"enhancement":{"attachTo":"character","hostAttackDamageReduction":reduction}}))
        .then(|| crate::card_rules::take_rule_field(rule, "enhancement"))?
}

pub(crate) fn is_babylon_fleet(definition: &Value) -> bool {
    definition["primaryType"] == "fleet"
        && (definition["printedRace"] == "Babylon 5"
            || definition["subtypes"].as_array().is_some_and(|subtypes| {
                subtypes.iter().any(|subtype| {
                    subtype
                        .as_str()
                        .is_some_and(|name| name.eq_ignore_ascii_case("babylon 5"))
                })
            }))
}

pub(crate) fn basic_babylon_fighters(definition: &Value, ruleset: &str) -> bool {
    if !is_babylon_fleet(definition) {
        return false;
    }
    let Some(behavior) = definition["behaviorRefsByRuleset"][ruleset]
        .as_str()
        .and_then(|id| builtin_rules().ok()?.resolve_behavior(id))
    else {
        return false;
    };
    // Supported conflicts have neither Babylon 5 influence outcomes nor tension reduction.
    *behavior
        == json!({"id":"fleet.babylon-five-fighters","fleet":{
            "sponsorAnyFaction":true,"militaryForBabylonOutcome":3,"anyPlayerSupportLowerTension":true,
        }})
}

pub(crate) fn basic_alliance_fleet_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if !is_babylon_fleet(definition) || definition["boldTraits"] != json!(["ISA."]) {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if *rule
        != json!({"id":"fleet.alliance-fleet","fleet":{
            "sponsorAnyFaction":true,"sponsorRequireIsaMember":true,
            "requireIsaControllerOrTransferDiscard":true,"attackDamageResist":3,
            "militaryWhileLedByMark":{"mark":"destiny","amount":3},
        }})
    {
        return None;
    }
    crate::card_rules::take_rule_field(rule, "fleet")
}

pub(crate) fn basic_victory_fleet_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if !is_babylon_fleet(definition) || definition["boldTraits"] != json!(["ISA."]) {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    (*rule
        == json!({"id":"fleet.victory","fleet":{
            "sponsorAnyFaction":true,"sponsorRequireIsaMember":true,
            "attackResistanceAgainstFleetRaces":{"races":["Drakh","Shadow","Vorlon"],"amount":3},
            "isaAmbassadorRepair":5,"elderConflictOpposition":7,
        }}))
    .then(|| crate::card_rules::take_rule_field(rule, "fleet"))?
}

pub(crate) fn basic_superfleet_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    if !is_babylon_fleet(definition) || definition["boldTraits"] != json!(["ISA."]) {
        return None;
    }
    let rule = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    (*rule
        == json!({"id":"fleet.alliance-superfleet","fleet":{
            "sponsorAnyFaction":true,"sponsorRequireIsaMember":true,"sponsorOtherBabylonFleets":3,
            "militaryPerIsaMember":3,"discardUnlessIsaMember":true,"discardBelowBabylonInfluence":6,
            "overrideIsaMilitaryDeclarations":true,
        }}))
    .then(|| crate::card_rules::take_rule_field(rule, "fleet"))?
}

pub(crate) fn basic_isa_fleet_rule(
    definition: &Value,
    ruleset: &str,
) -> Option<std::borrow::Cow<'static, Value>> {
    basic_alliance_fleet_rule(definition, ruleset)
        .or_else(|| basic_victory_fleet_rule(definition, ruleset))
        .or_else(|| basic_superfleet_rule(definition, ruleset))
}

pub(crate) fn basic_corporation_cost(definition: &Value, ruleset: &str) -> Option<i64> {
    let behavior = builtin_rules()
        .ok()?
        .resolve_behavior(definition["behaviorRefsByRuleset"][ruleset].as_str()?)?;
    if behavior["finalPaymentKind"] != "corporation"
        || behavior["group"]
            .as_object()
            .is_none_or(|group| !group.is_empty())
        || behavior.as_object()?.len() != 3
        || definition["primaryType"] != "group"
        || !definition["printedRace"].is_null()
        || definition["identityClass"] != "multiple"
        || !definition["printedMarks"].as_object()?.is_empty()
        || definition["marksGranted"]
            .as_object()?
            .values()
            .any(|amount| amount != 0)
        || !definition["subtypes"].as_array()?.is_empty()
        || !definition["boldTraits"].as_array()?.is_empty()
        || !definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
        || definition["startingAmbassador"] != false
        || definition["undefinedInfluenceCost"] == true
    {
        return None;
    }
    definition["printedCost"].as_i64().filter(|cost| *cost > 0)
}

pub(crate) fn finite_influence_extension(definition: &Value, ruleset: &str) -> Option<u64> {
    if definition["primaryType"] != "location" {
        return None;
    }
    let reference = definition["behaviorRefsByRuleset"][ruleset].as_str()?;
    let behavior = builtin_rules().ok()?.resolve_behavior(reference)?;
    let sections = behavior.as_object()?;
    let location = behavior["location"].as_object()?;
    if sections.len() != 2 || !sections.contains_key("id") || location.len() != 1 {
        return None;
    }
    location
        .get("finiteInfluenceExtension")?
        .as_u64()
        .filter(|turns| (1..crate::MAX_SAFE_INTEGER).contains(turns))
}

pub(crate) fn basic_sponsorship_cost(
    definition: &Value,
    ruleset: &str,
    race: &Value,
) -> Option<i64> {
    let card_type = definition["primaryType"].as_str()?;
    if card_type == "group" {
        return basic_corporation_cost(definition, ruleset)
            .or_else(|| crate::resident_event::tension_reversal_group_cost(definition, ruleset))
            .or_else(|| {
                crate::resident_ability_actions::rotate_boost_group_cost(definition, ruleset)
            })
            .or_else(|| {
                crate::resident_ability_actions::forced_rotation_group_cost(
                    definition, ruleset, race,
                )
            })
            .or_else(|| {
                crate::resident_ability_actions::aura_group_cost(definition, ruleset, race)
            });
    }
    let character_attachment = basic_character_attachment_rule(definition, ruleset).is_some();
    let attachment = character_attachment || basic_flagship_rule(definition, ruleset).is_some();
    let isa_fleet = basic_isa_fleet_rule(definition, ruleset).is_some();
    let babylon_fleet = isa_fleet || basic_babylon_fighters(definition, ruleset);
    let finite_extension = finite_influence_extension(definition, ruleset).is_some();
    let mode_fleet = crate::resident_fleet_mode::is_sponsor_mode_fleet(definition, ruleset);
    let keep_ability =
        crate::resident_entry_choices::is_keep_ability_character(definition, ruleset);
    let printed_action =
        crate::resident_ability_actions::is_printed_ability_character(definition, ruleset);
    let ability_any_race = crate::resident_ability_actions::ability_any_race(definition, ruleset);
    let supported_bold_traits = definition["boldTraits"]
        .as_array()
        .is_some_and(Vec::is_empty)
        || finite_extension && definition["boldTraits"] == json!(["Brakiri Homeworld."])
        || keep_ability && definition["boldTraits"] == json!(["Llort."])
        || crate::resident_ability_actions::supported_ability_traits(definition, ruleset);
    if (!attachment && !matches!(card_type, "fleet" | "character" | "location"))
        || definition["startingAmbassador"] == true
        || (!character_attachment
            && !babylon_fleet
            && !mode_fleet
            && !keep_ability
            && !ability_any_race
            && definition["printedRace"] != *race
            && !(finite_extension && definition["raceRestricted"] != true))
        || !matches!(
            definition["identityClass"].as_str(),
            Some("multiple" | "limited")
        )
        || (!attachment
            && !babylon_fleet
            && !finite_extension
            && !mode_fleet
            && !keep_ability
            && !printed_action
            && !definition["behaviorRefsByRuleset"][ruleset].is_null()
            && crate::resident_replacement::named_replacement_names(definition, ruleset).is_none())
        || !definition["printedMarks"].as_object()?.is_empty()
        || definition["marksGranted"]
            .as_object()?
            .values()
            .any(|amount| amount != 0)
        || (!attachment
            && ((!babylon_fleet && !definition["subtypes"].as_array()?.is_empty())
                || (!isa_fleet && !supported_bold_traits)))
        || (!definition["normalizedTraits"]
            .as_array()
            .is_none_or(Vec::is_empty)
            && !isa_fleet
            && !crate::resident_replacement::named_replacement_setup_traits(definition, ruleset))
        || definition["undefinedInfluenceCost"] == true
    {
        return None;
    }
    definition["printedCost"]
        .as_i64()
        .filter(|cost| *cost > 0 || (*cost == 0 && card_type == "character"))?
        .checked_mul(crate::resident_ability_actions::sponsor_cost_factor(
            definition, ruleset, race,
        ))
}

pub(crate) fn sponsorship_construction_discount(record: &Value) -> Option<i64> {
    match record.get("constructionDiscount") {
        None => Some(0),
        Some(value) => value.as_i64().filter(|amount| *amount > 0),
    }
}

pub(crate) fn sponsorship_race_discount(record: &Value) -> Option<i64> {
    match record.get("raceDiscount") {
        None => Some(0),
        Some(value) => value.as_i64().filter(|amount| *amount > 0),
    }
}

pub(crate) fn sponsorship_body(record: &Value) -> Result<Value, ()> {
    let mut body = record.clone();
    body.as_object_mut()
        .ok_or(())?
        .remove("constructionDiscount");
    body.as_object_mut().ok_or(())?.remove("raceDiscount");
    Ok(body)
}

impl ResidentMatch {
    pub(crate) fn construction_discount(&self, actor: &str, definition: &Value) -> Option<i64> {
        self.construction_sources(actor, definition)?
            .into_iter()
            .try_fold(0i64, |total, source| {
                total.checked_add(source.tokens.checked_mul(source.amount)?)
            })
    }

    pub(crate) fn construction_source_ids(&self, actor: &str, definition: &Value) -> Vec<String> {
        self.construction_sources(actor, definition)
            .unwrap_or_default()
            .into_iter()
            .filter(|source| source.tokens > 0)
            .map(|source| source.id)
            .collect()
    }

    pub(crate) fn explain_construction_discounts(&self) -> Option<()> {
        let instances = self.snapshot.get("instances")?.as_object()?;
        if self.event_catalog.is_none() {
            let tokens = instances.values().any(|card| {
                card.get("constructionTokens")
                    .is_some_and(|value| value != &Value::Null && value != 0)
            });
            let recorded = self
                .snapshot
                .get("ongoingSponsorships")
                .and_then(Value::as_array)
                .is_some_and(|rows| {
                    rows.iter()
                        .any(|row| row.get("constructionDiscount").is_some())
                });
            return (!tokens && !recorded).then_some(());
        }
        let mut sources = Vec::new();
        for (id, card) in instances {
            if let Some(source) = self.construction_source(id, card)? {
                sources.push(source);
            }
        }
        let sponsorships = self
            .snapshot
            .get("ongoingSponsorships")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut notices = Vec::new();
        for event in self
            .snapshot
            .get("events")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some((name, count)) = event["summary"].as_str().and_then(construction_notice)
            else {
                continue;
            };
            let sequence = event["sequence"].as_u64()?;
            let matches: Vec<_> = sources
                .iter()
                .filter(|source| source.name == name)
                .map(|source| source.id.as_str())
                .collect();
            let [id] = matches.as_slice() else {
                return None;
            };
            notices.push((sequence, *id, i64::try_from(count).ok()?));
        }
        let recorded = sponsorships
            .iter()
            .any(|record| record.get("constructionDiscount").is_some());
        if sources.is_empty() && notices.is_empty() && !recorded {
            return Some(());
        }
        let mut steps = Vec::new();
        for (sequence, id, count) in notices {
            steps.push((sequence, 0u8, id, Some(count)));
        }
        for record in sponsorships {
            let sequence = record["sequence"].as_u64()?;
            let target = record["targetId"].as_str()?;
            steps.push((sequence, 1u8, target, None));
        }
        steps.sort_by_key(|step| (step.0, step.1));
        if steps.windows(2).any(|pair| pair[0].0 == pair[1].0) {
            return None;
        }
        let mut pools = std::collections::HashMap::new();
        for (sequence, kind, id, count) in steps {
            if kind == 0 {
                pools.insert(id, count?);
                continue;
            }
            let record = sponsorships
                .iter()
                .find(|record| record["sequence"].as_u64() == Some(sequence))?;
            let actor = record["actor"].as_str()?;
            let definition = self
                .event_catalog
                .as_ref()?
                .get(instances.get(id)?["definitionId"].as_str()?)?;
            let mut discount = 0i64;
            let mut spent = Vec::new();
            for source in sources.iter().filter(|source| source.actor == actor) {
                if !source.applies_to(definition) {
                    continue;
                }
                let tokens = pools.get(source.id.as_str()).copied().unwrap_or(0);
                discount = discount.checked_add(tokens.checked_mul(source.amount)?)?;
                spent.push(source.id.as_str());
            }
            if sponsorship_construction_discount(record)? != discount {
                return None;
            }
            for id in spent {
                pools.insert(id, 0);
            }
        }
        sources
            .iter()
            .all(|source| pools.get(source.id.as_str()).copied().unwrap_or(0) == source.tokens)
            .then_some(())
    }

    fn construction_sources(
        &self,
        actor: &str,
        definition: &Value,
    ) -> Option<Vec<ConstructionSource>> {
        let instances = self.snapshot.get("instances")?.as_object()?;
        let mut sources = Vec::new();
        for (id, card) in instances {
            if card["controllerSeat"] != actor {
                continue;
            }
            let Some(source) = self.construction_source(id, card)? else {
                continue;
            };
            if source.applies_to(definition) {
                sources.push(source);
            }
        }
        Some(sources)
    }

    fn construction_source(&self, id: &str, card: &Value) -> Option<Option<ConstructionSource>> {
        if !crate::resident_event::in_play(card) || crate::resident_event::text_blanked(card) {
            return Some(None);
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let Some(definition) = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)
        else {
            return Some(None);
        };
        let Some(behavior_id) = definition["behaviorRefsByRuleset"][ruleset].as_str() else {
            return Some(None);
        };
        let Some(behavior) = builtin_rules().ok()?.resolve_behavior(behavior_id) else {
            return Some(None);
        };
        let Some(discount) = behavior.get("constructionDiscount") else {
            return Some(None);
        };
        // A captured location's discount depends on capture rules the port
        // does not read, so it is refused rather than guessed.
        if definition["primaryType"] == "location" && card["capturedFromSeat"].is_string() {
            return None;
        }
        let amount = discount["amount"].as_i64().filter(|amount| *amount > 0)?;
        let tokens = match card.get("constructionTokens") {
            None | Some(Value::Null) => 0,
            Some(value) => value.as_i64().filter(|tokens| *tokens >= 0)?,
        };
        Some(Some(ConstructionSource {
            id: id.to_owned(),
            actor: card["controllerSeat"].as_str()?.to_owned(),
            name: definition["name"].as_str()?.to_owned(),
            amount,
            fleets_only: discount["fleetsOnly"] == true,
            tokens,
        }))
    }
}

struct ConstructionSource {
    id: String,
    actor: String,
    name: String,
    amount: i64,
    fleets_only: bool,
    tokens: i64,
}

impl ConstructionSource {
    fn applies_to(&self, definition: &Value) -> bool {
        !self.fleets_only || definition["primaryType"] == "fleet"
    }
}

fn construction_notice(summary: &str) -> Option<(&str, u64)> {
    let (name, count) = summary.rsplit_once(" has ")?;
    let count = count.strip_suffix(" construction tokens.")?.parse().ok()?;
    Some((name, count))
}

pub(crate) fn sponsorship_records(
    actor: &str,
    target: &str,
    definition: &str,
    sequence: u64,
    cost: i64,
    turn: u64,
) -> [Value; 2] {
    [
        json!({"definitionId":definition,"playerSeat":actor,"turn":turn}),
        json!({"actor":actor,"targetId":target,"generation":2,"definitionId":definition,"sequence":sequence,"paid":cost}),
    ]
}

pub(crate) fn marked_sponsorships(count: usize) -> Value {
    let mut keys = Vec::new();
    for index in 0..count {
        for prefix in ["granted:", "reacted:", ""] {
            keys.push(format!("{prefix}sponsor:{index}"));
        }
    }
    keys.sort();
    json!(keys)
}

pub(crate) fn sponsorship_actor(action: &Value) -> Value {
    json!({
        "actor":action["actor"],"id":action["id"],"generation":action["generation"],
        "kind":"sponsor","paymentKey":action["paymentKey"],
    })
}

pub(crate) fn response_prompt(
    chooser: &str,
    action: Option<&Value>,
    sequence: u64,
    serial: u64,
) -> Value {
    let mut prompt = empty_response_prompt(chooser, "characterSponsored", sequence, serial);
    if let Some(action) = action.filter(|action| action["actor"] == chooser) {
        prompt["resume"]["characterActionActor"] = sponsorship_actor(action);
    }
    prompt
}

pub(crate) fn empty_response_prompt(
    chooser: &str,
    trigger: &str,
    sequence: u64,
    serial: u64,
) -> Value {
    json!({
        "chooserSeat":chooser,"kind":"response","optional":true,"visibility":"public",
        "prompt":"You may reveal a contingency.","publicPrompt":"A response window is open.",
        "options":[{"id":"decline","label":"Continue"}],"min":1,"max":1,
        "resume":{"flow":"response","trigger":trigger,"entries":{}},
        "decisionId":format!("dec-{sequence}-{serial}"),
    })
}

#[test]
fn discard_retrieval_uses_the_public_response_format() {
    assert_eq!(
        empty_response_prompt("b", "discardRetrieve", 50, 930),
        json!({
            "chooserSeat":"b","kind":"response","optional":true,"visibility":"public",
            "prompt":"You may reveal a contingency.","publicPrompt":"A response window is open.",
            "options":[{"id":"decline","label":"Continue"}],"min":1,"max":1,
            "resume":{"flow":"response","trigger":"discardRetrieve","entries":{}},
            "decisionId":"dec-50-930"
        })
    );
}
