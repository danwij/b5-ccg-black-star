//! heuristic-agent.ts lines 32-119 (HeuristicAgent's private methods) and the modules it uses:
//! deck-knowledge.ts (deckKnowledgeFor, drawPairProbabilities) and ability-payment-plan.ts.
use super::js::{self, Js, n};
use super::HeuristicAgent;
use crate::agent::AgentInput;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

/// ts: activatedOf (packages/card-behaviors/src/index.ts)
pub(crate) fn activated_of(behavior: &Value) -> &Value {
    for kind in ["agenda", "character", "enhancement", "group", "fleet", "location", "aftermath"] {
        let activated = behavior.at(kind).at("activated");
        if activated.has() {
            return activated;
        }
    }
    &js::NULL
}

/// `Object.values(map).reduce((sum, amount) => sum + (amount ?? 0), 0)`; 0 when not an object.
fn sum_amounts(map: &Value) -> f64 {
    map.obj().map_or(0.0, |fields| fields.values().fold(0.0, |sum, amount| sum + amount.or(0.0)))
}

/// `Map.prototype.get` over an insertion-ordered list (`undefined` when missing).
fn map_get(entries: &[(String, f64)], key: &str) -> Option<f64> {
    entries.iter().find(|(k, _)| k == key).map(|(_, v)| *v)
}

/// `Map.prototype.set` over an insertion-ordered list (a new key goes last).
fn map_set(entries: &mut Vec<(String, f64)>, key: &str, value: f64) {
    match entries.iter_mut().find(|(k, _)| k == key) {
        Some(entry) => entry.1 = value,
        None => entries.push((key.to_owned(), value)),
    }
}

/// The end index of `Array.prototype.slice(0, count)` over `len` elements.
fn slice_end(len: usize, count: &Value) -> usize {
    if !count.has() {
        return len;
    }
    let raw = count.num();
    if raw.is_nan() {
        return 0;
    }
    let len = len as f64;
    let end = if raw < 0.0 { js::max(0.0, len + raw.trunc()) } else { js::min(len, raw.trunc()) };
    super::index(end)
}

/// ts: remainingDeckKnowledge (deck-knowledge.ts): only authorized card records and observations.
fn remaining_deck_knowledge(
    deck_seat: &str,
    submitted: &Value,
    known_cards: &[&Value],
    total_cards: f64,
    known_positions: &Value,
) -> Value {
    let mut counts: Vec<(String, f64)> = Vec::new();
    for entry in submitted.at("cards").arr() {
        let id = entry.at("definitionId").s();
        let base = map_get(&counts, id).unwrap_or(0.0);
        map_set(&mut counts, id, base + entry.at("count").num());
    }
    let mut seen: HashSet<&str> = HashSet::new();
    let mut inconsistent = false;
    for &card in known_cards {
        let view_ref = card.at("viewRef").s();
        if seen.contains(view_ref)
            || !card.at("ownerSeat").is(deck_seat)
            || card.at("zone").is("deck")
            || card.at("hidden").truthy()
            || !card.at("definitionId").truthy()
        {
            continue;
        }
        seen.insert(view_ref);
        let id = card.at("definitionId").s();
        let count = map_get(&counts, id).unwrap_or(0.0);
        if count < 1.0 {
            inconsistent = true;
        }
        map_set(&mut counts, id, js::max(0.0, count - 1.0));
    }
    let available = counts.iter().fold(0.0, |sum, (_, count)| sum + count);
    let unaccounted = (available - total_cards).abs();
    let exact = submitted.truthy() && !inconsistent && available == total_cards;
    let mut out = json!({
        "deckSeat": deck_seat,
        "totalCards": n(total_cards),
        "compositionExact": exact,
        "unaccountedCards": n(unaccounted),
    });
    if submitted.truthy() {
        let minimum_zero = inconsistent || available < total_cards;
        let remaining: Vec<Value> = counts
            .iter()
            .filter(|(_, count)| *count > 0.0)
            .map(|(id, count)| {
                let minimum = if minimum_zero { 0.0 } else { js::max(0.0, count - unaccounted) };
                json!({"definitionId": id, "count": n(*count), "minimumCount": n(minimum)})
            })
            .collect();
        if let Some(fields) = out.as_object_mut() {
        fields.insert("remaining".into(), Value::Array(remaining));
    }
    }
    let positions: Vec<Value> = known_positions
        .arr()
        .iter()
        .filter(|p| p.at("position").as_f64().is_some_and(|pos| pos.fract() == 0.0 && pos >= 0.0 && pos < total_cards))
        .cloned()
        .collect();
    if let Some(fields) = out.as_object_mut() {
        fields.insert("knownPositions".into(), Value::Array(positions));
    }
    out
}

