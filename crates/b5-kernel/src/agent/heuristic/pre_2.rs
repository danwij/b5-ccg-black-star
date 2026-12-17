//! heuristic-agent.ts lines 207-300: rank's closures.
use super::Ctx;
use super::js::{self, Js, n};
use serde_json::Value;

impl<'a> Ctx<'a> {
    // ts: rank's `boost_value`
    pub(crate) fn boost_value(&self, source: &Value, target: &Value, require_support_option: bool) -> f64 {
        let behavior = self.agent.behavior(source);
        let event = behavior.at("event");
        if !event.truthy()
            || !matches!(event.at("target").s(), "character" | "controlled-character")
            || !event.obj().is_none_or(|keys| keys.keys().all(|key| matches!(key.as_str(), "target" | "influenceCost" | "ops")))
            || event.at("influenceCost").or(0.0) > self.own.at("availableInfluence").num()
            || event.at("ops").arr().is_empty()
            || target.at("controllerSeat") != self.view.at("recipient")
            || target.at("rotated").truthy()
            || target.at("neutralized").truthy()
            || !target.at("primaryType").is("character")
            || !event.at("ops").arr().iter().all(|op| {
                op.at("op").is("continuousAbility")
                    && op.at("until").is("endOfTurn")
                    && op.at("amount").num() > 0.0
                    && op.obj().is_none_or(|keys| {
                        keys.keys().all(|key| matches!(key.as_str(), "op" | "ability" | "amount" | "until" | "perMark" | "perMarkAmount"))
                    })
            })
        {
            return 0.0;
        }
        let mut value = 0.0;
        for conflict in self.view.at("conflicts").arr() {
            let current = conflict.at("currentStrength");
            if !current.truthy()
                || conflict.at("faceDown").truthy()
                || !conflict.at("status").is("initiated")
                || conflict.at("initiatorSeat") != self.view.at("recipient")
                || (require_support_option
                    && !self.decision.at("options").arr().iter().any(|option| {
                        option.at("id").is(&format!("support:{}:{}", target.at("viewRef").s(), conflict.at("id").s()))
                    }))
            {
                continue;
            }
            let base = self.agent.ability(target, conflict.at("type").s());
            let gain = event.at("ops").arr().iter().fold(0.0, |sum, op| {
                sum + if op.at("op").is("continuousAbility") && op.at("ability") == conflict.at("type") {
                    op.at("amount").num()
                        + if op.at("perMark").truthy() {
                            target.at("marks").at(op.at("perMark").s()).or(0.0) * op.at("perMarkAmount").or(0.0)
                        } else {
                            0.0
                        }
                } else {
                    0.0
                }
            });
            let balance = current.at("support").num() - current.at("opposition").num();
            let margin = js::max_of(
                std::iter::once(current.at("requiredMargin").num())
                    .chain(self.reward_margins(conflict).into_iter().filter(|t| *t <= balance + base + gain)),
            );
            let deficit = margin - balance;
            if base > 0.0 && deficit > base && base + gain >= deficit {
                let printed = if self.printed_margins(conflict).contains(&margin) { 125.0 } else { 55.0 };
                value = js::max(value, printed - (base + gain - deficit) / 10.0 - event.at("influenceCost").or(0.0));
            }
        }
        value
    }

