//! heuristic-agent.ts lines 730-785: rank's closures.
use super::helpers;
use super::js::{self, Js, n};
use super::Ctx;
use serde_json::{Value, json};
use std::collections::HashMap;

impl<'a> Ctx<'a> {
    // ts: rank's `councilVoteValue`
    pub(crate) fn council_vote_value(&self, q: &Value) -> f64 {
        let responses = q.at("responses");
        let recipient = self.view.at("recipient");
        if responses.truthy() {
            if responses.at("options").arr().is_empty() {
                return -100.0;
            }
            let values: Vec<f64> = responses.at("options").arr().iter().map(|o| self.council_vote_value(o.at("quote"))).collect();
            return if responses.at("chooserSeat") == recipient { js::max_of(values) } else { js::min_of(values) };
        }
        let mut value = self.opportunity_value(q.at("power"), q.at("rating"));
        let victory = self.view.at("manifest").at("victoryPower").num();
        let conflicts = self.view.at("conflicts").arr();
        for m in q.at("margins").arr() {
            let Some(c) = conflicts.iter().find(|c| c.at("id") == m.at("conflictId")) else { continue };
            let ours = c.at("initiatorSeat") == recipient;
            let rival = self.rivals.iter().find(|f| f.at("seatId") == c.at("initiatorSeat"));
            let rival_weak = rival.is_none_or(|f| f.at("power").num() < victory - self.agent.settings.ranking.rival_threat_margin);
            if !ours && rival_weak {
                continue;
            }
            let (before, after) = (m.at("before").num(), m.at("after").num());
            let sign = if ours { 1.0 } else { -1.0 };
            for threshold in self.reward_margins(c) {
                let crossing = if before < threshold && after >= threshold {
                    1.0
                } else if before >= threshold && after < threshold {
                    -1.0
                } else {
                    0.0
                };
                value += crossing * sign * self.margin_reward(c, threshold);
            }
        }
        value
    }

    // ts: rank's `councilVoteLoss`
    pub(crate) fn council_vote_loss(&self, votes: &Value) -> f64 {
        let losses = votes.arr().iter().flat_map(|v| {
            v.at("scenarios").arr().iter().map(|c| {
                let before = js::max_of(c.at("before").arr().iter().map(|q| self.council_vote_value(q)));
                let after = js::max_of(c.at("after").arr().iter().map(|q| self.council_vote_value(q)));
                before - after
            })
        });
        js::max_of(std::iter::once(0.0).chain(losses))
    }

    // ts: rank's `boardOpportunityValue`
    pub(crate) fn board_opportunity_value(&self, q: &Value, defense_reserve_lost: bool) -> f64 {
        let recipient = self.view.at("recipient");
        let conflicts = self.view.at("conflicts").arr();
        let mut value = self.threat_delta_value(q.at("threats")).num();
        let mut lost = 0.0;
        for c in q.at("conflicts").arr() {
            let Some(conflict) = conflicts.iter().find(|f| f.at("id") == c.at("conflictId")) else { continue };
            let capacities = c.at("capacities").arr();
            let Some(ours) = capacities.iter().find(|f| f.at("seatId") == recipient) else { continue };
            let Some(initiator) = capacities.iter().find(|f| f.at("seatId") == conflict.at("initiatorSeat")) else { continue };
            let own_conflict = conflict.at("initiatorSeat") == recipient;
            // Sum of `field` over the capacities of the seats other than the recipient.
            let others = |field: &str| capacities.iter().filter(|f| f.at("seatId") != recipient).fold(0.0, |acc, f| acc + f.at(field).num());
            let before_delta = if own_conflict {
                ours.at("supportBefore").num() - others("opposeBefore")
            } else {
                initiator.at("supportBefore").num() - ours.at("opposeBefore").num()
            };
            let after_delta = if own_conflict {
                ours.at("supportAfter").num() - others("opposeAfter")
            } else {
                initiator.at("supportAfter").num() - ours.at("opposeAfter").num()
            };
            let before = c.at("beforeMargin").num() + before_delta;
            let after = c.at("afterMargin").num() + after_delta;
            for threshold in self.reward_margins(conflict) {
                let crossed = if own_conflict { before >= threshold && after < threshold } else { before < threshold && after >= threshold };
                if crossed {
                    lost = js::max(lost, self.margin_reward(conflict, threshold));
                }
            }
        }
        value -= js::max(lost, if defense_reserve_lost { 100.0 } else { 0.0 });
        for loss in q.at("losses").arr() {
            let card = self.card(loss.at("ref").s());
            let worth = card.map_or(0.0, |card| self.agent.value(card));
            let neutralized = if loss.at("neutralized").truthy() { 25.0 + worth * 4.0 } else { 0.0 };
            let removed = if loss.at("removed").truthy() { worth * 5.0 } else { 0.0 };
            value -= loss.at("damage").num() * 5.0 + neutralized + removed;
        }
        value
    }

