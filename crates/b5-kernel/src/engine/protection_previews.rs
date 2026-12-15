//! The protection previews of a sponsored card: what it would shield, read from the current board.

use super::{
    Engine,
    action_options::activated_of,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    stat_reads::led_fleet_ids,
    participation::number,
    sponsor_costs::Price,
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictStateStatus, MarkName, SupportOrOppose, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

impl Engine {
    // ts: Engine.personalProtectionPreviews and Engine.calculatePersonalProtectionPreviews
    /// `None` is `undefined`: the card has no personal protection, or the board is not public.
    pub(crate) fn personal_protection_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        host_id: Option<&str>,
        paid: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let behavior = self.behavior(source)?;
        let Some(enhancement) = behavior
            .as_ref()
            .and_then(|behavior| behavior.enhancement.as_ref())
            .filter(|enhancement| enhancement.personal_protection == Some(true))
        else {
            return Ok(None);
        };
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let mut characters = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && !card.face_down
                && !card.neutralized
            {
                characters.push(card);
            }
        }
        let protected_ids: Vec<String> = characters.iter().map(|card| card.id.clone()).collect();
        let conflict_type = enhancement.personal_protection_conflict_type.as_deref().unwrap_or("diplomacy");
        let mut threats: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for conflict in self
            .state
            .conflicts
            .iter()
            .filter(|c| c.status == ConflictStateStatus::Initiated && !c.face_down && c.r#type == conflict_type)
        {
            for enemy in self.state.instances.values().filter(|c| c.controller_seat != actor && self.in_play(c)) {
                for target in
                    self.calculate_attack_targets(enemy, conflict, &enemy.controller_seat, false, Some(protected_ids.as_slice()))?
                {
                    if target.controller_seat == actor {
                        threats.entry(target.id.clone()).or_default().insert(enemy.id.clone());
                    }
                }
            }
        }
        if threats.is_empty() {
            return Ok(Some(Vec::new()));
        }
        let mut capacities = BTreeMap::new();
        for card in &characters {
            capacities.insert(card.id.clone(), self.neutralization_threshold(card)? - card.normal_damage as f64);
        }
        let capacity = |id: &str| capacities.get(id).copied().unwrap_or(0.0);
        let definition = self.def(source)?;
        let mut result = Vec::new();
        for host in &characters {
            if host.rotated
                || host_id.is_some_and(|id| host.id != id)
                || !self.enhancement_attachment_legal(source, host)?
            {
                continue;
            }
            let mut candidate = source.clone();
            candidate.sponsorship_host_id = Some(host.id.clone());
            let mut prices: Vec<(f64, Option<String>)> = Vec::new();
            if paid {
                prices.push((0.0, None));
            } else {
                for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                    if sponsor.id == host.id || !self.enhancement_sponsor_legal(&candidate, sponsor)? {
                        continue;
                    }
                    let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some(&sponsor.id), 0.0)?;
                    if let Price::Cost(cost) = price
                        && self.sponsor_affordable(seat, &candidate, sponsor, Some(price))?
                    {
                        prices.push((cost, Some(sponsor.id.clone())));
                    }
                }
            }
            let price = self.sponsor_instance_cost(seat, source, Some(&host.id), Some("faction"), 0.0)?;
            if !paid
                && self.faction_may_sponsor(seat, &candidate)?
                && let Price::Cost(cost) = price
                && self.sponsor_payable(seat, &definition, cost)? <= self.payment_spendable(seat)?
            {
                prices.push((cost, None));
            }
            for target in &characters {
                let Some(enemies) = threats.get(&target.id).filter(|_| target.id != host.id) else {
                    continue;
                };
                let mut shielded = false;
                for card in self.state.instances.values() {
                    if card.attached_to.as_deref() == Some(host.id.as_str())
                        && card.protected_character.as_ref().is_some_and(|protection| {
                            protection.id == target.id
                                && protection.generation == target.entry_generation
                                && protection.host_generation == host.entry_generation
                        })
                        && self.in_play(card)
                        && !self.host_text_blanked(card)?
                    {
                        shielded = true;
                        break;
                    }
                }
                if shielded {
                    continue;
                }
                for (cost, rotation) in &prices {
                    let mut quote = Map::new();
                    quote.insert("influenceCost".to_owned(), number(*cost)?);
                    if let Some(rotation) = rotation {
                        quote.insert("rotationRef".to_owned(), json!(rotation));
                    }
                    quote.insert("hostRef".to_owned(), json!(host.id));
                    quote.insert("protectedRef".to_owned(), json!(target.id));
                    quote.insert("threats".to_owned(), json!(enemies.len()));
                    quote.insert("hostCapacity".to_owned(), number(capacity(&host.id))?);
                    quote.insert("protectedCapacity".to_owned(), number(capacity(&target.id))?);
                    result.push(Value::Object(quote));
                }
            }
        }
        Ok(Some(result))
    }
}

