use crate::ResidentMatch;
use crate::resident_damage::subtract_repair_damage;
use crate::resident_damage::{
    BasicHeal, mark_neutralized_fields, record_basic_conflict_neutralization,
    record_conflict_character_neutralization,
};
use crate::resident_event::{BasicDamageEvent, FusionCasualties};
use crate::resident_participation::BasicFleetLeader;
use serde_json::{Value, json};
use std::collections::HashMap;

struct FleetCasualty<'a> {
    leader: BasicFleetLeader<'a>,
    zone: &'a str,
    definition: &'a Value,
    damage: Value,
}

pub(crate) struct BasicAttack<'a> {
    pub source: &'a str,
    pub fleet: bool,
    target: &'a str,
    actor: &'a str,
    target_seat: &'a str,
    pub conflict: &'a str,
    pub rotation: u64,
    pub turn: u64,
    pub(crate) target_damage: Value,
    source_damage: Option<Value>,
    target_leaders: Vec<FleetCasualty<'a>>,
    source_leaders: Vec<FleetCasualty<'a>>,
    history: Value,
    neutralizations: Vec<Value>,
    losses: Option<Value>,
    source_def: &'a Value,
    target_def: &'a Value,
    source_zone: &'a str,
    target_zone: &'a str,
}

pub(crate) struct BasicCombatHistory<'a> {
    pub(crate) attacks: Vec<BasicAttack<'a>>,
    injury: Option<(BasicDamageEvent<'a>, &'a str, Value)>,
    ready_fleet_losses: HashMap<&'a str, u64>,
    suppression_losses: Vec<(FleetSuppression<'a>, SuppressionCasualties<'a>)>,
    fusion_losses: Vec<(&'a str, FusionCasualties<'a>)>,
}

pub(crate) struct CombatBabylonLoss<'a> {
    pub conflict: &'a Value,
    pub serial: u64,
    pub sequence: u64,
}

pub(crate) fn opposing_fleet_babylon_conflicts<'a>(
    snapshot: &'a Value,
    conflicts: impl IntoIterator<Item = &'a Value>,
    (fleet, generation): (&Value, &Value),
    turn: u64,
    before: u64,
) -> Option<Vec<&'a Value>> {
    let mut affected = Vec::new();
    for conflict in conflicts {
        if conflict["declaredTurn"] != turn
            || !crate::resident_conflict_resolution::has_automatic_babylon_opposition(conflict)
        {
            continue;
        }
        let opposing_entry = conflict["fleetRoleEntries"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|row| {
                &row["id"] == fleet && &row["generation"] == generation && row["role"] == "oppose"
            });
        let Some(opposing_entry) = opposing_entry else {
            continue;
        };
        let action = snapshot["sourceActions"]
            .as_array()?
            .iter()
            .find(|action| action["id"] == opposing_entry["cardActionId"])?;
        if action["rotationSequence"].as_u64()? < before {
            affected.push(conflict);
        }
    }
    Some(affected)
}

pub(crate) fn combat_babylon_losses(
    snapshot: &Value,
    only_rotation: Option<u64>,
) -> Option<Vec<CombatBabylonLoss<'_>>> {
    let mut conflicts = snapshot["conflicts"]
        .as_array()?
        .iter()
        .filter(|conflict| {
            crate::resident_conflict_resolution::has_automatic_babylon_opposition(conflict)
        })
        .peekable();
    if conflicts.peek().is_none() {
        return Some(Vec::new());
    }
    let conflicts = conflicts.collect::<Vec<_>>();
    let mut losses = Vec::new();
    for history in snapshot["attackHistory"].as_array().into_iter().flatten() {
        if history["completed"] != true
            || history["targetType"] != "fleet"
            || history["neutralized"] != true
        {
            continue;
        }
        let rotation = history["id"]
            .as_str()?
            .strip_prefix("attack-history-")?
            .parse::<u64>()
            .ok()?
            .checked_sub(2)?;
        if only_rotation.is_some_and(|wanted| rotation != wanted) {
            continue;
        }
        // The ordinary attack allocates seven serials before checking neutralization.
        let mut serial = rotation.checked_add(7)?;
        let sequence = history["sequence"].as_u64()?;
        for conflict in opposing_fleet_babylon_conflicts(
            snapshot,
            conflicts
                .iter()
                .copied()
                .filter(|conflict| only_rotation.is_none() || conflict["status"] == "initiated"),
            (&history["targetId"], &history["targetGeneration"]),
            history["turn"].as_u64()?,
            rotation,
        )? {
            losses.push(CombatBabylonLoss {
                conflict,
                serial,
                sequence,
            });
            serial = serial.checked_add(1)?;
        }
    }
    Some(losses)
}

#[derive(Clone, Copy)]
pub(crate) struct FleetSuppression<'a> {
    pub target: &'a str,
    pub serial: u64,
    pub turn: u64,
    pub sequence: u64,
    pub conflicts: &'a [Value],
}

type SuppressionCasualties<'a> = Vec<(&'a str, Value)>;

