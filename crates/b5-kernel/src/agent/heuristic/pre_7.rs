//! heuristic-agent.ts lines 648-729: rank's closures.
use super::index;
use super::js::{self, Js, n};
use super::Ctx;
use serde_json::{Value, json};
use std::collections::HashSet;

/// The bounded search of `nextConflictScore` over variant subsets (`walk` in TypeScript).
struct Walk<'v> {
    variants: &'v [(&'v str, u32, f64, f64)],
    rating: f64,
    stop: f64,
    visited: u32,
    best: [f64; 4],
}

impl<'v> Walk<'v> {
    fn visit(&mut self, from: usize, mask: u32, cards: &mut Vec<&'v str>, cost: f64, value: f64) {
        self.visited = self.visited.saturating_add(1);
        if self.visited > 4096 {
            return;
        }
        let count = cards.len();
        if let Some(slot) = self.best.get_mut(count) {
            *slot = js::max(*slot, value);
        }
        if (count as f64) >= self.stop {
            return;
        }
        for at in from..self.variants.len() {
            let Some(&(card, vmask, vcost, vvalue)) = self.variants.get(at) else { continue };
            if (vmask & mask) != 0 || cards.contains(&card) || cost + vcost > self.rating {
                continue;
            }
            cards.push(card);
            self.visit(at + 1, mask | vmask, cards, cost + vcost, value + vvalue);
            cards.pop();
        }
    }
}

impl<'a> Ctx<'a> {
    // ts: rank's `aftermathDevelopmentScore`
    pub(crate) fn aftermath_development_score(&self, q: &Value) -> Value {
        let recipient = self.view.at("recipient");
        let own_influence = self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num();
        let target = match self.card(q.at("targetRef").s()) {
            Some(target) if !target.at("hidden").truthy() => target,
            _ => return n(-1000.0),
        };
        if q.at("recipientSeat") != recipient || q.at("influenceCost").num() > own_influence {
            return n(-1000.0);
        }
        let mine_delta = q.at("outcome").at("abilities").arr().iter().find(|f| f.at("seatId") == recipient);
        let mut benefit = mine_delta.map_or(0.0, |d| d.at("after").num() - d.at("before").num()) * 8.0;
        for f in q.at("outcome").at("power").arr() {
            let delta = f.at("after").num() - f.at("before").num();
            let ours = f.at("seatId") == recipient;
            benefit += delta * (if ours { 24.0 } else { -30.0 });
            if ours && !f.at("blockedBefore").truthy() && f.at("blockedAfter").truthy() {
                benefit -= 400.0;
            }
        }
        let promotion_before = q.at("promotionBefore");
        let promotion_after = q.at("promotionAfter");
        if q.at("promoted").truthy() {
            benefit += 35.0 + js::min(12.0, promotion_before.or(0.0)) * 3.0
                - js::max(0.0, self.own.at("innerCircle").num() - 3.0) * 8.0;
        } else if promotion_before.has()
            && promotion_after.has()
            && promotion_after.num() <= self.own.at("influenceRating").num()
            && (self.own.at("innerCircle").num() < 3.0
                || (self.species_ambassador(target)
                    && self.deck_entries.iter().any(|e| {
                        e.at("effect").at("agenda").at("safetyInNumbers").truthy()
                            || e.at("effect").at("agenda").at("speciesInnerCircleAllowance").truthy()
                    })))
            && self.agent.value(target) > 0.0
        {
            benefit += js::max(0.0, promotion_before.num() - promotion_after.num()) * 7.0 - 10.0;
        }
        n(benefit - self.spending_cost(q.at("influenceCost").num(), true) - 8.0)
    }

    // ts: rank's `threatDeltaValue`
    pub(crate) fn threat_delta_value(&self, threats: &Value) -> Value {
        let recipient = self.view.at("recipient");
        let mut attacks: Vec<(&Value, f64)> = threats
            .arr()
            .iter()
            .map(|v| {
                let card_value = self.card(v.at("targetRef").s()).map_or(0.0, |card| self.agent.value(card));
                let value = (v.at("damageBefore").num() - v.at("damageAfter").num()) * 4.0
                    + (v.at("neutralizationBefore").num() - v.at("neutralizationAfter").num())
                        * (35.0 + js::min(40.0, card_value * 3.0));
                (v, value * (if v.at("seatId") == recipient { 1.0 } else { -1.0 }))
            })
            .collect();
        js::sort_by(&mut attacks, |a, b| js::ord(b.1.abs() - a.1.abs()));
        let mut value = 0.0;
        let mut attackers: HashSet<&str> = HashSet::new();
        let mut victims: HashSet<&str> = HashSet::new();
        for (v, attack) in &attacks {
            let attacker = v.at("attackerRef").s();
            let victim = v.at("targetRef").s();
            if !attackers.contains(attacker) && !victims.contains(victim) {
                value += *attack * 0.65;
                attackers.insert(attacker);
                victims.insert(victim);
            }
        }
        n(value)
    }

