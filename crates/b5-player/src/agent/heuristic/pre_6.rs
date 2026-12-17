//! heuristic-agent.ts lines 568-647: rank's closures.
use super::Ctx;
use super::helpers::activated_of;
use super::js::{self, Js, n};
use serde_json::{Value, json};

impl<'a> Ctx<'a> {
    // ts: rank's `supportAssetScore`
    pub(crate) fn support_asset_score(&self, quote: &Value) -> Value {
        let development = quote.at("development");
        let target = self.card(quote.at("targetRef").s());
        let source = self.card(development.at("sourceRef").s());
        let total = quote.at("influenceCost").num() + development.at("influenceCost").num();
        let owned = target.filter(|t| !t.at("hidden").truthy() && t.at("controllerSeat") == self.view.at("recipient") && !t.at("neutralized").truthy());
        if owned.is_none() || total > self.own.at("availableInfluence").num() {
            return n(-1000.0);
        }
        let preview = js::spread(development, &json!({"rotatesSource": false, "consumesSource": false, "influenceCost": 0}));
        let tactical = js::max(0.0, self.development_score(&preview).at("score").num());
        let potential = js::max_of(std::iter::once(0.0).chain(development.at("targets").arr().iter().map(|t| {
            let matching = self.deck_entries.iter().fold(0.0, |acc, e| {
                let matches = e.at("effect").at("conflict").at("conflictType") == t.at("ability");
                acc + if matches { e.at("count").num() } else { 0.0 }
            });
            if t.at("amount").num() > 0.0 && matching > 0.0 {
                let base = if quote.at("recurring").truthy() { 20.0 } else { 8.0 };
                base + js::min(8.0, matching) * 2.0 + t.at("amount").num() * 7.0
            } else {
                0.0
            }
        })));
        let source_behavior = self.bh(source);
        let key = activated_of(&source_behavior).at("sustainedBoost").at("exclusiveTargetKey");
        let redundant = if key.truthy() {
            self.mine
                .iter()
                .copied()
                .filter(|c| {
                    let behavior = self.agent.behavior(c);
                    activated_of(&behavior).at("sustainedBoost").at("exclusiveTargetKey") == key
                })
                .count() as f64
                * 35.0
        } else {
            0.0
        };
        let rotation = if quote.at("rotationRef").truthy() { self.rotation_opportunity(quote.at("rotationRef").s(), None) } else { 0.0 };
        n(js::max(tactical, potential) - redundant - self.spending_cost(total, true) - rotation - 13.0)
    }

    // ts: rank's `weaponSuppressionScore`
    pub(crate) fn weapon_suppression_score(&self, quote: &Value) -> Value {
        let view = self.view;
        let found = view.at("conflicts").arr().iter().find(|c| c.at("id") == quote.at("conflictId"));
        let Some(conflict) = found.filter(|c| c.at("currentStrength").truthy()) else {
            return n(-1000.0);
        };
        if quote.at("influenceCost").num() > self.own.at("availableInfluence").num() {
            return n(-1000.0);
        }
        let own_conflict = conflict.at("initiatorSeat") == view.at("recipient");
        let rival = self.rivals.iter().copied().find(|f| f.at("seatId") == conflict.at("initiatorSeat"));
        let victory = view.at("manifest").at("victoryPower").num();
        let before = quote.at("beforeMargin").num();
        let after = quote.at("afterMargin").num();
        let mut reward = 0.0;
        for threshold in self.reward_margins(conflict) {
            let gained = (own_conflict && before < threshold && after >= threshold)
                || (!own_conflict && rival.is_some_and(|r| r.at("power").num() >= victory - self.agent.settings.ranking.rival_threat_margin) && before >= threshold && after < threshold);
            if gained {
                reward = js::max(reward, self.margin_reward(conflict, threshold));
            }
        }
        let rotation = if quote.at("rotationRef").truthy() { self.rotation_opportunity(quote.at("rotationRef").s(), None) } else { 0.0 };
        n(reward + quote.at("ownDamageAvoided").num() * 14.0 - quote.at("enemyDamageAvoided").num() * 14.0
            + quote.at("ownNeutralizationsAvoided").num() * 100.0
            - quote.at("enemyNeutralizationsAvoided").num() * 100.0
            + js::max(0.0, quote.at("enemyLoss").num()) * 2.0
            - js::max(0.0, quote.at("ownLoss").num()) * 6.0
            - self.spending_cost(quote.at("influenceCost").num(), true)
            - rotation
            - 8.0)
    }