/// ts: deckKnowledgeFor (deck-knowledge.ts); null when undefined. `seat` defaults to the recipient.
pub(crate) fn deck_knowledge_for(view: &Value, seat: Option<&str>) -> Value {
    let seat: &str = seat.unwrap_or_else(|| view.at("recipient").s());
    if let Some(found) = view.at("deckKnowledge").arr().iter().find(|k| k.at("deckSeat").is(seat)) {
        return found.clone();
    }
    if !view.at("recipient").is(seat) || !view.at("ownDeckList").truthy() {
        return Value::Null;
    }
    let known: Vec<&Value> = view.at("cards").arr().iter().chain(view.at("hand").arr().iter()).collect();
    remaining_deck_knowledge(
        seat,
        view.at("ownDeckList"),
        &known,
        view.at("deckCounts").at(seat).or(0.0),
        &Value::Null,
    )
}

/// ts: drawPairProbabilities (deck-knowledge.ts); null when undefined.
pub(crate) fn draw_pair_probabilities(knowledge: &Value) -> Value {
    let total = knowledge.at("totalCards").num();
    if !knowledge.at("compositionExact").truthy() || !knowledge.at("remaining").has() || total < 2.0 {
        return Value::Null;
    }
    let mut pool: Vec<(String, f64)> = Vec::new();
    for entry in knowledge.at("remaining").arr() {
        map_set(&mut pool, entry.at("definitionId").s(), entry.at("count").num());
    }
    let mut fixed: HashMap<usize, String> = HashMap::new();
    for p in knowledge.at("knownPositions").arr() {
        let Some(position) = p.at("position").as_f64().filter(|v| v.fract() == 0.0 && *v >= 0.0 && *v < total) else {
            return Value::Null;
        };
        let at = super::index(position);
        if fixed.contains_key(&at) {
            return Value::Null;
        }
        let id = p.at("definitionId").s();
        let left = map_get(&pool, id).unwrap_or(0.0);
        if left < 1.0 {
            return Value::Null;
        }
        map_set(&mut pool, id, left - 1.0);
        fixed.insert(at, id.to_owned());
    }
    let unknown = pool.iter().fold(0.0, |sum, (_, count)| sum + count);
    if unknown + fixed.len() as f64 != total {
        return Value::Null;
    }
    // JavaScript truthiness: an empty definition id counts as absent.
    let first = fixed.get(&0).map(String::as_str).filter(|s| !s.is_empty());
    let second = fixed.get(&1).map(String::as_str).filter(|s| !s.is_empty());
    let outer: Vec<(String, f64)> = match first {
        Some(f) => vec![(f.to_owned(), 1.0)],
        None => pool.clone(),
    };
    let inner: Vec<(String, f64)> = match second {
        Some(s) => vec![(s.to_owned(), 1.0)],
        None => pool.clone(),
    };
    let mut out: Vec<Value> = Vec::new();
    for (a, count) in &outer {
        if *count <= 0.0 {
            continue;
        }
        let p = if first.is_some() { 1.0 } else { *count / unknown };
        for (b, pool_count) in &inner {
            let left = *pool_count - if first.is_none() && a == b { 1.0 } else { 0.0 };
            if second.is_none() && left <= 0.0 {
                continue;
            }
            let given = if second.is_some() { 1.0 } else { left / (unknown - if first.is_some() { 0.0 } else { 1.0 }) };
            out.push(json!({"first": a, "second": b, "probability": n(p * given)}));
        }
    }
    Value::Array(out)
}

/// One state of the payment search: the chosen refs and their totals.
#[derive(Clone)]
struct PaymentState {
    refs: Vec<String>,
    influence: f64,
    readiness: f64,
    strength: f64,
}

