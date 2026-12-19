//! heuristic-agent.ts lines 1448-1543: rank's per-option scorer for action and mercenary-action decisions.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

/// `option.id` offers an opposition to the conflict (`oppose:<ref>:<conflictId>`).
fn is_oppose_offer(option: &Value, conflict_id: &str) -> bool {
    let id = option.at("id").s();
    id.starts_with("oppose:") && id.ends_with(&format!(":{conflict_id}"))
}

impl<'a> Ctx<'a> {
    // ts: rank's per-option scorer, lines 1448-1543 (inside the action branch opened at line 1270)
    pub(crate) fn options_8(&self, o: &Opt<'a>) -> Option<Scored> {
        let kind = self.decision.at("kind");
        if !(kind.is("action") || kind.is("mercenary-action")) {
            return None;
        }
        let view = self.view;
        let recipient = view.at("recipient");
        let own = self.own;
        let action = o.action;
        let behavior = &o.behavior;

        // Sum of the oppose offers' strength for a conflict (`decision.options.filter(...).reduce`).
        let offered_strength = |conflict: &Value| -> f64 {
            self.decision
                .at("options")
                .arr()
                .iter()
                .filter(|opt| is_oppose_offer(opt, conflict.at("id").s()))
                .fold(0.0, |sum, opt| {
                    let participant = opt.at("id").s().split(':').nth(1).and_then(|r| self.card(r));
                    sum + match participant {
                        Some(_) if opt.at("participationStrength").has() => opt.at("participationStrength").num(),
                        Some(participant) => self.participation_strength(participant, conflict, true),
                        None => 0.0,
                    }
                })
        };

        if let Some(card) = o.card.filter(|_| action == "support" || action == "oppose") {
            let Some(conflict) = view
                .at("conflicts")
                .arr()
                .iter()
                .find(|entry| entry.at("id").is(o.conflict_id))
                .filter(|entry| !entry.at("faceDown").truthy())
            else {
                return Some(o.result(-20.0, "Unknown conflict outcome"));
            };
            if action == "support"
                && conflict.at("initiatorSeat") != recipient
                && let Some((needed, gain)) = self.own_side_goal(conflict)
            {
                let strength = o.option.at("participationStrength").num();
                if strength > 0.0 {
                    let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -30.0 } else { 0.0 };
                    let score = gain * js::min(1.0, strength / needed) - js::max(0.0, strength - needed) / 10.0 + own_opportunity;
                    return Some(o.result(score, "Support our own side in a rival's conflict toward a reachable better outcome"));
                }
            }
            let current = conflict.at("currentStrength");
            if !current.truthy() {
                return Some(o.result(-20.0, "No public current-strength estimate; do not use resolved totals"));
            }
            let standing = current.at("support").num() - current.at("opposition").num();
            let strength = if o.option.at("participationStrength").has() {
                o.option.at("participationStrength").num()
            } else {
                self.participation_strength(card, conflict, action == "oppose")
            };
            let deficit = self.desired_margin(conflict, true) - standing;

            let quote = conflict.at("hateCrime");
            if quote.truthy() {
                if action == "support" && conflict.at("initiatorSeat") == recipient {
                    let plan = self.hate_plan(quote, Some(standing + self.available_support(conflict)));
                    let score = if plan.truthy() && standing < plan.at("margin").num() {
                        90.0 + js::min(50.0, plan.at("value").num()) - (strength - (plan.at("margin").num() - standing)).abs() / 10.0
                    } else {
                        -20.0
                    };
                    return Some(o.result(score, "Commit only toward a reachable worthwhile Hate Crime outcome"));
                }
                if action == "oppose" {
                    let available = self
                        .decision
                        .at("options")
                        .arr()
                        .iter()
                        .filter(|opt| is_oppose_offer(opt, conflict.at("id").s()))
                        .fold(0.0, |sum, opt| sum + opt.at("participationStrength").or(0.0));
                    let at = |m: f64| -> f64 {
                        quote
                            .at("outcomes")
                            .arr()
                            .iter()
                            .rfind(|out| out.at("margin").num() <= m)
                            .map_or(0.0, |out| self.hate_value(quote, out))
                    };
                    let recovered = at(standing - available) - at(standing);
                    let score = if recovered > 0.0 {
                        60.0 + js::min(80.0, recovered) - js::max(0.0, strength - available) / 10.0
                    } else {
                        -20.0
                    };
                    return Some(o.result(score, "Oppose Hate Crime when the currently legal roster can prevent harm to us"));
                }
            }

            if conflict.at("deckInspectionReward").truthy()
                && view.at("deckCounts").at(conflict.at("deckInspectionReward").at("deckSeat").s()).or(0.0) < 2.0
            {
                return Some(o.result(-10.0, "Preserve participants when the inspection target has no useful deck reserve"));
            }
            if action == "support" && conflict.at("initiatorSeat") == recipient && deficit > 0.0 {
                let setup = standing >= self.desired_margin(conflict, false);
                let score = (if setup { self.agent.settings.ranking.support_aftermath } else { self.agent.settings.ranking.support_reward }) - (strength - deficit).abs() / 10.0;
                let reason = if setup {
                    "Commit toward a reachable held aftermath margin without paying for excess strength"
                } else {
                    "Commit toward the current reward margin, limiting excess strength"
                };
                return Some(o.result(score, reason));
            }

            let rival = view.at("factions").arr().iter().find(|faction| faction.at("seatId") == conflict.at("initiatorSeat"));
            let rival_active = rival.is_some_and(|faction| !faction.at("eliminated").truthy());
            let rival_power = rival.map_or(f64::NAN, |faction| faction.at("power").num());
            let initiated_by_rival = conflict.at("status").is("initiated") && conflict.at("initiatorSeat") != recipient;

            if action == "oppose"
                && initiated_by_rival
                && rival_active
                && current.at("oppositionPowerSeats").arr().iter().any(|seat| seat == recipient)
                && current.at("oppositionBySeat").truthy()
                && strength > 0.0
            {
                let supplied = current.at("oppositionBySeat").at(recipient.s()).or(0.0);
                // A loss requires support <= opposition, not merely a missing reward margin; we must
                // also supply at least half of all opposition, including automatic opposition.
                let needed = js::max_of([standing, current.at("opposition").num() - 2.0 * supplied, if supplied > 0.0 { 0.0 } else { 1.0 }]);
                let available = offered_strength(conflict);
                if needed > 0.0 && available >= needed {
                    let agenda_power = 75.0 * js::min(1.0, strength / needed);
                    let excess = -js::max(0.0, strength - needed) / 5.0;
                    let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -40.0 } else { 0.0 };
                    let readiness = -8.0;
                    let score = [agenda_power, excess, own_opportunity, readiness].iter().fold(0.0, |sum, v| sum + *v);
                    let factors = js::factors(&[
                        ("agendaPower", agenda_power),
                        ("excessCommitment", excess),
                        ("ownConflictOpportunity", own_opportunity),
                        ("readinessCost", readiness),
                    ]);
                    return Some(o.result_with(
                        score,
                        "Supply a reachable loss and half the opposition for the active agenda",
                        Some(factors),
                        None,
                    ));
                }
            }