/// `planningControlDelta` over two `controlMeasure` readings, threats included.
pub(super) fn measured_control_delta(before: &Value, after: &Value, target: &str) -> Vec<(String, Value)> {
    let list = |value: &Value, key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    let after_margins = list(after, "margins");
    let mut conflicts = Vec::new();
    for margin in list(before, "margins") {
        let id = text(&margin, "conflictId");
        let Some(next) = after_margins.iter().find(|entry| text(entry, "conflictId") == id) else {
            continue;
        };
        let next_capacities = list(next, "capacities");
        let capacities: Vec<Value> = list(&margin, "capacities")
            .iter()
            .map(|seat| {
                let found = next_capacities.iter().find(|entry| text(entry, "seatId") == text(seat, "seatId"));
                let field = |entry: Option<&Value>, key: &str| entry.and_then(|e| e.get(key)).cloned().unwrap_or(json!(0));
                json!({"seatId": seat.get("seatId"), "supportBefore": seat.get("support"),
                    "supportAfter": field(found, "support"), "opposeBefore": seat.get("oppose"),
                    "opposeAfter": field(found, "oppose")})
            })
            .collect();
        conflicts.push(json!({"targetRef": target, "conflictId": id, "influenceCost": 0,
            "beforeMargin": margin.get("margin"), "afterMargin": next.get("margin"), "capacities": capacities}));
    }
    let after_threats = list(after, "threats");
    let threats: Vec<Value> = list(before, "threats")
        .iter()
        .map(|threat| {
            let next = after_threats.iter().find(|entry| text(entry, "key") == text(threat, "key"));
            json!({"attackerRef": threat.get("attackerRef"), "targetRef": threat.get("targetRef"),
                "seatId": threat.get("seatId"), "damageBefore": threat.get("damage"),
                "damageAfter": next.and_then(|n| n.get("damage")).cloned().unwrap_or(json!(0)),
                "neutralizationBefore": threat.get("neutralized"),
                "neutralizationAfter": next.and_then(|n| n.get("neutralized")).cloned().unwrap_or(json!(false))})
        })
        .collect();
    let after_assets = list(after, "assets");
    let mut losses = Vec::new();
    for asset in list(before, "assets") {
        let next = after_assets.iter().find(|entry| text(entry, "ref") == text(&asset, "ref"));
        let damage_of = |value: &Value| value.get("damage").and_then(Value::as_i64).unwrap_or(0);
        let damage = (next.map_or(damage_of(&asset), damage_of) - damage_of(&asset)).max(0);
        let neutralized = asset.get("neutralized") != Some(&json!(true))
            && next.is_some_and(|n| n.get("neutralized") == Some(&json!(true)));
        let removed = next.is_none();
        if damage != 0 || neutralized || removed {
            losses.push(json!({"ref": asset.get("ref"), "damage": damage, "neutralized": neutralized, "removed": removed}));
        }
    }
    vec![
        ("conflicts".to_owned(), integral(Value::Array(conflicts))),
        ("threats".to_owned(), integral(Value::Array(threats))),
        ("losses".to_owned(), integral(Value::Array(losses))),
    ]
}

/// JavaScript has one number type: a whole `f64` reading is written as an integer, as the typed
/// option fields expect.
pub(super) fn integral(value: Value) -> Value {
    match value {
        Value::Number(number) => match number.as_f64().filter(|_| number.is_f64())
            .and_then(|float| crate::model::JsNumber(float).to_safe_integer())
        {
            Some(whole) => json!(whole),
            None => Value::Number(number),
        },
        Value::Array(items) => Value::Array(items.into_iter().map(integral).collect()),
        Value::Object(fields) => Value::Object(fields.into_iter().map(|(key, value)| (key, integral(value))).collect()),
        other @ (Value::Null | Value::Bool(_) | Value::String(_)) => other,
    }
}

