//! heuristic-agent.ts lines 136-206: rank's closures.
use super::Ctx;
use super::js::{self, Js, n};
use serde_json::{Value, json};

impl<'a> Ctx<'a> {
    // ts: rank's `cost`
    pub(crate) fn cost(&self, card: &Value) -> f64 {
        let printed = card.at("printedCost");
        if printed.has() {
            return printed.num();
        }
        if card.at("definitionId").truthy() {
            self.agent.definition(card.at("definitionId").s()).at("printedCost").or(0.0)
        } else {
            0.0
        }
    }

    // ts: rank's `atWar`
    pub(crate) fn at_war(&self, rival: &Value) -> bool {
        let own = self.own;
        self.view.at("states").arr().iter().any(|state| {
            let parties = state.at("parties").arr();
            state.at("kind").is("war")
                && state.at("active") != &Value::Bool(false)
                && parties.iter().any(|p| p == own.at("race") || p == own.at("factionId"))
                && parties.iter().any(|p| p == rival.at("race") || p == rival.at("factionId"))
        })
    }

    // ts: rank's `outgoingTension`
    pub(crate) fn outgoing_tension(&self, rival: &Value) -> f64 {
        let own = self.own;
        self.view
            .at("tensions")
            .arr()
            .iter()
            .find(|t| {
                (t.at("from") == own.at("race") || t.at("from") == own.at("factionId"))
                    && (t.at("to") == rival.at("race") || t.at("to") == rival.at("factionId"))
            })
            .map_or(0.0, |t| t.at("value").or(0.0))
    }

    // ts: rank's `fleetStrength`
    pub(crate) fn fleet_strength(&self, seat: &str) -> f64 {
        self.view
            .at("cards")
            .arr()
            .iter()
            .filter(|c| {
                !c.at("hidden").truthy()
                    && c.at("controllerSeat").is(seat)
                    && ["support", "innerCircle"].contains(&c.at("zone").s())
                    && c.at("primaryType").is("fleet")
                    && !c.at("neutralized").truthy()
                    && !c.at("rotated").truthy()
            })
            .fold(0.0, |sum, c| sum + self.agent.ability(c, "military"))
    }

    // ts: rank's `warPressure`
    pub(crate) fn war_pressure(&self, rival: &Value) -> f64 {
        let own = self.own;
        if rival.at("seatId") == own.at("seatId")
            || rival.at("eliminated").truthy()
            || rival.at("race") == own.at("race")
            || self.at_war(rival)
            || self.preserve_lead
        {
            return 0.0;
        }
        let opposing = self.fleet_strength(rival.at("seatId").s());
        if self.our_military < 8.0
            || self.our_military < opposing + 5.0
            || (!self.war_income_agenda && !self.deck_war_plan && rival.at("power").num() < own.at("power").num() + 3.0)
        {
            return 0.0;
        }
        45.0 + js::min(15.0, self.our_military - opposing) + if self.war_income_agenda || self.deck_war_plan { 15.0 } else { 0.0 }
    }

    // ts: rank's `warEvent`
    pub(crate) fn war_event(&self, entry: &Value) -> Value {
        let behavior = self.agent.behavior(entry);
        let event = behavior.at("event");
        if event.at("target").is("faction") && event.at("ops").arr().iter().any(|op| op.at("op").is("declareWarState")) {
            event.clone()
        } else {
            Value::Null
        }
    }

    // ts: rank's `raidPressure`
    pub(crate) fn raid_pressure(&self, rival: &Value) -> f64 {
        if self.can_follow_raid_with_war && self.outgoing_tension(rival) == 4.0 { self.war_pressure(rival) } else { 0.0 }
    }

    // ts: rank's `participationStrength`
    pub(crate) fn participation_strength(&self, card: &Value, conflict: &Value, oppose: bool) -> f64 {
        let listed = conflict.at(if oppose { "oppositionAbilities" } else { "participationAbilities" });
        let abilities: Vec<&str> = if listed.has() {
            listed.arr().iter().map(|a| a.s()).collect()
        } else {
            vec![conflict.at("type").s()]
        };
        js::max_of(std::iter::once(0.0).chain(abilities.into_iter().map(|ability| self.agent.ability(card, ability))))
    }

    // ts: rank's `hateValue`
    pub(crate) fn hate_value(&self, quote: &Value, outcome: &Value) -> f64 {
        let view = self.view;
        let recipient = view.at("recipient");
        let victory = view.at("manifest").at("victoryPower").num();
        let mut value = outcome.at("power").arr().iter().fold(0.0, |acc, p| {
            let mine = p.at("seatId") == recipient;
            let (before, after) = (p.at("before").num(), p.at("after").num());
            acc + (after - before) * if mine { 40.0 } else { -14.0 }
                + if !mine && before >= victory && after < victory { 120.0 } else { 0.0 }
        });
        let target = self.card(quote.at("targetRef").s());
        if outcome.at("discardTarget").truthy()
            && let Some(target) = target.filter(|t| !t.at("hidden").truthy()) {
                let sign = if target.at("controllerSeat") == recipient { -1.0 } else { 1.0 };
                value += sign * (18.0 + js::min(24.0, self.agent.value(target) * 2.0));
            }
        value
    }