enum CombatChange<'a> {
    Heal(&'a Value),
    Repair(&'a Value),
    IsaRepair(&'a Value),
    Injury(BasicDamageEvent<'a>, &'a str),
    FleetSuppression(FleetSuppression<'a>),
    FusionLoss(&'a Value),
}

impl<'a> BasicCombatHistory<'a> {
    pub(crate) fn fusion_neutralization(&self, conflict: &Value) -> Option<FusionCasualties<'a>> {
        self.fusion_losses
            .iter()
            .find(|(id, _)| conflict["id"] == *id)
            .map(|(_, casualties)| casualties.clone())
    }

    pub(crate) fn injury_follows_rotation(
        &self,
        id: &str,
        conflict: &Value,
        rotation: u64,
    ) -> bool {
        self.injury.as_ref().is_some_and(|(event, target, _)| {
            *target == id && event.serial > rotation && event.conflicts.contains(&conflict["id"])
        })
    }

    pub(crate) fn fleet_leader_neutralized(&self, id: &str, turn: u64) -> bool {
        self.fusion_losses.iter().any(|(_, casualties)| {
            casualties
                .leaders
                .iter()
                .any(|loss| loss.target == id && loss.turn == turn)
        }) || self.suppression_losses.iter().any(|(effect, losses)| {
            effect.turn == turn && effect.target != id && losses.iter().any(|(loss, _)| *loss == id)
        }) || self.attacks.iter().any(|attack| {
            attack.turn == turn
                && attack
                    .target_leaders
                    .iter()
                    .chain(&attack.source_leaders)
                    .any(|loss| loss.leader.id == id)
        })
    }

    pub(crate) fn tag_conflict(&self, conflict: &mut Value, game: &ResidentMatch) -> Option<()> {
        let id = conflict["id"].as_str()?.to_owned();
        let event = self.injury.as_ref().filter(|(event, _, fields)| {
            fields["neutralized"] == true && event.conflicts.contains(&conflict["id"])
        });
        let mut other_losses = Vec::new();
        if let Some((event, target, _)) = event {
            other_losses.push((event.serial, *target, None));
        }
        for (effect, losses) in &self.suppression_losses {
            if effect.conflicts.contains(&conflict["id"]) {
                for (target, fields) in losses {
                    other_losses.push((effect.serial, *target, Some(fields)));
                }
            }
        }
        other_losses.sort_by_key(|(serial, _, _)| *serial);
        let mut pending = other_losses.into_iter().peekable();
        let declared = id.strip_prefix("conflict-")?.parse::<u64>().ok()?;
        for attack in &self.attacks {
            if declared < attack.rotation {
                attack.tag_location_losses(conflict)?;
            }
        }
        let record_event = |conflict: &mut Value,
                            (serial, target, fields): (_, &str, Option<&Value>)|
         -> Option<()> {
            if let Some(fields) = fields {
                return tag_suppression_loss(conflict, game, serial, target, fields);
            }
            let definition = game.snapshot["instances"][target]["definitionId"].as_str()?;
            record_basic_conflict_neutralization(
                conflict,
                target,
                game.event_catalog.as_ref()?.get(definition)?,
            );
            Some(())
        };
        for attack in self.attacks.iter().filter(|attack| attack.conflict == id) {
            while let Some(loss) = pending.next_if(|(serial, _, _)| *serial < attack.rotation) {
                record_event(conflict, loss)?;
            }
            attack.tags_conflict(conflict)?;
        }
        for loss in pending {
            record_event(conflict, loss)?;
        }
        Some(())
    }
}

impl<'a> BasicAttack<'a> {
    /// Damage fields applied to the attacker by the returned strike.
    #[cfg(test)]
    pub(crate) fn returned_damage(&self) -> Option<&Value> {
        self.source_damage.as_ref()
    }

    pub(crate) fn ability_selection(&self) -> &Value {
        &self.history
    }

    pub(crate) fn tags_conflict(&self, conflict: &mut Value) -> Option<()> {
        let commitments = conflict["commitments"].as_array()?;
        let attack_at = commitments.iter().position(|entry| {
            entry["instanceId"] == self.source
                && entry["role"] == "attack"
                && entry["cardActionId"] == format!("card-action-{}", self.rotation + 1)
        })?;
        if !commitments[..attack_at].iter().any(|entry| {
            entry["instanceId"] == self.target
                && entry["entryGeneration"] == self.history["targetGeneration"]
                && if self.history["targetWasOpposing"] == true {
                    entry["role"] == "oppose"
                } else {
                    matches!(entry["role"].as_str(), Some("support" | "attack"))
                }
        }) {
            return None;
        }
        append_records(
            &mut conflict["attacks"],
            [
                json!({"attackerSeat":self.actor,"targetSeat":self.target_seat,"targetType":self.history["targetType"]}),
            ],
        )?;
        conflict["attackOccurred"] = true.into();
        for (id, seat, definition, damage, casualty) in [
            (
                self.target,
                self.target_seat,
                self.target_def,
                Some(&self.target_damage),
                &self.target_leaders,
            ),
            (
                self.source,
                self.actor,
                self.source_def,
                self.source_damage.as_ref(),
                &self.source_leaders,
            ),
        ] {
            if !damage.is_some_and(|fields| fields["neutralized"] == true) {
                continue;
            }
            if definition["primaryType"] == "location" {
                continue;
            }
            if self.fleet {
                append_records(
                    &mut conflict["recoveryNeutralizations"],
                    [json!({"id":id,"generation":2,"seatId":seat,"type":"fleet"})],
                )?;
            } else {
                let generation = if id == self.target {
                    &self.history["targetGeneration"]
                } else {
                    &self.history["attackerGeneration"]
                };
                let zone = if id == self.target {
                    self.target_zone
                } else {
                    self.source_zone
                };
                record_conflict_character_neutralization(
                    conflict,
                    id,
                    definition,
                    generation.as_u64()?,
                    zone,
                );
                if zone == "support" {
                    let (attacker, attacker_seat, attacker_generation) = if id == self.target {
                        (self.source, self.actor, &self.history["attackerGeneration"])
                    } else {
                        (
                            self.target,
                            self.target_seat,
                            &self.history["targetGeneration"],
                        )
                    };
                    append_records(
                        &mut conflict["attackNeutralizations"],
                        [json!({
                            "victimId":id,"victimGeneration":generation,"seatId":seat,
                            "attackerId":attacker,"attackerGeneration":attacker_generation,"attackerSeat":attacker_seat,
                        })],
                    )?;
                }
            }
            for casualty in casualty {
                record_conflict_character_neutralization(
                    conflict,
                    casualty.leader.id,
                    casualty.definition,
                    casualty.leader.generation,
                    casualty.zone,
                );
            }
        }
        Some(())
    }

    fn tag_location_losses(&self, conflict: &mut Value) -> Option<()> {
        for (id, definition, damage) in [
            (self.target, self.target_def, Some(&self.target_damage)),
            (self.source, self.source_def, self.source_damage.as_ref()),
        ] {
            if definition["primaryType"] == "location"
                && damage.is_some_and(|fields| fields["neutralized"] == true)
            {
                let losses = conflict["locationsNeutralizedIds"].as_array_mut()?;
                if !losses.iter().any(|entry| entry == id) {
                    losses.push(id.into());
                }
            }
        }
        Some(())
    }

    pub(crate) fn stage(
        &self,
        snapshot: &mut Value,
        join: impl FnOnce(&mut Value) -> Option<()>,
    ) -> Option<()> {
        snapshot["instances"][self.source]["rotated"] = true.into();
        snapshot["instances"][self.source]["rotationSequence"] = self.rotation.into();
        for (id, damage) in self.injuries() {
            for (key, value) in damage.as_object()? {
                snapshot["instances"][id][key] = value.clone();
            }
        }
        let conflict = snapshot["conflicts"]
            .as_array_mut()?
            .iter_mut()
            .find(|entry| entry["id"] == self.conflict)?;
        join(conflict)?;
        self.tags_conflict(conflict)?;
        for conflict in snapshot["conflicts"].as_array_mut()? {
            if matches!(conflict["status"].as_str(), Some("initiated" | "resolved")) {
                self.tag_location_losses(conflict)?;
            }
        }
        append_records(&mut snapshot["attackHistory"], [self.history.clone()])?;
        if !self.neutralizations.is_empty() {
            append_records(
                &mut snapshot["neutralizationHistory"],
                self.neutralizations.iter().cloned(),
            )?;
        }
        if let Some(loss) = &self.losses {
            append_records(&mut snapshot["agendaVictoryLosses"], [loss.clone()])?;
        }
        Some(())
    }

    fn injuries(&self) -> impl Iterator<Item = (&'a str, &Value)> {
        std::iter::once((self.target, &self.target_damage))
            .filter(|(_, fields)| fields.as_object().is_some_and(|fields| !fields.is_empty()))
            .chain(
                self.source_damage
                    .as_ref()
                    .map(|damage| (self.source, damage)),
            )
            .chain(
                self.target_leaders
                    .iter()
                    .chain(&self.source_leaders)
                    .map(|casualty| (casualty.leader.id, &casualty.damage)),
            )
    }
}

pub(crate) fn bare_fleet_damage(definition: &Value, card: &Value) -> Option<u64> {
    if card["neutralized"] != false {
        return None;
    }
    let threshold = definition["printedAbilities"]
        .as_object()?
        .values()
        .filter_map(Value::as_u64)
        .max()?
        .max(1);
    card["normalDamage"].as_u64()?.checked_sub(threshold)
}

pub(crate) fn neutralize_bare_fleet(
    card: &mut Value,
    excess: u64,
    turn: u64,
    sequence: u64,
) -> Option<()> {
    let severe = card["severeDamage"].as_u64()?.checked_add(excess)?;
    card["normalDamage"] = 0.into();
    card["severeDamage"] = severe.into();
    mark_neutralized_fields(card, 2, turn, sequence);
    Some(())
}

fn with_extra_damage(card: &Value, extra: u64) -> Value {
    if extra == 0 {
        return card.clone();
    }
    let mut copy = card.clone();
    let current = copy["normalDamage"].as_u64().unwrap_or(0);
    copy["normalDamage"] = current.saturating_add(extra).into();
    copy
}

fn fleet_hit(
    before: &Value,
    threshold: u64,
    amount: u64,
    turn: u64,
    sequence: u64,
) -> Option<Value> {
    let total = before["normalDamage"]
        .as_u64()
        .unwrap_or(0)
        .checked_add(amount)?;
    let taken = &before["normalDamageTaken"];
    let previous = if taken["turn"] == turn {
        taken["amount"].as_u64()?
    } else {
        0
    };
    let neutralized = total >= threshold;
    let mut fields = json!({
        "normalDamage": if neutralized { 0 } else { total },
        "severeDamage": before["severeDamage"].as_u64().unwrap_or(0).checked_add(total.saturating_sub(threshold))?,
        "neutralized":neutralized, "neutralizedAtTurn":null,"neutralizedAtGeneration":null,
        "normalDamageTaken":{"turn":turn,"amount":previous.checked_add(amount)?},
        "lastNormalDamageTurn":turn,"lastDamageTurn":turn,
    });
    if neutralized {
        mark_neutralized_fields(&mut fields, 2, turn, sequence);
    }
    Some(fields)
}

fn append_records(ledger: &mut Value, records: impl IntoIterator<Item = Value>) -> Option<()> {
    if ledger.is_null() {
        *ledger = json!([]);
    }
    ledger.as_array_mut()?.extend(records);
    Some(())
}

fn tag_suppression_loss(
    conflict: &mut Value,
    game: &ResidentMatch,
    serial: u64,
    id: &str,
    fields: &Value,
) -> Option<()> {
    let generation = fields["neutralizedAtGeneration"].as_u64()?;
    let involved = conflict["commitments"].as_array()?.iter().any(|entry| {
        entry["instanceId"] == id
            && entry["entryGeneration"] == generation
            && entry["cardActionId"]
                .as_str()
                .and_then(|key| key.strip_prefix("card-action-"))
                .and_then(|key| key.parse::<u64>().ok())
                .is_some_and(|at| at < serial)
    });
    if involved {
        let card = &game.snapshot["instances"][id];
        let definition = game
            .event_catalog
            .as_ref()?
            .get(card["definitionId"].as_str()?)?;
        if definition["primaryType"] == "fleet" {
            append_records(
                &mut conflict["recoveryNeutralizations"],
                [
                    json!({"id":id,"generation":generation,"seatId":card["controllerSeat"],"type":"fleet"}),
                ],
            )?;
        } else {
            let zone = if card["zone"] == "discard" {
                "support"
            } else {
                card["zone"].as_str()?
            };
            record_conflict_character_neutralization(conflict, id, definition, generation, zone);
        }
    }
    Some(())
}

use crate::resident_event::{CombatRestriction, large_fleet_attacker};

impl ResidentMatch {
    fn suppression_casualties<'a, 'd>(
        &'a self,
        target: &'a str,
        (turn, serial, sequence): (u64, u64, u64),
        replay: bool,
        damage: impl Fn(&str) -> Option<&'d Value>,
    ) -> Option<SuppressionCasualties<'a>> {
        use crate::resident_damage::DAMAGE_FIELDS;
        use crate::resident_event::printed_ability_with_delta;
        let Some(before) = damage(target) else {
            return Some(Vec::new());
        };
        let wounds = before["normalDamage"].as_u64()?;
        if wounds == 0
            || before["neutralized"] == true
            || before["ignoreNormalDamageUntilEot"] == true
        {
            return Some(Vec::new());
        }
        let card = &self.snapshot["instances"][target];
        let definition = self.basic_fleet_entry_at(target, card, serial)?;
        let printed = if replay {
            self.fleet_printed_military_before(card, definition, (turn, sequence), serial)?
        } else {
            self.fleet_printed_military(before, definition, None)?
        };
        let leads = self.fleet_leads_at(target, serial, replay)?;
        let mut military = self.basic_fleet_military_at(definition, printed, turn, serial)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        if let Some(rule) =
            crate::resident_sponsorship::basic_alliance_fleet_rule(definition, ruleset)
            && leads.iter().any(|leader| {
                leader.destiny && !damage(leader.id).is_some_and(|card| card["neutralized"] == true)
            })
        {
            military = military.checked_add(rule["militaryWhileLedByMark"]["amount"].as_i64()?)?;
        }
        let threshold = ["diplomacy", "intrigue", "psi", "leadership"]
            .into_iter()
            .try_fold(military.max(0), |max, ability| {
                Some(max.max(printed_ability_with_delta(before, definition, ability)?))
            })?;
        let Some(excess) = wounds.checked_sub(u64::try_from(threshold).ok()?) else {
            return Some(Vec::new());
        };
        let damage_only = |card: &Value| {
            Value::Object(
                DAMAGE_FIELDS
                    .into_iter()
                    .filter_map(|key| card.get(key).map(|value| (key.into(), value.clone())))
                    .collect(),
            )
        };
        let mut fleet = damage_only(before);
        neutralize_bare_fleet(&mut fleet, excess, turn, sequence)?;
        let mut losses = vec![(target, fleet)];
        for leader in leads {
            let mut fields = damage(leader.id)
                .map(damage_only)
                .unwrap_or_else(|| json!({"normalDamage":0,"severeDamage":0}));
            if fields["neutralized"] != true {
                mark_neutralized_fields(&mut fields, leader.generation, turn, sequence);
                losses.push((leader.id, fields));
            }
        }
        Some(losses)
    }

    pub(crate) fn apply_fleet_suppression(
        &self,
        staged: &mut Value,
        target: &str,
        turn: u64,
        serial: u64,
        sequence: u64,
    ) -> Option<()> {
        let losses =
            self.suppression_casualties(target, (turn, serial, sequence), false, |id| {
                staged["instances"].get(id)
            })?;
        for (id, fields) in losses {
            let card = staged["instances"].get_mut(id)?;
            for (key, value) in fields.as_object()? {
                card[key] = value.clone();
            }
            let seat = card["controllerSeat"].clone();
            append_records(
                &mut staged["neutralizationHistory"],
                [json!({
                    "id":id,"generation":fields["neutralizedAtGeneration"],"seatId":seat,"turn":turn
                })],
            )?;
            for conflict in staged["conflicts"].as_array_mut()? {
                if conflict["status"] == "initiated" {
                    tag_suppression_loss(conflict, self, serial, id, &fields)?;
                }
            }
        }
        Some(())
    }

    pub(crate) fn plan_basic_attack(
        &self,
        actor: &str,
        option: &str,
        rotation: u64,
        sequence: u64,
    ) -> Option<BasicAttack<'_>> {
        if self.attacks_banned_this_turn() {
            return None;
        }
        let mut parts = option.split(':');
        let [
            Some("attack"),
            Some(source),
            Some(target),
            Some(conflict_id),
        ] = [parts.next(), parts.next(), parts.next(), parts.next()]
        else {
            return None;
        };
        let attacker_ability = match parts.next() {
            None => None,
            Some("intrigue") if self.intrigue_exposed(target) => Some("intrigue"),
            _ => return None,
        };
        if parts.next().is_some() {
            return None;
        }
        self.basic_combat_history()?;
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|entry| entry["id"] == conflict_id && entry["status"] == "initiated")?;
        self.basic_event_table_without_reactions()?;
        let source = self.snapshot["instances"]
            .as_object()?
            .get_key_value(source)?
            .0
            .as_str();
        let target_entry = conflict["commitments"].as_array()?.iter().find(|entry| {
            entry["instanceId"] == target
                && entry["seatId"] != actor
                && matches!(
                    entry["role"].as_str(),
                    Some("support" | "oppose" | "attack")
                )
        })?;
        use crate::resident_event::has_combat_restriction;
        let turn = self.snapshot["turn"].as_u64()?;
        if has_combat_restriction(
            &self.snapshot["instances"][source],
            CombatRestriction::NoAttack,
            turn,
        ) || self.printed_cannot_attack(&self.snapshot["instances"][source])
            || has_combat_restriction(
                &self.snapshot["instances"][target],
                CombatRestriction::NoBeingAttacked,
                turn,
            )
            || self.printed_cannot_be_attacked(&self.snapshot["instances"][target])
        {
            return None;
        }
        let plan = self.basic_attack_exchange(
            source,
            target_entry["instanceId"].as_str()?,
            conflict,
            rotation,
            sequence,
            target_entry["role"] == "oppose",
            target_entry["asAbility"].as_str(),
            target_entry["halfContribution"] == true,
            attacker_ability,
            [
                &self.snapshot["instances"][source],
                &self.snapshot["instances"][target],
            ],
        )?;
        (plan.actor == actor && self.snapshot["instances"][source]["rotated"] == false)
            .then_some(plan)
    }

    pub(crate) fn basic_attack_exchange<'a>(
        &'a self,
        source: &'a str,
        target: &'a str,
        conflict: &'a Value,
        rotation: u64,
        sequence: u64,
        target_opposed: bool,
        target_ability: Option<&str>,
        half_return: bool,
        attacker_ability: Option<&str>,
        before: [&Value; 2],
    ) -> Option<BasicAttack<'a>> {
        let turn = conflict["declaredTurn"].as_u64()?;
        let ability = conflict["type"].as_str()?;
        let granted = target_ability.filter(|ability| {
            half_return
                || conflict["alternateParticipationAbilities"]
                    .as_array()
                    .is_some_and(|abilities| abilities.iter().any(|entry| entry == *ability))
        });
        if attacker_ability == Some("military") || granted.unwrap_or(ability) == "military" {
            return self.military_attack_exchange(
                source,
                target,
                conflict,
                rotation,
                sequence,
                target_opposed,
                before,
            );
        }
        let ability = if let Some(chosen) = attacker_ability {
            chosen
        } else if let Some(granted) = granted {
            granted
        } else if ability == "psi"
            && conflict["alternateOppositionAbilities"] == json!(["intrigue"])
            && target_ability == Some("intrigue")
        {
            "intrigue"
        } else {
            ability
        };
        if conflict["origin"] != "card"
            || !matches!(ability, "diplomacy" | "intrigue" | "psi" | "leadership")
        {
            return None;
        }
        let attacker = &self.snapshot["instances"][source];
        let defender = &self.snapshot["instances"][target];
        let source_def = self.basic_conflict_character(source, attacker)?;
        let target_def = self.basic_conflict_character(target, defender)?;
        let source_generation = self.ordinary_combat_generation(source, attacker)?;
        let target_generation = self.ordinary_combat_generation(target, defender)?;
        let zone = |card: &'a Value| -> Option<&'a str> {
            match card["zone"].as_str()? {
                "discard" => Some("support"),
                zone => Some(zone),
            }
        };
        let source_zone = zone(attacker)?;
        let target_zone = zone(defender)?;
        let actor = attacker["controllerSeat"].as_str()?;
        let target_seat = defender["controllerSeat"].as_str()?;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        if actor == target_seat {
            return None;
        }
        if before.iter().any(|card| card["neutralized"] == true) {
            return None;
        }
        let [source_wounds, target_wounds] = before.map(|card| {
            if self.ignores_damage_reduction(card) {
                0
            } else {
                card["normalDamage"].as_u64().unwrap_or(0)
            }
        });
        let strike = |id: &str, card_ability: &str, printed: &Value| -> Option<u64> {
            let bonus =
                u64::try_from(self.ability_bonus_before(id, card_ability, Some(sequence))?).ok()?;
            printed.as_u64()?.checked_add(bonus)
        };
        let mut ability = ability;
        let mut outgoing = strike(source, ability, &source_def["printedAbilities"][ability])?
            .checked_sub(source_wounds)?;
        if attacker_ability.is_none()
            && outgoing == 0
            && ability != "intrigue"
            && self.intrigue_exposed(target)
        {
            let intrigue = strike(
                source,
                "intrigue",
                &source_def["printedAbilities"]["intrigue"],
            )?
            .checked_sub(source_wounds)?;
            if intrigue > 0 {
                ability = "intrigue";
                outgoing = intrigue;
            }
        }
        if outgoing == 0 {
            return None;
        }
        // Sara: more damage for each teep her side has lost this turn.
        let teep_bonus = self.teep_attack_bonus(attacker, turn, sequence)?;
        let outgoing = outgoing.checked_add(teep_bonus)?;
        // Mr. Jones: extra Psi damage out, extra Psi resistance in.
        let [source_psi, target_psi] =
            [attacker, defender].map(|card| self.psi_attack_modifier(card, ability));
        let target_reduction = self
            .basic_armor_reduction(target, sequence)?
            .saturating_add(self.printed_attack_resist(&self.snapshot["instances"][target]))
            .saturating_add(self.group_attack_resist(&self.snapshot["instances"][target])?)
            .saturating_add(self.medical_database_resistance(target_seat, turn, rotation)?)
            .saturating_add(if target_opposed {
                let bonus: u64 = self
                    .dangerous_game_bonus(conflict, Some(rotation))?
                    .try_into()
                    .ok()?;
                bonus
            } else {
                0
            })
            .saturating_add(target_psi.1);
        let source_reduction = self
            .basic_armor_reduction(source, sequence)?
            .saturating_add(self.printed_attack_resist(&self.snapshot["instances"][source]))
            .saturating_add(self.medical_database_resistance(actor, turn, rotation)?)
            .saturating_add(source_psi.1);
        // Damage the attacked card takes is then capped (Matthew Stoner).
        let cap = self.attacked_damage_cap(defender, ability);
        let damage_to_target = |strength: u64| -> Option<u64> {
            let damage = strength
                .checked_add(source_psi.0)?
                .saturating_sub(target_reduction);
            Some(cap.map_or(damage, |cap| damage.min(cap)))
        };
        let damage_to_source = |strength: u64| -> Option<u64> {
            Some(
                strength
                    .checked_add(target_psi.0)?
                    .saturating_sub(source_reduction),
            )
        };
        // The target's answer, given the wounds it carries when it answers.
        let answer_strength = |wounds: u64| -> Option<u64> {
            let returned = strike(target, ability, &target_def["printedAbilities"][ability])?
                .saturating_sub(wounds);
            Some(if half_return {
                returned.div_ceil(2)
            } else {
                returned
            })
        };
        // Wounds a card carries after a hit; damage that does not weaken it
        // (Julie Musante, Agents Durkani & Lyssa) leaves it unweakened.
        let wounds_after = |card: &Value, hit: &Value, prior: u64| -> u64 {
            if self.ignores_damage_reduction(card) {
                0
            } else {
                hit["normalDamage"].as_u64().unwrap_or(prior)
            }
        };
        let prevents_damage = self.combat_restriction_at(
            source,
            source_generation,
            CombatRestriction::NoAttackDamage,
            turn,
            sequence,
        )? || self.combat_restriction_at(
            target,
            target_generation,
            CombatRestriction::NoAttackDamage,
            turn,
            sequence,
        )?;
        let hit_target = |amount: u64| -> Option<(Value, Option<Value>)> {
            if amount > 0 {
                self.basic_character_hit(target, before[1], amount, turn, sequence)
            } else {
                Some((json!({}), None))
            }
        };
        let hit_source = |amount: u64| -> Option<(Option<Value>, Option<Value>)> {
            if amount > 0 {
                let (damage, neutralized) =
                    self.basic_character_hit(source, before[0], amount, turn, sequence)?;
                Some((Some(damage), neutralized))
            } else {
                Some((None, None))
            }
        };
        let (source_first, target_first) = (
            self.has_first_strike(attacker),
            self.has_first_strike(defender),
        );
        let (outgoing, target_damage, target_neutralized, source_damage, source_neutralized) =
            if prevents_damage {
                (0, json!({}), None, None, None)
            } else if source_first && !target_first {
                // The attacker strikes first; a neutralized target answers
                // nothing, and a survivor answers with the wounds just taken.
                let outgoing = damage_to_target(outgoing)?;
                let (target_damage, target_neutralized) = hit_target(outgoing)?;
                if target_damage["neutralized"] == true {
                    (outgoing, target_damage, target_neutralized, None, None)
                } else {
                    let wounds = wounds_after(defender, &target_damage, target_wounds);
                    let (source_damage, source_neutralized) =
                        hit_source(damage_to_source(answer_strength(wounds)?)?)?;
                    (
                        outgoing,
                        target_damage,
                        target_neutralized,
                        source_damage,
                        source_neutralized,
                    )
                }
            } else if target_first && !source_first {
                // The target answers first; a neutralized attacker strikes
                // nothing, and a survivor strikes with the wounds just taken.
                let (source_damage, source_neutralized) =
                    hit_source(damage_to_source(answer_strength(target_wounds)?)?)?;
                let neutralized = source_damage
                    .as_ref()
                    .is_some_and(|damage| damage["neutralized"] == true);
                if neutralized {
                    (0, json!({}), None, source_damage, source_neutralized)
                } else {
                    let wounds = source_damage.as_ref().map_or(source_wounds, |damage| {
                        wounds_after(attacker, damage, source_wounds)
                    });
                    let strength =
                        strike(source, ability, &source_def["printedAbilities"][ability])?
                            .saturating_sub(wounds)
                            .checked_add(teep_bonus)?;
                    let outgoing = damage_to_target(strength)?;
                    let (target_damage, target_neutralized) = hit_target(outgoing)?;
                    (
                        outgoing,
                        target_damage,
                        target_neutralized,
                        source_damage,
                        source_neutralized,
                    )
                }
            } else {
                let outgoing = damage_to_target(outgoing)?;
                let (target_damage, target_neutralized) = hit_target(outgoing)?;
                let (source_damage, source_neutralized) =
                    hit_source(damage_to_source(answer_strength(target_wounds)?)?)?;
                (
                    outgoing,
                    target_damage,
                    target_neutralized,
                    source_damage,
                    source_neutralized,
                )
            };
        let neutralizations = [target_neutralized, source_neutralized]
            .into_iter()
            .flatten()
            .flat_map(|entries| entries.as_array().cloned().unwrap_or_default())
            .collect();
        let military = target_def["printedAbilities"]["military"]
            .as_i64()
            .unwrap_or(0);
        let target_lost = target_damage["neutralized"] == true;
        let mut history = json!({
            "collarGunQualifier":false,"targetWasOpposing":target_opposed,
            "sourceAbility":ability,"asAbility":ability,"conflictId":conflict["id"],"attackerSeat":actor,
            "attackerRace":seat["race"],"targetType":"character","targetBaseMilitary":military,
            "targetMilitary":military.saturating_sub(i64::try_from(target_wounds).ok()?).max(0),"neutralized":target_lost,"id":format!("attack-history-{}",rotation.checked_add(2)?),
            "turn":turn,"sequence":sequence,"attackerId":source,"attackerGeneration":source_generation,
            "targetId":target,"targetGeneration":target_generation,"targetSeat":target_seat,"targetAmbassador":target_generation==1 || self.snapshot["factions"]
                .as_array()?.iter().any(|seat| seat["seatId"] == target_seat && seat["ambassadorInstanceId"] == target),
            "damage":outgoing,"completed":true,
        });
        if target_lost {
            history["neutralizedTargets"] = json!([{"id":target,"generation":target_generation,"seatId":target_seat,"type":"character"}]);
        }
        let losses = target_lost.then(|| json!({"id":target,"generation":target_generation,"seat":target_seat,"turn":turn,"military":military}));
        Some(BasicAttack {
            source,
            fleet: false,
            target,
            target_leaders: Vec::new(),
            source_leaders: Vec::new(),
            actor,
            target_seat,
            conflict: conflict["id"].as_str()?,
            rotation,
            turn,
            target_damage,
            source_damage,
            history,
            neutralizations,
            losses,
            source_def,
            target_def,
            source_zone,
            target_zone,
        })
    }

    pub(crate) fn military_attack_exchange<'a>(
        &'a self,
        source: &'a str,
        target: &'a str,
        conflict: &'a Value,
        rotation: u64,
        sequence: u64,
        target_opposed: bool,
        before: [&Value; 2],
    ) -> Option<BasicAttack<'a>> {
        let requires_war = match (conflict["origin"].as_str()?, conflict["war"].as_bool()?) {
            ("war", true) => true,
            ("card", false) => false,
            _ => return None,
        };
        if before.iter().any(|card| card["neutralized"] == true) {
            return None;
        }
        let turn = conflict["declaredTurn"].as_u64()?;
        let archived = turn < self.snapshot["turn"].as_u64()?;
        let [attacker, defender] = [
            self.snapshot["instances"].get(source)?,
            self.snapshot["instances"].get(target)?,
        ];
        let source_location = self.basic_location_entry(source, attacker);
        let target_location = self.basic_location_entry(target, defender);
        let source_def =
            source_location.or_else(|| self.basic_fleet_entry_at(source, attacker, rotation))?;
        let target_def =
            target_location.or_else(|| self.basic_fleet_entry_at(target, defender, rotation))?;
        let source_generation = attacker["entryGeneration"].as_u64()?;
        let target_generation = defender["entryGeneration"].as_u64()?;
        if large_fleet_attacker(source_def)
            && self.combat_restriction_at(
                target,
                target_generation,
                CombatRestriction::NoLargeFleetAttackers,
                turn,
                sequence,
            )?
        {
            return None;
        }
        let actor = if source_location.is_some() {
            self.basic_location_control(source, attacker, turn)?.0
        } else {
            attacker["controllerSeat"].as_str()?
        };
        let target_seat = if target_location.is_some() {
            self.basic_location_control(target, defender, turn)?.0
        } else {
            defender["controllerSeat"].as_str()?
        };
        if actor == target_seat
            || requires_war
                && !self.snapshot["relations"]
                    .as_array()?
                    .iter()
                    .any(|relation| {
                        relation["kind"] == "war"
                            && relation["parties"].as_array().is_some_and(|parties| {
                                parties.iter().any(|party| party == actor)
                                    && parties.iter().any(|party| party == target_seat)
                            })
                    })
        {
            return None;
        }

        let source_leads = if source_location.is_some() {
            Vec::new()
        } else {
            self.fleet_leads_at(source, rotation, archived)?
        };
        let target_leads = if target_location.is_some() {
            Vec::new()
        } else {
            self.fleet_leads_at(target, rotation, archived)?
        };
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let alliance = |definition: &Value| {
            crate::resident_sponsorship::basic_alliance_fleet_rule(definition, ruleset)
        };
        let printed_base = |card: &Value, definition: &Value| {
            if definition["primaryType"] == "fleet" {
                self.fleet_printed_military(card, definition, Some((turn, sequence)))
            } else {
                definition["printedAbilities"]["military"].as_i64()
            }
        };
        let source_base_military = printed_base(attacker, source_def)?;
        let target_base_military = printed_base(defender, target_def)?;
        let historical = Some((turn, sequence));
        let source_suppressed = source_location.is_none()
            && self.fleet_leadership_suppressed(source, attacker, historical)?;
        let target_suppressed = target_location.is_none()
            && self.fleet_leadership_suppressed(target, defender, historical)?;
        let strength = |definition: &Value,
                        printed_military: i64,
                        leads: &[BasicFleetLeader<'_>],
                        suppress_leadership: bool,
                        fields: &Value,
                        controller: &str| {
            let military = if definition["primaryType"] == "location" {
                self.basic_location_military_with_aura(
                    definition,
                    Some(controller),
                    turn,
                    rotation,
                )?
            } else {
                self.basic_fleet_military_at(definition, printed_military, turn, rotation)?
            };
            let military = u64::try_from(military).ok()?;
            let bonus = if leads.iter().any(|leader| leader.destiny) {
                alliance(definition)
                    .and_then(|rule| rule["militaryWhileLedByMark"]["amount"].as_u64())
                    .unwrap_or(0)
            } else {
                0
            };
            let base = military.checked_add(bonus)?;
            let led = if suppress_leadership {
                base
            } else {
                leads.iter().try_fold(base, |strength, leader| {
                    strength.checked_add(u64::try_from(leader.strength).ok()?)
                })?
            };
            let threshold = definition["printedAbilities"]
                .as_object()?
                .iter()
                .filter(|(ability, _)| ability.as_str() != "military")
                .filter_map(|(_, value)| value.as_u64())
                .fold(led, u64::max);
            let current = led.saturating_sub(fields["normalDamage"].as_u64().unwrap_or(0));
            Some((threshold, current))
        };
        let prelude_on_target =
            self.combined_prelude(source, target_def["primaryType"].as_str().unwrap_or(""));
        let prelude_on_source =
            self.combined_prelude(target, source_def["primaryType"].as_str().unwrap_or(""));
        let source_fields = with_extra_damage(before[0], prelude_on_source);
        let target_fields = with_extra_damage(before[1], prelude_on_target);
        let (source_threshold, outgoing) = strength(
            source_def,
            source_base_military,
            &source_leads,
            source_suppressed,
            &source_fields,
            actor,
        )?;
        let (target_threshold, returned) = strength(
            target_def,
            target_base_military,
            &target_leads,
            target_suppressed,
            &target_fields,
            target_seat,
        )?;
        let outgoing = outgoing.saturating_add(
            attacker["attackOutgoingBonusUntilEot"]
                .as_u64()
                .unwrap_or(0),
        );
        let returned = returned.saturating_add(
            defender["attackOutgoingBonusUntilEot"]
                .as_u64()
                .unwrap_or(0),
        );
        let target_base_military = u64::try_from(target_base_military).ok()?;
        if outgoing == 0 && prelude_on_target == 0 {
            return None;
        }
        // Brakiri Cruisers halve each attack's damage, rounded up, before any
        // resistance. A Combined Fleet prelude on a halved fleet has no
        // reviewed order, so it fails closed.
        let (target_halves, source_halves) = (
            self.printed_half_damage(defender),
            self.printed_half_damage(attacker),
        );
        if target_halves && prelude_on_target > 0 || source_halves && prelude_on_source > 0 {
            return None;
        }
        let outgoing = if target_halves {
            outgoing.div_ceil(2)
        } else {
            outgoing
        };
        let returned = if source_halves {
            returned.div_ceil(2)
        } else {
            returned
        };
        let resistance = |definition: &Value, opponent: &Value| {
            if let Some(amount) =
                alliance(definition).and_then(|rule| rule["attackDamageResist"].as_u64())
            {
                return amount;
            }
            crate::resident_sponsorship::basic_victory_fleet_rule(definition, ruleset)
                .and_then(|rule| {
                    let spec = &rule["attackResistanceAgainstFleetRaces"];
                    (opponent["primaryType"] == "fleet"
                        && spec["races"].as_array()?.contains(&opponent["printedRace"]))
                    .then(|| spec["amount"].as_u64())
                    .flatten()
                })
                .unwrap_or(0)
        };
        let source_led = self.led_fleet_resist(&source_leads, archived)?;
        let target_led = self.led_fleet_resist(&target_leads, archived)?;
        let outgoing = outgoing.saturating_sub(
            resistance(target_def, source_def)
                .saturating_add(target_led)
                .saturating_add(self.printed_attack_resist(defender))
                .saturating_add(self.attached_enhancement_resist(defender)?),
        );
        let outgoing = if target_opposed {
            outgoing.saturating_sub(
                self.dangerous_game_bonus(conflict, Some(rotation))?
                    .try_into()
                    .ok()?,
            )
        } else {
            outgoing
        };
        let return_damage = returned.saturating_sub(
            resistance(source_def, target_def)
                .saturating_add(source_led)
                .saturating_add(self.printed_attack_resist(attacker))
                .saturating_add(self.attached_enhancement_resist(attacker)?),
        );
        let prevents_damage = self.combat_restriction_at(
            source,
            source_generation,
            CombatRestriction::NoAttackDamage,
            turn,
            sequence,
        )? || self.combat_restriction_at(
            target,
            target_generation,
            CombatRestriction::NoAttackDamage,
            turn,
            sequence,
        )?;
        let (outgoing, return_damage) = if prevents_damage {
            (0, 0)
        } else {
            (
                outgoing.saturating_add(prelude_on_target),
                return_damage.saturating_add(prelude_on_source),
            )
        };
        let target_damage = if outgoing > 0 {
            fleet_hit(before[1], target_threshold, outgoing, turn, sequence)?
        } else {
            json!({})
        };
        let source_damage = (return_damage > 0)
            .then(|| fleet_hit(before[0], source_threshold, return_damage, turn, sequence));
        let source_damage = match source_damage {
            Some(result) => Some(result?),
            None => None,
        };
        let mut neutralizations = Vec::new();
        let mut record_casualties = |id,
                                     seat,
                                     damage: &Value,
                                     fleet: bool,
                                     leaders: Vec<BasicFleetLeader<'a>>|
         -> Option<Vec<FleetCasualty<'a>>> {
            if !fleet || damage["neutralized"] != true {
                return Some(Vec::new());
            }
            neutralizations.push(json!({"id":id,"generation":2,"seatId":seat,"turn":turn}));
            leaders.into_iter().map(|leader| {
                let card = self.snapshot["instances"].get(leader.id)?;
                let zone = if self.basic_retired_fleet_leader(leader.id, card).is_some() {
                    "support"
                } else {
                    card["zone"].as_str()?
                };
                let definition = self.event_catalog.as_deref()?.get(card["definitionId"].as_str()?)?;
                if card["normalDamage"] != 0 || card["severeDamage"] != 0 {
                    return None;
                }
                neutralizations.push(
                    json!({"id":leader.id,"generation":leader.generation,"seatId":seat,"turn":turn}),
                );
                let damage = json!({"neutralized":true,"normalDamage":0,"severeDamage":0,
                    "neutralizedAtTurn":turn,"neutralizedAtGeneration":leader.generation,"neutralizedAtSequence":sequence});
                Some(FleetCasualty { leader, zone, definition, damage })
            }).collect()
        };
        let target_leaders = record_casualties(
            target,
            target_seat,
            &target_damage,
            target_location.is_none(),
            target_leads,
        )?;
        let source_leaders = record_casualties(
            source,
            actor,
            source_damage.as_ref().unwrap_or(&Value::Null),
            source_location.is_none(),
            source_leads,
        )?;
        let target_lost = target_damage["neutralized"] == true;
        let seat = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?;
        let mut history = json!({
            "collarGunQualifier":false,"targetWasOpposing":target_opposed,
            "sourceAbility":"military","asAbility":"military","conflictId":conflict["id"],"attackerSeat":actor,
            "attackerRace":if source_location.is_some() { &seat["race"] } else { &source_def["printedRace"] },
            "targetType":target_def["primaryType"],"targetBaseMilitary":target_base_military,
            "targetMilitary":returned,"neutralized":target_lost,"id":format!("attack-history-{}",rotation.checked_add(2)?),
            "turn":turn,"sequence":sequence,"attackerId":source,"attackerGeneration":2,
            "targetId":target,"targetGeneration":2,"targetSeat":target_seat,"targetAmbassador":false,
            "damage":outgoing,"completed":true,
        });
        if target_lost {
            history["neutralizedTargets"] = json!([{"id":target,"generation":2,"seatId":target_seat,"type":target_def["primaryType"]}]);
        }
        let losses = target_lost.then(|| json!({"id":target,"generation":2,"seat":target_seat,"turn":turn,"military":target_base_military}));
        Some(BasicAttack {
            source,
            fleet: true,
            target,
            actor,
            target_seat,
            conflict: conflict["id"].as_str()?,
            rotation,
            turn,
            target_damage,
            source_damage,
            target_leaders,
            source_leaders,
            history,
            neutralizations,
            losses,
            source_def,
            target_def,
            source_zone: "support",
            target_zone: "support",
        })
    }

    pub(crate) fn basic_character_hit(
        &self,
        id: &str,
        before: &Value,
        amount: u64,
        turn: u64,
        sequence: u64,
    ) -> Option<(Value, Option<Value>)> {
        if before["neutralized"] == true {
            return None;
        }
        let carried = before["normalDamage"].as_u64().unwrap_or(0);
        let (mut fields, neutralization) =
            self.basic_damage_outcome(id, carried.checked_add(amount)?, turn, sequence)?;
        let taken = &before["normalDamageTaken"];
        let previous = if taken["turn"] == turn {
            taken["amount"].as_u64()?
        } else {
            0
        };
        fields["normalDamageTaken"]["amount"] = previous.checked_add(amount)?.into();
        Some((fields, neutralization))
    }

    pub(crate) fn basic_combat_history(&self) -> Option<BasicCombatHistory<'_>> {
        let actions = &self.snapshot["sourceActions"];
        let repairs = actions
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| matches!(action["key"].as_str(), Some("repair" | "isa-repair")));
        let action_count = self.snapshot["sourceActions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|action| action["key"] == "attack")
            .count();
        let Some(history) = self.snapshot.get("attackHistory") else {
            if self.snapshot.get("agendaVictoryLosses").is_some()
                || action_count != 0
                || repairs.count() != 0
            {
                return None;
            }
            let mut fusion_losses = Vec::new();
            for conflict in self.snapshot["conflicts"].as_array().into_iter().flatten() {
                if let Some(casualties) = self.replay_fusion_loss(conflict, |_| None)? {
                    fusion_losses.push((conflict["id"].as_str()?, casualties));
                }
            }
            return Some(BasicCombatHistory {
                attacks: Vec::new(),
                injury: None,
                ready_fleet_losses: HashMap::new(),
                suppression_losses: Vec::new(),
                fusion_losses,
            });
        };
        let entries = history.as_array()?;
        if entries.is_empty() || entries.len() != action_count {
            return None;
        }
        let Some(event) = self.basic_damage_event()? else {
            return self.replay_basic_combat(entries, None);
        };
        // Existing checkpoints retain the printed effect and its order, but
        // omit the selected character. Accept a uniquely reproducible injury.
        let mut resolved = None;
        for seat in self.snapshot["factions"].as_array()? {
            let id = seat["ambassadorInstanceId"].as_str()?;
            if let Some(replay) = self.replay_basic_combat(entries, Some((event, id))) {
                if resolved.replace(replay).is_some() {
                    return None;
                }
            }
        }
        resolved
    }

    fn replay_basic_combat<'a>(
        &'a self,
        entries: &'a [Value],
        injury: Option<(BasicDamageEvent<'a>, &'a str)>,
    ) -> Option<BasicCombatHistory<'a>> {
        let current_turn = self.snapshot["turn"].as_u64()?;
        let mut attacks = Vec::with_capacity(entries.len());
        let mut damage_by_card = HashMap::new();
        let mut neutralizations = Vec::new();
        let mut losses = Vec::new();
        let mut suppression_losses = Vec::new();
        let mut fusion_losses = Vec::new();
        // Conflict loss effects run after the action round and allocate no action serial.
        // Order them by resolution sequence within the turn.
        let mut changes = Vec::new();
        changes.extend(self.fleet_suppression_effects()?.into_iter().map(|effect| {
            (
                (effect.turn, false, effect.serial),
                CombatChange::FleetSuppression(effect),
            )
        }));
        for heal in self.basic_heal_actions()? {
            changes.push((
                (
                    heal["turn"].as_u64()?,
                    false,
                    heal["rotationSequence"].as_u64()?,
                ),
                CombatChange::Heal(heal),
            ));
        }
        for repair in self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .filter(|action| action["key"] == "repair")
        {
            changes.push((
                (
                    repair["turn"].as_u64()?,
                    false,
                    repair["rotationSequence"].as_u64()?.checked_sub(1)?,
                ),
                CombatChange::Repair(repair),
            ));
        }
        for action in self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .filter(|action| action["key"] == "isa-repair")
        {
            changes.push((
                (
                    action["turn"].as_u64()?,
                    false,
                    action["rotationSequence"].as_u64()?,
                ),
                CombatChange::IsaRepair(action),
            ));
        }
        if let Some((event, target)) = injury {
            if event.serial == 0
                || event.serial >= self.snapshot["nextSerial"].as_u64()?
                || !(1..=current_turn).contains(&event.turn)
            {
                return None;
            }
            changes.push((
                (event.turn, false, event.serial),
                CombatChange::Injury(event, target),
            ));
        }
        for conflict in self.snapshot["conflicts"].as_array()? {
            if let Some((turn, sequence)) = self.fusion_loss_timing(conflict)? {
                changes.push(((turn, true, sequence), CombatChange::FusionLoss(conflict)));
            }
        }
        changes.sort_by_key(|(order, _)| *order);
        let mut changes = changes.into_iter().peekable();
        let mut replayed_injury = None;
        let mut previous_serial = 0;
        let mut previous_order = (0, false, 0);
        let mut previous_sequence = 0;
        let mut previous_turn = 0;
        for entry in entries {
            let conflict = self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .find(|conflict| conflict["id"] == entry["conflictId"])?;
            let turn = conflict["declaredTurn"].as_u64()?;
            let rotation = entry["id"]
                .as_str()?
                .strip_prefix("attack-history-")?
                .parse::<u64>()
                .ok()?
                .checked_sub(2)?;
            let sequence = entry["sequence"].as_u64()?;
            let last_serial = rotation.checked_add(7)?;
            if turn < previous_turn
                || !(1..=current_turn).contains(&turn)
                || rotation <= previous_serial
                || last_serial >= self.snapshot["nextSerial"].as_u64()?
                || sequence < previous_sequence
                || sequence > self.snapshot["sequence"].as_u64()?
            {
                return None;
            }
            let attack_order = (turn, false, rotation);
            while let Some((order, change)) = changes.next_if(|(order, _)| *order < attack_order) {
                if order <= previous_order || (!order.1 && order.2 <= previous_serial) {
                    return None;
                }
                self.replay_combat_change(
                    change,
                    current_turn,
                    &mut damage_by_card,
                    &mut neutralizations,
                    &mut replayed_injury,
                    &mut suppression_losses,
                    &mut fusion_losses,
                )?;
                previous_order = order;
                if !order.1 {
                    previous_serial = order.2;
                }
            }
            if changes
                .peek()
                .is_some_and(|(order, _)| *order <= (turn, false, last_serial))
            {
                return None;
            }
            let source = entry["attackerId"].as_str()?;
            let target = entry["targetId"].as_str()?;
            let half_return = if entry["targetWasOpposing"] == true {
                let active = conflict["commitments"]
                    .as_array()?
                    .iter()
                    .find(|row| row["instanceId"] == target);
                if let Some(commitment) = active {
                    commitment["halfContribution"] == true
                } else if let Some(action) =
                    self.snapshot["sourceActions"]
                        .as_array()?
                        .iter()
                        .find(|action| {
                            action["sourceId"] == target
                                && action["turn"] == turn
                                && action["key"] == "oppose"
                        })
                {
                    self.historical_opposition_grants(
                        conflict,
                        action["rotationSequence"].as_u64()?,
                    )?
                    .is_some_and(|earlier| {
                        earlier["halfAlternateOppositionAbilities"]
                            .as_array()
                            .is_some_and(|abilities| abilities.contains(&entry["asAbility"]))
                    })
                } else {
                    false
                }
            } else {
                false
            };
            let attack = self.basic_attack_exchange(
                source,
                target,
                conflict,
                rotation,
                sequence,
                entry["targetWasOpposing"].as_bool()?,
                entry["asAbility"].as_str(),
                half_return,
                entry["sourceAbility"].as_str(),
                [
                    damage_by_card.get(source).unwrap_or(&Value::Null),
                    damage_by_card.get(target).unwrap_or(&Value::Null),
                ],
            )?;
            if *entry != attack.history {
                return None;
            }
            for (id, damage) in attack.injuries() {
                damage_by_card.insert(id, damage.clone());
            }
            neutralizations.extend(attack.neutralizations.iter().cloned());
            losses.extend(attack.losses.iter().cloned());
            attacks.push(attack);
            previous_serial = last_serial;
            previous_order = (turn, false, last_serial);
            previous_sequence = sequence;
            previous_turn = turn;
        }
        for (order, change) in changes {
            if order <= previous_order || (!order.1 && order.2 <= previous_serial) {
                return None;
            }
            self.replay_combat_change(
                change,
                current_turn,
                &mut damage_by_card,
                &mut neutralizations,
                &mut replayed_injury,
                &mut suppression_losses,
                &mut fusion_losses,
            )?;
            previous_order = order;
            if !order.1 {
                previous_serial = order.2;
            }
        }
        let ready_fleet_losses =
            self.replay_ready_fleet_losses(&mut damage_by_card, &mut neutralizations)?;
        let expected_history = (!neutralizations.is_empty()).then(|| {
            neutralizations.retain(|record| record["turn"] == current_turn);
            json!(neutralizations)
        });
        let expected_losses = (!losses.is_empty()).then(|| json!(losses));
        if self.snapshot.get("neutralizationHistory") != expected_history.as_ref()
            || self.snapshot.get("agendaVictoryLosses") != expected_losses.as_ref()
        {
            return None;
        }
        self.validate_basic_damage_fields(&damage_by_card)?;
        Some(BasicCombatHistory {
            attacks,
            injury: replayed_injury,
            ready_fleet_losses,
            suppression_losses,
            fusion_losses,
        })
    }

    fn replay_ready_fleet_losses<'a>(
        &'a self,
        damage: &mut HashMap<&'a str, Value>,
        neutralizations: &mut Vec<Value>,
    ) -> Option<HashMap<&'a str, u64>> {
        let mut losses = HashMap::new();
        let actions = self.snapshot["sourceActions"].as_array()?;
        let events = self.snapshot["events"].as_array()?;
        for (id, card) in self.snapshot["instances"].as_object()? {
            let Some(fields) = damage.get_mut(id.as_str()) else {
                continue;
            };
            let Some(definition) = self.basic_fleet_entry(id, card) else {
                continue;
            };
            let Some(excess) = bare_fleet_damage(definition, fields) else {
                continue;
            };
            let mut leads = actions.iter().rev().filter(|action| {
                action["key"] == "lead" && action["leadingFleetId"] == id.as_str()
            });
            let lead = leads.next()?;
            if card["neutralized"] == false {
                if lead.get("stopped").is_some() {
                    return None;
                }
                continue;
            }
            let turn = card["neutralizedAtTurn"].as_u64()?;
            let sequence = card["neutralizedAtSequence"].as_u64()?;
            let injury = fields["lastDamageTurn"].as_u64()?;
            if injury >= turn
                || turn > self.snapshot["turn"].as_u64()?
                || lead["stopped"] != true
                || lead["turn"].as_u64()? > injury
                || !events.iter().any(|event| {
                    event["data"]["initiative"]["turn"] == turn
                        && event["sequence"].as_u64().and_then(|n| n.checked_sub(1))
                            == Some(sequence)
                })
            {
                return None;
            }
            neutralize_bare_fleet(fields, excess, turn, sequence)?;
            neutralizations
                .push(json!({"id":id,"generation":2,"seatId":card["controllerSeat"],"turn":turn}));
            losses.insert(id.as_str(), turn);
        }
        Some(losses)
    }

    fn replay_combat_change<'a>(
        &'a self,
        change: CombatChange<'a>,
        current_turn: u64,
        damage: &mut HashMap<&'a str, Value>,
        neutralizations: &mut Vec<Value>,
        injury: &mut Option<(BasicDamageEvent<'a>, &'a str, Value)>,
        suppressions: &mut Vec<(FleetSuppression<'a>, SuppressionCasualties<'a>)>,
        fusion_losses: &mut Vec<(&'a str, FusionCasualties<'a>)>,
    ) -> Option<()> {
        match change {
            CombatChange::Heal(heal) => self.replay_attack_recovery(heal, current_turn, damage),
            CombatChange::Repair(action) => {
                let receipt = self.validated_basic_repair(action)?;
                subtract_repair_damage(
                    damage.get_mut(action["sourceId"].as_str()?)?,
                    receipt.amount,
                    action["turn"].as_u64()?,
                )
            }
            CombatChange::IsaRepair(action) => {
                let (target, amount) = self.validated_isa_repair(action)?;
                subtract_repair_damage(damage.get_mut(target)?, amount, action["turn"].as_u64()?)
            }
            CombatChange::Injury(event, target) => {
                let (fields, history) = self.basic_character_hit(
                    target,
                    damage.get(target).unwrap_or(&Value::Null),
                    event.amount,
                    event.turn,
                    event.sequence,
                )?;
                damage.insert(target, fields.clone());
                if let Some(history) = history {
                    neutralizations.extend(history.as_array()?.iter().cloned());
                }
                *injury = Some((event, target, fields));
                Some(())
            }
            CombatChange::FleetSuppression(effect) => {
                let losses = self.suppression_casualties(
                    effect.target,
                    (effect.turn, effect.serial, effect.sequence),
                    true,
                    |id| damage.get(id),
                )?;
                for (id, fields) in &losses {
                    damage.insert(id, fields.clone());
                    neutralizations.push(json!({
                        "id": id, "generation": fields["neutralizedAtGeneration"],
                        "seatId": self.snapshot["instances"][*id]["controllerSeat"], "turn": effect.turn
                    }));
                }
                if !losses.is_empty() {
                    suppressions.push((effect, losses));
                }
                Some(())
            }
            CombatChange::FusionLoss(conflict) => {
                if let Some(casualties) = self.replay_fusion_loss(conflict, |id| damage.get(id))? {
                    for loss in casualties.entries() {
                        damage
                            .entry(loss.target)
                            .and_modify(|fields| loss.apply(fields))
                            .or_insert_with(|| loss.damage_fields());
                        neutralizations.push(loss.history_record());
                    }
                    fusion_losses.push((conflict["id"].as_str()?, casualties));
                }
                Some(())
            }
        }
    }

    fn replay_attack_recovery<'a>(
        &'a self,
        heal: &'a Value,
        current_turn: u64,
        damage: &mut HashMap<&'a str, Value>,
    ) -> Option<()> {
        let source = heal["sourceId"].as_str()?;
        let fields = damage.get_mut(source)?;
        let turn = heal["turn"].as_u64()?;
        let injury_turn = fields["lastDamageTurn"].as_u64()?;
        let rotation = heal["rotationSequence"].as_u64()?;
        if turn < injury_turn
            || self.snapshot["sourceActions"]
                .as_array()?
                .iter()
                .any(|action| {
                    action["sourceId"] == source
                        && action["rotationSequence"]
                            .as_u64()
                            .is_some_and(|n| n < rotation)
                        && (action["turn"] == turn
                            || (fields["neutralized"] == true && action["turn"] == injury_turn))
                })
        {
            return None;
        }
        self.apply_validated_recovery(
            source,
            &self.snapshot["instances"][source],
            fields,
            heal,
            turn,
            current_turn,
        )
    }

    pub(crate) fn attack_damage_at_turn(&self, id: &str, turn: u64) -> Option<(bool, i64)> {
        let combat = self.basic_combat_history()?;
        if combat
            .ready_fleet_losses
            .get(id)
            .is_some_and(|loss| *loss <= turn)
        {
            return Some((true, 0));
        }
        let latest_attack = combat
            .attacks
            .iter()
            .rev()
            .filter(|attack| attack.turn <= turn)
            .find_map(|attack| {
                attack
                    .injuries()
                    .find(|(source, _)| *source == id)
                    .map(|(_, fields)| (attack.rotation, fields))
            });
        let latest_event = combat
            .injury
            .as_ref()
            .filter(|(event, target, _)| *target == id && event.turn <= turn)
            .map(|(event, _, fields)| (event.serial, fields));
        let latest_suppression = combat
            .suppression_losses
            .iter()
            .rev()
            .filter(|(effect, _)| effect.turn <= turn)
            .find_map(|(effect, losses)| {
                losses
                    .iter()
                    .find(|(target, _)| *target == id)
                    .map(|(_, fields)| (effect.serial, fields))
            });
        let Some((rotation, fields)) = latest_attack
            .into_iter()
            .chain(latest_event)
            .chain(latest_suppression)
            .max_by_key(|(serial, _)| *serial)
        else {
            return Some((false, 0));
        };
        let mut fields = fields.clone();
        fields["zone"] = "innerCircle".into();
        fields["rotated"] = false.into();
        for action in self.snapshot["sourceActions"]
            .as_array()?
            .iter()
            .filter(|action| {
                (matches!(action["key"].as_str(), Some("heal" | "repair"))
                    && action["sourceId"] == id
                    || action["key"] == "isa-repair" && action["isaRepair"]["targetId"] == id)
                    && action["turn"].as_u64().is_some_and(|healed| healed <= turn)
                    && action["rotationSequence"]
                        .as_u64()
                        .is_some_and(|serial| serial > rotation)
            })
        {
            let action_turn = action["turn"].as_u64()?;
            if action["key"] == "repair" {
                let amount = self.validated_basic_repair(action)?.amount;
                subtract_repair_damage(&mut fields, amount, action_turn)?;
            } else {
                if action["key"] == "isa-repair" {
                    let (_, amount) = self.validated_isa_repair(action)?;
                    subtract_repair_damage(&mut fields, amount, action_turn)?;
                } else {
                    BasicHeal::quote(&fields, action_turn)?.recover(&mut fields);
                }
            }
        }
        Some((
            fields["neutralized"].as_bool()?,
            fields["normalDamage"].as_i64()?,
        ))
    }
}