/// ts: planAbilityPayment (ability-payment-plan.ts); null when undefined. The result includes `strength`.
pub(crate) fn plan_ability_payment(
    preview: &Value,
    readiness_cost: &dyn Fn(&str) -> f64,
    spending_cost: &dyn Fn(f64) -> f64,
) -> Value {
    let goal = js::max(0.0, preview.at("required").num() - preview.at("selectedAbility").num());
    let selected_influence = preview.at("selectedInfluenceCost").num();
    let budget = preview.at("availableInfluence").num() - selected_influence;
    if budget < 0.0 {
        return Value::Null;
    }
    let mut steps: usize = 0;
    let mut states: Vec<PaymentState> = vec![PaymentState { refs: Vec::new(), influence: 0.0, readiness: 0.0, strength: 0.0 }];
    let mut index_of: HashMap<String, usize> = HashMap::new();
    index_of.insert("0:0".to_owned(), 0);
    for candidate in preview.at("candidates").arr() {
        // Iterate the entries as they stood when this candidate began, as `[...states.values()]` does.
        let snapshot = states.clone();
        for entry in &snapshot {
            steps += 1;
            // Avoid unbounded computation on unusual future card pools. Optional actions
            // then remain deferred; mandatory choices still use the legal fallback.
            if steps > 100_000 {
                return Value::Null;
            }
            if entry.strength >= goal {
                continue;
            }
            let price = entry.influence + candidate.at("influenceCost").num();
            let ability = candidate.at("ability").num();
            if price > budget || ability <= 0.0 {
                continue;
            }
            let strength = js::min(goal, entry.strength + ability);
            let card_ref = candidate.at("cardRef").s();
            let cost = entry.readiness + readiness_cost(card_ref);
            let key = format!(
                "{}:{}",
                b5_kernel::model::js::number_to_string(strength),
                b5_kernel::model::js::number_to_string(price)
            );
            let slot = index_of.get(&key).copied();
            let improves = match slot {
                None => true,
                Some(at) => states.get(at).is_some_and(|current| cost < current.readiness),
            };
            if !improves {
                continue;
            }
            let next = PaymentState {
                refs: entry.refs.iter().cloned().chain(std::iter::once(card_ref.to_owned())).collect(),
                influence: price,
                readiness: cost,
                strength,
            };
            match slot {
                Some(at) => {
                    if let Some(current) = states.get_mut(at) {
                        *current = next;
                    }
                }
                None => {
                    index_of.insert(key, states.len());
                    states.push(next);
                }
            }
        }
    }
    let mut finals: Vec<&PaymentState> = states.iter().filter(|entry| entry.strength >= goal).collect();
    js::sort_by(&mut finals, |a, b| {
        let diff = a.readiness + spending_cost(a.influence + selected_influence)
            - b.readiness
            - spending_cost(b.influence + selected_influence);
        js::ord(diff)
    });
    match finals.first() {
        Some(best) => json!({
            "refs": best.refs,
            "influenceCost": n(best.influence),
            "readinessCost": n(best.readiness),
            "strength": n(best.strength),
        }),
        None => Value::Null,
    }
}

/// The benefit of one aftermath follow-up definition's free draw or reward.
fn followup_benefit(agent: &HeuristicAgent, definition_id: &str, view: &Value) -> f64 {
    let definition = agent.definition(definition_id);
    let reference = definition.at("behaviorRefsByRuleset").at(view.at("manifest").at("rulesetId").s());
    let behavior = if reference.truthy() { agent.behavior_by_ref(reference.s()) } else { super::null() };
    let aftermath = behavior.at("aftermath");
    if aftermath.at("optionalFreeDrawCount").truthy() && view.at("deckCounts").at(view.at("recipient").s()).or(0.0) > 2.0 {
        55.0
    } else {
        agent.reward(aftermath.at("ops")) * 2.0
    }
}

impl HeuristicAgent {
    // ts: HeuristicAgent.influenceInvestment
    pub(crate) fn influence_investment(&self, rule: &Value) -> bool {
        if rule.at("agenda").at("sponsorCorpsIncomeBelow").has() {
            return false;
        }
        let income = |ops: &Value| {
            let list = ops.arr();
            !list.is_empty()
                && list.iter().all(|op| ["gainInfluence", "drawCards", "gainBabylonInfluence"].iter().any(|kind| op.at("op").is(kind)))
                && list.iter().any(|op| op.at("op").is("gainInfluence") && op.at("amount").num() > 0.0)
        };
        rule.at("character").at("directInfluenceRatingBonus").or(0.0) > 0.0
            || rule.at("enhancement").at("hostControllerInfluence").or(0.0) > 0.0
            || rule.at("enhancement").at("directSponsorRatingBonus").or(0.0) > 0.0
            || income(rule.at("event").at("ops"))
            || income(rule.at("conflict").at("onWin"))
            || income(activated_of(rule).at("ops"))
    }

