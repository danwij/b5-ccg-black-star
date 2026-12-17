//! heuristic-agent.ts lines 482-567: rank's closures.
use super::Ctx;
use super::helpers;
use super::js::{self, Js, n};
use serde_json::{Value, json};

impl<'a> Ctx<'a> {
    // ts: rank's paymentPlan
    pub(crate) fn payment_plan(&self, preview: &Value) -> Value {
        helpers::plan_ability_payment(preview, &|r: &str| self.rotation_opportunity(r, None), &|p: f64| self.spending_cost(p, true))
    }

    // ts: rank's tensionBenefits
    pub(crate) fn tension_benefits(&self, preview: &Value) -> Value {
        let behavior = self.bh(self.card(preview.at("sourceRef").s()));
        let effect = behavior.at("agenda");
        let activated = effect.at("activated");
        // Recognize shared effect fields, not a card ID or a deck name. Extra costs
        // and side effects require their own model before starting this action.
        const KEYS: [&str; 8] = ["rotate", "allowRotated", "oncePerTurn", "target", "validateTargets", "pickOwnTensionRace", "rotateAbilityCost", "ops"];
        let keys_allowed = activated.obj().is_some_and(|map| map.keys().all(|key| KEYS.contains(&key.as_str())));
        if !effect.at("powerFromHighestOwnTension").truthy()
            || !activated.at("rotateAbilityCost").truthy()
            || activated.at("rotate").truthy()
            || !keys_allowed
            || activated.at("ops").arr().len() != 1
            || !activated.at("ops").nth(0).at("op").is("adjustTensionFromTargetRace")
        {
            return json!([]);
        }
        let own_race = self.own.at("race");
        let own_faction = self.own.at("factionId");
        let highest = js::max_of(
            std::iter::once(0.0).chain(
                self.view
                    .at("tensions")
                    .arr()
                    .iter()
                    .filter(|entry| entry.at("from") == own_race || entry.at("from") == own_faction)
                    .map(|entry| entry.at("value").num()),
            ),
        );
        let victory_power = self.view.at("manifest").at("victoryPower").num();
        let own_power = self.own.at("power").num();
        let changes = preview.at("tensionChanges").arr().iter().map(|change| {
            let gain = js::max(highest, change.at("after").num()) - js::max(highest, change.at("before").num());
            // This remains a public-position estimate, not an authoritative victory check.
            let plausible_finish = gain > 0.0
                && self.standard_eligible
                && !self.preserve_lead
                && own_power + gain >= victory_power
                && own_power + gain > self.leader;
            let finish = if plausible_finish { 260.0 } else { 0.0 };
            json!({"id": change.at("optionId"), "gain": n(gain), "finish": n(finish)})
        });
        Value::Array(changes.collect())
    }

    // ts: rank's recoveryScore
    pub(crate) fn recovery_score(&self, preview: &Value) -> Value {
        let rotates_source = preview.at("rotatesSource").as_bool() != Some(false);
        let pair = self.card(preview.at("sourceRef").s()).zip(self.card(preview.at("targetRef").s())).filter(|(source, target)| {
            !(source.at("hidden").truthy()
                || target.at("hidden").truthy()
                || (source.at("rotated").truthy() && rotates_source)
                || target.at("controllerSeat") != self.view.at("recipient")
                || preview.at("influenceCost").num() > self.own.at("availableInfluence").num())
        });
        let Some((source, target)) = pair else {
            return json!({"score": -1000, "factors": js::factors(&[("recovery", 0.0)])});
        };
        // Recovery preserves a permanent asset. Severe damage needs another action
        // before a neutralized character returns, so value progress separately.
        let definition = if target.at("definitionId").truthy() {
            self.agent.definition(target.at("definitionId").s())
        } else {
            super::null()
        };
        let asset = js::min(
            20.0,
            definition
                .at("printedAbilities")
                .obj()
                .map_or(0.0, |abilities| abilities.values().fold(0.0, |sum, value| sum + value.or(0.0))),
        );
        let recipient = self.view.at("recipient");
        let victory_power = self.view.at("manifest").at("victoryPower").num();
        let conflict_reward = js::max_of(std::iter::once(0.0).chain(preview.at("conflictGains").arr().iter().map(|gain| {
            let Some(conflict) = self.view.at("conflicts").arr().iter().find(|c| c.at("id") == gain.at("conflictId")) else {
                return 0.0;
            };
            let strength = conflict.at("currentStrength");
            if conflict.at("faceDown").truthy() || !conflict.at("status").is("initiated") || !strength.truthy() {
                return 0.0;
            }
            let rival = self.view.at("factions").arr().iter().find(|f| f.at("seatId") == conflict.at("initiatorSeat"));
            let support = gain.at("role").is("support") && conflict.at("initiatorSeat") == recipient;
            let denial = gain.at("role").is("oppose")
                && rival.is_some_and(|r| r.at("seatId") != recipient && !r.at("eliminated").truthy() && r.at("power").num() >= victory_power - self.agent.settings.ranking.rival_threat_margin);
            if !support && !denial {
                return 0.0;
            }
            let margin = strength.at("support").num() - strength.at("opposition").num();
            let committed_false = gain.at("committed").as_bool() == Some(false);
            let bonus = strength.at("bonusMargin");
            let thresholds = std::iter::once(strength.at("requiredMargin").num()).chain(bonus.has().then(|| bonus.num()));
            let base = if committed_false { gain.at("currentAbility").or(0.0) } else { 0.0 };
            let hit = thresholds.into_iter().any(|threshold| {
                let needed = if support { threshold - margin } else { margin - threshold + 1.0 };
                needed > base + gain.at("sourceContribution").or(0.0) && needed <= base + gain.at("amount").num()
            });
            if hit { 170.0 - if committed_false { 8.0 } else { 0.0 } } else { 0.0 }
        })));
        let factors = js::factors(&[
            ("reachableRecoveryReward", conflict_reward),
            ("survival", if preview.at("survivalThreatsAvoided").or(0.0) > 0.0 { 110.0 } else { 0.0 }),
            ("recovery", preview.at("normalRemoved").num() * 7.0 + preview.at("severeRemoved").num() * 18.0),
            ("restoredAsset", if preview.at("unneutralizes").truthy() { 35.0 + asset } else { 0.0 }),
            (
                "readinessOpportunity",
                if source.at("neutralized").truthy() || preview.at("rotatesSource").as_bool() == Some(false) {
                    0.0
                } else {
                    -self.rotation_opportunity(preview.at("sourceRef").s(), None)
                },
            ),
            ("cardOpportunity", if preview.at("consumesSource").truthy() { -8.0 } else { 0.0 }),
            ("influenceOpportunity", -self.spending_cost(preview.at("influenceCost").num(), true)),
            ("actionCost", -5.0),
        ]);
        let score = js::fsum(&factors);
        json!({"score": n(score), "factors": factors})
    }