    // ts: rank's `retrievalScore`
    pub(crate) fn retrieval_score(&self, q: &Value) -> Value {
        let target_behavior = self.bh(self.card(q.at("targetRef").s()));
        if self.own.at("influenceRating").num() < self.agent.settings.ranking.income_goal && self.agent.influence_investment(&target_behavior)
            || !q.at("requirementsMet").truthy()
            || !q.at("recruitCost").has()
            || q.at("influenceCost").num() + q.at("recruitCost").num() > self.own.at("availableInfluence").num()
        {
            return n(-100.0);
        }
        let printed = q.at("abilities").obj().map_or(0.0, |abilities| abilities.values().fold(0.0, |acc, v| acc + v.or(0.0)));
        let thin_characters = self
            .mine
            .iter()
            .copied()
            .filter(|c| c.at("primaryType").is("character") && !c.at("neutralized").truthy())
            .count()
            < 3;
        let scarcity = if thin_characters { 35.0 } else { 0.0 };
        let held = if q.at("heldAlternative").truthy() { 70.0 } else { 0.0 };
        n(js::min(80.0, printed * 4.0) + scarcity
            - self.spending_cost(q.at("influenceCost").num() + q.at("recruitCost").num(), true)
            - 18.0
            - held)
    }

    // ts: rank's `protectionScore`
    pub(crate) fn protection_score(&self, quotes: &Value) -> Value {
        let recipient = self.view.at("recipient");
        let ambassador = self.own.at("ambassadorViewRef");
        let mut scored: Vec<(f64, &Value, Value)> = quotes
            .arr()
            .iter()
            .map(|q| {
                let pair = match (self.card(q.at("hostRef").s()), self.card(q.at("protectedRef").s())) {
                    (Some(host), Some(target))
                        if !host.at("hidden").truthy()
                            && !target.at("hidden").truthy()
                            && !host.at("rotated").truthy()
                            && !host.at("neutralized").truthy()
                            && host.at("controllerSeat") == recipient
                            && target.at("controllerSeat") == recipient
                            && host.at("viewRef") != target.at("viewRef") =>
                    {
                        Some((host, target))
                    }
                    _ => None,
                };
                let safe = pair.is_some();
                let threats = q.at("threats").num();
                let protected_threat = if safe && threats > 0.0 {
                    let ambassador_bonus = if pair.is_some_and(|(_, target)| target.at("viewRef") == ambassador) { 20.0 } else { 0.0 };
                    65.0 + js::min(3.0, threats) * 8.0 + ambassador_bonus
                } else {
                    0.0
                };
                let guardian_capacity = if safe {
                    js::min(18.0, js::max(-30.0, (q.at("hostCapacity").num() - q.at("protectedCapacity").num()) * 3.0))
                } else {
                    0.0
                };
                let guardian_opportunity = match pair {
                    Some((host, target)) => -js::max(0.0, self.agent.value(host) - self.agent.value(target)) * 3.0,
                    None => 0.0,
                };
                let rotation = if q.at("rotationRef").truthy() { -self.rotation_opportunity(q.at("rotationRef").s(), None) } else { 0.0 };
                let factors = js::factors(&[
                    ("protectedThreat", protected_threat),
                    ("guardianCapacity", guardian_capacity),
                    ("guardianOpportunity", guardian_opportunity),
                    ("rotationOpportunity", rotation),
                    ("influenceOpportunity", -self.spending_cost(q.at("influenceCost").num(), true)),
                    ("cardOpportunity", -8.0),
                    ("actionCost", -5.0),
                ]);
                let score = if safe && q.at("hostCapacity").num() > 0.0 { js::fsum(&factors) } else { -1000.0 };
                (score, q, factors)
            })
            .collect();
        js::sort_by(&mut scored, |a, b| js::ord(b.0 - a.0));
        scored.into_iter().next().map_or(Value::Null, |(score, quote, factors)| {
            json!({"quote": quote.clone(), "score": n(score), "factors": factors})
        })
    }