    // ts: HeuristicAgent.markedMajorPlan
    pub(crate) fn marked_major_plan(&self, card: &Value) -> bool {
        const KEYS: [&str; 5] = ["hidden", "major", "blocksStandardVictory", "powerPerCharacterWithMark", "initiatedWinAmbassadorMark"];
        let behavior = self.behavior(card);
        let effect = behavior.at("agenda");
        effect.at("major").truthy()
            && effect.at("blocksStandardVictory").truthy()
            && !effect.at("hidden").truthy()
            && effect.at("powerPerCharacterWithMark").truthy()
            && effect.at("initiatedWinAmbassadorMark") == effect.at("powerPerCharacterWithMark")
            && effect.obj().is_none_or(|fields| fields.keys().all(|key| KEYS.contains(&key.as_str())))
    }

    // ts: HeuristicAgent.ability
    pub(crate) fn ability(&self, card: &Value, ability: &str) -> f64 {
        card.at("abilities").at(ability).or(0.0)
    }

    // ts: HeuristicAgent.value
    pub(crate) fn value(&self, card: &Value) -> f64 {
        if card.at("abilities").has() {
            sum_amounts(card.at("abilities"))
        } else {
            sum_amounts(self.definition(card.at("definitionId").s()).at("printedAbilities"))
        }
    }

    // ts: HeuristicAgent.reward
    pub(crate) fn reward(&self, ops: &Value) -> f64 {
        ops.arr().iter().fold(0.0, |score, op| {
            let term = if op.at("op").is("gainInfluence") {
                self.settings.ranking.reward_influence * op.at("amount").num()
            } else if op.at("op").is("powerBonus") && !op.at("who").is("target") {
                self.settings.ranking.reward_power * op.at("amount").num()
            } else if op.at("op").is("councilVote") {
                op.at("spec").at("pass").arr().iter().fold(0.0, |value, effect| {
                    value + (if effect.at("kind").is("actorInfluence") { 6.0 * effect.at("amount").num() } else { 0.0 })
                })
            } else {
                0.0
            };
            score + term
        })
    }

    // ts: HeuristicAgent.conflictReward
    pub(crate) fn conflict_reward(&self, conflict: &Value) -> f64 {
        if !conflict.truthy() {
            return 0.0;
        }
        let treaty = if conflict.at("racialTreaty").truthy() { 18.0 } else { 0.0 };
        let exchange = if conflict.at("exchangeOutcomeInfluence").truthy() { 12.0 } else { 0.0 };
        let leading = conflict.at("rewardUniqueLeadingSideInfluence").or(0.0) * 12.0;
        let extremes = conflict.at("rewardSupportExtremes").at("gain").or(0.0) * 12.0;
        let skirmish = if conflict.at("racialFleetSkirmish").truthy() || conflict.at("verdict").is("saber-rattling") { 12.0 } else { 0.0 };
        let gunboat = if conflict.at("gunboatDiplomacy").truthy() {
            24.0
        } else if conflict.at("limitedStrike").truthy() || conflict.at("knowledgePowerChoice").truthy() {
            12.0
        } else {
            0.0
        };
        self.reward(conflict.at("onWin")) + treaty + exchange + leading + extremes + skirmish + gunboat
    }

