use crate::deck_validation::builtin_rules;
use crate::match_random::MatchRandom;
use crate::resident_action_start::FirstAction;
use crate::resident_opening::Opening;
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Eq)]
enum TransferWindow {
    BeforeEffects,
    BeforeSustain,
    AfterReady,
}

impl TransferWindow {
    fn parse(value: &Value) -> Option<Self> {
        match value.as_str()? {
            "readyStart" => Some(Self::BeforeEffects),
            "ready" => Some(Self::BeforeSustain),
            "endReady" => Some(Self::AfterReady),
            _ => None,
        }
    }

    fn timing(self) -> &'static str {
        match self {
            Self::BeforeEffects => "readyStart",
            Self::BeforeSustain => "ready",
            Self::AfterReady => "endReady",
        }
    }
}

struct RankedSeat {
    index: usize,
    id: String,
    name: String,
    rating: i64,
    abilities: [i64; 4],
    tie: u32,
}

pub(crate) struct FirstConflict {
    ranked: Vec<RankedSeat>,
    cursor: usize,
    declarations: Vec<Value>,
    action: Option<FirstAction>,
}

impl FirstConflict {
    pub(crate) fn starts_with_forced_pass(&self) -> bool {
        self.action
            .as_ref()
            .is_some_and(FirstAction::is_forced_pass)
    }
}

pub(crate) enum StartPlan {
    Unsupported,
    InvalidRandom,
    Ready(FirstConflict),
}

pub(crate) fn expire_basic_card(card: &mut Value) {
    for (field, value) in json!({
        "combatRestrictions":[],"textSuppressions":[],"temporaryMarkGrants":[],
        "cannotBeAttackedUntilEot":false,"halfDamageWhenAttackedUntilEot":false,
        "halfDamageAbilityFilterUntilEot":null,"attackDamageResistUntilEot":0,
        "attackOutgoingBonusUntilEot":0,"ignoreNormalDamageUntilEot":false,
        "normalDamageRemovedThisTurn":0,"resolutionDouble":false,
    })
    .as_object()
    .expect("card cleanup fields")
    {
        card[field] = value.clone();
    }
}

pub(crate) fn printed_conflict_traits(definition: &Value) -> Option<Vec<&str>> {
    let mut traits = Vec::new();
    for entry in definition["boldTraits"].as_array()? {
        let name = entry.as_str()?;
        if name.is_empty()
            || !name.split_ascii_whitespace().all(|word| {
                let word = word.trim_end_matches('.');
                word.eq_ignore_ascii_case("Crusade")
                    || word.eq_ignore_ascii_case("Legacy")
                    || word.eq_ignore_ascii_case("ISA")
            })
        {
            return None;
        }
        if !traits.contains(&name) {
            traits.push(name);
        }
    }
    Some(traits)
}

// On a pristine board the basic conflict form has no admission conditions,
// target preview, printed-text side effects or additional payment.
pub(crate) fn basic_conflict(definition: &Value, rule: &Value) -> bool {
    definition["primaryType"] == "conflict"
        && matches!(
            definition["identityClass"].as_str(),
            Some("multiple" | "limited" | "unique")
        )
        && definition["identityKey"].is_string()
        && definition["personalityKey"].is_null()
        && printed_conflict_traits(definition).is_some_and(|traits| {
            let isa = traits.iter().any(|entry| {
                entry.split_ascii_whitespace()
                    .any(|word| word.trim_end_matches('.').eq_ignore_ascii_case("ISA"))
            });
            (!isa || crate::resident_conflict_resolution::supports_global_enhancement_conversion(rule))
                && (traits.is_empty()
                    || crate::resident_conflict_resolution::printed_conflict_operations(
                        &rule["conflict"],
                        &rule["conflict"]["onWin"],
                    ).is_some())
        })
        && definition["printedMarks"]
            .as_object()
            .is_some_and(serde_json::Map::is_empty)
        && rule.as_object().is_some_and(|sections| {
            sections.get("id").is_some_and(Value::is_string)
                && sections.iter().all(|(name, section)| match name.as_str() {
                    "id" | "conflict" => true,
                    "enhancement" => {
                        (rule["conflict"]["targetAnyInPlay"] == true
                            && crate::resident_conflict_resolution::supports_attached_host_blanking(
                                section,
                            ))
                            || crate::resident_conflict_resolution::supports_faction_enhancement_conversion(rule)
                            || crate::resident_conflict_resolution::supports_global_enhancement_conversion(rule)
                    }
                    "aftermath" => crate::resident_conflict_resolution::supports_inert_faction_aftermath_conversion(rule),
                    _ => false,
                })
        })
        && rule["conflict"]["war"] == false
        && rule["conflict"]["multiSide"] == false
        && (matches!(
            rule["conflict"]["conflictType"].as_str(),
            Some("diplomacy" | "intrigue" | "psi" | "military" | "leadership")
        ) || (rule["conflict"]["conflictType"] == "untyped"
            && rule["conflict"]["chooseAlternateParticipation"] == true
            && rule["conflict"]["allowAlternateParticipation"].as_array().is_some_and(|abilities| !abilities.is_empty())
            && crate::resident_conflict_resolution::supports_printed_faction_reward(&rule["conflict"])))
        && rule["conflict"].as_object().is_some_and(|fields| {
            fields.iter().all(|(key, value)| match key.as_str() {
                "conflictType"
                | "resolveFirst"
                | "rewardMargin"
                | "multiSide"
                | "war"
                | "automaticOpposition" => true,
                "automaticOppositionFrom" => matches!(value.as_str(), Some("shadowInfluence" | "maxShadowVorlon")),
                // TypeScript reads this flag when filtering conflict recovery.
                // It does not change ordinary Military targeting or participation.
                "unrestrictedParticipation" => value.is_boolean(),
                "targetlessMilitary" => value.is_boolean() && rule["conflict"]["conflictType"] == "military",
                "discardUnlessConverted" => value == true
                    && (crate::resident_conflict_resolution::supports_faction_enhancement_conversion(rule)
                        || crate::resident_conflict_resolution::supports_global_enhancement_conversion(rule)
                        || crate::resident_conflict_resolution::supports_inert_faction_aftermath_conversion(rule)),
                "cosmicOutcome" => match value.as_str() {
                    Some("arrogant") => crate::resident_conflict_resolution::printed_conflict_operations(
                        &rule["conflict"], &rule["conflict"]["onWin"],
                    ).is_some_and(|operations| operations.has_arrogant_reward()),
                    Some("database") => crate::resident_conflict_resolution::supports_global_enhancement_conversion(rule),
                    Some("attack-babylon") => rule["conflict"]["targetlessMilitary"] == true
                        && crate::resident_conflict_resolution::printed_conflict_operations(
                            &rule["conflict"], &rule["conflict"]["onWin"],
                        ).is_some(),
                    _ => false,
                },
                "forbidConvertedNameInPlay" => value.as_str().is_some_and(|name| !name.is_empty())
                    && crate::resident_conflict_resolution::supports_global_enhancement_conversion(rule),
                "targetFaction" => {
                    crate::resident_conflict_resolution::supports_printed_faction_reward(
                        &rule["conflict"],
                    )
                }
                "validateTargetEntries" => value == true
                    && (crate::resident_conflict_resolution::supports_printed_faction_reward(
                        &rule["conflict"],
                    ) || crate::resident_conflict_resolution::printed_margin_operations(&rule["conflict"]).is_some()),
                "chooseAlternateParticipation" => rule["conflict"]["conflictType"] == "untyped" && value == true,
                "allowAlternateParticipation" => rule["conflict"]["conflictType"] == "untyped"
                    && value.as_array().is_some_and(|abilities| {
                        abilities.iter().all(|ability| ability.as_str()
                            .and_then(crate::resident_event::static_ability).is_some())
                    }),
                "onLose" => crate::resident_conflict_resolution::printed_conflict_operations(
                        &rule["conflict"], value,
                    ).is_some(),
                "onWin" => value
                    .as_array()
                    .is_some_and(|ops| ops.iter().all(|op| op["op"].is_string())),
                "winMarginOps" => crate::resident_conflict_resolution::printed_margin_operations(&rule["conflict"]).is_some(),
                "cannotAttackTurnsPerMargin" => value.as_u64().is_some_and(|divisor| divisor > 0),
                "forbidEventsIfWonBy" | "forbidCharacterSponsorIfWonBy" => value.as_i64().is_some_and(|margin| margin >= 0),
                "forbidOthersInitiateIfWon" => value == true,
                "skipActionRoundIfWon" => value == true,
                "bonusGainInfluenceIfWonBy" => value.as_i64().is_some_and(|margin| margin >= 0)
                    && crate::resident_conflict_resolution::printed_conflict_loss(&rule["conflict"]).is_some(),
                "offerReturnConflictToHandIfMargin" => value.as_i64().is_some_and(|n| n > 0),
                "allowAlternateOpposition" => value.as_array().is_some_and(|abilities| {
                    rule["conflict"]["conflictType"] == "psi"
                        && abilities.iter().all(|ability| ability == "intrigue")
                }),
                "requireDrakhFaction" | "targetAnyInPlay" | "forbidSustainIfWon" => value == true,
                "requireFactionMarks" =>
                    crate::resident_conflict_resolution::elder_mark_requirement(value),
                "forbidOwnFactionMarks" => value.as_object().is_some_and(|fields| fields.len() == 1)
                    && matches!(value["mark"].as_str(), Some("shadow" | "vorlon")),
                _ => false,
            })
        })
}