    // ts: rank's `hatePlan`. `maximum` defaults to supportCapacity - oppositionCapacity.
    pub(crate) fn hate_plan(&self, quote: &Value, maximum: Option<f64>) -> Value {
        let maximum = maximum.unwrap_or_else(|| quote.at("supportCapacity").num() - quote.at("oppositionCapacity").num());
        let mut plans: Vec<(f64, f64)> = quote
            .at("outcomes")
            .arr()
            .iter()
            .filter(|o| o.at("margin").num() <= maximum)
            .map(|o| (o.at("margin").num(), self.hate_value(quote, o)))
            .filter(|(_, value)| *value > 0.0)
            .collect();
        js::sort_by(&mut plans, |a, b| js::ord((b.1 - b.0 / 4.0) - (a.1 - a.0 / 4.0)));
        plans.first().map_or(Value::Null, |(margin, value)| json!({"margin": n(*margin), "value": n(*value)}))
    }

    // ts: rank's `printedMargins`
    pub(crate) fn printed_margins(&self, conflict: &Value) -> Vec<f64> {
        let hate = conflict.at("hateCrime");
        if hate.truthy() {
            return hate
                .at("outcomes")
                .arr()
                .iter()
                .filter(|o| self.hate_value(hate, o) > 0.0)
                .map(|o| o.at("margin").num())
                .collect();
        }
        let strength = conflict.at("currentStrength");
        if strength.truthy() {
            let mut margins = vec![strength.at("requiredMargin").num()];
            if strength.at("bonusMargin").has() {
                margins.push(strength.at("bonusMargin").num());
            }
            return margins;
        }
        Vec::new()
    }

    // ts: rank's `rewardMargins` (a JavaScript Set: first occurrence kept, NaN equal to NaN)
    pub(crate) fn reward_margins(&self, conflict: &Value) -> Vec<f64> {
        let mut all = self.printed_margins(conflict);
        all.extend(
            self.aftermath_plans
                .iter()
                .filter(|p| p.at("conflictId") == conflict.at("id"))
                .map(|p| p.at("requiredMargin").num()),
        );
        let mut out: Vec<f64> = Vec::new();
        for margin in all {
            if !out.iter().any(|x| *x == margin || (x.is_nan() && margin.is_nan())) {
                out.push(margin);
            }
        }
        out
    }

    // ts: rank's `marginReward`
    pub(crate) fn margin_reward(&self, conflict: &Value, threshold: f64) -> f64 {
        let hate = conflict.at("hateCrime");
        if let Some(outcome) = hate.at("outcomes").arr().iter().find(|o| o.at("margin").num() == threshold) {
            return js::min(170.0, js::max(0.0, self.hate_value(hate, outcome)) * 3.0);
        }
        let printed = self.printed_margins(conflict);
        if printed.iter().any(|m| *m == threshold || (m.is_nan() && threshold.is_nan())) { 170.0 } else { 55.0 }
    }

    // ts: rank's `availableSupport`
    pub(crate) fn available_support(&self, conflict: &Value) -> f64 {
        let suffix = format!(":{}", conflict.at("id").s());
        self.decision
            .at("options")
            .arr()
            .iter()
            .filter(|o| {
                let id = o.at("id").s();
                id.starts_with("support:") && id.ends_with(suffix.as_str())
            })
            .fold(0.0, |sum, o| {
                let reference = o.at("id").s().split(':').nth(1).unwrap_or("");
                match self.card(reference) {
                    Some(card) => {
                        let strength = if o.at("participationStrength").has() {
                            o.at("participationStrength").num()
                        } else {
                            self.participation_strength(card, conflict, false)
                        };
                        sum + strength
                    }
                    None => sum,
                }
            })
    }

    // ts: rank's `desiredMargin`. An undefined result (no currentStrength) is NaN here:
    // call sites that wrote `desiredMargin(c) ?? fallback` must test `is_nan()` instead.
    pub(crate) fn desired_margin(&self, conflict: &Value, include_aftermath: bool) -> f64 {
        let strength = conflict.at("currentStrength");
        if !strength.truthy() {
            return f64::NAN;
        }
        let achievable = strength.at("support").num() + self.available_support(conflict) - strength.at("opposition").num();
        let hate = conflict.at("hateCrime");
        if hate.truthy() {
            return self.hate_plan(hate, Some(achievable)).at("margin").or(0.0);
        }
        let margins = if include_aftermath { self.reward_margins(conflict) } else { self.printed_margins(conflict) };
        js::max_of(std::iter::once(strength.at("requiredMargin").num()).chain(margins.into_iter().filter(|t| *t <= achievable)))
    }
}