    // ts: HeuristicAgent.complexReplacementScore
    pub(crate) fn complex_replacement_score(&self, input: &AgentInput, quote: &Value, plan: &Value) -> f64 {
        let view = &input.observation;
        let recipient = view.at("recipient");
        let own = view.at("factions").arr().iter().find(|f| f.at("seatId") == recipient).unwrap_or(&js::NULL);
        let ours = plan.at("controllerSeat") == recipient;
        let sign = |seat: &Value| if seat == recipient { 1.0 } else { -1.0 };
        let cost = quote.at("influenceCost").num() + plan.at("additionalInfluenceCost").or(0.0);
        let available = own.at("availableInfluence").num();
        let mut value = (if quote.at("targetRef").truthy() { -8.0 } else { 0.0 }) - cost * 3.0 - 8.0 * cost / js::max(1.0, available);
        if cost > available {
            return -100.0;
        }
        let asset_value = |definition_id: &str| {
            let definition = self.definition(definition_id);
            12.0 + js::min(16.0, sum_amounts(definition.at("printedAbilities")))
        };
        for card in plan.at("returnedCards").arr() {
            value += sign(card.at("seatId")) * asset_value(card.at("definitionId").s());
        }
        for card in plan.at("removedCards").arr() {
            value -= sign(card.at("seatId")) * asset_value(card.at("definitionId").s());
        }
        let victory_power = view.at("manifest").at("victoryPower").num();
        for p in plan.at("power").arr() {
            let side = sign(p.at("seatId"));
            value += side * (p.at("after").num() - p.at("before").num()) * 32.0;
            if p.at("blockedBefore") != p.at("blockedAfter") {
                let block = if p.at("blockedAfter").truthy() { -1.0 } else { 1.0 };
                let bonus = if p.at("after").num() >= victory_power - 2.0 { 120.0 } else { 0.0 };
                value += side * block * (50.0 + bonus);
            }
        }
        for p in plan.at("abilities").arr() {
            value += sign(p.at("seatId")) * (p.at("after").num() - p.at("before").num()) * 3.0;
        }
        for p in plan.at("marks").arr() {
            for mark in ["destiny", "doom", "strife", "conspiracy", "shadow", "vorlon"] {
                let delta = p.at("after").at(mark).or(0.0) - p.at("before").at(mark).or(0.0);
                let weight = if mark == "doom" { -5.0 } else { 4.0 };
                value += sign(p.at("seatId")) * delta * weight;
            }
        }
        let owner_sign = if ours { -1.0 } else { 1.0 };
        value += owner_sign * (quote.at("lostLeadership").num() * 25.0 + quote.at("lostCommitments").num() * 60.0);
        let incoming_ref = quote.at("incomingRef");
        let target_ref = quote.at("targetRef");
        let incoming = view.at("hand").arr().iter().find(|c| c.at("viewRef") == incoming_ref).unwrap_or(&js::NULL);
        let old = view.at("cards").arr().iter().find(|c| c.at("viewRef") == target_ref).unwrap_or(&js::NULL);
        let next_behavior = self.behavior(incoming);
        let previous_behavior = self.behavior(old);
        let next = activated_of(&next_behavior);
        let previous = activated_of(&previous_behavior);
        value += sign(plan.at("controllerSeat"))
            * (js::max(0.0, self.reward(next.at("ops"))) - js::max(0.0, self.reward(previous.at("ops"))))
            * 1.5;
        value
    }

