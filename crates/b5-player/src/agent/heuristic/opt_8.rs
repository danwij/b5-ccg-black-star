//! heuristic-agent.ts lines 1448-1543: rank's per-option scorer for action and mercenary-action decisions.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

/// `option.id` offers an opposition to the conflict (`oppose:<ref>:<conflictId>`).
fn is_oppose_offer(option: &Value, conflict_id: &str) -> bool {
    let id = option.at("id").s();
    id.starts_with("oppose:") && id.ends_with(&format!(":{conflict_id}"))
}

/// The influence a list of conflict ops gives its initiator. `None` when an op is not one this
/// estimate understands. `lose_counts`: the list is `onLose`, where `loseInfluence` falls on the initiator.
fn initiator_influence(ops: &Value, lose_counts: bool) -> Option<f64> {
    ops.arr().iter().try_fold(0.0, |sum, op| match op.at("op").s() {
        "gainInfluence" if !op.at("who").has() => Some(sum + op.at("amount").num()),
        "loseInfluence" if lose_counts && (!op.at("who").has() || op.at("who").is("actor")) => Some(sum - op.at("amount").num()),
        "gainBabylonInfluence" | "loseBabylonInfluence" => Some(sum),
        _ => None,
    })
}

impl<'a> Ctx<'a> {
    /// Our influence minus the initiator's, from a rival's conflict resolving at `margin` (support minus
    /// opposition), as the engine scores it: won above 0, rewarded from the required margin. Covers
    /// influence from `onWin`, `onLose`, `winMarginOps`, `bonusGainInfluenceIfWonBy` and
    /// `exchangeOutcomeInfluence`. `None` when the conflict does anything else to influence, or nothing.
    pub(crate) fn rival_conflict_net(&self, conflict: &Value, rule: &Value, margin: f64) -> Option<f64> {
        let win = initiator_influence(rule.at("onWin"), false)?;
        let lose = initiator_influence(rule.at("onLose"), true)?;
        let bonus_ops = rule.at("winMarginOps");
        let bonus = initiator_influence(bonus_ops.at("ops"), false)?;
        let exchange = rule.at("exchangeOutcomeInfluence").truthy();
        if win == 0.0 && lose == 0.0 && bonus == 0.0 && !rule.at("bonusGainInfluenceIfWonBy").has() && !exchange {
            return None;
        }
        let won = margin > 0.0;
        let rewarded = won && margin >= conflict.at("currentStrength").at("requiredMargin").or(1.0);
        let mut initiator = if rewarded { win } else if won { 0.0 } else { lose };
        if won && bonus_ops.has() && margin >= bonus_ops.at("atLeast").num() {
            initiator += bonus;
        }
        if won && rule.at("bonusGainInfluenceIfWonBy").has() && margin >= rule.at("bonusGainInfluenceIfWonBy").num() {
            initiator += 1.0;
        }
        let mut ours = 0.0;
        if exchange {
            // conflict_rewards: the winner side gains 1; the other loses 1 at a margin of 5 or more.
            let targeted = self.rivals.len() == 1
                || conflict.at("briefing").at("targetLabel") == self.own.at("displayName");
            let (gain, loss) = (1.0, if margin.abs() >= 5.0 { 1.0 } else { 0.0 });
            if won {
                initiator += gain;
                ours -= if targeted { loss } else { 0.0 };
            } else {
                initiator -= loss;
                ours += if targeted { gain } else { 0.0 };
            }
        }
        Some(ours - initiator)
    }

