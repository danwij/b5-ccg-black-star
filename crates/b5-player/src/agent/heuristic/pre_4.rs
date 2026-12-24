//! heuristic-agent.ts lines 381-481: rank's closures.
use super::js::{self, Js};
use super::{Ctx, helpers};
use serde_json::Value;

impl<'a> Ctx<'a> {
    // ts: rank's `fleetFactors`
    pub(crate) fn fleet_factors(&self, card: &Value, price: f64, plan_agendas: Option<&[&Value]>) -> Value {
        let plan_agendas: &[&Value] = plan_agendas.unwrap_or(self.agendas.as_slice());
        let truthy = |x: f64| x != 0.0 && !x.is_nan();
        let military = js::max(0.0, self.agent.ability(card, "military"));
        let own_strength = self
            .mine
            .iter()
            .filter(|entry| entry.at("primaryType").is("fleet") && !entry.at("neutralized").truthy())
            .fold(0.0, |sum, entry| sum + self.agent.ability(entry, "military"));
        // Compare to the strongest visible rival force, not an assumed coalition of everyone.
        let rival_strength = js::max_of(std::iter::once(0.0).chain(
            self.view
                .at("factions")
                .arr()
                .iter()
                .filter(|faction| faction.at("seatId") != self.view.at("recipient") && !faction.at("eliminated").truthy() && !faction.at("partner").truthy())
                .map(|faction| {
                    self.view
                        .at("cards")
                        .arr()
                        .iter()
                        .filter(|entry| {
                            entry.at("controllerSeat") == faction.at("seatId")
                                && entry.at("primaryType").is("fleet")
                                && !entry.at("hidden").truthy()
                                && !entry.at("neutralized").truthy()
                                && ["support", "innerCircle"].contains(&entry.at("zone").s())
                        })
                        .fold(0.0, |sum, entry| sum + self.agent.ability(entry, "military"))
                }),
        ));
        let marginal = |before: f64, goal: f64, value: f64| -> f64 {
            let gap = js::max(0.0, goal - before);
            if !truthy(gap) || !truthy(military) {
                return 0.0;
            }
            value * js::min(1.0, military / gap) * if military >= gap { 1.0 } else { 0.5 }
        };
        let mut planned_rewards = 0.0;
        let mut current_rewards = 0.0;
        let mut agenda_power = 0.0;
        let mut military_demand = rival_strength;
        for held in self.view.at("hand").arr() {
            let behavior = self.agent.behavior(held);
            let conflict = behavior.at("conflict");
            if !conflict.truthy()
                || (!conflict.at("conflictType").is("military")
                    && !conflict.at("allowAlternateParticipation").arr().iter().any(|t| t.is("military")))
            {
                continue;
            }
            let opposition = js::max(rival_strength, conflict.at("automaticOpposition").num());
            let win_margin = if conflict.at("racialFleetSkirmish").truthy() {
                5.0
            } else {
                js::max(1.0, conflict.at("rewardMargin").or(1.0))
            };
            let win = marginal(own_strength, opposition + win_margin, self.agent.conflict_reward(conflict) * 3.0);
            let win_ops = conflict.at("winMarginOps");
            let bonus = if win_ops.truthy() {
                marginal(own_strength, opposition + win_ops.at("atLeast").num(), self.agent.reward(win_ops.at("ops")) * 3.0)
            } else {
                0.0
            };
            let mut war_agenda_reward = 0.0;
            if conflict.at("war").truthy() {
                for agenda in plan_agendas {
                    let behavior = self.agent.behavior(agenda);
                    let effect = behavior.at("agenda");
                    if effect.at("warWinMarginInfluence").truthy() {
                        let influence = effect.at("warWinMarginInfluence");
                        war_agenda_reward += marginal(
                            own_strength,
                            opposition + influence.at("minimum").num(),
                            influence.at("amount").num() * 36.0,
                        );
                    }
                    if effect.at("totalWar").truthy() {
                        war_agenda_reward += marginal(own_strength, opposition + win_margin, 18.0);
                    }
                }
            }
            military_demand = js::max(
                military_demand,
                opposition + js::max(win_margin, conflict.at("winMarginOps").at("atLeast").or(0.0)),
            );
            // One new fleet cannot be spent on every held conflict at once.
            planned_rewards = js::max(planned_rewards, win + bonus + war_agenda_reward);
        }
        for conflict in self.view.at("conflicts").arr() {
            let current = conflict.at("currentStrength");
            if conflict.at("initiatorSeat") != self.view.at("recipient")
                || !conflict.at("type").is("military")
                || conflict.at("faceDown").truthy()
                || !conflict.at("status").is("initiated")
                || !current.truthy()
            {
                continue;
            }
            // Count existing offered support first, so a new fleet does not get credit for an already reachable reward.
            let suffix = format!(":{}", conflict.at("id").s());
            let offered: f64 = self
                .decision
                .at("options")
                .arr()
                .iter()
                .filter(|option| {
                    let id = option.at("id").s();
                    id.starts_with("support:") && id.ends_with(suffix.as_str())
                })
                .fold(0.0, |sum, option| {
                    sum + option
                        .at("id")
                        .s()
                        .split(':')
                        .nth(1)
                        .and_then(|reference| self.card(reference))
                        .map_or(0.0, |c| self.agent.ability(c, "military"))
                });
            let margin = current.at("support").num() + offered - current.at("opposition").num();
            let bonus_margin = current.at("bonusMargin");
            let bonus = if bonus_margin.has() { marginal(margin, bonus_margin.num(), 50.0) } else { 0.0 };
            current_rewards = js::max(current_rewards, marginal(margin, current.at("requiredMargin").num(), 70.0) + bonus);
        }
        let printed = |definition_id: &Value| {
            if definition_id.truthy() {
                self.agent.definition(definition_id.s()).at("printedAbilities").at("military").or(0.0)
            } else {
                0.0
            }
        };
        let printed_military = printed(card.at("definitionId"));
        for agenda in plan_agendas {
            let behavior = self.agent.behavior(agenda);
            let threshold = behavior.at("agenda").at("powerPerReadyFleetUnmodifiedAbove");
            if threshold.has() && printed_military > threshold.num() {
                agenda_power += 24.0;
            }
        }
        js::factors(&[
            ("militaryOptions", military * 4.0 / (1.0 + own_strength / js::max(1.0, military_demand))),
            ("opponentPressure", 5.0 * js::min(military, js::max(0.0, rival_strength - own_strength))),
            ("plannedConflictRewards", planned_rewards),
            ("currentConflictRewards", current_rewards),
            ("agendaPower", agenda_power),
            ("influenceCostAndOpportunity", -self.spending_cost(price, true)),
            ("actionCost", -8.0),
        ])
    }

