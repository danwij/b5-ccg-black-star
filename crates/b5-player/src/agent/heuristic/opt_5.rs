//! heuristic-agent.ts lines 1179-1269: rank's per-option scorer.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

impl<'a> Ctx<'a> {
    // ts: rank (per-option scorer, lines 1179-1269)
    pub(crate) fn options_5(&self, o: &Opt<'a>) -> Option<Scored> {
        let view = self.view;
        let own = self.own;
        let decision = self.decision;
        let option = o.option;
        let action = o.action;
        let behavior = &o.behavior;

        if option.at("shadowStrike").truthy() {
            let values: Vec<f64> = option
                .at("shadowStrike")
                .arr()
                .iter()
                .map(|q| {
                    if q.at("influenceCost").num() > own.at("availableInfluence").num() {
                        return -100.0;
                    }
                    let power = q.at("outcome").at("power").arr().iter().fold(0.0, |acc, p| {
                        let weight = if p.at("seatId") == view.at("recipient") { 32.0 } else { -24.0 };
                        acc + (p.at("after").num() - p.at("before").num()) * weight
                    });
                    let mut value = power - self.spending_cost(q.at("influenceCost").num(), true) - 8.0;
                    for reference in q.at("neutralizedRefs").arr() {
                        if let Some(target) = self.card(reference.s())
                            && !target.at("hidden").truthy() {
                                let side = if target.at("controllerSeat") == view.at("recipient") { -1.0 } else { 1.0 };
                                value += side * (35.0 + js::min(45.0, self.agent.value(target) * 4.0));
                            }
                    }
                    for m in q.at("conflicts").arr() {
                        let Some(c) = view.at("conflicts").arr().iter().find(|c| c.at("id") == m.at("conflictId")) else {
                            continue;
                        };
                        let rival = self.rivals.iter().find(|f| f.at("seatId") == c.at("initiatorSeat")).copied();
                        let before = m.at("beforeMargin").num();
                        let after = m.at("afterMargin").num();
                        for threshold in self.reward_margins(c) {
                            if c.at("initiatorSeat") == view.at("recipient") {
                                if before < threshold && after >= threshold {
                                    value += self.margin_reward(c, threshold);
                                }
                                if before >= threshold && after < threshold {
                                    value -= self.margin_reward(c, threshold);
                                }
                            } else if rival.is_some_and(|r| r.at("power").num() >= view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin)
                                && before >= threshold
                                && after < threshold
                            {
                                value += self.margin_reward(c, threshold);
                            }
                        }
                    }
                    value
                })
                .collect();
            let value = js::max_of(std::iter::once(-100.0).chain(values));
            let score = if action == "play" { value } else { 1000.0 + value };
            return Some(o.result(score, "Use native Shadow Strike neutralization, leader collateral, power and conflict outcomes against the actual influence payment"));
        }

        if option.at("retrievalChoices").truthy() {
            let value = js::max_of(
                std::iter::once(-100.0).chain(option.at("retrievalChoices").arr().iter().map(|q| self.retrieval_score(q).num())),
            );
            let score = if action == "play" { value } else { 1000.0 + value };
            return Some(o.result(score, "Recover an eligible public character when its recruitment value exceeds both costs and held alternatives"));
        }

        if option.at("supportAssets").truthy() {
            let value = js::max_of(
                std::iter::once(-100.0).chain(option.at("supportAssets").arr().iter().map(|q| self.support_asset_score(q).num())),
            );
            let score = if action == "sponsor" { value } else { 1000.0 + value };
            return Some(o.result(score, "Develop native legal support or attachment gains, pricing sponsorship, readiness and redundancy"));
        }

        if option.at("weaponSuppression").truthy() {
            let value = js::max_of(
                std::iter::once(-100.0).chain(option.at("weaponSuppression").arr().iter().map(|q| self.weapon_suppression_score(q).num())),
            );
            let score = if decision.at("kind").is("sponsor-pick") {
                1000.0 + value
            } else {
                value - if action == "sponsor" { 13.0 } else { 0.0 }
            };
            return Some(o.result(score, "Suppress participant Weapons only when native margins and opposing losses outweigh friendly collateral and cost"));
        }

        if !option.at("recoveryChoices").arr().is_empty() {
            let mut scored: Vec<Value> = option.at("recoveryChoices").arr().iter().map(|q| self.recovery_score(q)).collect();
            js::sort_by(&mut scored, |a, b| js::ord(b.at("score").num() - a.at("score").num()));
            if let Some(value) = scored.into_iter().next() {
                return Some(o.result_with(
                    value.at("score").num(),
                    "Weigh recovery against influence and current participation opportunities",
                    Some(value.at("factors").clone()),
                    None,
                ));
            }
        }

        if decision.at("kind").is("hand-inspection") && o.id == "done" {
            return Some(o.result(20.0, "Finish an authorized inspection and proceed to its actual card choice"));
        }

        let bottom = decision.at("inspectedBottom");
        if bottom.truthy()
            && let Some(entry) = bottom.at("candidates").arr().iter().find(|c| c.at("optionId").is(o.id)) {
                let d = self.agent.definition(entry.at("definitionId").s());
                let reference = d.at("behaviorRefsByRuleset").at(view.at("manifest").at("rulesetId").s()).s();
                let rule = if reference.is_empty() { super::null() } else { self.agent.behavior_by_ref(reference) };
                let printed: Vec<f64> = d.at("printedAbilities").obj().map_or_else(Vec::new, |m| m.values().map(|v| v.num()).collect());
                let abilities = js::max_of(std::iter::once(0.0).chain(printed.iter().copied()));
                let total = printed.iter().fold(0.0, |sum, v| sum + v);
                let duplicate = self.mine.iter().any(|c| c.at("definitionId") == entry.at("definitionId"))
                    && ["character", "group", "agenda"].contains(&d.at("primaryType").s());
                let conflict = rule.at("conflict");
                let event = rule.at("event");
                let value = abilities * 3.0 + total / 2.0 - d.at("printedCost").or(0.0)
                    + if conflict.truthy() && self.agent.conflict_reward(conflict) > 0.0 { 20.0 } else { 0.0 }
                    + if event.truthy() && self.agent.reward(event.at("ops")) > 0.0 { 15.0 } else { 0.0 }
                    + if d.at("primaryType").is("character") { 12.0 } else { 0.0 }
                    - if duplicate { 30.0 } else { 0.0 };
                let own_draw = bottom.at("deckSeat") == view.at("recipient");
                let score = if own_draw {
                    if value < 15.0 { 20.0 - value } else { -10.0 }
                } else if value > 20.0 {
                    value - 10.0
                } else {
                    -10.0
                };
                let reason = if own_draw {
                    "Bottom an authorized low-value draw, preserving useful cards"
                } else {
                    "Bottom a valuable authorized rival draw"
                };
                return Some(o.result(score, reason));
            }

        let free_draw = decision.at("freeDrawCount");
        if free_draw.truthy() {
            let maximum = free_draw.at("maximum").num();
            let minimum = free_draw.at("minimum").num();
            let max_id = format!("free-draw:{}", b5_kernel::model::js::number_to_string(maximum));
            let min_id = format!("free-draw:{}", b5_kernel::model::js::number_to_string(minimum));
            let deck_count = view.at("deckCounts").at(view.at("recipient").s()).or(0.0);
            let score = if o.id == max_id.as_str() && deck_count >= maximum && view.at("hand").arr().len() < 8 {
                50.0
            } else if o.id == min_id.as_str() {
                20.0
            } else {
                -10.0
            };
            return Some(o.result(score, "Choose extra free draws only with deck reserves and hand space"));
        }

        let inspection = decision.at("inspectionConflict");
        if inspection.truthy() {
            let value = self.psi_inspection_value(Some(o.id), inspection.at("influenceCost").or(0.0));
            return Some(o.result(value, "Choose a public inspection target with cards remaining and credible Psi strength"));
        }

        if option.at("aftermathResolution").truthy() {
            let plan = self.agent.aftermath_resolution_plan(self.input, option.at("aftermathResolution"));
            return Some(o.result(
                plan.at("score").num(),
                "Price native conflict reversal, collateral damage or newly legal held aftermaths against the actual sacrifice/rotations",
            ));
        }

        if behavior.at("aftermath").at("resolutionChange").truthy() && action == "aftermath" {
            return Some(o.result(-100.0, "Preserve the card without a safe public aftermath quote"));
        }

        if option.at("extraFreeDraw").truthy() {
            let q = option.at("extraFreeDraw");
            let repeatable = if q.at("gain").num() > 0.0 && q.at("deckCount").num() > 2.0 {
                js::max(15.0, 65.0 - view.at("hand").arr().len() as f64 * 4.0)
            } else {
                0.0
            };
            let factors = js::factors(&[("repeatableDraw", repeatable), ("cardOpportunity", -8.0)]);
            let score = js::fsum(&factors);
            return Some(o.result_with(
                score,
                "Develop additional free draws without stacking duplicate or Bester replacements",
                Some(factors),
                None,
            ));
        }

        if !option.at("protectionChoices").arr().is_empty() {
            let value = self.protection_score(option.at("protectionChoices"));
            let score = if decision.at("kind").is("sponsor-pick") {
                1000.0 + value.at("score").num()
            } else {
                value.at("score").num()
            };
            return Some(o.result_with(
                score,
                "Protect a threatened own character with a ready legal guardian, pricing the redirected risk",
                Some(value.at("factors").clone()),
                None,
            ));
        }

        let decision_protection = decision.at("protectionChoices");
        if !decision_protection.arr().is_empty() {
            let chosen: Vec<Value> = decision_protection.arr().iter().filter(|q| q.at("protectedRef").is(o.id)).cloned().collect();
            let value = self.protection_score(&Value::Array(chosen));
            let score = if value.truthy() { 1000.0 + value.at("score").num() } else { 1.0 };
            return Some(o.result_with(
                score,
                "Choose the protected character from the legal guardian plan",
                Some(value.at("factors").clone()),
                None,
            ));
        }

        if decision.at("kind").is("declare") && action == "declare-inspection" && behavior.at("group").at("additionalPsiInspection").truthy() {
            return Some(o.result(
                self.psi_inspection_value(None, option.at("influenceCost").or(0.0)),
                "Initiate an additional inspection only with credible public Psi strength",
            ));
        }

        if option.at("boardDevelopment").truthy() {
            let quote = option.at("boardDevelopment");
            let mut reachable_reward = 0.0;
            let mut lost_reward = 0.0;
            for entry in quote.at("conflicts").arr() {
                let Some(conflict) = view.at("conflicts").arr().iter().find(|c| c.at("id") == entry.at("conflictId")) else {
                    continue;
                };
                if conflict.at("faceDown").truthy() || !conflict.at("status").is("initiated") {
                    continue;
                }
                let rival = view.at("factions").arr().iter().find(|f| f.at("seatId") == conflict.at("initiatorSeat"));
                let own_conflict = conflict.at("initiatorSeat") == view.at("recipient");
                let denial = rival.is_some_and(|r| {
                    r.at("seatId") != view.at("recipient") && r.at("power").num() >= view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin
                });
                let before = entry.at("beforeMargin").num();
                let after = entry.at("afterMargin").num();
                for threshold in self.reward_margins(conflict) {
                    if own_conflict {
                        if before < threshold && after >= threshold {
                            reachable_reward = js::max(reachable_reward, self.margin_reward(conflict, threshold));
                        }
                        if before >= threshold && after < threshold {
                            lost_reward += self.margin_reward(conflict, threshold) + 20.0;
                        }
                    } else if denial {
                        if before >= threshold && after < threshold {
                            reachable_reward = js::max(reachable_reward, self.margin_reward(conflict, threshold));
                        }
                        if before < threshold && after >= threshold {
                            lost_reward += self.margin_reward(conflict, threshold) + 20.0;
                        }
                    }
                }
            }
            // Temporary boosts need an actual committed margin; permanent auras can develop the board.
            let permanent = quote.at("permanent").truthy();
            let changes = quote.at("abilityChanges").arr();
            let permanent_abilities = if permanent {
                changes.iter().fold(0.0, |sum, c| {
                    sum + c.at("amount").num() * if c.at("ability").is("leadership") { 8.0 } else { 10.0 }
                })
            } else {
                0.0
            };
            let temporary_penalties = if permanent {
                0.0
            } else {
                changes.iter().fold(0.0, |sum, c| sum + js::min(0.0, c.at("amount").num()) * 3.0)
            };
            let ready_collateral = -quote.at("readyDamage").arr().iter().fold(0.0, |sum, e| {
                let target_view = self.card(e.at("targetRef").s()).map_or(Value::Null, |card| card.at("viewRef").clone());
                let ambassador = if target_view == *self.own.at("ambassadorViewRef") { 35.0 } else { 0.0 };
                sum + e.at("amount").num() * 10.0 + ambassador
            });
            let sponsors = option.at("sponsorshipQuotes").arr();
            let sponsor_readiness = if permanent && !sponsors.is_empty() {
                -js::min_of(sponsors.iter().map(|q| {
                    if q.at("sponsorRef").is("faction") { 0.0 } else { self.rotation_opportunity(q.at("sponsorRef").s(), None) }
                }))
            } else {
                0.0
            };
            let factors = js::factors(&[
                ("reachableReward", reachable_reward),
                ("lostReward", -lost_reward),
                ("permanentAbilities", permanent_abilities),
                ("temporaryPenalties", temporary_penalties),
                ("readyCollateral", ready_collateral),
                ("neutralizationRisk", -quote.at("neutralizationRisk").num() * 300.0),
                ("unrestCost", -quote.at("unrest").num() * (18.0 + self.own.at("unrest").num() * 4.0)),
                ("sponsorReadiness", sponsor_readiness),
                ("influenceOpportunity", -self.spending_cost(quote.at("influenceCost").num(), true)),
                ("cardOpportunity", -8.0),
                ("actionCost", -5.0),
            ]);
            if quote.at("neutralizationRisk").truthy() || quote.at("influenceCost").num() > own.at("availableInfluence").num() {
                return Some(o.result_with(-1000.0, "Preserve damaged characters and unaffordable resources", Some(factors), None));
            }
            let score = js::fsum(&factors);
            return Some(o.result_with(
                score,
                "Weigh native faction-wide ability gains against penalties, unrest and current conflict margins",
                Some(factors),
                None,
            ));
        }

        let development = option.at("development");
        let development_choices = option.at("developmentChoices");
        if development.truthy() || !development_choices.arr().is_empty() {
            let candidates: Vec<Value> = if development.truthy() {
                vec![development.clone()]
            } else {
                development_choices.arr().to_vec()
            };
            let mut scored: Vec<Value> = candidates.iter().map(|plan| self.development_score(plan)).collect();
            js::sort_by(&mut scored, |a, b| js::ord(b.at("score").num() - a.at("score").num()));
            if let Some(value) = scored.into_iter().next() {
                let factors = value.at("factors").clone();
                // A zero-payment escape is useful inside an existing payment prompt,
                // but initiating it repeatedly must not evade a mandatory participation action.
                if action == "activate"
                    && development_choices.arr().iter().any(|plan| plan.at("paymentAmount").has())
                    && value.at("factors").at("reachableReward").num() <= 0.0
                {
                    return Some(o.result_with(-1000.0, "Do not initiate a paid boost without a reachable benefit", Some(factors), None));
                }
                return Some(o.result_with(
                    value.at("score").num(),
                    "Weigh a reachable conflict reward against rotation, direct participation and influence costs",
                    Some(factors),
                    None,
                ));
            }
        }

        let payment = decision.at("abilityPayment");
        if payment.truthy() {
            let benefits = self.tension_benefits(payment);
            if let Some(destination) = benefits.arr().iter().find(|entry| entry.at("id").is(o.id)) {
                let score = 1.0 + destination.at("gain").num() * 24.0 + destination.at("finish").num();
                return Some(o.result(score, "Choose the largest quoted outgoing-tension power gain"));
            }
            if self.staged_plan.at("refs").arr().iter().any(|r| r.is(o.id)) {
                return Some(o.result(100.0, "Select a contributor from the least-cost complete ability payment"));
            }
            if payment.at("candidates").arr().iter().any(|entry| entry.at("cardRef").is(o.id)) {
                return Some(o.result(-100.0, "Preserve characters outside the preferred payment group"));
            }
        }

        if ["pass", "decline", "none", "abstain", "sustain:none"].contains(&o.id) {
            let score = if self.preserve_lead && decision.at("kind").is("action") { 200.0 } else { 0.0 };
            return Some(o.result(score, "Preserve resources and readiness"));
        }

        None
    }
}
