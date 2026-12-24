//! heuristic-agent.ts lines 1341-1447: rank's sponsor, attack, promote and heal option scorers.
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};
use serde_json::Value;

impl<'a> Ctx<'a> {
    // ts: rank's sponsor, attack, promote and heal options (heuristic-agent.ts 1341-1447)
    pub(crate) fn options_7(&self, o: &Opt<'a>) -> Option<Scored> {
        if !(self.decision.at("kind").is("action") || self.decision.at("kind").is("mercenary-action")) {
            return None;
        }
        let behavior = &o.behavior;

        // `option.sponsorshipQuotes?.map(q => q.cost) ?? [cost(card)]`
        let quoted_min = |card: &Value| -> f64 {
            let quotes = o.option.at("sponsorshipQuotes");
            if quotes.has() { js::min_of(quotes.arr().iter().map(|q| q.at("cost").num())) } else { js::min_of([self.cost(card)]) }
        };
        // `option.sponsorshipQuotes?.length ? Math.min(...map(q => q.cost)) : cost(card)`
        let quoted_min_nonempty = |card: &Value| -> f64 {
            let quotes = o.option.at("sponsorshipQuotes").arr();
            if quotes.is_empty() { self.cost(card) } else { js::min_of(quotes.iter().map(|q| q.at("cost").num())) }
        };

        if let Some(card) = o.card.filter(|_| o.action == "sponsor") {
            let enhancement = behavior.at("enhancement");
            if enhancement.at("hostGrantsPrintedMarks").truthy() && enhancement.at("requireHostAmbassadorRace") == self.own.at("race") {
                let definition = if card.at("definitionId").truthy() { self.agent.definition(card.at("definitionId").s()) } else { super::null() };
                let useful = definition.at("printedMarks").obj().is_some_and(|marks| {
                    marks.keys().any(|mark| self.deck_entries.iter().any(|e| e.at("effect").at("agenda").at("powerPerFactionMark").at("mark").is(mark)))
                // The transformation event needs this card in play.
                }) || self.deck_entries.iter().any(|e| e.at("effect").at("event").at("chrysalis").truthy());
                let duplicate = self.mine.iter().any(|c| c.at("definitionId") == card.at("definitionId"));
                let price = quoted_min(card);
                let score = if useful && !duplicate { 75.0 - self.spending_cost(price, true) } else { -20.0 };
                return Some(o.result(score, "Recruit a unique ambassador mark engine with a submitted-deck payoff"));
            }
            if card.at("primaryType").is("group") {
                let group = behavior.at("group");
                let price = quoted_min(card);
                if group.at("additionalPsiInspection").truthy() {
                    let duplicate = self.mine.iter().any(|c| self.agent.behavior(c).at("group").at("additionalPsiInspection").truthy());
                    let useful = self.useful_hand_count(card.at("viewRef").as_str(), &Value::Null);
                    let deck_count = self.view.at("deckCounts").at(self.view.at("recipient").s()).or(0.0);
                    let repeatable = if deck_count > 6.0 { js::max(0.0, 45.0 - useful * 5.0) } else { 0.0 };
                    let factors = js::factors(&[
                        ("repeatableFiltering", repeatable),
                        ("inspectionPlan", js::max(0.0, self.psi_inspection_value(None, 0.0))),
                        ("redundancy", if duplicate { -100.0 } else { 0.0 }),
                        ("influenceOpportunity", -self.spending_cost(price, true)),
                        ("cardOpportunity", -8.0),
                    ]);
                    let score = js::fsum(&factors);
                    return Some(o.result_with(
                        score,
                        "Recruit reusable inspection using the offered sponsorship cost and public deck reserves",
                        Some(factors),
                        None,
                    ));
                }
                let aura = group.at("abilityAura");
                if aura.truthy() {
                    let recipients = self
                        .mine
                        .iter()
                        .filter(|c| {
                            if !(c.at("primaryType").is("character") && c.at("definitionId").truthy()) {
                                return false;
                            }
                            let definition = self.agent.definition(c.at("definitionId").s());
                            definition.at("printedRace") == aura.at("printedRace")
                                && definition.at("printedAbilities").at(aura.at("ability").s()).or(0.0) >= aura.at("minPrintedAbility").or(0.0)
                        })
                        .count() as f64;
                    let score = if recipients != 0.0 {
                        20.0 + recipients * aura.at("amount").num() * 12.0 - self.spending_cost(price, true)
                    } else {
                        -20.0
                    };
                    return Some(o.result(score, "Recruit an ability aura for qualifying public characters"));
                }
                if group.at("activated").at("ops").arr().iter().any(|op| op.at("op").is("grantParticipantHalfDamage")) {
                    let intrigue = self.ready.iter().filter(|c| self.agent.ability(c, "intrigue") > 0.0).count();
                    let score = if intrigue >= 3 { 50.0 - self.spending_cost(price, true) } else { -20.0 };
                    return Some(o.result(score, "Protect a developed Intrigue board"));
                }

                let activated = super::helpers::activated_of(behavior);
                let boost = activated.at("ops").nth(0);
                if activated.at("rotate").truthy()
                    && activated.at("target").is("character")
                    && activated.at("ops").arr().len() == 1
                    && boost.at("op").is("continuousAbility")
                    && boost.at("amount").num() > 0.0
                    && boost.at("until").is("whileSourceRotated")
                {
                    let matching = self
                        .deck_entries
                        .iter()
                        .fold(0.0, |sum, entry| sum + if entry.at("effect").at("conflict").at("conflictType") == boost.at("ability") { entry.at("count").num() } else { 0.0 });
                    let recipients: Vec<&Value> = self
                        .mine
                        .iter()
                        .copied()
                        .filter(|c| {
                            c.at("primaryType").is("character") && !c.at("neutralized").truthy() && self.agent.ability(c, boost.at("ability").s()) > 0.0
                        })
                        .collect();
                    let price = quoted_min_nonempty(card);
                    let repeatable = if !recipients.is_empty() && matching >= 4.0 {
                        35.0 + js::min(10.0, matching) * 3.0 + boost.at("amount").num() * 5.0
                    } else {
                        0.0
                    };
                    let redundant_count = self
                        .mine
                        .iter()
                        .filter(|c| {
                            self.agent.behavior(c).at("group").at("activated").at("ops").arr().iter().any(|op| {
                                op.at("op").is("continuousAbility") && op.at("ability") == boost.at("ability")
                            })
                        })
                        .count() as f64;
                    let factors = js::factors(&[
                        ("repeatableSupport", repeatable),
                        ("redundantSupport", -redundant_count * 30.0),
                        ("influenceOpportunity", -self.spending_cost(price, true)),
                        ("cardOpportunity", -8.0),
                    ]);
                    let score = js::fsum(&factors);
                    return Some(o.result_with(
                        score,
                        "Recruit reusable support for the deck's conflict plan while preserving influence and avoiding redundancy",
                        Some(factors),
                        None,
                    ));
                }
            }
            if card.at("primaryType").is("character") {
                // Price each complete sponsor route; the cheapest payment can rotate
                // the only character needed for the conflict we just declared.
                let mut routes: Vec<(&Value, f64)> = o
                    .option
                    .at("sponsorshipQuotes")
                    .arr()
                    .iter()
                    .map(|q| {
                        let readiness = if q.at("sponsorRef").is("faction") { 0.0 } else { self.rotation_opportunity(q.at("sponsorRef").s(), None) };
                        (q.at("cost"), readiness)
                    })
                    .collect();
                js::sort_by(&mut routes, |a, b| js::ord(self.spending_cost(a.0.num(), true) + a.1 - self.spending_cost(b.0.num(), true) - b.1));
                let route = routes.first();
                let route_cost = route.filter(|r| r.0.has()).map_or_else(|| self.cost(card), |r| r.0.num());
                let readiness = route.map_or(0.0, |r| r.1);
                let mut factors = self.recruitment_factors(card, route_cost);
                js::fset(&mut factors, "sponsorReadiness", -readiness);
                let score = js::fsum(&factors);
                return Some(o.result_with(
                    score,
                    "Weigh useful abilities and agenda preparation against offered sponsorship costs",
                    Some(factors),
                    None,
                ));
            }
            if card.at("primaryType").is("agenda") {
                let candidate = self.agenda_estimate(card);
                let incumbents: Vec<Value> = self.agendas.iter().map(|a| self.agenda_estimate(a)).collect();
                let agenda = behavior.at("agenda");
                if !agenda.truthy()
                    || ((agenda.at("major").truthy() || agenda.at("blocksStandardVictory").truthy()) && !candidate.at("markPlan").truthy())
                    || agenda.at("hidden").truthy()
                    || (!self.agendas.is_empty() && (!candidate.at("understood").truthy() || incumbents.iter().any(|e| !e.at("understood").truthy())))
                {
                    return Some(o.result_with(-50.0, "Unmodeled agenda comparison: preserve effects or victory conditions", None, Some("unmodeled")));
                }
                let price = quoted_min_nonempty(card);
                let manifest = self.view.at("manifest");
                let victory = manifest.at("victoryPower").num();
                let own_power = self.own.at("power").num();
                let projected_power = own_power + candidate.at("power").num() / 24.0
                    - incumbents.iter().fold(0.0, |sum, e| sum + e.at("power").num() / 24.0);
                let mark_plan = candidate.at("markPlan").truthy();
                let plausible_finish = mark_plan && projected_power >= victory && projected_power >= self.leader + manifest.at("majorMargin").num();
                let plausible_standard = candidate.at("understood").truthy()
                    && !agenda.at("major").truthy()
                    && !agenda.at("blocksStandardVictory").truthy()
                    && self.standard_eligible
                    && projected_power > own_power
                    && projected_power >= victory
                    && projected_power > self.leader;
                // Major agendas cannot normally be discarded or replaced by ordinary
                // agendas. Price the newly lost flexibility, not just this turn's power.
                let major_commitment = if mark_plan && !self.agendas.iter().any(|e| self.agent.behavior(e).at("agenda").at("major").truthy()) {
                    let alternatives = self
                        .view
                        .at("hand")
                        .arr()
                        .iter()
                        .filter(|entry| {
                            entry.at("primaryType").is("agenda") && entry.at("viewRef") != card.at("viewRef") && {
                                let entry_behavior = self.agent.behavior(entry);
                                let alternative = entry_behavior.at("agenda");
                                alternative.truthy() && !alternative.at("major").truthy()
                            }
                        })
                        .map(|entry| {
                            let alternative = self.agenda_estimate(entry);
                            (alternative.at("power").num() + alternative.at("support").num() + alternative.at("defense").num()) / 4.0
                        });
                    -12.0 - js::min(36.0, js::max_of(std::iter::once(0.0).chain(alternatives)))
                } else {
                    0.0
                };
                let lost_standard_route = mark_plan && self.standard_eligible && own_power >= victory - 2.0 && !plausible_finish;
                let factors = js::factors(&[
                    ("establishAgenda", if !self.agendas.is_empty() || mark_plan { 0.0 } else { 25.0 }),
                    ("ongoingDevelopment", candidate.at("development").num()),
                    ("plausibleMajorFinish", if plausible_finish { 260.0 } else { 0.0 }),
                    ("plausibleStandardFinish", if plausible_standard { 200.0 } else { 0.0 }),
                    ("concealmentOption", if mark_plan && !plausible_finish { -18.0 } else { 0.0 }),
                    ("majorCommitment", major_commitment),
                    ("lostStandardRoute", if lost_standard_route { -65.0 } else { 0.0 }),
                    ("readyPower", candidate.at("power").num()),
                    ("heldConflictSupport", candidate.at("support").num()),
                    ("fleetDefense", candidate.at("defense").num()),
                    (
                        "lostAgendaValue",
                        -incumbents.iter().fold(0.0, |sum, e| {
                            sum + e.at("power").num() + e.at("support").num() + e.at("defense").num() + e.at("development").num()
                        }),
                    ),
                    ("influenceOpportunity", -self.spending_cost(price, true)),
                    ("replacementFriction", if self.agendas.is_empty() { 0.0 } else { -20.0 }),
                ]);
                let score = js::fsum(&factors);
                return Some(o.result_with(
                    score,
                    "Weigh visible agenda benefits against the current agenda, influence and replacement cost",
                    Some(factors),
                    None,
                ));
            }
            if card.at("primaryType").is("location") {
                return Some(o.result(35.0 - self.cost(card), "Develop a permanent location"));
            }
            if card.at("primaryType").is("fleet") {
                let price = quoted_min_nonempty(card);
                let factors = self.fleet_factors(card, price, Some(self.agendas.as_slice()));
                let score = js::fsum(&factors);
                return Some(o.result_with(
                    score,
                    "Weigh marginal military strength, estimated conflict rewards, agenda power and influence opportunity cost",
                    Some(factors),
                    None,
                ));
            }
        }

        if let Some(card) = o.card.filter(|_| o.action == "attack") {
            let target = self.card(o.conflict_id);
            let context = o.id.split(':').nth(3);
            let conflict = self.view.at("conflicts").arr().iter().find(|entry| entry.at("id").as_str() == context);
            let rival = conflict.and_then(|c| self.view.at("factions").arr().iter().find(|f| f.at("seatId") == c.at("initiatorSeat")));
            let relevant = match conflict {
                Some(c) if c.at("currentStrength").truthy() && !c.at("faceDown").truthy() && c.at("status").is("initiated") => {
                    let strength = c.at("currentStrength");
                    if c.at("initiatorSeat") == self.view.at("recipient") {
                        strength.at("support").num() - strength.at("opposition").num() < strength.at("requiredMargin").num()
                    } else {
                        rival.is_some_and(|r| r.at("power").num() >= self.view.at("manifest").at("victoryPower").num() - self.agent.settings.ranking.rival_threat_margin)
                    }
                }
                _ => false,
            };
            // Public strength is a conservative preference, not a combat-resolution prediction.
            // Skip special/outside attacks, unknown targets and character combat.
            let attack = self.agent.ability(card, "military");
            let defense = target.map_or(0.0, |t| self.agent.ability(t, "military"));
            let favorable = relevant
                && card.at("primaryType").is("fleet")
                && !card.at("hidden").truthy()
                && !card.at("neutralized").truthy()
                && target.is_some_and(|t| {
                    t.at("primaryType").is("fleet")
                        && !t.at("hidden").truthy()
                        && !t.at("neutralized").truthy()
                        && t.at("controllerSeat") != self.view.at("recipient")
                })
                && attack > 0.0
                && attack >= 2.0 * js::max(1.0, defense)
                && !self.useful_support(card.at("viewRef").s());
            let score = if favorable { 90.0 + attack - defense } else { -10.0 };
            return Some(o.result(score, "Consider clearly stronger fleet attacks in relevant conflicts; preserve useful support"));
        }

        if let Some(card) = o.card.filter(|_| o.action == "promote") {
            let coalition = self.species_ambassador(card)
                && self.deck_entries.iter().any(|e| {
                    e.at("effect").at("agenda").at("safetyInNumbers").truthy() || e.at("effect").at("agenda").at("speciesInnerCircleAllowance").truthy()
                });
            let score = if coalition {
                45.0 - self.cost(card)
            } else if self.own.at("innerCircle").num() < 3.0 {
                40.0 - self.cost(card)
            } else {
                -5.0
            };
            let reason = if coalition {
                "Promote species ambassadors for the submitted coalition engine"
            } else {
                "Expand the Inner Circle conservatively"
            };
            return Some(o.result(score, reason));
        }

        if let Some(card) = o.card.filter(|_| o.action == "heal") {
            let score = if card.at("neutralized").truthy() { 70.0 } else { 20.0 };
            return Some(o.result(score, "Restore a damaged character"));
        }
        None
    }
}
