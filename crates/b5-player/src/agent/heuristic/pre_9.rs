//! heuristic-agent.ts lines 786-833: rank's closures.
use super::Ctx;
use super::js::{self, Js, n};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// `Object.values(x).some(n => (n ?? 0) > 0)`.
fn any_positive(value: &Value) -> bool {
    value.obj().is_some_and(|map| map.values().any(|x| x.or(0.0) > 0.0))
}

/// `Object.keys(x).length === 0`, for a value already known to be truthy.
fn no_keys(value: &Value) -> bool {
    value.obj().is_none_or(|map| map.is_empty())
}

/// `Object.keys(x).every(k => allowed.includes(k))`.
fn keys_within(value: &Value, allowed: &[&str]) -> bool {
    value.obj().is_none_or(|map| map.keys().all(|k| allowed.contains(&k.as_str())))
}

/// `map.get(key) ?? undefined` for a Map whose values may be `undefined`.
fn lookup(map: &HashMap<&str, Option<f64>>, key: &str) -> Option<f64> {
    map.get(key).copied().flatten()
}

/// The `total` closure of filteringScore: the best utility per distinct card, top `limit`, summed.
fn total_value(entries: &[&Value], limit: f64, utilities: &HashMap<&str, Option<f64>>) -> f64 {
    let mut distinct: HashMap<&str, f64> = HashMap::new();
    for &entry in entries {
        let card = entry.at("card");
        let key = card.at("definitionId").as_str().unwrap_or(card.at("viewRef").s());
        let previous = distinct.get(key).copied().unwrap_or(0.0);
        let utility = lookup(utilities, card.at("viewRef").s()).unwrap_or(0.0);
        distinct.insert(key, js::max(previous, utility));
    }
    let mut values: Vec<f64> = distinct.into_values().collect();
    js::sort_by(&mut values, |a, b| js::ord(b - a));
    values.iter().take(super::index(js::max(0.0, limit))).fold(0.0, |sum, v| sum + v)
}