/// Each recruit before beside the same card after (a future card by definition).
fn recruit_changes(before: &[Value], after: &[Value]) -> Vec<Value> {
    let future = |v: &Value| v.get("future").and_then(Value::as_bool) == Some(true);
    let card_key = |v: &Value, key: &str| v.get("card").and_then(|c| c.get(key)).cloned();
    before
        .iter()
        .map(|b| {
            let key = if future(b) { "definitionId" } else { "viewRef" };
            let a = after.iter().find(|a| future(a) == future(b) && card_key(a, key) == card_key(b, key));
            let mut row = Map::new();
            row.insert("card".to_owned(), b.get("card").cloned().unwrap_or(Value::Null));
            for (name, source, value) in [
                ("beforeCost", "cost", Some(b)),
                ("afterCost", "cost", a),
                ("beforePrice", "price", Some(b)),
                ("afterPrice", "price", a),
            ] {
                if let Some(v) = value.and_then(|v| v.get(source)) {
                    row.insert(name.to_owned(), v.clone());
                }
            }
            row.insert("future".to_owned(), json!(future(b)));
            Value::Object(row)
        })
        .collect()
}

impl Engine {
    // ts: Engine.economyProtectionPreviews
    /// `None` is `undefined`.
    pub(crate) fn economy_protection_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let kind = match id.as_deref() {
            Some("group.half-damage-chars-in-int-conflict") => "counterintelligence",
            Some("location.quadrant-14") => "construction",
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        match self.measure_economy_protection(actor, source, target_id, kind) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    fn measure_economy_protection(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
        kind: &str,
    ) -> EngineResult<Option<Vec<Value>>> {
        let mut initial = self.planning_world(actor)?;
        let hand = source.zone == ZoneName::Hand;
        let power = initial.opportunity_power()?;
        let construction = kind == "construction";
        let before = initial.control_measure(actor, !construction)?;
        let knowledge = if construction { Some(self.imperial_quote_deck_knowledge(actor, &initial)?) } else { None };
        let mut definitions: Vec<String> = Vec::new();
        if let Some(remaining) = knowledge.as_ref().filter(|k| k.composition_exact).and_then(|k| k.remaining.as_ref()) {
            for entry in remaining {
                if self.content.definition(&entry.definition_id).is_some_and(|d| d.primary_type == CardType::Fleet) {
                    definitions.push(entry.definition_id.clone());
                }
            }
        }
        if definitions.len() > 24 {
            definitions.clear();
        }
        let recruits = if construction {
            initial.planning_recruitment_quotes(actor, &[CardType::Fleet], &definitions)?
        } else {
            Vec::new()
        };
        let knowledge_value = match &knowledge {
            Some(knowledge) => Some(serde_json::to_value(knowledge)
                .map_err(|error| EngineError::Unrepresentable(format!("deck knowledge: {error}")))?),
            None => None,
        };
        let card = initial.instance(&source.id)?.clone();
        let payer = faction(&initial.state, actor)?;
        let spent = payer.applied_influence - payer.temporary_influence;
        // (sponsorRef, rotationRefs)
        let mut payments: Vec<(Option<String>, Vec<String>)> = Vec::new();
        if !hand {
            payments.push((None, vec![source.id.clone()]));
        } else {
            let definition = initial.def(&card)?;
            for sponsor in initial.sponsorship_sponsors(payer, &card)? {
                let price = initial.sponsor_cost(payer, &definition, None, Some(&sponsor.id), 0.0)?;
                if initial.sponsor_affordable(payer, &card, sponsor, Some(price))? {
                    let mut rotations = vec![source.id.clone()];
                    if initial.named_sponsor_discount(sponsor, &definition)? == 0.0 {
                        rotations.push(sponsor.id.clone());
                    }
                    payments.push((Some(sponsor.id.clone()), rotations));
                }
            }
            if let Price::Cost(price) = initial.sponsor_cost(payer, &definition, None, Some("faction"), 0.0)?
                && initial.faction_may_sponsor(payer, &card)?
                && initial.sponsor_payable(payer, &definition, price)? <= self.payment_spendable(payer)?
            {
                payments.insert(0, (Some("faction".to_owned()), vec![source.id.clone()]));
            }
        }
        let mut out = Vec::new();
        let mut unsettled = false;
        for (sponsor_ref, rotations) in payments.into_iter().take(8) {
            let mut q = initial.what_if_world(actor);
            if hand {
                q.planned(|q| q.finish_sponsor_phased(actor, &source.id, sponsor_ref.as_deref().unwrap_or("faction"), actor, true))?;
            }
            let mut entered = false;
            q.replacement_followup_branches(actor, 1, &mut |settled, _| {
                entered = true;
                let active = settled.instance(&source.id)?.clone();
                let behavior = settled.behavior(&active)?;
                let Some(choice) = behavior.as_ref().and_then(|b| activated_of(b)) else {
                    unsettled = true;
                    return Ok(());
                };
                if !settled.shared_activation_available(actor, &active, choice)? {
                    return Ok(());
                }
                let mut targets: Vec<Option<String>> = Vec::new();
                if construction {
                    targets.push(None);
                } else {
                    for conflict in &settled.state.conflicts {
                        if targets.len() >= 8 {
                            break;
                        }
                        if !conflict.face_down
                            && target_id.is_none_or(|id| conflict.id == id)
                            && settled.activation_target_legal(actor, &active, supported(choice)?, None, Some(&conflict.id))?
                        {
                            targets.push(Some(conflict.id.clone()));
                        }
                    }
                }
                for target in targets {
                    let mut native = settled.what_if_world(actor);
                    native.planned(|native| native.finish_activate(actor, &source.id, target.as_deref(), choice, None))?;
                    let mut completed = false;
                    native.replacement_followup_branches(actor, 1, &mut |done, _| {
                        completed = true;
                        let after = done.control_measure(actor, !construction)?;
                        let seat = faction(&done.state, actor)?;
                        let reserve_lost = before.get("margins").and_then(Value::as_array).into_iter().flatten().any(|b| {
                            let conflict = b.get("conflictId").and_then(Value::as_str);
                            let foreign = initial.state.conflicts.iter().find(|c| Some(c.id.as_str()) == conflict)
                                .is_none_or(|c| c.initiator_seat != actor);
                            let opposed = b.get("people").and_then(Value::as_array).into_iter().flatten().any(|p| {
                                p.get("ref").and_then(Value::as_str).is_some_and(|r| rotations.iter().any(|id| id == r))
                                    && p.get("seatId").and_then(Value::as_str) == Some(actor)
                                    && p.get("role").and_then(Value::as_str) == Some("oppose")
                                    && p.get("strength").and_then(Value::as_f64).unwrap_or(0.0) > 0.0
                            });
                            let left = after.get("margins").and_then(Value::as_array).into_iter().flatten()
                                .find(|a| a.get("conflictId").and_then(Value::as_str) == conflict)
                                .and_then(|a| a.get("capacities").and_then(Value::as_array).into_iter().flatten()
                                    .find(|c| c.get("seatId").and_then(Value::as_str) == Some(actor))
                                    .and_then(|c| c.get("oppose").and_then(Value::as_f64)))
                                .unwrap_or(0.0);
                            foreign && opposed && left == 0.0
                        });
                        let mut entry = Map::new();
                        entry.insert("kind".to_owned(), json!(kind));
                        entry.insert("defenseReserveLost".to_owned(), json!(reserve_lost));
                        entry.insert("sourceRef".to_owned(), json!(source.id));
                        if let Some(sponsor) = &sponsor_ref {
                            entry.insert("sponsorRef".to_owned(), json!(sponsor));
                        }
                        entry.insert("rotationRefs".to_owned(), json!(rotations));
                        if let Some(target) = &target {
                            entry.insert("targetRef".to_owned(), json!(target));
                        }
                        entry.insert("influenceCost".to_owned(),
                            json!((seat.applied_influence - seat.temporary_influence - spent).max(0)));
                        entry.insert("recurring".to_owned(), json!(hand));
                        entry.insert("power".to_owned(), json!(done.opportunity_power_delta(&power)?));
                        entry.insert("rating".to_owned(), json!(done.opportunity_rating_delta(&power)?));
                        for (key, value) in measured_control_delta(&before, &after, target.as_deref().unwrap_or(&source.id)) {
                            entry.insert(key, value);
                        }
                        let next = if construction {
                            done.planning_recruitment_quotes(actor, &[CardType::Fleet], &definitions)?
                        } else {
                            Vec::new()
                        };
                        entry.insert("recruits".to_owned(), json!(recruit_changes(&recruits, &next)));
                        if let Some(knowledge) = &knowledge_value {
                            entry.insert("knowledge".to_owned(), knowledge.clone());
                        }
                        out.push(Value::Object(entry));
                        Ok(())
                    })?;
                    if !completed {
                        unsettled = true;
                    }
                }
                Ok(())
            })?;
            if !entered {
                unsettled = true;
            }
        }
        Ok(if !out.is_empty() || !unsettled { Some(out) } else { None })
    }
}

impl Engine {
    // ts: Engine.attachedMarkPreviews, without a conflict (aftermath_previews.rs has that branch)
    /// `None` is `undefined`: not Badge Gloves or Be Seeing You, or the board is not public.
    pub(crate) fn attached_mark_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
        paid: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        if !matches!(id.as_deref(), Some("enhancement.badge-gloves" | "aftermath.be-seeing-you"))
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let mark = MarkName::Conspiracy;
        let definition = self.def(source)?;
        let mut out = Vec::new();
        for target in self.state.instances.values() {
            if target.controller_seat != actor
                || target.face_down
                || selected.is_some_and(|id| target.id != id)
                || !self.enhancement_attachment_legal(source, target)?
            {
                continue;
            }
            let amount = i64::from(self.mark_compatible(seat, mark)? && self.mark_gain_allowed(target, mark)?);
            let total = number(self.faction_mark_total(seat, mark)?)?;
            let quote = |cost: Value, rotation: Option<&str>| {
                let mut row = Map::new();
                row.insert("targetRef".to_owned(), json!(target.id));
                row.insert("mark".to_owned(), json!(mark));
                row.insert("amount".to_owned(), json!(amount));
                row.insert("influenceCost".to_owned(), cost);
                row.insert("factionTotal".to_owned(), total.clone());
                if let Some(rotation) = rotation {
                    row.insert("rotationRef".to_owned(), json!(rotation));
                }
                Value::Object(row)
            };
            if paid {
                out.push(quote(json!(0), None));
                continue;
            }
            let mut candidate = source.clone();
            candidate.sponsorship_host_id = Some(target.id.clone());
            for sponsor in self.sponsorship_sponsors(seat, &candidate)? {
                if !self.enhancement_sponsor_legal(&candidate, sponsor)? {
                    continue;
                }
                let price = self.sponsor_instance_cost(seat, source, Some(&target.id), Some(&sponsor.id), 0.0)?;
                if let Price::Cost(cost) = price
                    && self.sponsor_affordable(seat, &candidate, sponsor, Some(price))?
                {
                    out.push(quote(number(cost)?, Some(&sponsor.id)));
                }
            }
            let price = self.sponsor_instance_cost(seat, source, Some(&target.id), Some("faction"), 0.0)?;
            if self.faction_may_sponsor(seat, &candidate)?
                && let Price::Cost(cost) = price
                && self.sponsor_payable(seat, &definition, cost)? <= self.payment_spendable(seat)?
            {
                out.push(quote(number(cost)?, Some("")));
            }
        }
        Ok(Some(out))
    }
}

