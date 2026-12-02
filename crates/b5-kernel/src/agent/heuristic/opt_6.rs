//! heuristic-agent.ts lines 1270-1340: rank's per-option scorer.
use super::js::{self, Js, n};
use super::{Ctx, Opt, Scored};
use serde_json::{Value, json};

impl<'a> Ctx<'a> {
    // ts: rank's action block (heuristic-agent.ts lines 1270-1340)
    pub(crate) fn options_6(&self, o: &Opt<'a>) -> Option<Scored> {
        let b = &o.behavior;
        if self.decision.at("kind").is("action") || self.decision.at("kind").is("mercenary-action") {
            if o.action == "play"
                && let Some(card) = o.card {
                    let event = self.war_event(card);
                    if event.truthy() {
                        let required = event.at("requireTensionTowardTarget").or(0.0);
                        let pressure = js::max_of(
                            std::iter::once(0.0)
                                .chain(self.rivals.iter().filter(|r| self.outgoing_tension(r) >= required).map(|r| self.war_pressure(r))),
                        );
                        let score = if pressure > 0.0 {
                            60.0 + pressure - self.spending_cost(event.at("influenceCost").or(0.0), true)
                        } else {
                            -10.0
                        };
                        return Some(o.result(score, "Use a held war declaration when fleet strength and strategic pressure justify it"));
                    }
                }

            if o.action == "assist" && o.option.at("assistant").truthy()
                && let Some(card) = o.card {
                    let preview = o.option.at("assistant");
                    let recipient = self.view.at("recipient");
                    // Each quote names its actual recipient, including a Non-Aligned species ambassador.
                    let Some(ambassador) = self.card(preview.at("ambassadorRef").s()).filter(|a| {
                        a.at("controllerSeat") == recipient && !a.at("neutralized").truthy() && !a.at("rotated").truthy()
                    }) else {
                        return Some(o.result(-10.0, "Preserve assistant when the recipient is unavailable"));
                    };
                    if o.conflict_id == "abilities" {
                        for conflict in self.view.at("conflicts").arr() {
                            let current = conflict.at("currentStrength");
                            let cid = conflict.at("id").s();
                            let ambassador_support = format!("support:{}:{}", ambassador.at("viewRef").s(), cid);
                            let offered = self.decision.at("options").arr().iter().any(|entry| entry.at("id").is(&ambassador_support));
                            if !current.truthy()
                                || conflict.at("faceDown").truthy()
                                || !conflict.at("status").is("initiated")
                                || conflict.at("initiatorSeat") != recipient
                                || !offered
                            {
                                continue;
                            }
                            let conflict_type = conflict.at("type").s();
                            let gain = preview.at("abilityBonuses").at(conflict_type).or(0.0);
                            let direct_support = format!("support:{}:{}", card.at("viewRef").s(), cid);
                            let direct = if self.decision.at("options").arr().iter().any(|entry| entry.at("id").is(&direct_support)) {
                                self.agent.ability(card, conflict_type)
                            } else {
                                0.0
                            };
                            let base = self.agent.ability(ambassador, conflict_type);
                            let current_strength = current.at("support").num() - current.at("opposition").num();
                            let available = current_strength + base + gain;
                            let margin = js::max_of(
                                std::iter::once(current.at("requiredMargin").num())
                                    .chain(self.reward_margins(conflict).into_iter().filter(|t| *t <= available)),
                            );
                            let deficit = margin - current_strength;
                            if gain > direct && base > 0.0 && deficit > base && deficit <= base + gain {
                                let on_printed = self
                                    .printed_margins(conflict)
                                    .iter()
                                    .any(|m| *m == margin || (m.is_nan() && margin.is_nan()));
                                return Some(o.result(
                                    if on_printed { 120.0 } else { 55.0 },
                                    "Assist when the ambassador bonus beats direct participation and reaches a reward margin",
                                ));
                            }
                        }
                    }
                    if o.conflict_id == "discount"
                        && !self.useful_support(card.at("viewRef").s())
                        && !self.useful_support(ambassador.at("viewRef").s())
                    {
                        let mut best = 0.0_f64;
                        for recruit in preview.at("discountedRecruitment").arr() {
                            let Some(candidate) = self.card(recruit.at("cardRef").s()) else { continue };
                            let sponsor_id = format!("sponsor:{}", recruit.at("cardRef").s());
                            let quotes = self
                                .decision
                                .at("options")
                                .arr()
                                .iter()
                                .find(|entry| entry.at("id").is(&sponsor_id))
                                .map_or(&js::NULL, |entry| entry.at("sponsorshipQuotes"));
                            if quotes.arr().is_empty() || !candidate.at("primaryType").is("character") {
                                continue;
                            }
                            let current_cost = js::min_of(quotes.arr().iter().map(|quote| quote.at("cost").num()));
                            let recruit_cost = recruit.at("cost").num();
                            if recruit_cost < current_cost && self.recruitment_value(candidate, current_cost) > 0.0 {
                                best = js::max(best, js::min(100.0, self.recruitment_value(candidate, recruit_cost) + 5.0));
                            }
                        }
                        if best > 0.0 {
                            return Some(o.result(best, "Discount an offered useful recruit while preserving needed conflict participants"));
                        }
                    }
                    return Some(o.result(-10.0, "Keep assistant ready when assistance offers no demonstrated benefit"));
                }

            // Shared by the Pawn conflict and the Drakh and sponsor scorers below.
            let readiness = || {
                self.ready.iter().fold(0.0, |sum, entry| {
                    sum + js::max(self.agent.ability(entry, "intrigue"), self.agent.ability(entry, "psi"))
                })
            };

            if o.id == "build" {
                let factors = js::factors(&[
                    ("permanentIncome", 80.0 + js::max(0.0, 10.0 - self.own.at("influenceRating").num()) * 3.0),
                    ("influenceCost", -self.spending_cost(3.0, false)),
                ]);
                let score = js::fsum(&factors);
                return Some(o.result_with(score, "Weigh permanent income against spending three influence now", Some(factors), None));
            }

            if o.action == "drakh"
                && let Some(card) = o.card {
                    let quotes = o.option.at("sponsorshipQuotes").arr();
                    if !quotes.is_empty() {
                        let price = js::min_of(quotes.iter().map(|quote| quote.at("cost").num()));
                        let drakh_in_hand = self
                            .view
                            .at("hand")
                            .arr()
                            .iter()
                            .filter(|entry| {
                                entry.at("race").is("Drakh")
                                    || (entry.at("definitionId").truthy()
                                        && self.agent.definition(entry.at("definitionId").s()).at("printedRace").is("Drakh"))
                            })
                            .count();
                        let lost_route = if self.standard_eligible
                            && self.own.at("power").num() >= self.view.at("manifest").at("victoryPower").num() - 2.0
                        {
                            -100.0
                        } else {
                            -15.0
                        };
                        let extra = json!({
                            "conversionDevelopment": n(drakh_in_hand as f64 * 8.0),
                            "lostStandardRoute": n(lost_route),
                        });
                        let factors = js::spread(&self.recruitment_factors(card, price), &extra);
                        let score = js::fsum(&factors);
                        return Some(o.result_with(
                            score,
                            "Weigh Drakh development against costs and the lost standard victory route",
                            Some(factors),
                            None,
                        ));
                    }
                }

            if o.action == "sponsor"
                && b.at("agenda").at("secretMasters").truthy()
                && self.own.at("designations").arr().iter().any(|d| d.is("drakh"))
                && let Some(card) = o.card {
                    let quotes = o.option.at("sponsorshipQuotes").arr();
                    let price = if quotes.is_empty() {
                        self.cost(card)
                    } else {
                        js::min_of(quotes.iter().map(|quote| quote.at("cost").num()))
                    };
                    let factors = js::factors(&[
                        ("victoryDevelopment", 70.0),
                        ("participantReadiness", readiness() * 2.0),
                        ("majorCommitment", -12.0),
                        ("replacementOpportunity", if self.agendas.is_empty() { 0.0 } else { -50.0 }),
                        ("influenceOpportunity", -self.spending_cost(price, true)),
                    ]);
                    let score = js::fsum(&factors);
                    return Some(o.result_with(
                        score,
                        "Develop the Drakh Pawn victory route while pricing irreversible major-agenda commitment",
                        Some(factors),
                        None,
                    ));
                }

            if o.action == "drakh-pawn-conflict" {
                if o.option.at("targetRefs").arr().is_empty() {
                    return Some(o.result(-10.0, "Preserve the agenda when every legal target is already our Pawn"));
                }
                let capacity = readiness();
                let score = if capacity > 0.0 { 45.0 + capacity } else { -10.0 };
                return Some(o.result(score, "Initiate a legal Pawn conflict when ready participants can support it"));
            }

            if o.action == "activate" && b.at("group").at("additionalPsiInspection").truthy() {
                let useful = self.useful_hand_count(o.card.and_then(|c| c.at("viewRef").as_str()), &Value::Null);
                let recipient = self.view.at("recipient").s();
                let usable = self.view.at("deckCounts").at(recipient).or(0.0) >= 2.0;
                let factors = js::factors(&[
                    ("filteringOptions", if usable { js::max(0.0, 22.0 - useful * 3.0) } else { 0.0 }),
                    ("influenceOpportunity", -self.spending_cost(o.option.at("influenceCost").or(0.0), true)),
                    ("actionCost", -5.0),
                ]);
                let score = js::fsum(&factors);
                return Some(o.result_with(
                    score,
                    "Inspect future draws according to usable hand options, not raw hand size",
                    Some(factors),
                    None,
                ));
            }

            if o.action == "activate" && super::helpers::activated_of(b).at("corpsFatherSearch").truthy() {
                let host = o.card.and_then(|c| {
                    if c.at("attachedTo").truthy() { self.card(c.at("attachedTo").s()) } else { None }
                });
                let host_seated = host.is_some_and(|h| h.at("controllerSeat") == self.view.at("recipient"));
                let score = if host_seated && self.own.at("influenceRating").num() >= 10.0 { 85.0 } else { -20.0 };
                return Some(o.result(score, "Keep Mother's early income, then search the transition agenda and recruits"));
            }

            if (o.action == "sponsor" || o.action == "activate")
                && (b.at("group").at("activated").at("sustainedBoost").at("targetHalfPsi").truthy()
                    || b.at("group").at("activated").at("blankParticipantWeapons").truthy()
                    || b.at("enhancement").at("initiativeAbilitySnapshot").truthy()
                    || b.at("group").at("psiPerMarkAura").truthy())
            {
                return Some(o.result(-100.0, "Preserve resources without a public native support estimate"));
            }

            if o.action == "sponsor" && b.at("enhancement").at("personalProtection").truthy() {
                return Some(o.result(-20.0, "Preserve resources without a demonstrated legal protection benefit"));
            }
        }
        None
    }
}
