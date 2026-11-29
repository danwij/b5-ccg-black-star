use crate::resident_damage::record_basic_conflict_neutralization;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};

pub(crate) struct LeadershipConflictPreview {
    pub roles: Vec<Value>,
    pub conflicts: Vec<Value>,
    pub threats: Vec<Value>,
    pub rewards_before: Vec<Value>,
    pub rewards_after: Vec<Value>,
}

struct ConflictCharacter<'a> {
    id: &'a str,
    definition: &'a Value,
    strength: i64,
    opposition: i64,
    half_opposition: bool,
    intrigue_leadership: i64,
}

pub(crate) struct BasicParticipant<'a> {
    actor: &'a str,
    source: &'a str,
    conflict: &'a str,
    role: &'a str,
    ability: &'a str,
    effective_ability: &'a str,
    half: bool,
    generation: u64,
    turn: u64,
    rotation: u64,
    chance: u64,
    prior_rotation: u64,
    prior_action: Option<&'a str>,
    pub strength: i64,
    pub(crate) archived_strengths: Vec<i64>,
    resolution_marks: [i64; 2],
    neutralized_definition: Option<&'a Value>,
}

impl BasicParticipant<'_> {
    pub(crate) fn source(&self) -> &str {
        self.source
    }

    pub(crate) fn resolution_doubled(&self, state: &ResidentMatch) -> bool {
        let card = &state.snapshot["instances"][self.source];
        card["entryGeneration"] == self.generation && card["resolutionDouble"] == true
    }

    pub(crate) fn belongs_to(&self, conflict: &Value) -> bool {
        conflict["id"] == self.conflict
    }

    pub(crate) fn seat(&self) -> &str {
        self.actor
    }

    pub(crate) fn role(&self) -> &str {
        self.role
    }

    pub(crate) fn resolution_marks(&self) -> Value {
        json!({
            "seatId": self.actor,
            "role": self.role,
            "destiny": self.resolution_marks[0],
            "doom": self.resolution_marks[1],
        })
    }

    fn action_id(&self) -> String {
        format!("card-action-{}", self.rotation + 1)
    }

    pub(crate) fn rotation_record(&self) -> Value {
        json!({"id":self.source,"generation":self.generation,"turn":self.turn,"sequence":self.rotation})
    }

    pub(crate) fn action_record(&self) -> Value {
        json!({"id":self.action_id(),"sourceId":self.source,"generation":self.generation,"turn":self.turn,
            "rotationSequence":self.rotation,"key":self.role,"canceled":false,"preserved":false})
    }

    pub(crate) fn history_record(&self) -> Value {
        let mut record = json!({"sourceId":self.source,"generation":self.generation,"turn":self.turn,"conflictId":self.conflict});
        if self.role == "support" {
            record["supported"] = true.into();
        }
        record
    }

    pub(crate) fn native_record(&self) -> Value {
        let kind = if self.role == "attack" {
            "attack"
        } else {
            "participate"
        };
        let key = json!([
            self.turn,
            self.actor,
            self.chance,
            self.source,
            self.generation,
            self.prior_rotation,
            self.prior_action,
            kind
        ])
        .to_string();
        json!({"actor":self.actor,"id":self.source,"generation":self.generation,"kind":kind,
            "conflictId":self.conflict,"paymentKey":key,"turn":self.turn,
            "actionId":self.action_id(),"rotationSequence":self.rotation})
    }

    pub(crate) fn join(&self, conflict: &mut Value) -> Option<()> {
        let side = if self.role == "support" {
            conflict["initiatorSeat"].clone()
        } else {
            self.actor.into()
        };
        let mut commitment = if self.role == "attack" {
            json!({"instanceId":self.source,"seatId":self.actor,"sideSeat":side,"role":self.role,
                "sourceAbility":self.ability,"asAbility":self.effective_ability,"cardActionId":self.action_id(),"entryGeneration":self.generation})
        } else {
            json!({
                "monitoredCause":{"actor":self.actor,"origin":"voluntary"},"unpaidConflictModifiers":[],
                "entryGeneration":self.generation,"cardActionId":self.action_id(),"instanceId":self.source,
                "seatId":self.actor,"sideSeat":side,"role":self.role,"sourceAbility":self.ability,"asAbility":self.effective_ability,
            })
        };
        if self.half {
            commitment["halfContribution"] = true.into();
        }
        conflict["commitments"].as_array_mut()?.push(commitment);
        if self.role == "support" {
            if conflict["actionRoundSupportActions"].is_null() {
                conflict["actionRoundSupportActions"] = json!([]);
            }
            conflict["actionRoundSupportActions"]
                .as_array_mut()?
                .push(self.action_id().into());
        }
        if conflict["historicalParticipantSeats"].is_null() {
            conflict["historicalParticipantSeats"] = json!([]);
        }
        let seats = conflict["historicalParticipantSeats"].as_array_mut()?;
        if !seats.iter().any(|seat| seat == self.actor) {
            seats.push(self.actor.into());
        }
        if let Some(definition) = self.neutralized_definition {
            record_basic_conflict_neutralization(conflict, self.source, definition);
        }
        Some(())
    }
}

impl ResidentMatch {
    fn character_participation_history(&self, entry: &Value) -> bool {
        let Some(id) = entry["sourceId"].as_str() else {
            return false;
        };
        self.snapshot["sourceActions"]
            .as_array()
            .is_some_and(|actions| {
                actions.iter().any(|action| {
                    action["sourceId"] == id
                        && action["turn"] == entry["turn"]
                        && matches!(
                            action["key"].as_str(),
                            Some("support" | "oppose" | "attack")
                        )
                })
            })
            && self
                .basic_conflict_character(id, &self.snapshot["instances"][id])
                .is_some()
    }

    pub(crate) fn ambassador_participated(&self, source: &str) -> bool {
        self.snapshot["participationHistory"]
            .as_array()
            .is_some_and(|history| history.iter().any(|record| record["sourceId"] == source))
    }
    pub(crate) fn basic_conflict_character(&self, source: &str, card: &Value) -> Option<&Value> {
        let actor = card["controllerSeat"].as_str()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        if card["faceDown"] != false || !matches!(card["zone"].as_str()?, "support" | "innerCircle")
        {
            return self.basic_retired_participant(source, card).or_else(|| {
                self.conflict_reversal_retiree(source)
                    .map(|(_, definition)| definition)
            });
        }
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        if definition["primaryType"] != "character" {
            return None;
        }
        if seat["ambassadorInstanceId"] == source {
            if (card["entryGeneration"] != 1 && self.basic_named_entry(source, card).is_none())
                || !crate::resident_opening::supports_basic_ambassador_rotation(
                    definition,
                    self.snapshot["manifest"]["rulesetId"].as_str()?,
                )
            {
                return None;
            }
        } else {
            self.sponsored_character_psi(source, card)?;
        }
        Some(definition)
    }

    pub(crate) fn ordinary_combat_generation(&self, source: &str, card: &Value) -> Option<u64> {
        if let Some((generation, _)) = self.conflict_reversal_retiree(source) {
            Some(generation)
        } else if self.basic_retired_participant(source, card).is_some() {
            Some(2)
        } else {
            card["entryGeneration"].as_u64()
        }
    }