    // ts: rank's `controlScore`
    pub(crate) fn control_score(&self, q: &Value) -> Value {
        let recipient = self.view.at("recipient");
        let own_influence = self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num();
        if q.at("influenceCost").num() > own_influence {
            return n(-1000.0);
        }
        let ready = q.at("kind").is("ready");
        let empty = json!([]);
        let plans = q.at("incomePlans");
        let mut benefit = if ready {
            self.opportunity_value(q.at("outcome").at("power"), &empty)
                + if plans.truthy() {
                    self.opportunity_plans_value(plans.at("after")) - self.opportunity_plans_value(plans.at("before"))
                } else {
                    0.0
                }
        } else {
            0.0
        };
        let powers: &[Value] = if ready { &[] } else { q.at("outcome").at("power").arr() };
        for p in powers {
            let delta = p.at("after").num() - p.at("before").num();
            let ours = p.at("seatId") == recipient;
            benefit += delta * (if ours { 32.0 } else { -28.0 });
            if ours && !p.at("blockedBefore").truthy() && p.at("blockedAfter").truthy() {
                benefit -= 500.0;
            }
        }
        let mut potential_gain = 0.0;
        let mut potential_loss = 0.0;
        for c in q.at("conflicts").arr() {
            if plans.truthy()
                && plans
                    .at("before")
                    .arr()
                    .iter()
                    .chain(plans.at("after").arr())
                    .any(|p| p.at("id") == c.at("conflictId"))
            {
                continue;
            }
            let conflict = self.view.at("conflicts").arr().iter().find(|f| f.at("id") == c.at("conflictId"));
            let ours = c.at("capacities").arr().iter().find(|f| f.at("seatId") == recipient);
            let (Some(conflict), Some(ours)) = (conflict, ours) else { continue };
            let ours_initiates = conflict.at("initiatorSeat") == recipient;
            let victory = self.view.at("manifest").at("victoryPower").num();
            if !ours_initiates
                && !self
                    .rivals
                    .iter()
                    .any(|f| f.at("seatId") == conflict.at("initiatorSeat") && f.at("power").num() >= victory - self.agent.settings.ranking.rival_threat_margin)
            {
                continue;
            }
            let Some(initiator) = c.at("capacities").arr().iter().find(|f| f.at("seatId") == conflict.at("initiatorSeat")) else {
                continue;
            };
            let sign = if ours_initiates { 1.0 } else { -1.0 };
            let delta = |before: f64, after: f64| -> f64 {
                self.reward_margins(conflict).into_iter().fold(0.0, |acc, threshold| {
                    let crossed = if before < threshold && after >= threshold {
                        1.0
                    } else if before >= threshold && after < threshold {
                        -1.0
                    } else {
                        0.0
                    };
                    acc + crossed * self.margin_reward(conflict, threshold) * sign
                })
            };
            let others_oppose = |key: &str| -> f64 {
                c.at("capacities")
                    .arr()
                    .iter()
                    .filter(|f| f.at("seatId") != recipient)
                    .fold(0.0, |acc, f| acc + f.at(key).num())
            };
            let before_margin = c.at("beforeMargin").num();
            let after_margin = c.at("afterMargin").num();
            let committed = delta(before_margin, after_margin);
            benefit += committed;
            let before = if ours_initiates {
                before_margin + ours.at("supportBefore").num() - others_oppose("opposeBefore")
            } else {
                before_margin + initiator.at("supportBefore").num() - ours.at("opposeBefore").num()
            };
            let after = if ours_initiates {
                after_margin + ours.at("supportAfter").num() - others_oppose("opposeAfter")
            } else {
                after_margin + initiator.at("supportAfter").num() - ours.at("opposeAfter").num()
            };
            let extra = delta(before, after) - committed;
            potential_gain = js::max(potential_gain, extra);
            potential_loss = js::min(potential_loss, extra);
        }
        // A ready character cannot supply its possible contribution to every conflict.
        benefit += potential_gain + potential_loss;
        benefit += self.threat_delta_value(q.at("threats")).num();
        let mut recruitment_gain = 0.0;
        let mut recruitment_loss = 0.0;
        for r in q.at("recruits").arr() {
            let Some(card) = self.card(r.at("cardRef").s()) else { continue };
            let card_value = self.agent.value(card);
            if card_value <= 0.0
                || (ready
                    && self.own.at("influenceRating").num() < self.agent.settings.ranking.income_goal
                    && self.agent.influence_investment(&self.agent.behavior(card)))
            {
                continue;
            }
            let has_after = r.at("afterCost").has();
            let has_before = r.at("beforeCost").has();
            let value = if !has_after && has_before {
                -js::min(35.0, card_value * 4.0)
            } else if has_after && !has_before {
                js::min(35.0, card_value * 4.0)
            } else if has_after && has_before {
                (r.at("beforeCost").num() - r.at("afterCost").num()) * 5.0
            } else {
                0.0
            };
            recruitment_gain = js::max(recruitment_gain, value);
            recruitment_loss = js::min(recruitment_loss, value);
        }
        benefit += recruitment_gain + recruitment_loss;
        for loss in q.at("losses").arr() {
            let value = self.card(loss.at("ref").s()).map_or(0.0, |card| self.agent.value(card));
            let neutralized = if loss.at("neutralized").truthy() { 25.0 + value * 4.0 } else { 0.0 };
            let removed = if loss.at("removed").truthy() { value * 5.0 } else { 0.0 };
            benefit -= loss.at("damage").num() * 5.0 + neutralized + removed;
        }
        if q.at("recurring").truthy() {
            benefit *= 0.65;
        }
        let chaos = self.mine.iter().fold(0.0, |acc, c| acc + c.at("chaos").or(0.0));
        let chaos_cost = q.at("chaosCost").num();
        let rotations = q
            .at("rotationRefs")
            .arr()
            .iter()
            .fold(0.0, |acc, r| acc + self.rotation_opportunity(r.s(), None));
        let kind_cost = if q.at("kind").is("chaos") {
            0.0
        } else if q.at("kind").is("pain") && self.action_source_is_hand(q.at("sourceRef").s()) {
            16.0
        } else {
            8.0
        };
        n(benefit
            - self.spending_cost(q.at("influenceCost").num(), true)
            - rotations
            - chaos_cost * (if chaos - chaos_cost < 2.0 { 14.0 } else { 7.0 })
            - kind_cost)
    }