impl<'a> Ctx<'a> {
    // ts: rank's `filteringUtility` (entry, rotations = [], available = own.availableInfluence)
    pub(crate) fn filtering_utility(&self, entry: &Value, rotations: &[String], available: Option<f64>) -> Option<f64> {
        let card = entry.at("card");
        let rule = self.agent.behavior(card);
        let usable: Vec<&Value> =
            self.ready.iter().copied().filter(|c| !rotations.iter().any(|r| r.as_str() == c.at("viewRef").s())).collect();
        let available = available.unwrap_or_else(|| self.own.at("availableInfluence").num());
        if !entry.at("identityAvailable").truthy() {
            return Some(0.0);
        }
        let definition = if card.at("definitionId").truthy() { self.agent.definition(card.at("definitionId").s()) } else { super::null() };
        if any_positive(card.at("marks"))
            || any_positive(definition.at("printedMarks"))
            || self.traits(card).iter().any(|t| matches!(t.as_str(), "Ambassador" | "Species Ambassador"))
        {
            return None;
        }
        let character = rule.at("character");
        if card.at("primaryType").is("character") && (!character.truthy() || no_keys(character)) {
            if self.agent.ability(card, "military") > 0.0 || self.agent.ability(card, "leadership") > 0.0 {
                return None;
            }
            if !any_positive(card.at("abilities")) {
                return Some(0.0);
            }
            let sponsor = entry.at("sponsorCost");
            if !sponsor.has() || sponsor.num() > available {
                return None;
            }
            let mut value = 0.0;
            for ability in ["diplomacy", "intrigue", "psi"] {
                let amount = self.agent.ability(card, ability);
                if amount == 0.0 || amount.is_nan() {
                    continue;
                }
                let held = self
                    .view
                    .at("hand")
                    .arr()
                    .iter()
                    .filter(|c| {
                        let behavior = self.agent.behavior(c);
                        let conflict = behavior.at("conflict");
                        conflict.at("conflictType").is(ability) && self.agent.conflict_reward(conflict) > 0.0
                    })
                    .count() as f64;
                let pool = self.remaining_entries.arr();
                let matching = pool.iter().fold(0.0, |sum, c| {
                    let conflict = c.at("effect").at("conflict");
                    let counts = conflict.at("conflictType").is(ability) && self.agent.conflict_reward(conflict) > 0.0;
                    sum + if counts { c.at("count").num() } else { 0.0 }
                });
                let total = pool.iter().fold(0.0, |sum, c| sum + c.at("count").num());
                let demand = js::min(1.0, held + matching / js::max(1.0, total));
                let capacity = usable.iter().fold(0.0, |sum, c| sum + self.agent.ability(c, ability));
                value += demand * amount * 5.0 / (1.0 + capacity / js::max(1.0, amount));
                for conflict in self.view.at("conflicts").arr() {
                    let strength = conflict.at("currentStrength");
                    let legal = entry.at("liveSupport").arr().iter().find(|p| p.at("conflictId") == conflict.at("id"));
                    if conflict.at("faceDown").truthy()
                        || !conflict.at("status").is("initiated")
                        || !conflict.at("type").is(ability)
                        || conflict.at("initiatorSeat") != self.view.at("recipient")
                        || !strength.truthy()
                    {
                        continue;
                    }
                    let Some(legal) = legal else { continue };
                    let before = strength.at("support").num() - strength.at("opposition").num() + legal.at("otherSupport").num();
                    let required = strength.at("requiredMargin").num();
                    if before < required && before + legal.at("amount").num() >= required {
                        value = js::max(value, 55.0);
                    }
                }
            }
            return Some(js::max(0.0, value - self.spending_cost(sponsor.num(), true) - 3.0));
        }
        if card.at("primaryType").is("fleet") && (!rule.at("fleet").truthy() || no_keys(rule.at("fleet"))) {
            let sponsor = entry.at("sponsorCost");
            if !sponsor.has() || sponsor.num() > available {
                return None;
            }
            return Some(js::max(0.0, js::fsum(&self.fleet_factors(card, sponsor.num(), None))));
        }
        let conflict = rule.at("conflict");
        if conflict.truthy()
            && keys_within(conflict, &["conflictType", "resolveFirst", "rewardMargin", "multiSide", "war", "automaticOpposition", "onWin"])
            && !conflict.at("multiSide").truthy()
            && !conflict.at("war").truthy()
            && !conflict.at("onWin").arr().is_empty()
            && conflict.at("onWin").arr().iter().all(|op| op.at("op").is("gainInfluence") || op.at("op").is("powerBonus"))
        {
            if !entry.at("declarationAllowed").truthy() {
                return None;
            }
            let conflict_type = conflict.at("conflictType").s();
            let support = usable.iter().fold(0.0, |sum, c| sum + self.agent.ability(c, conflict_type));
            let rival_support = self.rivals.iter().map(|f| {
                self.view
                    .at("cards")
                    .arr()
                    .iter()
                    .filter(|c| {
                        !c.at("hidden").truthy()
                            && c.at("controllerSeat") == f.at("seatId")
                            && !c.at("rotated").truthy()
                            && !c.at("neutralized").truthy()
                            && ["support", "innerCircle"].contains(&c.at("zone").s())
                    })
                    .fold(0.0, |sum, c| sum + self.agent.ability(c, conflict_type))
            });
            let opposition = js::max_of(std::iter::once(conflict.at("automaticOpposition").num()).chain(rival_support));
            let reward = self.agent.conflict_reward(conflict) * 2.0;
            let margin = js::max(1.0, conflict.at("rewardMargin").or(1.0));
            if support >= opposition + margin {
                return Some(js::max(0.0, reward - self.cost(card) * 3.0));
            }
            return Some(0.0);
        }
        let event = rule.at("event");
        if event.at("target").is("none")
            && !event.at("ops").arr().is_empty()
            && keys_within(event, &["target", "influenceCost", "ops"])
            && event.at("ops").arr().iter().all(|op| op.at("op").is("gainInfluence") || op.at("op").is("powerBonus"))
        {
            let ops = event.at("ops").arr();
            let event_cost = entry.at("eventCost");
            if !event_cost.has() || event_cost.num() > available {
                return None;
            }
            if self.agent.influence_investment(&rule) && self.own.at("influenceRating").num() < self.agent.settings.ranking.income_goal {
                return None;
            }
            let temporary = ops.iter().all(|op| op.at("op").is("powerBonus"));
            let victory = self.view.at("manifest").at("victoryPower").num();
            if temporary
                && !ops
                    .iter()
                    .any(|op| op.at("op").is("powerBonus") && self.own.at("power").num() + op.at("amount").num() >= victory)
            {
                return Some(0.0);
            }
            return Some(js::max(0.0, self.agent.reward(event.at("ops")) * 2.0 - self.spending_cost(event_cost.num(), true) - 8.0));
        }
        None
    }

