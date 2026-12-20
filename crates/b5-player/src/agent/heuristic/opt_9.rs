//! heuristic-agent.ts lines 1544-1630: rank's per-option scorer.
use super::helpers;
use super::js::{self, Js};
use super::{Ctx, Opt, Scored};

impl<'a> Ctx<'a> {
    /// What our ready characters and fleets add up to in the conflict's best allowed ability.
    pub(crate) fn conflict_capacity(&self, conflict: &serde_json::Value) -> f64 {
        let abilities = std::iter::once(conflict.at("conflictType").s()).chain(conflict.at("allowAlternateParticipation").arr().iter().map(|a| a.s()));
        js::max_of(abilities.map(|ability| {
            self.ready
                .iter()
                .filter(|e| e.at("primaryType").is("character") || e.at("primaryType").is("fleet"))
                .fold(0.0, |sum, e| sum + self.agent.ability(e, ability))
        }))
    }

    /// What a rival's ready, visible characters and fleets add up to in one ability.
    pub(crate) fn visible_strength(&self, rival: &serde_json::Value, ability: &str) -> f64 {
        let cards = self.view.at("cards").arr().iter().filter(|c| {
            !c.at("hidden").truthy()
                && c.at("controllerSeat") == rival.at("seatId")
                && !c.at("rotated").truthy()
                && !c.at("neutralized").truthy()
                && ["support", "innerCircle"].contains(&c.at("zone").s())
                && ["character", "fleet"].contains(&c.at("primaryType").s())
        });
        cards.fold(0.0, |sum, c| sum + self.agent.ability(c, ability))
    }

