//! heuristic-agent.ts lines 930-998: rank's per-option scorer.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

impl<'a> Ctx<'a> {
    // ts: rank's per-option scorer (heuristic-agent.ts lines 930-998)
    pub(crate) fn options_2(&self, o: &Opt<'a>) -> Option<Scored> {
        let view = self.view;
        let own = self.own;
        let option = o.option;
        let action = o.action;
        let behavior = &o.behavior;
        let flag = |c: bool| f64::from(u8::from(c));
        let sum_values = |v: &Value| v.obj().map_or(0.0, |map| map.values().fold(0.0, |acc, x| acc + x.or(0.0)));

        if ["character.shal-mayan", "event.hour-of-the-wolf"].contains(&behavior.at("id").s()) && ["activate", "play"].contains(&action) {
            return Some(o.result_with(-100.0, "Unmodeled ready action: preserve resources without a safe native current opportunity", None, Some("unmodeled")));
        }

        let fixed = option.at("fixedSupport").arr();
        if !fixed.is_empty() {
            let score = js::max_of(fixed.iter().map(|q| self.fixed_support_score(q).num()));
            return Some(o.result(score, "Price native fixed support and a disclosed recurring conflict plan against payment and readiness"));
        }

        let aftermath = option.at("aftermathDevelopment").arr();
        if !aftermath.is_empty() {
            let score = js::max_of(aftermath.iter().map(|q| self.aftermath_development_score(q).num()));
            return Some(o.result(score, "Value native permanent ability gains, promotion savings and completed Inner Circle entry"));
        }

        let replaced;
        let investment: &Value = if action == "replace" {
            replaced = self.bh(self.card(option.at("replacement").at("incomingRef").s()));
            &replaced
        } else {
            behavior
        };
        if own.at("influenceRating").num() < self.agent.settings.ranking.income_goal
            && ((["play", "sponsor", "replace"].contains(&action) && self.agent.influence_investment(investment))
                || (action == "retrieve-card" && behavior.at("character").at("retrievalAction").at("name").is("The Eye")))
        {
            return Some(o.result(-100.0, "Build to influence rating ten before committing another influence-development card"));
        }

        if action == "play" && behavior.at("id").is("event.you-are-not-ready") {
            let cancels = option.at("targetRefs").arr().iter().map(|id| self.cancel_value(id.s()).num());
            let score = js::max_of(std::iter::once(-20.0).chain(cancels));
            return Some(o.result(score, "Cancel a publicly winning rival conflict, pricing elder escalation"));
        }

        let source = self.decision.at("sourceRef");
        if source.truthy() && self.bh(self.card(source.s())).at("id").is("event.you-are-not-ready") {
            let score = self.cancel_value(o.id).num();
            return Some(o.result(score, "Select the threatening rival conflict for cancellation"));
        }

        if option.at("hateCrime").truthy() {
            let plans: Vec<Value> = option.at("hateCrime").arr().iter().map(|q| self.hate_plan(q, None)).filter(|p| p.truthy()).collect();
            // Stable first-maximum of `value - margin / 4`, as `sort(...)[0]` picks it.
            let key = |p: &Value| p.at("value").num() - p.at("margin").num() / 4.0;
            let mut best: Option<&Value> = None;
            for plan in &plans {
                match best {
                    None => best = Some(plan),
                    Some(current) if key(plan) > key(current) => best = Some(plan),
                    Some(_) => {}
                }
            }
            let score = match best {
                Some(plan) => 25.0 + plan.at("value").num() - plan.at("margin").num() / 4.0,
                None => -20.0,
            };
            return Some(o.result(score, "Price reachable native Hate Crime outcomes, including own Babylon-dependent power"));
        }

        if self.decision.at("hateCrime").truthy() {
            let quote = self.decision.at("hateCrime").arr().iter().find(|q| o.id == format!("char-target:{}", q.at("targetRef").s()).as_str());
            let plan = quote.map(|q| self.hate_plan(q, None)).filter(|p| p.truthy());
            let score = match plan {
                Some(plan) => 25.0 + plan.at("value").num() - plan.at("margin").num() / 4.0,
                None => -20.0,
            };
            return Some(o.result(score, "Select the legal Hate Crime target with a worthwhile reachable outcome"));
        }

        if action == "declare" && behavior.at("id").is("conflict.hate-crime") {
            return Some(o.result(-100.0, "Withhold Hate Crime without a public native outcome quote"));
        }

        let reversals = option.at("reversalChoices").arr();
        if !reversals.is_empty() {
            let victory = view.at("manifest").at("victoryPower").num();
            let values: Vec<f64> = reversals
                .iter()
                .map(|quote| {
                    if !quote.at("fullyModeled").truthy() || quote.at("influenceCost").num() > own.at("availableInfluence").num() {
                        return -100.0;
                    }
                    let mut benefit = 0.0;
                    for effect in quote.at("effects").arr() {
                        let recipient = view.at("factions").arr().iter().find(|f| f.at("seatId") == effect.at("seatId"));
                        let ours = effect.at("seatId") == view.at("recipient");
                        let sign = if ours { 1.0 } else { -1.0 };
                        let kind = effect.at("kind");
                        let amount = effect.at("amount").num();
                        if kind.is("influence") || kind.is("power") {
                            benefit += sign * amount * (if kind.is("influence") { 24.0 } else { 18.0 });
                            if recipient.is_some_and(|r| {
                                !ours && r.at("power").num() >= victory && amount < 0.0 && r.at("power").num() + amount < victory
                            }) {
                                benefit += 180.0;
                            }
                        } else if kind.is("mark") && effect.at("mark").truthy() {
                            let mark = effect.at("mark").s();
                            let seat = effect.at("seatId");
                            let faction_cards: Vec<&Value> = view
                                .at("cards")
                                .arr()
                                .iter()
                                .filter(|c| {
                                    !c.at("hidden").truthy()
                                        && c.at("controllerSeat") == seat
                                        && ["support", "innerCircle", "agenda"].contains(&c.at("zone").s())
                                })
                                .collect();
                            let total = faction_cards.iter().fold(0.0, |acc, c| acc + c.at("marks").at(mark).or(0.0));
                            let target = faction_cards.iter().copied().find(|c| c.at("viewRef") == effect.at("targetRef"));
                            let mut power_delta = 0.0;
                            for agenda in faction_cards.iter().filter(|c| c.at("zone").is("agenda")) {
                                let agenda_behavior = self.agent.behavior(agenda);
                                let plan = agenda_behavior.at("agenda");
                                let per_faction = plan.at("powerPerFactionMark");
                                if per_faction.at("mark").is(mark) {
                                    let per = per_faction.at("per").num();
                                    power_delta += (js::max(0.0, total + amount) / per).floor() - (total / per).floor();
                                }
                                if plan.at("powerPerCharacterWithMark").is(mark)
                                    && let Some(target) = target {
                                        let before = target.at("marks").at(mark).or(0.0);
                                        power_delta += flag(before + amount > 0.0) - flag(before > 0.0);
                                    }
                            }
                            benefit += sign * (power_delta * 30.0 + amount * 4.0);
                            if !ours
                                && recipient.is_some_and(|r| {
                                    r.at("power").num() >= victory && power_delta < 0.0 && r.at("power").num() + power_delta < victory
                                })
                            {
                                benefit += 180.0;
                            }
                        } else if kind.is("elder") {
                            // Elder influence is shared. Do not count its removal as damage to
                            // the event's player, or erase the known cost to our own elder plan.
                            let mark_value = effect.at("mark");
                            let invested = self
                                .agendas
                                .iter()
                                .any(|c| self.agent.behavior(c).at("agenda").at("powerPerFactionMark").at("mark") == mark_value);
                            if invested {
                                benefit += amount * 3.0;
                            }
                        } else if kind.is("damage") {
                            let target = if effect.at("targetRef").truthy() { self.card(effect.at("targetRef").s()) } else { None };
                            // Undoing damage does not itself undo neutralization. Do not promise a restored action.
                            let weight = if target.is_some_and(|t| t.at("neutralized").truthy()) { 3.0 } else { 12.0 };
                            benefit -= sign * amount * weight;
                        }
                    }
                    benefit - self.spending_cost(quote.at("influenceCost").num(), true) - 12.0
                })
                .collect();
            return Some(o.result(js::max_of(values), "Reverse understood public effects when recovery or rival denial outweighs payment and card cost"));
        }

        if option.at("replacement").truthy() {
            let quote = option.at("replacement");
            let old = self.card(quote.at("targetRef").s());
            let incoming = self.card(quote.at("incomingRef").s());
            let plans = quote.at("plans").arr();
            if !plans.is_empty() && quote.at("fullyModeled").truthy() && quote.at("influenceCost").num() <= own.at("availableInfluence").num() {
                let score = js::max_of(plans.iter().map(|plan| self.agent.complex_replacement_score(self.input, quote, plan)));
                return Some(o.result(
                    score,
                    "Value native public replacement plans, including transfer losses, foreign recipients and victory restrictions",
                ));
            }

            let fully = quote.at("fullyModeled").truthy();
            // `influenceCost > availableInfluence` (NaN compares false, as in JavaScript).
            let unaffordable = quote.at("influenceCost").num() > own.at("availableInfluence").num();
            let (old, incoming) = match (old, incoming) {
                (Some(old), Some(incoming))
                    if fully
                        && !unaffordable
                        && old.at("controllerSeat") == view.at("recipient") =>
                {
                    (old, incoming)
                }
                _ => {
                    return Some(o.result_with(
                        -100.0,
                        "Preserve an unmodeled replacement or an unaffordable upgrade",
                        None,
                        Some(if fully { "modeled" } else { "unmodeled" }),
                    ));
                }
            };
            let old_definition = if old.at("definitionId").truthy() { self.agent.definition(old.at("definitionId").s()) } else { super::null() };
            let next = if incoming.at("definitionId").truthy() { self.agent.definition(incoming.at("definitionId").s()) } else { super::null() };
            let incoming_behavior = self.agent.behavior(incoming);
            let rule = incoming_behavior.at("character");
            let printed = |d: &Value| if d.truthy() { sum_values(d.at("printedAbilities")) } else { 0.0 };
            let discounted = quote.at("discountedDefinitionIds").arr();
            let discounts = view.at("ownDeckList").at("cards").arr().iter().fold(0.0, |acc, e| {
                let included = discounted.iter().any(|id| id == e.at("definitionId"));
                let add = if included { e.at("count").num() } else { 0.0 };
                acc + add
            });
            let cap = rule.at("sponsorDiscountWhileLeading").at("normal");
            let discount_size = if cap.has() {
                cap.num()
            } else if rule.at("traitCostDiscountPerMark").truthy() {
                let trait_mark = rule.at("traitCostDiscountPerMark").at("mark").s();
                let old_count = old.at("marks").at(trait_mark).or(0.0);
                let next_count = if next.truthy() {
                    let count = next.at("printedMarks").at(trait_mark);
                    if count.truthy() { count.num() } else { 0.0 }
                } else {
                    0.0
                };
                old_count + next_count + flag(old_count > 0.0)
            } else {
                0.0
            };
            let permanent = js::max(-10.0, printed(&next) - printed(&old_definition)) * 6.0;
            let recruitment = js::min(4.0, discounts) * js::min(3.0, discount_size) * 8.0;
            let printed_marks = if next.truthy() { sum_values(next.at("printedMarks")) * 7.0 } else { 0.0 };
            let influence = -self.spending_cost(quote.at("influenceCost").num(), true);
            let leadership = -quote.at("lostLeadership").num() * 35.0;
            let participation = -quote.at("lostCommitments").num() * 90.0;
            let action_cost = -8.0;
            let parts = [permanent, recruitment, printed_marks, influence, leadership, participation, action_cost];
            let total = parts.iter().fold(0.0, |acc, v| acc + v);
            let factors = js::factors(&[
                ("permanentAbilities", permanent),
                ("recruitmentPlan", recruitment),
                ("printedMarks", printed_marks),
                ("influenceOpportunity", influence),
                ("leadershipDisruption", leadership),
                ("participationDisruption", participation),
                ("actionCost", action_cost),
            ]);
            return Some(o.result_with(
                total,
                "Upgrade retained assets for permanent abilities and submitted recruitment plans, pricing lost duties",
                Some(factors),
                None,
            ));
        }

        None
    }
}