    // ts: rank's `control_target_value`
    pub(crate) fn control_target_value(&self, effect: &Value, target_ref: &str) -> f64 {
        let conflict = effect.at("conflict");
        if !conflict.truthy() {
            return 0.0;
        }
        let rival = self.rivals.iter().copied().find(|f| f.at("seatId").is(target_ref));
        if conflict.at("inspectionReward").is("first-psi-hand-discard") {
            return match rival {
                Some(rival) => js::min(24.0, self.view.at("opponentHandCounts").at(rival.at("seatId").s()).or(0.0) * 4.0),
                None => 0.0,
            };
        }
        let Some(target) = self.card(target_ref) else {
            return 0.0;
        };
        if target.at("hidden").truthy()
            || target.at("controllerSeat") == self.view.at("recipient")
            || !self.rivals.iter().any(|f| f.at("seatId") == target.at("controllerSeat"))
            || !matches!(target.at("zone").s(), "support" | "innerCircle" | "agenda")
        {
            return 0.0;
        }
        let value = self.agent.value(target);
        if conflict.at("discardConflictTargetIfWonBy").truthy() {
            return 18.0 + js::min(24.0, value * 2.0);
        }
        if conflict.at("targetAnyInPlay").truthy() && effect.at("enhancement").at("blankHostWhileAttached").truthy() {
            // Blanking removes text, not printed abilities. Do not value a vanilla body as removal.
            let rule = self.agent.behavior(target);
            let text = ["character", "fleet", "location", "group", "agenda", "enhancement"]
                .iter()
                .map(|key| rule.at(key))
                .find(|v| v.has())
                .unwrap_or(&js::NULL);
            let already_blanked = self.view.at("cards").arr().iter().any(|c| {
                c.at("attachedTo").is(target_ref)
                    && !c.at("hidden").truthy()
                    && self.agent.behavior(c).at("enhancement").at("blankHostWhileAttached").truthy()
            });
            let keys = text.obj().map_or(0, |map| map.len());
            return if text.truthy() && keys > 0 && !already_blanked { 16.0 + js::min(18.0, keys as f64 * 3.0) } else { 0.0 };
        }
        if conflict.at("rebellionLocation").truthy() {
            let already_rebelling = self.view.at("cards").arr().iter().any(|c| {
                !c.at("hidden").truthy()
                    && c.at("attachedTo").is(target_ref)
                    && self.agent.behavior(c).at("conflict").at("rebellionLocation").truthy()
            });
            return if already_rebelling { 0.0 } else { 16.0 + js::min(18.0, self.agent.ability(target, "military")) };
        }
        if conflict.at("psiAttackSustain").truthy() {
            let cheapest = js::min_of(
                std::iter::once(f64::INFINITY).chain(
                    self.ready
                        .iter()
                        .filter(|c| c.at("primaryType").is("character") && self.agent.ability(c, "psi") > 0.0)
                        .map(|c| self.agent.value(c)),
                ),
            );
            return if target.at("neutralized").truthy() { 0.0 } else { js::max(0.0, 12.0 + value * 2.0 - cheapest) };
        }
        // The victim chooses Blackmail's consequence; do not assume that we gain control.
        if conflict.at("verdict").is("blackmail") {
            return 12.0 + js::min(12.0, value);
        }
        0.0
    }

    // ts: rank's `is_control`
    pub(crate) fn is_control(&self, effect: &Value) -> bool {
        let conflict = effect.at("conflict");
        conflict.truthy()
            && ((conflict.at("discardConflictTargetIfWonBy").truthy() && !conflict.at("loseBabylonInfluencePerWinMargin").truthy())
                || conflict.at("rebellionLocation").truthy()
                || conflict.at("psiAttackSustain").truthy()
                || conflict.at("verdict").is("blackmail")
                || conflict.at("inspectionReward").is("first-psi-hand-discard")
                || (conflict.at("targetAnyInPlay").truthy() && effect.at("enhancement").at("blankHostWhileAttached").truthy()))
    }