    pub(crate) fn basic_participant<'a>(
        &'a self,
        actor: &'a str,
        source: &'a str,
        conflict: &'a str,
        role: &'a str,
        (rotation, chance): (u64, u64),
        selection: Option<&'a Value>,
    ) -> Option<BasicParticipant<'a>> {
        let entry = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|c| c["id"] == conflict)?;
        let fallback = entry["type"].as_str()?;
        let turn = entry["declaredTurn"].as_u64()?;
        let card = &self.snapshot["instances"][source];
        if !self.participation_admits_as(
            card,
            entry,
            Some(role),
            turn < self.snapshot["turn"].as_u64()?,
        ) {
            return None;
        }
        let def = self.basic_conflict_character(source, card)?;
        let generation = self.ordinary_combat_generation(source, card)?;
        let historical = self.historical_opposition_grants(entry, rotation)?;
        let grants = historical.as_ref().unwrap_or(entry);
        let alternate = Self::opposition_ability(grants, role).or_else(|| {
            (role == "attack")
                .then(|| Self::opposition_ability(grants, "oppose"))
                .flatten()
        });
        let untyped = fallback == "untyped";
        let base = if untyped {
            0
        } else {
            self.basic_conflict_strength(card, def, fallback, turn)?
        };
        let explicit = selection.and_then(|select| select["sourceAbility"].as_str());
        let mut archived_strengths = Vec::new();
        if untyped && selection.is_none() && entry["status"] == "resolved" && role != "attack" {
            for ability in self.untyped_participation_abilities(grants, role)? {
                let strength = self.basic_conflict_strength(card, def, ability, turn)?;
                if strength == 0
                    && !def["printedAbilities"][ability]
                        .as_i64()
                        .is_some_and(|printed| printed > 0)
                {
                    continue;
                }
                let strength =
                    opposition_strength(strength, half_opposition(grants, role, ability));
                if !archived_strengths.contains(&strength) {
                    archived_strengths.push(strength);
                }
            }
        }
        let ability = if untyped {
            let allowed = self.untyped_participation_abilities(grants, role)?;
            match explicit {
                Some(ability) if allowed.contains(&ability) => ability,
                Some(_) => return None,
                None => {
                    self.untyped_participation_strengths(grants, card, def, role)?
                        .first()?
                        .0
                }
            }
        } else {
            let default = if role == "attack" && base <= 0 {
                alternate.unwrap_or(fallback)
            } else {
                self.ordinary_participation_ability(grants, card, def, role)?
                    .0
            };
            explicit
                .filter(|ability| {
                    *ability == fallback
                        || Some(*ability) == alternate
                        || (role == "oppose"
                            && grants["alternateOppositionAbilities"]
                                .as_array()
                                .is_some_and(|abilities| {
                                    abilities.iter().any(|entry| entry == *ability)
                                }))
                        || (role == "attack"
                            && self.snapshot["operations"]
                                .as_array()
                                .is_some_and(|operations| {
                                    operations.iter().any(|operation| {
                                        operation["kind"] == "oppositionPermission"
                                            && operation["targetConflictId"] == conflict
                                            && operation["ability"] == *ability
                                    })
                                }))
                        || (grants["alternateParticipationAbilities"]
                            .as_array()
                            .is_some_and(|abilities| {
                                abilities.iter().any(|entry| entry == *ability)
                            }))
                        || (*ability == "leadership"
                            && fallback == "intrigue"
                            && self.converts_leadership_to_intrigue(card))
                })
                .unwrap_or(default)
        };
        let ability = crate::resident_event::static_ability(ability)?;
        let effective_ability = selection
            .filter(|select| select["cardActionId"].is_string() || explicit == Some(ability))
            .and_then(|select| select["asAbility"].as_str())
            .filter(|ability| {
                matches!(
                    *ability,
                    "diplomacy" | "intrigue" | "psi" | "military" | "leadership"
                )
            })
            .unwrap_or(ability);
        if untyped
            && selection
                .and_then(|selected| selected.get("asAbility"))
                .is_some_and(|selected| selected != ability)
        {
            return None;
        }
        let half = half_opposition(grants, role, ability);
        // The live penalty only starts once the card commits. Historical
        // settlement replays from participation records after TS clears them.
        let archived_arrogant = entry["status"] == "resolved"
            && entry["commitments"].as_array()?.is_empty()
            && entry["declarationBlankedAtReveal"] != true
            && crate::resident_action_start::arrogant_conflict(entry)
            && self
                .basic_isa_members_at_declaration(turn, Some(u64::MAX))?
                .iter()
                .any(|seat| seat == actor);
        let penalty = if archived_arrogant {
            2
        } else if self.snapshot["turn"] == turn {
            self.arrogant_ability_penalty(card)?
        } else {
            0
        };
        let unpenalized = self.basic_conflict_strength_before_arrogant(card, def, ability, turn)?;
        let ability_strength = unpenalized.saturating_sub(penalty).max(0);
        let strength = opposition_strength(ability_strength, half);
        let became_zero_when_committed = penalty > 0 && unpenalized > 0;
        let explicit_zero = explicit == Some(ability) && alternate.is_some() && base > 0;
        let injured_after_join = self.basic_conflict_damage_follows_rotation(card, entry, rotation);
        let attacked_after_join = self.snapshot["attackHistory"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|attack| {
                attack["conflictId"] == conflict
                    && (attack["attackerId"] == source || attack["targetId"] == source)
            });
        if card["controllerSeat"] != actor
            || !matches!(role, "support" | "oppose" | "attack")
            || (!untyped && !matches!(ability, "diplomacy" | "intrigue" | "psi" | "leadership"))
            || (strength <= 0
                && !explicit_zero
                && !became_zero_when_committed
                && !((injured_after_join || attacked_after_join)
                    && def["printedAbilities"][ability].as_i64()? > 0))
        {
            return None;
        }
        let (prior_rotation, prior_action) = self.previous_basic_action(source, rotation)?;
        let current_turn = self.snapshot["turn"].as_u64()?;
        let at_resolution = |mark: &str| {
            let native = card["marks"][mark].as_i64().unwrap_or(0);
            let printed = def["printedMarks"][mark].as_i64().unwrap_or(0);
            let later = if turn < current_turn {
                self.basic_mark_change_after(
                    actor,
                    Some(source),
                    mark,
                    (turn.checked_add(1)?, None),
                )?
            } else {
                0
            };
            let aftermath = self.participant_marks_after_resolution(entry, source, mark)?;
            printed.checked_add(native.checked_sub(later)?.checked_sub(aftermath)?)
        };
        Some(BasicParticipant {
            actor,
            source,
            conflict,
            role,
            ability,
            effective_ability,
            half,
            generation,
            turn,
            rotation,
            chance,
            prior_rotation,
            prior_action,
            strength,
            archived_strengths,
            resolution_marks: [at_resolution("destiny")?, at_resolution("doom")?],
            neutralized_definition: (self.snapshot.get("attackHistory").is_none()
                && injured_after_join
                && card["neutralizedAtTurn"] == turn)
                .then_some(def),
        })
    }

    pub(crate) fn basic_participation(&self) -> Option<Vec<BasicParticipant<'_>>> {
        let turn = self.snapshot["turn"].as_u64()?;
        let native = self.snapshot["nativeCharacterActions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let history: Vec<_> = self.snapshot["participationHistory"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|entry| {
                let military = conflicts.iter().any(|conflict| {
                    conflict["id"] == entry["conflictId"] && admits_military(conflict)
                });
                !military || self.character_participation_history(entry)
            })
            .collect();
        let mut participants = Vec::new();
        let mut sources = HashSet::new();
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let actions = self.snapshot["sourceActions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let retain_from = native
            .last()
            .and_then(|action| action["turn"].as_u64())
            .unwrap_or(1)
            .saturating_sub(1);
        let archived_cancellations = self.archived_basic_cancellations()?;
        let mut matched_native = 0;
        let mut matched_history = 0;
        for action in actions.iter().filter(|action| {
            action["sourceId"].as_str().is_some_and(|source| {
                self.snapshot["instances"][source]["definitionId"]
                    .as_str()
                    .and_then(|id| self.event_catalog.as_deref()?.get(id))
                    .is_some_and(|def| def["primaryType"] == "character")
            }) && matches!(
                action["key"].as_str(),
                Some("support" | "oppose" | "attack")
            )
        }) {
            let action_turn = action["turn"].as_u64()?;
            let source = action["sourceId"].as_str()?;
            let card = &self.snapshot["instances"][source];
            let actor = card["controllerSeat"].as_str()?;
            let role = action["key"].as_str()?;
            let rotation = action["rotationSequence"].as_u64()?;
            let record = native
                .iter()
                .find(|record| record["actionId"] == action["id"]);
            let (conflict, chance) = if let Some(record) = record {
                if action_turn < retain_from {
                    return None;
                }
                let key: Value = serde_json::from_str(record["paymentKey"].as_str()?).ok()?;
                (record["conflictId"].as_str()?, key[2].as_u64()?)
            } else {
                if action_turn >= retain_from {
                    return None;
                }
                let conflict = if role == "attack" {
                    self.snapshot["attackHistory"]
                        .as_array()?
                        .iter()
                        .find(|attack| {
                            attack["attackerId"] == source && attack["turn"] == action_turn
                        })?["conflictId"]
                        .as_str()?
                } else {
                    self.archived_participation(actor, role, action_turn, &action["id"])?
                };
                (conflict, 0)
            };
            if !sources.insert((source, action_turn))
                || !(1..=turn).contains(&action_turn)
                || rotation == 0
                || rotation.checked_add(1)? >= serial
            {
                return None;
            }
            if action_turn < turn && archived_cancellations.contains(&(action_turn, conflict)) {
                let record = record?;
                let generation = self.ordinary_combat_generation(source, card)?;
                let (prior_rotation, prior_action) =
                    self.previous_basic_action(source, rotation)?;
                let kind = if role == "attack" {
                    "attack"
                } else {
                    "participate"
                };
                let key = json!([
                    action_turn,
                    actor,
                    chance,
                    source,
                    generation,
                    prior_rotation,
                    prior_action,
                    kind
                ])
                .to_string();
                let action_id = format!("card-action-{}", rotation + 1);
                if *record != json!({
                    "actor":actor,"id":source,"generation":generation,"kind":kind,
                    "conflictId":conflict,"paymentKey":key,"turn":action_turn,
                    "actionId":action_id,"rotationSequence":rotation,
                }) || *action != json!({
                    "id":action_id,"sourceId":source,"generation":generation,"turn":action_turn,
                    "rotationSequence":rotation,"key":role,"canceled":false,"preserved":false,
                }) || !self.snapshot["nativeCharacterRotations"].as_array()?.contains(&json!({
                    "id":source,"generation":generation,"turn":action_turn,"sequence":rotation,
                })) {
                    return None;
                }
                matched_native += 1;
                continue;
            }
            let commitment = conflicts.iter().find(|entry| entry["id"] == conflict)?["commitments"]
                .as_array()?
                .iter()
                .find(|entry| entry["cardActionId"] == action["id"]);
            let selection = if commitment.is_none() && role == "attack" {
                self.snapshot["attackHistory"]
                    .as_array()?
                    .iter()
                    .find(|attack| {
                        attack["attackerId"] == source
                            && attack["conflictId"] == conflict
                            && attack["turn"] == action_turn
                    })
            } else {
                commitment
            };
            let participant = self.basic_participant(
                actor,
                source,
                conflict,
                role,
                (rotation, chance),
                selection,
            )?;
            if participant.turn != action_turn || *action != participant.action_record() {
                return None;
            }
            if let Some(record) = record {
                if *record != participant.native_record()
                    || !self.snapshot["nativeCharacterRotations"]
                        .as_array()?
                        .contains(&participant.rotation_record())
                {
                    return None;
                }
                matched_native += 1;
            }
            if action_turn == turn {
                if self.action_chance_count(actor, turn) <= chance
                    || card["rotated"] != true
                    || card["rotationSequence"] != rotation
                    || *history.get(matched_history)? != &participant.history_record()
                {
                    return None;
                }
                matched_history += 1;
            }
            participants.push(participant);
        }
        self.reconcile_archived_ability_modifiers(&mut participants, conflicts, turn)?;
        self.reconcile_archived_opposition(&mut participants, conflicts)?;
        (matched_history == history.len()
            && matched_native
                == native
                    .iter()
                    .filter(|record| {
                        matches!(record["kind"].as_str(), Some("participate" | "attack"))
                    })
                    .count())
        .then_some(participants)
    }

    fn reconcile_archived_opposition(
        &self,
        participants: &mut [BasicParticipant<'_>],
        conflicts: &[Value],
    ) -> Option<()> {
        for conflict in conflicts.iter().filter(|conflict| {
            conflict["type"] == "psi"
                && conflict["alternateOppositionAbilities"] == json!(["intrigue"])
                && conflict["status"] == "resolved"
                && conflict["commitments"]
                    .as_array()
                    .is_some_and(Vec::is_empty)
        }) {
            let Some(alternate) = Self::opposition_ability(conflict, "oppose") else {
                continue;
            };
            for (actor, total) in conflict["resolvedOppositionBySeat"].as_object()? {
                let mut total = total.as_i64()?;
                let group: Vec<_> = participants
                    .iter_mut()
                    .filter(|entry| {
                        entry.belongs_to(conflict) && entry.role == "oppose" && entry.actor == actor
                    })
                    .collect();
                // TypeScript clears commitments after aftermath. Check that the
                // recorded total can be supplied by these entries with the
                // available abilities, then reconstruct one matching split.
                let mut sums = BTreeMap::from([(0i64, (0i64, 0i64))]);
                let mut history = Vec::with_capacity(group.len());
                for entry in &group {
                    let card = self.snapshot["instances"].get(entry.source)?;
                    let def = self.basic_conflict_character(entry.source, card)?;
                    let mut next = BTreeMap::new();
                    let choices = [
                        self.basic_conflict_strength(
                            card,
                            def,
                            conflict["type"].as_str()?,
                            entry.turn,
                        )?,
                        self.basic_conflict_strength(card, def, alternate, entry.turn)?,
                    ];
                    for &prior in sums.keys() {
                        for strength in choices {
                            let combined = prior.checked_add(strength)?;
                            if combined <= total {
                                next.entry(combined).or_insert((prior, strength));
                            }
                        }
                    }
                    history.push(std::mem::replace(&mut sums, next));
                }
                for (entry, sums) in group
                    .into_iter()
                    .rev()
                    .zip(std::iter::once(sums).chain(history.into_iter().rev()))
                {
                    let &(prior, strength) = sums.get(&total)?;
                    entry.strength = strength;
                    total = prior;
                }
                if total != 0 {
                    return None;
                }
            }
        }
        Some(())
    }

    // End-of-turn modifiers do not preserve target IDs in older saves. Match each
    // recorded side total against the remaining boosts from that turn. A side may
    // spend several boosts, but each event can contribute to only one side.
    fn reconcile_archived_ability_modifiers(
        &self,
        participants: &mut [BasicParticipant<'_>],
        conflicts: &[Value],
        turn: u64,
    ) -> Option<()> {
        let budgets = self.archived_ability_boosts(turn)?;
        let may_have_council_modifiers = self.snapshot["ongoingSponsorships"]
            .as_array()
            .is_some_and(|records| {
                records.iter().any(|record| {
                    record["targetId"]
                        .as_str()
                        .and_then(|id| {
                            self.basic_council_diplomacy_counter(
                                id,
                                &self.snapshot["instances"][id],
                            )
                        })
                        .is_some()
                })
            });
        if budgets.is_empty() && !may_have_council_modifiers {
            return Some(());
        }
        let mut scored = HashMap::<(u64, &str), Vec<(i64, i64)>>::new();
        for conflict in conflicts
            .iter()
            .filter(|conflict| conflict["status"] == "resolved")
        {
            let ability = match conflict["type"].as_str()? {
                "diplomacy" => "diplomacy",
                "intrigue" => "intrigue",
                "psi" => "psi",
                _ => continue,
            };
            let resolved = conflict["resolvedTurn"].as_u64()?;
            let budget = (resolved, ability);
            let council = ability == "diplomacy" && may_have_council_modifiers;
            if resolved >= turn || (!budgets.contains_key(&budget) && !council) {
                continue;
            }
            let mut groups = BTreeMap::<(&str, &str), (i64, i64, Option<usize>)>::new();
            for (index, entry) in participants.iter().enumerate() {
                if entry.belongs_to(conflict) && entry.role != "attack" {
                    let (strength, capacity, recipient) =
                        groups.entry((entry.role, entry.actor)).or_default();
                    *strength = strength.checked_add(entry.strength)?;
                    if entry.strength > 0 {
                        if council {
                            let host = self.snapshot["instances"].get(entry.source)?;
                            let [minimum, maximum] =
                                self.basic_archived_council_diplomacy(host, resolved)?;
                            *capacity = capacity.checked_add(maximum.checked_sub(minimum)?)?;
                        }
                        *recipient = Some(index);
                    }
                }
            }
            for ((role, actor), (base, capacity, recipient)) in groups {
                if role == "oppose" && Self::opposition_ability(conflict, role).is_some() {
                    continue;
                }
                let key = if role == "support" {
                    "resolvedSupportBySeat"
                } else {
                    "resolvedOppositionBySeat"
                };
                let recorded = conflict[key][actor].as_i64()?;
                let bonus = recorded.checked_sub(base).filter(|bonus| *bonus >= 0)?;
                if bonus == 0 {
                    continue;
                }
                let temporary = bonus.checked_sub(capacity.min(bonus))?;
                if temporary > 0 {
                    let cap = conflict["markedParticipantsAtResolution"]
                        .as_array()?
                        .iter()
                        .filter(|entry| entry["role"] == role && entry["seatId"] == actor)
                        .filter_map(|entry| {
                            entry[if ability == "intrigue" {
                                "doom"
                            } else {
                                "destiny"
                            }]
                            .as_i64()
                        })
                        .max()
                        .unwrap_or(0);
                    scored.entry(budget).or_default().push((temporary, cap));
                }
                let entry = participants.get_mut(recipient?)?;
                entry.strength = entry.strength.checked_add(bonus)?;
            }
        }
        for (budget, groups) in scored {
            let [ones, twos, marked] = *budgets.get(&budget)?;
            if marked == 0 {
                let (total, eligible_twos) = groups.into_iter().try_fold(
                    (0i64, 0i64),
                    |(total, eligible), (bonus, _)| {
                        Some((total.checked_add(bonus)?, eligible.checked_add(bonus / 2)?))
                    },
                )?;
                if total.checked_sub(2 * twos.min(eligible_twos))? > ones {
                    return None;
                }
            } else {
                Self::fits_archived_ability_budget(groups, [ones, twos, marked])?;
            }
        }
        Some(())
    }

    fn fits_archived_ability_budget(
        groups: Vec<(i64, i64)>,
        [ones, twos, marked]: [i64; 3],
    ) -> Option<()> {
        // Receiptless events no longer identify the target after Ready. A
        // recorded mark total bounds the native marks a participant could have had.
        let mut reachable = HashMap::from([((0i64, 0i64), 0i64)]);
        for (bonus, mark_cap) in groups {
            let largest = mark_cap.checked_add(2)?;
            let mut next = HashMap::new();
            for ((used_twos, used_destiny), used_ones) in reachable {
                for variable in 0..=(marked - used_destiny).min(bonus / 2) {
                    let minimum = 2 * variable;
                    let maximum = bonus.min(largest.checked_mul(variable)?);
                    for strength in minimum..=maximum {
                        let remaining = bonus - strength;
                        for fixed in 0..=(twos - used_twos).min(remaining / 2) {
                            let new_ones = used_ones.checked_add(remaining - 2 * fixed)?;
                            if new_ones <= ones {
                                next.entry((used_twos + fixed, used_destiny + variable))
                                    .and_modify(|prior: &mut i64| *prior = (*prior).min(new_ones))
                                    .or_insert(new_ones);
                            }
                        }
                    }
                }
            }
            if next.is_empty() {
                return None;
            }
            reachable = next;
        }
        Some(())
    }

    /// Resolved conflicts retain support action IDs. For opposition, accept an
    /// unambiguous matching seat and role once the native ledger expires.
    pub(crate) fn archived_participation(
        &self,
        actor: &str,
        role: &str,
        turn: u64,
        action: &Value,
    ) -> Option<&str> {
        let mut matches = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .filter(|conflict| {
                conflict["status"] == "resolved"
                    && conflict["resolvedTurn"] == turn
                    && (role != "support"
                        || conflict["actionRoundSupportActions"]
                            .as_array()
                            .is_some_and(|entries| entries.contains(action)))
                    && conflict["markedParticipantsAtResolution"]
                        .as_array()
                        .is_some_and(|participants| {
                            participants
                                .iter()
                                .any(|entry| entry["seatId"] == actor && entry["role"] == role)
                        })
            });
        let id = matches.next()?["id"].as_str()?;
        matches.next().is_none().then_some(id)
    }

    pub(crate) fn untyped_participation_prompt(
        &self,
        actor: &str,
        action: &str,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        let (role, rest) = action.split_once(':')?;
        if !matches!(role, "support" | "oppose") {
            return None;
        }
        let (source, conflict_id) = rest.split_once(':')?;
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|conflict| {
                conflict["id"] == conflict_id
                    && conflict["status"] == "initiated"
                    && conflict["type"] == "untyped"
            })?;
        let card = self.snapshot["instances"].get(source)?;
        if card["controllerSeat"] != actor
            || !self.basic_card_can_commit(source, card, conflict["commitments"].as_array()?)
        {
            return None;
        }
        let definition = self.basic_conflict_character(source, card)?;
        let options = self.untyped_participation_strengths(conflict, card, definition, role)?;
        if options.len() <= 1 {
            return None;
        }
        let generation = card["entryGeneration"].as_u64()?;
        let turn = self.snapshot["turn"].as_u64()?;
        let chance = self.action_chance_count(actor, turn);
        let (prior_rotation, prior_action) = self.previous_basic_action(source, serial)?;
        let payment_key = json!([
            turn,
            actor,
            chance,
            source,
            generation,
            prior_rotation,
            prior_action,
            "participate"
        ])
        .to_string();
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let options = options
            .iter()
            .map(|(ability, _)| json!({"id":format!("{ability}:{ability}:full"),"label":ability}))
            .collect::<Vec<_>>();
        Some(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose the ability used in this conflict.",
            "publicPrompt":format!("{name} is choosing a participation ability."),
            "options":options,"min":1,"max":1,
            "resume":{"flow":"participation-ability","instanceId":source,"generation":generation,
                "action":action,"questionSourceId":source,
                "questionSourceIdentity":self.vote_question_identity(source,true)?,
                "characterActionActor":{"actor":actor,"id":source,"generation":generation,
                    "kind":"participate","conflictId":conflict_id,"paymentKey":payment_key}},
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    pub(crate) fn submit_basic_participation(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
        selection: Option<&Value>,
        option: &str,
        next: usize,
        sequence: u64,
        serial: u64,
    ) -> Result<Admission, KernelError> {
        let Some((role, tail)) = option.split_once(':') else {
            return Ok(Admission::NeedsGameplay);
        };
        let mut parts = tail.split(':');
        let Some(source) = parts.next() else {
            return Ok(Admission::NeedsGameplay);
        };
        let Some(conflict) = parts.next() else {
            return Ok(Admission::NeedsGameplay);
        };
        let converted = parts.next();
        if parts.next().is_some() || matches!(converted, Some(mark) if mark != "leadership") {
            return Ok(Admission::NeedsGameplay);
        }
        let converted_selection = (converted == Some("leadership"))
            .then(|| json!({"sourceAbility":"leadership","asAbility":"intrigue"}));
        let turn = self.snapshot["turn"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("turn"))?;
        let chance = self.action_chance_count(actor, turn);

        if self.snapshot["instances"][source]["rotated"] != false {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(index) = self.snapshot["conflicts"].as_array().and_then(|conflicts| {
            conflicts
                .iter()
                .position(|c| c["id"] == conflict && c["status"] == "initiated")
        }) else {
            return Ok(Admission::NeedsGameplay);
        };
        let selection = selection
            .or_else(|| (self.snapshot["conflicts"][index]["type"] != "untyped").then_some(args));
        // The retained attack ledger does not record a separate counterattack
        // ability. Keep the explicit conversion path gated until it can replay.
        if Self::opposition_ability(&self.snapshot["conflicts"][index], role).is_some()
            && selection.is_some_and(|selected| {
                selected["asAbility"].is_string()
                    && selected["asAbility"] != selected["sourceAbility"]
            })
        {
            return Ok(Admission::NeedsGameplay);
        }
        let seat_index = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().position(|seat| seat["seatId"] == actor))
            .ok_or_else(|| KernelError::InvalidSnapshot("factions.seatId"))?;
        if serial + 2 >= MAX_SAFE_INTEGER {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let version = self.next_version()?;
        let mut active = self.snapshot["conflicts"][index].clone();
        let character = self
            .basic_conflict_character(source, &self.snapshot["instances"][source])
            .is_some();
        let records = if !character && admits_military(&active) {
            let Some(join) = self.basic_military_join(
                source,
                &self.snapshot["conflicts"][index],
                role,
                serial,
                false,
            ) else {
                return Ok(Admission::NeedsGameplay);
            };
            if join.actor != actor || join.join(&mut active).is_none() {
                return Ok(Admission::NeedsGameplay);
            }
            join.records()
        } else {
            let Some(participant) = self.basic_participant(
                actor,
                source,
                conflict,
                role,
                (serial, chance),
                converted_selection.as_ref().or(selection),
            ) else {
                return Ok(Admission::NeedsGameplay);
            };
            if participant.join(&mut active).is_none() {
                return Ok(Admission::NeedsGameplay);
            }
            vec![
                ("nativeCharacterRotations", participant.rotation_record()),
                ("sourceActions", participant.action_record()),
                ("participationHistory", participant.history_record()),
                ("nativeCharacterActions", participant.native_record()),
            ]
        };
        let original = self.snapshot.clone();
        self.snapshot["conflicts"][index] = active;
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["instances"][source]["rotated"] = true.into();
        self.snapshot["instances"][source]["rotationSequence"] = serial.into();
        for (field, record) in records {
            self.append_action_record(field, record);
        }
        self.note_basic_action(actor, seat_index, turn, chance, sequence, true);
        self.snapshot["passMarks"] = json!([]);
        self.snapshot["nextSerial"] = (serial + 2).into();
        let Some(prompt) = self.snapshot["initiative"][next]
            .as_str()
            .and_then(|actor| self.plan_basic_action(actor, None, None))
        else {
            self.snapshot = original;
            return Ok(Admission::NeedsGameplay);
        };
        let backup = prompt.is_forced_pass().then_some(original);
        self.write_basic_action_prompt(next, &prompt, sequence, serial + 2);
        self.complete_basic_action(actor, command_id, version, backup)
    }
}

pub(crate) struct BasicFleetLeader<'a> {
    pub(crate) id: &'a str,
    pub(crate) generation: u64,
    action: &'a str,
    turn: u64,
    rotation: u64,
    stopped: bool,
    pub(crate) strength: i64,
    pub(crate) destiny: bool,
}

pub(crate) struct BasicMilitaryJoin<'a> {
    source: &'a str,
    actor: &'a str,
    conflict: &'a str,
    pub(crate) role: &'a str,
    turn: u64,
    rotation: u64,
    location: bool,
    leaders: Vec<BasicFleetLeader<'a>>,
    suppress_leadership: bool,
    marked_leader_bonus: i64,
    pub(crate) opposition_bonus: i64,
    base_strength: Option<i64>,
    pub(crate) strength: i64,
}

impl BasicMilitaryJoin<'_> {
    pub(crate) fn source(&self) -> &str {
        self.source
    }
    pub(crate) fn role(&self) -> &str {
        self.role
    }
    pub(crate) fn belongs_to(&self, conflict: &Value) -> bool {
        conflict["id"] == self.conflict
    }

    pub(crate) fn seat(&self) -> &str {
        self.actor
    }

    pub(crate) fn supporter_count(&self) -> usize {
        1 + self.leaders.len()
    }

    fn leadership_total(&self) -> Option<i64> {
        let bonus = if self.leaders.iter().any(|leader| leader.destiny) {
            self.marked_leader_bonus
        } else {
            0
        };
        self.leaders.iter().try_fold(bonus, |sum, leader| {
            sum.checked_add(if self.suppress_leadership {
                0
            } else {
                leader.strength
            })
        })
    }

    fn strength_with_leadership(&self, leadership: i64) -> Option<i64> {
        self.base_strength
            .map_or(Some(0), |base| Some(base.checked_add(leadership)?.max(0)))
    }

    fn possible_releases(&self) -> Option<BTreeMap<(i64, usize), Vec<usize>>> {
        let mut options = BTreeMap::from([((0i64, 0usize, 0usize), Vec::new())]);
        let marked = self.leaders.iter().filter(|leader| leader.destiny).count();
        for (index, lead) in self.leaders.iter().enumerate() {
            if !lead.stopped || lead.turn >= self.turn {
                continue;
            }
            let next = options
                .iter()
                .map(|(&(strength, count, marked_count), released)| {
                    let mut released = released.clone();
                    released.push(index);
                    Some((
                        (
                            strength.checked_add(if self.suppress_leadership {
                                0
                            } else {
                                lead.strength
                            })?,
                            count + 1,
                            marked_count + usize::from(lead.destiny),
                        ),
                        released,
                    ))
                })
                .collect::<Option<Vec<_>>>()?;
            for (key, released) in next {
                options.entry(key).or_insert(released);
            }
        }
        let total = self.leadership_total()?;
        let mut result = BTreeMap::new();
        for ((leadership, count, marked_count), released) in options {
            let lost_bonus = if marked > 0 && marked_count == marked {
                self.marked_leader_bonus
            } else {
                0
            };
            let leadership = leadership.checked_add(lost_bonus)?;
            let remaining = self.strength_with_leadership(total.checked_sub(leadership)?)?;
            let loss = self.strength.checked_sub(remaining)?;
            result.entry((loss, count)).or_insert(released);
        }
        Some(result)
    }

    fn release_historical_leaders(&mut self, released: &[usize]) -> Option<()> {
        let mut index = 0;
        self.leaders.retain(|_| {
            let keep = !released.contains(&index);
            index += 1;
            keep
        });
        self.strength = self.strength_with_leadership(self.leadership_total()?)?;
        Some(())
    }

    fn action_id(&self) -> String {
        format!("card-action-{}", self.rotation + 1)
    }

    fn action_record(&self) -> Value {
        json!({"id":self.action_id(),"sourceId":self.source,"generation":2,"turn":self.turn,
            "rotationSequence":self.rotation,"key":self.role,"canceled":false,"preserved":false})
    }

    fn history_record(&self, source: &str, generation: u64, supported: bool) -> Value {
        let mut record = json!({"sourceId":source,"generation":generation,"turn":self.turn,"conflictId":self.conflict});
        if supported {
            record["supported"] = true.into();
        }
        record
    }

    fn role_record(&self) -> Value {
        json!({"id":self.source,"generation":2,"role":self.role,"cardActionId":self.action_id()})
    }

    pub(crate) fn records(&self) -> Vec<(&'static str, Value)> {
        let mut records = vec![
            ("sourceActions", self.action_record()),
            (
                "participationHistory",
                self.history_record(self.source, 2, self.role == "support"),
            ),
        ];
        for leader in &self.leaders {
            records.push((
                "participationHistory",
                self.history_record(leader.id, leader.generation, false),
            ));
        }
        records
    }

    pub(crate) fn join(&self, conflict: &mut Value) -> Option<()> {
        let support = self.role == "support";
        let side = if support {
            conflict["initiatorSeat"].as_str()?
        } else {
            self.actor
        };
        let commitment = if self.role == "attack" {
            json!({"instanceId":self.source,"seatId":self.actor,"sideSeat":side,"role":"attack",
                "sourceAbility":"military","asAbility":"military","cardActionId":self.action_id(),"entryGeneration":2})
        } else {
            json!({
                "monitoredCause":{"actor":self.actor,"origin":"voluntary"},"unpaidConflictModifiers":[],
                "entryGeneration":2,"cardActionId":self.action_id(),"instanceId":self.source,
                "seatId":self.actor,"sideSeat":side,"role":self.role,"sourceAbility":"military","asAbility":"military",
            })
        };
        conflict["commitments"].as_array_mut()?.push(commitment);
        if support {
            append_fleet_record(
                conflict,
                "actionRoundSupportActions",
                self.action_id().into(),
            )?;
        }
        if !conflict["historicalParticipantSeats"]
            .as_array()
            .is_some_and(|seats| seats.iter().any(|seat| seat == self.actor))
        {
            append_fleet_record(conflict, "historicalParticipantSeats", self.actor.into())?;
        }
        if !self.location && self.role != "attack" {
            append_fleet_record(conflict, "fleetRoleEntries", self.role_record())?;
        }
        if support {
            append_fleet_record(
                conflict,
                "fleetSupportEntries",
                json!({"id":self.source,"generation":2}),
            )?;
        }
        for leader in self
            .leaders
            .iter()
            .filter(|leader| leader.rotation < self.rotation)
        {
            add_fleet_leader_commitment(
                conflict,
                self.actor,
                self.source,
                leader.id,
                leader.generation,
                leader.action,
            )?;
        }
        Some(())
    }
}

