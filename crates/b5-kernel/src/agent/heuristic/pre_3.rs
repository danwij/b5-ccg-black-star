//! heuristic-agent.ts lines 301-380: rank's closures.
use super::js::{self, Js, n};
use super::Ctx;
use serde_json::{Value, json};

impl<'a> Ctx<'a> {
    // ts: rank's `traits`
    pub(crate) fn traits(&self, card: &Value) -> Vec<String> {
        let effective = card.at("effectiveTraits");
        if effective.has() {
            return effective.arr().iter().map(|t| t.s().to_owned()).collect();
        }
        let definition_id = card.at("definitionId");
        let definition = if definition_id.truthy() { self.agent.definition(definition_id.s()) } else { super::null() };
        definition
            .at("boldTraits")
            .arr()
            .iter()
            .chain(card.at("acquiredTraits").arr().iter())
            .map(|t| t.s().to_owned())
            .collect()
    }

    // ts: rank's `speciesAmbassador`
    pub(crate) fn species_ambassador(&self, card: &Value) -> bool {
        card.at("race").is("Non-Aligned") && self.traits(card).iter().any(|t| t.as_str() == "Species Ambassador")
    }

    // ts: rank's `agendaEstimate` (public-position estimates, not hypothetical engine power or victory results)
    pub(crate) fn agenda_estimate(&self, card: &Value) -> Value {
        let behavior = self.agent.behavior(card);
        let effect = behavior.at("agenda");
        let mut power = 0.0;
        let mut support = 0.0;
        let mut defense = 0.0;
        let mut development = 0.0;
        let mark_plan = self.agent.marked_major_plan(card);
        if mark_plan {
            let mark = effect.at("powerPerCharacterWithMark").s();
            power += self.mine.iter().filter(|entry| entry.at("primaryType").is("character") && entry.at("marks").at(mark).or(0.0) > 0.0).count() as f64;
            // Holding this agenda forfeits its future win-triggered mark grants.
            let opportunities = self
                .view
                .at("hand")
                .arr()
                .iter()
                .filter(|entry| {
                    let entry_behavior = self.agent.behavior(entry);
                    let conflict = entry_behavior.at("conflict");
                    conflict.truthy()
                        && self.agent.conflict_reward(conflict) > 0.0
                        && self.ready.iter().any(|participant| {
                            ["character", "fleet"].contains(&participant.at("primaryType").s())
                                && self.agent.ability(participant, conflict.at("conflictType").s()) > conflict.at("automaticOpposition").num()
                        })
                })
                .count();
            development = js::min(2.0, opportunities as f64) * 12.0;
        }
        if effect.at("powerFromHighestOwnTension").truthy() {
            let own_race = self.own.at("race");
            let own_faction = self.own.at("factionId");
            let values = self
                .view
                .at("tensions")
                .arr()
                .iter()
                .filter(|tension| tension.at("from") == own_race || tension.at("from") == own_faction)
                .map(|tension| tension.at("value").num());
            power += js::max_of([0.0].into_iter().chain(values));
        }
        if effect.at("controlledFleetMilitary").truthy() {
            let fleets = self.mine.iter().filter(|entry| entry.at("primaryType").is("fleet") && !entry.at("neutralized").truthy()).count();
            defense += fleets as f64 * effect.at("controlledFleetMilitary").num() * 4.0;
        }
        let fleet_threshold = effect.at("powerPerReadyFleetUnmodifiedAbove");
        if fleet_threshold.has() {
            let threshold = fleet_threshold.num();
            let fleets = self
                .ready
                .iter()
                .filter(|entry| {
                    let id = entry.at("definitionId").s();
                    let military = if id.is_empty() { 0.0 } else { self.agent.definition(id).at("printedAbilities").at("military").or(0.0) };
                    entry.at("primaryType").is("fleet") && military > threshold
                })
                .count();
            power += fleets as f64;
        }
        let total = effect.at("powerPerReadyCharacterAbilityTotal");
        if total.truthy() {
            let ability_name = total.at("ability").s();
            let sum = self
                .ready
                .iter()
                .filter(|entry| entry.at("primaryType").is("character"))
                .fold(0.0, |sum, entry| sum + self.agent.ability(entry, ability_name));
            power += (sum / js::max(1.0, total.at("per").num())).floor();
        }
        let activated = effect.at("activated");
        if activated.at("fixedRewardSupport").truthy() {
            let ability_type = activated.at("conflictType");
            let opportunities = self
                .view
                .at("hand")
                .arr()
                .iter()
                .filter(|entry| {
                    let entry_behavior = self.agent.behavior(entry);
                    let conflict = entry_behavior.at("conflict");
                    conflict.at("conflictType") == ability_type && self.agent.conflict_reward(conflict) > 0.0
                })
                .count();
            support = js::min(2.0, opportunities as f64) * activated.at("fixedRewardSupport").num() * 3.0;
        }
        if effect.at("fleetMilitaryWhenControllerTargeted").truthy() {
            let fleets = self.mine.iter().filter(|entry| entry.at("primaryType").is("fleet") && !entry.at("neutralized").truthy()).count();
            defense = fleets as f64 * effect.at("fleetMilitaryWhenControllerTargeted").at("amount").num();
        }
        // Explicitly reviewed deck engines. Values are conservative board estimates,
        // never assumed future draws or authoritative victory calculations.
        let id = behavior.at("id");
        let board_characters: Vec<&Value> = self.mine.iter().copied().filter(|c| c.at("primaryType").is("character")).collect();
        let existing = self.agendas.iter().any(|c| c.at("viewRef") == card.at("viewRef"));
        let mut deck_engine = false;
        if id.is("agenda.servants-of-order") || id.is("agenda.growth-in-chaos") {
            let plan = effect.at("powerPerFactionMark");
            let mark = plan.at("mark").s();
            let total_marks = board_characters.iter().fold(0.0, |sum, c| sum + c.at("marks").at(mark).or(0.0));
            let removed_marks = if existing {
                0.0
            } else {
                self.agendas.iter().fold(0.0, |sum, c| sum + self.agent.behavior(c).at("agenda").at("ambassadorMarks").at(mark).or(0.0))
            };
            let added = if existing { 0.0 } else { 1.0 };
            power += (js::max(0.0, total_marks - removed_marks + added) / plan.at("per").num()).floor();
            development = if self.deck_entries.iter().any(|e| {
                e.at("effect").at("event").at("ops").arr().iter().any(|op| op.at("op").is("addMark") && op.at("mark") == plan.at("mark"))
            }) {
                32.0
            } else {
                0.0
            };
            deck_engine = true;
        } else if id.is("agenda.disciple-of-light") {
            development = if self.own.at("influenceRating").num() >= 10.0
                && self.deck_entries.iter().any(|e| e.at("effect").at("agenda").at("powerPerFactionMark").at("mark").is("vorlon"))
            {
                24.0
            } else {
                4.0
            };
            deck_engine = true;
        } else if effect.at("safetyInNumbers").truthy() {
            let ambassadors = board_characters.iter().filter(|c| c.at("zone").is("innerCircle") && self.species_ambassador(c)).count();
            power += (ambassadors as f64 / 2.0).floor();
            let non_aligned = board_characters.iter().filter(|c| c.at("race").is("Non-Aligned")).count();
            defense = js::min(12.0, non_aligned as f64 * 2.0);
            deck_engine = true;
        } else if id.is("agenda.fulcrum-of-power") {
            let ambassadors = board_characters.iter().filter(|c| c.at("zone").is("innerCircle") && self.species_ambassador(c)).count();
            development = 20.0 + js::min(18.0, ambassadors as f64 * 3.0);
            deck_engine = true;
        } else if effect.at("homeCouncil").truthy() {
            let member = effect.at("homeCouncil").at("member");
            let member_traits = member.at("traits").arr();
            let matching = board_characters
                .iter()
                .filter(|c| {
                    let own_traits = self.traits(c);
                    member_traits.iter().any(|t| own_traits.iter().any(|v| v.contains(t.s())))
                })
                .count();
            support = matching as f64 * member.at("amount").num() * 4.0;
            development = 8.0;
            deck_engine = true;
        } else if effect.at("declarationConflict").at("behaviorId").is("conflict.knowledge-is-power") {
            let strength = self.ready.iter().fold(0.0, |sum, c| sum + self.agent.ability(c, "intrigue"));
            development = if self.own.at("influenceRating").num() >= 10.0 && strength >= 10.0 { 42.0 } else { 8.0 };
            support = 8.0;
            deck_engine = true;
        } else if effect.at("sponsorCorpsIncomeBelow").truthy() {
            development = if self.own.at("influenceRating").num() < effect.at("sponsorCorpsIncomeBelow").num() { 50.0 } else { 0.0 };
            deck_engine = true;
        } else if effect.at("oppositionLossPermanentPower").truthy() {
            defense = if self.own.at("influenceRating").num() >= 10.0 { 40.0 } else { 8.0 };
            deck_engine = true;
        }
        const MODELED: [&str; 7] = [
            "hidden", "major", "blocksStandardVictory", "powerPerReadyFleetUnmodifiedAbove", "powerPerReadyCharacterAbilityTotal", "activated",
            "fleetMilitaryWhenControllerTargeted",
        ];
        const ACTIVATED: [&str; 7] = ["rotate", "target", "conflictType", "requireFactionInfluenceReward", "fixedRewardSupport", "validateTargets", "ops"];
        let understood = effect.truthy()
            && !effect.at("hidden").truthy()
            && !effect.at("major").truthy()
            && !effect.at("blocksStandardVictory").truthy()
            && effect.obj().is_some_and(|fields| fields.keys().all(|key| MODELED.contains(&key.as_str())))
            && (!activated.truthy()
                || (activated.at("fixedRewardSupport").truthy()
                    && activated.at("ops").arr().is_empty()
                    && activated.obj().is_some_and(|fields| fields.keys().all(|key| ACTIVATED.contains(&key.as_str())))));
        json!({
            "power": n(power * 24.0),
            "support": n(support),
            "defense": n(defense),
            "development": n(development),
            "markPlan": mark_plan,
            "understood": understood || mark_plan || deck_engine,
        })
    }
}