fn neutralization_count(history: Option<&Value>, seat: &str, turn: u64) -> Option<u64> {
    let Some(history) = history else {
        return Some(0);
    };
    let mut ids = HashSet::new();
    for row in history.as_array()? {
        if row["turn"].as_u64()? == turn && row["seatId"].as_str()? == seat {
            ids.insert(row["id"].as_str()?);
        }
    }
    u64::try_from(ids.len()).ok()
}

impl ResidentMatch {
    /// Finish ordinary Draw and prepare the next turn for supported boards.
    /// The caller owns rollback until the next choice can be quoted.
    pub(crate) fn begin_next_basic_turn(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
        world_frame: Option<&crate::resident_rule_choice::RuleCommandFrame<'_>>,
    ) -> Result<bool, KernelError> {
        let turn = self.snapshot["turn"].as_u64().expect("validated turn") + 1;
        let finished_turn = turn - 1;
        let (sequence, serial) = match self.settle_world_obligations(
            actor,
            finished_turn,
            sequence,
            serial,
            world_frame,
        ) {
            Some(crate::resident_world::WorldTurnSettlement::Resolved { sequence, serial }) => {
                (sequence, serial)
            }
            Some(crate::resident_world::WorldTurnSettlement::Paused) => return Ok(true),
            None => return Ok(false),
        };
        let (Some(victory_power), Some(major_margin)) = (
            self.snapshot["manifest"]["victoryPower"].as_i64(),
            self.snapshot["manifest"]["majorMargin"].as_i64(),
        ) else {
            return Ok(false);
        };
        let instances = self.snapshot["instances"]
            .as_object()
            .expect("validated instances");
        let catalog = self.event_catalog.as_deref().expect("validated catalog");
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .expect("validated ruleset");

        let mut sponsored_characters = Vec::new();

        for (id, card) in instances.iter().filter(|(id, card)| {
            card["zone"] == "support"
                || (card["zone"] == "innerCircle"
                    && self.snapshot["factions"].as_array().is_some_and(|seats| {
                        seats
                            .iter()
                            .all(|seat| seat["ambassadorInstanceId"] != id.as_str())
                    }))
        }) {
            if self.basic_hidden_vote_contingency(id, card).is_some()
                || self.basic_ballot_aftermath_entry(id, card).is_some()
                || self.retained_event_state(id, card).is_some()
                || self.persistent_basic_conflict(id)
            {
                continue;
            }
            let supported = self.is_crusade_host(id, card)
                && card["definitionId"]
                    .as_str()
                    .and_then(|id| catalog.get(id))
                    .and_then(|definition| {
                        crate::resident_crusade::basic_crusade_host(definition, ruleset)
                    })
                    .is_some();
            if supported {
                continue;
            }
            if let Some(psi) = self.sponsored_character_psi(id, card) {
                let psi = if card["neutralized"] == true {
                    0
                } else {
                    psi.saturating_sub(card["normalDamage"].as_i64().unwrap_or(0))
                        .max(0)
                };
                sponsored_characters.push((id.clone(), psi));
            } else if self.basic_attached_flagship(id, card).is_none()
                && self
                    .basic_attached_character_enhancement(id, card)
                    .is_none()
                && self.basic_sponsored_fleet(id, card).is_none()
                && self.basic_sponsored_location(id, card).is_none()
                && self.basic_sponsored_group(id, card).is_none()
            {
                return Ok(false);
            }
        }
        let Some(mut ranked) = self.rank_basic_ready()? else {
            return Ok(false);
        };
        let mut power = Vec::new();
        for seat in self.snapshot["factions"]
            .as_array()
            .expect("validated seats")
        {
            let rating = seat["influenceRating"].as_i64().expect("validated rating");
            let Some(total) = seat["powerBonus"]
                .as_i64()
                .and_then(|bonus| rating.checked_add(bonus))
                .filter(|total| *total <= MAX_SAFE_INTEGER as i64)
            else {
                return Ok(false);
            };
            power.push(total);
        }
        if sequence
            .checked_add(1 + ranked.len() as u64)
            .is_none_or(|end| end > MAX_SAFE_INTEGER)
            || serial
                .checked_add(ranked.len() as u64)
                .is_none_or(|end| end >= MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("round counters"));
        }
        let ignores = |actor: &str, target: &str| {
            crate::resident_event::ignores_player_power(&self.snapshot, actor, target)
        };
        let mut winners = Vec::new();
        for index in 0..power.len() {
            let Some(seat) = ranked.iter().find(|seat| seat.index == index) else {
                return Ok(false);
            };
            if self.snapshot["factions"][index]["standardVictoryEligible"] != true
                || ignores(&seat.id, &seat.id)
            {
                continue;
            }
            let own = power[index];
            let rivals = ranked
                .iter()
                .filter(|other| other.index != index && !ignores(&seat.id, &other.id));
            let nearest = rivals.map(|other| power[other.index]).max();
            if nearest.is_some_and(|other| own <= other) {
                continue;
            }
            if own >= victory_power {
                let major = nearest.is_none_or(|other| own - other >= major_margin);
                winners.push((seat, if major { "major-margin" } else { "standard" }));
            } else if self.snapshot["babylon5Influence"] == 20 {
                winners.push((seat, "babylon-5"));
            }
        }
        // TypeScript emits standard candidates before Babylon 5 candidates.
        winners.sort_by_key(|(_, method)| *method == "babylon-5");