    // ts: rank's `psiInspectionValue`
    pub(crate) fn psi_inspection_value(&self, target_seat: Option<&str>, price: f64) -> f64 {
        let view = self.view;
        let capacity = self
            .ready
            .iter()
            .copied()
            .filter(|c| c.at("primaryType").is("character"))
            .fold(0.0, |acc, c| acc + self.agent.ability(c, "psi"));
        let defense = js::max_of(std::iter::once(0.0).chain(self.rivals.iter().map(|r| {
            view.at("cards")
                .arr()
                .iter()
                .filter(|c| {
                    !c.at("hidden").truthy()
                        && c.at("controllerSeat") == r.at("seatId")
                        && !c.at("rotated").truthy()
                        && !c.at("neutralized").truthy()
                        && c.at("primaryType").is("character")
                        && ["support", "innerCircle"].contains(&c.at("zone").s())
                })
                .fold(0.0, |acc, c| acc + self.agent.ability(c, "psi"))
        })));
        // JS: `targetSeat ?` is falsy for the empty string.
        let seat = target_seat.filter(|s| !s.is_empty());
        let target = seat.and_then(|s| self.rivals.iter().copied().find(|r| r.at("seatId").is(s)));
        let available = match seat {
            Some(s) => view.at("deckCounts").at(s).or(0.0),
            None => js::max_of(std::iter::once(0.0).chain(self.rivals.iter().map(|r| view.at("deckCounts").at(r.at("seatId").s()).or(0.0)))),
        };
        let victory = view.at("manifest").at("victoryPower").num();
        if capacity >= defense + 2.0 && available >= 2.0 {
            let bonus = if target.is_some_and(|t| t.at("power").num() >= victory - self.agent.settings.ranking.rival_threat_margin) { 10.0 } else { 0.0 };
            35.0 + js::min(12.0, capacity - defense) + bonus - self.spending_cost(price, true)
        } else {
            -20.0
        }
    }

    // ts: rank's `cancelValue`
    pub(crate) fn cancel_value(&self, id: &str) -> Value {
        let view = self.view;
        let Some(conflict) = view.at("conflicts").arr().iter().find(|c| c.at("id").is(id)) else {
            return n(-20.0);
        };
        let current = conflict.at("currentStrength");
        if conflict.at("faceDown").truthy()
            || conflict.at("initiatorSeat") == view.at("recipient")
            || !current.truthy()
            || current.at("support").num() < current.at("opposition").num() + current.at("requiredMargin").num()
        {
            return n(-20.0);
        }
        let victory = view.at("manifest").at("victoryPower").num();
        let rival = self.rivals.iter().copied().find(|r| r.at("seatId") == conflict.at("initiatorSeat"));
        let base = if rival.is_some_and(|r| r.at("power").num() >= victory - 3.0) { 160.0 } else { 55.0 };
        let globals = view.at("globals");
        let vorlon = if !globals.at("shadowWar").truthy() && globals.at("vorlonInfluence").num() >= 18.0 { 40.0 } else { 0.0 };
        n(base - self.spending_cost(1.0, true) - vorlon)
    }

    // ts: rank's `markGate`
    pub(crate) fn mark_gate(&self, effect: &Value) -> Value {
        [
            effect.at("character").at("entryFactionMarksRequired"),
            effect.at("character").at("sponsorMarksRequired"),
            effect.at("fleet").at("sponsorMarksRequired"),
            effect.at("group").at("sponsorMarksRequired"),
            effect.at("enhancement").at("sponsorMarksRequired"),
            effect.at("event").at("requireFactionMarks"),
            effect.at("conflict").at("requireFactionMarks"),
        ]
        .into_iter()
        .find(|v| v.has())
        .cloned()
        .unwrap_or(Value::Null)
    }

    // ts: rank's `usefulHandCount`
    pub(crate) fn useful_hand_count(&self, excluded_ref: Option<&str>, payment: &Value) -> f64 {
        let mut useful: Vec<Value> = Vec::new();
        for c in self.view.at("hand").arr() {
            let effect = self.agent.behavior(c);
            let gate = self.mark_gate(&effect);
            let excluded = match excluded_ref {
                Some(r) => c.at("viewRef").is(r),
                None => c.at("viewRef").is_null(),
            };
            let blocked_by_payment = payment.truthy()
                && gate.at("mark") == payment.at("mark")
                && gate.at("amount").num() > payment.at("remaining").num();
            if excluded
                || blocked_by_payment
                || self.cost(c) > self.own.at("availableInfluence").num()
                || self.mine.iter().any(|m| m.at("definitionId") == c.at("definitionId"))
            {
                continue;
            }
            let view_ref = c.at("viewRef").s();
            let offered = self.decision.at("options").arr().iter().any(|o| {
                let id = o.at("id");
                id.is(&format!("sponsor:{view_ref}")) || id.is(&format!("play:{view_ref}")) || id.is(&format!("aftermath:{view_ref}"))
            });
            let recruit = ["character", "fleet", "group", "enhancement"].contains(&c.at("primaryType").s()) && offered;
            let conflict_rule = effect.at("conflict");
            let conflict = conflict_rule.truthy()
                && self.agent.conflict_reward(conflict_rule) > 0.0
                && self.ready.iter().any(|r| self.agent.ability(r, conflict_rule.at("conflictType").s()) > 0.0);
            let event_rule = effect.at("event");
            let event_ops = event_rule.at("ops");
            let event = offered
                && event_rule.truthy()
                && (self.agent.reward(event_ops) > 0.0
                    || event_ops.arr().iter().any(|op| op.at("op").is("addMark"))
                    || (effect.at("id").is("event.you-are-not-ready")
                        && self.view.at("conflicts").arr().iter().any(|conflict| self.cancel_value(conflict.at("id").s()).num() > 0.0)));
            if recruit || conflict || event {
                let key = if c.at("definitionId").has() { c.at("definitionId").clone() } else { c.at("viewRef").clone() };
                if !useful.contains(&key) {
                    useful.push(key);
                }
            }
        }
        useful.len() as f64
    }