    /// A rival's conflict whose win mostly raises Babylon 5's influence, which serves us as much as its
    /// initiator. Not when we are a target, when it stops our attacks, when it hinders our conflicts that
    /// need Shadow Marks, or when it takes a rating to 20: that can end the game or start the Shadow War.
    fn shared_gain(&self, conflict: &Value, standing: f64) -> bool {
        let behavior = self.bh(self.card(conflict.at("cardViewRef").s()));
        let rule = behavior.at("conflict");
        let wins = rule.at("onWin").arr();
        let raised = |name: &str| wins.iter().filter(|op| op.at("op").is(name)).fold(0.0, |sum, op| sum + op.at("amount").num());
        let known = wins.iter().all(|op| {
            matches!(op.at("op").s(), "gainBabylonInfluence" | "gainVorlonInfluence" | "returnConflictToHand" | "convertConflict")
                || op.at("op").is("addMark") && op.at("toActorAmbassador").truthy()
        });
        let globals = self.view.at("globals");
        let below = |rating: &str, op: &str| globals.at(rating).or(0.0) + raised(op) < 20.0;
        let peace = rule.at("cannotAttackTurnsPerMargin");
        let hinders_us = behavior.at("aftermath").at("shadowMarkConflictOpposition").truthy()
            && self.deck_entries.iter().any(|entry| {
                entry.at("effect").at("conflict").at("requireFactionMarks").at("mark").is("shadow")
            });
        known
            && raised("gainBabylonInfluence") > 0.0
            && below("babylon5Influence", "gainBabylonInfluence")
            && below("vorlonInfluence", "gainVorlonInfluence")
            && !(peace.has() && standing >= peace.num())
            && !conflict.at("briefing").at("targetLabel").s().contains(self.own.at("displayName").s())
            && !hinders_us
    }

    /// The target of a Test Their Mettle style conflict chooses whether Military may support or oppose.
    /// Allow it when our ready fleets outweigh the initiator's.
    fn military_allowance(&self, o: &Opt<'a>) -> Option<Scored> {
        let offers = self.decision.at("options").arr();
        if !self.decision.at("kind").is("list")
            || o.id != "military"
            || offers.len() != 2
            || !offers.iter().any(|offer| offer.at("id").is("decline"))
        {
            return None;
        }
        let recipient = self.view.at("recipient");
        let initiators = self.view.at("conflicts").arr().iter().filter(|conflict| {
            conflict.at("status").is("initiated")
                && conflict.at("initiatorSeat") != recipient
                && self.bh(self.card(conflict.at("cardViewRef").s())).at("conflict").at("targetChoosesMilitary").truthy()
        });
        // shortcut: fleets only, without leaders' bonuses; upgrade if traces show close calls going wrong.
        let edge = js::min_of(initiators.map(|conflict| self.our_military - self.fleet_strength(conflict.at("initiatorSeat").s())));
        if !edge.is_finite() {
            return None;
        }
        let score = if edge > 0.0 { 10.0 + edge } else { -10.0 };
        Some(o.result(score, "Allow Military when our ready fleets outweigh the initiator's"))
    }