    // ts: rank's `filteringScore`
    pub(crate) fn filtering_score(&self, q: &Value) -> Value {
        if q.at("unsafeDraw").truthy()
            || q.at("influenceCost").num() > self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num()
            || !q.at("knowledge").truthy()
        {
            return n(-1000.0);
        }
        let pairs = super::helpers::draw_pair_probabilities(q.at("knowledge"));
        if pairs.arr().is_empty() {
            return n(-100.0);
        }
        let cards = q.at("cards").arr();
        let baseline_entries = q.at("baseline").arr();
        let rotation_refs: Vec<String> = q.at("rotationRefs").arr().iter().map(|r| r.s().to_owned()).collect();
        let available_value = q.at("availableInfluence");
        let available = available_value.has().then(|| available_value.num());
        let before: HashMap<&str, Option<f64>> =
            baseline_entries.iter().map(|e| (e.at("card").at("viewRef").s(), self.filtering_utility(e, &[], None))).collect();
        let values: HashMap<&str, Option<f64>> =
            cards.iter().map(|e| (e.at("card").at("viewRef").s(), self.filtering_utility(e, &rotation_refs, available))).collect();
        let held_refs: Vec<&str> = q.at("heldRefs").arr().iter().map(|r| r.s()).collect();
        let protected: HashSet<&str> = held_refs
            .iter()
            .copied()
            .filter(|&r| lookup(&before, r).is_none() || lookup(&values, r).is_none())
            .collect();
        let held_len = held_refs.len() as f64;
        let incoming = held_len + q.at("draw").num();
        let capacity = incoming - js::min(q.at("bottom").num(), incoming) - protected.len() as f64;
        if capacity < 0.0 {
            return n(-100.0);
        }
        let held: Vec<&Value> = cards
            .iter()
            .filter(|e| {
                let r = e.at("card").at("viewRef").s();
                held_refs.contains(&r) && !protected.contains(r)
            })
            .collect();
        let mut pool: HashMap<&str, &Value> = HashMap::new();
        for e in cards {
            let card = e.at("card");
            if held_refs.contains(&card.at("viewRef").s()) {
                continue;
            }
            if let Some(id) = card.at("definitionId").as_str() {
                pool.insert(id, e);
            }
        }
        let kept_baseline: Vec<&Value> = baseline_entries.iter().filter(|e| !protected.contains(e.at("card").at("viewRef").s())).collect();
        let baseline = total_value(&kept_baseline, baseline_entries.len() as f64, &before);
        let mut expected = 0.0;
        for pair in pairs.arr() {
            let (Some(a), Some(b)) = (pool.get(pair.at("first").s()).copied(), pool.get(pair.at("second").s()).copied()) else {
                return n(-100.0);
            };
            let group: Vec<&Value> = held.iter().copied().chain([a, b]).collect();
            expected += pair.at("probability").num() * total_value(&group, capacity, &values);
        }
        let source_ref = q.at("sourceRef").s();
        let rotation_total = rotation_refs
            .iter()
            .filter(|r| r.as_str() != source_ref)
            .fold(0.0, |sum, r| sum + self.rotation_opportunity(r, None));
        n(expected - baseline + self.opportunity_value(q.at("power"), q.at("rating")) - self.spending_cost(q.at("influenceCost").num(), true)
            - rotation_total
            - 8.0)
    }
}