    // ts: rank's `fixedSupportScore`
    pub(crate) fn fixed_support_score(&self, q: &Value) -> Value {
        let view = self.view;
        let recipient = view.at("recipient");
        let victory = view.at("manifest").at("victoryPower").num();
        if q.at("rotationRisk").truthy()
            || q.at("influenceCost").num() > self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num()
        {
            return n(-1000.0);
        }
        let mut benefit = 0.0_f64;
        if q.at("conflictId").truthy() {
            let found = view.at("conflicts").arr().iter().find(|c| c.at("id") == q.at("conflictId"));
            if let Some(conflict) = found.filter(|c| c.at("initiatorSeat") == recipient && q.at("beforeMargin").has() && q.at("afterMargin").has()) {
                let before = q.at("beforeMargin").num();
                let after = q.at("afterMargin").num();
                for threshold in self.reward_margins(conflict) {
                    if before < threshold && after >= threshold {
                        benefit = js::max(benefit, self.margin_reward(conflict, threshold));
                    }
                }
                let truthy_benefit = benefit != 0.0 && !benefit.is_nan();
                let beneficiary_rival = q.at("beneficiarySeats").arr().iter().any(|id| {
                    id != recipient && self.rivals.iter().any(|r| r.at("seatId") == id && r.at("power").num() >= victory - self.agent.settings.ranking.rival_threat_margin)
                });
                if truthy_benefit && beneficiary_rival {
                    benefit -= 300.0;
                }
            }
        } else if q.at("recurring").truthy() && self.own.at("race").is("Centauri") && self.own.at("influenceRating").num() >= 10.0 {
            // A disclosed deck plan, not a promise of future draws or declarations.
            let matching = self.deck_entries.iter().fold(0.0, |acc, e| {
                let conflict = e.at("effect").at("conflict");
                let wins = conflict.at("onWin").arr().iter().any(|op| op.at("op").is("gainInfluence") && op.at("amount").num() > 0.0);
                let counted = if conflict.at("conflictType") == q.at("ability") && wins { e.at("count").num() } else { 0.0 };
                acc + counted
            });
            let hand_matches = matching != 0.0
                && !matching.is_nan()
                && view.at("hand").arr().iter().any(|c| {
                    let behavior = self.agent.behavior(c);
                    let rule = behavior.at("conflict");
                    rule.at("conflictType") == q.at("ability")
                        && rule.at("onWin").arr().iter().any(|op| op.at("op").is("gainInfluence") && op.at("amount").num() > 0.0)
                });
            if hand_matches {
                benefit = 25.0 + js::min(3.0, matching) * 10.0 + q.at("amount").num() * 3.0;
            }
        }
        if q.at("recurring").truthy() && q.at("conflictId").truthy() {
            benefit *= 0.6;
        }
        if q.at("recurring").truthy() {
            let lords = self
                .mine
                .iter()
                .copied()
                .filter(|c| {
                    let behavior = self.agent.behavior(c);
                    behavior.at("id").is("group.influential-lords")
                })
                .count();
            benefit -= lords as f64 * 35.0;
        }
        let rotation = if q.at("rotationRef").truthy() { self.rotation_opportunity(q.at("rotationRef").s(), None) } else { 0.0 };
        let tail = if q.at("recurring").truthy() { 13.0 } else { self.rotation_opportunity(q.at("sourceRef").s(), None) + 3.0 };
        n(benefit - self.spending_cost(q.at("influenceCost").num(), true) - rotation - tail)
    }
}