    // ts: rank's per-option scorer, lines 1448-1543 (inside the action branch opened at line 1270)
    pub(crate) fn options_8(&self, o: &Opt<'a>) -> Option<Scored> {
        if let Some(scored) = self.military_allowance(o) {
            return Some(scored);
        }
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

            // Race against race only: every other game keeps the computer player as it was.
            // Our side: us and, playing for the race, the partner (marked by race_input).
            let ours = |seat: &str| {
                !seat.is_empty()
                    && (seat == recipient.s()
                        || view.at("factions").arr().iter().any(|f| f.at("seatId").is(seat) && f.at("partner").truthy()))
            };
            let controller = |key: &str| self.card(conflict.at(key).s()).map_or("", |card| card.at("controllerSeat").s());
            let aimed_at_us = ours(conflict.at("targetFactionSeat").s()) || ours(controller("targetCardId")) || ours(controller("targetLocationId"));
            if view.at("raceTeams").truthy() && action == "oppose" && initiated_by_rival && rival_active && aimed_at_us && strength > 0.0 && self.agent.settings.ranking.defend > 0.0 {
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

            if action == "oppose" && initiated_by_rival && rival_active && strength > 0.0 {
                let rule = self.bh(self.card(conflict.at("cardViewRef").s()));
                let rule = rule.at("conflict");
                let available = offered_strength(conflict);
                if let Some(now) = self.rival_conflict_net(conflict, rule, standing) {
                    // The least opposition reaching the best outcome the offered roster can reach.
                    let mut best = (0.0, 0.0);
                    let mut needed = 1.0;
                    while needed <= available {
                        let gain = self.rival_conflict_net(conflict, rule, standing - needed).unwrap_or(now) - now;
                        if gain > best.0 {
                            best = (gain, needed);
                        }
                        needed += 1.0;
                    }
                    let (gain, needed) = best;
                    if gain > 0.0 {
                        let denial = gain * self.agent.settings.ranking.rival_power * js::min(1.0, strength / needed);
                        let excess = -js::max(0.0, strength - needed) / 10.0;
                        let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -30.0 } else { 0.0 };
                        let readiness = -8.0 + self.agent.grudge(conflict.at("initiatorSeat").s(), self.agent.settings.relations.oppose);
                        let factors = js::factors(&[
                            ("influenceSwing", denial),
                            ("excessCommitment", excess),
                            ("ownConflictOpportunity", own_opportunity),
                            ("readinessCost", readiness),
                        ]);
                        return Some(o.result_with(
                            denial + excess + own_opportunity + readiness,
                            "Oppose to cross a margin that shifts influence between us and the initiator",
                            Some(factors),
                            None,
                        ));
                    }
                }
            }

            // Deny a rival its win when we can: worth `deny_any` unless we gain from it too, and more against a seat that has been hitting us (a bit of spite).
            let spite = self.agent.grudge(conflict.at("initiatorSeat").s(), self.agent.settings.relations.oppose);
            let treaty = self.bh(self.card(conflict.at("cardViewRef").s())).at("conflict").at("racialTreaty").truthy();
            let deny_any = if self.shared_gain(conflict, standing) { 0.0 } else { self.agent.settings.ranking.deny_any };
            let denial = (deny_any + spite) * js::min(1.0, strength / js::max(1.0, standing));
            if action == "oppose" && initiated_by_rival && rival_active && !treaty && strength > 0.0 && standing > 0.0 && offered_strength(conflict) >= standing && denial > 8.0 {
                let excess = -js::max(0.0, strength - standing) / 10.0;
                let own_opportunity = if self.useful_support(card.at("viewRef").s()) { -30.0 } else { 0.0 };
                return Some(o.result_with(
                    denial + excess - 8.0 + own_opportunity,
                    "Deny a rival's conflict that our opposition can stop",
                    Some(js::factors(&[("winDenial", denial), ("excessCommitment", excess), ("readinessCost", -8.0), ("ownConflictOpportunity", own_opportunity)])),
                    None,
                ));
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

        // A search reads the hidden deck, so it cannot be tried out: price the cards it finds like drawn
        // ones, a little higher because they were asked for.
        // shortcut: a filtered search is assumed to find a match, quote the engine's filter if empty ones show up.
        if ["play", "activate"].contains(&action) {
            let rule = behavior.at(if action == "play" { "event" } else { o.card.map_or("", |card| card.at("primaryType").s()) });
            let source = if action == "play" { rule } else { rule.at("activated") };
            let ops = source.at("ops").arr();
            if !ops.is_empty() && ops.iter().all(|op| op.at("op").s().to_ascii_lowercase().contains("search")) {
                // The rules name the transformation search's three cards (`transformer_search`), so it carries no count.
                let named = || {
                    let content = self.agent.content();
                    let is = |card: &Value, name: &str| content.definition(card.at("definitionId").s()).is_some_and(|definition| definition.name == name);
                    let left = ["Delenn Transformed", "Triluminary", "Chrysalis"].into_iter().filter(|name| {
                        if self.remaining_entries.has() {
                            self.remaining_entries.arr().iter().any(|entry| is(entry, name))
                        } else {
                            !self.visible.iter().any(|card| is(card, name))
                        }
                    });
                    left.count() as f64
                };
                let found = ops.iter().fold(0.0, |sum, op| sum + if op.at("op").is("transformerSearch") { named() } else { op.at("count").or(1.0) });
                // No hand limit, unlike a draw: the card is one the deck wants, not clutter.
                let stocked = view.at("deckCounts").at(recipient.s()).or(0.0) > 0.0;
                let price = o.option.at("influenceCost").or(source.at("influenceCost").or(0.0));
                let needed = source.at("rotate").truthy() && self.useful_support(o.r#ref);
                let score = if found == 0.0 || !stocked || price > own.at("availableInfluence").num() {
                    -10.0
                } else {
                    35.0 + found * 12.0 - self.spending_cost(price, true) - if needed { 40.0 } else { 0.0 }
                };
                return Some(o.result(score, "Search the deck for a useful card while readiness permits"));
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
            return Some(o.result_with(-100.0, "Preserve resources without a supported public event plan", None, Some("unmodeled")));
        }
        Some(o.result_with(-20.0, "Unmodeled action: prefer passing", None, Some("unmodeled")))
    }
}