        self.apply_due_power_bonuses()?;
        if !self.settle_scheduled_influence(finished_turn)? {
            return Ok(false);
        }
        let Some(printed_expired) = self.expire_printed_abilities(finished_turn) else {
            return Ok(false);
        };
        if self.expire_retained_events(finished_turn).is_none() {
            return Ok(false);
        }
        for field in [
            "hostBoostUses",
            "delayedCharacterDamage",
            "borrowedDiscardCharacters",
        ] {
            self.snapshot[field] = json!([]);
        }
        let mut rules = self.snapshot["turnRules"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        rules.retain(|rule| rule["endTurn"].as_u64().is_some_and(|end| end >= turn));
        self.snapshot["turnRules"] = Value::Array(rules);
        self.snapshot["conflictPolicies"] = json!([]);
        for card in self.snapshot["instances"]
            .as_object_mut()
            .expect("validated instances")
            .values_mut()
        {
            expire_basic_card(card);
        }
        if self.snapshot["participationHistory"].is_array() {
            self.snapshot["participationHistory"] = json!([]);
        }
        if self.snapshot["neutralizationHistory"].is_array() {
            self.snapshot["neutralizationHistory"] = json!([]);
        }
        if !winners.is_empty() {
            self.snapshot["cursor"] = ranked.len().into();
            self.snapshot["pending"] = Value::Null;
            self.snapshot["nextSerial"] = serial.into();
            self.snapshot["status"] = "finished".into();
            self.snapshot["phase"] = "finished".into();
            self.snapshot["winners"] = json!(
                winners
                    .iter()
                    .map(|(seat, method)| { json!({"seatId":seat.id,"method":method}) })
                    .collect::<Vec<_>>()
            );
            let summary = winners
                .iter()
                .map(|(seat, method)| format!("{} ({method})", seat.name))
                .collect::<Vec<_>>()
                .join(", ");
            self.append_public_event(actor, format!("Victory: {summary}."), sequence + 1);
            return Ok(true);
        }
        if printed_expired {
            let Some(restored) = self.rank_basic_ready()? else {
                return Ok(false);
            };
            ranked = restored;
        }
        for (id, psi) in sponsored_characters {
            let card = &mut self.snapshot["instances"][&id];
            card["beginningTurnPsi"] = json!({"turn":turn,"generation":2,"value":psi});
        }
        for entry in &ranked {
            let seat = &mut self.snapshot["factions"][entry.index];
            seat["appliedInfluence"] = 0.into();
            seat["continuityApplication"] = json!({"turn":turn,"applied":0});
            seat["beginningTurnRating"] = json!({"turn":turn,"rating":entry.rating});
            seat["restrictedRestorations"] = json!([]);
            let id = seat["ambassadorInstanceId"]
                .as_str()
                .expect("validated ambassador")
                .to_owned();
            let card = &mut self.snapshot["instances"][&id];
            if card["zone"] == "innerCircle" {
                card["beginningTurnPsi"] = json!({"turn":turn,"generation":card["entryGeneration"],"value":entry.abilities[2]});
            }
        }
        self.snapshot["turn"] = turn.into();
        if !self.activate_scheduled_influence(turn)? {
            return Ok(false);
        }
        if self.snapshot["forbidSustainUntilTurn"]
            .as_u64()
            .is_some_and(|end| turn > end)
        {
            self.snapshot["forbidSustainUntilTurn"] = Value::Null;
        }
        self.expire_conflict_play_restrictions(turn);
        if self.snapshot["relations"]
            .as_array()
            .is_some_and(|relations| relations.iter().any(|relation| relation["kind"] == "war"))
        {
            self.snapshot["warObservedTurn"] = turn.into();
        }
        self.snapshot["phase"] = "ready".into();
        self.snapshot["substep"] = "sustain".into();
        self.snapshot["cursor"] = ranked.len().into();
        self.snapshot["readyResourcesOpen"] = true.into();
        let seats = self.basic_ready_seats()?;
        if self.prompt_basic_flagship_transfer(
            TransferWindow::BeforeEffects,
            &seats,
            sequence,
            serial,
        )? {
            return Ok(true);
        }
        self.apply_basic_ready_effects(actor, sequence, serial)
    }

