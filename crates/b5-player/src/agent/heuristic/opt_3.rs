//! heuristic-agent.ts lines 999-1099: rank's per-option scorer, from the mark search branch to the
//! mark development choices.
use super::js::{self, Js, n};
use super::{Ctx, Opt, Scored};
use serde_json::{Value, json};
use std::collections::HashMap;

impl<'a> Ctx<'a> {
    // ts: rank's per-option scorer (markSearch through markDevelopmentChoices)
    pub(crate) fn options_3(&self, o: &Opt<'a>) -> Option<Scored> {
        let recipient = self.view.at("recipient");

        let quote = o.option.at("markSearch");
        if quote.truthy() {
            let mark = quote.at("mark");
            let total = quote.at("factionTotal").num();
            let remaining = total - quote.at("amount").num();
            let power_loss = self.agendas.iter().fold(0.0, |acc, c| {
                let behavior = self.agent.behavior(c);
                let plan = behavior.at("agenda").at("powerPerFactionMark");
                let lost = if plan.at("mark") == mark {
                    (total / plan.at("per").num()).floor() - (remaining / plan.at("per").num()).floor()
                } else {
                    0.0
                };
                acc + lost
            });
            let broken = |effect: &Value| -> bool {
                let gate = self.mark_gate(effect);
                gate.at("mark") == mark && gate.at("amount").num() <= total && gate.at("amount").num() > remaining
            };
            let held_gate = self.view.at("hand").arr().iter().any(|c| {
                let behavior = self.agent.behavior(c);
                broken(&behavior)
            });
            let pool: Vec<&Value> = if self.remaining_entries.has() {
                self.remaining_entries.arr().iter().collect()
            } else {
                self.deck_entries.iter().collect()
            };
            let future_gate = pool.iter().copied().any(|e| broken(e.at("effect")));
            // Estimate possibilities from submitted composition minus publicly visible copies.
            let printed = |e: &Value| e.at("definition").at("printedMarks").at(mark.s()).or(0.0) > 0.0;
            let gate_marks = |e: &Value| self.mark_gate(e.at("effect")).at("mark") == mark;
            let owned_copies = |e: &Value| {
                self.card_by_ref
                    .values()
                    .filter(|c| {
                        !c.at("hidden").truthy()
                            && c.at("controllerSeat") == recipient
                            && !c.at("zone").is("deck")
                            && c.at("definitionId") == e.at("definitionId")
                    })
                    .count() as f64
            };
            let possible = if self.remaining_entries.has() {
                self.remaining_entries.arr().iter().any(|e| printed(e) || gate_marks(e))
            } else {
                self.deck_entries.iter().any(|e| (printed(e) || gate_marks(e)) && e.at("count").num() > owned_copies(e))
            };
            let useful = self.useful_hand_count(None, &json!({"mark": mark, "remaining": n(remaining)}));
            let holder = if quote.at("holderRef").truthy() { self.card(quote.at("holderRef").s()) } else { None };
            let expected_acquisition = if possible && self.view.at("deckCounts").at(recipient.s()).or(0.0) > 0.0 {
                js::max(0.0, 34.0 - useful * 6.0)
            } else {
                0.0
            };
            let agenda_power_loss = -power_loss * 40.0;
            let entry_gate_loss = if held_gate {
                -45.0
            } else if future_gate {
                -10.0
            } else {
                0.0
            };
            let resource_reserve = if remaining < 2.0 { -40.0 } else { -8.0 };
            let host_mark_loss = if holder.is_some_and(|h| h.at("marks").at(mark.s()).or(0.0) == 1.0) { -4.0 } else { 0.0 };
            let action_cost = -5.0;
            let score = [expected_acquisition, agenda_power_loss, entry_gate_loss, resource_reserve, host_mark_loss, action_cost]
                .iter()
                .fold(0.0, |acc, v| acc + *v);
            let factors = js::factors(&[
                ("expectedAcquisition", expected_acquisition),
                ("agendaPowerLoss", agenda_power_loss),
                ("entryGateLoss", entry_gate_loss),
                ("resourceReserve", resource_reserve),
                ("hostMarkLoss", host_mark_loss),
                ("actionCost", action_cost),
            ]);
            return Some(o.result_with(
                score,
                "Search with surplus marks when hand utility is low, pricing held prerequisites above possible future gates",
                Some(factors),
                None,
            ));
        }

        let q = o.option.at("currencyAftermath");
        if q.truthy() {
            let own_gain = q.at("rating").arr().iter().find(|p| p.at("seatId") == recipient);
            let mut value = self.opportunity_value(q.at("power"), q.at("rating")) - self.spending_cost(q.at("influenceCost").num(), true) - 8.0;
            if own_gain.is_some_and(|g| g.at("after").num() > g.at("before").num() && g.at("before").num() < 10.0)
                && !q.at("winners").arr().iter().any(|w| w == recipient)
            {
                value -= 70.0;
            }
            apply_losses(self, &mut value, q.at("losses"));
            apply_winner_shifts(self.view, &mut value, q.at("beforeWinners"), q.at("winners"));
            return Some(o.result(
                value,
                "Compare native aftermath influence, power and victory eligibility, preserving early income until ten",
            ));
        }
        if matches!(behavior_id(self, o).as_str(), "aftermath.loss-of-face" | "aftermath.what-were-you-thinking" | "aftermath.twisting-the-knife") {
            return Some(o.result_with(
                -100.0,
                "Unmodeled currency aftermath: preserve the card without a safe native outcome",
                None,
                Some("unmodeled"),
            ));
        }

        let q = o.option.at("abilityAftermath");
        if q.truthy() {
            let mut value = self.opportunity_value(q.at("power"), q.at("rating")) + self.opportunity_plans_value(q.at("after"))
                - self.opportunity_plans_value(q.at("before"))
                - self.spending_cost(q.at("influenceCost").num(), true)
                - 8.0;
            apply_losses(self, &mut value, q.at("losses"));
            apply_winner_shifts(self.view, &mut value, q.at("beforeWinners"), q.at("winners"));
            let future = q.at("future");
            if future.truthy() {
                let before_best = best_plan_value(self, future.at("before"));
                let after_best = best_plan_value(self, future.at("after"));
                let held = after_best - before_best;
                let draws: HashMap<&str, f64> = future
                    .at("draws")
                    .arr()
                    .iter()
                    .map(|d| {
                        let gain = js::max(after_best, best_plan_value(self, d.at("after")))
                            - js::max(before_best, best_plan_value(self, d.at("before")));
                        (d.at("definitionId").s(), gain)
                    })
                    .collect();
                let (demand, total) = future_demand(self, self.remaining_entries.arr());
                let expected = if total != 0.0 && !total.is_nan() {
                    demand
                        .iter()
                        .fold(0.0, |acc, (e, count)| acc + *count * draws.get(e.at("definitionId").s()).copied().unwrap_or(held))
                        / total
                } else {
                    held
                };
                value += js::min(120.0, js::max(held, expected)) * 0.5;
            }
            return Some(o.result(
                value,
                "Compare native permanent-ability consequences, committed rewards and conditional known-resource plans without a static stat bonus",
            ));
        }
        if matches!(
            behavior_id(self, o).as_str(),
            "aftermath.part-lead-1" | "aftermath.part-int-1" | "aftermath.part-dip-1" | "aftermath.part-psi-2" | "aftermath.part-assistant-dip-2"
        ) {
            return Some(o.result_with(
                -100.0,
                "Unmodeled participant improvement: preserve the card without a supported native consequence",
                None,
                Some("unmodeled"),
            ));
        }

        let elder = o.option.at("elderDevelopment");
        if !elder.arr().is_empty() {
            let (demand, total) = future_demand(self, self.remaining_entries.arr());
            let values: Vec<f64> = elder
                .arr()
                .iter()
                .map(|q| {
                    let invalid_target = match self.card(q.at("targetRef").s()) {
                        None => true,
                        Some(target) => target.at("hidden").truthy() || target.at("controllerSeat") != recipient,
                    };
                    let available = self.own.at("availableInfluence").num() + self.own.at("temporaryInfluence").num();
                    if invalid_target || q.at("influenceCost").num() > available {
                        return -1000.0;
                    }
                    let mut value = self.opportunity_value(q.at("power"), q.at("rating")) + self.opportunity_plans_value(q.at("after"))
                        - self.opportunity_plans_value(q.at("before"))
                        - self.spending_cost(q.at("influenceCost").num(), true)
                        - 8.0;
                    apply_losses(self, &mut value, q.at("losses"));
                    apply_winner_shifts(self.view, &mut value, q.at("beforeWinners"), q.at("winners"));
                    let mark = q.at("mark");
                    let (marks_before, marks_after) = (q.at("marksBefore").num(), q.at("marksAfter").num());
                    let hand_best = js::max_of(std::iter::once(0.0).chain(
                        self.view
                            .at("hand")
                            .arr()
                            .iter()
                            .filter(|c| c.at("viewRef") != self.decision.at("sourceRef") && !c.at("viewRef").is(o.r#ref))
                            .map(|c| gate_progress(self, &self.agent.behavior(c), mark, marks_before, marks_after)),
                    ));
                    value += hand_best;
                    if total != 0.0 && !total.is_nan() {
                        let sum = demand.iter().fold(0.0, |acc, (e, count)| {
                            acc + *count * gate_progress(self, e.at("effect"), mark, marks_before, marks_after)
                        });
                        value += sum / total * 0.5;
                    }
                    value
                })
                .collect();
            return Some(o.result(
                js::max_of(values),
                "Compare native mark-aftermath power, legal opportunities and victory eligibility using held gates and known remaining demand",
            ));
        }
        if matches!(behavior_id(self, o).as_str(), "aftermath.the-long-night" | "aftermath.vorlons-ascendent") {
            return Some(o.result_with(
                -100.0,
                "Unmodeled mark aftermath: preserve the card without a supported native target outcome",
                None,
                Some("unmodeled"),
            ));
        }

        let q = o.option.at("ambassadorOffer");
        if q.truthy() {
            let (demand, total) = future_demand(self, self.remaining_entries.arr());
            let cases: Vec<(Option<bool>, f64)> = q
                .at("cases")
                .arr()
                .iter()
                .map(|case| {
                    let accept = match case.at("accept") {
                        Value::Bool(flag) => Some(*flag),
                        Value::Null | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => None,
                    };
                    (accept, ambassador_case_value(self, q, &demand, total, case))
                })
                .collect();
            let groups: Vec<f64> = [false, true]
                .into_iter()
                .filter_map(|accept| {
                    let values: Vec<f64> = cases.iter().filter(|(flag, _)| *flag == Some(accept)).map(|(_, value)| *value).collect();
                    (!values.is_empty()).then(|| js::min_of(values))
                })
                .collect();
            let stage_cost = if q.at("stage").is("play") { 8.0 } else { 0.0 };
            return Some(o.result(
                js::max_of(groups) - stage_cost,
                "Compare native optional mark outcomes and victory eligibility across every modeled response, using held gates and known remaining demand",
            ));
        }
        if o.behavior.at("event").at("ambassadorMarkOffer").truthy() && o.action == "play" {
            return Some(o.result_with(
                -100.0,
                "Unmodeled mark offers: preserve the event without complete public response scenarios",
                None,
                Some("unmodeled"),
            ));
        }
        if o.id == "accept"
            && o.option.at("markDevelopmentChoices").arr().iter().any(|q| {
                q.at("rotationRef") == self.own.at("ambassadorViewRef") && matches!(q.at("mark").s(), "shadow" | "vorlon")
            })
        {
            return Some(o.result_with(
                -100.0,
                "Unmodeled legacy ambassador offer: decline without native response scenarios",
                None,
                Some("unmodeled"),
            ));
        }

        let choices = o.option.at("markDevelopmentChoices").arr();
        if !choices.is_empty() {
            let active: Vec<Value> = self.agendas.iter().map(|c| self.agent.behavior(c).at("agenda").clone()).collect();
            let values: Vec<f64> = choices
                .iter()
                .map(|quote| {
                    let target = match self.card(quote.at("targetRef").s()) {
                        Some(target) if !target.at("hidden").truthy() && target.at("controllerSeat") == recipient => target,
                        _ => return -100.0,
                    };
                    let amount = quote.at("amount").num();
                    if amount <= 0.0 || quote.at("influenceCost").num() > self.own.at("availableInfluence").num() {
                        return -100.0;
                    }
                    let mark = quote.at("mark");
                    let total = if quote.at("factionTotal").has() {
                        quote.at("factionTotal").num()
                    } else {
                        self.mine.iter().fold(0.0, |acc, c| acc + c.at("marks").at(mark.s()).or(0.0))
                    };
                    let power = active.iter().fold(0.0, |acc, agenda| {
                        let plan = agenda.at("powerPerFactionMark");
                        let per_faction = if plan.at("mark") == mark {
                            ((total + amount) / plan.at("per").num()).floor() - (total / plan.at("per").num()).floor()
                        } else {
                            0.0
                        };
                        let per_character = if agenda.at("powerPerCharacterWithMark") == mark && !target.at("marks").at(mark.s()).truthy() {
                            1.0
                        } else {
                            0.0
                        };
                        acc + per_faction + per_character
                    });
                    let unlocks = self
                        .deck_entries
                        .iter()
                        .filter(|entry| {
                            let need = self.mark_gate(entry.at("effect"));
                            need.at("mark") == mark
                                && total < need.at("amount").num()
                                && total + amount >= need.at("amount").num()
                        })
                        .fold(0.0, |acc, entry| acc + entry.at("count").num());
                    let held_progress = self.view.at("hand").arr().iter().any(|c| {
                        let behavior = self.agent.behavior(c);
                        let need = self.mark_gate(&behavior);
                        need.at("mark") == mark && need.at("amount").num() > total
                    });
                    let future_progress = self.deck_entries.iter().any(|e| {
                        let need = self.mark_gate(e.at("effect"));
                        need.at("mark") == mark && need.at("amount").num() > total
                    });
                    let future_plan = self.deck_entries.iter().any(|entry| {
                        let agenda = entry.at("effect").at("agenda");
                        agenda.at("powerPerFactionMark").at("mark") == mark || agenda.at("powerPerCharacterWithMark") == mark
                    });
                    let active_plan = active.iter().any(|agenda| {
                        agenda.at("powerPerFactionMark").at("mark") == mark || agenda.at("powerPerCharacterWithMark") == mark
                    });
                    let globals = self.view.at("globals");
                    let elder_risk = if matches!(mark.s(), "shadow" | "vorlon")
                        && !globals.at("shadowWar").truthy()
                        && (if mark.s() == "shadow" { globals.at("shadowInfluence") } else { globals.at("vorlonInfluence") }).num() >= 18.0
                    {
                        35.0
                    } else {
                        0.0
                    };
                    let spend = self.spending_cost(quote.at("influenceCost").num(), true);
                    let rotation = if quote.at("rotationRef").truthy() { self.rotation_opportunity(quote.at("rotationRef").s(), None) } else { 0.0 };
                    let own_power = self.own.at("power").num() + power;
                    let victory_bonus = power > 0.0 && own_power >= self.view.at("manifest").at("victoryPower").num() && own_power > self.leader;
                    power * 30.0
                        + js::min(4.0, unlocks) * 12.0
                        + (if held_progress {
                            32.0
                        } else if future_progress {
                            20.0
                        } else {
                            0.0
                        })
                        + (if active_plan {
                            22.0
                        } else if future_plan && total < 4.0 {
                            14.0
                        } else {
                            0.0
                        })
                        - spend
                        - rotation
                        - 8.0
                        - elder_risk
                        + (if victory_bonus { 180.0 } else { 0.0 })
                })
                .collect();
            return Some(o.result(
                js::max_of(values),
                "Develop the submitted deck's mark gates and agenda power, pricing the card and elder escalation",
            ));
        }

        None
    }
}

/// The current option's behavior id, or the id of the card that the decision's source names
/// (`behavior?.id ?? this.behavior(cardByRef.get(decision.sourceRef ?? ""))?.id ?? ""`).
fn behavior_id(ctx: &Ctx<'_>, o: &Opt<'_>) -> String {
    if o.behavior.at("id").has() {
        return o.behavior.at("id").s().to_owned();
    }
    let source = ctx.bh(ctx.card(ctx.decision.at("sourceRef").s()));
    source.at("id").s().to_owned()
}

/// The `value -= ...` term of one lost card in `q.losses`.
fn loss_cost(ctx: &Ctx<'_>, loss: &Value) -> f64 {
    let card_value = ctx.card(loss.at("ref").s()).map_or(0.0, |card| ctx.agent.value(card));
    let neutralized = if loss.at("neutralized").truthy() { 25.0 + card_value * 4.0 } else { 0.0 };
    let removed = if loss.at("removed").truthy() { card_value * 5.0 } else { 0.0 };
    loss.at("damage").num() * 5.0 + neutralized + removed
}

/// `for (const loss of losses) value -= ...`.
fn apply_losses(ctx: &Ctx<'_>, value: &mut f64, losses: &Value) {
    for loss in losses.arr() {
        *value -= loss_cost(ctx, loss);
    }
}

/// The influence and victory-eligibility shifts when a seat's winner status changes.
fn apply_winner_shifts(view: &Value, value: &mut f64, before: &Value, after: &Value) {
    for seat in view.at("factions").arr() {
        let id = seat.at("seatId");
        let was = before.arr().iter().any(|w| w == id);
        let is = after.arr().iter().any(|w| w == id);
        if was != is {
            let mine = id == view.at("recipient") || seat.at("partner").truthy();
            *value += match (mine, is) {
                (true, true) => 700.0,
                (true, false) => -900.0,
                (false, true) => -900.0,
                (false, false) => 300.0,
            };
        }
    }
}

/// `progress(effect, before, after)`: the mark gate progress of one effect across a mark change.
fn gate_progress(ctx: &Ctx<'_>, effect: &Value, mark: &Value, before: f64, after: f64) -> f64 {
    let gate = ctx.mark_gate(effect);
    if !gate.truthy() || gate.at("mark") != mark || gate.at("amount").num() <= 0.0 {
        return 0.0;
    }
    let amount = gate.at("amount").num();
    (js::min(after, amount) - js::min(before, amount)) / amount * 24.0 + if before < amount && after >= amount { 12.0 } else { 0.0 }
}

/// `future` and its `total`: the remaining pool entries with their counts, after the known top card
/// or the known fixed positions.
fn future_demand<'v>(ctx: &Ctx<'_>, pool: &'v [Value]) -> (Vec<(&'v Value, f64)>, f64) {
    let positions = ctx.deck_knowledge.at("knownPositions").arr();
    let top = positions.iter().find(|p| p.at("position").num() == 0.0);
    let mut fixed: HashMap<&str, f64> = HashMap::new();
    for p in positions {
        *fixed.entry(p.at("definitionId").s()).or_insert(0.0) += 1.0;
    }
    let future: Vec<(&'v Value, f64)> = match top {
        Some(top) => pool.iter().filter(|e| e.at("definitionId") == top.at("definitionId")).map(|e| (e, 1.0)).collect(),
        None => pool
            .iter()
            .map(|e| {
                let taken = fixed.get(e.at("definitionId").s()).copied().unwrap_or(0.0);
                (e, js::max(0.0, e.at("count").num() - taken))
            })
            .collect(),
    };
    let total = future.iter().fold(0.0, |acc, (_, count)| acc + count);
    (future, total)
}