    // ts: rank's developmentScore
    pub(crate) fn development_score(&self, preview: &Value) -> Value {
        let mut reward = 0.0;
        let mut participation_action_cost = 0.0;
        let mut followup_opportunity = 0.0;
        let influence_ok = preview.at("influenceCost").num() <= self.own.at("availableInfluence").num();
        let recipient = self.view.at("recipient");
        let victory_power = self.view.at("manifest").at("victoryPower").num();
        let source_ready = self.card(preview.at("sourceRef").s()).is_some_and(|source| {
            influence_ok
                && !source.at("hidden").truthy()
                && (preview.at("rotatesSource").as_bool() == Some(false) || !source.at("rotated").truthy())
                && !source.at("neutralized").truthy()
        });
        if source_ready {
            for target in preview.at("targets").arr() {
                let Some(recipient_card) = self.card(target.at("targetRef").s()) else { continue };
                if recipient_card.at("hidden").truthy()
                    || recipient_card.at("controllerSeat") != recipient
                    || recipient_card.at("neutralized").truthy()
                {
                    continue;
                }
                for contribution in target.at("conflicts").arr() {
                    let Some(conflict) = self.view.at("conflicts").arr().iter().find(|entry| entry.at("id") == contribution.at("conflictId")) else {
                        continue;
                    };
                    let current = conflict.at("currentStrength");
                    if conflict.at("faceDown").truthy() || !conflict.at("status").is("initiated") || !current.truthy() {
                        continue;
                    }
                    let rival = self.view.at("factions").arr().iter().find(|entry| entry.at("seatId") == conflict.at("initiatorSeat"));
                    let own_support = contribution.at("role").is("support") && conflict.at("initiatorSeat") == recipient;
                    let denial = contribution.at("role").is("oppose")
                        && rival.is_some_and(|r| r.at("seatId") != recipient && !r.at("eliminated").truthy() && r.at("power").num() >= victory_power - self.agent.settings.ranking.rival_threat_margin);
                    if !own_support && !denial {
                        continue;
                    }
                    let margin = current.at("support").num() - current.at("opposition").num();
                    let committed = contribution.at("committed").truthy();
                    let base = if committed { 0.0 } else { contribution.at("currentAbility").num() };
                    // Preserve the source when its direct contribution already achieves the same result.
                    let direct = contribution.at("sourceContribution").num();
                    for threshold in self.reward_margins(conflict) {
                        let needed = if own_support { threshold - margin } else { margin - threshold + 1.0 };
                        if needed > base + js::max(direct, target.at("alternativeAmount").or(0.0))
                            && needed <= base + target.at("amount").num()
                        {
                            let benefit = self.margin_reward(conflict, threshold)
                                - js::max(0.0, base + target.at("amount").num() - needed) / 10.0;
                            let followup = if committed { 0.0 } else { 3.0 };
                            let extra = if target.at("followupLeaderRef").truthy() {
                                self.rotation_opportunity(target.at("followupLeaderRef").s(), None) + 15.0
                            } else {
                                0.0
                            };
                            if benefit - followup - extra > reward - participation_action_cost - followup_opportunity {
                                reward = benefit;
                                participation_action_cost = followup;
                                followup_opportunity = extra;
                            }
                        }
                    }
                }
            }
        }
        let factors = js::factors(&[
            ("reachableReward", reward),
            ("followupOpportunity", -followup_opportunity),
            ("participationActionCost", -participation_action_cost),
            (
                "readinessOpportunity",
                if preview.at("rotatesSource").as_bool() == Some(false) {
                    0.0
                } else {
                    -self.rotation_opportunity(preview.at("sourceRef").s(), None)
                },
            ),
            ("cardOpportunity", if preview.at("consumesSource").truthy() { -8.0 } else { 0.0 }),
            ("influenceOpportunity", -self.spending_cost(preview.at("influenceCost").num(), true)),
            ("actionCost", -5.0),
        ]);
        let score = js::fsum(&factors);
        json!({"score": n(score), "factors": factors})
    }
}
