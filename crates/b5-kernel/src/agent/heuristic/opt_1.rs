//! heuristic-agent.ts lines 849-929: rank's per-option scorer.
use super::js::{self, Js, n};
use super::{Ctx, Opt, Scored, index};
use serde_json::{Value, json};

/// `Math.sign`: 0 and NaN stay as they are.
fn sign(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        x
    }
}

/// `{...impact, conflicts: impact.conflicts.filter(c => ![...plans].some(v => v.id === c.conflictId))}`.
fn without_conflicts(impact: &Value, plans: &[&Value]) -> Value {
    let conflicts: Vec<Value> = impact
        .at("conflicts")
        .arr()
        .iter()
        .filter(|c| !plans.iter().any(|v| v.at("id") == c.at("conflictId")))
        .cloned()
        .collect();
    js::spread(impact, &json!({ "conflicts": conflicts }))
}

impl<'a> Ctx<'a> {
    // ts: rank's per-option scorer (lines 849-929: deckPriority through damageAllocation)
    pub(crate) fn options_1(&self, o: &Opt<'a>) -> Option<Scored> {
        let view = self.view;
        let recipient = view.at("recipient");
        let own = self.own;
        let conflicts = view.at("conflicts").arr();
        let hand_len = view.at("hand").arr().len() as f64;
        let behavior_id = o.behavior.at("id").s();
        let action = o.action;

        // `committed(plans)` (line 872 and 899)
        let committed = |plans: &Value| -> f64 {
            plans.arr().iter().fold(0.0, |total, p| {
                match conflicts.iter().find(|c| c.at("id") == p.at("id")) {
                    Some(c) if p.at("currentMargin").has() && p.at("currentMargin").num() >= p.at("requiredMargin").num() => {
                        total + sign(self.opportunity_value(p.at("power"), p.at("rating"))) * self.margin_reward(c, p.at("requiredMargin").num()) * 0.5
                    }
                    _ => total,
                }
            })
        };

        // deckPriority (lines 849-870)
        let q = o.option.at("deckPriority");
        if q.truthy() {
            if !q.at("modeled").truthy() {
                return Some(o.result_with(
                    -100.0,
                    "Unmodeled deck-priority action: preserve resources when a public native continuation cannot be completed",
                    None,
                    Some("unmodeled"),
                ));
            }
            let declaration_value = |d: &Value| -> f64 {
                if d.truthy() && d.at("support").num() >= d.at("opposition").num() + d.at("margin").num() {
                    js::max(0.0, 65.0 + d.at("support").num() - self.spending_cost(d.at("cost").num(), true))
                } else {
                    0.0
                }
            };
            let mut values: Vec<(f64, Value)> = q
                .at("plans")
                .arr()
                .iter()
                .map(|plan| {
                    let p = plan.at("outcome");
                    let excluded: Vec<&Value> = q.at("before").arr().iter().chain(p.at("after").arr().iter()).collect();
                    let board_losses: Vec<Value> = p
                        .at("impact")
                        .at("losses")
                        .arr()
                        .iter()
                        .filter(|l| l.at("ref") != q.at("sourceRef") && self.card(l.at("ref").s()).is_some_and(|c| c.at("controllerSeat") == recipient))
                        .cloned()
                        .collect();
                    let board_impact = js::spread(&without_conflicts(p.at("impact"), &excluded), &json!({ "losses": board_losses }));
                    let draw_count = index(js::min(16.0, plan.at("draws").num()));
                    let draws_sum = (0..draw_count).fold(0.0, |total, i| total + js::max(2.0, 14.0 - (hand_len + i as f64) * 1.5));
                    let declarations: Vec<f64> = plan
                        .at("declarations")
                        .arr()
                        .iter()
                        .map(|d| declaration_value(d.at("after")) - declaration_value(d.at("before")))
                        .collect();
                    let declaration = js::max_of(std::iter::once(0.0).chain(declarations.iter().copied()))
                        + js::min_of(std::iter::once(0.0).chain(declarations.iter().copied()));
                    let mut factors = js::factors(&[
                        ("outcomes", self.opportunity_value(p.at("power"), p.at("rating"))),
                        ("conflicts", self.opportunity_plans_value(p.at("after")) - self.opportunity_plans_value(q.at("before"))),
                        ("board", self.board_opportunity_value(&board_impact, false)),
                        ("payment", -self.spending_cost(p.at("influenceCost").num(), true)),
                        ("restored", plan.at("restored").num() * 3.0),
                        ("draws", draws_sum),
                        ("development", 0.0),
                        ("abilities", 0.0),
                        ("declaration", declaration),
                        ("recovered", if plan.at("recovered").truthy() { 12.0 } else { 0.0 }),
                        ("action", -q.at("actionCost").num()),
                        ("card", if o.card.is_some_and(|c| c.at("zone").is("hand")) || plan.at("consumed").truthy() { -8.0 } else { 0.0 }),
                    ]);
                    for a in plan.at("assets").arr() {
                        let ours = a.at("before").at("controllerSeat") == recipient;
                        let sign_of = if ours { 1.0 } else { -1.0 };
                        if !a.at("before").at("primaryType").is("character") && !a.at("before").at("primaryType").is("fleet") {
                            continue;
                        }
                        let before_value = self.agent.value(a.at("before"));
                        let after_value = if a.at("after").truthy() { self.agent.value(a.at("after")) } else { 0.0 };
                        js::fadd(&mut factors, "abilities", (after_value - before_value) * sign_of * 2.0);
                        if a.at("after").at("zone").is("innerCircle") && a.at("before").at("zone").is("support") {
                            let delta = sign_of * (20.0 + js::min(20.0, after_value) * 1.5 - js::max(0.0, own.at("innerCircle").num() - 3.0) * 8.0);
                            js::fadd(&mut factors, "development", delta);
                        }
                        if a.at("before").at("zone").is("innerCircle") && !a.at("after").at("zone").is("innerCircle") {
                            js::fadd(&mut factors, "development", -(sign_of * (20.0 + js::min(20.0, before_value) * 1.5)));
                        }
                    }
                    // Removing Rule By the Masses sacrifices its repeatable native promotion route.
                    let source_behavior = self.bh(self.card(q.at("sourceRef").s()));
                    if source_behavior.at("agenda").at("activatedChoices").arr().iter().any(|c| c.at("deckService").is("species-draw"))
                        && plan.at("consumed").truthy()
                        && plan.at("preservedPromotionOptions").num() < q.at("promotionOptionsBefore").num()
                    {
                        let lost = js::min(2.0, q.at("promotionOptionsBefore").num() - plan.at("preservedPromotionOptions").num()) * 18.0;
                        js::fadd(&mut factors, "development", -lost);
                    }
                    (js::fsum(&factors), factors)
                })
                .collect();
            js::sort_by(&mut values, |a, b| js::ord(b.0 - a.0));
            let reason = "Compare native deck-priority outcomes, actual payments, lost readiness, development and identity-free draws";
            return Some(match values.into_iter().next() {
                Some((score, factors)) => o.result_with(score, reason, Some(factors), Some("modeled")),
                None => o.result_with(-100.0, reason, None, Some("modeled")),
            });
        }

        // actionOpportunity (lines 871-894)
        let q = o.option.at("actionOpportunity");
        if q.truthy() {
            let values: Vec<f64> = q
                .at("plans")
                .arr()
                .iter()
                .map(|plan| {
                    let p = plan.at("outcome");
                    let excluded: Vec<&Value> = q.at("before").arr().iter().chain(p.at("after").arr().iter()).collect();
                    let mut value = self.opportunity_value(p.at("power"), p.at("rating"))
                        + self.opportunity_plans_value(p.at("after"))
                        - self.opportunity_plans_value(q.at("before"))
                        + committed(p.at("after"))
                        - committed(q.at("before"))
                        + self.board_opportunity_value(&without_conflicts(p.at("impact"), &excluded), false)
                        - self.spending_cost(p.at("influenceCost").num(), true)
                        + (if plan.at("additional").truthy() {
                            self.opportunity_value(plan.at("additional").at("power"), plan.at("additional").at("rating"))
                                - self.spending_cost(plan.at("additional").at("influenceCost").num(), true)
                        } else {
                            0.0
                        })
                        + (if plan.at("additionalCouncil").truthy() { self.council_vote_value(plan.at("additionalCouncil")) } else { 0.0 })
                        + (if plan.at("additionalLosses").truthy() {
                            self.board_opportunity_value(&json!({ "conflicts": [], "threats": [], "losses": plan.at("additionalLosses") }), false)
                        } else {
                            0.0
                        });
                    for m in p.at("impact").at("conflicts").arr() {
                        let Some(c) = conflicts.iter().find(|c| c.at("id") == m.at("conflictId")) else { continue };
                        let capacities = m.at("capacities").arr();
                        let Some(ours) = capacities.iter().find(|f| f.at("seatId") == recipient) else { continue };
                        let Some(initiator) = capacities.iter().find(|f| f.at("seatId") == c.at("initiatorSeat")) else { continue };
                        let own_conflict = c.at("initiatorSeat") == recipient;
                        let rival = self.rivals.iter().find(|f| f.at("seatId") == c.at("initiatorSeat"));
                        if !own_conflict && rival.is_none_or(|r| r.at("power").num() < view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin) {
                            continue;
                        }
                        let others = |key: &str| capacities.iter().filter(|f| f.at("seatId") != recipient).fold(0.0, |total, f| total + f.at(key).num());
                        let prior = m.at("beforeMargin").num()
                            + if own_conflict {
                                ours.at("supportBefore").num() - others("opposeBefore")
                            } else {
                                initiator.at("supportBefore").num() - ours.at("opposeBefore").num()
                            };
                        let next = m.at("afterMargin").num()
                            + if own_conflict {
                                ours.at("supportAfter").num() - others("opposeAfter")
                            } else {
                                initiator.at("supportAfter").num() - ours.at("opposeAfter").num()
                            };
                        let crosses = |a: f64, b: f64, t: f64| if own_conflict { a < t && b >= t } else { a >= t && b < t };
                        let old = q.at("before").arr().iter().find(|v| v.at("id") == c.at("id"));
                        let after = p.at("after").arr().iter().find(|v| v.at("id") == c.at("id"));
                        for threshold in self.reward_margins(c) {
                            let crossed = crosses(m.at("beforeMargin").num(), m.at("afterMargin").num(), threshold) || crosses(prior, next, threshold);
                            let handled = match (old, after) {
                                (Some(old), Some(after)) => {
                                    crosses(old.at("margin").num(), after.at("margin").num(), threshold)
                                        || (old.at("currentMargin").has()
                                            && after.at("currentMargin").has()
                                            && crosses(old.at("currentMargin").num(), after.at("currentMargin").num(), threshold))
                                }
                                _ => false,
                            };
                            if crossed && !handled {
                                value += self.margin_reward(c, threshold);
                            }
                        }
                    }
                    let useful = |card: &Value, price: &Value| -> f64 {
                        if !price.has() {
                            return 0.0;
                        }
                        let factors = if card.at("primaryType").is("fleet") {
                            self.fleet_factors(card, price.num(), None)
                        } else {
                            self.recruitment_factors(card, price.num())
                        };
                        js::max(0.0, js::fsum(&factors))
                    };
                    let savings: Vec<f64> = plan
                        .at("recruits")
                        .arr()
                        .iter()
                        .map(|r| useful(r.at("card"), r.at("afterCost")) - useful(r.at("card"), r.at("beforeCost")))
                        .collect();
                    value += (js::max_of(std::iter::once(0.0).chain(savings.iter().copied()))
                        + js::min_of(std::iter::once(0.0).chain(savings.iter().copied())))
                        * 0.65;
                    let sum = |c: &Value| js::fsum(&self.fleet_factors(c, 0.0, None));
                    if q.at("kind").is("lead")
                        && plan.at("fleet").at("after").truthy()
                        && !conflicts.iter().any(|c| c.at("status").is("initiated") && c.at("type").is("military"))
                    {
                        let reserve = js::max(0.0, sum(plan.at("fleet").at("after")) - sum(plan.at("fleet").at("before"))) * 0.35;
                        if reserve > 0.0 {
                            value += reserve - self.rotation_opportunity(q.at("sourceRef").s(), None);
                        }
                    }
                    if q.at("kind").is("repair-led-fleet") && plan.at("fleet").at("after").truthy() {
                        value += (sum(plan.at("fleet").at("after")) - sum(plan.at("fleet").at("before"))) * 0.65;
                    }
                    if q.at("kind").is("extra-conflict") {
                        value -= 5.0;
                        let not_rotated = self.card(q.at("sourceRef").s()).is_none_or(|c| !c.at("rotated").truthy());
                        if not_rotated && !conflicts.iter().any(|c| c.at("status").is("initiated")) {
                            value -= self.rotation_opportunity(q.at("sourceRef").s(), None);
                        }
                    }
                    value - 3.0
                })
                .collect();
            let reason = match q.at("kind").s() {
                "extra-conflict" => "Compare an additional native current-turn conflict, disjoint ready support, paid influence and lost readiness",
                "repair-led-fleet" => "Compare native fleet repair against discarded leadership, current fleet demand and attack threats",
                "lead" => "Compare native fleet leadership, useful recruitment discounts and lost character readiness",
                "purge-mark" => "Compare native mark-removal benefits, actual held recruitment and both characters readiness",
                "tension" => "Compare native directed tension choices against current power, legal opportunities and readiness",
                _ => "Compare native Minbari rotation targets against lost readiness, conflict opportunities and attack threats",
            };
            return Some(o.result_with(js::max_of(values.iter().copied()), reason, None, Some("modeled")));
        }

        if action == "lead" || (action == "activate" && ["character.rotate-minbari-target", "character.tension-signed-1", "character.player-tension-signed-1", "character.lord-valo", "character.lennan", "character.john-sheridan"].contains(&behavior_id)) {
            return Some(o.result_with(
                -100.0,
                "Unmodeled leadership or character control: preserve resources without a complete native quote",
                None,
                Some("unmodeled"),
            ));
        }

        // characterOpportunity (lines 896-905)
        let q = o.option.at("characterOpportunity");
        if q.truthy() {
            if q.at("kind").is("no-war-tension") {
                return Some(o.result_with(-20.0, "No declared public Minbari-to-Human war tension increase for Jeffrey to prevent; preserve readiness", None, Some("modeled")));
            }
            let world = |p: &Value| -> f64 {
                let excluded: Vec<&Value> = q.at("before").arr().iter().chain(p.at("after").arr().iter()).collect();
                self.opportunity_value(p.at("power"), p.at("rating")) + self.opportunity_plans_value(p.at("after")) - self.opportunity_plans_value(q.at("before"))
                    + committed(p.at("after"))
                    - committed(q.at("before"))
                    + self.board_opportunity_value(&without_conflicts(p.at("impact"), &excluded), false)
                    - self.spending_cost(p.at("influenceCost").num(), true)
            };
            if q.at("kind").is("tension-protection") {
                let protection = q.at("tensionProtection");
                let value = if protection.truthy() {
                    world(protection.at("after")) - world(protection.at("before"))
                } else {
                    world(q.at("activation"))
                };
                return Some(o.result(value - 3.0, "Compare native protection against known public war tension increases and the readiness lost by rotating Jeffrey"));
            }
            let recruits: Vec<&Value> = q
                .at("recruits")
                .arr()
                .iter()
                .filter(|r| own.at("influenceRating").num() >= self.agent.settings.ranking.income_goal || !self.agent.influence_investment(&self.bh(self.card(r.at("cardRef").s()))))
                .collect();
            let best_before = js::max_of(std::iter::once(0.0).chain(recruits.iter().flat_map(|r| r.at("before").arr().iter().map(|p| world(p) - 3.0))));
            let best_after = js::max_of(
                std::iter::once(world(q.at("activation"))).chain(recruits.iter().flat_map(|r| r.at("after").arr().iter().map(|p| world(p) - 3.0))),
            );
            if q.at("kind").is("recruit-discount") {
                let routes: Vec<Value> = recruits
                    .iter()
                    .map(|r| (r.at("cardRef").clone(), js::max_of(r.at("after").arr().iter().map(|p| world(p) - 3.0)) - best_before - 3.0))
                    .filter(|(_, benefit)| *benefit > 0.0)
                    .map(|(card_ref, benefit)| json!({ "cardRef": card_ref, "benefit": n(benefit) }))
                    .collect();
                self.purchase_improvements.borrow_mut().insert(o.id.to_owned(), routes);
            }
            let reason = if q.at("kind").is("agitator") {
                "Compare the native shared boost, rival gains and lost readiness using current legal outcomes"
            } else {
                "Compare native discounted recruitment with buying the same useful characters without rotating Kha'Mak"
            };
            return Some(o.result(best_after - best_before - 3.0, reason));
        }

        if action == "activate" && ["character.narn-agitator", "character.khamak", "character.jeffrey-sinclair"].contains(&behavior_id) {
            return Some(o.result_with(-100.0, "Unmodeled character action: preserve readiness without a safe native quote", None, Some("unmodeled")));
        }

        // coordinatedFire (line 907)
        let coordinated = o.option.at("coordinatedFire");
        if !coordinated.arr().is_empty() {
            let score = js::max_of(coordinated.arr().iter().map(|plan| self.coordinated_fire_score(plan.at("outcome"), plan)));
            return Some(o.result(score, "Price native joint attacks, paid rotations, collateral and the defender's worst public return choice"));
        }
        if o.behavior.at("event").at("selection").is("coordinated-fire") && action == "play" {
            return Some(o.result_with(-100.0, "Unmodeled coordinated attack: preserve fleets without complete supported public outcomes", None, Some("unmodeled")));
        }

        // economyProtection (lines 909-910)
        let protection = o.option.at("economyProtection");
        if protection.has() && protection.arr().is_empty() {
            return Some(o.result_with(-20.0, "No current legal protection or construction opportunity; preserve resources", None, Some("modeled")));
        }
        if !protection.arr().is_empty() {
            let score = js::max_of(protection.arr().iter().map(|q| self.economy_protection_score(q).num()));
            return Some(o.result(score, "Price native attack mitigation or one-use construction savings against costs and lost defensive options"));
        }
        if ["group.half-damage-chars-in-int-conflict", "location.quadrant-14"].contains(&behavior_id) && ["sponsor", "activate"].contains(&action) {
            return Some(o.result_with(-100.0, "Unmodeled economy/protection opportunity: preserve resources without a safe native quote", None, Some("unmodeled")));
        }

        // bottomPlan (line 912)
        let bottom = &self.bottom_plan;
        if bottom.truthy() {
            let position = bottom.arr().iter().position(|e| e.at("entry").at("card").at("viewRef").is(o.id));
            let score = match position {
                Some(at) => 1000.0 - at as f64,
                None => -1000.0,
            };
            let coverage = match position {
                Some(at) if bottom.nth(at).at("unmodeled").truthy() => "unmodeled",
                _ => "modeled",
            };
            return Some(o.result_with(
                score,
                "Bottom the weakest current options, ordering the chosen set with its more useful cards first",
                None,
                Some(coverage),
            ));
        }

        // handFiltering (lines 913-914)
        let filtering = o.option.at("handFiltering");
        if !filtering.arr().is_empty() {
            let score = js::max_of(filtering.arr().iter().map(|q| self.filtering_score(q).num()));
            return Some(o.result(score, "Compare probability-weighted retained hand options after native draw/bottom counts, payment and readiness"));
        }
        if behavior_id == "group.imperial-telepaths" && ["sponsor", "activate"].contains(&action) {
            return Some(o.result_with(-100.0, "Unmodeled filtering opportunity: preserve cards without a safe known-deck estimate", None, Some("unmodeled")));
        }

        // assetOpportunity (lines 915-924)
        let assets = o.option.at("assetOpportunity");
        if !assets.arr().is_empty() {
            let values: Vec<f64> = assets
                .arr()
                .iter()
                .map(|q| {
                    if q.at("influenceCost").num() > own.at("availableInfluence").num() + own.at("temporaryInfluence").num() {
                        return -1000.0;
                    }
                    let next_agenda = self.card(q.at("sourceRef").s());
                    let saboteurs = q.at("kind").is("saboteurs");
                    let recruit_value = |r: &Value, after: bool| -> f64 {
                        let (card_key, price_key) = if after { ("afterCard", "afterCost") } else { ("beforeCard", "beforeCost") };
                        let direct = r.at(card_key);
                        let card = if direct.has() { Some(direct) } else { self.card(r.at("cardRef").s()) };
                        let price = r.at(price_key);
                        match card {
                            Some(card) if price.has() => {
                                let factors = if card.at("primaryType").is("fleet") {
                                    let plans: Vec<&Value> = match next_agenda {
                                        Some(agenda) if after && !saboteurs => vec![agenda],
                                        _ => self.agendas.clone(),
                                    };
                                    self.fleet_factors(card, price.num(), Some(plans.as_slice()))
                                } else {
                                    self.recruitment_factors(card, price.num())
                                };
                                js::max(0.0, js::fsum(&factors))
                            }
                            _ => 0.0,
                        }
                    };
                    let changes: Vec<f64> = q.at("recruits").arr().iter().map(|r| recruit_value(r, true) - recruit_value(r, false)).collect();
                    let recruitment = js::max_of(std::iter::once(0.0).chain(changes.iter().copied()))
                        + js::min_of(std::iter::once(0.0).chain(changes.iter().copied()));
                    let excluded: Vec<&Value> = q.at("before").arr().iter().chain(q.at("after").arr().iter()).collect();
                    let impact = if q.at("impact").truthy() {
                        self.board_opportunity_value(&without_conflicts(q.at("impact"), &excluded), false)
                    } else {
                        0.0
                    };
                    let council = if q.at("councilVotes").has() { q.at("councilVotes").clone() } else { json!([]) };
                    self.opportunity_value(q.at("power"), q.at("rating"))
                        + self.opportunity_plans_value(q.at("after"))
                        - self.opportunity_plans_value(q.at("before"))
                        + recruitment * 0.65
                        + impact
                        - self.council_vote_loss(&council)
                        - self.spending_cost(q.at("influenceCost").num(), true)
                        - (if q.at("rotationRef").truthy() { self.rotation_opportunity(q.at("rotationRef").s(), None) } else { 0.0 })
                        - (if q.at("recurring").truthy() { 8.0 } else { self.rotation_opportunity(q.at("sourceRef").s(), None) + 3.0 })
                })
                .collect();
            let reason = if assets.arr().iter().any(|q| !q.at("councilVotes").arr().is_empty()) {
                "Compare native war opportunities against conditional lost council-vote leverage, costs and readiness"
            } else {
                "Compare native war income, legal fleet recruitment and conflict denial against lost agenda value, payment and readiness"
            };
            return Some(o.result(js::max_of(values.iter().copied()), reason));
        }

        if ["agenda.war-footing", "agenda.total-war", "group.saboteurs"].contains(&behavior_id) && ["sponsor", "activate"].contains(&action) {
            return Some(o.result_with(-100.0, "Unmodeled asset opportunity: preserve resources without a supported native outcome", None, Some("unmodeled")));
        }

        // eventOpportunity, contextualControl, nextConflictPlan (lines 926-928)
        let event = o.option.at("eventOpportunity");
        if event.truthy() {
            let reason = if event.at("kind").is("conscription") {
                "Weight native useful-entry outcomes by known remaining eligible copies, pricing power loss and unrest"
            } else {
                "Compare known native opportunities prevented for every player against our own losses and event cost"
            };
            return Some(o.result(self.event_opportunity_score(event), reason));
        }
        let contextual = o.option.at("contextualControl");
        if contextual.truthy() {
            let score = js::max_of(std::iter::once(-1000.0).chain(contextual.arr().iter().map(|q| self.control_score(q).num())));
            return Some(o.result(score, "Compare native current conflict, protection and recruitment consequences against payment, Chaos and lost readiness"));
        }
        let next_plan = o.option.at("nextConflictPlan");
        if next_plan.truthy() {
            return Some(o.result(
                self.next_conflict_score(next_plan),
                "Value only additional feasible held conflicts with disjoint current participants and no known next-turn ban",
            ));
        }

        // damageAllocation (line 929)
        let damage = o.option.at("damageAllocation");
        if damage.truthy() {
            let target = self.card(damage.at("targetRef").s());
            let target_value = target.map_or(0.0, |t| self.agent.value(t));
            let ours = damage.at("seatId") == recipient;
            let amount = damage.at("amount").num();
            let neutralizes = damage.at("damage").num() + amount >= damage.at("threshold").num();
            let cost = amount * (1.0 + js::min(5.0, target_value / 4.0)) + (if neutralizes { 40.0 + target_value * 5.0 } else { 0.0 });
            let value = (if ours { -cost } else { cost })
                + (if !neutralizes && ours { amount / js::max(1.0, damage.at("remaining").num()) } else { 0.0 });
            return Some(o.result(
                value,
                "Allocate native remaining damage against each recipient's current damage, threshold, ownership and board value",
            ));
        }

        None
    }
}