fn add_fleet_leader_commitment(
    conflict: &mut Value,
    actor: &str,
    fleet: &str,
    leader: &str,
    generation: u64,
    action: &str,
) -> Option<()> {
    conflict["commitments"].as_array_mut()?.push(json!({
        "instanceId":leader,"seatId":actor,"sideSeat":actor,"role":"leader",
        "leadingFleetId":fleet,"entryGeneration":generation,
        "sourceAbility":"leadership","asAbility":"leadership","cardActionId":action,
    }));
    Some(())
}

pub(crate) fn replay_basic_joins(
    conflict: &mut Value,
    participants: &[BasicParticipant<'_>],
    fleets: &[BasicMilitaryJoin<'_>],
) -> Option<()> {
    enum Join<'a, 'game> {
        Character(&'a BasicParticipant<'game>),
        Fleet(&'a BasicMilitaryJoin<'game>),
        Leader(&'a BasicMilitaryJoin<'game>, &'a BasicFleetLeader<'game>),
    }
    let mut timeline = Vec::new();
    for entry in participants
        .iter()
        .filter(|entry| entry.belongs_to(conflict))
    {
        timeline.push((entry.rotation, Join::Character(entry)));
    }
    for fleet in fleets.iter().filter(|fleet| fleet.belongs_to(conflict)) {
        timeline.push((fleet.rotation, Join::Fleet(fleet)));
        for leader in fleet
            .leaders
            .iter()
            .filter(|leader| leader.rotation > fleet.rotation)
        {
            timeline.push((leader.rotation, Join::Leader(fleet, leader)));
        }
    }
    timeline.sort_by_key(|entry| entry.0);
    for (_, entry) in timeline {
        match entry {
            Join::Character(entry) => entry.join(conflict)?,
            Join::Fleet(fleet) => fleet.join(conflict)?,
            Join::Leader(fleet, leader) => add_fleet_leader_commitment(
                conflict,
                fleet.actor,
                fleet.source,
                leader.id,
                leader.generation,
                leader.action,
            )?,
        }
    }
    Some(())
}

// In schema v1 a stopped lead has no stop turn. The conflict retains totals
// for each seat and side plus the number of supporters, so resolve old leads
// against that evidence jointly instead of comparing one fleet with a seat total.
fn reconcile_archived_military_joins(
    conflict: &Value,
    joins: &mut [BasicMilitaryJoin<'_>],
    characters: &[BasicParticipant<'_>],
) -> Option<()> {
    let mut groups = BTreeMap::<(&str, &str), Vec<usize>>::new();
    let mut supporters = 0usize;
    for (index, fleet) in joins.iter().enumerate() {
        if fleet.belongs_to(conflict) && fleet.role != "attack" {
            groups
                .entry((fleet.role, fleet.actor))
                .or_default()
                .push(index);
            if fleet.role == "support" {
                supporters += fleet.supporter_count();
            }
        }
    }
    let characters: Vec<_> = characters
        .iter()
        .filter(|entry| entry.belongs_to(conflict))
        .collect();
    let need = supporters
        .checked_add(
            characters
                .iter()
                .filter(|entry| entry.role == "support")
                .count(),
        )?
        .checked_sub(usize::try_from(conflict["supportingParticipantCount"].as_u64()?).ok()?)?;
    let mut support = BTreeMap::from([(0usize, Vec::new())]);
    let mut released = Vec::new();
    for ((role, seat), indices) in groups {
        let key = if role == "support" {
            "resolvedSupportBySeat"
        } else {
            "resolvedOppositionBySeat"
        };
        let participants = characters
            .iter()
            .filter(|entry| entry.role == role && entry.actor == seat);
        let remaining = participants
            .clone()
            .try_fold(conflict[key][seat].as_i64()?, |total, entry| {
                total.checked_sub(entry.strength)
            })?;
        let alternative_strengths = participants
            .filter(|entry| !entry.archived_strengths.is_empty())
            .map(|entry| (entry.strength, entry.archived_strengths.clone()))
            .collect::<Vec<_>>();
        let maximum = indices
            .iter()
            .try_fold(0i64, |sum, &index| sum.checked_add(joins[index].strength))?;
        let nominal_loss = maximum.checked_sub(remaining)?;
        let max_loss = alternative_strengths
            .iter()
            .try_fold(nominal_loss, |loss, (base, strengths)| {
                loss.checked_add(strengths.iter().max()?.checked_sub(*base)?)
            })?;
        if max_loss < 0 {
            return None;
        }
        let mut options = BTreeMap::from([((0i64, 0usize), Vec::new())]);
        for index in indices {
            let mut combined = BTreeMap::new();
            let releases = joins[index].possible_releases()?;
            for ((amount, count), prior) in options {
                for (&(reduction, leaders), removed) in &releases {
                    let amount = amount.checked_add(reduction)?;
                    if amount <= max_loss {
                        combined
                            .entry((amount, count + leaders))
                            .or_insert_with(|| {
                                let mut selected: Vec<_> = prior.clone();
                                if !removed.is_empty() {
                                    selected.push((index, removed.clone()));
                                }
                                selected
                            });
                    }
                }
            }
            options = combined;
        }
        let alternatives: Vec<_> = options
            .into_iter()
            .filter_map(|((amount, count), removed)| {
                let adjustment = amount.checked_sub(nominal_loss)?;
                crate::resident_conflict_resolution::minimum_archived_strength_contributions(
                    adjustment,
                    &alternative_strengths,
                    &[],
                    0,
                )?;
                Some((count, removed))
            })
            .collect();
        if role == "oppose" {
            released.extend(alternatives.into_iter().next()?.1);
            continue;
        }
        let mut combined = BTreeMap::new();
        for (prior_count, prior) in support {
            for (count, removed) in &alternatives {
                let count = prior_count + count;
                if count <= need {
                    combined
                        .entry(count)
                        .or_insert_with(|| prior.iter().chain(removed).cloned().collect());
                }
            }
        }
        support = combined;
    }
    released.extend(support.remove(&need)?);
    for (index, leaders) in released {
        joins.get_mut(index)?.release_historical_leaders(&leaders)?;
    }
    Some(())
}

fn append_fleet_record(conflict: &mut Value, field: &str, record: Value) -> Option<()> {
    if conflict[field].is_null() {
        conflict[field] = json!([]);
    }
    conflict[field].as_array_mut()?.push(record);
    Some(())
}

impl ResidentMatch {
    pub(crate) fn basic_leader_destiny_at(
        &self,
        id: &str,
        card: &Value,
        serial: u64,
    ) -> Option<bool> {
        let definition = self
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        let printed = if definition["picturedMarksOnly"] == true {
            0
        } else {
            definition["printedMarks"]["destiny"].as_u64().unwrap_or(0)
        };
        let marks = card["marks"]["destiny"].as_u64().unwrap_or(0);
        let later = self.snapshot["operations"]
            .as_array()?
            .iter()
            .filter(|operation| {
                operation["kind"] == "markGrant"
                    && operation["mark"] == "destiny"
                    && operation["targetInstanceId"] == id
                    && operation["reversed"] == false
            })
            .try_fold(0u64, |sum, operation| {
                let granted: u64 = operation["id"]
                    .as_str()?
                    .strip_prefix("op-")?
                    .parse()
                    .ok()?;
                sum.checked_add(if granted >= serial {
                    operation["amount"].as_u64()?
                } else {
                    0
                })
            })?;
        Some(printed.checked_add(marks.checked_sub(later)?)? > 0)
    }

    pub(crate) fn fleet_leads_at(
        &self,
        fleet: &str,
        rotation: u64,
        archived: bool,
    ) -> Option<Vec<BasicFleetLeader<'_>>> {
        let mut latest = HashMap::new();
        for action in self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let Some(serial) = action["rotationSequence"]
                .as_u64()
                .filter(|serial| *serial < rotation)
            else {
                continue;
            };
            // A subsequent rotation rules out an earlier lead for historical joins.
            if archived || (action["key"] == "lead" && action.get("stopped").is_none()) {
                let id = action["sourceId"].as_str()?;
                let previous = latest.entry(id).or_insert((serial, action));
                if previous.0 < serial {
                    *previous = (serial, action);
                }
            }
        }
        self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter_map(|(id, card)| {
                if !archived && card["zone"] == "removed" {
                    return None;
                }
                let (_, action) = latest.get(id.as_str())?;
                (action["key"] == "lead" && action["leadingFleetId"] == fleet).then(|| {
                    Some(BasicFleetLeader {
                        id,
                        generation: action["generation"].as_u64()?,
                        action: action["id"].as_str()?,
                        turn: action["turn"].as_u64()?,
                        rotation: action["rotationSequence"].as_u64()?,
                        stopped: action["stopped"] == true,
                        strength: self
                            .basic_leadership_rating(id, card)?
                            .saturating_add(self.combined_leadership_bonus(fleet)),
                        destiny: self.basic_leader_destiny_at(id, card, rotation)?,
                    })
                })
            })
            .collect()
    }

    pub(crate) fn basic_military_join<'a>(
        &'a self,
        source: &'a str,
        conflict: &'a Value,
        role: &'a str,
        rotation: u64,
        archived: bool,
    ) -> Option<BasicMilitaryJoin<'a>> {
        let card = self.snapshot["instances"].get(source)?;
        let Some(definition) = self.basic_location_entry(source, card) else {
            return self.basic_fleet_join(source, conflict, role, rotation, archived);
        };
        let turn = conflict["declaredTurn"].as_u64()?;
        let actor = self.basic_location_control(source, card, turn)?.0;
        if !matches!(role, "oppose" | "attack")
            || conflict["type"] != "military"
            || (role == "oppose"
                && (conflict["targetLocationId"] != source
                    || conflict["targetFactionSeat"] != actor))
            || rotation >= MAX_SAFE_INTEGER
        {
            return None;
        }
        let (neutralized, wounds) = if archived && self.snapshot["attackHistory"].is_array() {
            self.attack_damage_at_turn(source, turn)?
        } else {
            (
                card["neutralized"].as_bool()?,
                card["normalDamage"].as_i64()?,
            )
        };
        let base_strength = if !neutralized && role == "oppose" {
            let military =
                self.basic_location_military_with_aura(definition, Some(actor), turn, rotation)?;
            if !archived
                && conflict["status"] == "initiated"
                && military
                    != self.basic_location_military_with_aura(
                        definition,
                        Some(actor),
                        turn,
                        u64::MAX,
                    )?
            {
                return None;
            }
            Some(military.checked_sub(wounds)?)
        } else {
            None
        };
        Some(BasicMilitaryJoin {
            source,
            actor,
            conflict: conflict["id"].as_str()?,
            role,
            turn,
            rotation,
            location: true,
            leaders: Vec::new(),
            suppress_leadership: false,
            marked_leader_bonus: 0,
            opposition_bonus: 0,
            base_strength,
            strength: base_strength.unwrap_or(0).max(0),
        })
    }

    pub(crate) fn basic_fleet_join<'a>(
        &'a self,
        fleet: &'a str,
        conflict: &'a Value,
        role: &'a str,
        rotation: u64,
        archived: bool,
    ) -> Option<BasicMilitaryJoin<'a>> {
        let card = self.snapshot["instances"].get(fleet)?;
        let actor = card["controllerSeat"].as_str()?;
        let definition = self.basic_fleet_entry_at(fleet, card, rotation)?;
        if !self.home_defense_admits(fleet, card, conflict, archived)
            || !self.prior_fleet_admits(fleet, card, conflict, role, rotation)
        {
            return None;
        }
        let turn = conflict["declaredTurn"].as_u64()?;
        let historical = (archived || self.finished_at_turn_end()).then_some((turn, u64::MAX));
        let printed = self.fleet_printed_military(card, definition, historical)?;
        let suppress_leadership = self.fleet_leadership_suppressed(fleet, card, historical)?;
        let military = self.basic_fleet_military_at(definition, printed, turn, u64::MAX)?;
        let marked_leader_bonus = crate::resident_sponsorship::basic_alliance_fleet_rule(
            definition,
            self.snapshot["manifest"]["rulesetId"].as_str()?,
        )
        .and_then(|rule| rule["militaryWhileLedByMark"]["amount"].as_i64())
        .unwrap_or(0);
        if !admits_military(conflict)
            || !matches!(role, "support" | "oppose" | "attack")
            || definition["printedAbilities"]["military"].as_i64()? <= 0
            || rotation >= MAX_SAFE_INTEGER
        {
            return None;
        }
        let leaders = self.fleet_leads_at(fleet, rotation, archived)?;
        for leader in &leaders {
            if !self.participation_admits(
                self.snapshot["instances"].get(leader.id)?,
                conflict,
                archived,
            ) {
                return None;
            }
        }
        let (neutralized, wounds) = if let Some(loss) = self
            .archived_fusion_loss(conflict)?
            .map(|casualties| casualties.fleet)
            .filter(|loss| loss.target == fleet)
        {
            (false, loss.prior_wounds)
        } else if archived && self.snapshot["attackHistory"].is_array() {
            self.attack_damage_at_turn(fleet, turn)?
        } else {
            (
                card["neutralized"].as_bool()?,
                card["normalDamage"].as_i64()?,
            )
        };
        let base_strength = if !neutralized && role != "attack" {
            Some(military.checked_sub(wounds)?)
        } else {
            None
        };
        let mut opposition_bonus = if role == "oppose"
            && !neutralized
            && let Some(rule) = crate::resident_sponsorship::basic_victory_fleet_rule(
                definition,
                self.snapshot["manifest"]["rulesetId"].as_str()?,
            )
            && self.basic_elder_restricted_conflict(conflict)?
        {
            rule["elderConflictOpposition"].as_i64()?
        } else {
            0
        };
        if role == "oppose" && !neutralized {
            opposition_bonus += self.combined_opposition_bonus(fleet, conflict);
        }
        let mut join = BasicMilitaryJoin {
            source: fleet,
            actor,
            conflict: conflict["id"].as_str()?,
            role,
            turn: conflict["declaredTurn"].as_u64()?,
            rotation,
            location: false,
            leaders,
            suppress_leadership,
            marked_leader_bonus,
            opposition_bonus,
            base_strength,
            strength: 0,
        };
        join.strength = join.strength_with_leadership(join.leadership_total()?)?;
        Some(join)
    }

    fn append_leaders_after_join<'a>(&'a self, fleet: &mut BasicMilitaryJoin<'a>) -> Option<()> {
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let actions = self.snapshot["sourceActions"].as_array()?;
        // In the ordinary action model a sustained leader cannot rotate again.
        // A later action in this round proves an older, stopped lead was released at Ready.
        fleet.leaders.retain(|leader| {
            !leader.stopped
                || leader.turn >= fleet.turn
                || !actions
                    .iter()
                    .any(|action| action["sourceId"] == leader.id && action["turn"] == fleet.turn)
        });
        for action in actions.iter().filter(|action| {
            action["key"] == "lead"
                && action["leadingFleetId"] == fleet.source
                && action["turn"] == fleet.turn
        }) {
            let rotation = action["rotationSequence"].as_u64()?;
            if rotation <= fleet.rotation {
                continue;
            }
            let id = action["sourceId"].as_str()?;
            if rotation >= serial || fleet.leaders.iter().any(|leader| leader.id == id) {
                return None;
            }
            let card = self.snapshot["instances"].get(id)?;
            let conflict = self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .find(|conflict| conflict["id"] == fleet.conflict)?;
            if !self.participation_admits(
                card,
                conflict,
                fleet.turn < self.snapshot["turn"].as_u64()?,
            ) {
                return None;
            }
            fleet.leaders.push(BasicFleetLeader {
                id,
                generation: action["generation"].as_u64()?,
                action: action["id"].as_str()?,
                turn: fleet.turn,
                rotation,
                stopped: action["stopped"] == true,
                strength: self.basic_leadership_rating(id, card)?,
                destiny: false,
            });
        }
        if fleet.marked_leader_bonus > 0 {
            // Combat is resolved at its own action serial, but final contribution
            // includes grants after commitment and excludes grants in later rounds.
            let cutoff = self.snapshot["eventPlays"]
                .as_array()?
                .iter()
                .filter(|play| play["turn"].as_u64().is_some_and(|turn| turn > fleet.turn))
                .filter_map(|play| play["operationIds"].as_array())
                .flatten()
                .filter_map(|id| id.as_str()?.strip_prefix("op-")?.parse::<u64>().ok())
                .min()
                .unwrap_or(serial);
            for leader in &mut fleet.leaders {
                let card = self.snapshot["instances"].get(leader.id)?;
                leader.destiny = self.basic_leader_destiny_at(leader.id, card, cutoff)?;
            }
        }
        fleet.strength = fleet.strength_with_leadership(fleet.leadership_total()?)?;
        Some(())
    }

    pub(crate) fn record_leadership_in_conflicts(
        &mut self,
        actor: &str,
        fleet: &str,
        leader: &str,
        generation: u64,
        action: &str,
    ) -> Option<()> {
        let turn = self.snapshot["turn"].as_u64()?;
        let leader_card = self.snapshot["instances"].get(leader)?;
        for conflict in self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .filter(|conflict| conflict["status"] == "initiated")
        {
            if conflict["commitments"]
                .as_array()?
                .iter()
                .any(|entry| entry["instanceId"] == fleet)
                && !self.participation_admits(leader_card, conflict, false)
            {
                return None;
            }
        }
        let conflicts = self.snapshot["conflicts"].as_array_mut()?;
        let mut history = Vec::new();
        for conflict in conflicts
            .iter_mut()
            .filter(|conflict| conflict["status"] == "initiated")
        {
            if conflict["commitments"]
                .as_array()?
                .iter()
                .any(|entry| entry["instanceId"] == fleet)
            {
                add_fleet_leader_commitment(conflict, actor, fleet, leader, generation, action)?;
                history.push(
                    json!({"sourceId":leader,"generation":generation,"turn":turn,
                    "conflictId":conflict["id"]}),
                );
            }
        }
        for record in history {
            self.append_action_record("participationHistory", record);
        }
        Some(())
    }

    pub(crate) fn validated_military_joins<'a>(
        &'a self,
        history: &'a [Value],
    ) -> Option<Vec<BasicMilitaryJoin<'a>>> {
        let turn = self.snapshot["turn"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let stored = self.snapshot["participationHistory"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut expected_history = Vec::new();
        let mut joins = Vec::new();
        let mut unique = HashSet::new();
        for action in self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let Some(role @ ("support" | "oppose" | "attack")) = action["key"].as_str() else {
                continue;
            };
            let fleet = action["sourceId"].as_str()?;
            let definition = self
                .event_catalog
                .as_ref()?
                .get(self.snapshot["instances"][fleet]["definitionId"].as_str()?)?;
            if definition["primaryType"] == "character" {
                continue;
            }
            let location = definition["primaryType"] == "location";
            if action["generation"] != 2
                || (location && !matches!(role, "oppose" | "attack"))
                || (!location && definition["primaryType"] != "fleet")
            {
                return None;
            }
            let rotation = action["rotationSequence"].as_u64()?;
            let action_turn = action["turn"].as_u64()?;
            let attack_conflict = if role == "attack" {
                let attack = self.snapshot["attackHistory"]
                    .as_array()?
                    .iter()
                    .find(|entry| {
                        entry["id"] == format!("attack-history-{}", rotation.saturating_add(2))
                            && entry["attackerId"] == fleet
                    })?;
                Some(&attack["conflictId"])
            } else {
                None
            };
            let mut conflicts = history.iter().filter(|conflict| {
                if let Some(id) = attack_conflict {
                    return conflict["id"] == *id;
                }
                if location {
                    return conflict["declaredTurn"] == action_turn
                        && conflict["targetLocationId"] == fleet;
                }
                conflict["fleetRoleEntries"]
                    .as_array()
                    .is_some_and(|entries| {
                        entries
                            .iter()
                            .any(|entry| entry["cardActionId"] == action["id"])
                    })
            });
            let conflict = conflicts.next()?;
            if conflicts.next().is_some()
                || !unique.insert((fleet, action_turn))
                || !(1..=turn).contains(&action_turn)
                || rotation == 0
                || rotation.checked_add(1)? >= serial
                || conflict["declaredTurn"] != action_turn
            {
                return None;
            }
            let mut fleet =
                self.basic_military_join(fleet, conflict, role, rotation, action_turn < turn)?;
            if !location {
                self.append_leaders_after_join(&mut fleet)?;
            }
            if *action != fleet.action_record() {
                return None;
            }
            if action_turn == turn {
                expected_history.push((
                    rotation,
                    fleet.history_record(fleet.source, 2, role == "support"),
                ));
                for leader in &fleet.leaders {
                    expected_history.push((
                        rotation.max(leader.rotation),
                        fleet.history_record(leader.id, leader.generation, false),
                    ));
                }
            }
            joins.push(fleet);
        }
        let archived_military = history.iter().filter(|conflict| {
            admits_military(conflict)
                && conflict["status"] == "resolved"
                && conflict["declaredTurn"]
                    .as_u64()
                    .is_some_and(|declared| declared < turn)
        });
        let mut characters = None;
        for conflict in archived_military {
            let entries = if conflict["alternateParticipationAbilities"]
                .as_array()
                .is_some_and(|abilities| !abilities.is_empty())
            {
                if characters.is_none() {
                    characters = Some(self.basic_participation()?);
                }
                characters.as_deref()?
            } else {
                &[]
            };
            reconcile_archived_military_joins(conflict, &mut joins, entries)?;
        }
        let is_military = |entry: &&Value| {
            history
                .iter()
                .any(|conflict| conflict["id"] == entry["conflictId"] && admits_military(conflict))
                && !self.character_participation_history(entry)
        };
        expected_history.sort_by_key(|entry| entry.0);
        stored
            .iter()
            .filter(is_military)
            .eq(expected_history.iter().map(|(_, row)| row))
            .then_some(joins)
    }

    fn opposition_ability<'a>(conflict: &'a Value, role: &str) -> Option<&'a str> {
        (role == "oppose")
            .then(|| {
                conflict["alternateOppositionAbilities"]
                    .as_array()?
                    .first()?
                    .as_str()
            })
            .flatten()
    }

    fn untyped_participation_abilities(
        &self,
        conflict: &Value,
        role: &str,
    ) -> Option<Vec<&'static str>> {
        if conflict["declarationBlankedAtReveal"] == true
            || !matches!(role, "support" | "oppose" | "attack")
        {
            return None;
        }
        let behavior = crate::deck_validation::builtin_rules()
            .ok()?
            .resolve_behavior(conflict["behaviorId"].as_str()?)?;
        let rule = &behavior["conflict"];
        if rule["chooseAlternateParticipation"] != true || !rule["pawnConflict"].is_null() {
            return None;
        }
        let mut result = Vec::new();
        for (field, printed) in [
            (
                "alternateParticipationAbilities",
                "allowAlternateParticipation",
            ),
            ("alternateOppositionAbilities", "allowAlternateOpposition"),
        ] {
            if field == "alternateOppositionAbilities" && role == "support" {
                continue;
            }
            let Some(printed) = rule[printed].as_array() else {
                continue;
            };
            for ability in conflict[field].as_array()? {
                let ability = crate::resident_event::static_ability(ability.as_str()?)?;
                if printed.iter().any(|entry| entry == ability) && !result.contains(&ability) {
                    result.push(ability);
                }
            }
        }
        Some(result)
    }

    fn untyped_participation_strengths(
        &self,
        conflict: &Value,
        card: &Value,
        definition: &Value,
        role: &str,
    ) -> Option<Vec<(&'static str, i64)>> {
        let turn = conflict["declaredTurn"].as_u64()?;
        let mut result = Vec::new();
        for ability in self.untyped_participation_abilities(conflict, role)? {
            let strength = self.basic_conflict_strength(card, definition, ability, turn)?;
            if strength > 0 {
                result.push((ability, strength));
            }
        }
        Some(result)
    }

    fn quoted_participation_ability<'a>(
        &self,
        conflict: &'a Value,
        card: &Value,
        definition: &Value,
        role: &str,
    ) -> Option<(&'a str, i64)> {
        if conflict["type"] == "untyped" {
            return Some(
                self.untyped_participation_strengths(conflict, card, definition, role)?
                    .into_iter()
                    .max_by_key(|(_, strength)| *strength)
                    .unwrap_or(("untyped", 0)),
            );
        }
        self.ordinary_participation_ability(conflict, card, definition, role)
    }

    fn ordinary_participation_ability<'a>(
        &self,
        conflict: &'a Value,
        card: &Value,
        definition: &Value,
        role: &str,
    ) -> Option<(&'a str, i64)> {
        let fallback = conflict["type"].as_str()?;
        if fallback == "untyped" {
            return Some(
                self.untyped_participation_strengths(conflict, card, definition, role)?
                    .first()
                    .copied()
                    .unwrap_or(("untyped", 0)),
            );
        }
        let turn = conflict["declaredTurn"].as_u64()?;
        let mut strength = self.basic_conflict_strength(card, definition, fallback, turn)?;
        if strength <= 0 && role != "attack" {
            let opposition = (role == "oppose")
                .then(|| conflict["alternateOppositionAbilities"].as_array())
                .flatten()
                .into_iter()
                .flatten();
            for ability in conflict["alternateParticipationAbilities"]
                .as_array()?
                .iter()
                .chain(opposition)
                .map_while(Value::as_str)
            {
                let alternate = self.basic_conflict_strength(card, definition, ability, turn)?;
                if alternate > 0 {
                    return Some((ability, alternate));
                }
            }
            strength = 0;
        }
        Some((fallback, strength))
    }

    pub(crate) fn ordinary_conflict_totals(&self, conflict: &Value) -> Option<[i64; 2]> {
        let turn = conflict["declaredTurn"].as_u64()?;
        let danger = self.dangerous_game_bonus(conflict, None)?;
        let mut totals = [0, self.live_automatic_opposition(conflict)?];
        for entry in conflict["commitments"].as_array()? {
            let Some(role @ ("support" | "oppose")) = entry["role"].as_str() else {
                continue;
            };
            let id = entry["instanceId"].as_str()?;
            let card = self.snapshot["instances"].get(id)?;
            let side = &mut totals[usize::from(role == "oppose")];
            let strength = if let Some(definition) = self.basic_conflict_character(id, card) {
                let ability = entry["sourceAbility"].as_str()?;
                opposition_strength(
                    self.basic_conflict_strength(card, definition, ability, turn)?,
                    entry["halfContribution"] == true,
                )
            } else if admits_military(conflict) {
                let serial = self.snapshot["nextSerial"].as_u64()?;
                let fleet = self.basic_military_join(id, conflict, role, serial, false)?;
                fleet.strength.checked_add(fleet.opposition_bonus)?
            } else {
                return None;
            };
            *side = side.checked_add(strength)?;
            if role == "oppose" && card["neutralized"] != true {
                *side = side.checked_add(danger)?;
            }
        }
        Some(totals)
    }

    pub(crate) fn ordinary_participation_capacity(
        &self,
        conflict: &Value,
        actor: &str,
    ) -> Option<[Value; 2]> {
        self.ordinary_conflict_ready(conflict, actor)?
            .iter()
            .try_fold([0i64; 2], |total, option| {
                Some([
                    total[0].checked_add(option.strength.max(0))?,
                    total[1].checked_add(
                        option
                            .opposition
                            .max(0)
                            .checked_mul(if option.half_opposition { 1 } else { 2 })?,
                    )?,
                ])
            })
            .map(|[support, twice_opposition]| {
                [support.into(), participation_quote(twice_opposition, true)]
            })
    }

    fn ordinary_conflict_ready(
        &self,
        conflict: &Value,
        actor: &str,
    ) -> Option<Vec<ConflictCharacter<'_>>> {
        let ability = conflict["type"].as_str()?;
        if !matches!(
            ability,
            "diplomacy" | "intrigue" | "psi" | "leadership" | "military" | "untyped"
        ) {
            return None;
        }
        let turn = conflict["declaredTurn"].as_u64()?;
        let entries = conflict["commitments"].as_array()?;
        self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter_map(|(id, card)| {
                let definition = self.basic_conflict_character(id, card)?;
                (card["controllerSeat"] == actor && self.basic_card_can_commit(id, card, entries))
                    .then(|| {
                        let (_, strength) = self
                            .quoted_participation_ability(conflict, card, definition, "support")?;
                        let (opposition_ability, opposition) = if ability != "untyped"
                            && let Some(alternate) = Self::opposition_ability(conflict, "oppose")
                            && self.snapshot["currentArgs"]["sourceAbility"] == alternate
                        {
                            (
                                alternate,
                                self.basic_conflict_strength(card, definition, alternate, turn)?,
                            )
                        } else {
                            self.quoted_participation_ability(conflict, card, definition, "oppose")?
                        };
                        Some(ConflictCharacter {
                            id,
                            definition,
                            strength,
                            opposition,
                            half_opposition: half_opposition(
                                conflict,
                                "oppose",
                                opposition_ability,
                            ),
                            intrigue_leadership: if conflict["type"] == "intrigue"
                                && self.converts_leadership_to_intrigue(card)
                            {
                                self.basic_conflict_strength(card, definition, "leadership", turn)
                                    .unwrap_or(0)
                                    .max(0)
                            } else {
                                0
                            },
                        })
                    })
            })
            .collect::<Option<Vec<_>>>()
            .map(|mut ready| {
                ready.retain(|entry| {
                    entry.strength > 0 || entry.opposition > 0 || entry.intrigue_leadership > 0
                });
                ready
            })
    }

    fn ordinary_attack_targets<'a>(
        &'a self,
        conflict: &'a Value,
        actor: &str,
    ) -> Option<Vec<(&'a str, &'a Value)>> {
        let turn = self.snapshot["turn"].as_u64()?;
        use crate::resident_event::{CombatRestriction, has_combat_restriction};
        Some(
            conflict["commitments"]
                .as_array()?
                .iter()
                .filter_map(|entry| {
                    if entry["seatId"] == actor
                        || !matches!(entry["role"].as_str()?, "support" | "oppose" | "attack")
                    {
                        return None;
                    }
                    let id = entry["instanceId"].as_str()?;
                    let card = self.snapshot["instances"].get(id)?;
                    (card["neutralized"] == false
                        && !has_combat_restriction(card, CombatRestriction::NoBeingAttacked, turn)
                        && !self.printed_cannot_be_attacked(card)
                        && card["entryGeneration"] == entry["entryGeneration"]
                        && self.basic_conflict_character(id, card).is_some())
                    .then_some((id, card))
                })
                .collect(),
        )
    }

    pub(crate) fn basic_ordinary_conflict_options(
        &self,
        chooser: &str,
        conflict: &Value,
        title: &str,
    ) -> Option<Vec<Value>> {
        if admits_military(conflict) {
            return self.mixed_conflict_options(chooser, conflict, title);
        }
        let totals = self.ordinary_conflict_totals(conflict)?;
        let ready = self.ordinary_conflict_ready(conflict, chooser)?;
        let id = conflict["id"].as_str()?;
        let mut options = Vec::new();
        for source in &ready {
            let name = source.definition["name"].as_str()?;
            for (index, (role, verb, side)) in [
                ("support", "Support", "support"),
                ("oppose", "Oppose", "opposition"),
            ]
            .into_iter()
            .enumerate()
            {
                let strength = if role == "support" {
                    source.strength
                } else {
                    source.opposition
                };
                if strength > 0 {
                    options.push(
                        json!({"id":format!("{role}:{}:{id}", source.id),"conflictId":id,
                        "participationStrength":participation_quote(strength, role == "oppose" && source.half_opposition),
                        "label":format!("{verb} {title} with {name} — {side} is {}.",totals[index])}),
                    );
                }
                if source.intrigue_leadership > 0
                    && !(role == "oppose" && Self::opposition_ability(conflict, "oppose").is_some())
                {
                    options.push(
                        json!({"id":format!("{role}:{}:{id}:leadership", source.id),"conflictId":id,
                        "participationStrength":source.intrigue_leadership,
                        "label":format!("{verb} {title} with {name} using Leadership.")}),
                    );
                }
            }
        }
        options.extend(self.basic_character_attack_options(chooser, conflict, &ready)?);
        Some(options)
    }

    fn basic_character_attack_options(
        &self,
        chooser: &str,
        conflict: &Value,
        ready: &[ConflictCharacter<'_>],
    ) -> Option<Vec<Value>> {
        if self.attacks_banned_this_turn() {
            return Some(Vec::new());
        }
        let turn = self.snapshot["turn"].as_u64()?;
        use crate::resident_event::{CombatRestriction, has_combat_restriction};
        let targets = self.ordinary_attack_targets(conflict, chooser)?;
        let id = conflict["id"].as_str()?;
        let mut options = Vec::new();
        let commitments = conflict["commitments"].as_array()?;
        let half_target = commitments
            .iter()
            .any(|entry| entry["halfContribution"] == true);
        let attackers: Vec<_> = if half_target {
            let ready_by_id: HashMap<_, _> = ready
                .iter()
                .map(|entry| (entry.id, entry.definition))
                .collect();
            self.snapshot["instances"]
                .as_object()?
                .iter()
                .filter_map(|(source, card)| {
                    if let Some(definition) = ready_by_id.get(source.as_str()) {
                        Some((source.as_str(), *definition, true))
                    } else if card["controllerSeat"] == chooser
                        && self.basic_card_can_commit(source, card, commitments)
                    {
                        Some((
                            source.as_str(),
                            self.basic_conflict_character(source, card)?,
                            false,
                        ))
                    } else {
                        None
                    }
                })
                .collect()
        } else {
            ready
                .iter()
                .map(|entry| (entry.id, entry.definition, true))
                .collect()
        };
        for (source, definition, offered) in attackers {
            if has_combat_restriction(
                &self.snapshot["instances"][source],
                CombatRestriction::NoAttack,
                turn,
            ) || self.printed_cannot_attack(&self.snapshot["instances"][source])
            {
                continue;
            }
            let name = definition["name"].as_str()?;
            for (target, card) in &targets {
                let target_entry = commitments
                    .iter()
                    .find(|entry| entry["instanceId"] == *target)?;
                if !offered && target_entry["halfContribution"] != true {
                    continue;
                }
                let fallback = conflict["type"].as_str()?;
                let as_ability = target_entry["asAbility"].as_str()?;
                let ability = if target_entry["halfContribution"] == true
                    || conflict["alternateParticipationAbilities"]
                        .as_array()?
                        .iter()
                        .any(|entry| entry == as_ability)
                {
                    as_ability
                } else if let Some(alternate) = Self::opposition_ability(conflict, "oppose")
                    && target_entry["asAbility"] == alternate
                {
                    alternate
                } else {
                    fallback
                };
                let fighter = &self.snapshot["instances"][source];
                if self.basic_conflict_strength(
                    fighter,
                    definition,
                    ability,
                    conflict["declaredTurn"].as_u64()?,
                )? <= 0
                {
                    continue;
                }
                if ability != fallback && target_entry["sourceAbility"] != ability {
                    return None;
                }
                let target_name = self.basic_conflict_character(target, card)?["name"].as_str()?;
                options.push(json!({"id":format!("attack:{source}:{target}:{id}"),
                    "label":format!("Attack {target_name} with {name}.")}));
            }
        }
        Some(options)
    }

    pub(crate) fn basic_card_can_commit(
        &self,
        id: &str,
        card: &Value,
        commitments: &[Value],
    ) -> bool {
        card["neutralized"] == false
            && card["rotated"] == false
            && card["neutralizedAtTurn"] != self.snapshot["turn"]
            && !commitments.iter().any(|entry| entry["instanceId"] == id)
    }

    pub(crate) fn basic_leadership_conflict_preview(
        &self,
        leader: &str,
        target: &str,
        before: i64,
        after: i64,
        last_conflict: Option<&Value>,
    ) -> Option<LeadershipConflictPreview> {
        let instances = self.snapshot["instances"].as_object()?;
        let seats = self.snapshot["factions"].as_array()?;
        let target_card = instances.get(target)?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let mut roles = Vec::new();
        let mut impact = Vec::new();
        let mut threats = Vec::new();
        let mut rewards_before = Vec::new();
        let mut rewards_after = Vec::new();
        for (index, conflict) in self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .chain(last_conflict)
            .filter(|conflict| {
                matches!(conflict["status"].as_str(), Some("initiated" | "declared"))
            })
            .enumerate()
        {
            if conflict["type"] != "military" {
                if index >= 8 {
                    continue;
                }
                let [support, oppose] = self.ordinary_conflict_totals(conflict)?;
                let margin = support.checked_sub(oppose)?;
                let untyped = conflict["type"] == "untyped";
                let entries = conflict["commitments"].as_array()?;
                let mut projected = margin;
                if untyped && admits_military(conflict) {
                    if let Some(entry) = entries.iter().find(|entry| entry["instanceId"] == target)
                    {
                        let change = after.checked_sub(before)?;
                        projected = match entry["role"].as_str()? {
                            "support" => margin.checked_add(change)?,
                            "oppose" => margin.checked_sub(change)?,
                            _ => margin,
                        };
                    }
                }
                let mut capacities = Vec::new();
                let mut attackers = HashMap::new();
                for faction in seats {
                    let seat = faction["seatId"].as_str()?;
                    let ready = self.ordinary_conflict_ready(conflict, seat)?;
                    let mut capacity = [0i64; 2];
                    let mut future = [0i64; 2];
                    for card in &ready {
                        let values = [
                            card.strength,
                            if untyped {
                                card.opposition
                            } else {
                                card.strength
                            },
                        ];
                        for side in 0..capacity.len() {
                            capacity[side] = capacity[side].checked_add(values[side])?;
                            if card.id != leader {
                                future[side] = future[side].checked_add(values[side])?;
                            }
                        }
                    }
                    if untyped && admits_military(conflict) {
                        for (id, card) in instances {
                            if card["controllerSeat"] != seat
                                || !self.basic_card_can_commit(id, card, entries)
                                || self.basic_sponsored_fleet(id, card).is_none()
                            {
                                continue;
                            }
                            for (side, role) in ["support", "oppose"].into_iter().enumerate() {
                                let Some(join) =
                                    self.basic_fleet_join(id, conflict, role, serial, false)
                                else {
                                    continue;
                                };
                                capacity[side] = capacity[side].checked_add(join.strength)?;
                                future[side] = future[side].checked_add(if id == target {
                                    after
                                } else {
                                    join.strength
                                })?;
                            }
                        }
                    }
                    capacities.push(
                        json!({"seatId":seat,"supportBefore":capacity[0],"supportAfter":future[0],
                        "opposeBefore":capacity[1],"opposeAfter":future[1]}),
                    );
                    attackers.extend(
                        ready
                            .into_iter()
                            .map(|source| (source.id, (seat, source.strength))),
                    );
                }
                // Threats follow public instance order, which can differ from seat order.
                for (source, _) in instances {
                    let Some(&(seat, strength)) = attackers.get(source.as_str()) else {
                        continue;
                    };
                    for (victim, card) in self.ordinary_attack_targets(conflict, seat)? {
                        if threats.len() == 32 {
                            break;
                        }
                        let definition = self.basic_conflict_character(victim, card)?;
                        let threshold = definition["printedAbilities"]
                            .as_object()?
                            .values()
                            .filter_map(Value::as_i64)
                            .max()?
                            .max(1);
                        let neutralized =
                            card["normalDamage"].as_i64()?.checked_add(strength)? >= threshold;
                        let still_available = source != leader;
                        threats.push(json!({"attackerRef":source,"targetRef":victim,"seatId":card["controllerSeat"],
                            "damageBefore":strength,"damageAfter":if still_available { strength } else { 0 },
                            "neutralizationBefore":neutralized,"neutralizationAfter":still_available && neutralized}));
                    }
                }
                if let Some([before, after]) =
                    self.printed_influence_opportunities(conflict, [margin, projected], &capacities)
                {
                    rewards_before.push(before);
                    rewards_after.push(after);
                } else {
                    impact.push(
                        json!({"targetRef":target,"conflictId":conflict["id"],"influenceCost":0,
                        "beforeMargin":margin,"afterMargin":projected,"capacities":capacities}),
                    );
                }
                continue;
            }
            let entries = conflict["commitments"].as_array()?;
            let mut margin = self.live_automatic_opposition(conflict)?.checked_neg()?;
            let mut projected = margin;
            let mut target_role = None;
            for entry in entries {
                let Some(role @ ("support" | "oppose")) = entry["role"].as_str() else {
                    continue;
                };
                let id = entry["instanceId"].as_str()?;
                let join = self.basic_military_join(id, conflict, role, serial, false)?;
                let sign = if role == "support" { 1 } else { -1 };
                let strength = join.strength.checked_add(join.opposition_bonus)?;
                let projected_strength = if id == target {
                    after.checked_add(join.opposition_bonus)?
                } else {
                    strength
                };
                margin = margin.checked_add(sign * strength)?;
                projected = projected.checked_add(sign * projected_strength)?;
                if id == target {
                    target_role = Some(role);
                }
            }
            let available = self.basic_card_can_commit(target, target_card, entries);
            for role in ["support", "oppose"] {
                if target_role == Some(role) || (target_role.is_none() && available && before > 0) {
                    roles.push(json!({"conflictId":conflict["id"],"role":role,
                        "committed":target_role.is_some(),"currentAbility":before,"sourceContribution":0}));
                }
            }
            if index >= 8 {
                continue;
            }
            let mut capacities = Vec::new();
            for faction in seats {
                let (mut capacity, mut future) = (0i64, 0i64);
                for (id, card) in instances {
                    if card["controllerSeat"] != faction["seatId"]
                        || !self.basic_card_can_commit(id, card, entries)
                        || self.basic_sponsored_fleet(id, card).is_none()
                    {
                        continue;
                    }
                    let strength = self
                        .basic_fleet_join(id, conflict, "support", serial, false)?
                        .strength;
                    capacity = capacity.checked_add(strength)?;
                    future = future.checked_add(if id == target { after } else { strength })?;
                }
                let location_strength = conflict["targetLocationId"]
                    .as_str()
                    .and_then(|id| {
                        let card = instances.get(id)?;
                        (card["controllerSeat"] == faction["seatId"]
                            && self.basic_card_can_commit(id, card, entries))
                        .then(|| self.basic_targeted_location_strength(id, card, conflict))
                        .flatten()
                    })
                    .unwrap_or(0);
                capacities.push(json!({"seatId":faction["seatId"],"supportBefore":capacity,"supportAfter":future,
                    "opposeBefore":capacity.checked_add(location_strength)?,
                    "opposeAfter":future.checked_add(location_strength)?}));
            }
            if let Some([before, after]) =
                self.printed_influence_opportunities(conflict, [margin, projected], &capacities)
            {
                rewards_before.push(before);
                rewards_after.push(after);
            } else {
                impact.push(
                    json!({"targetRef":target,"conflictId":conflict["id"],"influenceCost":0,
                    "beforeMargin":margin,"afterMargin":projected,"capacities":capacities}),
                );
            }
        }
        Some(LeadershipConflictPreview {
            roles,
            conflicts: impact,
            threats,
            rewards_before,
            rewards_after,
        })
    }

    fn printed_influence_opportunities(
        &self,
        conflict: &Value,
        current: [i64; 2],
        capacities: &[Value],
    ) -> Option<[Value; 2]> {
        let source = conflict["cardInstanceId"].as_str()?;
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let rule = &behavior["conflict"];
        if conflict["declarationBlankedAtReveal"] == true
            || conflict["multiSide"] == true
            || conflict["war"] == true
            || rule.as_object()?.keys().any(|key| {
                !matches!(
                    key.as_str(),
                    "conflictType"
                        | "resolveFirst"
                        | "rewardMargin"
                        | "multiSide"
                        | "war"
                        | "automaticOpposition"
                        | "onWin"
                        | "forbidSustainIfWon"
                        | "targetFaction"
                )
            })
        {
            return None;
        }
        let initiator = &conflict["initiatorSeat"];
        let (recipient, change) = if let Some((requested, actor)) =
            crate::resident_conflict_resolution::printed_conflict_loss(rule)
        {
            let victim = match &conflict["targetFactionSeat"] {
                target if !actor && target.is_string() => target,
                _ => initiator,
            };
            (
                victim,
                crate::resident_event::InfluenceChange::Lose(requested),
            )
        } else {
            let gain = crate::resident_conflict_resolution::printed_conflict_gains(rule)?
                .into_iter()
                .try_fold(0i64, i64::checked_add)?;
            (
                initiator,
                crate::resident_event::InfluenceChange::Gain(gain),
            )
        };
        let factions = self.snapshot["factions"].as_array()?;
        let ratings: Vec<_> = factions
            .iter()
            .map(|seat| {
                let before = seat["influenceRating"].as_i64()?;
                let after = if seat["seatId"] == *recipient {
                    change.apply(before, 0)?.0
                } else {
                    before
                };
                Some((before, after))
            })
            .collect::<Option<_>>()?;
        let power = factions.iter().zip(&ratings).map(|(seat, &(before, after))| {
            let bonus = seat["powerBonus"].as_i64()?;
            Some(json!({"seatId":seat["seatId"],"before":before.checked_add(bonus)?,"after":after.checked_add(bonus)?,"blockedBefore":false,"blockedAfter":false}))
        }).collect::<Option<Vec<_>>>()?;
        let rating: Vec<_> = factions.iter().zip(ratings).map(|(seat, (before,after))|
            json!({"seatId":seat["seatId"],"before":before,"after":after})
        ).collect();
        let plan = |current: i64, support_key: &str, oppose_key: &str| {
            let capacity = capacities
                .iter()
                .find(|entry| entry["seatId"] == *initiator)?[support_key]
                .as_i64()?;
            let opposition = capacities
                .iter()
                .filter(|entry| entry["seatId"] != *initiator)
                .filter_map(|entry| entry[oppose_key].as_i64())
                .max()
                .unwrap_or(0);
            let margin = current
                .checked_add(capacity)?
                .checked_sub(opposition / 2 + opposition % 2)?;
            Some(
                json!({"id":conflict["id"],"seatId":initiator,"influenceCost":0,"margin":margin,
                "requiredMargin":conflict["rewardMargin"].as_i64().unwrap_or(1).max(1),
                "power":power,"rating":rating,"currentMargin":current}),
            )
        };
        Some([
            plan(current[0], "supportBefore", "opposeBefore")?,
            plan(current[1], "supportAfter", "opposeAfter")?,
        ])
    }

    fn basic_targeted_location_strength(
        &self,
        id: &str,
        card: &Value,
        conflict: &Value,
    ) -> Option<i64> {
        if conflict["targetLocationId"] != id
            || conflict["targetFactionSeat"] != card["controllerSeat"]
        {
            return None;
        }
        let definition = self.basic_sponsored_location(id, card)?;
        let strength = self
            .basic_location_military_with_aura(
                definition,
                if card["neutralized"] == true
                    || card["faceDown"] == true
                    || card["uncontrolledGlobal"] == true
                {
                    None
                } else {
                    Some(card["controllerSeat"].as_str()?)
                },
                conflict["declaredTurn"].as_u64()?,
                u64::MAX,
            )?
            .checked_sub(card["normalDamage"].as_i64()?)?;
        (strength > 0).then_some(strength)
    }

    pub(crate) fn basic_military_options(
        &self,
        chooser: &str,
        conflict: &Value,
    ) -> Option<Vec<Value>> {
        let instances = self.snapshot["instances"].as_object()?;
        let catalog = self.event_catalog.as_deref()?;
        let seats = self.snapshot["factions"].as_array()?;
        let name =
            |id: &Value| seats.iter().find(|seat| seat["seatId"] == *id)?["displayName"].as_str();
        self.validate_basic_leadership()?;
        let short_name = if conflict["origin"] == "war" {
            "military".to_owned()
        } else {
            let card = instances.get(conflict["cardInstanceId"].as_str()?)?;
            let name = catalog.get(card["definitionId"].as_str()?)?["name"].as_str()?;
            if name.eq_ignore_ascii_case("military") {
                name.to_owned()
            } else {
                format!("{name} (military)")
            }
        };
        let mut title = format!(
            "{short_name}, started by {}",
            name(&conflict["initiatorSeat"])?
        );
        if !conflict["targetFactionSeat"].is_null() {
            title.push_str(" against ");
            title.push_str(name(&conflict["targetFactionSeat"])?);
        }
        self.mixed_conflict_options(chooser, conflict, &title)
    }

    fn mixed_conflict_options(
        &self,
        chooser: &str,
        conflict: &Value,
        title: &str,
    ) -> Option<Vec<Value>> {
        use crate::resident_event::{
            CombatRestriction, has_combat_restriction, large_fleet_attacker,
        };
        let instances = self.snapshot["instances"].as_object()?;
        let rotation = self.snapshot["nextSerial"].as_u64()?;
        let turn = self.snapshot["turn"].as_u64()?;
        let mut options = Vec::new();
        let mut totals = [0, self.live_automatic_opposition(conflict)?];
        let alternate = conflict["alternateParticipationAbilities"].as_array()?;
        let danger = self.dangerous_game_bonus(conflict, None)?;
        let has_alternates =
            !alternate.is_empty() || Self::opposition_ability(conflict, "oppose").is_some();
        let sources: Vec<_> = instances
            .iter()
            .filter_map(|(id, card)| {
                if let Some(fleet) = self.basic_sponsored_fleet(id, card) {
                    Some((id, card, fleet, None))
                } else {
                    if let Some(strength) =
                        self.basic_targeted_location_strength(id, card, conflict)
                    {
                        let definition = self.basic_sponsored_location(id, card)?;
                        Some((id, card, definition, Some(strength)))
                    } else if has_alternates {
                        Some((id, card, self.basic_conflict_character(id, card)?, None))
                    } else {
                        None
                    }
                }
            })
            .collect();
        let commitments = conflict["commitments"].as_array()?;
        for entry in commitments {
            let Some(role @ ("support" | "oppose")) = entry["role"].as_str() else {
                continue;
            };
            let instance = entry["instanceId"].as_str()?;
            let card = instances.get(instance)?;
            if role == "oppose" && card["neutralized"] != true {
                totals[1] = totals[1].checked_add(danger)?;
            }
            if let Some(definition) = self.basic_conflict_character(instance, card) {
                totals[usize::from(role == "oppose")] += opposition_strength(
                    self.basic_conflict_strength(
                        card,
                        definition,
                        entry["sourceAbility"].as_str()?,
                        conflict["declaredTurn"].as_u64()?,
                    )?,
                    entry["halfContribution"] == true,
                );
                continue;
            }
            let join = self.basic_military_join(
                entry["instanceId"].as_str()?,
                conflict,
                role,
                rotation,
                false,
            )?;
            totals[usize::from(role == "oppose")] += join.strength + join.opposition_bonus;
        }
        for &(id, card, definition, location_strength) in &sources {
            if card["controllerSeat"] != chooser
                || !self.basic_card_can_commit(id, card, commitments)
            {
                continue;
            }
            let source_name = definition["name"].as_str()?;
            for (index, (role, verb, side)) in [
                ("support", "Support", "support"),
                ("oppose", "Oppose", "opposition"),
            ]
            .into_iter()
            .enumerate()
            {
                let strength = match location_strength {
                    Some(strength) if role == "oppose" => Some((strength, false)),
                    Some(_) => None,
                    None if definition["primaryType"] == "character" => {
                        let (ability, strength) =
                            self.quoted_participation_ability(conflict, card, definition, role)?;
                        Some((strength, half_opposition(conflict, role, ability)))
                    }
                    None => self
                        .basic_fleet_join(id, conflict, role, rotation, false)
                        .map(|join| (join.strength, false)),
                };
                if let Some((strength, half)) = strength.filter(|(strength, _)| *strength > 0) {
                    let conflict_id = conflict["id"].as_str()?;
                    options.push(json!({
                        "id":format!("{role}:{id}:{conflict_id}"),"conflictId":conflict_id,"participationStrength":participation_quote(strength, half),
                        "label":format!("{verb} {title} with {source_name} — {side} is {}.",totals[index]),
                    }));
                }
            }
        }
        if self.attacks_banned_this_turn() {
            return Some(options);
        }
        for (id, attacker) in instances {
            if attacker["controllerSeat"] != chooser
                || attacker["neutralized"] != false
                || attacker["rotated"] != false
                || attacker["neutralizedAtTurn"] == self.snapshot["turn"]
            {
                continue;
            }
            let definition = if let Some(location) = self.basic_sponsored_location(id, attacker) {
                if self.basic_location_military_with_aura(
                    location,
                    Some(chooser),
                    conflict["declaredTurn"].as_u64()?,
                    u64::MAX,
                )? <= attacker["normalDamage"].as_i64()?
                {
                    continue;
                }
                location
            } else if let Some(fleet) = self.basic_sponsored_fleet(id, attacker) {
                if self
                    .basic_fleet_join(id, conflict, "support", rotation, false)
                    .is_none_or(|join| join.strength <= 0)
                {
                    continue;
                }
                fleet
            } else {
                continue;
            };
            let source_name = definition["name"].as_str()?;
            for entry in commitments.iter().filter(|entry| {
                entry["seatId"] != chooser
                    && matches!(
                        entry["role"].as_str(),
                        Some("support" | "oppose" | "attack")
                    )
            }) {
                let target = instances.get(entry["instanceId"].as_str()?)?;
                let target_id = target["id"].as_str()?;
                let Some(def) = self
                    .basic_sponsored_fleet(target_id, target)
                    .or_else(|| self.basic_sponsored_location(target_id, target))
                else {
                    continue;
                };
                if target["neutralized"] != false
                    || entry["entryGeneration"] != target["entryGeneration"]
                    || (large_fleet_attacker(definition)
                        && has_combat_restriction(
                            target,
                            CombatRestriction::NoLargeFleetAttackers,
                            turn,
                        ))
                    || (conflict["war"] == true
                        && !self.snapshot["relations"]
                            .as_array()?
                            .iter()
                            .any(|relation| {
                                relation["kind"] == "war"
                                    && relation["parties"].as_array().is_some_and(|parties| {
                                        parties.iter().any(|seat| seat == chooser)
                                            && parties.contains(&target["controllerSeat"])
                                    })
                            }))
                {
                    continue;
                }
                let target_name = def["name"].as_str()?;
                let conflict_id = conflict["id"].as_str()?;
                options.push(json!({
                    "id":format!("attack:{id}:{target_id}:{conflict_id}"),
                    "label":format!("Attack {target_name} with {source_name}."),
                }));
            }
        }
        if has_alternates
            || commitments
                .iter()
                .any(|entry| entry["halfContribution"] == true)
        {
            let ready = self.ordinary_conflict_ready(conflict, chooser)?;
            options.extend(self.basic_character_attack_options(chooser, conflict, &ready)?);
        }
        Some(options)
    }
}