/// `Math.max(0, ...plans.map(p => opportunityPlansValue(p.opportunities) - spendingCost(p.influenceCost, false) - (p.fleetRef ? 3 : 0)))`.
fn best_plan_value(ctx: &Ctx<'_>, plans: &Value) -> f64 {
    js::max_of(std::iter::once(0.0).chain(plans.arr().iter().map(|plan| {
        ctx.opportunity_plans_value(plan.at("opportunities"))
            - ctx.spending_cost(plan.at("influenceCost").num(), false)
            - (if plan.at("fleetRef").truthy() { 3.0 } else { 0.0 })
    })))
}

/// `caseValue` of an ambassador offer: a case's own outcome, or the chooser's best or worst response.
fn ambassador_case_value(ctx: &Ctx<'_>, q: &Value, demand: &[(&Value, f64)], total: f64, c: &Value) -> f64 {
    let responses = c.at("responses");
    if responses.truthy() {
        let options = responses.at("options").arr();
        if options.is_empty() {
            return -1000.0;
        }
        let values: Vec<f64> = options
            .iter()
            .map(|option| ambassador_case_value(ctx, q, demand, total, option.at("quote")))
            .collect();
        return if responses.at("chooserSeat") == ctx.view.at("recipient") { js::max_of(values) } else { js::min_of(values) };
    }
    let rotation = c.at("rotationRef");
    let rotation_value = if rotation.truthy() { ctx.rotation_opportunity(rotation.s(), None) } else { 0.0 };
    let mut value = ctx.opportunity_value(c.at("power"), c.at("rating")) - ctx.spending_cost(c.at("influenceCost").num(), true) - rotation_value;
    apply_losses(ctx, &mut value, c.at("losses"));
    apply_winner_shifts(ctx.view, &mut value, q.at("beforeWinners"), c.at("winners"));
    let mark = q.at("mark");
    let (marks_before, marks_after) = (c.at("marksBefore").num(), c.at("marksAfter").num());
    value += js::max_of(std::iter::once(0.0).chain(
        ctx.view
            .at("hand")
            .arr()
            .iter()
            .map(|card| gate_progress(ctx, &ctx.agent.behavior(card), mark, marks_before, marks_after)),
    ));
    if total != 0.0 && !total.is_nan() {
        let sum = demand
            .iter()
            .fold(0.0, |acc, (e, count)| acc + *count * gate_progress(ctx, e.at("effect"), mark, marks_before, marks_after));
        value += sum / total * 0.5;
    }
    value
}