    // ts: rank's `usefulSupport`
    pub(crate) fn useful_support(&self, r#ref: &str) -> bool {
        self.view.at("conflicts").arr().iter().any(|conflict| {
            let current = conflict.at("currentStrength");
            let wanted = format!("support:{}:{}", r#ref, conflict.at("id").s());
            conflict.at("initiatorSeat") == self.view.at("recipient")
                && conflict.at("status").is("initiated")
                && current.truthy()
                && current.at("support").num() - current.at("opposition").num() < self.desired_margin(conflict, true)
                && self.decision.at("options").arr().iter().any(|option| option.at("id").is(&wanted))
        })
    }

    /// The support our side still needs in a rival's conflict with several sides, and what reaching it is
    /// worth: own influence 32, rivals' 16, as the turn search values them. `None` when no reachable
    /// total helps, or while no rival has support.
    pub(crate) fn own_side_goal(&self, conflict: &Value) -> Option<(f64, f64)> {
        let sides = conflict.at("briefing").at("standing").at("sides").obj()?;
        let rule = self.bh(self.card(conflict.at("cardViewRef").s()));
        let rule = rule.at("conflict");
        let recipient = self.view.at("recipient").s();
        let total = |seat: &str| sides.get(seat).and_then(Value::as_f64).unwrap_or(0.0);
        let rivals: Vec<f64> = self
            .view
            .at("factions")
            .arr()
            .iter()
            .filter(|seat| !seat.at("eliminated").truthy() && !seat.at("seatId").is(recipient) && !seat.at("partner").truthy())
            .map(|seat| total(seat.at("seatId").s()))
            .collect();
        if !rivals.iter().any(|rival| *rival > 0.0) {
            return None;
        }
        let extremes = rule.at("rewardSupportExtremes");
        let (gain, loss) = (extremes.at("gain").or(0.0), extremes.at("loss").or(0.0));
        let leading = rule.at("rewardUniqueLeadingSideInfluence").or(0.0);
        let trailing = rule.at("rewardNonLeadingSidesLoseInfluence").or(0.0);
        let value = |ours: f64| {
            let all = || rivals.iter().copied().chain([ours]);
            let high = all().fold(f64::NEG_INFINITY, f64::max);
            let low = all().fold(f64::INFINITY, f64::min);
            let single = high > 0.0 && all().filter(|side| *side == high).count() == 1;
            let influence = |side: f64| {
                (if side == high { gain } else { 0.0 }) - (if side == low { loss } else { 0.0 })
                    + if single && side == high { leading } else { -trailing }
            };
            influence(ours) * 32.0 - rivals.iter().map(|rival| influence(*rival)).sum::<f64>() * 16.0
        };
        let ours = total(recipient);
        let available = self.available_support(conflict);
        rivals
            .iter()
            .flat_map(|rival| [*rival, *rival + 1.0])
            .map(|goal| (goal - ours, value(goal) - value(ours)))
            .filter(|(needed, gain)| *needed > 0.0 && *needed <= available && *gain > 0.0)
            .max_by(|a, b| (a.1 - a.0 / 4.0).total_cmp(&(b.1 - b.0 / 4.0)))
    }

    // ts: rank's `rotationOpportunity`
    pub(crate) fn rotation_opportunity(&self, r#ref: &str, committed_conflict_id: Option<&str>) -> f64 {
        let Some(card) = self.card(r#ref) else { return 1000.0 };
        let recipient = self.view.at("recipient");
        let mut conflict_value = 0.0;
        for conflict in self.view.at("conflicts").arr() {
            let current = conflict.at("currentStrength");
            if !current.truthy()
                || conflict.at("faceDown").truthy()
                || !conflict.at("status").is("initiated")
                || committed_conflict_id.is_some_and(|id| conflict.at("id").is(id))
            {
                continue;
            }
            let ability = self.participation_strength(card, conflict, false);
            if ability <= 0.0 {
                continue;
            }
            let margin = current.at("support").num() - current.at("opposition").num();
            if conflict.at("initiatorSeat") == recipient && margin < self.desired_margin(conflict, true) {
                let wanted = format!("support:{}:{}", r#ref, conflict.at("id").s());
                // The offered option with this exact id is the same set `offered.find` searches.
                let contribution = self.decision.at("options").arr().iter().find(|option| option.at("id").is(&wanted));
                // The ordinary action menu supplies native legal strength. At payment
                // prompts retain the public live-conflict readiness cost as well.
                let needed = self.desired_margin(conflict, true) - margin;
                let total = self.available_support(conflict);
                let amount = match contribution {
                    Some(option) if option.at("participationStrength").has() => option.at("participationStrength").num(),
                    _ => ability,
                };
                let breaks_plan = contribution.is_some() && total >= needed && total - amount < needed;
                conflict_value = js::max(
                    conflict_value,
                    if breaks_plan { 170.0 } else { 40.0 + js::min(40.0, ability * 3.0) },
                );
            }
            let rival = self
                .view
                .at("factions")
                .arr()
                .iter()
                .find(|faction| faction.at("seatId") == conflict.at("initiatorSeat"));
            if let Some(rival) = rival
                && rival.at("seatId") != recipient
                    && rival.at("power").num() >= self.view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin
                    && margin >= current.at("requiredMargin").num()
                {
                    conflict_value = js::max(conflict_value, 45.0 + js::min(40.0, ability * 3.0));
                }
        }
        // Held conflicts are a weaker future option than a live conflict this turn.
        let held_value = js::max_of(std::iter::once(0.0).chain(self.view.at("hand").arr().iter().map(|held| {
            let behavior = self.agent.behavior(held);
            let conflict = behavior.at("conflict");
            if conflict.truthy() && self.agent.conflict_reward(conflict) > 0.0 {
                js::min(8.0, self.agent.ability(card, conflict.at("conflictType").s()))
            } else {
                0.0
            }
        })));
        let ready_power = self.agendas.iter().fold(0.0, |sum, agenda| {
            let behavior = self.agent.behavior(agenda);
            let total = behavior.at("agenda").at("powerPerReadyCharacterAbilityTotal");
            sum + if total.truthy() {
                24.0 * self.agent.ability(card, total.at("ability").s()) / js::max(1.0, total.at("per").num())
            } else {
                0.0
            }
        });
        // Use the visible ability descriptor at every payment stage: the original
        // action menu is no longer present after choosing a tension destination.
        let behavior = self.agent.behavior(card);
        let activated = helpers::activated_of(&behavior);
        let other_action = if activated.truthy() && !activated.at("allowRotated").truthy() { 5.0 } else { 0.0 };
        2.0 + self.agent.value(card) * 0.15 + js::max(conflict_value, held_value) + ready_power + other_action
    }
}