impl Engine {
    // ts: Engine.abilityDevelopmentPreview, a Leadership gain on its target's led fleets
    /// The Military each led fleet gains; a fleet only Growth in Chaos plans to lead is quoted
    /// with the leader it would follow and the gain it would get without the boost.
    pub(super) fn leadership_gain_quotes(
        &self,
        actor: &str,
        source: &CardInstance,
        target: &CardInstance,
        amount: f64,
    ) -> EngineResult<Vec<Value>> {
        let existing: Vec<String> = led_fleet_ids(&self.state, target).into_iter().map(str::to_owned).collect();
        let turn = self.state.turn;
        let can_plan = self.behavior(source)?.is_some_and(|b| b.id == "agenda.growth-in-chaos")
            && !target.rotated
            && target.neutralized_at_turn != Some(turn)
            && existing.is_empty()
            && !(self.mark_total(target, MarkName::Doom)? > 0.0
                && !self.active_turn_rules(TurnRuleKind::DoomRotationDamage).is_empty())
            && self.state.conflicts.iter().any(|c| {
                c.status == ConflictStateStatus::Initiated && !c.face_down && !c.multi_side && c.r#type == "military"
            });
        let mut fleets: Vec<&CardInstance> = Vec::new();
        if can_plan {
            for card in controlled(&self.state.instances, actor) {
                if card.zone == ZoneName::Support && self.def(card)?.primary_type == CardType::Fleet {
                    fleets.push(card);
                }
            }
        } else {
            fleets.extend(existing.iter().filter_map(|id| self.state.instances.get(id)));
        }
        fleets.retain(|fleet| fleet.controller_seat == actor && !fleet.neutralized);
        if fleets.is_empty() {
            return Ok(Vec::new());
        }
        let mut boosted = self.clone();
        boosted.instance_mut(&target.id)?.continuous.push(literal(json!({
            "ability": "leadership", "amount": number(amount)?, "until": "endOfTurn",
            "sourceId": source.id, "createsPsi": false,
        }))?);
        let led = |base: &Engine, fleet: &CardInstance| -> EngineResult<Engine> {
            let mut world = base.clone();
            {
                let leader = world.instance_mut(&target.id)?;
                leader.rotated = true;
                leader.leader_of = Some(fleet.id.clone());
                leader.additional_leader_of = None;
            }
            let action = world.planned(|world| world.begin_card_action(&target.id, "lead"))?;
            for record in world.state.source_actions.iter_mut().flatten() {
                if record.id == action {
                    record.leading_fleet_id = Some(fleet.id.clone());
                    record.leading_fleet_generation = Some(fleet.entry_generation);
                }
            }
            Ok(world)
        };
        let military = |world: &Engine, fleet_id: &str| -> EngineResult<f64> {
            let card = world.instance(fleet_id)?;
            world.reader().current_ability(card, world.def(card)?.as_ref(), AbilityName::Military)
        };
        let mut out = Vec::new();
        for fleet in fleets {
            let followup = !existing.contains(&fleet.id);
            if followup {
                match boosted.leadership_legal(actor, &target.id, &fleet.id) {
                    Err(EngineError::Rejected(_)) => continue,
                    other => other?,
                }
            }
            let before = military(self, &fleet.id)?;
            let after = if followup { military(&led(&boosted, fleet)?, &fleet.id)? } else { military(&boosted, &fleet.id)? };
            let mut alternative = 0.0;
            if followup {
                match self.leadership_legal(actor, &target.id, &fleet.id) {
                    Err(EngineError::Rejected(_)) => {}
                    Err(error) => return Err(error),
                    Ok(()) => alternative = (military(&led(self, fleet)?, &fleet.id)? - before).max(0.0),
                }
            }
            let mut quote = self.development_target(source, fleet, AbilityName::Military, (after - before).max(0.0))?;
            if followup {
                let own = self.reader().current_ability(target, self.def(target)?.as_ref(), AbilityName::Military)?;
                if let Some(entries) = quote.get_mut("conflicts").and_then(Value::as_array_mut) {
                    for entry in entries {
                        let conflict = entry.get("conflictId").and_then(Value::as_str)
                            .and_then(|id| self.state.conflicts.iter().find(|c| c.id == id));
                        let role: Option<SupportOrOppose> = entry.get("role").cloned()
                            .and_then(|role| serde_json::from_value(role).ok());
                        if let (Some(conflict), Some(role)) = (conflict, role)
                            && self.can_participate(target, conflict, role, &target.controller_seat)?
                        {
                            let current = entry.get("sourceContribution").and_then(Value::as_f64).unwrap_or(0.0);
                            if let Some(fields) = entry.as_object_mut() {
                                fields.insert("sourceContribution".to_owned(), number(current + own)?);
                            }
                        }
                    }
                }
                if let Some(fields) = quote.as_object_mut() {
                    fields.insert("followupLeaderRef".to_owned(), json!(target.id));
                    fields.insert("alternativeAmount".to_owned(), number(alternative)?);
                }
            }
            out.push(quote);
        }
        Ok(out)
    }
}