    // ts: HeuristicAgent.aftermathResolutionPlan
    pub(crate) fn aftermath_resolution_plan(&self, input: &AgentInput, quote: &Value) -> Value {
        let view = &input.observation;
        let recipient = view.at("recipient");
        let cards: HashMap<&str, &Value> = view
            .at("cards")
            .arr()
            .iter()
            .filter(|c| !c.at("hidden").truthy())
            .map(|c| (c.at("viewRef").s(), c))
            .collect();
        let mut payments: Vec<&Value> = quote.at("payments").arr().iter().filter_map(|r| cards.get(r.s()).copied()).collect();
        let payment_influence = quote.at("paymentInfluence");
        let key = |card: &Value| self.value(card) / 4.0 + payment_influence.at(card.at("viewRef").s()).or(0.0) * 4.0;
        js::sort_by(&mut payments, |a, b| {
            js::ord(key(a) - key(b)).then_with(|| js::lc(a.at("viewRef").s(), b.at("viewRef").s()))
        });
        let payment_values = Value::Array(payments.iter().map(|c| (*c).clone()).collect());
        let plan = |score: f64, count: f64| json!({"score": n(score), "count": n(count), "payments": payment_values});

        let own_faction = view.at("factions").arr().iter().find(|f| f.at("seatId") == recipient);
        let available = own_faction.map_or(0.0, |f| f.at("availableInfluence").or(0.0));
        let influence_cost = quote.at("influenceCost").num();
        if !quote.at("fullyModeled").truthy() || influence_cost > available {
            return plan(-100.0, 1.0);
        }
        let effect_value = quote.at("effects").arr().iter().fold(0.0, |total, effect| {
            let side = if effect.at("seatId") == recipient { 1.0 } else { -1.0 };
            let kind = if effect.at("kind").is("damage") {
                -7.0
            } else if effect.at("kind").is("influence") {
                24.0
            } else {
                18.0
            };
            total + side * effect.at("amount").num() * kind
        });
        if quote.at("kind").is("alone") {
            return plan(effect_value - 8.0 - influence_cost * 4.0, 0.0);
        }
        if quote.at("kind").is("better-place") {
            let penalty = match payments.first() {
                Some(payer) => {
                    let ambassador = own_faction.map_or(&js::NULL, |f| f.at("ambassadorViewRef"));
                    50.0 + self.value(payer) * 4.0 + (if ambassador == payer.at("viewRef") { 1000.0 } else { 0.0 })
                }
                None => 1000.0,
            };
            return plan(effect_value - 8.0 - influence_cost * 4.0 - penalty, 1.0);
        }
        let mut plans: Vec<(f64, f64)> = quote
            .at("followups")
            .arr()
            .iter()
            .map(|followup| {
                let benefit = js::max(
                    0.0,
                    js::max_of(followup.at("definitionIds").arr().iter().map(|id| followup_benefit(self, id.s(), view))),
                );
                let end = slice_end(payments.len(), followup.at("count"));
                let paid_influence = payments
                    .iter()
                    .take(end)
                    .fold(0.0, |total, c| total + payment_influence.at(c.at("viewRef").s()).or(0.0));
                let cost = influence_cost + paid_influence;
                let upkeep = payments.iter().take(end).fold(0.0, |total, c| total + 5.0 + self.value(c) / 4.0);
                let score = if cost > available { -100.0 } else { benefit - 8.0 - cost * 4.0 - upkeep };
                (score, followup.at("count").num())
            })
            .collect();
        js::sort_by(&mut plans, |a, b| js::ord(b.0 - a.0).then_with(|| js::ord(a.1 - b.1)));
        match plans.first() {
            Some((score, count)) => plan(*score, *count),
            None => plan(-100.0, 1.0),
        }
    }

    // ts: HeuristicAgent.recoveredEventScore
    pub(crate) fn recovered_event_score(&self, input: &AgentInput, quote: &Value, source_ref: Option<&str>) -> f64 {
        let view = &input.observation;
        let recipient = view.at("recipient");
        let followup = quote.at("followup");
        let card = match view.at("cards").arr().iter().find(|c| c.at("viewRef") == quote.at("targetRef")) {
            Some(c) if !c.at("hidden").truthy() => c,
            _ => return -100.0,
        };
        if !followup.truthy() || followup.at("eventRetrieval").truthy() {
            return -100.0;
        }
        let is_source = |c: &Value| source_ref.is_some_and(|s| c.at("viewRef").is(s));
        let recovered = js::spread(card, &json!({"zone": "hand", "hidden": false}));
        let recovered_ref = recovered.at("viewRef");
        let mut decision = js::spread(
            view.at("pending").at("decision"),
            &json!({"kind": "action", "options": [followup], "min": 1, "max": 1}),
        );
        if let Some(fields) = decision.as_object_mut() {
            fields.remove("sourceRef");
        }
        let cards: Vec<Value> = view
            .at("cards")
            .arr()
            .iter()
            .map(|c| {
                if is_source(c) {
                    js::spread(c, &json!({"zone": "discard"}))
                } else if c.at("viewRef") == recovered_ref {
                    recovered.clone()
                } else {
                    c.clone()
                }
            })
            .collect();
        let mut hand: Vec<Value> = view.at("hand").arr().iter().filter(|c| !is_source(c)).cloned().collect();
        hand.push(recovered.clone());
        let factions: Vec<Value> = view
            .at("factions")
            .arr()
            .iter()
            .map(|f| {
                if f.at("seatId") == recipient {
                    js::spread(
                        f,
                        &json!({
                            "availableInfluence": quote.at("availableInfluence"),
                            "appliedInfluence": quote.at("appliedInfluence"),
                            "temporaryInfluence": quote.at("temporaryInfluence"),
                        }),
                    )
                } else {
                    f.clone()
                }
            })
            .collect();
        let pending = js::spread(view.at("pending"), &json!({"decision": decision.clone()}));
        let observation = js::spread(
            view,
            &json!({"cards": cards, "hand": hand, "factions": factions, "pending": pending}),
        );
        let synthetic = AgentInput { observation, decision, remembered_events: input.remembered_events.clone() };
        let score = match self.rank(&synthetic) {
            Ok(ranked) => ranked.first().map_or(-100.0, |best| best.score),
            Err(_) => -100.0,
        };
        let available = view
            .at("factions")
            .arr()
            .iter()
            .find(|f| f.at("seatId") == recipient)
            .map_or(f64::NAN, |f| f.at("availableInfluence").num());
        let cost = quote.at("influenceCost").num();
        score
            - 35.0
            - cost * 3.0
            - 8.0 * cost / js::max(1.0, available)
            - 12.0
            - if quote.at("heldAlternative").truthy() { 70.0 } else { 0.0 }
    }
}