            // Our side: us and, playing for the race, the partner (marked by race_input).
            let ours = |seat: &str| {
                !seat.is_empty()
                    && (seat == recipient.s()
                        || view.at("factions").arr().iter().any(|f| f.at("seatId").is(seat) && f.at("partner").truthy()))
            };
            let controller = |key: &str| self.card(conflict.at(key).s()).map_or("", |card| card.at("controllerSeat").s());
            let aimed_at_us = ours(conflict.at("targetFactionSeat").s()) || ours(controller("targetCardId")) || ours(controller("targetLocationId"));
            if action == "oppose" && initiated_by_rival && rival_active && aimed_at_us && strength > 0.0 && self.agent.settings.ranking.defend > 0.0 {
                // A conflict fails once support no longer beats opposition by its required margin.
                let needed = standing - current.at("requiredMargin").num() + 1.0;
                let available = offered_strength(conflict);
                if needed > 0.0 && available >= needed {
                    let defense = self.agent.settings.ranking.defend * js::min(1.0, strength / needed);
                    let excess = -js::max(0.0, strength - needed) / 10.0;
                    let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -30.0 } else { 0.0 };
                    let score = defense + excess + own_opportunity;
                    let factors = js::factors(&[("defense", defense), ("excessCommitment", excess), ("ownConflictOpportunity", own_opportunity)]);
                    return Some(o.result_with(score, "Stop a reachable rival conflict aimed at our side", Some(factors), None));
                }
            }

            if action == "oppose" && initiated_by_rival && rival_active && rival_power >= view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin {
                let available = offered_strength(conflict);
                // Integer strength must move strictly below the reward threshold. Prefer denying the
                // win; if that is unreachable, deny an exposed bonus.
                let mut goals = vec![(current.at("requiredMargin").num(), self.agent.settings.ranking.deny_win)];
                if current.at("bonusMargin").has() {
                    goals.push((current.at("bonusMargin").num(), self.agent.settings.ranking.deny_bonus));
                }
                let goal = goals
                    .iter()
                    .copied()
                    .find(|(threshold, _)| standing >= *threshold && available >= standing - *threshold + 1.0)
                    .filter(|_| strength > 0.0);
                if let Some((threshold, value)) = goal {
                    let needed = standing - threshold + 1.0;
                    let reward_denial = value * js::min(1.0, strength / needed);
                    let excess = -js::max(0.0, strength - needed) / 10.0;
                    let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -30.0 } else { 0.0 };
                    let score = [reward_denial, excess, own_opportunity].iter().fold(0.0, |sum, v| sum + *v);
                    let factors = js::factors(&[
                        ("rewardDenial", reward_denial),
                        ("excessCommitment", excess),
                        ("ownConflictOpportunity", own_opportunity),
                    ]);
                    return Some(o.result_with(
                        score,
                        "Weigh reachable rival reward denial against excess commitment and own conflict support",
                        Some(factors),
                        None,
                    ));
                }
            }

            return Some(o.result(-10.0, "Keep unused participants ready"));
        }

        if action == "activate" && o.option.at("abilityPayment").truthy() {
            let payment = o.option.at("abilityPayment");
            let plan = self.payment_plan(payment);
            let mut tensions: Vec<Value> = self.tension_benefits(payment).arr().to_vec();
            js::sort_by(&mut tensions, |a, b| {
                js::ord(b.at("gain").num() * 24.0 + b.at("finish").num() - a.at("gain").num() * 24.0 - a.at("finish").num())
            });
            let benefit = tensions.first().filter(|entry| entry.truthy());
            let (gain, finish) = benefit.map_or((f64::NAN, f64::NAN), |entry| (entry.at("gain").num(), entry.at("finish").num()));
            if !plan.truthy() || benefit.is_none() || gain <= 0.0 {
                return Some(o.result(-20.0, "Preserve readiness when this payment has no modeled power gain"));
            }
            let tension_power = gain * 24.0;
            let readiness = -plan.at("readinessCost").num();
            let influence = -self.spending_cost(plan.at("influenceCost").num(), true);
            let action_cost = -3.0;
            let score = [tension_power, finish, readiness, influence, action_cost].iter().fold(0.0, |sum, v| sum + *v);
            let factors = js::factors(&[
                ("tensionPower", tension_power),
                ("plausibleStandardFinish", finish),
                ("readinessOpportunity", readiness),
                ("influenceOpportunity", influence),
                ("actionCost", action_cost),
            ]);
            return Some(o.result_with(
                score,
                "Weigh the tension power gain against the cheapest complete rotation payment",
                Some(factors),
                None,
            ));
        }

        if action == "activate" && behavior.at("agenda").at("activated").at("fixedRewardSupport").truthy() {
            let activated = behavior.at("agenda").at("activated");
            let useful = view.at("conflicts").arr().iter().any(|conflict| {
                let current = conflict.at("currentStrength");
                !conflict.at("faceDown").truthy()
                    && conflict.at("initiatorSeat") == recipient
                    && conflict.at("status").is("initiated")
                    && current.truthy()
                    && current.at("support").num() - current.at("opposition").num() < self.desired_margin(conflict, true)
                    && conflict.at("type") == activated.at("conflictType")
            });
            return Some(o.result(if useful { 130.0 } else { -10.0 }, "Use agenda support before rotating a character"));
        }

        if let Some(card) = o.card.filter(|_| action == "play" && o.option.at("targetRefs").truthy()) {
            let boosts = o.option.at("targetRefs").arr().iter().map(|reference| match self.card(reference.s()) {
                Some(target) => self.boost_value(card, target, true),
                None => 0.0,
            });
            let value = js::max_of(std::iter::once(0.0).chain(boosts));
            if value > 0.0 {
                return Some(o.result(value, "Boost a legal ready participant to close the visible winning deficit"));
            }
        }

        if action == "play" && behavior.at("event").at("target").is("none") {
            let event = behavior.at("event");
            let price = o.option.at("influenceCost").or(event.at("influenceCost").or(0.0));
            let ops = event.at("ops").arr();
            let draws = ops
                .iter()
                .fold(0.0, |sum, op| sum + if op.at("op").is("drawCards") { op.at("amount").num() } else { 0.0 });
            if draws != 0.0 && !draws.is_nan() && ops.iter().all(|op| op.at("op").is("drawCards")) {
                let roomy = view.at("hand").arr().len() as f64 <= 8.0 && view.at("deckCounts").at(recipient.s()).or(0.0) > 0.0;
                let score = if roomy { 35.0 + draws * 8.0 - self.spending_cost(price, true) } else { -10.0 };
                return Some(o.result(score, "Draw useful options while hand and deck reserves permit"));
            }
            let modeled = ["gainInfluence", "powerBonus", "councilVote"];
            if ops.is_empty() || !ops.iter().all(|op| modeled.iter().any(|name| op.at("op").is(name))) {
                return Some(o.result_with(-20.0, "Unmodeled event effect: no public contextual plan", None, Some("unmodeled")));
            }
            let benefit = self.agent.reward(event.at("ops"));
            let power_only = ops.iter().any(|op| op.at("op").is("powerBonus")) && !ops.iter().any(|op| op.at("op").is("gainInfluence"));
            let power_gain = ops.iter().fold(0.0, |sum, op| {
                sum + if op.at("op").is("powerBonus") && !op.at("who").is("target") { op.at("amount").num() } else { 0.0 }
            });
            let own_power = own.at("power").num() + power_gain;
            let enough_margin = if self.standard_eligible {
                own_power > self.leader
            } else {
                own_power >= self.leader + view.at("manifest").at("majorMargin").num()
            };
            if power_only && (own_power < view.at("manifest").at("victoryPower").num() || !enough_margin) {
                return Some(o.result(-10.0, "Save temporary power for a plausible finish"));
            }
            let score = if benefit > 0.0 && price <= own.at("availableInfluence").num() {
                45.0 + benefit - self.spending_cost(price, true)
            } else {
                -10.0
            };
            return Some(o.result(score, "Prefer understood influence or power events"));
        }

        const PASSIVE: [&str; 13] = [
            "agenda.war-footing", "group.saboteurs", "event.carpe-diem", "event.shadow-strike", "event.ability-as-int-on-dip",
            "event.obey", "event.level-the-playing-field", "enhancement.the-eye", "group.influential-lords", "event.pain",
            "event.gestalt", "event.concentrated-effort", "group.drakh-entire",
        ];
        if PASSIVE.contains(&behavior.at("id").s()) {
            return Some(o.result(-100.0, "Preserve resources without a supported public event plan"));
        }
        Some(o.result(-20.0, "Unmodeled action: prefer passing"))
    }
}