    /// Apply the end-of-turn For the Good adjustment before the next turn starts.
    pub(crate) fn settle_scheduled_influence(&mut self, turn: u64) -> Result<bool, KernelError> {
        let history = self.snapshot.get("neutralizationHistory").cloned();
        let factions = self
            .snapshot
            .get_mut("factions")
            .and_then(Value::as_array_mut)
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        for seat in factions {
            let seat_id = seat["seatId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("faction"))?
                .to_owned();
            let existing = match seat.get("scheduledInfluence") {
                None => Vec::new(),
                Some(rows) => {
                    let Some(rows) = rows.as_array() else {
                        return Ok(false);
                    };
                    rows.clone()
                }
            };
            let mut kept = Vec::with_capacity(existing.len());
            for mut row in existing {
                let Some(kind) = crate::resident_event::classify_scheduled_influence(&row) else {
                    return Ok(false);
                };
                let grant_turn = row["turn"]
                    .as_u64()
                    .ok_or(KernelError::InvalidSnapshot("scheduled influence"))?;
                let end_turn = row["endTurn"].as_u64().unwrap_or(grant_turn);
                if matches!(
                    kind,
                    crate::resident_event::ScheduledInfluenceState::Activated { .. }
                ) && end_turn == turn
                    && row.get("purpose").is_none()
                    && row["suspended"] != true
                {
                    let remaining = row["remaining"]
                        .as_i64()
                        .ok_or(KernelError::InvalidSnapshot("scheduled influence"))?;
                    let current = seat["temporaryInfluence"]
                        .as_i64()
                        .ok_or(KernelError::InvalidSnapshot("temporary influence"))?;
                    let next = current.checked_sub(remaining).filter(|next| *next >= 0);
                    let Some(next) = next else {
                        return Ok(false);
                    };
                    seat["temporaryInfluence"] = next.into();
                    continue;
                }
                if let crate::resident_event::ScheduledInfluenceState::Pending {
                    neutralization_turn,
                } = kind
                {
                    if neutralization_turn == turn {
                        let count = neutralization_count(history.as_ref(), &seat_id, turn);
                        let Some(count) = count else {
                            return Ok(false);
                        };
                        let amount = row["amount"]
                            .as_u64()
                            .ok_or(KernelError::InvalidSnapshot("scheduled influence"))?;
                        let Some(amount) = count
                            .checked_mul(2)
                            .and_then(|bonus| amount.checked_add(bonus))
                            .filter(|amount| *amount <= MAX_SAFE_INTEGER)
                        else {
                            return Ok(false);
                        };
                        row["amount"] = amount.into();
                        row.as_object_mut()
                            .ok_or(KernelError::InvalidSnapshot("scheduled influence"))?
                            .shift_remove("neutralizationsAtEndTurn");
                    }
                }
                kept.push(row);
            }
            seat["scheduledInfluence"] = Value::Array(kept);
        }
        Ok(true)
    }

    fn finite_influence_extensions(&self, turn: u64) -> Option<Vec<u64>> {
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str();
        let factions = self.snapshot["factions"].as_array()?;
        factions
            .iter()
            .map(|seat| {
                let new_grants = seat["scheduledInfluence"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|row| {
                        row["turn"] == turn
                            && row.get("sourceId").is_none()
                            && row["activated"] != true
                    });
                if !new_grants {
                    return Some(0);
                }
                let ruleset = ruleset?;
                let catalog = self.event_catalog.as_deref()?;
                let seat_id = seat["seatId"].as_str()?;
                self.snapshot["instances"]
                    .as_object()?
                    .values()
                    .filter(|card| {
                        card["controllerSeat"] == seat_id
                            && matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                            && !crate::resident_event::text_blanked(card)
                    })
                    .try_fold(0u64, |total, card| {
                        let definition = catalog.get(card["definitionId"].as_str()?)?;
                        let extension = crate::resident_sponsorship::finite_influence_extension(
                            definition, ruleset,
                        )
                        .unwrap_or(0);
                        total.checked_add(extension)
                    })
            })
            .collect()
    }

    /// Activate newly due allowances and replenish unexpired finite allowances.
    pub(crate) fn activate_scheduled_influence(&mut self, turn: u64) -> Result<bool, KernelError> {
        let Some(extensions) = self.finite_influence_extensions(turn) else {
            return Ok(false);
        };
        let factions = self
            .snapshot
            .get_mut("factions")
            .and_then(Value::as_array_mut)
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        for (seat, extension) in factions.iter_mut().zip(extensions) {
            let mut added = 0i64;
            let Some(rows) = seat
                .get_mut("scheduledInfluence")
                .and_then(Value::as_array_mut)
            else {
                continue;
            };
            for row in rows.iter_mut() {
                let grant_turn = row["turn"]
                    .as_u64()
                    .ok_or_else(|| KernelError::InvalidSnapshot("scheduled influence"))?;
                let stage = crate::resident_event::classify_scheduled_influence(row);
                let remaining = match stage {
                    Some(crate::resident_event::ScheduledInfluenceState::Resolved)
                        if grant_turn == turn =>
                    {
                        0
                    }
                    Some(crate::resident_event::ScheduledInfluenceState::Activated {
                        remaining,
                    }) if grant_turn < turn
                        && row.get("sourceId").is_none()
                        && row["endTurn"].as_u64().is_some_and(|end| turn <= end) =>
                    {
                        remaining
                    }
                    _ => continue,
                };
                if row.get("purpose").is_some() {
                    continue;
                }
                let amount = row["amount"]
                    .as_u64()
                    .ok_or(KernelError::InvalidSnapshot("scheduled influence"))?;
                let Some(amount) = i64::try_from(amount).ok().filter(|amount| {
                    u64::try_from(*amount).is_ok_and(|amount| amount <= MAX_SAFE_INTEGER)
                }) else {
                    return Ok(false);
                };
                let remaining = i64::try_from(remaining)
                    .map_err(|_| KernelError::InvalidSnapshot("scheduled influence"))?;
                added = match added.checked_add(amount - remaining) {
                    Some(total)
                        if u64::try_from(total).is_ok_and(|total| total <= MAX_SAFE_INTEGER) =>
                    {
                        total
                    }
                    _ => return Ok(false),
                };
                row["remaining"] = amount.into();
                row["activated"] = true.into();
                if row.get("sourceId").is_none() && grant_turn == turn {
                    row["extensionChecked"] = true.into();
                    if extension > 0 {
                        let end = turn
                            .checked_add(extension)
                            .filter(|end| *end <= MAX_SAFE_INTEGER)
                            .ok_or_else(|| {
                                KernelError::InvalidSnapshot("scheduled influence end")
                            })?;
                        row["endTurn"] = end.into();
                    }
                }
            }
            if added == 0 {
                continue;
            }
            let current = seat["temporaryInfluence"].as_i64().unwrap_or(0);
            let Some(next) = current.checked_add(added) else {
                return Ok(false);
            };
            seat["temporaryInfluence"] = next.into();
        }
        Ok(true)
    }

    pub(crate) fn apply_due_power_bonuses(&mut self) -> Result<(), KernelError> {
        let stored = self
            .snapshot
            .get("delayedPowerBonuses")
            .cloned()
            .unwrap_or_else(|| json!([]));
        let old_turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let rows = stored
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?;
        let mut kept = Vec::with_capacity(rows.len());
        let mut grants = Vec::new();
        for row in rows {
            let keys = row
                .as_object()
                .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?;
            let due = row["turn"]
                .as_u64()
                .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?;
            let applied = row.get("applied") == Some(&Value::Bool(true));
            if applied {
                if keys.len() != 5 {
                    return Err(KernelError::InvalidSnapshot("delayedPowerBonuses"));
                }
                kept.push(row.clone());
                continue;
            }
            if keys.len() != 4 {
                return Err(KernelError::InvalidSnapshot("delayedPowerBonuses"));
            }
            if due > old_turn {
                kept.push(row.clone());
                continue;
            }
            let actor = row["actor"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?
                .to_owned();
            let amount = row["amount"]
                .as_i64()
                .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?;
            grants.push((actor, amount));
            let mut done = row.clone();
            done["applied"] = true.into();
            kept.push(done);
        }
        let mut factions = self.snapshot["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?
            .clone();
        for (actor, amount) in grants {
            let seat = factions
                .iter_mut()
                .find(|seat| seat["seatId"] == actor)
                .ok_or(KernelError::InvalidSnapshot("delayedPowerBonuses"))?;
            let bonus = seat["powerBonus"]
                .as_i64()
                .ok_or(KernelError::InvalidSnapshot("powerBonus"))?;
            let next = bonus
                .checked_add(amount)
                .filter(|total| total.unsigned_abs() <= MAX_SAFE_INTEGER)
                .ok_or(KernelError::InvalidSnapshot("powerBonus"))?;
            seat["powerBonus"] = next.into();
        }
        self.snapshot["factions"] = Value::Array(factions);
        self.snapshot["delayedPowerBonuses"] = Value::Array(kept);
        Ok(())
    }

    fn apply_basic_ready_effects(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let factions = self.snapshot["factions"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        for seat in factions {
            seat["extraCardConflictUsed"] = false.into();
            seat["extraCardConflictsUsed"] = 0.into();
            seat["healRotations"] = json!([]);
            seat["conflictDeclared"] = false.into();
        }
        self.snapshot["conflicts"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("conflicts"))?
            .retain(|conflict| conflict["status"] != "canceled");
        self.snapshot["readyRounds"] = (turn - 1).into();
        let seats = self.basic_ready_seats()?;
        if self.prompt_basic_flagship_transfer(
            TransferWindow::BeforeSustain,
            &seats,
            sequence,
            serial,
        )? {
            return Ok(true);
        }
        self.begin_basic_sustain(actor, sequence, serial)
    }

    fn begin_basic_sustain(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let leaders = self.basic_sustain_sources();
        if leaders.is_empty() {
            self.finish_basic_sustain(actor, sequence, serial, &[])
        } else {
            self.write_basic_sustain(&leaders, &[], &[], sequence, serial)?;
            self.pump_basic_sustain(actor)
        }
    }

    fn basic_ready_seats(&self) -> Result<Vec<Value>, KernelError> {
        self.snapshot["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?
            .iter()
            .map(|seat| {
                seat["seatId"]
                    .as_str()
                    .map(Value::from)
                    .ok_or(KernelError::InvalidSnapshot("factions.seatId"))
            })
            .collect()
    }

    fn flagship_transfer_prompt(
        &self,
        window: TransferWindow,
        seats: &[Value],
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let cards = self.snapshot["instances"].as_object()?;
        let factions = self.snapshot["factions"].as_array()?;
        for (offset, chooser) in seats.iter().enumerate() {
            let actor = chooser.as_str()?;
            let faction = factions.iter().find(|seat| seat["seatId"] == actor)?;
            let name = faction["displayName"].as_str()?;
            let hosts = self.basic_flagship_hosts(actor)?;
            if hosts.len() < 2 {
                continue;
            }
            let mut options = vec![json!({"id":"done","label":"Finish moving enhancements"})];
            let mut moves = Vec::new();
            let mut question_source = None;
            for (id, source) in cards
                .iter()
                .filter(|(_, card)| card["controllerSeat"] == actor)
            {
                let Some(definition) = self.basic_attached_flagship(id, source) else {
                    continue;
                };
                let old_host = source["attachedTo"].as_str()?;
                question_source = if moves.is_empty() { Some(source) } else { None };
                let source_name = definition["name"].as_str()?;
                for host in hosts.iter().copied().filter(|host| *host != old_host) {
                    let target = cards.get(host)?;
                    let host_name = self.basic_sponsored_fleet(host, target)?["name"].as_str()?;
                    options.push(json!({
                        "id":format!("move:{}",moves.len()),
                        "label":format!("Move {source_name} to {host_name}"),
                    }));
                    moves.push(json!({
                        "sourceId":id,"sourceGeneration":source["entryGeneration"],
                        "hostId":host,"hostGeneration":target["entryGeneration"],
                        "oldHostId":old_host,"oldHostGeneration":cards.get(old_host)?["entryGeneration"],
                    }));
                }
            }
            if moves.is_empty() {
                continue;
            }
            let mut prompt = json!({});
            if let Some(source) = question_source {
                prompt["questionSourceId"] = source["id"].clone();
            }
            let mut resume = json!({"flow":"flagship-transfer","timing":window.timing(),
                "seats":seats[offset..],"moves":moves});
            if let Some(source) = question_source {
                resume["questionSourceId"] = source["id"].clone();
                resume["questionSourceIdentity"] = json!({
                    "id":source["id"],"definitionId":source["definitionId"],"ownerSeat":source["ownerSeat"],
                    "controllerSeat":actor,"zone":source["zone"],"public":true,"knownTo":[actor],
                });
            }
            let fields = json!({
                "chooserSeat":actor,"kind":"target","optional":true,"visibility":"public",
                "prompt":"Move a transferable enhancement, or finish.",
                "publicPrompt":format!("{name} may move an enhancement."),
                "options":options,"min":1,"max":1,"resume":resume,
                "decisionId":format!("dec-{sequence}-{serial}"),
            });
            prompt.as_object_mut()?.extend(fields.as_object()?.clone());
            return Some(prompt);
        }
        None
    }

    fn prompt_basic_flagship_transfer(
        &mut self,
        window: TransferWindow,
        seats: &[Value],
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let Some(prompt) = self.flagship_transfer_prompt(window, seats, sequence, serial) else {
            return Ok(false);
        };
        let next = serial
            .checked_add(1)
            .filter(|next| *next <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        self.snapshot["sequence"] = sequence.into();
        self.snapshot["nextSerial"] = next.into();
        self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
        self.snapshot["pending"] = prompt;
        Ok(true)
    }

    fn validated_flagship_window(&self) -> Option<TransferWindow> {
        let pending = &self.snapshot["pending"];
        let window = TransferWindow::parse(&pending["resume"]["timing"])?;
        if !self.supports_setup_board(SetupBoard::Ready) {
            return None;
        }
        self.validate_basic_leadership()?;
        let turn = self.snapshot["turn"].as_u64()?;
        let factions = self.snapshot["factions"].as_array()?;
        let seats = self.basic_ready_seats().ok()?;
        let remaining = pending["resume"]["seats"].as_array()?;
        let initiative = self.snapshot["initiative"].as_array()?;
        if remaining.is_empty()
            || !seats.ends_with(remaining)
            || self.snapshot["cursor"] != factions.len()
            || !factions.iter().all(|seat| {
                seat["appliedInfluence"] == 0
                    && seat["continuityApplication"] == json!({"turn":turn,"applied":0})
                    && seat["beginningTurnRating"]
                        == json!({"turn":turn,"rating":seat["influenceRating"]})
                    && seat["conflictDeclared"] == (window == TransferWindow::BeforeEffects)
            })
        {
            return None;
        }
        let initiative_event = self.snapshot["events"]
            .as_array()?
            .iter()
            .rev()
            .find(|event| event["data"]["initiative"]["turn"] == turn);
        if (window == TransferWindow::AfterReady) != initiative_event.is_some() {
            return None;
        }
        if let Some(event) = initiative_event {
            let order = event["data"]["initiative"]["ranked"]
                .as_array()?
                .iter()
                .map(|entry| &entry["seatId"]);
            if !order.eq(initiative.iter()) {
                return None;
            }
        }
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?.checked_sub(1)?;
        (self.flagship_transfer_prompt(window, remaining, sequence, serial)? == *pending)
            .then_some(window)
    }

    pub(crate) fn validates_basic_flagship_transfer(&self) -> bool {
        self.validated_flagship_window().is_some()
    }

    pub(crate) fn submit_basic_flagship_transfer(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some(window) = self
            .validated_flagship_window()
            .filter(|_| args.is_object())
        else {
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
        let answers = match &args["optionIds"] {
            Value::Null => &[][..],
            Value::Array(items) => items.as_slice(),
            _ => return Ok(Admission::NeedsGameplay),
        };
        let [answer] = answers else {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Choose a legal number of options.",
            ));
        };
        let Some(option) = pending["options"]
            .as_array()
            .into_iter()
            .flatten()
            .position(|option| option["id"] == *answer)
        else {
            return Ok(self.reject_command(
                command_id,
                "hidden-reject",
                "That is not a legal choice.",
            ));
        };
        let version = self.next_version()?;
        let previous = self.snapshot.clone();
        self.snapshot["currentArgs"] = args.clone();
        let advanced = self.advance_basic_flagship_transfer(actor, window, option);
        if !matches!(advanced, Ok(true)) {
            self.snapshot = previous;
            return advanced.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn advance_basic_flagship_transfer(
        &mut self,
        actor: &str,
        window: TransferWindow,
        option: usize,
    ) -> Result<bool, KernelError> {
        let resume = &self.snapshot["pending"]["resume"];
        let seats = resume["seats"]
            .as_array()
            .cloned()
            .ok_or(KernelError::InvalidSnapshot("flagship transfer seats"))?;
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let sequence = self.snapshot["sequence"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        if let Some(index) = option.checked_sub(1) {
            let movement = &resume["moves"][index];
            let source = movement["sourceId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("flagship transfer source"))?;
            let host = movement["hostId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("flagship transfer host"))?;
            let cards = &self.snapshot["instances"];
            let Some((name, host_name)) = self
                .basic_attached_flagship(source, &cards[source])
                .and_then(|definition| {
                    Some((
                        definition["name"].as_str()?,
                        self.basic_sponsored_fleet(host, &cards[host])?["name"].as_str()?,
                    ))
                })
            else {
                return Ok(false);
            };
            let message = format!("{name} moves to {host_name}.");
            let (source, host) = (source.to_owned(), host.to_owned());
            let sequence = self.next_event_sequence()?;
            self.snapshot["instances"][source]["attachedTo"] = host.into();
            self.append_public_event(actor, message, sequence);
            return self.prompt_basic_flagship_transfer(window, &seats, sequence, serial);
        }

        if self.prompt_basic_flagship_transfer(window, &seats[1..], sequence, serial)? {
            return Ok(true);
        }
        match window {
            TransferWindow::BeforeEffects => {
                self.apply_basic_ready_effects(actor, sequence, serial)
            }
            TransferWindow::BeforeSustain => self.begin_basic_sustain(actor, sequence, serial),
            TransferWindow::AfterReady => self.leave_basic_ready(actor, sequence, serial),
        }
    }

    fn rank_basic_ready(&self) -> Result<Option<Vec<RankedSeat>>, KernelError> {
        let instances = self.snapshot["instances"]
            .as_object()
            .ok_or_else(|| KernelError::InvalidSnapshot("instances"))?;
        let catalog = self
            .event_catalog
            .as_ref()
            .ok_or_else(|| KernelError::InvalidSnapshot("catalog"))?;
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("rulesetId"))?;
        let mut ranked = Vec::new();
        for (index, seat) in self.snapshot["factions"]
            .as_array()
            .expect("validated seats")
            .iter()
            .enumerate()
        {
            let Some(rating) = seat["influenceRating"]
                .as_i64()
                .filter(|rating| (0..=MAX_SAFE_INTEGER as i64).contains(rating))
            else {
                return Ok(None);
            };
            let id = seat["seatId"].as_str().expect("validated seat");
            let card = &instances[seat["ambassadorInstanceId"]
                .as_str()
                .expect("validated ambassador")];
            let definition = &catalog[card["definitionId"].as_str().expect("validated definition")];
            if !crate::resident_opening::supports_basic_ambassador_rotation(definition, ruleset) {
                return Ok(None);
            }
            let abilities = if card["neutralized"] == true {
                [0; 4]
            } else {
                let Some(normal) = card["normalDamage"].as_i64().filter(|damage| *damage >= 0)
                else {
                    return Ok(None);
                };
                let Some(diplomacy_bonus) = self.basic_council_diplomacy_bonus(card) else {
                    return Ok(None);
                };
                ["diplomacy", "intrigue", "psi", "leadership"].map(|key| {
                    let printed = definition["printedAbilities"][key]
                        .as_i64()
                        .unwrap_or(0)
                        .saturating_add(card["printedDelta"][key].as_i64().unwrap_or(0));
                    let bonus = if key == "diplomacy" {
                        diplomacy_bonus
                    } else {
                        0
                    };
                    printed.saturating_add(bonus).saturating_sub(normal).max(0)
                })
            };
            ranked.push(RankedSeat {
                index,
                id: id.to_owned(),
                name: seat["displayName"].as_str().unwrap_or(id).to_owned(),
                rating,
                abilities,
                tie: 0,
            });
        }
        Ok(Some(ranked))
    }

    pub(crate) fn finish_basic_sustain(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
        keep: &[Value],
    ) -> Result<bool, KernelError> {
        let Some(ranked) = self.rank_basic_ready()? else {
            return Ok(false);
        };
        self.retain_basic_leads(keep)?;
        self.finish_basic_ready(actor, sequence, serial, ranked)
    }

    fn retain_basic_leads(&mut self, keep: &[Value]) -> Result<(), KernelError> {
        let cards = self.snapshot["instances"]
            .as_object_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("instances"))?;
        for (id, card) in cards {
            if (!card["leaderOf"].is_null() || card["sustainLeadership"] == true)
                && !keep.iter().any(|source| source == id.as_str())
            {
                card["leaderOf"] = Value::Null;
                card["sustainLeadership"] = false.into();
                if card["zone"] == "removed" {
                    card["rotated"] = false.into();
                }
            }
        }
        if let Some(actions) = self
            .snapshot
            .get_mut("sourceActions")
            .and_then(Value::as_array_mut)
        {
            for action in actions {
                if action["key"] == "lead" && !keep.contains(&action["sourceId"]) {
                    action["stopped"] = true.into();
                }
            }
        }
        Ok(())
    }

    fn finish_basic_ready(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
        mut ranked: Vec<RankedSeat>,
    ) -> Result<bool, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or_else(|| KernelError::InvalidSnapshot("turn"))?;
        if sequence
            .checked_add(1 + ranked.len() as u64)
            .is_none_or(|end| end > MAX_SAFE_INTEGER)
            || serial
                .checked_add(ranked.len() as u64)
                .is_none_or(|end| end >= MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("round counters"));
        }
        let mut random = MatchRandom::new(
            self.snapshot["randomState"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or(KernelError::InvalidSnapshot("randomState"))?,
            &self.snapshot["privateRandom"],
        )
        .ok_or(KernelError::InvalidSnapshot("privateRandom"))?;
        for entry in &mut ranked {
            let seat = &self.snapshot["factions"][entry.index];
            entry.rating = crate::resident_event::scheduled_initiative_bonus(seat, turn)
                .and_then(|bonus| entry.rating.checked_add(bonus))
                .filter(|rating| *rating <= MAX_SAFE_INTEGER as i64)
                .ok_or_else(|| KernelError::InvalidSnapshot("initiative rating"))?;
            entry.tie = random
                .draw(&format!("initiative:{}", entry.id))
                .ok_or_else(|| KernelError::InvalidSnapshot("privateRandom.counter"))?;
        }
        ranked.sort_by_key(|entry| (entry.rating, entry.abilities, entry.tie));
        self.snapshot["readyPayments"] = json!([]);
        let removed_payers = self
            .conflict_reversal_history()
            .ok_or_else(|| KernelError::InvalidSnapshot("conflict reversal history"))?
            .into_iter()
            .map(|play| play.payer.to_owned())
            .collect::<std::collections::HashSet<_>>();
        for (id, card) in self.snapshot["instances"]
            .as_object_mut()
            .ok_or_else(|| KernelError::InvalidSnapshot("instances"))?
            .iter_mut()
        {
            card["continuous"]
                .as_array_mut()
                .ok_or(KernelError::InvalidSnapshot("continuous abilities"))?
                .retain(|modifier| modifier["until"] != "endOfTurn");
            if card.get("attackOutgoingBonusUntilEot").is_some() {
                card["attackOutgoingBonusUntilEot"] = 0.into();
            }
            if (matches!(card["zone"].as_str(), Some("support" | "innerCircle"))
                || removed_payers.contains(id))
                && card["neutralized"] == false
                && card["leaderOf"].is_null()
                && !crate::resident_event::ready_skip_due(card, turn)
            {
                card["rotated"] = false.into();
            }
            crate::resident_event::consume_arrogant_ready_skips(card, turn);
        }
        self.neutralize_released_basic_fleets(turn, sequence)?;
        self.snapshot["readyRounds"] = (turn - 1).into();
        self.snapshot["initiative"] =
            json!(ranked.iter().map(|entry| &entry.id).collect::<Vec<_>>());
        random.commit(&mut self.snapshot)?;
        let names = ranked
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let sequence = sequence + 1;
        self.append_public_event(actor, format!("Initiative: {names}."), sequence);
        self.snapshot["events"]
            .as_array_mut()
            .and_then(|events| events.last_mut())
            .ok_or_else(|| KernelError::InvalidSnapshot("events"))?["data"]["initiative"] = json!({"turn":turn,"ranked":ranked.iter().map(|entry|
                json!({"seatId":entry.id,"rating":entry.rating,"abilities":entry.abilities})).collect::<Vec<_>>()});
        let seats = self.basic_ready_seats()?;
        if self.prompt_basic_flagship_transfer(
            TransferWindow::AfterReady,
            &seats,
            sequence,
            serial,
        )? {
            return Ok(true);
        }
        self.leave_basic_ready(actor, sequence, serial)
    }

    fn leave_basic_ready(
        &mut self,
        actor: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        self.snapshot
            .as_object_mut()
            .ok_or(KernelError::InvalidSnapshot("snapshot"))?
            .shift_remove("readyResourcesOpen");
        self.snapshot["phase"] = "conflict".into();
        self.snapshot["substep"] = "declare".into();
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["reactionPresidentConflictSeat"] = json!({"turn":turn});
        let Some(seats) = self.snapshot["initiative"].as_array().cloned() else {
            return Ok(false);
        };
        if sequence
            .checked_add(seats.len() as u64)
            .is_none_or(|end| end > MAX_SAFE_INTEGER)
            || serial
                .checked_add(seats.len() as u64)
                .is_none_or(|end| end >= MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("round counters"));
        }
        for (cursor, seat) in seats.iter().enumerate() {
            let id = seat
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("initiative"))?;
            let (index, faction) = self.snapshot["factions"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .find(|(_, faction)| faction["seatId"] == *seat)
                .ok_or(KernelError::InvalidSnapshot("initiative seat"))?;
            let Some(options) = self.basic_declaration_options(id, None, false)? else {
                return Ok(false);
            };
            if !options.is_empty() {
                let name = faction["displayName"].as_str().unwrap_or(id).to_owned();
                self.write_declaration_prompt(
                    cursor,
                    id,
                    &name,
                    options,
                    (sequence + cursor as u64, serial + cursor as u64),
                );
                return Ok(true);
            }
            self.record_forced_decline(index, id, sequence + cursor as u64 + 1);
        }
        let Some(action) = seats
            .first()
            .and_then(Value::as_str)
            .and_then(|seat| self.plan_basic_action(seat, None, None))
        else {
            return Ok(false);
        };
        let forced_pass = action.is_forced_pass();
        action.check_counters(sequence + seats.len() as u64, serial + seats.len() as u64)?;
        if !self.begin_action_after_declarations(
            actor,
            action,
            sequence + seats.len() as u64,
            serial + seats.len() as u64,
        )? {
            return Ok(false);
        }
        if forced_pass {
            self.pump_basic_action_passes(actor)
        } else {
            Ok(true)
        }
    }

    fn neutralize_released_basic_fleets(
        &mut self,
        turn: u64,
        sequence: u64,
    ) -> Result<(), KernelError> {
        use crate::resident_attack::{bare_fleet_damage, neutralize_bare_fleet};

        let cards = self.snapshot["instances"]
            .as_object()
            .ok_or_else(|| KernelError::InvalidSnapshot("instances"))?;
        let led = cards
            .values()
            .filter_map(|card| card["leaderOf"].as_str())
            .collect::<std::collections::HashSet<_>>();
        let losses = cards
            .iter()
            .filter_map(|(id, card)| {
                if led.contains(id.as_str()) {
                    return None;
                }
                let definition = self.basic_sponsored_fleet(id, card)?;
                let excess = bare_fleet_damage(definition, card)?;
                Some((id.clone(), card["controllerSeat"].clone(), excess))
            })
            .collect::<Vec<_>>();
        for (id, seat, excess) in losses {
            neutralize_bare_fleet(&mut self.snapshot["instances"][&id], excess, turn, sequence)
                .ok_or_else(|| KernelError::InvalidSnapshot("fleet damage"))?;
            self.append_action_record(
                "neutralizationHistory",
                json!({"id":id,"generation":2,"seatId":seat,"turn":turn}),
            );
        }
        Ok(())
    }

    pub(crate) fn plan_first_conflict(
        &self,
        actor: &str,
        opening: &Opening<'_>,
        random: &mut MatchRandom,
        (opening_sequence, first_serial): (u64, u64),
    ) -> Result<StartPlan, KernelError> {
        let Some(catalog) = self.event_catalog.as_deref() else {
            return Ok(StartPlan::Unsupported);
        };
        let seats = self.snapshot["factions"]
            .as_array()
            .expect("validated opening seats");
        let instances = self.snapshot["instances"]
            .as_object()
            .expect("validated opening instances");
        if seats.len() < 2 {
            return Ok(StartPlan::Unsupported);
        }
        let mut ranked = Vec::with_capacity(seats.len());
        for (index, seat) in seats.iter().enumerate() {
            let id = seat["seatId"].as_str().expect("validated seat ID");
            let selecting = id == actor;
            let ambassador = if selecting {
                Some(opening.ambassador)
            } else {
                seat["ambassadorInstanceId"].as_str()
            };
            let definition = ambassador
                .and_then(|id| instances[id]["definitionId"].as_str())
                .and_then(|id| catalog.get(id));
            let Some(definition) = definition else {
                return Ok(StartPlan::Unsupported);
            };
            let rating = seat["influenceRating"].as_i64();
            let Some(rating) = (if selecting {
                opening.setup.influence.or(rating)
            } else {
                rating
            }) else {
                return Ok(StartPlan::Unsupported);
            };
            let abilities = ["diplomacy", "intrigue", "psi", "leadership"]
                .map(|key| &definition["printedAbilities"][key]);
            if abilities
                .iter()
                .any(|value| !value.is_null() && value.as_i64().is_none())
            {
                return Ok(StartPlan::Unsupported);
            }
            let Some(tie) = random.draw(&format!("initiative:{id}")) else {
                return Ok(StartPlan::InvalidRandom);
            };
            ranked.push(RankedSeat {
                index,
                id: id.to_owned(),
                name: seat["displayName"].as_str().unwrap_or(id).to_owned(),
                rating,
                abilities: abilities.map(|value| value.as_i64().unwrap_or(0).max(0)),
                tie,
            });
        }
        ranked.sort_by_key(|entry| (entry.rating, entry.abilities, entry.tie));
        for (cursor, seat) in ranked.iter().enumerate() {
            let prospective = (seat.id == actor).then_some(opening);
            let Some(declarations) = self.declaration_options_with_opening_asset(
                &seat.id,
                prospective,
                opening.setup.assumes_sinclair_replacement,
                Some(opening.ambassador),
                None,
            )?
            else {
                return Ok(StartPlan::Unsupported);
            };
            if declarations.is_empty() {
                continue;
            }
            if first_serial
                .checked_add(cursor as u64 + 1)
                .is_none_or(|n| n > MAX_SAFE_INTEGER)
            {
                return Err(KernelError::InvalidSnapshot("nextSerial"));
            }
            if opening_sequence
                .checked_add(cursor as u64 + 2)
                .is_none_or(|n| n > MAX_SAFE_INTEGER)
            {
                return Err(KernelError::InvalidSnapshot("sequence"));
            }
            return Ok(StartPlan::Ready(FirstConflict {
                ranked,
                cursor,
                declarations,
                action: None,
            }));
        }
        let Some(action) = self.plan_basic_action(&ranked[0].id, Some((actor, opening)), None)
        else {
            return Ok(StartPlan::Unsupported);
        };
        let cursor = ranked.len();
        action.check_counters(
            opening_sequence + 2 + cursor as u64,
            first_serial + cursor as u64,
        )?;
        Ok(StartPlan::Ready(FirstConflict {
            ranked,
            cursor,
            declarations: Vec::new(),
            action: Some(action),
        }))
    }

    pub(crate) fn begin_first_conflict(&mut self, actor: &str, first: FirstConflict) {
        let FirstConflict {
            ranked,
            cursor,
            declarations,
            action,
        } = first;
        self.snapshot["configFrozen"] = true.into();
        self.snapshot["status"] = "playing".into();
        self.snapshot["turn"] = 1.into();
        self.snapshot["initiative"] =
            json!(ranked.iter().map(|entry| &entry.id).collect::<Vec<_>>());
        let names = ranked
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let opening_sequence = self.snapshot["sequence"]
            .as_u64()
            .expect("validated opening sequence");
        self.append_public_event(actor, format!("Initiative: {names}."), opening_sequence + 1);
        let initiative = json!({"turn":1,"ranked":ranked.iter().map(|entry|
            json!({"seatId":entry.id,"rating":entry.rating,"abilities":entry.abilities})).collect::<Vec<_>>()});
        self.snapshot["events"]
            .as_array_mut()
            .expect("validated events")
            .last_mut()
            .expect("initiative event")["data"]["initiative"] = initiative;
        self.snapshot["phase"] = "conflict".into();
        self.snapshot["substep"] = "declare".into();
        self.snapshot["cursor"] = cursor.into();
        for entry in &ranked {
            let seat = &mut self.snapshot["factions"][entry.index];
            seat["beginningTurnRating"] = json!({"turn":1,"rating":entry.rating});
            seat["continuityApplication"] = json!({"turn":1,"applied":0});
        }
        self.append_public_event(
            actor,
            "The first turn begins in the Conflict Round.".to_owned(),
            opening_sequence + 2,
        );
        self.snapshot["reactionPresidentConflictSeat"] = json!({"turn":1});
        for (index, entry) in ranked[..cursor].iter().enumerate() {
            self.record_forced_decline(entry.index, &entry.id, opening_sequence + 3 + index as u64);
        }
        let sequence = opening_sequence + 2 + cursor as u64;
        let serial = self.snapshot["nextSerial"]
            .as_u64()
            .expect("validated opening serial")
            + cursor as u64;
        if let Some(action) = action {
            self.begin_first_action(actor, action, sequence, serial);
            return;
        }
        let chooser = &ranked[cursor];
        self.write_declaration_prompt(
            cursor,
            &chooser.id,
            &chooser.name,
            declarations,
            (sequence, serial),
        );
    }

    pub(crate) fn basic_declaration_options(
        &self,
        seat: &str,
        prospective: Option<&Opening<'_>>,
        assuming_sinclair_replacement: bool,
    ) -> Result<Option<Vec<Value>>, KernelError> {
        self.declaration_options_with_opening_asset(
            seat,
            prospective,
            assuming_sinclair_replacement,
            None,
            None,
        )
    }

    pub(crate) fn basic_declaration_options_after(
        &self,
        seat: &str,
        pending_conflict: Option<&str>,
    ) -> Result<Option<Vec<Value>>, KernelError> {
        self.declaration_options_with_opening_asset(seat, None, false, None, pending_conflict)
    }

    fn declaration_options_with_opening_asset(
        &self,
        seat: &str,
        prospective: Option<&Opening<'_>>,
        assuming_sinclair_replacement: bool,
        opening_asset: Option<&str>,
        pending_conflict: Option<&str>,
    ) -> Result<Option<Vec<Value>>, KernelError> {
        if crate::resident_event::active_event_turn_rule(
            &self.snapshot,
            crate::resident_event::EventTurnRule::NoConflicts,
        ) {
            return Ok(Some(Vec::new()));
        }
        let Some(catalog) = self.event_catalog.as_deref() else {
            return Ok(None);
        };
        let Some(ruleset) = self.snapshot["manifest"]["rulesetId"].as_str() else {
            return Ok(None);
        };
        let rules = builtin_rules()?;
        let instances = self.snapshot["instances"]
            .as_object()
            .expect("validated instances");
        let banned = self.snapshot["bannedIdentityKeys"]
            .as_array()
            .expect("validated identity bans");
        let mut declarations = Vec::new();
        for (id, instance) in instances {
            let selected = if let Some(opening) = prospective {
                opening.hand.contains(&id.as_str())
            } else {
                instance["zone"] == "hand"
            };
            if !selected || instance["ownerSeat"] != seat {
                continue;
            }
            let Some(definition) = instance["definitionId"]
                .as_str()
                .and_then(|id| catalog.get(id))
            else {
                return Ok(None);
            };
            if self.elder_play_banned(seat, definition) {
                continue;
            }
            let rule = definition["behaviorRefsByRuleset"][ruleset]
                .as_str()
                .and_then(|id| rules.resolve_behavior(id));
            let Some(rule) = rule.filter(|rule| rule["conflict"].is_object()) else {
                continue;
            };
            if !basic_conflict(definition, &rule) {
                return Ok(None);
            }
            if let Some(forbidden) = rule["conflict"]["forbidConvertedNameInPlay"].as_str()
                && instances.values().any(|card| {
                    matches!(card["zone"].as_str(), Some("support" | "innerCircle" | "agenda"))
                        && card["convertedCardType"].is_string()
                        && card["definitionId"].as_str()
                            .and_then(|id| catalog.get(id))
                            .is_some_and(|definition| definition["name"] == forbidden)
                })
            {
                continue;
            }
            if crate::resident_declaration::printed_military_threatens_babylon(&rule["conflict"]) {
                let (Some(turn), Some(serial)) = (
                    self.snapshot["turn"].as_u64(),
                    self.snapshot["nextSerial"].as_u64(),
                ) else {
                    return Ok(None);
                };
                let immediate = (self.snapshot["phase"] == "action").then_some(serial);
                let Some(members) = self.basic_isa_members_at_declaration(turn, immediate) else {
                    return Ok(None);
                };
                if members.iter().any(|member| member == seat) {
                    let Some(override_source) =
                        self.basic_babylon_declaration_override(seat, serial)
                    else {
                        return Ok(None);
                    };
                    if override_source.is_none() {
                        continue;
                    }
                }
            }
            if let Some(requirement) = rule["conflict"].get("requireFactionMarks") {
                let Some(eligible) =
                    self.basic_elder_mark_requirement_met(seat, requirement, prospective, None)
                else {
                    return Ok(None);
                };
                if !eligible {
                    continue;
                }
            }
            if let Some(forbidden) = rule["conflict"].get("forbidOwnFactionMarks") {
                let Some(mark) = forbidden["mark"].as_str() else {
                    return Ok(None);
                };
                let Some(total) = self.basic_faction_elder_marks(seat, mark, prospective) else {
                    return Ok(None);
                };
                if total > 0 {
                    continue;
                }
            }
            if rule["conflict"].get("targetFaction").is_some() {
                let Some(targets) =
                    self.printed_faction_targets(seat, &rule["conflict"], opening_asset, None)
                else {
                    return Ok(None);
                };
                if targets.is_empty() {
                    continue;
                }
            }
            let identity = &definition["identityKey"];
            if banned.contains(identity)
                || (definition["identityClass"] == "unique"
                    && self.snapshot["usedUnique"]
                        .as_array()
                        .is_some_and(|keys| keys.contains(identity)))
                || (matches!(
                    definition["identityClass"].as_str(),
                    Some("limited" | "unique")
                ) && instances.iter().any(|(other_id, other)| {
                    (Some(other_id.as_str()) == pending_conflict
                        || !matches!(
                            other["zone"].as_str(),
                            Some("deck" | "hand" | "discard" | "removed" | "submitted")
                        ))
                        && other["definitionId"]
                            .as_str()
                            .and_then(|id| catalog.get(id))
                            .is_some_and(|entry| entry["identityKey"] == *identity)
                }))
                || (assuming_sinclair_replacement
                    && self
                        .sinclair_identity_keys
                        .as_ref()
                        .is_some_and(|keys| keys.iter().any(|key| identity == key.as_str())))
            {
                continue;
            }
            let Some(name) = definition["name"].as_str() else {
                return Ok(None);
            };
            let mut option =
                json!({"id":format!("declare:{id}"),"label":format!("Declare {name}")});
            if rule["conflict"]["targetAnyInPlay"] == true {
                let Some(targets) = self.printed_conflict_assets(opening_asset, None) else {
                    return Ok(None);
                };
                let refs: Vec<_> = targets
                    .iter()
                    .filter_map(|target| target["id"].as_str()?.strip_prefix("any-play-target:"))
                    .collect();
                option["targetRefs"] = json!(refs);
            }
            declarations.push(option);
        }
        if self.snapshot["relations"] != json!([]) {
            let Some(targets) = self.basic_war_declaration_targets(seat) else {
                return Ok(None);
            };
            if !targets.is_empty() {
                declarations
                    .push(json!({"id":"declare-war","label":"Declare a Military war conflict"}));
            }
        }
        Ok(Some(declarations))
    }

    pub(crate) fn record_decline(&mut self, index: usize) {
        let turn = self.snapshot["turn"].clone();
        let seat = &mut self.snapshot["factions"][index];
        seat["conflictDeclared"] = true.into();
        seat["printedConflictDeclinedTurn"] = turn.clone();
        seat["openDeclarationsDeclinedTurn"] = turn.clone();
        seat["recaptureDeclinedTurn"] = turn;
    }

    pub(crate) fn record_forced_decline(&mut self, index: usize, seat: &str, sequence: u64) {
        self.snapshot["events"].as_array_mut().expect("validated events").push(json!({
            "sequence":sequence,"type":"chooser","summary":"A determined choice was resolved automatically.",
            "seatId":seat,"data":{"visibility":"chooser"},
        }));
        self.record_decline(index);
    }

    pub(crate) fn write_declaration_prompt(
        &mut self,
        cursor: usize,
        seat: &str,
        name: &str,
        declarations: Vec<Value>,
        (sequence, serial): (u64, u64),
    ) {
        self.snapshot["cursor"] = cursor.into();
        self.snapshot["sequence"] = sequence.into();
        self.snapshot["nextSerial"] = (serial + 1).into();
        self.snapshot["pending"] = declaration_prompt(seat, name, declarations, sequence, serial);
        self.snapshot["activeSeat"] = seat.into();
    }
}

pub(crate) fn declaration_prompt(
    seat: &str,
    name: &str,
    mut declarations: Vec<Value>,
    sequence: u64,
    serial: u64,
) -> Value {
    declarations.insert(
        0,
        json!({"id":"decline","label":"Decline to declare a conflict"}),
    );
    json!({
        "chooserSeat":seat,"kind":"declare","optional":false,"visibility":"chooser",
        "prompt":"Declare one conflict or decline.","publicPrompt":format!("{name} is declaring a conflict."),
        "options":declarations,"min":1,"max":1,"resume":{"flow":"declare"},
        "decisionId":format!("dec-{sequence}-{serial}"),
    })
}