    // ts: rank's per-option scorer (heuristic-agent.ts lines 1544-1630)
    pub(crate) fn options_9(&self, o: &Opt<'a>) -> Option<Scored> {
        let kind = self.decision.at("kind");
        let action = o.action;
        let behavior = &o.behavior;
        let recipient = self.view.at("recipient");

        if kind.is("declare") && action == "declare-table-agenda" && behavior.at("agenda").at("declarationConflict").at("behaviorId").is("conflict.knowledge-is-power") {
            let spec = behavior.at("agenda").at("declarationConflict");
            let strength = self.ready.iter().fold(0.0, |sum, c| sum + self.agent.ability(c, spec.at("type").s()));
            let weakest = js::min_of(std::iter::once(f64::INFINITY).chain(self.rivals.iter().map(|r| {
                self.view
                    .at("cards")
                    .arr()
                    .iter()
                    .filter(|c| {
                        !c.at("hidden").truthy()
                            && c.at("controllerSeat") == r.at("seatId")
                            && !c.at("rotated").truthy()
                            && !c.at("neutralized").truthy()
                            && ["support", "innerCircle"].contains(&c.at("zone").s())
                    })
                    .fold(0.0, |sum, c| sum + self.agent.ability(c, spec.at("type").s()))
            })));
            let price = o.option.at("influenceCost").or(spec.at("cost").num());
            let score = if self.own.at("influenceRating").num() >= 10.0
                && self.own.at("availableInfluence").num() >= price
                && strength >= weakest + 5.0
            {
                65.0 + strength - self.spending_cost(price, true)
            } else {
                -20.0
            };
            return Some(o.result(score, "Budget the repeatable Intrigue conflict only with a credible public winning margin"));
        }
        if kind.is("declare") && action == "declare" && self.is_control(behavior) {
            let targets: Vec<String> = o.option.at("targetRefs").arr().iter().map(|r| r.s().to_owned()).collect();
            let score = self.control_declaration(behavior, &targets).num();
            return Some(o.result(score, "Weigh legal control targets against public defense, outcome margins and costs"));
        }
        if kind.is("declare") && action == "declare" && behavior.at("conflict").truthy() {
            let conflict = behavior.at("conflict");
            let capacity = self.conflict_capacity(conflict);
            let benefit = self.agent.conflict_reward(conflict);
            let income = conflict
                .at("onWin")
                .arr()
                .iter()
                .fold(0.0, |sum, op| sum + if op.at("op").is("gainInfluence") { op.at("amount").num() } else { 0.0 });
            let income_conflict = income > 0.0
                || conflict.at("racialTreaty").truthy()
                || conflict.at("exchangeOutcomeInfluence").truthy()
                || conflict.at("rewardUniqueLeadingSideInfluence").truthy()
                || conflict.at("rewardSupportExtremes").truthy()
                || conflict.at("racialFleetSkirmish").truthy()
                || conflict.at("limitedStrike").truthy()
                || conflict.at("gunboatDiplomacy").truthy()
                || conflict.at("verdict").is("saber-rattling")
                || conflict.at("civicOutcome").is("euphrates")
                || conflict.at("onWin").arr().iter().any(|op| {
                    // shortcut: outcome-coded conflicts are listed one by one, replace with the engine's resolved influence change once a declaration preview exists
                    ["conflictInfluenceChoice", "transferInfluenceFromTarget", "scheduleMarginInfluence"].iter().any(|kind| op.at("op").is(kind))
                        || op.at("op").is("councilVote") && op.at("spec").at("pass").arr().iter().any(|effect| effect.at("kind").is("actorInfluence"))
                });
            // Declaration precedes the action-round build menu. Do not infer that
            // building is unavailable just because this decision does not offer it.
            // Save cards while ordinary building can still grow the economy to ten.
            let victory_power = self.view.at("manifest").at("victoryPower").num();
            let own_power = self.own.at("power").num();
            let plausible_finish = income > 0.0
                && self.standard_eligible
                && own_power < victory_power
                && own_power + income >= victory_power
                && own_power + income > self.leader;
            let ambassador_ref = self.own.at("ambassadorViewRef");
            let ambassador = if ambassador_ref.truthy() { self.card(ambassador_ref.s()) } else { None };
            let agenda_progress = match ambassador {
                Some(ambassador) => self.agendas.iter().any(|entry| {
                    let entry_behavior = self.agent.behavior(entry);
                    let mark = entry_behavior.at("agenda").at("initiatedWinAmbassadorMark");
                    let count = ambassador.at("marks").at(mark.s()).or(0.0);
                    self.agent.marked_major_plan(entry) && mark.truthy() && !(count != 0.0 && !count.is_nan())
                }),
                None => false,
            };
            // Ten influence is an economy preference, not a plan to earn the reward.
            let required = conflict.at("automaticOpposition").num() + js::max(1.0, conflict.at("rewardMargin").or(1.0));
            let base = if capacity >= required && benefit > 0.0 { self.agent.settings.ranking.declare_base + benefit + capacity } else { -10.0 };
            let early_income = self.own.at("influenceRating").num() < self.agent.settings.ranking.income_goal && income_conflict && !plausible_finish && !agenda_progress;
            if early_income && self.agent.influence_investment(behavior) {
                return Some(o.result_with(
                    -100.0,
                    "Build to influence rating ten before spending an ordinary income-development conflict",
                    Some(js::factors(&[("earlyIncomeConservation", -100.0)])),
                    None,
                ));
            }
            // Hand reserves complement the submitted deck's long-term income plan.
            // Never inspect the current hidden deck or assume its draw order.
            let reserve_conflicts = self
                .view
                .at("hand")
                .arr()
                .iter()
                .filter(|entry| !entry.at("viewRef").is(o.r#ref) && entry.at("primaryType").is("conflict"))
                .filter(|entry| {
                    let entry_behavior = self.agent.behavior(entry);
                    let effect = entry_behavior.at("conflict");
                    if !effect.truthy() || self.agent.conflict_reward(effect) <= 0.0 {
                        return false;
                    }
                    let abilities: Vec<&str> = std::iter::once(effect.at("conflictType").s())
                        .chain(effect.at("allowAlternateParticipation").arr().iter().map(|a| a.s()))
                        .collect();
                    let strength = js::max_of(abilities.iter().map(|ability| {
                        self.ready
                            .iter()
                            .filter(|c| !c.at("hidden").truthy() && (c.at("primaryType").is("character") || c.at("primaryType").is("fleet")))
                            .fold(0.0, |sum, c| sum + self.agent.ability(c, ability))
                    }));
                    strength > effect.at("automaticOpposition").num()
                })
                .count() as f64;
            let repeatable_war_income = self.war_income_agenda
                && self.rivals.iter().any(|r| {
                    self.at_war(r)
                        && self.our_military >= 10.0
                        && self.our_military >= self.fleet_strength(r.at("seatId").s()) + 10.0
                });
            let opposition = js::max(0.0, js::max_of(self.rivals.iter().map(|r| self.visible_strength(r, conflict.at("conflictType").s()))));
            // A conflict aimed at a faction is lost when even its weakest defender can match us; rivals pass in the turn search, so veto it here.
            // shortcut: every targeted conflict but a treaty is assumed to be opposed in full, replace with the target's own incentive once the search plays rivals
            let weakest_defense = js::min_of(std::iter::once(f64::INFINITY).chain(self.rivals.iter().map(|r| self.visible_strength(r, conflict.at("conflictType").s()))));
            let outmatched = if conflict.at("targetFaction").truthy() && !conflict.at("racialTreaty").truthy() && capacity <= weakest_defense {
                -(js::max(0.0, base) + 10.0)
            } else {
                0.0
            };
            // Always below zero: the turn search tries any declaration this factor does not veto.
            let early_conservation = if early_income { -(js::max(0.0, base) + 10.0) } else { 0.0 };
            let war_preparation = if base > 0.0 && conflict.at("racialFleetSkirmish").truthy() {
                js::max(0.0, js::max_of(self.rivals.iter().map(|r| self.raid_pressure(r))))
            } else {
                0.0
            };
            let sustainable_tempo = if early_income
                && base > 0.0
                && self.own.at("influenceRating").num() >= 8.0
                && capacity >= opposition + 10.0
                && (self.income_rich_deck || reserve_conflicts >= 3.0 || repeatable_war_income)
            {
                20.0
            } else {
                0.0
            };
            // Spite makes a conflict aimed at a faction a little more attractive while a rival has been hitting us.
            let grudge = if base > 0.0 && outmatched == 0.0 && conflict.at("targetFaction").truthy() && !conflict.at("racialTreaty").truthy() {
                js::max(0.0, js::max_of(self.rivals.iter().map(|r| self.agent.grudge(r.at("seatId").s(), self.agent.settings.relations.declare))))
            } else {
                0.0
            };
            let factors = js::factors(&[
                ("relations", grudge),
                ("declarationValue", base),
                ("earlyIncomeConservation", early_conservation),
                ("outmatched", outmatched),
                ("warPreparation", war_preparation),
                ("sustainableIncomeTempo", sustainable_tempo),
            ]);
            let score = 0.0 + base + early_conservation + outmatched + war_preparation + sustainable_tempo + grudge;
            let reason = if war_preparation > 0.0 {
                "Spend a conflict to prepare a favorable war and pressure a rival"
            } else if sustainable_tempo > 0.0 {
                "Accelerate near ten with a strong contest and income reserves for later"
            } else if early_conservation < 0.0 {
                "Save the income conflict while building toward ten influence"
            } else if outmatched < 0.0 {
                "Hold the conflict while every target can visibly match our strength"
            } else if plausible_finish {
                "Spend the conflict for a plausible immediate victory"
            } else if agenda_progress {
                "Advance the active victory agenda rather than only collecting influence"
            } else {
                "Declare an understood rewarding conflict with available strength"
            };
            return Some(o.result_with(score, reason, Some(factors), None));
        }
        if kind.is("buy") && o.id == "buy" {
            let score = if self.view.at("hand").arr().len() < 8 && self.view.at("deckCounts").at(recipient.s()).or(0.0) > 5.0 { 20.0 } else { -5.0 };
            return Some(o.result(score, "Buy cards while hand and deck reserves permit"));
        }
        if let (true, Some(card)) = (kind.is("discard") && action == "discard", o.card) {
            let duplicate = self.view.at("hand").arr().iter().filter(|entry| entry.at("definitionId") == card.at("definitionId")).count() > 1;
            let score = if duplicate && !card.at("primaryType").is("event") { 10.0 - self.agent.value(card) } else { -10.0 };
            return Some(o.result(score, "Cycle redundant cards, retaining unique options"));
        }
        if kind.is("sponsor-destination") {
            let score = if o.option.at("id") == recipient { 100.0 } else { -10.0 };
            return Some(o.result(score, "Keep recruitment in our faction"));
        }
        if kind.is("vote")
            && o.id == "yes"
            && self.view.at("conflicts").arr().iter().any(|c| c.at("initiatorSeat") == recipient && c.at("won").truthy())
        {
            return Some(o.result(15.0, "Support a vote following our successful conflict"));
        }
        if kind.is("sponsor-pick") && o.option.get("influenceCost").is_some() {
            let sponsor = self.card(o.id);
            let score = 1000.0
                - self.spending_cost(o.option.at("influenceCost").num(), true)
                - sponsor.map_or(0.0, |s| self.rotation_opportunity(s.at("viewRef").s(), None));
            return Some(o.result(score, "Compare offered sponsor payments with live conflict readiness"));
        }
        if kind.is("sponsor-pick") && o.id == "faction" {
            return Some(o.result(100.0, "Preserve character readiness with faction sponsorship"));
        }
        let kind_s = kind.s();
        let selected = self.card(o.id);
        if let Some(selected) = selected.filter(|_| ["target", "attach-enhancement"].contains(&kind_s) && self.decision.at("sourceRef").truthy()) {
            let source = self.card(self.decision.at("sourceRef").s());
            let source_behavior = self.bh(source);
            if helpers::activated_of(&source_behavior).at("corpsFatherSearch").truthy() {
                let score = if selected.at("controllerSeat") == recipient { 100.0 } else { -100.0 };
                return Some(o.result(score, "Attach Father to our own Mother"));
            }
            let value = self.boost_value(source.unwrap_or(&js::NULL), selected, false);
            if value > 0.0 {
                return Some(o.result(value, "Target our ready character that can close the conflict deficit"));
            }
        }
        if let Some(selected) = selected {
            if kind.is("sponsor-pick") {
                return Some(o.result(30.0 - self.agent.value(selected), "Rotate the least versatile available sponsor"));
            }
            if kind.is("list") {
                return Some(o.result(-self.agent.value(selected), "Conservative mandatory card selection"));
            }
        }
        if kind.is("list") && o.option.at("conflictId").truthy() && recipient.is(o.id) {
            return Some(o.result(50.0, "Support our own side"));
        }
        // Target decisions can identify public conflicts directly (for agenda support).
        if let Some(target_conflict) = self.view.at("conflicts").arr().iter().find(|c| c.at("id").is(o.id)) {
            let score = if target_conflict.at("initiatorSeat") == recipient { 50.0 } else { -10.0 };
            return Some(o.result(score, "Prefer our own conflict for unresolved targeting"));
        }
        const PRESERVED: [&str; 9] = [
            "aftermath.amb-int-dip-1",
            "aftermath.amb-int-2",
            "aftermath.debt-of-gratitude",
            "aftermath.approval-of-the-grey",
            "group.influential-lords",
            "event.pain",
            "event.gestalt",
            "event.concentrated-effort",
            "group.drakh-entire",
        ];
        let own_id = o.behavior.at("id");
        let behavior_id = if own_id.has() {
            own_id.s().to_owned()
        } else {
            self.bh(self.card(self.decision.at("sourceRef").s())).at("id").s().to_owned()
        };
        if PRESERVED.contains(&behavior_id.as_str()) {
            return Some(o.result(-100.0, "Preserve the card without a safe public development plan"));
        }
        None
    }
}