fn half_opposition(conflict: &Value, role: &str, ability: &str) -> bool {
    role == "oppose"
        && conflict["halfAlternateOppositionAbilities"]
            .as_array()
            .is_some_and(|abilities| abilities.iter().any(|entry| entry == ability))
}

fn opposition_strength(strength: i64, half: bool) -> i64 {
    if half {
        strength / 2 + strength % 2
    } else {
        strength
    }
}

fn participation_quote(strength: i64, half: bool) -> Value {
    if !half {
        return strength.into();
    }
    if strength % 2 == 0 {
        return (strength / 2).into();
    }
    json!((strength as f64) / 2.0)
}

pub(crate) fn admits_military(conflict: &Value) -> bool {
    conflict["type"] == "military"
        || conflict["alternateParticipationAbilities"]
            .as_array()
            .is_some_and(|abilities| abilities.iter().any(|ability| ability == "military"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untyped_participation_quotes_the_strongest_ability_and_keeps_the_selection()
    -> Result<(), &'static str> {
        let card = json!({"id":"amb","definitionId":"ambassador","entryGeneration":1,
            "zone":"innerCircle","faceDown":false,"controllerSeat":"a","ownerSeat":"a",
            "rotated":false,"neutralized":false,"normalDamage":0,"continuous":[]});
        let def = json!({"name":"Ambassador","primaryType":"character","startingAmbassador":true,"printedMarks":{},
            "printedAbilities":{"diplomacy":2,"intrigue":6,"psi":3,"leadership":1,"military":0}});
        let conflict = json!({"id":"conflict-5","behaviorId":"conflict.attack-the-shadows",
            "type":"untyped","status":"initiated","declaredTurn":1,"initiatorSeat":"a",
            "alternateParticipationAbilities":["diplomacy","intrigue","psi","leadership","military"],
            "alternateOppositionAbilities":[],"commitments":[]});
        let state = ResidentMatch {
            snapshot: json!({"turn":1,"nextSerial":8,
                "manifest":{"rulesetId":"published-original-v1"},
                "factions":[{"seatId":"a","ambassadorInstanceId":"amb","unrest":1,"displayName":"A"}],
                "instances":{"amb":card},"conflicts":[conflict],"operations":[],"eventPlays":[],"aftermathPlays":[]}),
            version: 1,
            event_catalog: json!({"ambassador":def}).as_object().cloned().map(Into::into),
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        };
        let conflict = &state.snapshot["conflicts"][0];
        let card = &state.snapshot["instances"]["amb"];
        assert_eq!(
            state.untyped_participation_strengths(conflict, card, &def, "support"),
            Some(vec![
                ("diplomacy", 2),
                ("intrigue", 6),
                ("psi", 3),
                ("leadership", 1)
            ])
        );
        assert_eq!(
            state.ordinary_participation_capacity(conflict, "a"),
            Some([6.into(), 6.into()])
        );
        let options = state
            .basic_ordinary_conflict_options("a", conflict, "Elder dispute")
            .ok_or("untyped action offers")?;
        assert_eq!(
            options
                .iter()
                .find(|row| row["id"] == "support:amb:conflict-5")
                .map(|row| &row["participationStrength"]),
            Some(&json!(6))
        );
        let prompt = state
            .untyped_participation_prompt("a", "support:amb:conflict-5", 9, 8)
            .ok_or("untyped ability prompt")?;
        assert_eq!(
            prompt["options"],
            json!([
                {"id":"diplomacy:diplomacy:full","label":"diplomacy"},
                {"id":"intrigue:intrigue:full","label":"intrigue"},
                {"id":"psi:psi:full","label":"psi"},
                {"id":"leadership:leadership:full","label":"leadership"}
            ])
        );
        assert_eq!(prompt["decisionId"], "dec-9-8");
        assert_eq!(
            prompt["resume"],
            json!({
                "flow":"participation-ability","instanceId":"amb","generation":1,
                "action":"support:amb:conflict-5","questionSourceId":"amb",
                "questionSourceIdentity":{"id":"amb","definitionId":"ambassador","ownerSeat":"a",
                    "controllerSeat":"a","zone":"innerCircle","public":true,"knownTo":["a"]},
                "characterActionActor":{"actor":"a","id":"amb","generation":1,
                    "kind":"participate","conflictId":"conflict-5",
                    "paymentKey":json!([1,"a",0,"amb",1,0,null,"participate"]).to_string()}
            })
        );
        let selection = json!({"sourceAbility":"psi","asAbility":"psi"});
        let participant = state
            .basic_participant(
                "a",
                "amb",
                "conflict-5",
                "support",
                (8, 0),
                Some(&selection),
            )
            .ok_or("selected Psi participation")?;
        let mut committed = conflict.clone();
        participant
            .join(&mut committed)
            .ok_or("commit selected ability")?;
        assert_eq!(committed["commitments"][0]["sourceAbility"], "psi");
        assert_eq!(committed["commitments"][0]["asAbility"], "psi");
        assert_eq!(state.ordinary_conflict_totals(&committed), Some([3, 0]));
        for rejected in [
            json!({"sourceAbility":"military","asAbility":"military"}),
            json!({"sourceAbility":"psi","asAbility":"intrigue"}),
            json!({"sourceAbility":"untyped","asAbility":"untyped"}),
        ] {
            assert!(
                state
                    .basic_participant("a", "amb", "conflict-5", "support", (8, 0), Some(&rejected))
                    .is_none()
            );
        }
        Ok(())
    }
}