    // ts: rank's `coordinatedFireScore`
    pub(crate) fn coordinated_fire_score(&self, q: &Value, plan: &Value) -> f64 {
        let responses = q.at("responses");
        let recipient = self.view.at("recipient");
        if responses.truthy() {
            if responses.at("options").arr().is_empty() {
                return -100.0;
            }
            let values: Vec<f64> = responses.at("options").arr().iter().map(|o| self.coordinated_fire_score(o.at("quote"), plan)).collect();
            return if responses.at("chooserSeat") == recipient { js::max_of(values) } else { js::min_of(values) };
        }
        // Attackers commit to this conflict; its native margin already includes
        // their contribution. Preserve readiness costs for other conflicts.
        let selection = plan.at("selectionRefs").arr();
        let rotations = q.at("rotationRefs").arr().iter().fold(0.0, |acc, r| {
            let committed = if selection.iter().any(|s| s == r) && plan.at("conflictId").has() { Some(plan.at("conflictId").s()) } else { None };
            acc + self.rotation_opportunity(r.s(), committed)
        });
        let mut value = self.opportunity_value(q.at("power"), q.at("rating")) - self.spending_cost(q.at("influenceCost").num(), true) - rotations - 8.0;
        for loss in q.at("losses").arr() {
            let card = self.card(loss.at("ref").s());
            let worth = card.map_or(0.0, |card| self.agent.value(card));
            let sign = if loss.at("seatId") == recipient { -1.0 } else { 1.0 };
            let neutralized = if loss.at("neutralized").truthy() { 35.0 + worth * 4.0 } else { 0.0 };
            let removed = if loss.at("removed").truthy() { worth * 5.0 } else { 0.0 };
            value += sign * (loss.at("damage").num() * 3.0 + neutralized + removed);
        }
        // Damage is measured above. Also value native changes to already
        // committed conflict margins, while preserving lost reserve options.
        let impact = q.at("impact");
        if impact.truthy() {
            value += self.board_opportunity_value(&js::spread(impact, &json!({"losses": []})), false);
            let victory = self.view.at("manifest").at("victoryPower").num();
            let conflicts = self.view.at("conflicts").arr();
            for m in impact.at("conflicts").arr() {
                let Some(c) = conflicts.iter().find(|c| c.at("id") == m.at("conflictId")) else { continue };
                let ours = c.at("initiatorSeat") == recipient;
                let rival = self.rivals.iter().find(|f| f.at("seatId") == c.at("initiatorSeat"));
                let rival_weak = rival.is_none_or(|f| f.at("power").num() < victory - self.agent.settings.ranking.rival_threat_margin);
                if !ours && rival_weak {
                    continue;
                }
                let (before, after) = (m.at("beforeMargin").num(), m.at("afterMargin").num());
                for threshold in self.reward_margins(c) {
                    if (ours && before < threshold && after >= threshold) || (!ours && before >= threshold && after < threshold) {
                        value += self.margin_reward(c, threshold);
                    }
                }
            }
        }
        value
    }

    // ts: rank's `economyProtectionScore`
    pub(crate) fn economy_protection_score(&self, q: &Value) -> Value {
        let own = self.own;
        if q.at("influenceCost").num() > own.at("availableInfluence").num() + own.at("temporaryInfluence").num() {
            return n(-1000.0);
        }
        let mut value = self.opportunity_value(q.at("power"), q.at("rating")) + self.board_opportunity_value(q, q.at("defenseReserveLost").truthy());
        if q.at("kind").is("construction") {
            let benefit = |r: &Value, future: bool| -> f64 {
                let (before, after) = (r.at("beforePrice").num(), r.at("afterPrice").num());
                if before.is_nan() || after.is_nan() || before <= after {
                    return 0.0;
                }
                if future && after > own.at("influenceRating").num() {
                    return 0.0;
                }
                let price = if future {
                    0.0
                } else {
                    let cost = r.at("afterCost");
                    if !cost.has() {
                        return 0.0;
                    }
                    cost.num()
                };
                let future_cut = if future { after * 3.0 } else { 0.0 };
                let useful = js::max(0.0, js::fsum(&self.fleet_factors(r.at("card"), price, None)) - future_cut);
                if useful == 0.0 || useful.is_nan() {
                    return 0.0;
                }
                let immediate = js::min(useful, (before - after) * 8.0);
                let bonus = if future || r.at("beforeCost").has() { 0.0 } else { js::min(35.0, useful * 0.4) };
                immediate + bonus
            };
            let recruits = q.at("recruits").arr();
            let held: Vec<&Value> = recruits.iter().filter(|r| !r.at("future").truthy()).collect();
            let immediate = js::max_of(std::iter::once(0.0).chain(held.iter().copied().map(|r| benefit(r, false))));
            let reserved = js::max_of(std::iter::once(0.0).chain(held.iter().copied().map(|r| benefit(r, true) * 0.5)));
            let mut pool: HashMap<String, f64> = HashMap::new();
            for r in recruits.iter().filter(|r| r.at("future").truthy()) {
                pool.insert(r.at("card").at("definitionId").s().to_owned(), benefit(r, true));
            }
            let pool_of = |id: &str| pool.get(id).copied().unwrap_or(0.0);
            let knowledge = q.at("knowledge");
            let mut expected = 0.0;
            if knowledge.at("compositionExact").truthy() {
                let pairs = helpers::draw_pair_probabilities(knowledge);
                if pairs.truthy() {
                    for p in pairs.arr() {
                        expected += p.at("probability").num() * js::max(pool_of(p.at("first").s()), pool_of(p.at("second").s())) * 0.5;
                    }
                } else if knowledge.at("totalCards").num() == 1.0 {
                    let total = knowledge.at("remaining").arr().iter().fold(0.0, |acc, c| acc + c.at("count").num() * pool_of(c.at("definitionId").s()));
                    expected = total * 0.5;
                }
            }
            value += js::max_of([immediate, reserved, expected]);
        }
        let rotations = q
            .at("rotationRefs")
            .arr()
            .iter()
            .filter(|r| *r != q.at("sourceRef"))
            .fold(0.0, |acc, r| acc + self.rotation_opportunity(r.s(), None));
        let kind_cost = if q.at("recurring").truthy() {
            8.0
        } else if q.at("kind").is("construction") {
            1.0
        } else {
            3.0
        };
        n(value - self.spending_cost(q.at("influenceCost").num(), true) - rotations - kind_cost)
    }
}