#[cfg(test)]
mod tests {
    use super::plan_ability_payment;
    use serde_json::{Value, json};

    fn preview(required: f64, available: f64, candidates: Value) -> Value {
        json!({"sourceRef": "agenda", "ability": "diplomacy", "required": required, "selectedRefs": [],
            "selectedAbility": 0, "selectedInfluenceCost": 0, "availableInfluence": available, "candidates": candidates})
    }

    #[test]
    fn a_complete_group_beats_the_cheapest_cards_one_by_one() {
        let costs = |card: &str| match card { "eight" | "seven" => 3.0, _ => 1.0 };
        let mut asked = preview(15.0, 2.0, json!([
            {"cardRef": "tiny", "ability": 1, "influenceCost": 0}, {"cardRef": "eight", "ability": 8, "influenceCost": 1},
            {"cardRef": "seven", "ability": 7, "influenceCost": 1}, {"cardRef": "large", "ability": 15, "influenceCost": 3}]));
        assert_eq!(plan_ability_payment(&asked, &costs, &|price| price * 4.0)["refs"], json!(["eight", "seven"]));
        // With "eight" already chosen, only the rest of the group is still wanted.
        asked["selectedRefs"] = json!(["eight"]);
        asked["selectedAbility"] = json!(8);
        asked["selectedInfluenceCost"] = json!(1);
        asked["candidates"] = json!([{"cardRef": "tiny", "ability": 1, "influenceCost": 0},
            {"cardRef": "seven", "ability": 7, "influenceCost": 1}, {"cardRef": "large", "ability": 15, "influenceCost": 3}]);
        assert_eq!(plan_ability_payment(&asked, &costs, &|price| price * 4.0)["refs"], json!(["seven"]));
    }

    #[test]
    fn the_plan_costs_what_the_cheapest_affordable_group_costs() {
        for seed in 1..=24_u32 {
            let cards: Vec<(f64, f64)> =
                (0..6_u32).map(|i| (f64::from(1 + (seed * (i + 3)) % 10), f64::from((seed + i) % 3))).collect();
            let readiness = |card: &str| f64::from(1 + (card.parse::<u32>().unwrap_or(0) * 7 + seed) % 11);
            let candidates: Vec<Value> = cards.iter().enumerate()
                .map(|(i, (ability, price))| json!({"cardRef": i.to_string(), "ability": ability, "influenceCost": price}))
                .collect();
            // Every subset of the six cards, paying at most 5 influence for 15 ability.
            let mut best = f64::INFINITY;
            for mask in 0..64_usize {
                let group: Vec<usize> = (0..6).filter(|i| mask & (1 << i) != 0).collect();
                let price: f64 = group.iter().filter_map(|i| cards.get(*i)).map(|card| card.1).sum();
                let ability: f64 = group.iter().filter_map(|i| cards.get(*i)).map(|card| card.0).sum();
                if price <= 5.0 && ability >= 15.0 {
                    best = best.min(group.iter().map(|i| readiness(&i.to_string())).sum::<f64>() + price * 4.0);
                }
            }
            let plan = plan_ability_payment(&preview(15.0, 5.0, Value::Array(candidates)), &readiness, &|price| price * 4.0);
            let cost = match (plan["readinessCost"].as_f64(), plan["influenceCost"].as_f64()) {
                (Some(readiness), Some(influence)) => readiness + influence * 4.0,
                _ => f64::INFINITY,
            };
            assert!((cost - best).abs() < 1e-9 || cost == best, "seed {seed}: plan {cost}, cheapest {best}");
        }
    }
}
