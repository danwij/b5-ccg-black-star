//! heuristic-agent.ts lines 1100-1178: rank's per-option scorer.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

/// The participation abilities the `list` option IDs name.
const ABILITIES: [&str; 5] = ["diplomacy", "intrigue", "psi", "military", "leadership"];

impl<'a> Ctx<'a> {
    // ts: rank's option scorer, heuristic-agent.ts lines 1100-1178
    pub(crate) fn options_4(&self, o: &Opt<'a>) -> Option<Scored> {
        // `ref ?? option.id`: a missing ref falls back to the whole option ID.
        let target_ref = if o.r#ref.is_empty() { o.id } else { o.r#ref };
        let source_ref = self.decision.at("sourceRef");
        let source_card = if source_ref.truthy() { self.card(source_ref.s()) } else { None };
        let control_source = self.bh(source_card);
        let kind = self.decision.at("kind").s();
        // Race against race: a conflict aimed at the partner costs our own race, so aim it at another race.
        let partner_target = |id: &str| self.view.at("factions").arr().iter().any(|f| f.at("partner").truthy() && id == format!("faction-target:{}", f.at("seatId").s()));
        let partner_offered = kind == "faction-conflict-target" && self.decision.at("options").arr().iter().any(|option| partner_target(option.at("id").s()));
        if partner_offered && partner_target(o.id) {
            return Some(o.result(-40.0, "Do not aim a conflict at our race partner"));
        }
        if self.is_control(&control_source)
            && ["character-conflict-target", "location-conflict-target", "any-in-play-conflict-target", "faction-conflict-target"].contains(&kind)
        {
            return Some(o.result(self.control_target_value(&control_source, target_ref), "Choose an offered rival target by its visible control value"));
        }
        // Euphrates Treaty pays its target race if it succeeds: aim it at our own race, else at the race furthest behind.
        if kind == "list" && self.agent.behavior(self.decision.at("sourceCard")).at("conflict").at("civicOutcome").is("euphrates") {
            let endpoint = serde_json::from_str::<Vec<String>>(o.id).ok().and_then(|e| e.into_iter().next()).unwrap_or_default();
            let names = |f: &Value| f.at("race").is(&endpoint) || f.at("factionId").is(&endpoint);
            let score = if names(self.own) {
                200.0
            } else {
                100.0 - self.rivals.iter().filter(|f| names(f)).fold(0.0, |most, f| js::max(most, f.at("power").num()))
            };
            return Some(o.result(score, "Aim Euphrates Treaty at the race it should reward"));
        }
        let faction_target = self.rivals.iter().copied().find(|f| {
            let seat = f.at("seatId").s();
            o.id == format!("faction-target:{seat}") || o.id == format!("seat:{seat}") || f.at("ambassadorViewRef").is(o.id)
        });
        if let (Some(faction), Some(target)) = (faction_target, source_card) {
            if self.agent.behavior(target).at("agenda").at("declarationConflict").at("behaviorId").is("conflict.knowledge-is-power") {
                let defense = self
                    .view
                    .at("cards")
                    .arr()
                    .iter()
                    .filter(|c| {
                        !c.at("hidden").truthy()
                            && c.at("controllerSeat") == faction.at("seatId")
                            && !c.at("rotated").truthy()
                            && !c.at("neutralized").truthy()
                            && ["support", "innerCircle"].contains(&c.at("zone").s())
                    })
                    .fold(0.0, |n, c| n + self.agent.ability(c, "intrigue"));
                return Some(o.result(100.0 - defense + faction.at("power").num() / 10.0, "Choose a vulnerable public Intrigue target"));
            }
            if self.agent.behavior(target).at("conflict").at("racialFleetSkirmish").truthy() {
                return Some(o.result(self.raid_pressure(faction), "Choose the fleet-backed target that advances our war plan"));
            }
            if self.war_event(target).truthy() {
                return Some(o.result(self.war_pressure(faction), "Declare war against the favorable pressure target"));
            }
            let conflict = self.agent.behavior(target);
            let conflict = conflict.at("conflict");
            if conflict.at("targetFaction").truthy() {
                let defense = self.visible_strength(faction, conflict.at("conflictType").s());
                let power = faction.at("power").num();
                // A treaty pays the target too, so it goes to the seat furthest behind; anything else goes to the leading seat we can beat.
                let score = if conflict.at("racialTreaty").truthy() {
                    100.0 - power
                } else if self.conflict_capacity(conflict) > defense {
                    100.0 + power + self.agent.grudge(faction.at("seatId").s(), self.agent.settings.relations.target)
                } else {
                    -defense
                };
                return Some(o.result(score, "Aim the conflict at the leading faction we can visibly beat"));
            }
        }
        if partner_offered && faction_target.is_some() {
            return Some(o.result(1.0, "Aim the conflict at another race, not at our partner"));
        }
        let card_search = self.decision.at("cardSearch");
        if card_search.at("stage").is("offer") && o.id == "search" {
            return Some(o.result(25.0, "Use an optional authorized card search"));
        }
        let searched = card_search.at("candidates").arr().iter().find(|c| c.at("optionId").is(o.id));
        if let Some(searched) = searched {
            let definition = self.agent.definition(searched.at("definitionId").s());
            let reference = definition.at("behaviorRefsByRuleset").at("published-original-v1").s();
            let rule = if reference.is_empty() { super::null() } else { self.agent.behavior_by_ref(reference) };
            let is_play = card_search.at("destination").is("play");
            if self.own.at("influenceRating").num() < self.agent.settings.ranking.income_goal && is_play && self.agent.influence_investment(&rule) {
                return Some(o.result(-100.0, "Build to influence rating ten before searching an income investment directly into play"));
            }
            let duplicate = self
                .visible
                .iter()
                .any(|e| e.at("controllerSeat") == self.view.at("recipient") && e.at("definitionId") == searched.at("definitionId"));
            let agenda = rule.at("agenda");
            let influence = self.own.at("influenceRating").num();
            let useful = definition.at("printedAbilities").obj().map_or(0.0, |m| m.values().fold(0.0, |s, v| s + v.or(0.0))) * 2.0;
            let agenda_transition = if is_play && agenda.at("oppositionLossPermanentPower").truthy() {
                75.0
            } else if is_play && agenda.at("sponsorCorpsIncomeBelow").truthy() && influence >= agenda.at("sponsorCorpsIncomeBelow").num() {
                -60.0
            } else {
                0.0
            };
            let victory = if agenda.at("secretMasters").truthy()
                && self.own.at("designations").arr().iter().any(|d| d.is("drakh"))
                && !self.agendas.iter().any(|e| self.agent.behavior(e).at("agenda").at("secretMasters").truthy())
            {
                65.0
            } else {
                0.0
            };
            let entry_prerequisites = if !is_play && matches!(searched.at("sponsorship").at("requirementsMet"), Value::Bool(false)) {
                let marks = searched.at("sponsorship").at("marks");
                -40.0 - js::max(0.0, marks.at("required").or(0.0) - marks.at("available").or(0.0)) * 18.0
            } else {
                0.0
            };
            let affordability = -js::max(0.0, definition.at("printedCost").or(0.0) - influence) * 8.0;
            let duplicate_identity = if duplicate { -65.0 } else { 0.0 };
            let parts = [
                ("acquiredCard", 35.0),
                ("usefulAbilities", useful),
                ("agendaTransition", agenda_transition),
                ("victoryDevelopment", victory),
                ("entryPrerequisites", entry_prerequisites),
                ("affordability", affordability),
                ("duplicateIdentity", duplicate_identity),
            ];
            let total = parts.iter().fold(0.0, |sum, (_, value)| sum + value);
            return Some(o.result_with(
                total,
                "Choose among authorized search candidates using current development, quoted entry prerequisites and affordability",
                Some(js::factors(&parts)),
                None,
            ));
        }
        if o.option.at("pawnTarget").truthy() {
            let target = self.card(o.id);
            let score = if o.option.at("pawnTarget").at("alreadyPawn").truthy() {
                -20.0
            } else {
                50.0 + target.map_or(0.0, |t| self.agent.value(t))
            };
            return Some(o.result(score, "Prefer a new Pawn with useful visible abilities"));
        }
        let parts: Vec<&str> = o.id.split(':').collect();
        let list_ability = match parts.as_slice() {
            [first, ability, portion]
                if self.decision.at("kind").is("list")
                    && self.decision.at("sourceRef").truthy()
                    && ABILITIES.contains(first)
                    && ABILITIES.contains(ability)
                    && (*portion == "full" || *portion == "half") =>
            {
                Some((*ability, *portion))
            }
            _ => None,
        };
        if let Some((ability, portion)) = list_ability {
            let score = match self.card(self.decision.at("sourceRef").s()) {
                Some(participant) => 20.0 + self.agent.ability(participant, ability) / (if portion == "half" { 2.0 } else { 1.0 }),
                None => -20.0,
            };
            return Some(o.result(score, "Use the strongest offered participation ability"));
        }
        let sustained = o.option.at("sustainedSupport");
        if sustained.truthy() && self.bh(self.card(sustained.at("sourceRef").s())).at("id").is("character.narn-agitator") {
            let pool = self.remaining_entries.arr();
            let total = pool.iter().fold(0.0, |n, e| n + e.at("count").num());
            let affected: Vec<&str> = sustained.at("targets").arr().iter().map(|t| t.at("targetRef").s()).collect();
            let value = sustained.at("targets").arr().iter().fold(0.0, |n, t| {
                let Some(target) = self.card(t.at("targetRef").s()) else { return n };
                let ours = target.at("controllerSeat") == self.view.at("recipient");
                let ability_value = t.at("ability");
                let ability_name = ability_value.s();
                let held = self.view.at("hand").arr().iter().any(|c| {
                    let behavior = self.agent.behavior(c);
                    let conflict = behavior.at("conflict");
                    conflict.at("conflictType") == ability_value && self.agent.conflict_reward(conflict) > 0.0
                });
                let matching = pool.iter().fold(0.0, |sum, e| {
                    let conflict = e.at("effect").at("conflict");
                    sum + (if conflict.at("conflictType") == ability_value && self.agent.conflict_reward(conflict) > 0.0 { e.at("count").num() } else { 0.0 })
                });
                let public_role = self
                    .view
                    .at("conflicts")
                    .arr()
                    .iter()
                    .any(|c| !c.at("faceDown").truthy() && c.at("initiatorSeat") == target.at("controllerSeat") && c.at("type") == ability_value);
                let demand = if ours {
                    js::min(1.0, f64::from(u8::from(held)) + matching / js::max(1.0, total))
                } else if public_role {
                    1.0
                } else {
                    0.5
                };
                let other = self
                    .view
                    .at("cards")
                    .arr()
                    .iter()
                    .filter(|c| {
                        c.at("controllerSeat") == target.at("controllerSeat")
                            && c.at("primaryType").is("character")
                            && !c.at("neutralized").truthy()
                            && ["support", "innerCircle"].contains(&c.at("zone").s())
                            && !affected.contains(&c.at("viewRef").s())
                    })
                    .fold(0.0, |n, c| n + self.agent.ability(c, ability_name));
                let useful = t.at("amount").num() * demand * (if ours { 7.0 } else { 5.0 })
                    / (1.0 + other / js::max(1.0, self.agent.ability(target, ability_name)));
                let risk = if t.at("atRisk").truthy() { 180.0 } else { 0.0 };
                let gain = if t.at("targetRef") == sustained.at("sourceRef") { 0.0 } else { useful };
                n + (if ours { 1.0 } else { -1.0 }) * (risk + gain)
            }) - self.rotation_opportunity(sustained.at("sourceRef").s(), None);
            return Some(o.result(
                value,
                "Price the native shared sustained boost using known remaining role demand, rival gains and the source's lost readiness",
            ));
        }
        if sustained.at("targets").arr().iter().any(|t| t.at("incomingPsiPenalty").has()) {
            let demand = self.view.at("hand").arr().iter().any(|c| self.agent.behavior(c).at("conflict").at("conflictType").is("psi"))
                || self.deck_entries.iter().any(|e| e.at("effect").at("conflict").at("conflictType").is("psi"));
            let value = sustained.at("targets").arr().iter().fold(0.0, |n, t| {
                let target = self.card(t.at("targetRef").s());
                let threat = js::max_of(std::iter::once(0.0).chain(
                    self.view
                        .at("cards")
                        .arr()
                        .iter()
                        .filter(|c| {
                            !c.at("hidden").truthy()
                                && c.at("controllerSeat") != self.view.at("recipient")
                                && c.at("primaryType").is("character")
                                && !c.at("neutralized").truthy()
                        })
                        .map(|c| self.agent.ability(c, "psi")),
                ));
                let capacity = if t.at("remainingCapacity").has() {
                    t.at("remainingCapacity").num()
                } else if let Some(target) = target {
                    js::max_of(target.at("abilities").obj().into_iter().flat_map(|m| m.values()).map(|v| v.num()))
                } else {
                    0.0
                };
                let penalty = t.at("incomingPsiPenalty").or(0.0);
                let demand_part = if demand { t.at("amount").num() * 7.0 } else { 0.0 };
                let risk = if threat > 0.0 {
                    penalty * 5.0 + (if threat < capacity && threat + penalty >= capacity { 60.0 } else { 0.0 })
                } else {
                    0.0
                };
                n + demand_part - risk
            }) - self.rotation_opportunity(sustained.at("sourceRef").s(), None);
            return Some(o.result_with(
                value,
                "Sustain Psi contribution only for known Psi demand, pricing the paired incoming attack risk",
                None,
                Some("modeled"),
            ));
        }
        if sustained.truthy() {
            let value = sustained.at("targets").arr().iter().fold(0.0, |n, t| {
                let matching = self.deck_entries.iter().fold(0.0, |sum, e| {
                    sum + (if e.at("effect").at("conflict").at("conflictType") == t.at("ability") { e.at("count").num() } else { 0.0 })
                });
                let boost = t.at("amount").num() * (if matching != 0.0 && !matching.is_nan() { 7.0 } else { 2.0 });
                let risk = if t.at("atRisk").truthy() { 180.0 } else { 0.0 };
                n + risk + boost
            }) - self.rotation_opportunity(sustained.at("sourceRef").s(), None);
            return Some(o.result(value, "Keep a useful native sustained boost while pricing the group's lost readiness"));
        }
        let leadership = o.option.at("leadershipSustain");
        if leadership.truthy() {
            let fleets = leadership.at("fleets").arr();
            let preservation = fleets.iter().filter(|f| f.at("atRiskWithoutLeadership").truthy() && f.at("leadership").num() > 0.0).count() as f64 * 180.0;
            let retained = fleets.iter().fold(0.0, |sum, f| sum + f.at("leadership").num() * 2.0);
            let readiness = -self.rotation_opportunity(leadership.at("sourceRef").s(), None);
            let parts = [
                ("fleetPreservation", preservation),
                ("retainedLeadership", retained),
                ("readinessOpportunity", readiness),
                ("actionCost", -5.0),
            ];
            let total = parts.iter().fold(0.0, |sum, (_, value)| sum + value);
            return Some(o.result_with(total, "Weigh keeping leadership against readying the character", Some(js::factors(&parts)), None));
        }
        let tactics = o.option.at("participationTactics");
        if tactics.truthy() {
            let recipient = self.view.at("recipient");
            let available = self.own.at("availableInfluence").num();
            let values: Vec<f64> = tactics
                .arr()
                .iter()
                .map(|q| {
                    let conflict = self.view.at("conflicts").arr().iter().find(|c| c.at("id") == q.at("conflictId"));
                    let ours = q.at("capacities").arr().iter().find(|f| f.at("seatId") == recipient);
                    let (Some(c), Some(ours)) = (conflict, ours) else { return -100.0 };
                    if q.at("influenceCost").num() > available {
                        return -100.0;
                    }
                    let capacities = q.at("capacities").arr();
                    let others = |field: &str| {
                        capacities.iter().filter(|f| f.at("seatId") != recipient).fold(0.0, |n, f| n + f.at(field).num())
                    };
                    let mut benefit = 0.0;
                    if c.at("initiatorSeat") == recipient {
                        let before = q.at("beforeMargin").num() + ours.at("supportBefore").num() - others("opposeBefore");
                        let after = q.at("afterMargin").num() + ours.at("supportAfter").num() - others("opposeAfter");
                        for threshold in self.reward_margins(c) {
                            if before < threshold && after >= threshold {
                                benefit = js::max(benefit, self.margin_reward(c, threshold));
                            }
                            if before >= threshold && after < threshold {
                                benefit -= self.margin_reward(c, threshold);
                            }
                        }
                    } else {
                        let rival = self.rivals.iter().copied().find(|f| f.at("seatId") == c.at("initiatorSeat"));
                        let initiator = capacities.iter().find(|f| f.at("seatId") == c.at("initiatorSeat"));
                        if let (Some(rival), Some(initiator)) = (rival, initiator)
                            && rival.at("power").num() >= self.view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin {
                                let before = q.at("beforeMargin").num() + initiator.at("supportBefore").num() - ours.at("opposeBefore").num();
                                let after = q.at("afterMargin").num() + initiator.at("supportAfter").num() - ours.at("opposeAfter").num();
                                for threshold in self.reward_margins(c) {
                                    if before >= threshold && after < threshold {
                                        benefit = js::max(benefit, self.margin_reward(c, threshold));
                                    }
                                    if before < threshold && after >= threshold {
                                        benefit -= self.margin_reward(c, threshold);
                                    }
                                }
                            }
                    }
                    let rotation = q.at("rotationRef");
                    let rotation_cost = if rotation.truthy() { self.rotation_opportunity(rotation.s(), None) } else { 0.0 };
                    let consequences = q.at("rotationConsequences");
                    let consequence_cost = if consequences.truthy() {
                        consequences.at("damage").num() * 5.0
                            + (if consequences.at("neutralized").truthy() { 125.0 } else { 0.0 })
                            + (if consequences.at("blocksVictory").truthy() { 200.0 } else { 0.0 })
                    } else {
                        0.0
                    };
                    benefit - self.spending_cost(q.at("influenceCost").num(), true) - rotation_cost - consequence_cost - 8.0
                })
                .collect();
            let value = js::max_of(std::iter::once(-100.0).chain(values));
            return Some(o.result(
                if o.action == "play" { value } else { 1000.0 + value },
                "Price native participation opportunities for every seat, both sides' gains, payment and the selected teep's readiness",
            ));
        }
        let eye = o.option.at("eyeDevelopment");
        if eye.truthy() {
            let recipient = self.view.at("recipient");
            let available = self.own.at("availableInfluence").num();
            let own_power = self.own.at("power").num();
            let victory = self.view.at("manifest").at("victoryPower").num();
            let values: Vec<f64> = eye
                .arr()
                .iter()
                .map(|q| {
                    if q.at("influenceCost").num() > available {
                        return -100.0;
                    }
                    let ours = q.at("recipientSeat") == recipient;
                    let power = q.at("power").arr().iter().fold(0.0, |n, p| {
                        n + (p.at("after").num() - p.at("before").num()) * (if p.at("seatId") == recipient { 32.0 } else { -32.0 })
                    });
                    let next = match q.at("power").arr().iter().find(|p| p.at("seatId") == recipient) {
                        Some(p) if p.at("after").has() => p.at("after").num(),
                        _ => own_power,
                    };
                    let bonus = if ours && next > own_power && next >= victory && next > self.leader { 180.0 } else { 0.0 };
                    let sign = if ours { 1.0 } else { -1.0 };
                    let rotation = q.at("rotationRef");
                    let rotation_cost = if rotation.truthy() { self.rotation_opportunity(rotation.s(), None) } else { 0.0 };
                    power + sign * (q.at("ratingGain").num() * 14.0 + q.at("destinyGain").num() * 3.0) + bonus
                        - self.spending_cost(q.at("influenceCost").num(), true)
                        - rotation_cost
                        - 8.0
                })
                .collect();
            let value = js::max_of(std::iter::once(-100.0).chain(values));
            return Some(o.result(
                if o.action == "sponsor" { value } else { 1000.0 + value },
                "Develop The Eye on a native legal host, valuing its controller's influence, Destiny and power against sponsorship cost and readiness",
            ));
        }
        if o.option.at("eventRetrieval").truthy() {
            // `action === "play" ? ref : decision.sourceRef`
            let source = if o.action == "play" {
                (!o.r#ref.is_empty()).then_some(o.r#ref)
            } else if self.decision.at("sourceRef").has() {
                Some(self.decision.at("sourceRef").s())
            } else {
                None
            };
            let values: Vec<f64> = o
                .option
                .at("eventRetrieval")
                .arr()
                .iter()
                .map(|q| self.agent.recovered_event_score(self.input, q, source))
                .collect();
            let value = js::max_of(std::iter::once(-100.0).chain(values));
            return Some(o.result(
                if o.action == "play" { value } else { 1000.0 + value },
                "Recover an event only when its native followup value exceeds recovery cost, another action and held alternatives",
            ));
        }
        None
    }
}