    // ts: rank's `control_declaration`
    pub(crate) fn control_declaration(&self, effect: &Value, targets: &[String]) -> Value {
        let conflict = effect.at("conflict");
        let participation: Vec<&Value> = std::iter::once(conflict.at("conflictType"))
            .chain(conflict.at("allowAlternateParticipation").arr().iter())
            .collect();
        let defense_types: Vec<&Value> = std::iter::once(conflict.at("conflictType"))
            .chain(conflict.at("allowAlternateOpposition").arr().iter())
            .collect();
        let capacity = self
            .ready
            .iter()
            .filter(|c| !c.at("hidden").truthy() && matches!(c.at("primaryType").s(), "character" | "fleet"))
            .fold(0.0, |sum, c| sum + js::max_of(participation.iter().map(|a| self.agent.ability(c, a.s()))));
        let required = js::max_of([1.0, conflict.at("rewardMargin").or(1.0), conflict.at("discardConflictTargetIfWonBy").or(0.0)]);
        let best = js::max_of(std::iter::once(-10.0).chain(targets.iter().map(|target_ref| {
            let value = self.control_target_value(effect, target_ref);
            let target = self.card(target_ref);
            let seat = target
                .map(|t| t.at("controllerSeat"))
                .filter(|s| s.has())
                .cloned()
                .unwrap_or_else(|| Value::String(target_ref.clone()));
            let defense = self
                .view
                .at("cards")
                .arr()
                .iter()
                .filter(|c| {
                    !c.at("hidden").truthy()
                        && c.at("controllerSeat") == &seat
                        && !c.at("rotated").truthy()
                        && !c.at("neutralized").truthy()
                        && matches!(c.at("zone").s(), "support" | "innerCircle")
                        && matches!(c.at("primaryType").s(), "character" | "fleet")
                })
                .fold(0.0, |sum, c| sum + js::max_of(defense_types.iter().map(|a| self.agent.ability(c, a.s()))));
            let automatic = conflict.at("automaticOpposition").num()
                + match target {
                    Some(t) if conflict.at("rebellionLocation").truthy() => (self.agent.ability(t, "military") / 5.0).ceil(),
                    _ => 0.0,
                };
            if value <= 0.0 || capacity < automatic + defense + required {
                return -10.0;
            }
            let bonus_threshold = conflict.at("bonusGainInfluenceIfWonBy").num();
            let bonus = if conflict.at("bonusGainInfluenceIfWonBy").truthy() && capacity >= automatic + defense + bonus_threshold {
                12.0
            } else {
                0.0
            };
            // Initiating Attacking Pawns gives Doom; modest cost even when removal is useful.
            25.0 + value + bonus - if conflict.at("onInitiateAmbassadorMarks").at("mark").is("doom") { 8.0 } else { 0.0 }
        })));
        n(best)
    }

    // ts: rank's `spending_cost`
    pub(crate) fn spending_cost(&self, price: f64, reserve_build: bool) -> f64 {
        let available = self.own.at("availableInfluence").num();
        let rates = &self.agent.settings.ranking;
        price * rates.influence_cost
            + rates.influence_share_cost * price / js::max(1.0, available)
            + if reserve_build && self.can_build { rates.reserve_cost * js::max(0.0, rates.reserve_influence - js::max(0.0, available - price)) } else { 0.0 }
    }

    // ts: rank's `recruitment_factors`
    pub(crate) fn recruitment_factors(&self, card: &Value, price: f64) -> Value {
        // A held agenda is an option, not active power. Do not stack duplicates or
        // incompatible plans, and do not look through unrevealed opponent cards.
        let held_agendas = self.view.at("hand").arr().iter().filter(|entry| entry.at("primaryType").is("agenda"));
        let agenda_preparation = js::max_of(std::iter::once(0.0).chain(self.agendas.iter().copied().chain(held_agendas).map(|agenda| {
            if !self.agent.marked_major_plan(agenda) {
                return 0.0;
            }
            let behavior = self.agent.behavior(agenda);
            let mark = behavior.at("agenda").at("powerPerCharacterWithMark").s();
            if card.at("marks").at(mark).or(0.0) <= 0.0 {
                return 0.0;
            }
            let active = self.agendas.iter().any(|entry| entry.at("viewRef") == agenda.at("viewRef"));
            // A known, unmodeled incumbent can prevent the held plan from being used.
            if !active && self.agendas.iter().any(|entry| !self.agenda_estimate(entry).at("understood").truthy()) {
                return 0.0;
            }
            if active { 24.0 } else { 12.0 }
        })));
        js::factors(&[
            ("usefulRecruit", 65.0),
            ("abilities", self.agent.value(card) * 2.0),
            ("agendaPreparation", agenda_preparation),
            ("influenceOpportunity", -self.spending_cost(price, true)),
        ])
    }

    // ts: rank's `recruitment_value`
    pub(crate) fn recruitment_value(&self, card: &Value, price: f64) -> f64 {
        js::fsum(&self.recruitment_factors(card, price))
    }
}