    // ts: rank's `actionSourceIsHand`
    pub(crate) fn action_source_is_hand(&self, r#ref: &str) -> bool {
        self.view.at("hand").arr().iter().any(|c| c.at("viewRef").is(r#ref))
    }

    // ts: rank's `nextConflictScore`
    pub(crate) fn next_conflict_score(&self, q: &Value) -> f64 {
        let recipient = self.view.at("recipient");
        let responses = q.at("responses");
        if responses.truthy() {
            let options = responses.at("options").arr();
            if options.is_empty() {
                return -100.0;
            }
            let values: Vec<f64> = options.iter().map(|o| self.next_conflict_score(o.at("quote"))).collect();
            return if responses.at("chooserSeat") == recipient { js::max_of(values) } else { js::min_of(values) };
        }
        let own_influence = self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num();
        let mut immediate = self.opportunity_value(q.at("power"), q.at("rating"));
        for loss in q.at("losses").arr() {
            let card_value = self.card(loss.at("ref").s()).map_or(0.0, |card| self.agent.value(card));
            immediate -= loss.at("damage").num() * 5.0
                + (if loss.at("neutralized").truthy() { 25.0 + card_value * 4.0 } else { 0.0 })
                + (if loss.at("removed").truthy() { card_value * 5.0 } else { 0.0 });
        }
        let influence_cost = q.at("influenceCost").num();
        if influence_cost > own_influence {
            return -1000.0;
        }
        let baseline_slots = q.at("baselineSlots").num();
        if q.at("blocked").truthy() || !q.at("additionalSlot").truthy() || baseline_slots > 2.0 {
            return immediate - self.spending_cost(influence_cost, true) - 8.0;
        }
        let mut refs: Vec<&str> = Vec::new();
        for c in q.at("candidates").arr() {
            for p in c.at("participants").arr() {
                let r = p.at("ref").s();
                if !refs.contains(&r) {
                    refs.push(r);
                }
            }
        }
        refs.truncate(24);
        let bit = |at: usize| u32::try_from(at).ok().and_then(|at| 1u32.checked_shl(at)).unwrap_or(0);
        let strength = |ps: &[&Value]| ps.iter().fold(0.0, |acc, p| acc + p.at("strength").num());
        // (card, participant mask over `refs`, influence cost, value)
        let mut variants: Vec<(&str, u32, f64, f64)> = Vec::new();
        for c in q.at("candidates").arr() {
            let Some(card) = self.card(c.at("cardRef").s()) else { continue };
            let behavior = self.agent.behavior(card);
            let rule = behavior.at("conflict");
            if !rule.truthy() {
                continue;
            }
            let value = self.agent.conflict_reward(rule) * 6.0 - self.spending_cost(c.at("influenceCost").num(), true) - 8.0;
            if value <= 0.0 {
                continue;
            }
            let people: Vec<&Value> = c
                .at("participants")
                .arr()
                .iter()
                .filter(|p| refs.contains(&p.at("ref").s()))
                .take(10)
                .collect();
            let threshold = c.at("automaticOpposition").num()
                + c.at("requiredMargin").num()
                + (c.at("rivalOpposition").num() * 0.5).ceil();
            let mut picks: Vec<Vec<&Value>> = people
                .iter()
                .enumerate()
                .flat_map(|(i, &p)| {
                    std::iter::once(vec![p]).chain(people.iter().skip(i + 1).map(move |&other| vec![p, other]))
                })
                .filter(|ps| strength(ps.as_slice()) >= threshold)
                .collect();
            js::sort_by(&mut picks, |a, b| {
                js::ord(a.len() as f64 - b.len() as f64)
                    .then_with(|| js::ord(strength(a.as_slice()) - strength(b.as_slice())))
            });
            picks.truncate(12);
            for ps in picks {
                let mask = ps.iter().fold(0u32, |mask, p| {
                    let at = refs.iter().position(|r| *r == p.at("ref").s()).unwrap_or(usize::MAX);
                    mask | bit(at)
                });
                variants.push((c.at("cardRef").s(), mask, c.at("influenceCost").num(), value));
            }
        }
        // `Math.min(3, baselineSlots + 1)` and `best.slice(0, baselineSlots + 1)`.
        let slots = baseline_slots + 1.0;
        let take = if slots < 0.0 { 4usize.saturating_sub(index(-slots)) } else { index(slots) };
        let mut walk = Walk {
            variants: &variants,
            rating: self.own.at("influenceRating").num(),
            stop: js::min(3.0, slots),
            visited: 0,
            best: [0.0; 4],
        };
        walk.visit(0, 0, &mut Vec::new(), 0.0, 0.0);
        let baseline = js::max_of(walk.best.iter().take(take).copied());
        let with_extra = js::max_of(walk.best.iter().copied());
        immediate + js::max(0.0, with_extra - baseline) * 0.65 - self.spending_cost(influence_cost, true) - 8.0
    }

    // ts: rank's `opportunityValue`
    pub(crate) fn opportunity_value(&self, power: &Value, rating: &Value) -> f64 {
        let rates = &self.agent.settings.ranking;
        let recipient = self.view.at("recipient");
        let victory = self.view.at("manifest").at("victoryPower").num();
        let mut value = 0.0;
        for p in power.arr() {
            let ours = p.at("seatId") == recipient;
            let sign = if ours { 1.0 } else { -1.0 };
            value += sign * (p.at("after").num() - p.at("before").num()) * (if ours { rates.own_power } else { rates.rival_power });
            if p.at("blockedBefore") != p.at("blockedAfter") {
                value += sign * (if p.at("blockedAfter").truthy() { -100.0 } else { 100.0 });
            }
            let winning_before = !p.at("blockedBefore").truthy() && p.at("before").num() >= victory;
            let winning_after = !p.at("blockedAfter").truthy() && p.at("after").num() >= victory;
            if winning_before != winning_after {
                value += sign * (if winning_after { rates.winning } else { -rates.winning });
            }
        }
        for p in rating.arr() {
            let sign = if p.at("seatId") == recipient { 1.0 } else { -1.0 };
            value += sign * (p.at("after").num() - p.at("before").num()) * rates.influence_rating;
        }
        value
    }

    // ts: rank's `opportunityPlansValue`
    pub(crate) fn opportunity_plans_value(&self, plans: &Value) -> f64 {
        #[derive(Clone)]
        struct Choice<'p> {
            gain: f64,
            value: f64,
            plan: &'p Value,
        }
        let recipient = self.view.at("recipient");
        let mut value = 0.0;
        for seat in self.view.at("factions").arr().iter().filter(|f| !f.at("eliminated").truthy()) {
            let seat_id = seat.at("seatId");
            let feasible: Vec<&Value> = plans
                .arr()
                .iter()
                .filter(|p| {
                    p.at("influenceCost").num() <= seat.at("influenceRating").num()
                        && p.at("seatId") == seat_id
                        && (p.at("margin").num() >= p.at("requiredMargin").num()
                            || (p.at("contested").truthy()
                                && p.at("contested").at("margin").num() >= p.at("contested").at("requiredMargin").num()))
                })
                .collect();
            let actor_gain = |p: &Value| -> f64 {
                let power = p.at("power").arr().iter().fold(0.0, |acc, d| {
                    acc + (if d.at("seatId") == seat_id { 1.0 } else { -0.5 }) * (d.at("after").num() - d.at("before").num()) * 32.0
                });
                let rating = p.at("rating").arr().iter().fold(0.0, |acc, d| {
                    acc + (if d.at("seatId") == seat_id { 1.0 } else { -0.5 }) * (d.at("after").num() - d.at("before").num()) * 24.0
                });
                power + rating
            };
            // One best alternative per seat. A visible legal opponent is a conditional
            // contested scenario, never certain Total War income from automatic opposition.
            let mut choices: Vec<Choice<'_>> = feasible
                .iter()
                .map(|&p| {
                    let chance = p.at("contested").at("probability").or(0.0);
                    let base = p.at("margin").num() >= p.at("requiredMargin").num();
                    let contested = (p.at("contested").truthy()
                        && p.at("contested").at("margin").num() >= p.at("contested").at("requiredMargin").num())
                    .then(|| p.at("contested"));
                    let base_gain = if base { actor_gain(p) * (1.0 - chance) } else { 0.0 };
                    let contested_gain = contested.map_or(0.0, |c| actor_gain(c) * chance);
                    let gain = base_gain + contested_gain - p.at("influenceCost").num() * 4.0;
                    let base_value = if base { self.opportunity_value(p.at("power"), p.at("rating")) * (1.0 - chance) } else { 0.0 };
                    let contested_value =
                        contested.map_or(0.0, |c| self.opportunity_value(c.at("power"), c.at("rating")) * chance);
                    let spend = if seat_id == recipient { self.spending_cost(p.at("influenceCost").num(), true) } else { 0.0 };
                    Choice { gain, value: base_value + contested_value - spend, plan: p }
                })
                .filter(|c| c.gain > 0.0)
                .collect();
            js::sort_by(&mut choices, |a, b| {
                js::ord(b.gain - a.gain).then_with(|| js::lc(a.plan.at("id").s(), b.plan.at("id").s()))
            });
            if let Some(best) = choices.first() {
                let factor = if best.plan.at("future").truthy() { 0.8 } else { 1.0 };
                value += best.value * factor;
            }
        }
        value
    }

    // ts: rank's `eventOpportunityScore`
    pub(crate) fn event_opportunity_score(&self, q: &Value) -> f64 {
        let recipient = self.view.at("recipient");
        let responses = q.at("responses");
        if responses.truthy() {
            let options = responses.at("options").arr();
            if options.is_empty() {
                return -100.0;
            }
            let values: Vec<f64> = options.iter().map(|o| self.event_opportunity_score(o.at("quote"))).collect();
            return if responses.at("chooserSeat") == recipient { js::max_of(values) } else { js::min_of(values) };
        }
        let own_influence = self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num();
        let influence_cost = q.at("influenceCost").num();
        if influence_cost > own_influence {
            return -1000.0;
        }
        let before = self.opportunity_plans_value(q.at("before"));
        // (key, weight, value) in first-seen order, as a Map keyed by definition ID.
        let mut alternatives: Vec<(&str, f64, f64)> = Vec::new();
        for c in q.at("cases").arr() {
            let value = self.opportunity_value(c.at("power"), c.at("rating"))
                + self.opportunity_plans_value(c.at("after"))
                - before
                - (c.at("unrestAfter").num() - c.at("unrestBefore").num()) * 3.0;
            let key = if c.at("definitionId").has() { c.at("definitionId").s() } else { "no-entry" };
            let weight = c.at("weight").num();
            match alternatives.iter_mut().find(|entry| entry.0 == key) {
                Some(old) => {
                    if value > old.2 {
                        old.1 = weight;
                        old.2 = value;
                    }
                }
                None => alternatives.push((key, weight, value)),
            }
        }
        let total = alternatives.iter().fold(0.0, |acc, c| acc + c.1);
        if total == 0.0 || total.is_nan() {
            return -100.0;
        }
        let weighted = alternatives.iter().fold(0.0, |acc, c| acc + c.2 * c.1);
        weighted / total - self.spending_cost(influence_cost, true) - 8.0
    }
}
